/* The staff portal's listing assistant: a signed-in admin or manager sends
   what they know about a product and gets back a draft description, search
   title, search description, and tag list to review.

   Staff-only, and through their own session token — the same bearer check
   the MCP connector makes, with managers allowed in because managers may
   already edit products in the portal. The model call itself lives in
   lib/listing/assistant.ts, shared with the MCP's draft_product_listing
   tool, so both doors produce the same draft under the same rules. */

import { isSupabaseConfigured } from "@/lib/supabase/env";
import { McpAuthError, authenticateStaffRequest } from "@/lib/mcp/auth";
import {
  ListingAssistantError,
  draftProductListing,
  type ListingErrorCode,
} from "@/lib/listing/assistant";
import { LISTING_LIMITS, type ListingFacts } from "@/lib/listing/format";

export const dynamic = "force-dynamic";
/* A local model can take half a minute on a long product; Vercel's default
   function budget is shorter than that, and a draft cut off at the platform
   limit reaches the portal as a blank failure. */
export const maxDuration = 60;

const LISTING_ROLES: ReadonlySet<string> = new Set(["admin", "manager"]);
const MAX_BODY_BYTES = 32_000;
const MAX_VARIANTS = 12;

const STATUS_BY_CODE: Record<ListingErrorCode, number> = {
  not_configured: 503,
  unreachable: 503,
  bad_source: 422,
  no_answer: 502,
};

function jsonError(code: string, message: string, status: number): Response {
  return Response.json(
    { code, message },
    { status, headers: { "Cache-Control": "no-store" } },
  );
}

function text(value: unknown, max: number): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
}

export async function POST(request: Request): Promise<Response> {
  if (!isSupabaseConfigured()) {
    return jsonError(
      "not_configured",
      "The listing assistant needs the shop's database connection.",
      503,
    );
  }

  try {
    await authenticateStaffRequest(
      request,
      LISTING_ROLES,
      "Only an active admin or manager can use the listing assistant.",
    );
  } catch (error) {
    if (error instanceof McpAuthError) {
      return jsonError("forbidden", error.message, error.status);
    }
    throw error;
  }

  const declaredLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return jsonError("too_large", "That request is too long.", 413);
  }

  let body: Record<string, unknown>;
  try {
    const raw = await request.text();
    if (raw.length > MAX_BODY_BYTES) {
      return jsonError("too_large", "That request is too long.", 413);
    }
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object") throw new Error("not an object");
    body = parsed as Record<string, unknown>;
  } catch {
    return jsonError("bad_request", "The request could not be read.", 400);
  }

  const name = text(body.name, 160);
  if (!name) {
    return jsonError("bad_request", "Give the product a name first.", 400);
  }

  const variants = Array.isArray(body.variants)
    ? body.variants
        .map((entry) => text(entry, 60))
        .filter((entry): entry is string => Boolean(entry))
        .slice(0, MAX_VARIANTS)
    : undefined;

  const sourceUrl = text(body.source_url, 2_000);
  if (sourceUrl && !/^https?:\/\//i.test(sourceUrl)) {
    return jsonError(
      "bad_request",
      "The source link must start with http:// or https://.",
      400,
    );
  }

  const facts: ListingFacts = {
    name,
    brand: text(body.brand, 80),
    category: text(body.category, 80),
    unit: text(body.unit, 40),
    variants,
    notes: text(body.notes, LISTING_LIMITS.notes),
    existingDescription: text(
      body.existing_description,
      LISTING_LIMITS.description,
    ),
  };

  try {
    const result = await draftProductListing({ facts, sourceUrl });
    return Response.json(result, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof ListingAssistantError) {
      return jsonError(error.code, error.message, STATUS_BY_CODE[error.code]);
    }
    console.error(
      `[listing] draft failed: ${error instanceof Error ? error.message : "unknown"}`,
    );
    return jsonError("failed", "The draft could not be written just now.", 500);
  }
}
