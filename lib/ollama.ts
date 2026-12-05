/* Where the shop's model lives, read once for every route that talks to it.

   OLLAMA_BASE_URL is server-only on purpose: the host is never reached from
   the browser, so a shopper's page cannot be pointed at it. OLLAMA_MODEL and
   OLLAMA_API_KEY are optional. With the URL unset every caller answers
   not_configured rather than pretending. */

export const DEFAULT_OLLAMA_MODEL = "llama3.2";

export type OllamaConfig = { base: string; model: string; apiKey?: string };

export function configuredOllama(): OllamaConfig | null {
  const raw = process.env.OLLAMA_BASE_URL?.trim();
  if (!raw) return null;
  try {
    const url = new URL(raw);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return {
      base: raw.replace(/\/+$/, ""),
      model: process.env.OLLAMA_MODEL?.trim() || DEFAULT_OLLAMA_MODEL,
      apiKey: process.env.OLLAMA_API_KEY?.trim() || undefined,
    };
  } catch {
    return null;
  }
}

export function ollamaHeaders(config: OllamaConfig): Record<string, string> {
  return {
    "Content-Type": "application/json",
    ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
  };
}
