import { isSupabaseConfigured } from "../../lib/supabase/env";
import { createPublicClient } from "../../lib/supabase/public-server";
import { loadStoreStatus } from "../../lib/supabase/store-settings";
import { SITE_NAME } from "../../lib/seo/site";
import { STORE_CONTACT } from "../../lib/store-contact";
import {
  defaultStoreStatus,
  renderMaintenancePage,
} from "../../lib/store-status";

/* The page shoppers get while the shop is closed. middleware.ts rewrites every
   shopper route here once store_settings.maintenance_mode is on; the status
   is then 503 with Retry-After, which tells search engines to keep the shop's
   listings and look again later. Opened directly while the shop is open it
   is the preview Settings > Maintenance links to, served as an ordinary 200
   with a banner saying so. Never cached: the switch has to show within the
   middleware's own few seconds, not after a revalidation window. */
export const dynamic = "force-dynamic";

export async function GET() {
  let status = defaultStoreStatus;
  if (isSupabaseConfigured()) {
    try {
      status = await loadStoreStatus(createPublicClient());
    } catch {
      /* The switch could not be read: show the page as a preview rather than
         claim the shop is closed. */
    }
  }

  const html = renderMaintenancePage({
    message: status.maintenanceMessage,
    siteName: SITE_NAME,
    email: STORE_CONTACT.email,
    whatsapp: STORE_CONTACT.whatsapp,
    whatsappLink: STORE_CONTACT.whatsappLink,
    logoUrl: "/adhel-logo.png",
    preview: !status.maintenanceMode,
  });

  return new Response(html, {
    status: status.maintenanceMode ? 503 : 200,
    headers: {
      "content-type": "text/html; charset=utf-8",
      "cache-control": "no-store",
      "x-robots-tag": "noindex, nofollow",
      ...(status.maintenanceMode ? { "retry-after": "600" } : {}),
    },
  });
}
