import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { isMaintenanceExemptPath } from "./lib/store-status";

/* Three jobs. The first two are about which address a request arrived on;
   the third is the maintenance switch.

   1. Vercel serves this build under adhel-one.vercel.app and its project
      aliases as well as www.adhelmart.com. Every copy declares the domain as
      canonical, but a crawler that keeps finding the .vercel.app copy keeps
      it in the index; a permanent redirect is the signal Google acts on
      fastest, and it moves shoppers who bookmarked the old address too.
      Only page fetches move: the MCP connector, its OAuth documents, the
      Supabase auth callbacks, and the scanner app's APK are all reached at
      the Vercel address by clients that were given exactly that URL, so
      those paths are left where they are. Preview deployments keep their
      own address so a branch can still be looked at before it ships.

   2. AI apps (ChatGPT, Claude) are routinely given the bare site domain
      instead of the full MCP URL. An MCP handshake is a JSON POST, which the
      storefront homepage never receives, so those are routed to the real
      endpoint at /api/mcp instead of being answered with the shop's HTML. */

export const config = {
  matcher: ["/((?!_next/|api/|[.]well-known/|oauth/|auth/|app/).*)"],
};

const CANONICAL_HOST = "www.adhelmart.com";

function isVercelHost(host: string): boolean {
  return /(^|\.)vercel\.app$/i.test(host);
}

/* The Cloudflare Worker serves a second copy of the storefront on its own
   workers.dev address. It stays reachable as a fallback, but it must not sit
   in search results as a duplicate of the shop. */
function isWorkerHost(host: string): boolean {
  return /\.workers\.dev$/i.test(host);
}

function pass(host: string, response: NextResponse): NextResponse {
  if (isWorkerHost(host)) {
    response.headers.set("X-Robots-Tag", "noindex, nofollow");
  }
  return response;
}

/* 3. Maintenance mode. The switch is a row in store_settings, read here with
      the publishable key exactly as the storefront's own server reads are, and
      remembered for a few seconds per edge instance so the gate costs almost
      nothing per request. A read that fails leaves the shop open: a flag that
      cannot be fetched must never take the storefront down. Only shopper
      pages are gated; see isMaintenanceExemptPath for what is left alone. */
const MAINTENANCE_CACHE_MS = 15_000;
let maintenanceCache: { closed: boolean; until: number } | null = null;

async function maintenanceModeOn(): Promise<boolean> {
  const now = Date.now();
  if (maintenanceCache && maintenanceCache.until > now) {
    return maintenanceCache.closed;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
  let closed = false;
  if (url && key) {
    try {
      const base = url.endsWith("/") ? url.slice(0, -1) : url;
      const response = await fetch(
        base + "/rest/v1/store_settings?select=maintenance_mode&limit=1",
        {
          headers: { apikey: key, Authorization: "Bearer " + key },
          cache: "no-store",
        },
      );
      if (response.ok) {
        const rows = (await response.json()) as Array<{
          maintenance_mode?: unknown;
        }>;
        closed = Array.isArray(rows) && rows[0]?.maintenance_mode === true;
      }
    } catch {
      closed = false;
    }
  }
  maintenanceCache = { closed, until: now + MAINTENANCE_CACHE_MS };
  return closed;
}

export async function middleware(request: NextRequest) {
  const host = (request.headers.get("host") ?? "").toLowerCase();
  const method = request.method;

  /* Category rename: House Hold → Household. Old links and bookmarks keep working. */
  if (
    (method === "GET" || method === "HEAD") &&
    request.nextUrl.pathname.toLowerCase() === "/category/house-hold"
  ) {
    const target = request.nextUrl.clone();
    target.pathname = "/category/household";
    return NextResponse.redirect(target, 308);
  }

  if (
    (method === "GET" || method === "HEAD") &&
    isVercelHost(host) &&
    process.env.VERCEL_ENV !== "preview"
  ) {
    const target = new URL(request.url);
    target.protocol = "https:";
    target.host = CANONICAL_HOST;
    return NextResponse.redirect(target, 308);
  }

  /* Closed for maintenance: every shopper page is answered by
     app/maintenance/route.ts (a 503 with Retry-After). Staff, auth, API and
     static paths are left alone. */
  if (
    (method === "GET" || method === "HEAD") &&
    !isMaintenanceExemptPath(request.nextUrl.pathname) &&
    (await maintenanceModeOn())
  ) {
    return pass(host, NextResponse.rewrite(new URL("/maintenance", request.url)));
  }

  if (request.nextUrl.pathname !== "/") return pass(host, NextResponse.next());
  if (method !== "POST" && method !== "DELETE") {
    return pass(host, NextResponse.next());
  }
  const contentType = request.headers.get("content-type") ?? "";
  const accept = request.headers.get("accept") ?? "";
  const looksLikeMcp =
    contentType.includes("json") ||
    accept.includes("application/json") ||
    accept.includes("text/event-stream");
  if (!looksLikeMcp) return pass(host, NextResponse.next());
  return pass(host, NextResponse.rewrite(new URL("/api/mcp", request.url)));
}
