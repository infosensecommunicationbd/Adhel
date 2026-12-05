export type PublicSupabaseConfig = {
  url: string;
  publishableKey: string;
};

function configuredValue(value: string | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed || /your-project|replace_me|replace_only/i.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function isSupabaseConfigured(): boolean {
  const url = configuredValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const publishableKey = configuredValue(
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );
  if (!url || !publishableKey) return false;

  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "localhost"
    );
  } catch {
    return false;
  }
}

export function getPublicSupabaseConfig(): PublicSupabaseConfig {
  const url = configuredValue(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const publishableKey = configuredValue(
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  );

  if (!url || !publishableKey || !isSupabaseConfigured()) {
    throw new Error(
      "Supabase is not configured. Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY.",
    );
  }

  return { url, publishableKey };
}
