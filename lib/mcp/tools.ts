import "server-only";

/* The MCP tool registry: every operation the staff portal offers, exposed to
   AI clients (ChatGPT, Claude) over /api/mcp. Handlers delegate to the same
   lib/supabase functions the portal calls, through the caller's own
   token-scoped client, so RLS and role guards keep applying unchanged. */

import type { SupabaseClient } from "@supabase/supabase-js";
import { BD_MOBILE_EXAMPLE, normalizeBdMobile } from "../phone";
import type { Database } from "../supabase/database.types";
import {
  addCatalogVariant,
  addSupplierProduct,
  createCatalogItem,
  createCategory,
  createPurchaseOrder,
  createStaffCustomer,
  createStaffSale,
  createSupplier,
  deleteCatalogItem,
  deleteCategory,
  deleteStaffCustomer,
  setProductFeatured,
  deleteSupplier,
  linkVariantToSupplier,
  loadAdminWorkspace,
  loadCustomerPhotos,
  loadMonthlyReport,
  loadOrderItems,
  loadStaffOrders,
  recordDuePayment,
  setCustomerPhoto,
  setProductListing,
  setProductStatus,
  setSupplierActive,
  setVariantBarcode,
  setVariantCost,
  clearVariantMovements,
  deleteStaffOrder,
  removeSupplierProduct,
  setStaffOrderNotes,
  unlinkVariantSuppliers,
  updateCatalogItem,
  updateCategory,
  updateProductDetails,
  updateOrderStatus,
  updateStaffAccess,
  updateStaffCustomer,
  updateStaffOrder,
  updatePurchaseOrder,
  updatePurchaseOrderStatus,
  updateSupplier,
} from "../supabase/admin";
import { draftProductListing } from "../listing/assistant";
import {
  loadDeliverySettings,
  saveDeliverySettings,
} from "../supabase/delivery-settings";
import {
  loadStoreStatus,
  saveStoreStatus,
} from "../supabase/store-settings";
import { MAX_MAINTENANCE_MESSAGE_LENGTH } from "../store-status";
import {
  TRASH_RETENTION_DAYS,
  describeRestore,
  emptyTrash,
  loadTrash,
  purgeTrashItem,
  restoreFromTrash,
} from "../supabase/trash";
import {
  adjustInventory,
  disposeDamagedStock,
  inspectReturn,
  receivePurchaseOrderItem,
  receiveStock,
  recordDamage,
} from "../supabase/inventory";
import {
  loadHeroBannerAdmin,
  saveHeroBannerConfig,
  type HeroBannerConfig,
} from "../supabase/hero-banner";
import {
  loadHomepageSectionsAdmin,
  saveHomepageSections,
  type HomepageSection,
} from "../supabase/homepage-sections";
import {
  loadHomepageContent,
  saveHomepageContent,
  toHomepageContent,
  validateHomepageContent,
} from "../supabase/homepage-content";
import {
  loadPromoPopup,
  promoPopupSlidesMax,
  savePromoPopup,
  toPromoPopup,
  validatePromoPopup,
} from "../supabase/promo-popup";
import {
  loadSiteLinks,
  saveSiteLinks,
  toSiteLinks,
  validateSiteLinks,
} from "../supabase/site-links";
import { sendOrderAlertTest } from "../supabase/order-alerts";
import {
  createTelegramPairingCode,
  loadTelegramSettings,
  saveTelegramSettings,
  toTelegramSettings,
} from "../supabase/telegram-settings";
import {
  createCoupon,
  deleteCoupon,
  couponStatus,
  listCoupons,
  normalizeCouponCode,
  updateCoupon,
  validateCouponInput,
  type Coupon,
  type CouponInput,
} from "../supabase/coupons";
import {
  CUSTOMER_IMAGE_BUCKET,
  HERO_BANNER_BUCKET,
  PRODUCT_IMAGE_BUCKET,
  bannerPathsUnder,
  customerImageObjectPath,
  customerImageSignedUrl,
  removeHeroImages,
} from "../supabase/storage";
import {
  catalogCounts,
  generateSku,
  hasOutstandingOrderPayment,
  pricingSummary,
  productGroupOptions,
  productUnitOptions,
} from "../../app/staff-portal/admin-data";
import { loadAllPages } from "../supabase/pagination";
import type { McpContext } from "./auth";
import { resolveImageInput } from "./images";
import { inferBarcodeSymbology } from "../barcode/symbology";

type Client = SupabaseClient<Database>;
type Args = Record<string, unknown>;

export type ToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (ctx: McpContext, args: Args) => Promise<unknown>;
};

/* ---------- argument helpers ---------- */

function str(args: Args, key: string): string | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== "string") throw new Error(`${key} must be a string.`);
  const trimmed = value.trim();
  return trimmed === "" ? undefined : trimmed;
}

/* str() folds "" into undefined and every update tool then falls back to the
   stored value, so "clear this field" was indistinguishable from "leave it
   alone" — the tool answered updated:true and the old number stayed on the
   record. Presence of the key is the signal: pass "" to clear, omit to keep.
   The same idiom update_product already uses for description. */
function editableText(
  args: Args,
  key: string,
  current: string | null | undefined,
): string {
  if (!(key in args)) return current ?? "";
  const value = args[key];
  if (value === undefined || value === null) return current ?? "";
  if (typeof value !== "string") throw new Error(`${key} must be a string.`);
  return value.trim();
}

/* unit_name is declared as an enum in the schemas, but nothing stopped a
   client sending anything: the column has no CHECK constraint, and a unit the
   storefront's conversion cannot pair with kg or g simply sits there. */
function productUnit(args: Args, key: string): string | undefined {
  const value = str(args, key);
  if (value === undefined) return undefined;
  const match = productUnitOptions.find(
    (option) => option.toLowerCase() === value.toLowerCase(),
  );
  if (!match) {
    throw new Error(
      `${key} must be one of: ${productUnitOptions.join(", ")}.`,
    );
  }
  return match;
}

function requireStr(args: Args, key: string): string {
  const value = str(args, key);
  if (value === undefined) throw new Error(`${key} is required.`);
  return value;
}

function num(args: Args, key: string): number | undefined {
  const value = args[key];
  if (value === undefined || value === null || value === "") return undefined;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`${key} must be a number.`);
  return parsed;
}

function requireNum(args: Args, key: string): number {
  const value = num(args, key);
  if (value === undefined) throw new Error(`${key} is required.`);
  return value;
}

function bool(args: Args, key: string): boolean | undefined {
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value === "boolean") return value;
  throw new Error(`${key} must be true or false.`);
}

/* A list argument: absent means "leave it alone"; present, it must be an
   array of strings. */
function strList(args: Args, key: string): string[] | undefined {
  if (!(key in args)) return undefined;
  const value = args[key];
  if (value === undefined || value === null) return undefined;
  if (
    !Array.isArray(value) ||
    value.some((entry) => typeof entry !== "string")
  ) {
    throw new Error(`${key} must be an array of strings.`);
  }
  return value as string[];
}

/* The listing fields as one write, or undefined when none was passed.
   Present keys win; absent ones keep what the product already says, so a
   client that only sets tags does not blank the search title. */
function listingUpdate(
  args: Args,
  current: {
    description: string | null;
    seo_title?: string | null;
    seo_description?: string | null;
    tags?: string[] | null;
  },
) {
  const keys = ["description", "seo_title", "seo_description", "tags"];
  if (!keys.some((key) => key in args)) return undefined;
  return {
    description: editableText(args, "description", current.description),
    seoTitle: editableText(args, "seo_title", current.seo_title),
    seoDescription: editableText(
      args,
      "seo_description",
      current.seo_description,
    ),
    tags: strList(args, "tags") ?? current.tags ?? [],
  };
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function newKey(): string {
  return crypto.randomUUID();
}

/* Calendar day in Bangladesh, YYYY-MM-DD; the shop's books run on Dhaka
   time regardless of where the Worker executes. */
function dhakaDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(
    new Date(iso),
  );
}

/* ---------- lookups ---------- */

async function resolveLocation(client: Client) {
  const locations = await loadAllPages("Inventory locations", (from, to) =>
    client
      .from("inventory_locations")
      .select("*")
      .eq("is_active", true)
      .order("created_at")
      .order("id")
      .range(from, to),
  );
  const location = [...locations].sort((left, right) => {
    const leftRank = left.code === "MAIN" ? 0 : 1;
    const rightRank = right.code === "MAIN" ? 0 : 1;
    return (
      leftRank - rightRank || left.created_at.localeCompare(right.created_at)
    );
  })[0];
  if (!location) {
    throw new Error("No active fulfillment location is configured.");
  }
  return location;
}

async function variantBySku(client: Client, skuInput: string) {
  const sku = skuInput.trim().toUpperCase();
  /* Through the staff function rather than the table: the shared roles only
     see the shopper-safe columns of product_variants, and the tools that call
     this need the buy cost. */
  const variantResult = await client
    .rpc("get_staff_variants")
    .select("*")
    .ilike("sku", likeLiteral(sku))
    .limit(2);
  if (variantResult.error) {
    throw new Error(`Find product: ${variantResult.error.message}`);
  }
  /* limit(2) is here to see a second row, not to pick from one: a SKU that
     resolved to more than one variant must stop rather than sell whichever
     row came back first. */
  if (variantResult.data && variantResult.data.length > 1) {
    throw new Error(`More than one product variant matches the SKU ${sku}.`);
  }
  const variant = variantResult.data?.[0];
  if (!variant) throw new Error(`No product variant has the SKU ${sku}.`);
  const productResult = await client
    .from("products")
    .select("*")
    .eq("id", variant.product_id)
    .single();
  if (productResult.error) {
    throw new Error(`Find product: ${productResult.error.message}`);
  }
  return { variant, product: productResult.data };
}

/* ilike is how a code is matched without caring about case, but % and _ are
   wildcards inside the pattern — an unescaped one would turn an exact lookup
   into a fuzzy one and let a scan reach the wrong variant. */
function likeLiteral(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/* loadAdminWorkspace substitutes display labels for null columns so the
   portal's tables read well. This connector answers with what the database
   holds or nothing at all, so those labels are stripped back out on the way
   through — the same thing list_products already does for the "—" barcode. */
function placeholderless(value: string, placeholder: string): string | undefined {
  return value && value !== placeholder ? value : undefined;
}

/* The code printed on a label is the variant's barcode when it has one and
   its SKU otherwise, so a scanned string has to be tried against both — the
   same pair the portal's scan lookup matches, and exactly, never fuzzily: a
   scan must not ring up a lookalike. */
async function variantByCode(client: Client, codeInput: string) {
  const code = codeInput.trim();
  if (!code) throw new Error("Provide a barcode or SKU to look up.");
  const barcodeResult = await client
    .from("product_barcodes")
    .select("variant_id, barcode, symbology")
    .eq("is_active", true)
    .ilike("barcode", likeLiteral(code))
    .limit(2);
  if (barcodeResult.error) {
    throw new Error(`Find barcode: ${barcodeResult.error.message}`);
  }
  const hit = barcodeResult.data?.[0];
  if (hit) {
    const variantResult = await client
      .rpc("get_staff_variants")
      .select("*")
      .eq("id", hit.variant_id)
      .single();
    if (variantResult.error) {
      throw new Error(`Find product: ${variantResult.error.message}`);
    }
    const productResult = await client
      .from("products")
      .select("*")
      .eq("id", variantResult.data.product_id)
      .single();
    if (productResult.error) {
      throw new Error(`Find product: ${productResult.error.message}`);
    }
    return {
      variant: variantResult.data,
      product: productResult.data,
      matchedOn: "barcode" as const,
      barcode: hit.barcode,
      symbology: hit.symbology,
    };
  }
  const bySku = await variantBySku(client, code);
  const current = await activeBarcodeOf(client, bySku.variant.id);
  return {
    ...bySku,
    matchedOn: "sku" as const,
    barcode: current?.barcode,
    symbology: current?.symbology,
  };
}

/* create_catalog_item answers with jsonb ({product_id, variant_id, ...});
   typed as Json, so the id is read back defensively rather than cast. */
function createdProductId(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const id = (result as Record<string, unknown>).product_id;
  return typeof id === "string" ? id : null;
}

/* The variant half of the same answer — needed by the follow-up writes
   create_catalog_item does not carry: the buy cost and the vendor link. */
function createdVariantId(result: unknown): string | null {
  if (!result || typeof result !== "object") return null;
  const id = (result as Record<string, unknown>).variant_id;
  return typeof id === "string" ? id : null;
}

async function activeBarcodeOf(client: Client, variantId: string) {
  const result = await client
    .from("product_barcodes")
    .select("barcode, symbology")
    .eq("variant_id", variantId)
    .eq("is_active", true)
    .order("is_primary", { ascending: false })
    .limit(1);
  if (result.error) throw new Error(`Read barcode: ${result.error.message}`);
  return result.data?.[0] ?? null;
}

async function categoryIdByName(
  client: Client,
  name: string | undefined,
  createIfMissing: boolean,
): Promise<string | null> {
  if (!name) return null;
  const result = await client
    .from("categories")
    .select("id, name")
    .eq("is_active", true)
    .ilike("name", likeLiteral(name.trim()));
  if (result.error) throw new Error(`Find category: ${result.error.message}`);
  const match = result.data?.[0];
  if (match) return match.id;
  if (createIfMissing) {
    const created = await createCategory(client, name.trim());
    return created.id;
  }
  const all = await client
    .from("categories")
    .select("name")
    .eq("is_active", true)
    .order("name");
  const names = (all.data ?? []).map((row) => row.name).join(", ");
  throw new Error(
    `No category named "${name}". Existing categories: ${names || "none yet"}. ` +
      "Pass create_missing_category: true to create it.",
  );
}

/* suppliers.brand_images is jsonb, so it is read defensively rather than
   cast — the same shape the portal's parseBrandImages produces. */
function vendorBrandImages(
  value: unknown,
): Array<{ name: string; url: string }> {
  if (!Array.isArray(value)) return [];
  return (value as Array<{ name?: unknown; url?: unknown }>).flatMap((entry) =>
    entry && typeof entry.url === "string"
      ? [
          {
            name: typeof entry.name === "string" ? entry.name : "",
            url: entry.url,
          },
        ]
      : [],
  );
}

/* Every field updateSupplier insists on, taken from the row as it stands, so
   a tool that changes one thing does not blank the rest. */
function vendorAsUpdate(
  vendor: {
    name: string;
    company_type: string | null;
    brand: string | null;
    vendor_group: string | null;
    contact_name: string | null;
    phone: string | null;
    email: string | null;
    payment_terms: string | null;
    logo_url: string | null;
    brand_images: unknown;
  },
  brandImages: Array<{ name: string; url: string }>,
) {
  return {
    name: vendor.name,
    companyType: vendor.company_type ?? "",
    brand: vendor.brand ?? "",
    group: vendor.vendor_group ?? "",
    contact: vendor.contact_name ?? "",
    phone: vendor.phone ?? "",
    email: vendor.email ?? "",
    paymentTerms: vendor.payment_terms ?? "",
    logoUrl: vendor.logo_url ?? "",
    brandImages,
  };
}

async function vendorByNameOrId(client: Client, value: string) {
  if (UUID_PATTERN.test(value)) {
    const byId = await client
      .from("suppliers")
      .select("*")
      .eq("id", value)
      .maybeSingle();
    if (byId.error) throw new Error(`Find vendor: ${byId.error.message}`);
    if (byId.data) return byId.data;
  }
  const exact = await client
    .from("suppliers")
    .select("*")
    .ilike("name", likeLiteral(value.trim()));
  if (exact.error) throw new Error(`Find vendor: ${exact.error.message}`);
  if (exact.data?.length === 1) return exact.data[0];
  const fuzzy = await client
    .from("suppliers")
    .select("*")
    .ilike("name", `%${likeLiteral(value.trim())}%`)
    .limit(6);
  if (fuzzy.error) throw new Error(`Find vendor: ${fuzzy.error.message}`);
  if (fuzzy.data?.length === 1) return fuzzy.data[0];
  if (fuzzy.data && fuzzy.data.length > 1) {
    throw new Error(
      `Several vendors match "${value}": ${fuzzy.data
        .map((row) => row.name)
        .join(", ")}. Use the exact name.`,
    );
  }
  throw new Error(`No vendor matches "${value}".`);
}

async function customerByArgs(client: Client, args: Args) {
  const id = str(args, "customer_id");
  const phone = str(args, "phone");
  if (id) {
    const result = await client
      .from("customers")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (result.error) throw new Error(`Find customer: ${result.error.message}`);
    if (!result.data) throw new Error(`No customer has the id ${id}.`);
    return result.data;
  }
  if (phone) {
    const result = await client
      .from("customers")
      .select("*")
      .eq("phone", phone)
      .maybeSingle();
    if (result.error) throw new Error(`Find customer: ${result.error.message}`);
    if (!result.data) throw new Error(`No customer has the phone ${phone}.`);
    return result.data;
  }
  throw new Error("Provide customer_id or phone to identify the customer.");
}

async function purchaseOrderByNumber(client: Client, value: string) {
  if (UUID_PATTERN.test(value)) {
    const byId = await client
      .from("purchase_orders")
      .select("*")
      .eq("id", value)
      .maybeSingle();
    if (byId.error) throw new Error(`Find PO: ${byId.error.message}`);
    if (byId.data) return byId.data;
  }
  const result = await client
    .from("purchase_orders")
    .select("*")
    .ilike("order_number", likeLiteral(value.trim()))
    .maybeSingle();
  if (result.error) throw new Error(`Find PO: ${result.error.message}`);
  if (!result.data) throw new Error(`No purchase order matches "${value}".`);
  return result.data;
}

async function orderByNumberOrId(client: Client, value: string) {
  const query = client
    .from("orders")
    .select(
      "id, order_number, customer_id, status, total, notes, created_at, customers(full_name, phone)",
    );
  const result = UUID_PATTERN.test(value)
    ? await query.eq("id", value).maybeSingle()
    : await query
        .ilike("order_number", likeLiteral(value.trim()))
        .maybeSingle();
  if (result.error) throw new Error(`Find order: ${result.error.message}`);
  if (!result.data) throw new Error(`No order matches "${value}".`);
  return result.data;
}

async function existingSkus(client: Client): Promise<string[]> {
  const rows = await loadAllPages("Existing SKUs", (from, to) =>
    client.from("product_variants").select("sku").order("id").range(from, to),
  );
  return rows.map((row) => row.sku);
}

async function uploadProductImageBytes(
  client: Client,
  image: { bytes: Uint8Array; contentType: string; extension: string },
  prefix: "products" | "vendor-logos" | "vendor-brands",
): Promise<string> {
  const path = `${prefix}/${crypto.randomUUID()}.${image.extension}`;
  const { error } = await client.storage
    .from(PRODUCT_IMAGE_BUCKET)
    .upload(
      path,
      new Blob([image.bytes as BlobPart], { type: image.contentType }),
      {
        cacheControl: "31536000",
        contentType: image.contentType,
        upsert: false,
      },
    );
  if (error) throw new Error(`Unable to upload the image: ${error.message}`);
  return client.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path).data
    .publicUrl;
}

