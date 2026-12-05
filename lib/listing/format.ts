/* The listing assistant's pure half: what the model is asked, and what is
   kept of what it answers.

   Import-free on purpose — tests/store-assistant.test.mjs loads this file
   under node's type stripping, which cannot resolve extensionless relative
   imports, and everything here is string work anyway. The network half lives
   in ./assistant.ts. */

/* What a search result actually prints. Google shows roughly 60 characters
   of a title and 155 of a description before cutting; the page appends
   " | Adhel Mart" to the title itself, so the stored part stays shorter. */
export const LISTING_LIMITS = {
  seoTitle: 60,
  seoDescription: 160,
  description: 1200,
  tags: 12,
  tagLength: 40,
  notes: 1500,
  sourceChars: 3500,
} as const;

export type ListingDraft = {
  description: string;
  seoTitle: string;
  seoDescription: string;
  tags: string[];
};

/* Everything the shop already knows about the product when the draft is
   asked for. Whatever is absent stays absent — the prompt never fills a gap
   with a placeholder, because the model would then describe the placeholder. */
export type ListingFacts = {
  name: string;
  brand?: string;
  category?: string;
  unit?: string;
  variants?: string[];
  notes?: string;
  existingDescription?: string;
};

export type ListingSource = {
  url: string;
  title: string;
  excerpt: string;
};

export const EMPTY_DRAFT: ListingDraft = {
  description: "",
  seoTitle: "",
  seoDescription: "",
  tags: [],
};

