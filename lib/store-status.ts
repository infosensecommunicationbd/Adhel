/* Maintenance mode, the pure part: what the store_settings row means, which
   paths the gate leaves alone, and the page shoppers see while the shop is
   closed. No runtime imports, so the unit tests load it directly and the
   middleware bundle stays small. Reading and saving the row is in
   lib/supabase/store-settings.ts. */

export type StoreStatus = {
  maintenanceMode: boolean;
  /* Empty means DEFAULT_MAINTENANCE_MESSAGE is shown. */
  maintenanceMessage: string;
};

export const MAX_MAINTENANCE_MESSAGE_LENGTH = 300;

export const DEFAULT_MAINTENANCE_MESSAGE =
  "We're doing a little maintenance on the shop and will be back very soon. Thank you for your patience.";

export const defaultStoreStatus: StoreStatus = {
  maintenanceMode: false,
  maintenanceMessage: "",
};

/* Anything but an explicit true is "open": the shop must never close itself
   because a value failed to arrive. */
export function toStoreStatus(row: unknown): StoreStatus {
  if (!row || typeof row !== "object") return defaultStoreStatus;
  const record = row as Record<string, unknown>;
  const message =
    typeof record.maintenance_message === "string"
      ? record.maintenance_message.trim().slice(0, MAX_MAINTENANCE_MESSAGE_LENGTH)
      : "";
  return {
    maintenanceMode: record.maintenance_mode === true,
    maintenanceMessage: message,
  };
}

/* The paths the gate never touches. The staff portal and its sign-in, the
   auth callbacks, every API route (the chat widget's server side, the MCP
   connector), the scanner's download, Next's own assets, and any static file
   (favicon, product photos, robots.txt, sitemap.xml): a closed shop still
   needs its crawl directives and its logo. */
const EXEMPT_PREFIXES = [
  "/staff-portal",
  "/maintenance",
  "/api",
  "/auth",
  "/oauth",
  "/app",
  "/_next",
  "/.well-known",
];

export function isMaintenanceExemptPath(pathname: string): boolean {
  const path = pathname.toLowerCase();
  for (const prefix of EXEMPT_PREFIXES) {
    if (path === prefix || path.startsWith(prefix + "/")) return true;
  }
  const lastSegment = path.slice(path.lastIndexOf("/") + 1);
  return lastSegment.includes(".");
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export type MaintenancePageInput = {
  message: string;
  siteName: string;
  email: string;
  whatsapp: string;
  whatsappLink: string;
  logoUrl: string;
  /* True when the shop is actually open and this is the Settings preview. */
  preview: boolean;
};

/* A self-contained page: no stylesheet, no script, no link into the shop. It
   is served with a 503 while the shop is closed, so nothing on it may depend
   on an asset the gate would also answer with this page. */
export function renderMaintenancePage(input: MaintenancePageInput): string {
  const message = escapeHtml(
    input.message.trim() ? input.message.trim() : DEFAULT_MAINTENANCE_MESSAGE,
  );
  const siteName = escapeHtml(input.siteName);
  const email = escapeHtml(input.email);
  const whatsapp = escapeHtml(input.whatsapp);
  const whatsappLink = escapeHtml(input.whatsappLink);
  const logoUrl = escapeHtml(input.logoUrl);
  const previewBanner = input.preview
    ? '<p class="preview">Preview: the shop is open right now. This is what shoppers see while maintenance mode is switched on.</p>'
    : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>${siteName}: back soon</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 24px 16px; background: #fff7f7; color: #1f1f1f; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  main { width: 100%; max-width: 520px; background: #ffffff; border: 1px solid #f3d3d6; border-radius: 20px; padding: 36px 28px; text-align: center; box-shadow: 0 18px 50px rgba(212, 21, 32, 0.08); }
  img { width: 160px; max-width: 70%; height: auto; margin: 0 auto 20px; display: block; }
  h1 { font-size: 1.6rem; margin: 0 0 12px; color: #d41520; }
  p { font-size: 1.05rem; line-height: 1.55; margin: 0 0 20px; }
  .contact { font-size: 0.95rem; color: #555; border-top: 1px solid #f3d3d6; padding-top: 18px; margin: 0; }
  .contact a { color: #d41520; text-decoration: none; font-weight: 600; }
  .preview { background: #fff3cd; color: #6b4f00; border: 1px solid #ffe08a; border-radius: 10px; padding: 10px 14px; font-size: 0.9rem; margin: 0 0 20px; }
</style>
</head>
<body>
<main>
${previewBanner}
<img src="${logoUrl}" alt="${siteName}">
<h1>We'll be back soon</h1>
<p>${message}</p>
<p class="contact">Need something right away? Email <a href="mailto:${email}">${email}</a> or WhatsApp <a href="${whatsappLink}">${whatsapp}</a>.</p>
</main>
</body>
</html>
`;
}
