import "server-only";

/* Server-side image intake for MCP tools. ChatGPT (or any MCP client) sends
   either a URL to fetch or base64 bytes; both are validated to the same
   JPG/PNG/WebP + 5 MB rules the buckets enforce, sniffed by magic bytes so a
   mislabeled upload cannot smuggle another content type. */

export const MCP_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

const EXTENSION_BY_TYPE: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export type FetchedImage = {
  bytes: Uint8Array;
  contentType: "image/jpeg" | "image/png" | "image/webp";
  extension: string;
};

function sniffContentType(bytes: Uint8Array): FetchedImage["contentType"] | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

function toFetchedImage(bytes: Uint8Array): FetchedImage {
  if (bytes.byteLength > MCP_IMAGE_MAX_BYTES) {
    throw new Error("The image is larger than 5 MB. Provide a smaller file.");
  }
  const contentType = sniffContentType(bytes);
  if (!contentType) {
    throw new Error("The image must be a JPG, PNG, or WebP file.");
  }
  return { bytes, contentType, extension: EXTENSION_BY_TYPE[contentType] };
}

export const MCP_IMAGE_FETCH_TIMEOUT_MS = 20_000;
/* The HTML of a product page only has to be long enough to hold its og:image
   tag; mainImageUrlFromHtml looks at the first 200 KB and no further. */
const MAX_PAGE_BYTES = 512 * 1024;
const MAX_REDIRECTS = 3;

/* An admin's own session drives these tools, but the URL is chosen by whoever
   is talking to the model, and the og:image hop lets an attacker-controlled
   page pick the second one. Without this, "fetch this image" reaches anything
   the server can reach: 127.0.0.1, the RFC1918 network, and the 169.254
   link-local range that holds cloud instance metadata.

   Hostnames are checked rather than resolved addresses — there is no resolver
   on the Workers runtime — so a public name pointing at a private address
   still gets through. It closes the direct cases, not DNS rebinding. */
function assertReachableHost(parsed: URL): void {
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const refuse = () => {
    throw new Error(
      "That link points at a private or internal address, which cannot be fetched.",
    );
  };
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    !host.includes(".") ||
    host === "::1" ||
    host === "::"
  ) {
    refuse();
  }
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (ipv4) {
    const [a, b] = ipv4.slice(1).map(Number);
    if (
      a === 0 ||
      a === 127 ||
      a === 10 ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127) ||
      a >= 224
    ) {
      refuse();
    }
  }
  /* Unique-local fc00::/7 and link-local fe80::/10, plus IPv4-mapped forms. */
  if (/^(f[cd]|fe8|fe9|fea|feb)/.test(host) && host.includes(":")) refuse();
  if (host.startsWith("::ffff:")) refuse();
}

/* Follows redirects by hand so every hop is checked, not just the first. */
async function fetchGuarded(target: URL): Promise<Response> {
  let current = target;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    assertReachableHost(current);
    const response = await fetch(current.toString(), {
      headers: FETCH_HEADERS,
      redirect: "manual",
      signal: AbortSignal.timeout(MCP_IMAGE_FETCH_TIMEOUT_MS),
    });
    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new Error("The image link redirected without a destination.");
      }
      try {
        current = new URL(location, current);
      } catch {
        throw new Error("The image link redirected to an invalid address.");
      }
      continue;
    }
    return response;
  }
  throw new Error("The image link redirected too many times.");
}

/* Stops reading once the cap is passed instead of buffering the whole body
   and measuring it afterwards, so a huge or endless response cannot exhaust
   memory before the 5 MB rule gets a chance to reject it. */
async function readCapped(response: Response, limit: number): Promise<Uint8Array> {
  const declared = Number(response.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > limit) {
    throw new Error("The image is larger than 5 MB. Provide a smaller file.");
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const once = new Uint8Array(await response.arrayBuffer());
    if (once.byteLength > limit) {
      throw new Error("The image is larger than 5 MB. Provide a smaller file.");
    }
    return once;
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel();
      throw new Error("The image is larger than 5 MB. Provide a smaller file.");
    }
    chunks.push(value);
  }
  const joined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return joined;
}

/* Some sites refuse requests without a browser-looking user agent. */
const FETCH_HEADERS = {
  Accept: "image/*, text/html;q=0.8, */*;q=0.5",
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36",
};

