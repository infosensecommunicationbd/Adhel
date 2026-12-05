/* The one address search engines are told about.

   The same build is served from two hostnames — the Vercel project the shop
   actually uses and the secondary Cloudflare Worker — so an origin derived from
   the incoming request would make each copy canonicalise to itself, and the two
   would compete as duplicates of one another. This constant is therefore fixed
   rather than read from headers: whichever host answers, the canonical URL,
   the sitemap, and every absolute link point at the real shop.

   The shop's own domain is the canonical one: adhelmart.com and the Vercel
   hostnames all serve this build, and until this pointed at www.adhelmart.com
   every copy told Google the .vercel.app address was the real shop — which is
   why that address, not the domain, was the one ranking. The apex redirects
   to www at the edge and middleware.ts sends the Vercel hosts here too.

   NEXT_PUBLIC_SITE_URL overrides it, so moving domains is one env var rather
   than an edit here. */

const FALLBACK_ORIGIN = "https://www.adhelmart.com";

function normalise(value: string): string {
  const trimmed = value.trim().replace(/\/+$/, "");
  if (!trimmed) return FALLBACK_ORIGIN;
  return /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`;
}

export const SITE_ORIGIN = normalise(
  process.env.NEXT_PUBLIC_SITE_URL ?? FALLBACK_ORIGIN,
);

export const SITE_NAME = "Adhel Mart";

/* Search engines need one absolute form of every address, and Next resolves a
   relative canonical against metadataBase — but sitemaps, JSON-LD, and OG tags
   have no such base, so they come through here. */
export function absoluteUrl(path: string): string {
  if (!path) return SITE_ORIGIN;
  if (/^https?:\/\//i.test(path)) return path;
  return `${SITE_ORIGIN}${path.startsWith("/") ? path : `/${path}`}`;
}
