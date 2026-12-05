import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import test from "node:test";

/* The assistant is the one place on the storefront where a machine writes the
   words a shopper reads, so these tests are mostly about what it is not allowed
   to do: answer when the model host is missing, quote a rule the shop does not
   have, or name a product without the catalog behind it. */

/* The delivery figures come from the module the storefront falls back to rather
   than being written in here. The shop can change what delivery costs from the
   staff portal now, and a currency literal frozen in a test only proves the
   test was edited last. Supabase is blanked for these runs, so the assistant
   quotes exactly these fallbacks. */
import {
  formatBdt,
  freeDeliveryThreshold,
  standardDeliveryFee,
} from "../lib/commerce-totals.ts";

async function loadWorker() {
  const workerUrl = new URL("../dist/server/index.js", import.meta.url);
  workerUrl.searchParams.set("test", `${process.pid}-${Date.now()}`);
  const { default: worker } = await import(workerUrl.href);
  return worker;
}

async function postChat(body) {
  const worker = await loadWorker();
  return worker.fetch(
    new Request("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

/* A stand-in for Ollama that records what it was asked and answers in the
   streaming shape the real one uses. */
async function withStubModel(run) {
  const seen = [];
  const server = createServer((request, response) => {
    let raw = "";
    request.on("data", (chunk) => {
      raw += chunk;
    });
    request.on("end", () => {
      seen.push({ path: request.url, body: JSON.parse(raw) });
      response.writeHead(200, { "content-type": "application/x-ndjson" });
      response.write(
        `${JSON.stringify({ message: { role: "assistant", content: "Delivery is " }, done: false })}\n`,
      );
      response.write(
        `${JSON.stringify({ message: { role: "assistant", content: "৳80." }, done: false })}\n`,
      );
      response.end(
        `${JSON.stringify({ message: { role: "assistant", content: "" }, done: true })}\n`,
      );
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const previous = process.env.OLLAMA_BASE_URL;
  process.env.OLLAMA_BASE_URL = `http://127.0.0.1:${server.address().port}`;
  try {
    return await run(seen);
  } finally {
    if (previous === undefined) delete process.env.OLLAMA_BASE_URL;
    else process.env.OLLAMA_BASE_URL = previous;
    await new Promise((resolve) => server.close(resolve));
  }
}

function readEvents(text) {
  return text
    .split("\n")
    .filter((line) => line.trim())
    .map((line) => JSON.parse(line));
}

/* An unconfigured assistant says so. It must never fall back to a canned script
   that sounds like the shop answering, which is the same rule the storefront
   follows when the catalog cannot be read. */
test("the assistant reports an explicit state when no model host is configured", async () => {
  const previous = process.env.OLLAMA_BASE_URL;
  delete process.env.OLLAMA_BASE_URL;
  try {
    const response = await postChat({
      name: "Rahim",
      messages: [{ role: "user", content: "How much is delivery?" }],
    });
    assert.equal(response.status, 503);

    const payload = await response.json();
    assert.equal(payload.code, "not_configured");
    assert.match(payload.message, /assistant/i);
  } finally {
    if (previous !== undefined) process.env.OLLAMA_BASE_URL = previous;
  }
});

test("a chat request without a customer message is refused", async () => {
  await withStubModel(async () => {
    const response = await postChat({ name: "Rahim", messages: [] });
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "bad_request");
  });
});

test("the model is grounded in the shop's own rules and never sent elsewhere", async () => {
  await withStubModel(async (seen) => {
    const response = await postChat({
      name: "Rahim",
      messages: [{ role: "user", content: "How much is delivery?" }],
    });

    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-type") ?? "",
      /application\/x-ndjson/,
    );

    const events = readEvents(await response.text());
    /* Product cards are sent before the sentence, and the answer arrives as
       deltas rather than one blocking response. */
    assert.equal(events[0].type, "products");
    assert.ok(Array.isArray(events[0].products));
    const answer = events
      .filter((event) => event.type === "delta")
      .map((event) => event.text)
      .join("");
    assert.equal(answer, "Delivery is ৳80.");
    assert.equal(events[events.length - 1].type, "done");

    assert.equal(seen.length, 1);
    assert.equal(seen[0].path, "/api/chat");
    const sent = seen[0].body;
    assert.equal(sent.stream, true);
    assert.equal(sent.messages[0].role, "system");
    assert.equal(sent.messages[1].content, "How much is delivery?");

    const prompt = sent.messages[0].content;
    /* The charge the assistant may quote is the one checkout applies, and
       with free delivery switched off it is told so in as many words rather
       than left to infer an offer from the question. */
    assert.ok(prompt.includes(formatBdt(standardDeliveryFee)));
    assert.match(prompt, /There is no free delivery/);
    assert.doesNotMatch(prompt, /Delivery is free once/);
    assert.ok(!prompt.includes(formatBdt(freeDeliveryThreshold)));
    assert.match(prompt, /cash on delivery/i);
    assert.match(prompt, /inside Dhaka only/i);
    /* The handover the shopper is promised when nothing else fits. */
    assert.match(prompt, /contact@example\.com/);
    assert.match(prompt, /\+8801712345678/);
    /* The rule that keeps a made-up product out of a shopper's basket. */
    assert.match(prompt, /Never invent/);
    /* The storefront never points at the staff workspace, and neither may a
       sentence the assistant writes. */
    assert.doesNotMatch(prompt, /staff-portal/i);
  });
});

/* With the catalog unreadable the assistant must be told to stop naming
   products rather than guessing from the question. */
test("an unreadable catalog forbids naming any product", async () => {
  await withStubModel(async (seen) => {
    await postChat({
      name: "Rahim",
      messages: [{ role: "user", content: "Do you have miniket rice?" }],
    });

    const prompt = seen[0].body.messages[0].content;
    assert.match(prompt, /PRODUCTS MATCHING THIS QUESTION: none/);
    assert.match(prompt, /Do not name any product/);
  });
});

test("the assistant is mounted on the storefront and survives its outage screens", async () => {
  const source = await readFile(
    new URL("../app/storefront.tsx", import.meta.url),
    "utf8",
  );

  assert.match(source, /import \{ StoreAssistant \} from "\.\/store-assistant"/);
  /* Placed beside the content rather than inside it, so the launcher is still
     there on the loading and unavailable screens. */
  assert.match(
    source,
    /<StorefrontContent[^>]*\/>\s*(?:\{\/\*[\s\S]*?\*\/\}\s*)?<StoreAssistant \/>/,
  );
});

test("the widget collects a name and number before it will chat", async () => {
  const source = await readFile(
    new URL("../app/store-assistant.tsx", import.meta.url),
    "utf8",
  );

  /* The thread, the composer, and the contact strip all sit behind the lead. */
  assert.match(source, /\{lead \? \(/);
  assert.match(source, /assistant-intake/);
  assert.match(source, /normalizePhone\(phoneDraft\)/);
  assert.match(source, /Please tell us your name/);
  /* Pre-set questions and the pulse the launcher is recognised by. */
  assert.match(source, /QUICK_QUESTIONS\.map/);
  assert.match(source, /assistant-pulse/);
  /* The panel owns the only close button; the launcher leaves while it is
     open rather than sitting underneath as a second X. */
  assert.match(source, /\{open \? null : \(/);
  /* The shop's number is not standing furniture. It appears when the reply
     offers it or when there is nothing else left to give. */
  assert.doesNotMatch(source, /assistant-foot/);
  assert.match(source, /message\.handover \|\|/);
  /* Cards come from the server's shortlist, never from the model's sentence. */
  assert.match(source, /message\.products\?\.length/);
  assert.doesNotMatch(source, /dangerouslySetInnerHTML/);
});

/* Every figure the assistant quotes has to come from the module checkout uses,
   or the two drift apart the first time a fee changes. */
test("the store knowledge imports its figures instead of restating them", async () => {
  const source = await readFile(
    new URL("../lib/chat/store-knowledge.ts", import.meta.url),
    "utf8",
  );

  assert.match(source, /from "\.\.\/commerce-totals"/);
  assert.match(source, /defaultDeliverySettings/);
  assert.match(source, /delivery\.deliveryFee/);
  assert.match(source, /delivery\.freeDeliveryEnabled/);
  assert.doesNotMatch(source, /৳60|৳80|৳1,000|৳1,500|1000|1500|1_000|1_500/);

  /* The contact details are defined once, in lib/store-contact.ts, and the
     knowledge module imports them — the storefront's contact band and the
     structured data read the same values, so the assistant can never hand out
     a number the site itself does not show. */
  assert.match(source, /from "\.\.\/store-contact"/);
  const contact = await readFile(
    new URL("../lib/store-contact.ts", import.meta.url),
    "utf8",
  );
  assert.match(contact, /contact@example\.com/);
  assert.match(contact, /\+8801712345678/);
});

/* ---------- the listing assistant ---------- */

import {
  LISTING_LIMITS,
  buildListingPrompt,
  extractPageText,
  normalizeTags,
  parseDraftJson,
  parseTagInput,
} from "../lib/listing/format.ts";

async function postListing(body, headers = {}) {
  const worker = await loadWorker();
  return worker.fetch(
    new Request("http://localhost/api/listing-assistant", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    { ASSETS: { fetch: async () => new Response("Not found", { status: 404 }) } },
    { waitUntil() {}, passThroughOnException() {} },
  );
}

/* Tests run with Supabase blanked, so the route cannot verify a staff
   session; it has to say so rather than draft for whoever asks. */
test("the listing assistant refuses to draft without the shop's database connection", async () => {
  const response = await postListing({ name: "Miniket Rice" });
  assert.equal(response.status, 503);
  const payload = await response.json();
  assert.equal(payload.code, "not_configured");
});

test("a listing draft is parsed from prose-wrapped JSON and kept within search-result limits", () => {
  const draft = parseDraftJson(
    'Here you go:\n```json\n{"description": "  Fine white  rice. ", "title": "Miniket Rice 5 kg by Pran", "meta_description": "' +
      "x".repeat(400) +
      '", "keywords": ["Rice", "rice", "#Miniket", "PRAN", "", "a", "b", "c", "d", "e", "f", "g", "h", "i"]}\n```',
  );
  assert.ok(draft);
  assert.equal(draft.description, "Fine white rice.");
  assert.equal(draft.seoTitle, "Miniket Rice 5 kg by Pran");
  assert.ok(draft.seoDescription.length <= LISTING_LIMITS.seoDescription);
  assert.deepEqual(draft.tags.slice(0, 3), ["rice", "miniket", "pran"]);
  assert.ok(draft.tags.length <= LISTING_LIMITS.tags);
  assert.equal(parseDraftJson("no json here"), null);
  assert.equal(parseDraftJson('{"description": ""}'), null);
});

test("tags are normalised the same way whether typed or drafted", () => {
  assert.deepEqual(normalizeTags(parseTagInput(" Chal, chal ;premium rice\nPRAN ")), [
    "chal",
    "premium rice",
    "pran",
  ]);
  assert.deepEqual(normalizeTags(["a".repeat(LISTING_LIMITS.tagLength + 1)]), []);
});

test("the listing prompt forbids invention and only states what the shop gave it", () => {
  const { system, user } = buildListingPrompt({
    facts: { name: "Soybean Oil", brand: "Fresh", variants: ["5 L", ""] },
    sources: [],
  });
  assert.ok(system.includes("Never invent"));
  assert.ok(system.includes("No prices"));
  assert.ok(user.includes("Product name: Soybean Oil"));
  assert.ok(user.includes("Brand: Fresh"));
  assert.ok(user.includes("Sizes or packs: 5 L"));
  assert.ok(!user.includes("Category:"));
  assert.ok(user.includes("SOURCE EXCERPTS: none"));

  const withSource = buildListingPrompt({
    facts: { name: "Soybean Oil" },
    sources: [{ url: "https://example.com/oil", title: "Oil", excerpt: "Cold pressed." }],
  });
  assert.ok(withSource.user.includes("SOURCE 1 (https://example.com/oil)"));
  assert.ok(withSource.user.includes("Cold pressed."));
});

test("a source page is reduced to its readable text", () => {
  const page = extractPageText(
    '<html><head><title>Fresh Oil &amp; more</title><meta property="og:description" content="Pure soybean oil."></head>' +
      "<body><nav>Home</nav><script>alert(1)</script><p>Made in&nbsp;Bangladesh.</p><style>p{}</style></body></html>",
  );
  assert.equal(page.title, "Fresh Oil & more");
  assert.equal(page.description, "Pure soybean oil.");
  assert.equal(page.text, "Made in Bangladesh.");
});
