import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  if (!isSupabaseConfigured()) {
    return Response.json(
      {
        status: "not_configured",
        message: "Supabase environment values are not configured.",
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }

  try {
    const supabase = await createClient();
    /* Exercise the anonymous reads the storefront actually needs. A table
       HEAD request can succeed with zero RLS-visible rows even when an RPC or
       a later migration is missing, which previously produced a false green
       health status followed by silent preview data in the browser. */
    const checks = await Promise.all([
      supabase.rpc("get_storefront_catalog"),
      supabase.rpc("get_hero_banner_config"),
      supabase.rpc("get_homepage_sections"),
    ]);
    const error = checks.find((result) => result.error)?.error;
    const catalog = checks[0].data as unknown;
    const catalogShapeIsCurrent = Array.isArray(catalog);

    if (error || !catalogShapeIsCurrent) {
      return Response.json(
        {
          status: "degraded",
          message: "Supabase responded, but a required storefront read failed.",
        },
        {
          status: 503,
          headers: { "Cache-Control": "no-store" },
        },
      );
    }

    return Response.json(
      {
        status: "connected",
        message: "Supabase database connection is healthy.",
      },
      {
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch {
    return Response.json(
      {
        status: "degraded",
        message: "Supabase could not be reached.",
      },
      {
        status: 503,
        headers: { "Cache-Control": "no-store" },
      },
    );
  }
}