function collapseWhitespace(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

/* Cuts at a word boundary rather than mid-word, and never leaves a dangling
   comma or hyphen at the end of what a search result will print. */

/* The site title template already appends " | Adhel Mart". Stored SEO titles
   must not carry that suffix or search results print it twice. */
export function stripShopTitleSuffix(value: string): string {
  return value.replace(/\s*[|–—-]\s*Adhel Mart\s*$/i, "").trim();
}

export function clampText(value: string, max: number): string {
  const text = collapseWhitespace(value);
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const boundary = cut.lastIndexOf(" ");
  return (boundary > max * 0.6 ? cut.slice(0, boundary) : cut.slice(0, max))
    .replace(/[\s,;:\-–—(]+$/g, "")
    .trim();
}

/* The portal's tag field is one line of comma-separated terms — the way
   staff already type them anywhere else — so both directions live here. */
export function parseTagInput(value: string): string[] {
  return value
    .split(/[,\n;]+/)
    .map((tag) => tag.trim())
    .filter(Boolean);
}

export function formatTagInput(tags: readonly string[]): string {
  return tags.join(", ");
}

/* Tags are search terms: lower-case, no leading hashes, no duplicates, and a
   bounded count so a model that answers with forty synonyms cannot push
   twenty of them onto a product page. */
export function normalizeTags(values: unknown): string[] {
  const list: unknown[] = Array.isArray(values)
    ? values
    : typeof values === "string"
      ? parseTagInput(values)
      : [];
  const seen = new Set<string>();
  const tags: string[] = [];
  for (const entry of list) {
    if (typeof entry !== "string") continue;
    const tag = collapseWhitespace(entry.replace(/^#+/, "")).toLowerCase();
    if (!tag || tag.length > LISTING_LIMITS.tagLength) continue;
    if (seen.has(tag)) continue;
    seen.add(tag);
    tags.push(tag);
    if (tags.length >= LISTING_LIMITS.tags) break;
  }
  return tags;
}

export function normalizeDraft(raw: {
  description?: string;
  seoTitle?: string;
  seoDescription?: string;
  tags?: unknown;
}): ListingDraft {
  return {
    description: clampText(raw.description ?? "", LISTING_LIMITS.description),
    seoTitle: stripShopTitleSuffix(clampText(raw.seoTitle ?? "", LISTING_LIMITS.seoTitle)),
    seoDescription: clampText(
      raw.seoDescription ?? "",
      LISTING_LIMITS.seoDescription,
    ),
    tags: normalizeTags(raw.tags),
  };
}

function firstString(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

/* Models asked for JSON still wrap it in prose or a code fence now and then;
   the first balanced object in the text is taken and the rest ignored. Keys
   are read under the names the prompt asks for and the obvious synonyms a
   smaller model reaches for instead. Returns null when nothing usable came
   back, and the caller says so rather than saving an empty draft. */
export function parseDraftJson(text: string): ListingDraft | null {
  const start = text.indexOf("{");
  if (start === -1) return null;
  let depth = 0;
  let end = -1;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        end = index;
        break;
      }
    }
  }
  if (end === -1) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;
  const record = parsed as Record<string, unknown>;
  const draft = normalizeDraft({
    description: firstString(
      record.description,
      record.overview,
      record.copy,
      record.body,
    ),
    seoTitle: firstString(record.seo_title, record.seoTitle, record.title),
    seoDescription: firstString(
      record.seo_description,
      record.seoDescription,
      record.meta_description,
      record.metaDescription,
    ),
    tags: record.tags ?? record.keywords,
  });
  if (
    !draft.description &&
    !draft.seoTitle &&
    !draft.seoDescription &&
    !draft.tags.length
  ) {
    return null;
  }
  return draft;
}

function factLine(label: string, value: string | undefined): string | null {
  const text = value ? collapseWhitespace(value) : "";
  return text ? `${label}: ${text}` : null;
}

/* The system prompt and the user turn, kept apart so a test can check the
   rules without the product in the way. The rules are the whole point: the
   draft is copy for a real shop, so nothing the shop did not state and the
   sources do not show may appear in it. */
export function buildListingPrompt({
  facts,
  sources,
}: {
  facts: ListingFacts;
  sources: readonly ListingSource[];
}): { system: string; user: string } {
  const system = [
    "You write product listings for Adhel Mart, an online grocery and daily-needs shop delivering across Dhaka, Bangladesh.",
    "",
    "RULES:",
    "1. Use only the PRODUCT FACTS and the SOURCE EXCERPTS below. Never invent an ingredient, weight, origin, certification, nutrition figure, health benefit, or price. If a detail is not given, leave it out.",
    "2. Write in plain, warm English for a Bangladeshi shopper. No exclamation marks, no superlatives such as 'best' or 'number one', no emojis.",
    `3. description: two to four short sentences (under ${LISTING_LIMITS.description} characters) about what the product is, what it is used for, and who it suits. Do not mention prices, stock, delivery, or the shop.`,
    `4. seo_title: at most ${LISTING_LIMITS.seoTitle} characters. Product name first, then the brand or pack size if it helps. Do not add the shop name; the website appends it.`,
    `5. seo_description: one or two sentences, at most ${LISTING_LIMITS.seoDescription} characters, naming the product and brand and ending with 'Delivered across Dhaka.' No prices.`,
    `6. tags: six to ${LISTING_LIMITS.tags} lower-case search terms a shopper would type: the product's common names, the brand, the category, the pack size, and well-known Bangla names written in Latin letters. No sentences, no hashes.`,
    '7. Answer with one JSON object only, exactly these keys: {"description": "", "seo_title": "", "seo_description": "", "tags": []}. No markdown, no commentary.',
  ].join("\n");

  const factLines = [
    factLine("Product name", facts.name),
    factLine("Brand", facts.brand),
    factLine("Category", facts.category),
    factLine("Sold as", facts.unit),
    factLine("Sizes or packs", facts.variants?.filter(Boolean).join(", ")),
    factLine("Notes from the shop", facts.notes),
    factLine(
      "Current description (improve it, keep its facts)",
      facts.existingDescription,
    ),
  ].filter((line): line is string => Boolean(line));

  const sourceBlock = sources.length
    ? sources
        .map(
          (source, index) =>
            `SOURCE ${index + 1} (${source.url})${source.title ? ` — ${collapseWhitespace(source.title)}` : ""}:\n${clampText(source.excerpt, LISTING_LIMITS.sourceChars)}`,
        )
        .join("\n\n")
    : "SOURCE EXCERPTS: none. Describe only what the PRODUCT FACTS state.";

  const user = [
    "PRODUCT FACTS:",
    factLines.join("\n"),
    "",
    sourceBlock,
    "",
    "Write the listing JSON now.",
  ].join("\n");

  return { system, user };
}

function decodeEntities(value: string): string {
  return value
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, code: string) => {
      const point = Number(code);
      return Number.isFinite(point) && point > 0 && point < 0x10ffff
        ? String.fromCodePoint(point)
        : "";
    });
}

function metaContent(html: string, attribute: string, name: string): string {
  const pattern = new RegExp(
    `<meta[^>]*\\b${attribute}\\s*=\\s*["']${name}["'][^>]*>`,
    "i",
  );
  const tag = pattern.exec(html)?.[0];
  if (!tag) return "";
  const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
  return decodeEntities(content?.[1] ?? content?.[2] ?? "").trim();
}

/* A web page reduced to what a model can read: its title, the description
   it declares, and the visible text with scripts, styles, and markup gone.
   Bounded so one long page cannot crowd the product facts out of a small
   model's context. */
export function extractPageText(
  html: string,
  maxChars: number = LISTING_LIMITS.sourceChars,
): { title: string; description: string; text: string } {
  const title = decodeEntities(
    /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "",
  ).trim();
  const description =
    metaContent(html, "property", "og:description") ||
    metaContent(html, "name", "description");
  const body = html
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<head[^>]*>[\s\S]*?<\/head>/gi, " ")
    .replace(/<(script|style|noscript|svg|template|iframe)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<(nav|header|footer|aside)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>|<\/(p|div|li|h[1-6]|tr|td|th|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ");
  const text = collapseWhitespace(decodeEntities(body));
  return {
    title: clampText(title, 200),
    description: clampText(description, 400),
    text: clampText(text, maxChars),
  };
}
