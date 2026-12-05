import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import {
  DEFAULT_MAINTENANCE_MESSAGE,
  MAX_MAINTENANCE_MESSAGE_LENGTH,
  defaultStoreStatus,
  escapeHtml,
  isMaintenanceExemptPath,
  renderMaintenancePage,
  toStoreStatus,
} from "../lib/store-status.ts";

/* The shop must never close itself because a value failed to arrive: only an
   explicit true closes it. */
test("the store status reads as open unless the row says otherwise", () => {
  assert.deepEqual(toStoreStatus(null), defaultStoreStatus);
  assert.deepEqual(toStoreStatus(undefined), defaultStoreStatus);
  assert.deepEqual(toStoreStatus("closed"), defaultStoreStatus);
  assert.equal(toStoreStatus({ maintenance_mode: "true" }).maintenanceMode, false);
  assert.equal(toStoreStatus({ maintenance_mode: 1 }).maintenanceMode, false);
  assert.equal(toStoreStatus({ maintenance_mode: true }).maintenanceMode, true);
});

test("the message is trimmed, capped, and never anything but a string", () => {
  assert.equal(toStoreStatus({ maintenance_message: 42 }).maintenanceMessage, "");
  assert.equal(
    toStoreStatus({ maintenance_message: "  Back at 6pm  " }).maintenanceMessage,
    "Back at 6pm",
  );
  const long = "x".repeat(MAX_MAINTENANCE_MESSAGE_LENGTH + 50);
  assert.equal(
    toStoreStatus({ maintenance_message: long }).maintenanceMessage.length,
    MAX_MAINTENANCE_MESSAGE_LENGTH,
  );
});

/* Staff must still reach the portal, the connector must still answer, and a
   closed shop still serves its crawl directives and its logo. */
test("the gate leaves staff, API, auth and static paths alone", () => {
  for (const path of [
    "/staff-portal",
    "/staff-portal/",
    "/Staff-Portal/orders",
    "/maintenance",
    "/api/mcp",
    "/api/chat",
    "/auth/callback",
    "/oauth/authorize",
    "/app/AdhelScanner.apk",
    "/_next/static/chunk.js",
    "/.well-known/oauth-authorization-server",
    "/favicon.png",
    "/products/eggs.webp",
    "/robots.txt",
    "/sitemap.xml",
    "/sw.js",
    "/manifest.json",
  ]) {
    assert.equal(isMaintenanceExemptPath(path), true, path);
  }
});

test("the gate closes every shopper page", () => {
  for (const path of [
    "/",
    "/products",
    "/product/adm-egg-defa",
    "/category/grocery",
    "/checkout",
    "/account",
    "/login",
    "/signup",
    "/deals",
    "/staff-portals",
    "/apis",
  ]) {
    assert.equal(isMaintenanceExemptPath(path), false, path);
  }
});

function page(changes = {}) {
  return renderMaintenancePage({
    message: "",
    siteName: "Adhel Mart",
    email: "shop@example.com",
    whatsapp: "+8801000000000",
    whatsappLink: "https://wa.me/8801000000000",
    logoUrl: "/adhel-logo.png",
    preview: false,
    ...changes,
  });
}

test("the maintenance page carries the message, the contacts, and no way in", () => {
  const html = page();
  assert.match(html, /<!doctype html>/i);
  assert.ok(html.includes(escapeHtml(DEFAULT_MAINTENANCE_MESSAGE)));
  assert.match(html, /mailto:shop@example\.com/);
  assert.match(html, /https:\/\/wa\.me\/8801000000000/);
  assert.match(html, /name="robots" content="noindex, nofollow"/);
  assert.doesNotMatch(html, /staff-portal/);
  assert.doesNotMatch(html, /<script/i);
  assert.doesNotMatch(html, /<link/i);
  assert.doesNotMatch(html, /Preview:/);
  assert.ok(page({ message: "Back at 6pm." }).includes("Back at 6pm."));
  assert.ok(page({ preview: true }).includes("Preview:"));
});

/* The message is typed by staff and printed into HTML; it must never become
   markup. */
test("the maintenance page escapes the message and the contacts", () => {
  const html = page({ message: '<script>alert("x")</script> & "quotes"' });
  assert.doesNotMatch(html, /<script>alert/);
  assert.ok(html.includes("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt; &amp; &quot;quotes&quot;"));
});

/* The gate lives in the middleware, where it has to fail open and leave the
   staff paths alone; the route it rewrites to must answer with a 503. */
test("the middleware gates shopper pages and the route answers 503", async () => {
  const middleware = await readFile(new URL("../middleware.ts", import.meta.url), "utf8");
  const route = await readFile(new URL("../app/maintenance/route.ts", import.meta.url), "utf8");
  assert.match(middleware, /isMaintenanceExemptPath\(request\.nextUrl\.pathname\)/);
  assert.match(middleware, /NextResponse\.rewrite\(new URL\("\/maintenance", request\.url\)\)/);
  assert.match(middleware, /store_settings\?select=maintenance_mode/);
  assert.match(middleware, /let closed = false;/);
  assert.match(route, /status: status\.maintenanceMode \? 503 : 200/);
  assert.match(route, /"retry-after"/);
  assert.match(route, /"cache-control": "no-store"/);
  assert.match(route, /export const dynamic = "force-dynamic"/);
});
