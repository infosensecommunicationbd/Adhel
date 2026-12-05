import "server-only";

/* The listing assistant's network half: gathers what can be read about a
   product, asks the shop's model for a draft, and hands back only what
   ./format.ts is willing to keep.

   Three things it will not do. It never answers without a model — with
   OLLAMA_BASE_URL unset the caller gets not_configured, the same rule the
   shop assistant follows. It never fetches an address the image tools would
   refuse: source pages go through the same host guard. And it never saves
   anything: the draft goes back to the portal or the MCP client, and a person
   decides. */

import { configuredOllama, ollamaHeaders } from "../ollama";
import { fetchGuardedPage } from "../mcp/images";
import {
  buildListingPrompt,
  extractPageText,
  parseDraftJson,
  type ListingDraft,
  type ListingFacts,
  type ListingSource,
} from "./format";

export type ListingErrorCode =
  | "not_configured"
  | "bad_source"
  | "unreachable"
  | "no_answer";

export class ListingAssistantError extends Error {
  constructor(
    readonly code: ListingErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "ListingAssistantError";
  }
}

export type ListingResult = {
  draft: ListingDraft;
  /* What the draft was allowed to read, so the person reviewing it can see
     where a claim came from. */
  sources: { url: string; title: string }[];
  model: string;
  /* Whether a web search ran. False when no search key is configured, so the
     portal can say "drafted from your details only" rather than implying the
     internet was consulted. */
  searched: boolean;
};

/* A slow local model needs the room; a dead host must not hold the portal. */
const MODEL_TIMEOUT_MS = 90_000;
const SEARCH_TIMEOUT_MS = 15_000;
/* Pages read per draft when search is on. Two is enough to corroborate a
   pack size; five would spend most of a small model's context on boilerplate. */
const MAX_SEARCH_PAGES = 2;

/* Brave's web search API is the optional "from the internet" half. The key
   is server-only; without it the assistant drafts from the shop's own facts
   and any link staff paste, and says so. */
export function webSearchConfigured(): boolean {
  return Boolean(process.env.BRAVE_SEARCH_API_KEY?.trim());
}

type SearchHit = { url: string; title: string; snippet: string };

async function searchWeb(query: string): Promise<SearchHit[]> {
  const key = process.env.BRAVE_SEARCH_API_KEY?.trim();
  if (!key) return [];
  const url = new URL("https://api.search.brave.com/res/v1/web/search");
  url.searchParams.set("q", query);
  url.searchParams.set("count", "5");
  url.searchParams.set("safesearch", "strict");
  url.searchParams.set("text_decorations", "false");
  try {
    const response = await fetch(url, {
      headers: { Accept: "application/json", "X-Subscription-Token": key },
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!response.ok) {
      console.error(`[listing] web search answered ${response.status}`);
      return [];
    }
    const payload = (await response.json()) as {
      web?: {
        results?: { url?: unknown; title?: unknown; description?: unknown }[];
      };
    };
    return (payload.web?.results ?? []).flatMap((hit) => {
      if (typeof hit.url !== "string" || !/^https?:\/\//i.test(hit.url)) {
        return [];
      }
      return [
        {
          url: hit.url,
          title: typeof hit.title === "string" ? hit.title : "",
          snippet: typeof hit.description === "string" ? hit.description : "",
        },
      ];
    });
  } catch (error) {
    console.error(
      `[listing] web search failed: ${error instanceof Error ? error.message : "unknown"}`,
    );
    return [];
  }
}

async function readPage(link: string): Promise<ListingSource> {
  const page = await fetchGuardedPage(link);
  const extracted = extractPageText(page.html);
  return {
    url: page.url,
    title: extracted.title,
    excerpt: [extracted.description, extracted.text].filter(Boolean).join("\n"),
  };
}

function hostOf(link: string): string {
  try {
    return new URL(link).hostname.toLowerCase();
  } catch {
    return "";
  }
}

export async function draftProductListing({
  facts,
  sourceUrl,
}: {
  facts: ListingFacts;
  sourceUrl?: string;
}): Promise<ListingResult> {
  const ollama = configuredOllama();
  if (!ollama) {
    throw new ListingAssistantError(
      "not_configured",
      "The AI model host is not configured (OLLAMA_BASE_URL).",
    );
  }

  const sources: ListingSource[] = [];
  if (sourceUrl) {
    try {
      sources.push(await readPage(sourceUrl));
    } catch (error) {
      throw new ListingAssistantError(
        "bad_source",
        error instanceof Error
          ? error.message
          : "The source link could not be read.",
      );
    }
  }

  const searched = webSearchConfigured();
  if (searched) {
    const query = [facts.brand, facts.name, facts.variants?.[0]]
      .filter((part): part is string => Boolean(part && part.trim()))
      .join(" ");
    const hits = await searchWeb(query);
    const skipHost = sourceUrl ? hostOf(sourceUrl) : "";
    let read = 0;
    for (const hit of hits) {
      if (read >= MAX_SEARCH_PAGES) break;
      if (skipHost && hostOf(hit.url) === skipHost) continue;
      try {
        sources.push(await readPage(hit.url));
      } catch {
        /* A page that will not load still contributes what the search
           engine printed for it; a snippet is a fact the page stated. */
        if (!hit.snippet) continue;
        sources.push({ url: hit.url, title: hit.title, excerpt: hit.snippet });
      }
      read += 1;
    }
  }

  const prompt = buildListingPrompt({ facts, sources });

  let upstream: Response;
  try {
    upstream = await fetch(`${ollama.base}/api/chat`, {
      method: "POST",
      headers: ollamaHeaders(ollama),
      body: JSON.stringify({
        model: ollama.model,
        stream: false,
        /* Ollama constrains the output to valid JSON; the parser still copes
           with a model that wraps it, because not every host honours this. */
        format: "json",
        keep_alive: "10m",
        options: { temperature: 0.3, num_predict: 700 },
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
      }),
      signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
    });
  } catch {
    throw new ListingAssistantError(
      "unreachable",
      "The AI model host could not be reached.",
    );
  }

  if (!upstream.ok) {
    const detail = await upstream.text().then(
      (text) => text.trim().slice(0, 300),
      () => "",
    );
    console.error(
      `[listing] ${ollama.base} answered ${upstream.status} for model ${ollama.model}: ${detail}`,
    );
    throw new ListingAssistantError(
      "unreachable",
      upstream.status === 404
        ? `The model "${ollama.model}" is not installed on the AI host.`
        : upstream.status === 401 || upstream.status === 403
          ? "The AI host rejected the shop's API key."
          : "The AI model host could not be reached.",
    );
  }

  let content = "";
  try {
    const payload = (await upstream.json()) as {
      message?: { content?: unknown };
      error?: unknown;
    };
    if (typeof payload.error === "string") {
      throw new ListingAssistantError("no_answer", payload.error);
    }
    content =
      typeof payload.message?.content === "string"
        ? payload.message.content
        : "";
  } catch (error) {
    if (error instanceof ListingAssistantError) throw error;
    throw new ListingAssistantError(
      "no_answer",
      "The AI model sent an answer that could not be read.",
    );
  }

  const draft = parseDraftJson(content);
  if (!draft) {
    throw new ListingAssistantError(
      "no_answer",
      "The AI model did not return a usable draft. Try again or add a few more details.",
    );
  }

  return {
    draft,
    sources: sources.map((source) => ({
      url: source.url,
      title: source.title,
    })),
    model: ollama.model,
    searched,
  };
}