/* Banner art — hero slides and the homepage blocks — goes to the same bucket
   and prefixes the portal's own uploads use, so a replaced file can be
   retired with removeHeroImages either way. The connector's 5 MB intake cap
   sits under the bucket's 10 MB ceiling. */
async function uploadBannerImageBytes(
  client: Client,
  image: { bytes: Uint8Array; contentType: string; extension: string },
  prefix: "slides" | "homepage" | "popup",
): Promise<{ url: string; path: string }> {
  const path = `${prefix}/${crypto.randomUUID()}.${image.extension}`;
  const { error } = await client.storage
    .from(HERO_BANNER_BUCKET)
    .upload(
      path,
      new Blob([image.bytes as BlobPart], { type: image.contentType }),
      {
        cacheControl: "31536000",
        contentType: image.contentType,
        upsert: false,
      },
    );
  if (error) throw new Error(`Unable to upload the image: ${error.message}`);
  return {
    path,
    url: client.storage.from(HERO_BANNER_BUCKET).getPublicUrl(path).data
      .publicUrl,
  };
}

/* A slide named by id, or by its exact heading when that is unambiguous. */
function heroSlideByRef(config: HeroBannerConfig, ref: string) {
  const wanted = ref.trim().toLowerCase();
  const byId = config.slides.find((slide) => slide.id.toLowerCase() === wanted);
  if (byId) return byId;
  const byHeading = config.slides.filter(
    (slide) => slide.heading.trim().toLowerCase() === wanted,
  );
  if (byHeading.length === 1) return byHeading[0];
  const listing = config.slides
    .map((slide) => `${slide.id} — "${slide.heading}"`)
    .join("; ");
  throw new Error(
    byHeading.length > 1
      ? `Several slides carry that heading; pass the slide id instead. Slides: ${listing}`
      : `No slide matches "${ref}". Slides: ${listing || "none"}`,
  );
}

/* A coupon as the connector describes it, filled out against the stored
   coupon on an update so an omitted field keeps its value. Dates are
   normalised to UTC instants; a null clears a bound. */
function couponInputFrom(
  args: Record<string, unknown>,
  existing: Coupon | null,
): CouponInput {
  const given = (key: string) => key in args && args[key] !== undefined;
  const instant = (value: unknown, key: string): string | null => {
    if (value === null || value === "") return null;
    if (typeof value !== "string") throw new Error(`${key} must be an ISO 8601 date string.`);
    const parsed = Date.parse(value);
    if (!Number.isFinite(parsed)) {
      throw new Error(`${key} "${value}" is not a date. Use ISO 8601, e.g. 2026-09-30T18:00:00+06:00.`);
    }
    return new Date(parsed).toISOString();
  };
  const kind = given("kind") ? args.kind : (existing?.kind ?? "percent");
  if (kind !== "flat" && kind !== "percent") {
    throw new Error("kind must be flat or percent.");
  }
  return {
    code: given("code") ? String(args.code) : (existing?.code ?? ""),
    kind,
    value: given("value") ? Number(args.value) : (existing?.value ?? Number.NaN),
    minSubtotal: given("min_subtotal") ? Number(args.min_subtotal) : (existing?.minSubtotal ?? 0),
    startsAt: given("starts_at") ? instant(args.starts_at, "starts_at") : (existing?.startsAt ?? null),
    endsAt: given("ends_at") ? instant(args.ends_at, "ends_at") : (existing?.endsAt ?? null),
    maxUses: given("max_uses")
      ? args.max_uses === null ? null : Number(args.max_uses)
      : (existing?.maxUses ?? null),
    note: given("note") ? String(args.note) : (existing?.note ?? ""),
    isActive: given("is_active") ? Boolean(args.is_active) : (existing?.isActive ?? true),
    firstOrderOnly: given("first_order_only")
      ? Boolean(args.first_order_only)
      : (existing?.firstOrderOnly ?? false),
    maxDiscount: given("max_discount")
      ? args.max_discount === null ? null : Number(args.max_discount)
      : (existing?.maxDiscount ?? null),
  };
}

/* A 1-based position typed by the caller, checked against a list. */
function positionArg(args: Record<string, unknown>, key: string, length: number): number {
  const raw = Number(args[key]);
  if (!Number.isInteger(raw) || raw < 1 || raw > length) {
    throw new Error(
      length
        ? `${key} must be a whole number from 1 to ${length}.`
        : `There is nothing at any ${key}: the list is empty.`,
    );
  }
  return raw - 1;
}

/* ---------- schema shorthand ---------- */

const S = {
  string: (description: string) => ({ type: "string", description }),
  number: (description: string) => ({ type: "number", description }),
  boolean: (description: string) => ({ type: "boolean", description }),
  enum: (description: string, values: readonly string[]) => ({
    type: "string",
    description,
    enum: [...values],
  }),
};

