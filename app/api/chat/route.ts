/* The shop assistant's model call.

   Ollama stays behind this route rather than being reached from the browser:
   the host never leaves the server, the shortlist of products the answer is
   grounded on is picked here from the live catalog, and the product cards the
   widget renders come from that same shortlist rather than from anything the
   model wrote. A model that hallucinates a price cannot put it on a card.

   Configure OLLAMA_BASE_URL (and optionally OLLAMA_MODEL, OLLAMA_API_KEY). With
   it unset the route answers not_configured and the widget shows the shop's
   email and WhatsApp instead — the same honesty rule the storefront follows for
   an unreachable catalog. */

import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";
import { loadDeliverySettings } from "@/lib/supabase/delivery-settings";
import type { DeliverySettings } from "@/lib/commerce-totals";
import {
  loadStorefrontCatalog,
  toStorefrontProducts,
} from "@/lib/supabase/catalog";
import { deriveCategories, type Product } from "@/app/data";
import { configuredOllama, ollamaHeaders } from "@/lib/ollama";
import {
  buildStoreContext,
  buildSystemPrompt,
  searchCatalog,
  toAssistantProduct,
} from "@/lib/chat/store-knowledge";

export const dynamic = "force-dynamic";

/* Long enough for a slow local model to finish a short answer, short enough
   that a dead host does not hold a shopper's browser open. */
const MODEL_TIMEOUT_MS = 90_000;
const MAX_TURNS = 8;
const MAX_MESSAGE_CHARS = 1_000;
const CATALOG_TTL_MS = 60_000;
/* Eight turns of a thousand characters plus a name is comfortably under this.
   The endpoint is public and every accepted call is a metered request to the
   model host, so an oversized body is refused before it is parsed. */
const MAX_BODY_BYTES = 24_000;
/* Best-effort flood control. Serverless instances are ephemeral and there are
   many, so this is not a global limit and is not meant to be — it is the cap
   that can be enforced without standing up shared state, and it stops one
   source hammering a single warm instance into a run of billed model calls.
   A real limit belongs at the edge/WAF. */
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX_REQUESTS = 12;
const recentRequests = new Map<string, number[]>();

function rateLimited(request: Request): boolean {
  const source =
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "unknown";
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const hits = (recentRequests.get(source) ?? []).filter(
    (stamp) => stamp > cutoff,
  );
  hits.push(now);
  recentRequests.set(source, hits);
  /* The map is per-instance and would otherwise grow for the life of the
     instance, so retire sources that have gone quiet. */
  if (recentRequests.size > 500) {
    for (const [key, stamps] of recentRequests) {
      if (!stamps.some((stamp) => stamp > cutoff)) recentRequests.delete(key);
    }
  }
  return hits.length > RATE_LIMIT_MAX_REQUESTS;
}

type ChatTurn = { role: "user" | "assistant"; content: string };