/* The main picture a web page advertises for itself: og:image first (what
   shops put their product photo in), then twitter:image, then a plain
   link rel=image_src. */
function mainImageUrlFromHtml(html: string, pageUrl: URL): string | null {
  const head = html.slice(0, 200_000);
  const patterns = [
    /<meta[^>]+property=["']og:image(?::secure_url)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+property=["']og:image(?::secure_url)?["']/i,
    /<meta[^>]+name=["']twitter:image(?::src)?["'][^>]+content=["']([^"']+)["']/i,
    /<meta[^>]+content=["']([^"']+)["'][^>]+name=["']twitter:image(?::src)?["']/i,
    /<link[^>]+rel=["']image_src["'][^>]+href=["']([^"']+)["']/i,
  ];
  for (const pattern of patterns) {
    const match = head.match(pattern);
    if (match?.[1]) {
      try {
        return new URL(match[1].replace(/&amp;/g, "&"), pageUrl).toString();
      } catch {
        /* Malformed URL in the tag; try the next pattern. */
      }
    }
  }
  return null;
}

export async function imageFromUrl(
  url: string,
  followedPage = false,
): Promise<FetchedImage> {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error("image_url is not a valid URL.");
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error("image_url must be an http(s) URL.");
  }

  const response = await fetchGuarded(parsed);
  if (!response.ok) {
    throw new Error(`Unable to download the image (HTTP ${response.status}).`);
  }

  /* A product-page link instead of a direct image file: pull the page's main
     picture (og:image) and fetch that instead — once, to keep it bounded. */
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("text/html")) {
    if (followedPage) {
      throw new Error("The page's advertised image was itself a web page.");
    }
    const html = new TextDecoder().decode(
      await readCapped(response, MAX_PAGE_BYTES),
    );
    const imageUrl = mainImageUrlFromHtml(html, parsed);
    if (!imageUrl) {
      throw new Error(
        "That link is a web page without a detectable product image. " +
          "Provide a direct JPG/PNG/WebP link or image_base64 instead.",
      );
    }
    return imageFromUrl(imageUrl, true);
  }

  return toFetchedImage(await readCapped(response, MCP_IMAGE_MAX_BYTES));
}

export function imageFromBase64(data: string): FetchedImage {
  const cleaned = data.replace(/^data:[^;]+;base64,/, "").replace(/\s/g, "");
  let binary: string;
  try {
    binary = atob(cleaned);
  } catch {
    throw new Error("image_base64 is not valid base64 data.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return toFetchedImage(bytes);
}

/* One entry point for every image-accepting tool: exactly one source. */
export async function resolveImageInput(args: {
  image_url?: unknown;
  image_base64?: unknown;
}): Promise<FetchedImage> {
  const url = typeof args.image_url === "string" ? args.image_url.trim() : "";
  const base64 =
    typeof args.image_base64 === "string" ? args.image_base64.trim() : "";
  if (url && base64) {
    throw new Error("Provide either image_url or image_base64, not both.");
  }
  if (url) return imageFromUrl(url);
  if (base64) return imageFromBase64(base64);
  throw new Error("Provide image_url (a link) or image_base64 (file data).");
}

/* A web page as text, for the listing assistant: same host guard, redirect
   walk, and byte cap as the image path, so "read this product page" can
   reach exactly what "fetch this image" can and nothing more. Anything that
   is not HTML is refused rather than handed to a model as if it were prose. */
export async function fetchGuardedPage(
  link: string,
): Promise<{ url: string; html: string }> {
  let parsed: URL;
  try {
    parsed = new URL(link);
  } catch {
    throw new Error("The source link is not a valid address.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("The source link must start with http:// or https://.");
  }
  const response = await fetchGuarded(parsed);
  if (!response.ok) {
    throw new Error(`The source page answered ${response.status}.`);
  }
  const contentType = response.headers.get("content-type") ?? "";
  if (!/text\/html|application\/xhtml/i.test(contentType)) {
    throw new Error("The source link is not a web page.");
  }
  const bytes = await readCapped(response, MAX_PAGE_BYTES);
  return { url: response.url || parsed.toString(), html: new TextDecoder().decode(bytes) };
}
