import { NextResponse } from "next/server";
import { createClient } from "../../../lib/supabase/server";
import { isSupabaseConfigured } from "../../../lib/supabase/env";

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const next = url.searchParams.get("next");
  const destination = safeDestination(next);

  if (!isSupabaseConfigured() || !code) {
    return NextResponse.redirect(new URL(destination, url.origin));
  }

  const client = await createClient();
  const { error } = await client.auth.exchangeCodeForSession(code);

  if (error) {
    const target = new URL(destination, url.origin);
    target.searchParams.set("auth_error", "Unable to complete sign in");
    return NextResponse.redirect(target);
  }

  return NextResponse.redirect(new URL(destination, url.origin));
}

function safeDestination(value: string | null): string {
  if (!value?.startsWith("/") || value.startsWith("//")) return "/account";
  try {
    const parsed = new URL(value, "https://adhel.local");
    if (parsed.origin !== "https://adhel.local") return "/account";
    return `${parsed.pathname}${parsed.search}${parsed.hash}`;
  } catch {
    return "/account";
  }
}
