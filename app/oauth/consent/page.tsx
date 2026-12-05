import { ConsentClient } from "./consent-client";

export const dynamic = "force-dynamic";

/* OAuth 2.1 consent screen. Supabase Auth redirects here (Site URL + the
   authorization path configured in Authentication > OAuth Server) with an
   authorization_id; the client component signs the staff member in and lets
   them approve or deny the connecting app. */
export default async function ConsentPage({
  searchParams,
}: {
  searchParams: Promise<{ authorization_id?: string }>;
}) {
  const { authorization_id: authorizationId } = await searchParams;
  return <ConsentClient authorizationId={authorizationId ?? ""} />;
}