function jsonError(code: string, message: string, status: number): Response {
  return Response.json(
    { code, message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

/* One catalog read serves every conversation for a minute. Worker isolates are
   reused between requests, so a busy chat costs one RPC rather than one per
   message; a failed refresh keeps serving the last good copy instead of
   silently answering as though the shop stocked nothing. */
let catalogCache: {
  at: number;
  catalog: Product[];
  delivery: DeliverySettings | null;
} | null = null;

/* The delivery figures ride the same cache and the same round trip: the
   assistant quotes them in nearly every answer, and a charge read a minute ago
   is still the charge checkout will apply. */
async function loadCatalog(): Promise<{
  catalog: Product[];
  delivery: DeliverySettings | null;
}> {
  if (!isSupabaseConfigured()) return { catalog: [], delivery: null };
  const now = Date.now();
  if (catalogCache && now - catalogCache.at < CATALOG_TTL_MS) {
    return { catalog: catalogCache.catalog, delivery: catalogCache.delivery };
  }
  try {
    const client = await createClient();
    const [catalog, delivery] = await Promise.all([
      loadStorefrontCatalog(client).then(toStorefrontProducts),
      loadDeliverySettings(client).catch(() => null),
    ]);
    catalogCache = { at: now, catalog, delivery };
    return { catalog, delivery };
  } catch {
    return {
      catalog: catalogCache?.catalog ?? [],
      delivery: catalogCache?.delivery ?? null,
    };
  }
}

function readTurns(value: unknown): ChatTurn[] | null {
  if (!Array.isArray(value)) return null;
  const turns: ChatTurn[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") return null;
    const { role, content } = entry as { role?: unknown; content?: unknown };
    if (role !== "user" && role !== "assistant") return null;
    if (typeof content !== "string") return null;
    const trimmed = content.trim();
    if (!trimmed) continue;
    turns.push({ role, content: trimmed.slice(0, MAX_MESSAGE_CHARS) });
  }
  /* Only the tail is sent on: a long thread would crowd the store knowledge out
     of a small model's context, and the shop's rules matter more than turn six. */
  return turns.slice(-MAX_TURNS);
}

function encodeEvent(event: Record<string, unknown>): Uint8Array {
  return new TextEncoder().encode(`${JSON.stringify(event)}\n`);
}

export async function POST(request: Request): Promise<Response> {
  const ollama = configuredOllama();
  if (!ollama) {
    return jsonError(
      "not_configured",
      "The shop assistant is not connected right now.",
      503,
    );
  }

  if (rateLimited(request)) {
    return jsonError(
      "rate_limited",
      "Too many messages just now. Please wait a moment and try again.",
      429,
    );
  }

  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return jsonError("too_large", "That message is too long.", 413);
  }

  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return jsonError("too_large", "That message is too long.", 413);
    }
    body = JSON.parse(raw);
  } catch {
    return jsonError("bad_request", "The request could not be read.", 400);
  }

  const { name, messages } = (body ?? {}) as {
    name?: unknown;
    messages?: unknown;
  };
  const customerName = typeof name === "string" ? name.trim().slice(0, 60) : "";
  const turns = readTurns(messages);
  if (!turns?.length || turns[turns.length - 1].role !== "user") {
    return jsonError("bad_request", "Send at least one customer message.", 400);
  }

  const question = turns[turns.length - 1].content;
  const { catalog, delivery } = await loadCatalog();
  const matches = searchCatalog(catalog, question);
  const systemPrompt = buildSystemPrompt({
    customerName,
    context: buildStoreContext({
      catalog,
      categories: deriveCategories(catalog),
      matches,
      delivery: delivery ?? undefined,
    }),
  });

  let upstream: Response;
  try {
    upstream = await fetch(`${ollama.base}/api/chat`, {
      method: "POST",
      headers: ollamaHeaders(ollama),
      body: JSON.stringify({
        model: ollama.model,
        stream: true,
        keep_alive: "10m",
        /* Low temperature because every useful answer is already in the prompt;
           the model's job is to select and phrase, not to invent. The token
           ceiling is generous rather than tight: a reasoning model spends part
           of it thinking before it writes a word, and a budget that runs out
           mid-thought reaches the shopper as no answer at all. Brevity is asked
           for in the prompt, where a model can honour it by stopping. */
        options: { temperature: 0.2, num_predict: 500 },
        messages: [{ role: "system", content: systemPrompt }, ...turns],
      }),
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    });
  } catch {
    return jsonError(
      "unreachable",
      "The shop assistant could not be reached.",
      503,
    );
  }

  const upstreamBody = upstream.body;
  if (!upstream.ok || !upstreamBody) {
    /* A rejected key and a dead host both used to reach the shopper as "could
       not be reached", and the two are fixed in different places — one in the
       host's dashboard, one in ours. The status is logged with the host's own
       words so whoever is looking does not have to guess; the key itself is
       never written down. */
    const detail = await upstream.text().then(
      (text) => text.trim().slice(0, 300),
      () => "",
    );
    console.error(
      `[chat] ${ollama.base} answered ${upstream.status} for model ${ollama.model}: ${detail}`,
    );
    if (upstream.status === 401 || upstream.status === 403) {
      return jsonError(
        "unreachable",
        "The assistant host rejected the shop's API key.",
        503,
      );
    }
    return jsonError(
      "unreachable",
      upstream.status === 404
        ? `The model "${ollama.model}" is not installed on the assistant host.`
        : "The shop assistant could not be reached.",
      503,
    );
  }

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      /* Cards first, so the shopper sees real products while the sentence is
         still being written. */
      controller.enqueue(
        encodeEvent({
          type: "products",
          products: matches.map(toAssistantProduct),
        }),
      );

      const reader = upstreamBody.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let wroteText = false;

      const emitLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const parsed = JSON.parse(trimmed) as {
            message?: { content?: unknown };
            error?: unknown;
          };
          if (typeof parsed.error === "string") {
            controller.enqueue(
              encodeEvent({ type: "error", message: parsed.error }),
            );
            return;
          }
          const text = parsed.message?.content;
          if (typeof text === "string" && text) {
            wroteText = true;
            controller.enqueue(encodeEvent({ type: "delta", text }));
          }
        } catch {
          /* Ollama emits one JSON object per line; a partial line is simply the
             next chunk's problem, and anything else is not ours to show. */
        }
      };

      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split("\n");
          buffer = lines.pop() ?? "";
          for (const line of lines) emitLine(line);
        }
        if (buffer) emitLine(buffer);
        if (!wroteText) {
          controller.enqueue(
            encodeEvent({
              type: "error",
              message: "The shop assistant did not send an answer.",
            }),
          );
        }
      } catch {
        controller.enqueue(
          encodeEvent({
            type: "error",
            message: "The answer was cut off before it finished.",
          }),
        );
      } finally {
        controller.enqueue(encodeEvent({ type: "done" }));
        reader.releaseLock();
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      /* Nothing between here and the browser may buffer a token stream. */
      "X-Accel-Buffering": "no",
    },
  });
}