function schema(
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> {
  return {
    type: "object",
    properties,
    ...(required.length ? { required } : {}),
    additionalProperties: false,
  };
}

const imageProps = {
  image_url: S.string(
    "Public http(s) link to a JPG/PNG/WebP image (max 5 MB), OR a product web page — the server then extracts and stores the page's main product picture (og:image) automatically.",
  ),
  image_base64: S.string(
    "Base64-encoded JPG/PNG/WebP image data (max 5 MB), as an alternative to image_url.",
  ),
};

/* The listing fields every product tool accepts, in the same words the
   portal's "Listing & search" section uses. */
const listingProps = {
  seo_title: S.string(
    "Search-result title for the product page, at most 60 characters; the site appends ' | Adhel Mart' itself. Pass an empty string to clear.",
  ),
  seo_description: S.string(
    "Search-result description, at most 160 characters, no prices. Pass an empty string to clear.",
  ),
  tags: {
    type: "array",
    items: { type: "string" },
    description:
      "Search terms and synonyms shoppers type, lower-case, at most 12. Shown on the product page and matched by the shop's search. Pass an empty array to clear.",
  },
};

/* ---------- the tools ---------- */

export const mcpTools: ToolDef[] = [
  /* ----- overview & reports ----- */
  {
    name: "get_overview",
    description:
      "Snapshot of the store: product/variant/vendor/customer counts, inventory value, potential profit (over variants with a recorded buy rate), and items at or below their reorder point.",
    inputSchema: schema({}),
    handler: async (ctx) => {
      const workspace = await loadAdminWorkspace(ctx.client);
      const lowStock = workspace.inventory.filter(
        (item) => item.published && item.available <= item.reorder,
      );
      /* Same helpers as the portal's Overview and reports tiles, so the
         connector never quotes a different product count or a margin the
         portal would not show. */
      const catalog = catalogCounts(workspace.inventory);
      const pricing = pricingSummary(workspace.inventory);
      return {
        products: catalog.products,
        published_products: catalog.publishedProducts,
        variants: catalog.variants,
        units_on_hand: catalog.unitsOnHand,
        categories: workspace.categoryOptions.length,
        vendors: workspace.suppliers.length,
        customers: workspace.customers.length,
        open_purchase_orders: workspace.purchaseOrders.filter((po) =>
          ["Draft", "Submitted", "Approved", "Part received"].includes(
            po.status,
          ),
        ).length,
        stock_cost_value_bdt: Math.round(pricing.costValue),
        stock_sell_value_bdt: Math.round(pricing.sellValue),
        /* Null, not 100%, when no variant has a buy rate on record. */
        potential_profit_bdt:
          pricing.marginPercent === null
            ? null
            : Math.round(pricing.potentialProfit),
        margin_percent:
          pricing.marginPercent === null
            ? null
            : Math.round(pricing.marginPercent * 10) / 10,
        variants_without_buy_rate: pricing.unpricedItems,
        low_stock: lowStock.slice(0, 25).map((item) => ({
          sku: item.sku,
          product: `${item.product} · ${item.variant}`,
          available: item.available,
          reorder_point: item.reorder,
        })),
        low_stock_total: lowStock.length,
      };
    },
  },
  {
    name: "get_monthly_report",
    description:
      "Monthly trading summary (Asia/Dhaka months): orders, revenue, profit, and purchase actuals per month.",
    inputSchema: schema({}),
    handler: async (ctx) => loadMonthlyReport(ctx.client),
  },
  {
    name: "get_daily_report",
    description:
      "Sales and stock activity for one calendar day in Bangladesh time. Defaults to today.",
    inputSchema: schema({
      date: S.string(
        "Day to report on, formatted YYYY-MM-DD. Default: today in Dhaka.",
      ),
    }),
    handler: async (ctx, args) => {
      const day = str(args, "date") ?? dhakaDay(new Date().toISOString());
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) {
        throw new Error("date must be formatted YYYY-MM-DD.");
      }
      const [orders, movements] = await Promise.all([
        loadStaffOrders(ctx.client),
        loadAllPages("Stock movements", (from, to) =>
          ctx.client
            .from("stock_movements")
            .select("*")
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to),
        ),
      ]);
      const dayOrders = orders.filter(
        (order) => dhakaDay(order.placed_at) === day,
      );
      const dayMovements = movements.filter(
        (movement) => dhakaDay(movement.created_at) === day,
      );
      const deltas = dayMovements.map((movement) =>
        Number(movement.on_hand_delta || movement.damaged_delta),
      );
      return {
        date: day,
        order_count: dayOrders.length,
        /* order_count includes these; sales_total_bdt does not. */
        cancelled_count: dayOrders.filter(
          (o) => o.status === "cancelled" || o.status === "refunded",
        ).length,
        sales_total_bdt: dayOrders
          .filter((o) => o.status !== "cancelled" && o.status !== "refunded")
          .reduce((sum, o) => sum + Number(o.total), 0),
        units_in: deltas
          .filter((quantity) => quantity > 0)
          .reduce((sum, quantity) => sum + quantity, 0),
        units_out: deltas
          .filter((quantity) => quantity < 0)
          .reduce((sum, quantity) => sum + Math.abs(quantity), 0),
        orders: dayOrders.slice(0, 50).map((o) => ({
          order_number: o.order_number,
          customer: o.customer_name ?? o.customer,
          status: o.status,
          payment_method: o.payment_method,
          payment_status: o.payment_status,
          total_bdt: Number(o.total),
        })),
      };
    },
  },
  {
    name: "list_stock_movements",
    description:
      "Recent stock ledger entries (receipts, sales, adjustments, damage), newest first. Optionally filter to one SKU.",
    inputSchema: schema({
      sku: S.string("Only movements for this variant SKU."),
      limit: S.number("Maximum entries to return (default 50, max 200)."),
    }),
    handler: async (ctx, args) => {
      const limit = Math.min(Math.max(num(args, "limit") ?? 50, 1), 200);
      const sku = str(args, "sku");
      let variantId: string | undefined;
      let label: string | undefined;
      if (sku) {
        const found = await variantBySku(ctx.client, sku);
        variantId = found.variant.id;
        label = `${found.product.name} · ${found.variant.name}`;
      }
      let query = ctx.client
        .from("stock_movements")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id")
        .limit(limit);
      if (variantId) query = query.eq("variant_id", variantId);
      const result = await query;
      if (result.error) {
        throw new Error(`Load movements: ${result.error.message}`);
      }
      const rows = result.data ?? [];
      /* `label` is only set when the caller filtered by SKU — which is not the
         common call — so every other row named its variant by UUID under a key
         a reader takes for a product name. Resolve them in two queries. */
      const labels = new Map<string, { label: string; sku: string }>();
      if (!label && rows.length) {
        const variantIds = [...new Set(rows.map((row) => row.variant_id))];
        const variantsResult = await ctx.client
          .from("product_variants")
          .select("id, sku, name, product_id")
          .in("id", variantIds);
        if (variantsResult.error) {
          throw new Error(`Load movements: ${variantsResult.error.message}`);
        }
        const variants = variantsResult.data ?? [];
        const productsResult = await ctx.client
          .from("products")
          .select("id, name")
          .in("id", [...new Set(variants.map((row) => row.product_id))]);
        if (productsResult.error) {
          throw new Error(`Load movements: ${productsResult.error.message}`);
        }
        const productNames = new Map(
          (productsResult.data ?? []).map((row) => [row.id, row.name]),
        );
        for (const variant of variants) {
          labels.set(variant.id, {
            label: `${productNames.get(variant.product_id) ?? "Unknown product"} · ${variant.name}`,
            sku: variant.sku,
          });
        }
      }
      return rows.map((movement) => {
        const resolved = labels.get(movement.variant_id);
        return {
          at: movement.created_at,
          type: movement.movement_type,
          item: label ?? resolved?.label ?? movement.variant_id,
          sku: sku ?? resolved?.sku,
          quantity: Number(movement.on_hand_delta || movement.damaged_delta),
          reference: movement.reference_type,
          reason: movement.note ?? undefined,
        };
      });
    },
  },
  {
    name: "list_staff",
    description:
      "Staff members with portal access, their roles, and status. Read-only; roles are managed inside the portal.",
    inputSchema: schema({}),
    handler: async (ctx) => {
      const workspace = await loadAdminWorkspace(ctx.client);
      return workspace.staffProfiles;
    },
  },

  /* ----- products ----- */
  {
    name: "list_products",
    description:
      "Products with stock, pricing, and barcodes. Filter with search (name/SKU/barcode/brand), category, low_stock_only, or include_hidden.",
    inputSchema: schema({
      search: S.string(
        "Match against product name, variant, SKU, barcode, or brand.",
      ),
      category: S.string("Only products in this category (by name)."),
      low_stock_only: S.boolean("Only items at or below their reorder point."),
      include_hidden: S.boolean("Also include unpublished (hidden) products."),
    }),
    handler: async (ctx, args) => {
      const workspace = await loadAdminWorkspace(ctx.client);
      const search = str(args, "search")?.toLowerCase();
      const category = str(args, "category")?.toLowerCase();
      const lowOnly = bool(args, "low_stock_only") ?? false;
      const includeHidden = bool(args, "include_hidden") ?? false;
      const rows = workspace.inventory.filter((item) => {
        if (!includeHidden && !item.published) return false;
        if (lowOnly && item.available > item.reorder) return false;
        if (category && item.category.toLowerCase() !== category) return false;
        if (search) {
          const haystack =
            `${item.product} ${item.variant} ${item.sku} ${item.barcode} ${item.brand}`.toLowerCase();
          if (!haystack.includes(search)) return false;
        }
        return true;
      });
      return {
        total: rows.length,
        showing: Math.min(rows.length, 200),
        products: rows.slice(0, 200).map((item) => ({
          sku: item.sku,
          /* The workspace writes "—" where a variant has no code of its own;
             an absent field reads truer to a client than a dash. */
          barcode: item.barcode && item.barcode !== "—" ? item.barcode : undefined,
          product: item.product,
          variant: item.variant,
          unit: item.unitName,
          /* "Uncategorised" is the workspace's label for a null category,
             not a category the shop has. Returned as data a model will hand
             it straight back to update_product. */
          category: item.category === "Uncategorised" ? undefined : item.category,
          brand: item.brand || undefined,
          group: item.group || undefined,
          price_bdt: item.price,
          compare_at_bdt: item.compareAt,
          buy_cost_bdt: item.unitCost,
          on_hand: item.onHand,
          available: item.available,
          reserved: item.reserved,
          damaged: item.damaged,
          reorder_point: item.reorder,
          vendor: item.supplierName || undefined,
          published: item.published,
          featured: item.featured,
          description: item.description || undefined,
          seo_title: item.seoTitle || undefined,
          seo_description: item.seoDescription || undefined,
          tags: item.tags.length ? item.tags : undefined,
          image_url: item.imageUrl || undefined,
        })),
      };
    },
  },
  {
    name: "create_product",
    description:
      "Create a new product with its first variant. SKU and barcode are generated when omitted. Optionally attach an image via image_url or image_base64, and shop copy via description.",
    inputSchema: schema(
      {
        product_name: S.string("Product name, e.g. 'Soybean Oil'."),
        variant_name: S.string(
          "Size/pack, e.g. '5 L' or '1 KG'. Default: 'Default'.",
        ),
        price: S.number("Selling price in BDT."),
        unit_name: S.enum(
          "How the variant is sold. Default: piece.",
          productUnitOptions,
        ),
        sku: S.string(
          "Optional SKU; generated in house style (ADM-OIL-5L) when omitted.",
        ),
        barcode: S.string(
          "Optional barcode — the digits printed on the pack (EAN-13, UPC-A…). Defaults to the SKU, which the label printer then encodes as Code 128.",
        ),
        description: S.string(
          "Shop copy shown on the product page. Plain text, a sentence or two.",
        ),
        ...listingProps,
        reorder_point: S.number("Alert level for low stock. Default 0."),
        brand: S.string("Brand, e.g. 'Fresh' or 'ACI'."),
        category: S.string("Category name."),
        create_missing_category: S.boolean(
          "Create the category if it does not exist yet. Default false.",
        ),
        product_group: S.enum("Stock group A–E.", productGroupOptions),
        compare_at_price: S.number("Optional strike-through price in BDT."),
        vendor: S.string(
          "Vendor name or id that supplies this product. Must already exist — create one with create_vendor first.",
        ),
        buy_cost: S.number(
          "What the shop pays per unit, BDT. Stored as the variant cost and, when a vendor is given, as that vendor's negotiated cost — which is what a purchase order prices from.",
        ),
        ...imageProps,
      },
      ["product_name", "price"],
    ),
    handler: async (ctx, args) => {
      const productName = requireStr(args, "product_name");
      const variantName = str(args, "variant_name") ?? "Default";
      let imageUrl: string | undefined;
      if (str(args, "image_url") || str(args, "image_base64")) {
        const image = await resolveImageInput(args);
        imageUrl = await uploadProductImageBytes(ctx.client, image, "products");
      }
      const taken = await existingSkus(ctx.client);
      const sku =
        str(args, "sku")?.toUpperCase() ??
        generateSku(productName, variantName, taken);
      if (!sku) throw new Error("Unable to generate a SKU; provide one.");
      if (taken.some((existing) => existing.toUpperCase() === sku)) {
        throw new Error(`The SKU ${sku} is already in use.`);
      }
      const categoryId = await categoryIdByName(
        ctx.client,
        str(args, "category"),
        bool(args, "create_missing_category") ?? false,
      );
      const barcode = str(args, "barcode") ?? sku;
      const result = await createCatalogItem(ctx.client, {
        productName,
        variantName,
        sku,
        barcode,
        symbology: inferBarcodeSymbology(barcode),
        price: requireNum(args, "price"),
        reorderPoint: num(args, "reorder_point") ?? 0,
        unitName: productUnit(args, "unit_name") ?? "piece",
        brand: str(args, "brand"),
        categoryId,
        imageUrl,
        compareAtPrice: num(args, "compare_at_price") ?? null,
        productGroup: str(args, "product_group"),
      });
      /* Shop copy is a second write: create_catalog_item has no description
         parameter, and it returns the product id precisely so the caller can
         finish the record off. */
      const description = str(args, "description");
      const listing = listingUpdate(args, { description: null });
      const productId = createdProductId(result);
      /* Reporting copy that was never written is the one failure worth
         raising over: the product page renders an empty Overview and nothing
         anywhere says so. */
      if (listing) {
        if (!productId) {
          throw new Error(
            "The product was created, but create_catalog_item returned no product id, so the description was not saved (nor the search title or tags). Set it with update_product.",
          );
        }
        await setProductListing(ctx.client, productId, listing);
      }
      /* Buy cost and vendor are the same second-write story as description:
         create_catalog_item carries neither. Both doors that create a product
         — the staff portal and the phone app — set them at creation, so the
         connector has to be able to as well, or a product created through it
         reaches purchasing with no supplier and nothing to price from. */
      const buyCost = num(args, "buy_cost");
      const variantId = createdVariantId(result);
      if (buyCost !== undefined && buyCost > 0) {
        if (!variantId) {
          throw new Error(
            "The product was created, but create_catalog_item returned no variant id, so the buy cost was not saved. Set it with set_product_cost.",
          );
        }
        await setVariantCost(ctx.client, variantId, buyCost);
      }
      const vendorName = str(args, "vendor");
      let vendorLinked: string | undefined;
      if (vendorName) {
        if (!variantId) {
          throw new Error(
            "The product was created, but create_catalog_item returned no variant id, so the vendor was not linked. Link it with link_product_vendor.",
          );
        }
        const vendor = await vendorByNameOrId(ctx.client, vendorName);
        await linkVariantToSupplier(ctx.client, {
          supplierId: vendor.id,
          variantId,
          ...(buyCost !== undefined && buyCost > 0 ? { unitCost: buyCost } : {}),
        });
        vendorLinked = vendor.name;
      }
      return {
        created: true,
        sku,
        barcode,
        description: description || undefined,
        seo_title: listing?.seoTitle || undefined,
        seo_description: listing?.seoDescription || undefined,
        tags: listing?.tags.length ? listing.tags : undefined,
        buy_cost: buyCost !== undefined && buyCost > 0 ? buyCost : undefined,
        vendor: vendorLinked,
        image_url: imageUrl,
        result,
      };
    },
  },
  {
    name: "update_product",
    description:
      "Update a product variant found by SKU. Only the fields you pass change; names, price, unit, category, brand, group, description, search title, search description, tags, and reorder point are supported.",
    inputSchema: schema(
      {
        sku: S.string("SKU of the variant to update."),
        description: S.string(
          "New shop copy for the product page; pass an empty string to clear it.",
        ),
        ...listingProps,
        product_name: S.string(
          "New product name (renaming a variant with siblings splits it into its own product).",
        ),
        variant_name: S.string("New variant name."),
        unit_name: S.enum("New selling unit.", productUnitOptions),
        price: S.number("New selling price in BDT."),
        compare_at_price: S.number(
          "New strike-through price; pass 0 to clear.",
        ),
        brand: S.string("New brand."),
        category: S.string("New category name."),
        create_missing_category: S.boolean("Create the category if missing."),
        product_group: S.enum("New stock group.", productGroupOptions),
        reorder_point: S.number("New low-stock alert level."),
      },
      ["sku"],
    ),
    handler: async (ctx, args) => {
      const { variant, product } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const categoryName = str(args, "category");
      const categoryId = categoryName
        ? await categoryIdByName(
            ctx.client,
            categoryName,
            bool(args, "create_missing_category") ?? false,
          )
        : product.category_id;
      const compareAt = num(args, "compare_at_price");
      const result = await updateCatalogItem(ctx.client, {
        variantId: variant.id,
        productName: str(args, "product_name") ?? product.name,
        variantName: str(args, "variant_name") ?? variant.name,
        unitName: productUnit(args, "unit_name") ?? variant.unit_name,
        price: num(args, "price") ?? Number(variant.price),
        compareAtPrice:
          compareAt === undefined
            ? variant.compare_at_price === null
              ? null
              : Number(variant.compare_at_price)
            : compareAt === 0
              ? null
              : compareAt,
        brand: str(args, "brand") ?? product.brand ?? undefined,
        categoryId,
        imageUrl: product.image_url ?? undefined,
        reorderPoint:
          num(args, "reorder_point") ?? Number(variant.reorder_point),
        productGroup:
          str(args, "product_group") ?? product.product_group ?? undefined,
      });
      /* Description lives on the products row, outside update_catalog_item.
         Read with `in` so passing "" clears the copy while omitting the key
         leaves whatever the product already says alone. */
      const description =
        "description" in args ? String(args.description ?? "") : undefined;
      const listing = listingUpdate(args, product);
      if (listing) {
        await setProductListing(ctx.client, product.id, listing);
      }
      return {
        updated: true,
        sku: variant.sku,
        description,
        seo_title: listing?.seoTitle,
        seo_description: listing?.seoDescription,
        tags: listing?.tags,
        /* Renaming a variant with siblings moves it into a product of its
           own. Silence there reads as an ordinary edit; use
           update_product_details to rename without splitting. */
        split_into_new_product: result?.split === true ? true : undefined,
        result,
      };
    },
  },
  {
    name: "set_product_image",
    description:
      "Set or replace a product's picture from image_url or image_base64. The image applies to the whole product (all variants).",
    inputSchema: schema(
      { sku: S.string("SKU of any variant of the product."), ...imageProps },
      ["sku"],
    ),
    handler: async (ctx, args) => {
      const { variant, product } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const image = await resolveImageInput(args);
      const imageUrl = await uploadProductImageBytes(
        ctx.client,
        image,
        "products",
      );
      await updateCatalogItem(ctx.client, {
        variantId: variant.id,
        productName: product.name,
        variantName: variant.name,
        unitName: variant.unit_name,
        price: Number(variant.price),
        compareAtPrice:
          variant.compare_at_price === null
            ? null
            : Number(variant.compare_at_price),
        brand: product.brand ?? undefined,
        categoryId: product.category_id,
        imageUrl,
        reorderPoint: Number(variant.reorder_point),
        productGroup: product.product_group ?? undefined,
      });
      return { updated: true, product: product.name, image_url: imageUrl };
    },
  },
  {
    name: "set_product_barcode",
    description:
      "Set, replace, or clear the barcode on one variant, found by SKU. The kind of code is read from the code itself (13 digits is EAN-13, and so on). An empty barcode clears it, and the label then prints the SKU instead.",
    inputSchema: schema(
      {
        sku: S.string("SKU of the variant whose barcode changes."),
        barcode: S.string(
          "The code printed on the pack. Pass an empty string to clear it.",
        ),
      },
      ["sku", "barcode"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const barcode = String(args.barcode ?? "").trim();
      /* setVariantBarcode retires the old code before inserting the new one,
         so a collision with another variant would otherwise leave this one
         with no barcode at all. The unique index is the real guard; this
         check is what turns it into a sentence worth reading. */
      if (barcode) {
        const clash = await ctx.client
          .from("product_barcodes")
          .select("variant_id")
          .eq("is_active", true)
          .ilike("barcode", likeLiteral(barcode))
          .neq("variant_id", variant.id)
          .limit(1);
        if (clash.error) {
          throw new Error(`Check barcode: ${clash.error.message}`);
        }
        if (clash.data?.length) {
          const owner = await ctx.client
            .from("product_variants")
            .select("sku")
            .eq("id", clash.data[0].variant_id)
            .maybeSingle();
          throw new Error(
            `The barcode ${barcode} is already on ${owner.data?.sku ?? "another variant"}.`,
          );
        }
      }
      const symbology = barcode ? inferBarcodeSymbology(barcode) : "MANUAL";
      await setVariantBarcode(ctx.client, {
        variantId: variant.id,
        barcode,
        symbology,
      });
      return {
        updated: true,
        sku: variant.sku,
        barcode: barcode || null,
        symbology: barcode ? symbology : null,
        label_prints: barcode || variant.sku,
      };
    },
  },
  {
    name: "find_product_by_barcode",
    description:
      "Look up one product by a scanned or typed code — its barcode, or its SKU for labels that carry the SKU. Exact match only, so a scan never returns a lookalike.",
    inputSchema: schema(
      { code: S.string("The scanned barcode, or a SKU.") },
      ["code"],
    ),
    handler: async (ctx, args) => {
      const found = await variantByCode(ctx.client, requireStr(args, "code"));
      const workspace = await loadAdminWorkspace(ctx.client);
      const stock = workspace.inventory.find(
        (item) => item.sku.toUpperCase() === found.variant.sku.toUpperCase(),
      );
      return {
        matched_on: found.matchedOn,
        sku: found.variant.sku,
        barcode: found.barcode,
        symbology: found.symbology,
        product: found.product.name,
        variant: found.variant.name,
        unit: found.variant.unit_name,
        brand: found.product.brand || undefined,
        description: found.product.description || undefined,
        seo_title: found.product.seo_title || undefined,
        seo_description: found.product.seo_description || undefined,
        tags: found.product.tags?.length ? found.product.tags : undefined,
        price_bdt: Number(found.variant.price),
        buy_cost_bdt: Number(found.variant.weighted_average_cost),
        on_hand: stock?.onHand,
        available: stock?.available,
        reserved: stock?.reserved,
        damaged: stock?.damaged,
        reorder_point: Number(found.variant.reorder_point),
        published: found.product.status === "active",
        image_url: found.product.image_url || undefined,
      };
    },
  },
  {
    name: "add_product_variant",
    description:
      "Add another size/pack (e.g. 250 ML alongside 100 ML) to an existing product, found by the SKU of any current variant.",
    inputSchema: schema(
      {
        existing_sku: S.string(
          "SKU of a variant that already belongs to the product.",
        ),
        variant_name: S.string("Name of the new size/pack, e.g. '250 ML'."),
        price: S.number("Selling price in BDT."),
        unit_name: S.enum(
          "Selling unit. Default: same as the existing variant.",
          productUnitOptions,
        ),
        sku: S.string("Optional SKU; generated when omitted."),
        barcode: S.string("Optional barcode; defaults to the SKU."),
        reorder_point: S.number("Low-stock alert level. Default 0."),
        compare_at_price: S.number("Optional strike-through price."),
      },
      ["existing_sku", "variant_name", "price"],
    ),
    handler: async (ctx, args) => {
      const { variant, product } = await variantBySku(
        ctx.client,
        requireStr(args, "existing_sku"),
      );
      const variantName = requireStr(args, "variant_name");
      const taken = await existingSkus(ctx.client);
      const sku =
        str(args, "sku")?.toUpperCase() ??
        generateSku(product.name, variantName, taken);
      /* generateSku yields "" for a name with no A-Z characters — a Bengali
         product name — and the caller then gets a raw constraint violation
         instead of being told to pass one. create_product already says this. */
      if (!sku) throw new Error("Unable to generate a SKU; provide one.");
      if (taken.some((existing) => existing.toUpperCase() === sku)) {
        throw new Error(`The SKU ${sku} is already in use.`);
      }
      const barcode = str(args, "barcode") ?? sku;
      const result = await addCatalogVariant(ctx.client, {
        productId: product.id,
        variantName,
        sku,
        barcode,
        symbology: inferBarcodeSymbology(barcode),
        price: requireNum(args, "price"),
        reorderPoint: num(args, "reorder_point") ?? 0,
        unitName: productUnit(args, "unit_name") ?? variant.unit_name,
        compareAtPrice: num(args, "compare_at_price") ?? null,
      });
      return { created: true, sku, barcode, product: product.name, result };
    },
  },
  {
    name: "publish_product",
    description:
      "Show or hide a product on the storefront. Hiding archives it without losing history; publishing brings it back.",
    inputSchema: schema(
      {
        sku: S.string("SKU of any variant of the product."),
        published: S.boolean("true to show on the storefront, false to hide."),
      },
      ["sku", "published"],
    ),
    handler: async (ctx, args) => {
      const { product } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const published = bool(args, "published");
      if (published === undefined) throw new Error("published is required.");
      await setProductStatus(ctx.client, product.id, published);
      return { product: product.name, published };
    },
  },
  {
    name: "feature_product",
    description:
      "Feature a product or remove it from the featured list. Featured products carry a badge on their card and are exactly what the Hot products page shows.",
    inputSchema: schema(
      {
        sku: S.string("SKU of any variant of the product."),
        featured: S.boolean("true to feature, false to remove from featured."),
      },
      ["sku", "featured"],
    ),
    handler: async (ctx, args) => {
      const { product } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const featured = bool(args, "featured");
      if (featured === undefined) throw new Error("featured is required.");
      await setProductFeatured(ctx.client, product.id, featured);
      return { product: product.name, featured };
    },
  },
  {
    name: "delete_product",
    description:
      "Move a product to the trash, where it can be restored for 30 days (restore_from_trash) before it is deleted for good. Sales and stock history no longer block this: past order lines keep the name, SKU and price and are re-pointed at the product if it is restored. To take a product off the website without deleting it, use publish_product instead.",
    inputSchema: schema(
      { sku: S.string("SKU of any variant of the product to delete.") },
      ["sku"],
    ),
    handler: async (ctx, args) => {
      const { product } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const result = await deleteCatalogItem(ctx.client, product.id);
      return { deleted: true, product: product.name, result };
    },
  },
  {
    name: "set_product_cost",
    description:
      "Correct a variant's stored buy rate (weighted average cost) without writing a stock movement.",
    inputSchema: schema(
      {
        sku: S.string("SKU of the variant."),
        unit_cost: S.number("Correct buy cost per unit, BDT."),
      },
      ["sku", "unit_cost"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const result = await setVariantCost(
        ctx.client,
        variant.id,
        requireNum(args, "unit_cost"),
      );
      return { updated: true, sku: variant.sku, result };
    },
  },

  {
    name: "update_product_details",
    description:
      "Change the product record every variant shares: its name, brand, category, stock group, photo, or listing copy (description, search title, search description, tags). Use this to rename a product — update_product renames at the variant level, which splits a renamed variant off into a product of its own when it has siblings. Identify the product by any one of its SKUs.",
    inputSchema: schema(
      {
        sku: S.string("Any SKU belonging to the product."),
        product_name: S.string("New product name, shared by every variant."),
        brand: S.string("New brand; pass an empty string to clear."),
        category: S.string("New category name."),
        create_missing_category: S.boolean("Create the category if missing."),
        product_group: S.enum("New stock group.", productGroupOptions),
        description: S.string("New shop copy; pass an empty string to clear."),
        ...listingProps,
        ...imageProps,
      },
      ["sku"],
    ),
    handler: async (ctx, args) => {
      const { product, variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const categoryName = str(args, "category");
      const categoryId = categoryName
        ? await categoryIdByName(
            ctx.client,
            categoryName,
            bool(args, "create_missing_category") ?? false,
          )
        : product.category_id;
      let imageUrl = product.image_url ?? "";
      if (str(args, "image_url") || str(args, "image_base64")) {
        const image = await resolveImageInput(args);
        imageUrl = await uploadProductImageBytes(ctx.client, image, "products");
      }
      const name = str(args, "product_name") ?? product.name;
      await updateProductDetails(ctx.client, {
        productId: product.id,
        name,
        brand: editableText(args, "brand", product.brand),
        productGroup: editableText(args, "product_group", product.product_group),
        categoryId,
        imageUrl,
      });
      const listing = listingUpdate(args, product);
      if (listing) {
        await setProductListing(ctx.client, product.id, listing);
      }
      return {
        updated: true,
        identified_by_sku: variant.sku,
        product: name,
        image_url: imageUrl || undefined,
      };
    },
  },

  {
    name: "draft_product_listing",
    description:
      "Ask the shop's AI model to draft listing copy for a product: a description, a search-result title and description, and search tags. Returns a draft only — nothing is saved until you pass the fields to create_product, update_product, or update_product_details. Give it whatever you know (name, brand, size, notes, a product page link); it invents nothing beyond that and any web pages it read. To improve the whole catalog, call it for each product from list_products with its current description as existing_description, then save with update_product_details.",
    inputSchema: schema(
      {
        product_name: S.string("Product name."),
        brand: S.string("Brand, if known."),
        category: S.string("Category name, if known."),
        unit_name: S.string("How it is sold, e.g. piece, kg, L."),
        variants: {
          type: "array",
          items: { type: "string" },
          description: "Sizes or packs, e.g. 500 g, 1 kg.",
        },
        notes: S.string(
          "Anything else the shop knows: origin, pack contents, certifications.",
        ),
        existing_description: S.string("Current copy to improve, if any."),
        source_url: S.string(
          "A brand or product page the model may read for facts.",
        ),
      },
      ["product_name"],
    ),
    handler: async (ctx, args) => {
      /* The caller is already an authenticated admin (ctx); the draft itself
         touches no data, so the client is not needed here. */
      void ctx;
      const result = await draftProductListing({
        facts: {
          name: requireStr(args, "product_name"),
          brand: str(args, "brand"),
          category: str(args, "category"),
          unit: str(args, "unit_name"),
          variants: strList(args, "variants"),
          notes: str(args, "notes"),
          existingDescription: str(args, "existing_description"),
        },
        sourceUrl: str(args, "source_url"),
      });
      return {
        draft: {
          description: result.draft.description,
          seo_title: result.draft.seoTitle,
          seo_description: result.draft.seoDescription,
          tags: result.draft.tags,
        },
        sources: result.sources,
        model: result.model,
        web_search: result.searched
          ? "used"
          : "not configured (BRAVE_SEARCH_API_KEY unset); drafted from the given facts",
        saved: false,
      };
    },
  },

  /* ----- categories ----- */
  {
    name: "list_categories",
    description: "All active product categories.",
    inputSchema: schema({}),
    handler: async (ctx) => {
      const result = await ctx.client
        .from("categories")
        .select("id, name, slug")
        .eq("is_active", true)
        .order("sort_order")
        .order("name");
      if (result.error) {
        throw new Error(`Load categories: ${result.error.message}`);
      }
      return result.data;
    },
  },
  {
    name: "create_category",
    description: "Create a product category.",
    inputSchema: schema({ name: S.string("Category name.") }, ["name"]),
    handler: async (ctx, args) =>
      createCategory(ctx.client, requireStr(args, "name")),
  },
  {
    name: "rename_category",
    description:
      "Rename an existing category (its storefront link follows the new name).",
    inputSchema: schema(
      {
        name: S.string("Current category name."),
        new_name: S.string("New category name."),
      },
      ["name", "new_name"],
    ),
    handler: async (ctx, args) => {
      const id = await categoryIdByName(
        ctx.client,
        requireStr(args, "name"),
        false,
      );
      return updateCategory(ctx.client, id!, requireStr(args, "new_name"));
    },
  },
  {
    name: "delete_category",
    description:
      "Move a category to the trash, restorable for 30 days. Products in it are left without a category until it is restored, which puts them back under it.",
    inputSchema: schema({ name: S.string("Category name to delete.") }, [
      "name",
    ]),
    handler: async (ctx, args) => {
      const id = await categoryIdByName(
        ctx.client,
        requireStr(args, "name"),
        false,
      );
      await deleteCategory(ctx.client, id!);
      return { deleted: true };
    },
  },

  /* ----- customers ----- */
  {
    name: "list_customers",
    description:
      "Customers with their contact details, order count, total spent, and outstanding due (baki), best customers first.",
    inputSchema: schema({
      search: S.string("Match against name, phone, or email."),
    }),
    handler: async (ctx, args) => {
      const [customerRows, orders, addressRows, photoRows] = await Promise.all([
        loadAllPages("Customers", (from, to) =>
          ctx.client
            .from("customers")
            .select("*")
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to),
        ),
        loadStaffOrders(ctx.client),
        /* create_customer and update_customer both write the default address,
           and nothing could read it back. */
        loadAllPages("Customer addresses", (from, to) =>
          ctx.client
            .from("customer_addresses")
            .select("customer_id, address_line_1, city")
            .eq("is_default", true)
            .order("customer_id")
            .range(from, to),
        ),
        /* Only whether a photo exists. The bucket is private and its URLs are
           signed for under an hour, so minting one for every customer on every
           listing would put a wall of short-lived credentials into a chat
           transcript; get_customer_photo hands over the single one asked for. */
        ctx.client.rpc("get_customer_photos"),
      ]);
      const addressByCustomer = new Map(
        addressRows.map((row) => [row.customer_id, row]),
      );
      const withPhoto = new Set(
        (photoRows.data ?? [])
          .filter((row) => row.customer_id && row.photo_path?.trim())
          .map((row) => row.customer_id),
      );
      const totals = new Map<
        string,
        { orders: number; spent: number; due: number; last: string }
      >();
      for (const order of orders) {
        if (!order.customer_id) continue;
        const entry = totals.get(order.customer_id) ?? {
          orders: 0,
          spent: 0,
          due: 0,
          last: order.placed_at,
        };
        entry.orders += 1;
        if (order.status !== "cancelled" && order.status !== "refunded") {
          entry.spent += Number(order.total);
          if (
            ["processing", "partially_fulfilled", "fulfilled"].includes(
              order.status,
            ) &&
            hasOutstandingOrderPayment({
              paymentStatus: order.payment_status,
              status: order.status,
            })
          ) {
            entry.due += Number(order.total);
          }
        }
        if (order.placed_at > entry.last) entry.last = order.placed_at;
        totals.set(order.customer_id, entry);
      }
      const search = str(args, "search")?.toLowerCase();
      const rows = customerRows
        .map((customer) => {
          const stats = totals.get(customer.id);
          return {
            customer_id: customer.id,
            name: customer.full_name?.trim() || customer.phone || "Unnamed",
            phone: customer.phone ?? undefined,
            email: customer.email?.trim() || undefined,
            address_line_1:
              addressByCustomer.get(customer.id)?.address_line_1 ?? undefined,
            city: addressByCustomer.get(customer.id)?.city ?? undefined,
            has_photo: withPhoto.has(customer.id),
            orders: stats?.orders ?? 0,
            total_spent_bdt: Math.round(stats?.spent ?? 0),
            due_bdt: Math.round(stats?.due ?? 0),
            last_order_at: stats?.last,
          };
        })
        .filter((row) => {
          if (!search) return true;
          return `${row.name} ${row.phone ?? ""} ${row.email ?? ""}`
            .toLowerCase()
            .includes(search);
        })
        .sort((a, b) => b.total_spent_bdt - a.total_spent_bdt);
      return { total: rows.length, customers: rows.slice(0, 200) };
    },
  },
  {
    name: "get_customer_photo",
    description:
      "A link to one customer's photo. The bucket is private, so the link is signed and expires within the hour — fetch it again rather than storing it.",
    inputSchema: schema({
      customer_id: S.string("Customer id (UUID)."),
      phone: S.string("Phone number, as an alternative to customer_id."),
    }),
    handler: async (ctx, args) => {
      const customer = await customerByArgs(ctx.client, args);
      const photos = await loadCustomerPhotos(ctx.client);
      const url = photos[customer.id];
      if (!url) {
        throw new Error(
          `${customer.full_name ?? customer.phone ?? "That customer"} has no photo on file.`,
        );
      }
      return { customer_id: customer.id, photo_url: url, expires: "within the hour" };
    },
  },
  {
    name: "create_customer",
    description: "Add a customer with an optional default address.",
    inputSchema: schema(
      {
        full_name: S.string("Customer name."),
        phone: S.string("Phone number (unique per customer)."),
        email: S.string("Email address."),
        address_line_1: S.string("Street address."),
        city: S.string("City."),
      },
      ["full_name", "phone"],
    ),
    handler: async (ctx, args) =>
      createStaffCustomer(ctx.client, {
        fullName: requireStr(args, "full_name"),
        phone: requireStr(args, "phone"),
        email: str(args, "email") ?? "",
        addressLine1: str(args, "address_line_1") ?? "",
        city: str(args, "city") ?? "",
      }),
  },
  {
    name: "update_customer",
    description:
      "Update a customer's name, phone, email, or address. Identify them by phone or customer_id; only passed fields change.",
    inputSchema: schema({
      customer_id: S.string("Customer id (UUID)."),
      phone: S.string("Current phone number, to find the customer."),
      full_name: S.string("New name."),
      new_phone: S.string("New phone number."),
      email: S.string("New email."),
      address_line_1: S.string("New street address."),
      city: S.string("New city."),
    }),
    handler: async (ctx, args) => {
      const customer = await customerByArgs(ctx.client, args);
      const address = await ctx.client
        .from("customer_addresses")
        .select("address_line_1, city")
        .eq("customer_id", customer.id)
        .eq("is_default", true)
        .maybeSingle();
      return updateStaffCustomer(ctx.client, {
        customerId: customer.id,
        fullName: str(args, "full_name") ?? customer.full_name ?? "",
        phone: str(args, "new_phone") ?? customer.phone ?? "",
        email: str(args, "email") ?? customer.email ?? "",
        addressLine1:
          str(args, "address_line_1") ?? address.data?.address_line_1 ?? "",
        city: str(args, "city") ?? address.data?.city ?? "",
      });
    },
  },
  {
    name: "delete_customer",
    description:
      "Move a customer to the trash, restorable for 30 days. Identify them by phone or customer_id — a contact saved without a phone number is deleted by id. Their orders stay on record under the shared \"Deleted customer\" identity and return to them on restore. Refused only for the walk-in and deleted-customer identities.",
    inputSchema: schema({
      customer_id: S.string("Customer id (UUID)."),
      phone: S.string("Customer's phone number."),
    }),
    handler: async (ctx, args) => {
      const customer = await customerByArgs(ctx.client, args);
      return deleteStaffCustomer(ctx.client, customer.id);
    },
  },
  {
    name: "set_customer_photo",
    description:
      "Attach a photo to a customer (stored privately; shown in the portal via short-lived links). Identify by phone or customer_id.",
    inputSchema: schema({
      customer_id: S.string("Customer id (UUID)."),
      phone: S.string("Customer phone number."),
      ...imageProps,
    }),
    handler: async (ctx, args) => {
      const customer = await customerByArgs(ctx.client, args);
      const image = await resolveImageInput(args);
      const path = customerImageObjectPath(customer.id, image.contentType);
      const { error } = await ctx.client.storage
        .from(CUSTOMER_IMAGE_BUCKET)
        .upload(
          path,
          new Blob([image.bytes as BlobPart], { type: image.contentType }),
          {
            cacheControl: "3600",
            contentType: image.contentType,
            upsert: false,
          },
        );
      if (error) {
        throw new Error(`Unable to upload the image: ${error.message}`);
      }
      await setCustomerPhoto(ctx.client, customer.id, path);
      const signedUrl = await customerImageSignedUrl(ctx.client, path);
      return {
        updated: true,
        customer: customer.full_name,
        preview_url: signedUrl,
      };
    },
  },

  /* ----- vendors ----- */
  {
    name: "list_vendors",
    description:
      "Vendors/suppliers with contact info, product counts, lifetime purchase value, and their supply catalog.",
    inputSchema: schema({
      include_inactive: S.boolean("Also include retired vendors."),
    }),
    handler: async (ctx, args) => {
      const workspace = await loadAdminWorkspace(ctx.client);
      const includeInactive = bool(args, "include_inactive") ?? false;
      return workspace.suppliers
        .filter((supplier) => includeInactive || supplier.active)
        .map((supplier) => ({
          vendor_id: supplier.id,
          name: supplier.name,
          company_type: supplier.companyType || undefined,
          brand: supplier.brand || undefined,
          group: supplier.group || undefined,
          /* loadAdminWorkspace fills empty columns with labels for the
             portal's table — "Not assigned", "—", "Not set". Handing those
             back as values is the filler this connector must never return,
             and a model that echoes them into update_vendor writes them in
             for real. */
          contact: placeholderless(supplier.contact, "Not assigned"),
          phone: placeholderless(supplier.phone, "—"),
          email: placeholderless(supplier.email, "—"),
          payment_terms: placeholderless(supplier.leadTime, "Not set"),
          logo_url: supplier.logoUrl || undefined,
          brand_images: supplier.brandImages.length
            ? supplier.brandImages
            : undefined,
          products: supplier.products,
          lifetime_purchased_bdt: Math.round(supplier.purchased),
          active: supplier.active,
          catalog: supplier.catalog.map((line) => ({
            sku: line.sku,
            item: line.label,
            last_cost_bdt: line.lastCost,
          })),
        }));
    },
  },
  {
    name: "create_vendor",
    description:
      "Add a vendor/supplier. Optionally attach a logo via image_url or image_base64.",
    inputSchema: schema(
      {
        name: S.string("Vendor name."),
        company_type: S.string(
          "Manufacturer, Importer, Distributor, Wholesaler, Dealer, Local producer, Farm, or Other.",
        ),
        brand: S.string("Main brand this vendor carries."),
        group: S.enum("Vendor group A–E.", productGroupOptions),
        contact: S.string("Contact person."),
        phone: S.string("Phone number."),
        email: S.string("Email address."),
        payment_terms: S.string("Payment terms, e.g. 'Net 15'."),
        ...imageProps,
      },
      ["name"],
    ),
    handler: async (ctx, args) => {
      let logoUrl = "";
      if (str(args, "image_url") || str(args, "image_base64")) {
        const image = await resolveImageInput(args);
        logoUrl = await uploadProductImageBytes(
          ctx.client,
          image,
          "vendor-logos",
        );
      }
      return createSupplier(ctx.client, {
        name: requireStr(args, "name"),
        companyType: str(args, "company_type") ?? "",
        brand: str(args, "brand") ?? "",
        group: str(args, "group") ?? "",
        contact: str(args, "contact") ?? "",
        phone: str(args, "phone") ?? "",
        email: str(args, "email") ?? "",
        paymentTerms: str(args, "payment_terms") ?? "",
        logoUrl,
        brandImages: [],
      });
    },
  },
  {
    name: "update_vendor",
    description:
      "Update a vendor's details. Identify by name or vendor_id; only passed fields change. A new logo can be attached via image_url/image_base64.",
    inputSchema: schema(
      {
        vendor: S.string("Vendor name or id."),
        name: S.string("New vendor name."),
        company_type: S.string("New company type; pass an empty string to clear."),
        brand: S.string("New brand; pass an empty string to clear."),
        group: S.enum("New vendor group.", productGroupOptions),
        contact: S.string("New contact person; pass an empty string to clear."),
        phone: S.string("New phone; pass an empty string to clear."),
        email: S.string("New email; pass an empty string to clear."),
        payment_terms: S.string(
          "New payment terms; pass an empty string to clear.",
        ),
        ...imageProps,
      },
      ["vendor"],
    ),
    handler: async (ctx, args) => {
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      let logoUrl = vendor.logo_url ?? "";
      if (str(args, "image_url") || str(args, "image_base64")) {
        const image = await resolveImageInput(args);
        logoUrl = await uploadProductImageBytes(
          ctx.client,
          image,
          "vendor-logos",
        );
      }
      const brandImages = vendorBrandImages(vendor.brand_images);
      return updateSupplier(ctx.client, vendor.id, {
        /* A vendor with no name is not a vendor, so that one alone keeps the
           old fall-back; the rest the portal can empty, and so can this. */
        name: str(args, "name") ?? vendor.name,
        companyType: editableText(args, "company_type", vendor.company_type),
        brand: editableText(args, "brand", vendor.brand),
        group: editableText(args, "group", vendor.vendor_group),
        contact: editableText(args, "contact", vendor.contact_name),
        phone: editableText(args, "phone", vendor.phone),
        email: editableText(args, "email", vendor.email),
        paymentTerms: editableText(
          args,
          "payment_terms",
          vendor.payment_terms,
        ),
        logoUrl,
        brandImages,
      });
    },
  },
  {
    name: "set_vendor_active",
    description: "Retire or reinstate a vendor without editing their details.",
    inputSchema: schema(
      {
        vendor: S.string("Vendor name or id."),
        active: S.boolean("true to reinstate, false to retire."),
      },
      ["vendor", "active"],
    ),
    handler: async (ctx, args) => {
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      const active = bool(args, "active");
      if (active === undefined) throw new Error("active is required.");
      await setSupplierActive(ctx.client, vendor.id, active);
      return { vendor: vendor.name, active };
    },
  },
  {
    name: "delete_vendor",
    description:
      "Move a vendor to the trash, restorable for 30 days. Their purchase orders stay on record under the shared \"Deleted vendor\" identity and return to them on restore. To keep the vendor but stop ordering from them, use set_vendor_active instead.",
    inputSchema: schema({ vendor: S.string("Vendor name or id.") }, ["vendor"]),
    handler: async (ctx, args) => {
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      await deleteSupplier(ctx.client, vendor.id);
      return { deleted: true, vendor: vendor.name };
    },
  },
  {
    name: "link_product_vendor",
    description:
      "Record that a vendor supplies a product variant (and prefer them for it), with an optional negotiated unit cost.",
    inputSchema: schema(
      {
        sku: S.string("Variant SKU."),
        vendor: S.string("Vendor name or id."),
        unit_cost: S.number("Negotiated buy cost per unit, BDT."),
      },
      ["sku", "vendor"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      await linkVariantToSupplier(ctx.client, {
        supplierId: vendor.id,
        variantId: variant.id,
        unitCost: num(args, "unit_cost"),
      });
      return { linked: true, sku: variant.sku, vendor: vendor.name };
    },
  },

  /* ----- purchase orders ----- */
  {
    name: "list_purchase_orders",
    description:
      "Purchase orders with their lines, receipt progress, and totals, newest first. Optionally filter by status or vendor.",
    inputSchema: schema({
      vendor: S.string("Only POs raised on this vendor, by name or id."),
      status: S.enum("Only POs with this status.", [
        "Draft",
        "Submitted",
        "Approved",
        "Part received",
        "Received",
        "Cancelled",
      ]),
    }),
    handler: async (ctx, args) => {
      const workspace = await loadAdminWorkspace(ctx.client);
      const status = str(args, "status");
      const vendorName = str(args, "vendor");
      const vendor = vendorName
        ? await vendorByNameOrId(ctx.client, vendorName)
        : null;
      return workspace.purchaseOrders
        .filter((po) => !status || po.status === status)
        .filter((po) => !vendor || po.supplierId === vendor.id)
        .slice(0, 100)
        .map((po) => ({
          po_number: po.number,
          vendor: po.supplier,
          status: po.status,
          created_at: po.createdAt,
          /* po.expected is "12 Aug" — no year, and "Not set" when empty, so
             it round-trips into nothing. The column's own value goes with
             it for anyone who needs to write it again. */
          expected: placeholderless(po.expected, "Not set"),
          expected_at: po.expectedAt || undefined,
          total_bdt: Math.round(po.total),
          notes: po.notes || undefined,
          lines: po.lines.map((line) => ({
            item: line.label,
            ordered: line.ordered,
            received: line.received,
            unit_cost_bdt: line.unitCost,
          })),
        }));
    },
  },
  {
    name: "create_purchase_order",
    description:
      "Raise a purchase order on a vendor. Lines are given by SKU; unit_cost falls back to the vendor's last cost, then the stored buy rate. Draft or archived products can be ordered — they go live on the storefront when the delivery is received.",
    inputSchema: schema(
      {
        vendor: S.string("Vendor name or id."),
        expected_at: S.string("Expected delivery date, YYYY-MM-DD."),
        notes: S.string("Notes for the order."),
        lines: {
          type: "array",
          description: "What to order.",
          items: schema(
            {
              sku: S.string("Variant SKU."),
              quantity: S.number("Quantity to order, in the variant's unit."),
              unit_cost: S.number("Buy cost per unit, BDT. Optional."),
            },
            ["sku", "quantity"],
          ),
        },
      },
      ["vendor", "lines"],
    ),
    handler: async (ctx, args) => {
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      const location = await resolveLocation(ctx.client);
      const rawLines = args.lines;
      if (!Array.isArray(rawLines) || rawLines.length === 0) {
        throw new Error("lines must be a non-empty array.");
      }
      const lines = [] as Array<{
        variantId: string;
        quantity: number;
        unitCost: number;
      }>;
      for (const raw of rawLines as Args[]) {
        const { variant } = await variantBySku(
          ctx.client,
          requireStr(raw, "sku"),
        );
        let unitCost = num(raw, "unit_cost");
        if (unitCost === undefined) {
          const catalog = await ctx.client
            .from("supplier_products")
            .select("last_cost")
            .eq("supplier_id", vendor.id)
            .eq("variant_id", variant.id)
            .maybeSingle();
          unitCost = catalog.data
            ? Number(catalog.data.last_cost)
            : Number(variant.weighted_average_cost);
        }
        lines.push({
          variantId: variant.id,
          quantity: requireNum(raw, "quantity"),
          unitCost,
        });
      }
      const result = await createPurchaseOrder(ctx.client, {
        supplierId: vendor.id,
        destinationLocationId: location.id,
        expectedAt: str(args, "expected_at") ?? null,
        notes: str(args, "notes") ?? "",
        lines,
        idempotencyKey: newKey(),
      });
      return { created: true, vendor: vendor.name, result };
    },
  },
  {
    name: "set_purchase_order_status",
    description:
      "Move a purchase order to submitted, approved, or cancelled — or closed, which records that a short delivery's remainder will never arrive.",
    inputSchema: schema(
      {
        po_number: S.string("Purchase order number or id."),
        status: S.enum("New status.", [
          "submitted",
          "approved",
          "cancelled",
          "closed",
        ]),
      },
      ["po_number", "status"],
    ),
    handler: async (ctx, args) => {
      const po = await purchaseOrderByNumber(
        ctx.client,
        requireStr(args, "po_number"),
      );
      const status = requireStr(args, "status") as
        | "submitted"
        | "approved"
        | "cancelled"
        | "closed";
      const result = await updatePurchaseOrderStatus(
        ctx.client,
        po.id,
        status,
        newKey(),
      );
      return { po_number: po.order_number, status, result };
    },
  },
  {
    name: "delete_purchase_order",
    description:
      "Delete a purchase order outright. Admin only. A draft, submitted, or cancelled order with no recorded delivery can go; an approved or part-received order must be cancelled first, and an order with a delivery on record is a stock record and is refused by the database.",
    inputSchema: schema(
      { po_number: S.string("Purchase order number or id.") },
      ["po_number"],
    ),
    handler: async (ctx, args) => {
      const po = await purchaseOrderByNumber(
        ctx.client,
        requireStr(args, "po_number"),
      );
      const { error } = await ctx.client.rpc("delete_purchase_order", {
        purchase_order_id: po.id,
      });
      if (error) throw new Error(`Delete PO: ${error.message}`);
      return { po_number: po.order_number, deleted: true };
    },
  },
  {
    name: "receive_purchase_order",
    description:
      "Record delivery against an approved purchase order. Pass receipts per SKU, or omit receipts to receive every outstanding line in full. Receiving a draft or archived product activates it, so it appears on the storefront.",
    inputSchema: schema(
      {
        po_number: S.string("Purchase order number or id."),
        receipts: {
          type: "array",
          description:
            "What actually arrived. Omit to receive all outstanding quantities.",
          items: schema(
            {
              sku: S.string("Variant SKU."),
              quantity: S.number("Quantity received now."),
            },
            ["sku", "quantity"],
          ),
        },
        note: S.string("Note for the receipt."),
      },
      ["po_number"],
    ),
    handler: async (ctx, args) => {
      const po = await purchaseOrderByNumber(
        ctx.client,
        requireStr(args, "po_number"),
      );
      const itemsResult = await ctx.client
        .from("purchase_order_items")
        .select("*")
        .eq("purchase_order_id", po.id);
      if (itemsResult.error) {
        throw new Error(`Load PO lines: ${itemsResult.error.message}`);
      }
      const items = itemsResult.data ?? [];
      const note = str(args, "note") ?? null;
      const received: Array<{ sku: string; quantity: number }> = [];
      /* The receipts branch below reports variant.sku; receiving everything
         reported item.variant_id under the same key, so a model reading the
         answer repeats a UUID back as a SKU and any follow-up call with it
         fails. Resolve the lines' SKUs once up front. */
      const skuByVariantId = new Map<string, string>();
      if (items.length) {
        const variantsResult = await ctx.client
          .from("product_variants")
          .select("id, sku")
          .in("id", items.map((row) => row.variant_id));
        if (variantsResult.error) {
          throw new Error(`Load PO lines: ${variantsResult.error.message}`);
        }
        for (const row of variantsResult.data ?? []) {
          skuByVariantId.set(row.id, row.sku);
        }
      }

      const rawReceipts = args.receipts;
      if (Array.isArray(rawReceipts) && rawReceipts.length > 0) {
        for (const raw of rawReceipts as Args[]) {
          const { variant } = await variantBySku(
            ctx.client,
            requireStr(raw, "sku"),
          );
          const item = items.find((row) => row.variant_id === variant.id);
          if (!item) {
            throw new Error(`The PO has no line for SKU ${variant.sku}.`);
          }
          const quantity = requireNum(raw, "quantity");
          await receivePurchaseOrderItem(ctx.client, {
            purchaseOrderItemId: item.id,
            quantity,
            note,
            idempotencyKey: newKey(),
          });
          received.push({ sku: variant.sku, quantity });
        }
      } else {
        for (const item of items) {
          const outstanding =
            Number(item.quantity_ordered) - Number(item.quantity_received);
          if (outstanding <= 0) continue;
          await receivePurchaseOrderItem(ctx.client, {
            purchaseOrderItemId: item.id,
            quantity: outstanding,
            note,
            idempotencyKey: newKey(),
          });
          received.push({
            sku: skuByVariantId.get(item.variant_id) ?? item.variant_id,
            quantity: outstanding,
          });
        }
      }
      return { po_number: po.order_number, received };
    },
  },

  /* ----- orders & sales ----- */
  {
    name: "list_orders",
    description:
      "Orders, newest first, with customer, status, payment, and totals. Supports search and status filters and pagination.",
    inputSchema: schema({
      search: S.string("Match against order number, customer name, or phone."),
      status: S.enum("Only orders with this status.", [
        "pending_payment",
        "paid",
        "processing",
        "partially_fulfilled",
        "fulfilled",
        "cancelled",
        "refunded",
      ]),
      page: S.number("Page number, starting at 1."),
      page_size: S.number("Orders per page (default 20, max 100)."),
    }),
    handler: async (ctx, args) => {
      const page = Math.max(num(args, "page") ?? 1, 1);
      const pageSize = Math.min(Math.max(num(args, "page_size") ?? 20, 1), 100);
      const result = await ctx.client.rpc("get_staff_orders_page", {
        page,
        page_size: pageSize,
        search: str(args, "search") ?? null,
        status:
          (str(args, "status") as Database["public"]["Enums"]["order_status"]) ??
          null,
      });
      if (result.error) throw new Error(`Load orders: ${result.error.message}`);
      const payload = result.data as unknown as {
        data: Array<Record<string, unknown>>;
        pagination: Record<string, unknown>;
      };
      if (!Array.isArray(payload?.data)) {
        throw new Error(
          "Load orders: get_staff_orders_page did not return an orders array.",
        );
      }
      return {
        pagination: payload.pagination,
        orders: payload.data.map((order) => ({
          order_number: order.order_number,
          order_id: order.id,
          customer: order.customer_name ?? order.customer,
          phone: order.phone,
          status: order.status,
          payment_method: order.payment_method,
          payment_status: order.payment_status,
          total_bdt: Number(order.total),
          items: order.items,
          placed_at: order.placed_at,
          notes: order.notes ?? undefined,
        })),
      };
    },
  },
  {
    name: "get_order",
    description: "One order with its line items.",
    inputSchema: schema(
      { order: S.string("Order number (e.g. SO-1042) or order id.") },
      ["order"],
    ),
    handler: async (ctx, args) => {
      const order = await orderByNumberOrId(
        ctx.client,
        requireStr(args, "order"),
      );
      const lines = await loadOrderItems(ctx.client, order.id);
      /* The customer joins through orders.customer_id; walk-in counter sales
         share one identity whose "phone" is a sentinel, not a number. */
      const orderCustomer = Array.isArray(order.customers)
        ? order.customers[0]
        : order.customers;
      return {
        order_number: order.order_number,
        order_id: order.id,
        customer: orderCustomer?.full_name ?? undefined,
        phone:
          orderCustomer?.phone && orderCustomer.phone !== "walk-in"
            ? orderCustomer.phone
            : undefined,
        status: order.status,
        total_bdt: Number(order.total),
        notes: order.notes ?? undefined,
        placed_at: order.created_at,
        lines: lines.map((line) => ({
          item: `${line.product} · ${line.variant}`,
          sku: line.sku,
          unit: line.unitName,
          quantity: line.quantity,
          unit_price_bdt: line.unitPrice,
          total_bdt: line.total,
        })),
      };
    },
  },
  {
    name: "create_sale",
    description:
      "Record a counter/walk-in sale (or phone order). Items are given by SKU with quantities in the variant's unit; price per unit is optional for negotiated amounts. Stock is reserved/deducted automatically.",
    inputSchema: schema(
      {
        customer_name: S.string("Customer name. Default: Walk-in."),
        phone: S.string("Customer phone. Default: the shared walk-in identity."),
        payment_method: S.enum(
          "How the customer pays. 'due' records baki (pay later).",
          ["cash_on_delivery", "bkash", "nagad", "card", "due"],
        ),
        items: {
          type: "array",
          description: "What was sold.",
          items: schema(
            {
              sku: S.string("Variant SKU."),
              quantity: S.number("Quantity in the variant's unit."),
              price: S.number(
                "Negotiated price per unit, BDT. Omit for catalog price.",
              ),
            },
            ["sku", "quantity"],
          ),
        },
        address_line_1: S.string("Delivery address, if any."),
        city: S.string("City for delivery."),
        notes: S.string("Notes on the sale."),
      },
      ["payment_method", "items"],
    ),
    handler: async (ctx, args) => {
      const rawItems = args.items;
      if (!Array.isArray(rawItems) || rawItems.length === 0) {
        throw new Error("items must be a non-empty array.");
      }
      const items = (rawItems as Args[]).map((raw) => ({
        sku: requireStr(raw, "sku").toUpperCase(),
        quantity: requireNum(raw, "quantity"),
        ...(num(raw, "price") !== undefined ? { price: num(raw, "price") } : {}),
      }));
      /* Same rule as the portal's sale form: no number is allowed for a
         walk-in, a wrong one is not. */
      const phoneTyped = str(args, "phone")?.trim() ?? "";
      if (phoneTyped && !normalizeBdMobile(phoneTyped)) {
        throw new Error(
          "phone must be a Bangladeshi mobile number, for example " + BD_MOBILE_EXAMPLE + ".",
        );
      }
      const result = await createStaffSale(ctx.client, {
        customerName: str(args, "customer_name") ?? "Walk-in",
        phone: phoneTyped ? (normalizeBdMobile(phoneTyped) ?? phoneTyped) : "walk-in",
        email: "",
        shippingAddress: {
          address_line_1: str(args, "address_line_1") ?? "Counter sale",
          city: str(args, "city") ?? "Dhaka",
        },
        paymentMethod: requireStr(args, "payment_method") as
          | "cash_on_delivery"
          | "bkash"
          | "nagad"
          | "card"
          | "due",
        items,
        notes: str(args, "notes"),
        idempotencyKey: newKey(),
      });
      return { created: true, result };
    },
  },
  {
    name: "update_order_status",
    description:
      "Move an order to a new status (paid, processing, fulfilled, cancelled…). The database enforces which transitions are legal.",
    inputSchema: schema(
      {
        order: S.string("Order number or id."),
        status: S.enum("New status.", [
          "pending_payment",
          "paid",
          "processing",
          "fulfilled",
          "cancelled",
        ]),
        note: S.string(
          "Reason or note for the change. For cancelled, write it for the customer: it appears on their account as the reason the order was cancelled (the portal offers: item out of stock, customer asked to cancel, could not reach the customer, address outside the delivery area, payment not received, duplicate order).",
        ),
      },
      ["order", "status"],
    ),
    handler: async (ctx, args) => {
      const order = await orderByNumberOrId(
        ctx.client,
        requireStr(args, "order"),
      );
      const result = await updateOrderStatus(
        ctx.client,
        order.id,
        requireStr(args, "status") as Database["public"]["Enums"]["order_status"],
        str(args, "note") ?? "Updated via MCP",
      );
      return { order_number: order.order_number, result };
    },
  },
  {
    name: "record_due_payment",
    description:
      "Settle a due/baki sale: mark the outstanding payment on an order as paid.",
    inputSchema: schema({ order: S.string("Order number or id.") }, ["order"]),
    handler: async (ctx, args) => {
      const order = await orderByNumberOrId(
        ctx.client,
        requireStr(args, "order"),
      );
      const result = await recordDuePayment(ctx.client, order.id);
      return { order_number: order.order_number, result };
    },
  },

  /* ----- stock ----- */
  {
    name: "receive_stock",
    description:
      "Receive stock outside a purchase order (opening stock, ad-hoc buys).",
    inputSchema: schema(
      {
        sku: S.string("Variant SKU."),
        quantity: S.number("Quantity received, in the variant's unit."),
        note: S.string("Note for the receipt."),
      },
      ["sku", "quantity"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const location = await resolveLocation(ctx.client);
      const result = await receiveStock(ctx.client, {
        variantId: variant.id,
        locationId: location.id,
        quantity: requireNum(args, "quantity"),
        referenceType: "manual",
        referenceId: null,
        note: str(args, "note") ?? null,
        idempotencyKey: newKey(),
      });
      return { sku: variant.sku, result };
    },
  },
  {
    name: "adjust_stock",
    description:
      "Correct on-hand stock up or down with a reason (count correction, spillage, found stock…). Use negative quantity_delta to reduce.",
    inputSchema: schema(
      {
        sku: S.string("Variant SKU."),
        quantity_delta: S.number("Change to on-hand quantity; negative reduces."),
        reason: S.string("Why the stock is being adjusted."),
      },
      ["sku", "quantity_delta", "reason"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const location = await resolveLocation(ctx.client);
      const result = await adjustInventory(ctx.client, {
        variantId: variant.id,
        locationId: location.id,
        quantityDelta: requireNum(args, "quantity_delta"),
        referenceId: null,
        reason: requireStr(args, "reason"),
        idempotencyKey: newKey(),
      });
      return { sku: variant.sku, result };
    },
  },
  {
    name: "record_damage",
    description:
      "Move stock from sellable to damaged with a reason (broken, expired, spoiled…).",
    inputSchema: schema(
      {
        sku: S.string("Variant SKU."),
        quantity: S.number("Quantity damaged, in the variant's unit."),
        reason: S.string("What happened."),
      },
      ["sku", "quantity", "reason"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const location = await resolveLocation(ctx.client);
      const result = await recordDamage(ctx.client, {
        variantId: variant.id,
        locationId: location.id,
        quantity: requireNum(args, "quantity"),
        referenceId: null,
        reason: requireStr(args, "reason"),
        idempotencyKey: newKey(),
      });
      return { sku: variant.sku, result };
    },
  },
  {
    name: "dispose_damaged_stock",
    description:
      "Permanently write off stock that was already recorded as damaged (thrown away, destroyed).",
    inputSchema: schema(
      {
        sku: S.string("Variant SKU."),
        quantity: S.number("Damaged quantity to dispose."),
        reason: S.string("Why it is being disposed."),
      },
      ["sku", "quantity", "reason"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const location = await resolveLocation(ctx.client);
      const result = await disposeDamagedStock(ctx.client, {
        variantId: variant.id,
        locationId: location.id,
        quantity: requireNum(args, "quantity"),
        referenceId: null,
        reason: requireStr(args, "reason"),
        idempotencyKey: newKey(),
      });
      return { sku: variant.sku, result };
    },
  },
  {
    name: "inspect_return",
    description:
      "Record a customer/vendor return: receive the goods and either restock them or mark them damaged.",
    inputSchema: schema(
      {
        sku: S.string("Variant SKU."),
        quantity: S.number("Returned quantity."),
        disposition: S.enum("What happens to the goods.", ["restock", "damaged"]),
        reason: S.string("Why the goods came back."),
      },
      ["sku", "quantity", "disposition", "reason"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const location = await resolveLocation(ctx.client);
      const disposition = requireStr(args, "disposition");
      if (disposition !== "restock" && disposition !== "damaged") {
        throw new Error("disposition must be restock or damaged.");
      }
      const result = await inspectReturn(ctx.client, {
        variantId: variant.id,
        locationId: location.id,
        quantity: requireNum(args, "quantity"),
        disposition,
        referenceId: null,
        reason: requireStr(args, "reason"),
        receiptIdempotencyKey: newKey(),
        dispositionIdempotencyKey: newKey(),
      });
      return { sku: variant.sku, result };
    },
  },
  {
    name: "clear_stock_history",
    description:
      "Wipe one variant's stock movement log (admin/manager only). Balances stay untouched — this clears history, not stock.",
    inputSchema: schema({ sku: S.string("Variant SKU.") }, ["sku"]),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const result = await clearVariantMovements(ctx.client, variant.id);
      return { sku: variant.sku, result };
    },
  },
  {
    name: "update_order",
    description:
      "Edit an order after the fact: change quantities, add or remove lines, or fix customer details. When items is passed it REPLACES the full line set (quantities in each variant's base unit); stock and totals are recomputed automatically.",
    inputSchema: schema(
      {
        order: S.string("Order number or id."),
        items: {
          type: "array",
          description:
            "The complete new line set. Omit to keep the current lines.",
          items: schema(
            {
              sku: S.string("Variant SKU."),
              quantity: S.number("Quantity in the variant's unit."),
              price: S.number("Negotiated price per unit, BDT. Optional."),
            },
            ["sku", "quantity"],
          ),
        },
        customer_name: S.string("New customer name."),
        phone: S.string("New customer phone."),
        address_line: S.string("New address line."),
        city: S.string("New city."),
        notes: S.string("New order notes."),
      },
      ["order"],
    ),
    handler: async (ctx, args) => {
      const found = await orderByNumberOrId(ctx.client, requireStr(args, "order"));
      const full = await ctx.client
        .from("orders")
        .select("id, order_number, customer_id, notes, shipping_address")
        .eq("id", found.id)
        .single();
      if (full.error) throw new Error(`Load order: ${full.error.message}`);
      const customer = await ctx.client
        .from("customers")
        .select("full_name, phone")
        .eq("id", full.data.customer_id)
        .single();
      if (customer.error) {
        throw new Error(`Load customer: ${customer.error.message}`);
      }
      const shipping =
        full.data.shipping_address &&
        typeof full.data.shipping_address === "object" &&
        !Array.isArray(full.data.shipping_address)
          ? (full.data.shipping_address as Record<string, unknown>)
          : {};
      let items: Array<{ sku: string; quantity: number; price?: number }>;
      const rawItems = args.items;
      if (Array.isArray(rawItems) && rawItems.length > 0) {
        items = (rawItems as Args[]).map((raw) => ({
          sku: requireStr(raw, "sku").toUpperCase(),
          quantity: requireNum(raw, "quantity"),
          ...(num(raw, "price") !== undefined
            ? { price: num(raw, "price") }
            : {}),
        }));
      } else {
        const lines = await loadOrderItems(ctx.client, full.data.id);
        items = lines.map((line) => ({
          sku: line.sku,
          quantity: line.quantity,
          price: line.unitPrice,
        }));
      }
      const result = await updateStaffOrder(ctx.client, {
        orderId: full.data.id,
        customerName:
          str(args, "customer_name") ?? customer.data.full_name ?? "Walk-in",
        phone: str(args, "phone") ?? customer.data.phone ?? "walk-in",
        addressLine:
          str(args, "address_line") ??
          (typeof shipping.address_line_1 === "string"
            ? shipping.address_line_1
            : ""),
        city:
          str(args, "city") ??
          (typeof shipping.city === "string" ? shipping.city : ""),
        notes: str(args, "notes") ?? full.data.notes ?? "",
        items,
        idempotencyKey: newKey(),
      });
      return { order_number: full.data.order_number, result };
    },
  },
  {
    name: "set_order_notes",
    description: "Save or replace the notes on an order.",
    inputSchema: schema(
      {
        order: S.string("Order number or id."),
        notes: S.string("The note text."),
      },
      ["order", "notes"],
    ),
    handler: async (ctx, args) => {
      const order = await orderByNumberOrId(
        ctx.client,
        requireStr(args, "order"),
      );
      const saved = await setStaffOrderNotes(
        ctx.client,
        order.id,
        requireStr(args, "notes"),
      );
      /* setStaffOrderNotes answers false rather than throwing when the RPC is
         absent. Returned as a field it reads as a success with a footnote, so
         the owner is told the note is on the order when it is nowhere. */
      if (!saved) {
        throw new Error(
          "The set_staff_order_notes function is not deployed on this database, so the note was not saved.",
        );
      }
      return { order_number: order.order_number, saved: true };
    },
  },
  {
    name: "delete_order",
    description:
      "Move an order in any status to the trash (admin), restorable for 30 days. Remaining stock goes back on the shelf through the ledger (and back out again on restore); a reversal the ledger refuses is listed in result.stock_reversals_skipped rather than blocking the delete. Return records for the order go with it.",
    inputSchema: schema({ order: S.string("Order number or id.") }, ["order"]),
    handler: async (ctx, args) => {
      const order = await orderByNumberOrId(
        ctx.client,
        requireStr(args, "order"),
      );
      const result = await deleteStaffOrder(ctx.client, order.id);
      return { deleted: true, order_number: order.order_number, result };
    },
  },
  {
    name: "update_purchase_order",
    description:
      "Edit a DRAFT or SUBMITTED purchase order: replace its lines, expected date, or notes. Approved and later orders are refused by the database.",
    inputSchema: schema(
      {
        po_number: S.string("Purchase order number or id."),
        lines: {
          type: "array",
          description: "The complete new line set. Omit to keep current lines.",
          items: schema(
            {
              sku: S.string("Variant SKU."),
              quantity: S.number("Quantity to order."),
              unit_cost: S.number("Buy cost per unit, BDT. Optional."),
            },
            ["sku", "quantity"],
          ),
        },
        expected_at: S.string("New expected delivery date, YYYY-MM-DD."),
        notes: S.string("New notes."),
      },
      ["po_number"],
    ),
    handler: async (ctx, args) => {
      const po = await purchaseOrderByNumber(
        ctx.client,
        requireStr(args, "po_number"),
      );
      let lines: Array<{ variantId: string; quantity: number; unitCost: number }>;
      const rawLines = args.lines;
      if (Array.isArray(rawLines) && rawLines.length > 0) {
        lines = [];
        for (const raw of rawLines as Args[]) {
          const { variant } = await variantBySku(
            ctx.client,
            requireStr(raw, "sku"),
          );
          lines.push({
            variantId: variant.id,
            quantity: requireNum(raw, "quantity"),
            unitCost:
              num(raw, "unit_cost") ?? Number(variant.weighted_average_cost),
          });
        }
      } else {
        const itemsResult = await ctx.client
          .from("purchase_order_items")
          .select("*")
          .eq("purchase_order_id", po.id);
        if (itemsResult.error) {
          throw new Error(`Load PO lines: ${itemsResult.error.message}`);
        }
        lines = (itemsResult.data ?? []).map((item) => ({
          variantId: item.variant_id,
          quantity: Number(item.quantity_ordered),
          unitCost: Number(item.unit_cost),
        }));
      }
      const result = await updatePurchaseOrder(ctx.client, {
        purchaseOrderId: po.id,
        supplierId: po.supplier_id,
        expectedAt: str(args, "expected_at") ?? po.expected_at,
        notes: str(args, "notes") ?? po.notes ?? "",
        lines,
      });
      return { po_number: po.order_number, result };
    },
  },
  {
    name: "add_vendor_brand_image",
    description:
      "Add a picture of a brand this vendor carries, shown on their page in the staff portal. Supply the picture as image_url (a direct link or a page to pull the main image from) or image_base64.",
    inputSchema: schema(
      {
        vendor: S.string("Vendor name or id."),
        brand_name: S.string("The brand the picture is of."),
        ...imageProps,
      },
      ["vendor", "brand_name"],
    ),
    handler: async (ctx, args) => {
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      const image = await resolveImageInput(args);
      const url = await uploadProductImageBytes(
        ctx.client,
        image,
        "vendor-brands",
      );
      const brandName = requireStr(args, "brand_name");
      const brandImages = [
        ...vendorBrandImages(vendor.brand_images),
        { name: brandName, url },
      ];
      await updateSupplier(
        ctx.client,
        vendor.id,
        vendorAsUpdate(vendor, brandImages),
      );
      return { added: true, vendor: vendor.name, brand: brandName, url };
    },
  },
  {
    name: "remove_vendor_brand_image",
    description:
      "Remove a brand picture from a vendor's page, by the brand name it was filed under.",
    inputSchema: schema(
      {
        vendor: S.string("Vendor name or id."),
        brand_name: S.string("The brand whose picture should go."),
      },
      ["vendor", "brand_name"],
    ),
    handler: async (ctx, args) => {
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      const brandName = requireStr(args, "brand_name");
      const current = vendorBrandImages(vendor.brand_images);
      const remaining = current.filter(
        (entry) => entry.name.toLowerCase() !== brandName.toLowerCase(),
      );
      if (remaining.length === current.length) {
        throw new Error(
          `${vendor.name} has no brand picture filed under "${brandName}".`,
        );
      }
      await updateSupplier(
        ctx.client,
        vendor.id,
        vendorAsUpdate(vendor, remaining),
      );
      return { removed: true, vendor: vendor.name, brand: brandName };
    },
  },
  {
    name: "add_vendor_product",
    description:
      "Add a product to a vendor's catalog as one source among others, without making them the preferred vendor. link_product_vendor prefers the vendor and demotes everyone else, so use this one to record a second or backup supplier.",
    inputSchema: schema(
      {
        sku: S.string("Variant SKU."),
        vendor: S.string("Vendor name or id."),
        unit_cost: S.number("Their quoted buy cost per unit, BDT."),
      },
      ["sku", "vendor"],
    ),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      await addSupplierProduct(
        ctx.client,
        vendor.id,
        variant.id,
        num(args, "unit_cost") ?? 0,
      );
      return {
        added: true,
        sku: variant.sku,
        vendor: vendor.name,
        preferred: false,
      };
    },
  },
  {
    name: "remove_vendor_product",
    description: "Remove one product from a vendor's supply catalog.",
    inputSchema: schema(
      {
        vendor: S.string("Vendor name or id."),
        sku: S.string("Variant SKU to remove from their catalog."),
      },
      ["vendor", "sku"],
    ),
    handler: async (ctx, args) => {
      const vendor = await vendorByNameOrId(
        ctx.client,
        requireStr(args, "vendor"),
      );
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      await removeSupplierProduct(ctx.client, vendor.id, variant.id);
      return { removed: true, vendor: vendor.name, sku: variant.sku };
    },
  },
  {
    name: "unlink_product_vendor",
    description:
      "Remove every vendor link from a product variant — the 'no vendor' choice.",
    inputSchema: schema({ sku: S.string("Variant SKU.") }, ["sku"]),
    handler: async (ctx, args) => {
      const { variant } = await variantBySku(
        ctx.client,
        requireStr(args, "sku"),
      );
      await unlinkVariantSuppliers(ctx.client, variant.id);
      return { unlinked: true, sku: variant.sku };
    },
  },
  {
    name: "set_staff_access",
    description:
      "Change a staff member's role (admin/manager/staff) or activate/deactivate their portal access (admin only).",
    inputSchema: schema(
      {
        staff: S.string("Staff member's name or user id."),
        role: S.enum("New role.", ["admin", "manager", "staff"]),
        active: S.boolean("true to activate, false to deactivate."),
      },
      ["staff"],
    ),
    handler: async (ctx, args) => {
      const value = requireStr(args, "staff");
      const query = ctx.client
        .from("profiles")
        .select("id, full_name, role, is_active")
        .neq("role", "customer");
      const result = UUID_PATTERN.test(value)
        ? await query.eq("id", value)
        : await query.ilike("full_name", `%${likeLiteral(value)}%`);
      if (result.error) throw new Error(`Find staff: ${result.error.message}`);
      const rows = result.data ?? [];
      if (rows.length === 0) throw new Error(`No staff member matches "${value}".`);
      if (rows.length > 1) {
        throw new Error(
          `Several staff members match "${value}": ${rows
            .map((row) => row.full_name ?? row.id)
            .join(", ")}. Be more specific.`,
        );
      }
      const profile = rows[0];
      const role = (str(args, "role") ?? profile.role) as
        | "admin"
        | "manager"
        | "staff";
      const active = bool(args, "active") ?? profile.is_active;
      const updated = await updateStaffAccess(ctx.client, profile.id, role, active);
      return { staff: profile.full_name, role, active, result: updated };
    },
  },
  {
    name: "get_hero_banner",
    description:
      "The storefront hero banner configuration: settings (heights, autoplay…) and every slide including switched-off ones. Use before save_hero_banner.",
    inputSchema: schema({}),
    handler: async (ctx) => loadHeroBannerAdmin(ctx.client),
  },
  {
    name: "save_hero_banner",
    description:
      "Replace the storefront hero banner. Call get_hero_banner first, modify the returned object, and pass the COMPLETE config back (settings + all slides). Slide images here must already be hosted (use existing imageUrl values); to put a new picture on a slide use set_hero_slide_image, and to add a slide with a new picture use add_hero_slide.",
    inputSchema: schema(
      {
        config: {
          type: "object",
          description:
            "The full hero banner config, in the exact shape get_hero_banner returns.",
        },
        confirm_remove_all_slides: S.boolean(
          "Required to save a config with no slides at all, which takes the banner off the storefront.",
        ),
      },
      ["config"],
    ),
    handler: async (ctx, args) => {
      const config = args.config;
      if (
        !config ||
        typeof config !== "object" ||
        !("settings" in config) ||
        !("slides" in config)
      ) {
        throw new Error(
          "config must be the full object from get_hero_banner (settings + slides).",
        );
      }
      const slides = (config as { slides?: unknown }).slides;
      if (!Array.isArray(slides)) {
        throw new Error("config.slides must be the array get_hero_banner returned.");
      }
      /* This save is a replace-all: whatever is not in the array is deleted.
         An empty one is valid input and wipes the storefront's banner, which
         is also what a model produces when it loses the array on the way
         through — so emptying it has to be asked for on purpose. */
      if (!slides.length && bool(args, "confirm_remove_all_slides") !== true) {
        throw new Error(
          "config.slides is empty, which would remove every hero slide from the storefront. Pass confirm_remove_all_slides: true if that is intended, or call get_hero_banner and send its slides back with your edits.",
        );
      }
      return saveHeroBannerConfig(ctx.client, config as HeroBannerConfig);
    },
  },
  {
    name: "set_hero_slide_image",
    description:
      "Replace the background picture of one hero slide from image_url (a direct JPG/PNG/WebP link, or a page whose main image is used) or image_base64. The picture is stored by the shop; the old upload is removed once the slide no longer points at it.",
    inputSchema: schema(
      {
        slide: S.string("Slide id, or its exact heading (see get_hero_banner)."),
        ...imageProps,
      },
      ["slide"],
    ),
    handler: async (ctx, args) => {
      const config = await loadHeroBannerAdmin(ctx.client);
      const slide = heroSlideByRef(config, requireStr(args, "slide"));
      const image = await resolveImageInput(args);
      const uploaded = await uploadBannerImageBytes(ctx.client, image, "slides");
      const saved = await saveHeroBannerConfig(ctx.client, {
        settings: config.settings,
        slides: config.slides.map((entry) =>
          entry.id === slide.id
            ? { ...entry, imageUrl: uploaded.url, imagePath: uploaded.path }
            : entry,
        ),
      });
      /* The portal's Duplicate shares one file between two slides; retire
         the old picture only when no other slide still shows it. */
      const stillShown = saved.slides.some(
        (entry) => entry.id !== slide.id && entry.imagePath === slide.imagePath,
      );
      if (!stillShown) {
        await removeHeroImages(
          ctx.client,
          bannerPathsUnder("slides", [slide.imagePath]),
        ).catch(() => {});
      }
      return {
        updated: true,
        slide: { id: slide.id, heading: slide.heading },
        image_url: uploaded.url,
        slides: saved.slides.length,
      };
    },
  },
  {
    name: "add_hero_slide",
    description:
      "Add a hero slide with a new background picture from image_url or image_base64, appended after the existing slides. Use save_hero_banner afterwards to reorder or edit settings.",
    inputSchema: schema(
      {
        heading: S.string("The slide's heading (required)."),
        description: S.string("A line under the heading. Optional."),
        text_position: {
          type: "string",
          enum: ["left", "center", "right"],
          description: "Where the copy sits. Default center.",
        },
        text_color: {
          type: "string",
          enum: ["light", "dark"],
          description:
            "Light copy for dark artwork, dark copy for light artwork. Default light.",
        },
        is_active: S.boolean("Show the slide right away. Default true."),
        ...imageProps,
      },
      ["heading"],
    ),
    handler: async (ctx, args) => {
      const heading = requireStr(args, "heading");
      const textPosition = args.text_position ?? "center";
      if (
        textPosition !== "left" &&
        textPosition !== "center" &&
        textPosition !== "right"
      ) {
        throw new Error("text_position must be left, center, or right.");
      }
      const textColor = args.text_color ?? "light";
      if (textColor !== "light" && textColor !== "dark") {
        throw new Error("text_color must be light or dark.");
      }
      const image = await resolveImageInput(args);
      const uploaded = await uploadBannerImageBytes(ctx.client, image, "slides");
      const config = await loadHeroBannerAdmin(ctx.client);
      const id = crypto.randomUUID();
      try {
        const saved = await saveHeroBannerConfig(ctx.client, {
          settings: config.settings,
          slides: [
            ...config.slides,
            {
              id,
              imageUrl: uploaded.url,
              imagePath: uploaded.path,
              heading,
              description:
                typeof args.description === "string" ? args.description : "",
              textPosition,
              textColor,
              isActive: bool(args, "is_active") ?? true,
            },
          ],
        });
        return {
          added: true,
          slide: { id, heading },
          image_url: uploaded.url,
          slides: saved.slides.length,
        };
      } catch (error) {
        /* The upload already happened; do not leave it orphaned. */
        await removeHeroImages(ctx.client, [uploaded.path]).catch(() => {});
        throw error;
      }
    },
  },
  {
    name: "get_promo_popup",
    description:
      "The homepage pop-up offer: enabled, startsAt/endsAt (UTC ISO 8601, null = no bound), intervalMs per slide, couponCode printed under the pictures, and the slides (image, linkUrl, alt). Use before save_promo_popup. The storefront shows it only inside the window, once per visit, and turns it off by itself when endsAt passes.",
    inputSchema: schema({}),
    handler: async (ctx) => loadPromoPopup(ctx.client),
  },
  {
    name: "save_promo_popup",
    description:
      "Replace the pop-up offer. Call get_promo_popup first, modify the returned object, and pass the COMPLETE object back. Slide images here must already be hosted (existing url/path pairs); to add or swap a picture use add_promo_popup_slide. couponCode should be a code from list_coupons — it is printed only while that coupon is valid. Fields are validated the way the portal editor validates them.",
    inputSchema: schema(
      {
        popup: {
          type: "object",
          description:
            "The full pop-up object, in the exact shape get_promo_popup returns.",
        },
      },
      ["popup"],
    ),
    handler: async (ctx, args) => {
      if (!args.popup || typeof args.popup !== "object") {
        throw new Error("popup must be the full object from get_promo_popup.");
      }
      const popup = toPromoPopup(args.popup);
      const problems = validatePromoPopup(popup);
      const keys = Object.keys(problems);
      if (keys.length) {
        throw new Error(
          `Fix these fields first: ${keys.map((key) => `${key}: ${problems[key]}`).join(" ")}`,
        );
      }
      /* The same refusal the portal editor makes: the storefront blanks a
         code that is not currently usable, so "saved" would be a lie. */
      if (popup.couponCode) {
        const coupons = await listCoupons(ctx.client);
        const match = coupons.find((entry) => entry.code === popup.couponCode);
        const status = match ? couponStatus(match, Date.now(), null) : "not_found";
        if (status !== "ok") {
          throw new Error(
            match
              ? `Coupon ${popup.couponCode} is not usable right now (${status.replaceAll("_", " ")}); fix it with update_coupon or clear couponCode.`
              : `Coupon ${popup.couponCode} does not exist; create it with create_coupon first or clear couponCode.`,
          );
        }
      }
      return savePromoPopup(ctx.client, popup);
    },
  },
  {
    name: "get_site_links",
    description:
      "The storefront footer's social media addresses (facebook, instagram, tiktok, youtube, x, pinterest, linkedin — empty string = not shown) and the payment methods it advertises under 'We accept' (cashOnDelivery, bkash, nagad, rocket, card, bank — booleans). Use before save_site_links.",
    inputSchema: schema({}),
    handler: async (ctx) => loadSiteLinks(ctx.client),
  },
  {
    name: "save_site_links",
    description:
      "Replace the footer's social links and payment methods. Call get_site_links first, modify the returned object, and pass the COMPLETE object back. Each social address must be a full https link on that network's own domain; at least one payment method must stay true. Validated the way the portal editor validates.",
    inputSchema: schema(
      {
        links: {
          type: "object",
          description: "The full object, in the exact shape get_site_links returns.",
        },
      },
      ["links"],
    ),
    handler: async (ctx, args) => {
      if (!args.links || typeof args.links !== "object") {
        throw new Error("links must be the full object from get_site_links.");
      }
      const links = toSiteLinks(args.links);
      const problems = validateSiteLinks(links);
      const keys = Object.keys(problems);
      if (keys.length) {
        throw new Error(
          `Fix these fields first: ${keys.map((key) => `${key}: ${problems[key]}`).join(" ")}`,
        );
      }
      return saveSiteLinks(ctx.client, links);
    },
  },
  {
    name: "add_promo_popup_slide",
    description:
      "Add a picture to the pop-up offer from image_url or image_base64 (up to four). Pass replace_position (1-based, as listed by get_promo_popup) to swap an existing picture instead of adding. link_url is where a tap on the picture goes (a path such as /deals, a section such as #shop, or an https:// address); alt describes the picture for screen readers.",
    inputSchema: schema(
      {
        ...imageProps,
        link_url: S.string("Optional. Where tapping the picture goes."),
        alt: S.string("Optional. A short description of the picture."),
        replace_position: S.number(
          "1-based position of an existing picture to replace. Omit to add.",
        ),
      },
      [],
    ),
    handler: async (ctx, args) => {
      const popup = await loadPromoPopup(ctx.client);
      const slides = popup.slides.slice();
      const linkUrl = typeof args.link_url === "string" ? args.link_url : "";
      const alt = typeof args.alt === "string" ? args.alt : "";
      let replaced: { url: string; path: string | null } | null = null;
      let uploadedPath: string | null = null;
      if (args.replace_position !== undefined) {
        const index = positionArg(args, "replace_position", slides.length);
        replaced = slides[index].image;
        const fetched = await resolveImageInput(args);
        const image = await uploadBannerImageBytes(ctx.client, fetched, "popup");
        uploadedPath = image.path;
        slides[index] = {
          ...slides[index],
          image,
          linkUrl: linkUrl || slides[index].linkUrl,
          alt: alt || slides[index].alt,
        };
      } else {
        if (slides.length >= promoPopupSlidesMax) {
          throw new Error(
            `The pop-up already has ${promoPopupSlidesMax} pictures. Remove one with remove_promo_popup_slide, or pass replace_position.`,
          );
        }
        const fetched = await resolveImageInput(args);
        const image = await uploadBannerImageBytes(ctx.client, fetched, "popup");
        uploadedPath = image.path;
        slides.push({ id: crypto.randomUUID(), image, linkUrl, alt });
      }
      try {
        const next = { ...popup, slides };
        const problems = validatePromoPopup(next);
        const keys = Object.keys(problems).filter((key) => key.startsWith("slides."));
        if (keys.length) {
          throw new Error(
            `Fix these first: ${keys.map((key) => `${key}: ${problems[key]}`).join(" ")}`,
          );
        }
        const saved = await savePromoPopup(ctx.client, next);
        /* Only the pop-up's own uploads are deleted: a slide pointed at a
           hero or homepage picture must not take that picture with it. */
        await removeHeroImages(
          ctx.client,
          bannerPathsUnder("popup", [replaced?.path]),
        ).catch(() => {});
        return { updated: true, slides: saved.slides.length, popup: saved };
      } catch (error) {
        /* The upload already happened; do not leave it orphaned. */
        if (uploadedPath) {
          await removeHeroImages(ctx.client, [uploadedPath]).catch(() => {});
        }
        throw error;
      }
    },
  },
  {
    name: "remove_promo_popup_slide",
    description:
      "Remove one picture from the pop-up offer by its 1-based position (as listed by get_promo_popup). The upload is deleted once nothing points at it. A pop-up left with no pictures simply stops showing.",
    inputSchema: schema(
      { position: S.number("1-based position of the picture to remove.") },
      ["position"],
    ),
    handler: async (ctx, args) => {
      const popup = await loadPromoPopup(ctx.client);
      const index = positionArg(args, "position", popup.slides.length);
      const removed = popup.slides[index];
      const saved = await savePromoPopup(ctx.client, {
        ...popup,
        slides: popup.slides.filter((_, i) => i !== index),
      });
      await removeHeroImages(
        ctx.client,
        bannerPathsUnder("popup", [removed.image.path]),
      ).catch(() => {});
      return { removed: true, slides: saved.slides.length };
    },
  },
  {
    name: "list_coupons",
    description:
      "Every coupon code, newest first: code, kind (flat or percent), value, minSubtotal, startsAt/endsAt (UTC ISO 8601, null = no bound), isActive, maxUses, timesUsed, note, firstOrderOnly, maxDiscount. A code works at checkout only while active, inside its window, under its use limit, at or above its minimum basket, and — for a first-order-only code — for a customer with no earlier non-cancelled order.",
    inputSchema: schema({}),
    handler: async (ctx) => listCoupons(ctx.client),
  },
  {
    name: "create_coupon",
    description:
      "Create a coupon code. kind is flat (a taka amount off) or percent (a share of the basket, at most 100). starts_at and ends_at set the time limit; min_subtotal the smallest basket it applies to; max_uses how many orders may use it in total. The discount comes off the basket, never off the delivery charge, and never more than the basket. To advertise it, put the code on the pop-up with save_promo_popup.",
    inputSchema: schema(
      {
        code: S.string("The code shoppers type, e.g. EID10. Letters, numbers, - and _."),
        kind: S.enum("flat or percent.", ["flat", "percent"]),
        value: S.number("Taka off for flat; percent off (0-100) for percent."),
        min_subtotal: S.number("Smallest basket the code applies to. Default 0."),
        starts_at: S.string("Optional. When it starts, ISO 8601 with a timezone, e.g. 2026-09-20T00:00:00+06:00."),
        ends_at: S.string("Optional. When it ends, ISO 8601 with a timezone."),
        max_uses: S.number("Optional. Total orders that may use it."),
        note: S.string("Optional note for staff."),
        is_active: S.boolean("Default true."),
        first_order_only: S.boolean("Optional. Only customers with no earlier non-cancelled order (by account or phone). Default false."),
        max_discount: S.number("Optional. Taka ceiling on a percent coupon's discount, e.g. 50 for '10% up to 50'. Percent coupons only."),
      },
      ["code", "kind", "value"],
    ),
    handler: async (ctx, args) => {
      const input = couponInputFrom(args, null);
      const problems = validateCouponInput(input);
      const keys = Object.keys(problems);
      if (keys.length) {
        throw new Error(
          `Fix these fields first: ${keys.map((key) => `${key}: ${problems[key]}`).join(" ")}`,
        );
      }
      return createCoupon(ctx.client, input);
    },
  },
  {
    name: "update_coupon",
    description:
      "Change a coupon, named by its code. Only the fields passed change: pass is_active false to switch a code off, ends_at to end it at a time, or new_code to rename it. Pass null for starts_at, ends_at, or max_uses to clear them.",
    inputSchema: schema(
      {
        code: S.string("The coupon to change."),
        new_code: S.string("A new code, if renaming."),
        kind: S.enum("flat or percent.", ["flat", "percent"]),
        value: S.number("Taka off for flat; percent off (0-100) for percent."),
        min_subtotal: S.number("Smallest basket the code applies to."),
        starts_at: S.string("ISO 8601, or null to clear."),
        ends_at: S.string("ISO 8601, or null to clear."),
        max_uses: S.number("Total orders that may use it, or null for no limit."),
        note: S.string("Note for staff."),
        is_active: S.boolean("Switch the code on or off."),
        first_order_only: S.boolean("Only customers with no earlier non-cancelled order."),
        max_discount: S.number("Taka ceiling on a percent coupon's discount, or null for no cap."),
      },
      ["code"],
    ),
    handler: async (ctx, args) => {
      const coupons = await listCoupons(ctx.client);
      const wanted = normalizeCouponCode(requireStr(args, "code"));
      const existing = coupons.find((entry) => entry.code === wanted);
      if (!existing) {
        throw new Error(
          `No coupon has the code ${wanted}. Coupons: ${coupons.map((entry) => entry.code).join(", ") || "none"}`,
        );
      }
      const input = couponInputFrom(
        { ...args, code: typeof args.new_code === "string" ? args.new_code : existing.code },
        existing,
      );
      const problems = validateCouponInput(input);
      const keys = Object.keys(problems);
      if (keys.length) {
        throw new Error(
          `Fix these fields first: ${keys.map((key) => `${key}: ${problems[key]}`).join(" ")}`,
        );
      }
      return updateCoupon(ctx.client, existing.id, input);
    },
  },
  {
    name: "delete_coupon",
    description:
      "Move a coupon code to the trash, restorable for 30 days. Orders that already used it keep their discount. To stop a code without deleting it, use update_coupon with is_active false.",
    inputSchema: schema({ code: S.string("The coupon to delete.") }, ["code"]),
    handler: async (ctx, args) => {
      const coupons = await listCoupons(ctx.client);
      const wanted = normalizeCouponCode(requireStr(args, "code"));
      const existing = coupons.find((entry) => entry.code === wanted);
      if (!existing) {
        throw new Error(`No coupon has the code ${wanted}.`);
      }
      await deleteCoupon(ctx.client, existing.id);
      return { deleted: true, code: existing.code, times_used: existing.timesUsed };
    },
  },
  {
    name: "get_homepage_content",
    description:
      "The editable homepage blocks below the product grid — ordering steps, promise banner, delivery offer banner, questions, contact band — every field filled out, hidden blocks included. Use before save_homepage_content. Copy may carry the tokens {delivery_fee} and {free_delivery_threshold}, which the storefront fills from the live delivery settings; never type a figure into the copy.",
    inputSchema: schema({}),
    handler: async (ctx) => loadHomepageContent(ctx.client),
  },
  {
    name: "save_homepage_content",
    description:
      "Replace the editable homepage blocks. Call get_homepage_content first, modify the returned object, and pass the COMPLETE object back. Each block has an enabled flag. Pictures here must already be hosted (an existing url/path pair from get_homepage_content); to upload new ones use set_homepage_offer_image, add_homepage_promise_image, and remove_homepage_promise_image. An empty promise.images list shows the shop's own product photos; offer.image null removes the offer picture. Fields are validated the way the portal editor validates them.",
    inputSchema: schema(
      {
        content: {
          type: "object",
          description:
            "The full content object, in the exact shape get_homepage_content returns.",
        },
      },
      ["content"],
    ),
    handler: async (ctx, args) => {
      if (!args.content || typeof args.content !== "object") {
        throw new Error(
          "content must be the full object from get_homepage_content.",
        );
      }
      const content = toHomepageContent(args.content);
      const problems = validateHomepageContent(content);
      const keys = Object.keys(problems);
      if (keys.length) {
        throw new Error(
          `Fix these fields first: ${keys.map((key) => `${key}: ${problems[key]}`).join(" ")}`,
        );
      }
      return saveHomepageContent(ctx.client, content);
    },
  },
  {
    name: "set_homepage_offer_image",
    description:
      "Replace the picture on the homepage delivery offer banner from image_url or image_base64, or pass remove: true to take the picture off so the copy fills the banner. The old upload is removed once nothing points at it.",
    inputSchema: schema(
      {
        ...imageProps,
        remove: S.boolean("Remove the picture instead of replacing it."),
      },
      [],
    ),
    handler: async (ctx, args) => {
      const content = await loadHomepageContent(ctx.client);
      const previous = content.offer.image;
      let image: { url: string; path: string | null } | null = null;
      if (bool(args, "remove") !== true) {
        const fetched = await resolveImageInput(args);
        image = await uploadBannerImageBytes(ctx.client, fetched, "homepage");
      }
      const saved = await saveHomepageContent(ctx.client, {
        ...content,
        offer: { ...content.offer, image },
      });
      await removeHeroImages(
        ctx.client,
        bannerPathsUnder("homepage", [previous?.path]),
      ).catch(() => {});
      return { updated: true, offer_image: saved.offer.image };
    },
  },
  {
    name: "add_homepage_promise_image",
    description:
      "Add a picture to the homepage promise banner from image_url or image_base64 (up to four; with none the banner shows the shop's own product photos). Pass replace_position (1-based, as listed by get_homepage_content) to swap an existing picture instead of adding.",
    inputSchema: schema(
      {
        ...imageProps,
        replace_position: S.number(
          "1-based position of an existing picture to replace. Omit to add.",
        ),
      },
      [],
    ),
    handler: async (ctx, args) => {
      const content = await loadHomepageContent(ctx.client);
      const images = content.promise.images.slice();
      let replaced: { url: string; path: string | null } | null = null;
      if (args.replace_position !== undefined) {
        const index = positionArg(args, "replace_position", images.length);
        replaced = images[index];
        const fetched = await resolveImageInput(args);
        images[index] = await uploadBannerImageBytes(ctx.client, fetched, "homepage");
      } else {
        if (images.length >= 4) {
          throw new Error(
            "The promise banner already has four pictures. Remove one with remove_homepage_promise_image, or pass replace_position.",
          );
        }
        const fetched = await resolveImageInput(args);
        images.push(await uploadBannerImageBytes(ctx.client, fetched, "homepage"));
      }
      const saved = await saveHomepageContent(ctx.client, {
        ...content,
        promise: { ...content.promise, images },
      });
      await removeHeroImages(
        ctx.client,
        bannerPathsUnder("homepage", [replaced?.path]),
      ).catch(() => {});
      return { updated: true, promise_images: saved.promise.images };
    },
  },
  {
    name: "remove_homepage_promise_image",
    description:
      "Remove one picture from the homepage promise banner by its 1-based position, as listed by get_homepage_content. Removing the last one puts the shop's own product photos back.",
    inputSchema: schema(
      { position: S.number("1-based position of the picture to remove.") },
      ["position"],
    ),
    handler: async (ctx, args) => {
      const content = await loadHomepageContent(ctx.client);
      const images = content.promise.images.slice();
      const index = positionArg(args, "position", images.length);
      const [removed] = images.splice(index, 1);
      const saved = await saveHomepageContent(ctx.client, {
        ...content,
        promise: { ...content.promise, images },
      });
      await removeHeroImages(
        ctx.client,
        bannerPathsUnder("homepage", [removed?.path]),
      ).catch(() => {});
      return { removed: true, promise_images: saved.promise.images };
    },
  },
  {
    name: "get_homepage_sections",
    description:
      "The storefront homepage product rows, including inactive ones. Use before save_homepage_sections.",
    inputSchema: schema({}),
    handler: async (ctx) => loadHomepageSectionsAdmin(ctx.client),
  },
  {
    name: "save_homepage_sections",
    description:
      "Replace the storefront homepage product rows. Call get_homepage_sections first, modify the returned array, and pass the COMPLETE array back.",
    inputSchema: schema(
      {
        sections: {
          type: "array",
          description:
            "The full sections array, in the exact shape get_homepage_sections returns.",
          items: { type: "object" },
        },
        confirm_remove_all_sections: S.boolean(
          "Required to save an empty array, which takes every merchandised row off the homepage.",
        ),
      },
      ["sections"],
    ),
    handler: async (ctx, args) => {
      if (!Array.isArray(args.sections)) {
        throw new Error(
          "sections must be the full array from get_homepage_sections.",
        );
      }
      /* Replace-all, exactly as above: an empty array clears every
         merchandised row off the homepage. */
      if (
        !args.sections.length &&
        bool(args, "confirm_remove_all_sections") !== true
      ) {
        throw new Error(
          "sections is empty, which would remove every merchandised row from the homepage. Pass confirm_remove_all_sections: true if that is intended, or call get_homepage_sections and send its sections back with your edits.",
        );
      }
      return saveHomepageSections(
        ctx.client,
        args.sections as unknown as HomepageSection[],
      );
    },
  },

  /* ----- delivery & backup ----- */
  {
    name: "get_delivery_settings",
    description:
      "The delivery charge, whether free delivery above a basket size is switched on, and that basket size. These are the figures place_order actually charges and the storefront advertises. While free_delivery_enabled is false the threshold decides nothing: every basket with something in it pays the charge, and no storefront page promises free delivery.",
    inputSchema: schema({}),
    handler: async (ctx) => {
      const settings = await loadDeliverySettings(ctx.client);
      return {
        delivery_fee_bdt: settings.deliveryFee,
        free_delivery_enabled: settings.freeDeliveryEnabled,
        free_delivery_threshold_bdt: settings.freeDeliveryThreshold,
      };
    },
  },
  {
    name: "set_delivery_settings",
    description:
      "Change the delivery charge, switch free delivery above a basket size on or off, and/or change that basket size. Pass only what should change; the rest keeps its current value. Takes effect on the storefront and on every new order immediately.",
    inputSchema: schema({
      delivery_fee_bdt: S.number("Delivery charge in BDT. 0 means always free."),
      free_delivery_enabled: S.boolean(
        "true to waive the charge once a basket reaches the threshold; false to charge every order regardless of size. The shop runs with this off.",
      ),
      free_delivery_threshold_bdt: S.number(
        "Basket total in BDT at or above which delivery is free, applied only while free_delivery_enabled is true.",
      ),
    }),
    handler: async (ctx, args) => {
      const current = await loadDeliverySettings(ctx.client);
      const fee = num(args, "delivery_fee_bdt") ?? current.deliveryFee;
      const threshold =
        num(args, "free_delivery_threshold_bdt") ??
        current.freeDeliveryThreshold;
      const enabled =
        bool(args, "free_delivery_enabled") ?? current.freeDeliveryEnabled;
      if (fee < 0 || threshold < 0) {
        throw new Error("Delivery figures cannot be negative.");
      }
      const saved = await saveDeliverySettings(ctx.client, {
        deliveryFee: fee,
        freeDeliveryThreshold: threshold,
        freeDeliveryEnabled: enabled,
      });
      return {
        delivery_fee_bdt: saved.deliveryFee,
        free_delivery_enabled: saved.freeDeliveryEnabled,
        free_delivery_threshold_bdt: saved.freeDeliveryThreshold,
      };
    },
  },
  /* ----- trash ----- */
  {
    name: "list_trash",
    description:
      `Everything deleted in the last ${TRASH_RETENTION_DAYS} days: products, customers, vendors, categories, orders, purchase orders and coupons, newest first, with when each goes for good. Items past their ${TRASH_RETENTION_DAYS} days are purged before the list is returned.`,
    inputSchema: schema({}),
    handler: async (ctx) => {
      const items = await loadTrash(ctx.client);
      return {
        count: items.length,
        retention_days: TRASH_RETENTION_DAYS,
        items: items.map((item) => ({
          trash_id: item.id,
          kind: item.kind,
          label: item.label,
          detail: item.detail,
          deleted_at: item.deletedAt,
          deleted_by: item.deletedBy,
          expires_at: item.expiresAt,
        })),
      };
    },
  },
  {
    name: "restore_from_trash",
    description:
      "Put a deleted record back exactly as it was, and re-point whatever referenced it (order lines, purchase orders) at it again. Takes the trash_id from list_trash. Orders and purchase orders can only be restored by an admin. Anything linked that could not come back is listed under skipped with the database's reason.",
    inputSchema: schema({ trash_id: S.string("The trash_id from list_trash.") }, ["trash_id"]),
    handler: async (ctx, args) => {
      const result = await restoreFromTrash(ctx.client, requireStr(args, "trash_id"));
      return { ...result, summary: describeRestore(result) };
    },
  },
  {
    name: "delete_forever",
    description:
      "Remove one item from the trash now, ahead of its 30 days. This cannot be undone. Takes the trash_id from list_trash.",
    inputSchema: schema({ trash_id: S.string("The trash_id from list_trash.") }, ["trash_id"]),
    handler: async (ctx, args) => {
      await purgeTrashItem(ctx.client, requireStr(args, "trash_id"));
      return { purged: true };
    },
  },
  {
    name: "empty_trash",
    description:
      "Remove everything in the trash now. This cannot be undone; confirm with the owner first. Admin only.",
    inputSchema: schema({ confirm: S.boolean("Must be true.") }, ["confirm"]),
    handler: async (ctx, args) => {
      if (bool(args, "confirm") !== true) throw new Error("Pass confirm: true to empty the trash.");
      const purged = await emptyTrash(ctx.client);
      return { purged };
    },
  },

  /* ----- maintenance mode ----- */
  {
    name: "get_store_status",
    description:
      "Whether the shop is open to customers or closed for maintenance, and the message shoppers see while it is closed. Closed means every storefront page shows the maintenance page and no customer order can be placed; the portal, counter sales and this connector keep working.",
    inputSchema: schema({}),
    handler: async (ctx) => {
      const status = await loadStoreStatus(ctx.client);
      return {
        storefront: status.maintenanceMode ? "closed for maintenance" : "open",
        maintenance_mode: status.maintenanceMode,
        maintenance_message: status.maintenanceMessage,
      };
    },
  },
  {
    name: "set_maintenance_mode",
    description:
      "Close the shop to customers (enabled: true) or reopen it (enabled: false). While closed, every storefront page shows the maintenance page with the given message and customer orders are refused; staff tools are unaffected. Shoppers see the change within about fifteen seconds. Pass message to change the wording; omit it to keep the current one, or pass an empty string for the built-in wording.",
    inputSchema: schema(
      {
        enabled: S.boolean("true to close the shop for maintenance, false to reopen it."),
        message: S.string(
          `Message shown to shoppers while the shop is closed, at most ${MAX_MAINTENANCE_MESSAGE_LENGTH} characters. Empty string restores the built-in wording.`,
        ),
      },
      ["enabled"],
    ),
    handler: async (ctx, args) => {
      const enabled = bool(args, "enabled");
      if (enabled === undefined) throw new Error("enabled is required.");
      const current = await loadStoreStatus(ctx.client);
      const message =
        typeof args.message === "string"
          ? args.message.trim().slice(0, MAX_MAINTENANCE_MESSAGE_LENGTH)
          : current.maintenanceMessage;
      const saved = await saveStoreStatus(ctx.client, {
        maintenanceMode: enabled,
        maintenanceMessage: message,
      });
      return {
        storefront: saved.maintenanceMode ? "closed for maintenance" : "open",
        maintenance_mode: saved.maintenanceMode,
        maintenance_message: saved.maintenanceMessage,
        note: "Shoppers see the change within about fifteen seconds.",
      };
    },
  },
  {
    name: "get_backup_summary",
    description:
      "How much data a full backup would contain, table by table. Read-only. Taking and restoring an actual backup is done in the staff portal under Settings > Backup — restoring overwrites the whole shop, so it is deliberately not offered here.",
    inputSchema: schema({}),
    handler: async (ctx) => {
      const { data, error } = await ctx.client.rpc("export_full_backup");
      if (error) throw new Error(`Read backup: ${error.message}`);
      const payload = data as { tables?: Record<string, unknown[]> } | null;
      if (!payload?.tables) {
        throw new Error("The database export came back empty.");
      }
      /* Row counts only. The rows themselves are the entire shop, which is
         far past anything worth returning through a chat transcript. */
      const tables = Object.entries(payload.tables)
        .map(([table, rows]) => ({
          table,
          rows: Array.isArray(rows) ? rows.length : 0,
        }))
        .sort((left, right) => right.rows - left.rows);
      return {
        tables,
        total_rows: tables.reduce((sum, entry) => sum + entry.rows, 0),
        restore: "Portal only — Settings > Backup.",
      };
    },
  },
  {
    name: "send_test_order_alert",
    description:
      "Send a test message to the shop's Telegram order-alert chat through the same database → website → Telegram path a real website order takes, to confirm alerts are wired up. The database queues the message and answers at once; delivery itself is asynchronous, so ask the owner whether it arrived. Real alerts fire on their own for every website order; counter sales recorded by staff are never announced.",
    inputSchema: schema({}),
    handler: async (ctx) => {
      const result = await sendOrderAlertTest(ctx.client);
      return {
        queued: true,
        request_id: result.requestId,
        queued_at: result.queuedAt,
        note: "Check the Telegram chat. Nothing arriving within a minute means the server's TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID are missing or the vault secret does not match ORDER_ALERT_SECRET.",
      };
    },
  },
  {
    name: "get_telegram_settings",
    description:
      "Settings > Telegram: whether order alerts and Telegram instructions are switched on (alertsEnabled, agentEnabled), the linked chats (chatId, title, alerts, agent, linkedAt) and any pairing code still valid. The server's TELEGRAM_CHAT_ID is an always-on fallback that does not appear here. Use before save_telegram_settings.",
    inputSchema: schema({}),
    handler: async (ctx) => loadTelegramSettings(ctx.client),
  },
  {
    name: "save_telegram_settings",
    description:
      "Replace the Telegram switches and per-chat flags. Call get_telegram_settings first, modify the returned object (alertsEnabled, agentEnabled, chats[].alerts, chats[].agent, chats[].title; leave a chat out to unlink it) and pass the COMPLETE object back. A chat cannot be added here: use create_telegram_pairing_code and have that chat send the bot /link <code>.",
    inputSchema: schema(
      {
        settings: {
          type: "object",
          description: "The full object, in the exact shape get_telegram_settings returns.",
        },
      },
      ["settings"],
    ),
    handler: async (ctx, args) => {
      if (!args.settings || typeof args.settings !== "object") {
        throw new Error("settings must be the full object from get_telegram_settings.");
      }
      return saveTelegramSettings(ctx.client, toTelegramSettings(args.settings));
    },
  },
  {
    name: "create_telegram_pairing_code",
    description:
      "Make a six-character pairing code, valid ten minutes and used once, to link another Telegram chat to the shop bot. Tell the owner to open the chat they want linked and send the bot: /link <code>. That chat then receives order alerts and may give instructions; adjust either with save_telegram_settings.",
    inputSchema: schema({}),
    handler: async (ctx) => createTelegramPairingCode(ctx.client),
  },
];

export function findTool(name: string): ToolDef | undefined {
  return mcpTools.find((tool) => tool.name === name);
}
