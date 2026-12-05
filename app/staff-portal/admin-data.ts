import type {
  HeroBannerConfig,
  HeroBannerSettings,
  HeroSlide,
  HeroTextColor,
  HeroTextPosition,
} from "../../lib/supabase/hero-banner";
import type {
  HomepageSection,
  HomepageTitleAlignment,
} from "../../lib/supabase/homepage-sections";

export type AdminSection =
  | "overview"
  | "products"
  | "orders"
  | "customers"
  | "daily"
  | "monthly"
  | "purchasing"
  | "purchase_lines"
  | "returns"
  | "suppliers"
  | "hero"
  | "homepage"
  | "content"
  | "popup"
  | "coupons"
  | "links"
  | "alerts"
  | "delivery"
  | "maintenance"
  | "trash"
  | "access"
  | "connect"
  | "listings"
  | "backup"
  | "reports";

/* Shared with the storefront editors. "offline" always means a genuine,
   previously loaded workspace snapshot; the portal never fabricates data. */
export type DataState =
  | "checking"
  | "live"
  | "offline"
  | "sign_in"
  | "error";

export type InventoryItem = {
  id: string;
  productId: string;
  locationId: string;
  product: string;
  variant: string;
  sku: string;
  barcode: string;
  onHand: number;
  reserved: number;
  damaged: number;
  inTransit: number;
  available: number;
  reorder: number;
  unitCost: number;
  price: number;
  /* Storefront-facing fields. A product is only sellable-looking on the site
     when these are filled in, so the admin edits them directly. */
  compareAt?: number;
  category: string;
  categoryId: string | null;
  brand: string;
  /* Stock group A–E for staff-side organisation; empty when unassigned. */
  group: string;
  /* Who supplies this variant, from supplier_products. Empty when the product
     is sourced ad hoc — a vendor is never required. */
  supplierId: string | null;
  supplierName: string;
  imageUrl: string;
  unitName: string;
  published: boolean;
  /* Shows the Featured badge on the product card and puts the product on the
     Hot products page — that page is the featured list and nothing else. */
  featured: boolean;
  /* Shop copy for the product page. Written by setProductDescription and by
     the MCP's product tools; carried here so a reader can see what is
     actually on the record rather than only being able to overwrite it. */
  description: string;
  /* Search-result title and description plus the tag list, from the same
     products row. Empty strings and an empty list mean "not written yet". */
  seoTitle: string;
  seoDescription: string;
  tags: string[];
};

export type CategoryOption = {
  id: string;
  name: string;
};

export type StockMovement = {
  id: string;
  type: string;
  reference: string;
  item: string;
  quantity: number;
  time: string;
  /* Full timestamp behind the display time, so the daily view can group
     movements by calendar day. */
  occurredAt: string;
  /* Free-text note filed with the movement; adjust / damage reasons arrive
     as "[Code] detail". Optional because offline snapshots cached before
     this field existed have no value for it. */
  note?: string | null;
  /* Variant SKU, so a display rule can single out one known row without a
     fuzzy match on the item label. */
  sku?: string;
};

export type PurchaseOrder = {
  id: string;
  number: string;
  supplierId: string;
  supplier: string;
  /* ISO timestamp the order was raised, shown on the purchase list. */
  createdAt: string;
  status:
    | "Draft"
    | "Submitted"
    | "Approved"
    | "Part received"
    | "Received"
    | "Cancelled";
  expected: string;
  /* The raw `expected_at` date ("YYYY-MM-DD", empty when unset), because
     `expected` above is a display label that cannot be written back. */
  expectedAt: string;
  items: number;
  units: number;
  total: number;
  notes: string;
  lines: Array<{
    id: string;
    variantId: string;
    label: string;
    ordered: number;
    received: number;
    unitCost: number;
  }>;
};

/* One product actually delivered, on one receipt, against one purchase order.
   A receipt is its own record rather than a running total on the order: a
   delivery that arrives in three drops is three of these, each holding the
   quantity that landed and the two rates it landed at, so the vendor page and
   the product card can both replay the purchase exactly as it happened. */
export type PurchaseReceipt = {
  id: string;
  receiptNumber: string;
  purchaseOrderId: string;
  orderNumber: string;
  supplierId: string;
  supplier: string;
  variantId: string;
  label: string;
  sku: string;
  /* Units received on this line, in the product's own selling unit. */
  quantity: number;
  unitName: string;
  /* What was paid per unit on this delivery. */
  unitCost: number;
  /* Shelf price at the moment it landed; null on receipts posted before the
     portal recorded one — shown as "not recorded", never guessed. */
  sellPrice: number | null;
  total: number;
  receivedAt: string;
  receivedBy: string;
  notes: string;
};

export type SupplierBrandImage = {
  name: string;
  url: string;
};

/* One row of what a vendor can supply, from supplier_products: the catalog
   entry plus its negotiated cost, independent of any purchase order. */
export type SupplierCatalogLine = {
  variantId: string;
  label: string;
  sku: string;
  lastCost: number;
};

export type Supplier = {
  id: string;
  name: string;
  /* Kind of business: Manufacturer, Distributor, Wholesaler, Importer… */
  companyType: string;
  /* Main brand/product line this vendor carries, e.g. ACI, Fresh, Pran.
     Optional because not every vendor carries a named brand. */
  brand?: string;
  /* Staff-side vendor group (A–E), the same scheme as product stock groups. */
  group?: string;
  contact: string;
  phone: string;
  email: string;
  products: number;
  /* Lifetime ordered value across this vendor's purchase orders, BDT. */
  purchased: number;
  leadTime: string;
  active: boolean;
  logoUrl: string;
  /* Companies whose product lines this vendor carries. */
  brandImages: SupplierBrandImage[];
  catalog: SupplierCatalogLine[];
};

/* Suggestions for the vendor form; the column itself is free text so an
   unanticipated type can still be typed in. */
export const vendorCompanyTypes = [
  "Manufacturer",
  "Importer",
  "Distributor",
  "Wholesaler",
  "Dealer",
  "Local producer",
  "Farm",
  "Other",
] as const;

/* How a variant is sold. Sizes (100 ml, 250 gm, 5 kg) belong in the variant
   name; the unit describes the sellable thing itself. */
export const productUnitOptions = [
  "kg",
  "g",
  "ltr",
  "ml",
  "piece",
  "dozen",
  "pack",
  "bag",
  "bottle",
  "box",
  "carton",
  "sachet",
  "jar",
  "can",
] as const;

/* Stock groups staff can sort products into. Kept in sync with the
   products.product_group check constraint in Supabase. */
export const productGroupOptions = ["A", "B", "C", "D", "E"] as const;

export type StaffProfile = {
  id: string;
  fullName: string;
  phone: string;
  role: "admin" | "manager" | "staff";
  active: boolean;
  joinedAt: string;
};

export type ReturnRecord = {
  id: string;
  number: string;
  source: string;
  item: string;
  quantity: number;
  disposition: "Pending" | "Restock" | "Damaged" | "Supplier return";
  status: "Requested" | "Inspected" | "Completed" | "Rejected" | "Cancelled";
};

/* One line of an order, as it was sold: the names and the unit price are the
   snapshot taken at checkout, not a live read of the catalog, so an order still
   reads correctly after the product is renamed or repriced. */
export type OrderLine = {
  id: string;
  product: string;
  variant: string;
  sku: string;
  /* Quantities are stored in this catalog unit (for example kg, ltr, or
     piece). Order editors may display a compatible unit, but must convert
     back to this unit before calling update_staff_order. */
  unitName: string;
  quantity: number;
  fulfilled: number;
  unitPrice: number;
  total: number;
};

export type AdminOrder = {
  id: string;
  orderNumber: string;
  customerId?: string;
  customer: string;
  phone?: string;
  email?: string;
  status:
    | "draft"
    | "pending_payment"
    | "paid"
    | "processing"
    | "partially_fulfilled"
    | "fulfilled"
    | "cancelled"
    | "refunded";
  total: number;
  items: number;
  placedAt: string;
  /* Full timestamp behind the display time, so the customer list can rank
     recency and the daily view can group orders by calendar day. */
  placedIso: string;
  address: string | null;
  shippingAddress?: Record<string, unknown> | null;
  notes?: string;
  paymentMethod: string | null;
  paymentStatus: string | null;
  /* The bKash transaction ID the shopper typed at checkout. It is the only
     evidence the shop has that a bKash order was paid, so the order detail
     shows it for matching against the merchant statement. Null for cash. */
  paymentReference: string | null;
};

/* private.update_staff_order enforces this exact status set. Keeping the
   rule pure and shared prevents a rewritten UI status from exposing an edit
   that PostgreSQL will reject. */
export function canEditStaffOrderStatus(status: AdminOrder["status"]): boolean {
  return ["pending_payment", "paid", "processing", "fulfilled"].includes(
    status,
  );
}

export function hasOutstandingOrderPayment(
  order: Pick<AdminOrder, "paymentStatus" | "status">,
): boolean {
  const paymentStatus = order.paymentStatus?.trim().toLowerCase();
  return Boolean(
    paymentStatus &&
      !["paid", "refunded", "cancelled"].includes(paymentStatus) &&
      !["cancelled", "refunded"].includes(order.status),
  );
}

/* Mirrors private.update_order_status plus cancel_order's stricter payment
   check. A paid/authorized/refunded payment is never rolled back to pending;
   only a genuinely open created/pending intent can move backwards. */
export function allowedStaffOrderStatusChanges(
  order: Pick<AdminOrder, "paymentStatus" | "status">,
): AdminOrder["status"][] {
  const paymentStatus = order.paymentStatus?.trim().toLowerCase() ?? "";
  const canReturnToPending = ["created", "pending"].includes(paymentStatus);
  const canCancel =
    (order.status === "pending_payment" || order.status === "processing") &&
    !["paid", "refunded"].includes(paymentStatus);

  if (order.status === "pending_payment") {
    return [
      "paid",
      "processing",
      ...(canCancel ? (["cancelled"] as const) : []),
    ];
  }
  if (order.status === "paid") {
    return [
      ...(canReturnToPending ? (["pending_payment"] as const) : []),
      "processing",
    ];
  }
  if (order.status === "processing") {
    return [
      ...(canReturnToPending ? (["pending_payment"] as const) : []),
      "paid",
      "fulfilled",
      ...(canCancel ? (["cancelled"] as const) : []),
    ];
  }
  if (order.status === "partially_fulfilled") return ["fulfilled"];
  if (order.status === "fulfilled") return ["processing"];
  return [];
}

/* Customer list, purchase list, pricing, and daily-transaction summaries.
 *
 * All four are derived on the client from data the workspace already loads.
 * They are pure functions so tests can exercise them without a DOM. */

export type CustomerRecord = {
  /* Stable database identity when the record came from public.customers. */
  id?: string;
  name: string;
  address: string;
  phone?: string;
  email?: string;
  /* Short-lived signed URL (or a legacy http(s) URL); absent shows initials. */
  photoUrl?: string;
  orders: number;
  items: number;
  totalSpent: number;
  /* Money owed: orders whose goods were handed over (processing or
     fulfilled) while the payment is still open — due/baki sales. */
  due: number;
  lastOrderIso: string;
};

/* Manual contacts (added by staff without an order yet) merge into the
   order-derived list so the Customers page stays one place to look. */
export function mergeCustomers(
  fromOrders: CustomerRecord[],
  manual: CustomerRecord[],
): CustomerRecord[] {
  const byKey = new Map<string, CustomerRecord>();
  for (const record of fromOrders) {
    byKey.set(
      record.id ? `id:${record.id}` : `name:${record.name.toLowerCase()}`,
      record,
    );
  }
  for (const record of manual) {
    const nameKey = `name:${record.name.toLowerCase()}`;
    const idKey = record.id ? `id:${record.id}` : null;
    const existing =
      (idKey ? byKey.get(idKey) : undefined) ??
      [...byKey.values()].find(
        (candidate) =>
          candidate.name.toLowerCase() === record.name.toLowerCase() &&
          /* Two different database ids are two different people who happen to
             share a display name. Only merge on the name when at least one
             side has no id to contradict it. */
          (!candidate.id || !record.id),
      );
    if (!existing) {
      byKey.set(idKey ?? nameKey, record);
      continue;
    }
    for (const [key, candidate] of byKey) {
      if (candidate === existing) byKey.delete(key);
    }
    const merged = {
      ...existing,
      id: record.id ?? existing.id,
      phone: record.phone || existing.phone,
      email: record.email || existing.email,
      photoUrl: record.photoUrl ?? existing.photoUrl,
      address: existing.address || record.address,
    };
    byKey.set(merged.id ? `id:${merged.id}` : nameKey, merged);
  }
  return [...byKey.values()].sort((a, b) => b.totalSpent - a.totalSpent);
}

/* Cancelled orders still count toward the order history, but not toward
   money actually spent. */
export function aggregateCustomers(orders: AdminOrder[]): CustomerRecord[] {
  const byIdentity = new Map<string, CustomerRecord>();

  for (const order of orders) {
    const key = order.customerId
      ? `id:${order.customerId}`
      : `name:${order.customer.toLowerCase()}`;
    const record = byIdentity.get(key) ?? {
      id: order.customerId,
      name: order.customer,
      address: order.address ?? "",
      phone: order.phone,
      email: order.email,
      orders: 0,
      items: 0,
      totalSpent: 0,
      due: 0,
      lastOrderIso: order.placedIso,
    };
    record.orders += 1;
    if (order.status !== "cancelled" && order.status !== "refunded") {
      record.items += order.items;
      record.totalSpent += order.total;
      /* Only a due (baki) sale is money the customer owes. A website
         cash-on-delivery order is also "unpaid" while it is being prepared,
         but nothing has changed hands yet, so it is not debt. */
      if (
        order.paymentMethod === "due" &&
        (order.status === "processing" ||
          order.status === "partially_fulfilled" ||
          order.status === "fulfilled") &&
        hasOutstandingOrderPayment(order)
      ) {
        record.due += order.total;
      }
    }
    if (order.placedIso > record.lastOrderIso) {
      record.lastOrderIso = order.placedIso;
      record.address = order.address ?? "";
    }
    byIdentity.set(key, record);
  }

  return [...byIdentity.values()].sort((a, b) => b.totalSpent - a.totalSpent);
}

/* URL slug for a new category, matching the unique-slug column the
   storefront's category links rely on. */
export function categorySlug(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/* Draft SKU in the house style (ADM-RIC-25KG): ADM, the first letters of the
   product's last word — usually the noun: "Soybean Oil" → OIL — and the
   variant compacted. Numbered suffixes dodge existing SKUs. Returns "" until
   a product name exists so the field does not fill with a stub. */
export function generateSku(
  productName: string,
  variantName: string,
  existing: Iterable<string>,
): string {
  const clean = (value: string) =>
    value.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
  const words = clean(productName).split(" ").filter(Boolean);
  if (!words.length) return "";

  const noun = words[words.length - 1].replace(/[^A-Z]/g, "");
  const productPart = noun.slice(0, 3) || "PRD";
  const variantPart = clean(variantName).replaceAll(" ", "").slice(0, 4);
  const base = ["ADM", productPart, variantPart].filter(Boolean).join("-");

  const taken = new Set([...existing].map((sku) => sku.toUpperCase()));
  if (!taken.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/* One row of the multi-variant product form, as typed by staff. */
export type VariantDraftInput = {
  name: string;
  unit: string;
  price: string;
  compareAt: string;
  sku: string;
  barcode: string;
};

export type VariantDraft = {
  name: string;
  unit: string;
  price: number;
  compareAt: number | null;
  sku: string;
  barcode: string;
};

/* Validates the variant rows of the product form and fills in any SKU left
   blank. Pure — the tests exercise it without a DOM — and it throws readable
   messages because the dialog surfaces them verbatim. */
export function buildVariantDrafts(
  productName: string,
  inputs: VariantDraftInput[],
  existingSkus: Iterable<string>,
): VariantDraft[] {
  const rows = inputs.filter(
    (input) =>
      input.name.trim() !== "" ||
      input.price.trim() !== "" ||
      input.sku.trim() !== "",
  );
  if (!rows.length) {
    throw new Error("Add at least one variant, e.g. 250 ML or Default.");
  }

  const taken = new Set(
    [...existingSkus].map((sku) => sku.trim().toUpperCase()).filter(Boolean),
  );
  const seenNames = new Set<string>();
  const drafts: VariantDraft[] = [];

  for (const input of rows) {
    const name = input.name.trim();
    if (!name) {
      throw new Error("Every variant needs a name, e.g. 250 ML or 1 KG.");
    }
    const nameKey = name.toLowerCase();
    if (seenNames.has(nameKey)) {
      throw new Error(`The variant ${name} is listed twice.`);
    }
    seenNames.add(nameKey);

    const price = Number(input.price);
    if (!Number.isFinite(price) || price < 0) {
      throw new Error(`Enter a valid price for ${name}.`);
    }
    const compareAtRaw = input.compareAt.trim();
    const compareAt = compareAtRaw === "" ? null : Number(compareAtRaw);
    if (compareAt !== null && (!Number.isFinite(compareAt) || compareAt < price)) {
      throw new Error(
        `The compare-at price for ${name} must be at least the selling price.`,
      );
    }

    let sku = input.sku.trim().toUpperCase();
    if (!sku) {
      sku = generateSku(productName, name, taken);
    }
    if (!sku) {
      throw new Error("Product name is required.");
    }
    if (taken.has(sku)) {
      throw new Error(`The SKU ${sku} is already in use.`);
    }
    taken.add(sku);

    drafts.push({
      name,
      unit: input.unit.trim() || "piece",
      price,
      compareAt,
      sku,
      barcode: input.barcode.trim(),
    });
  }

  return drafts;
}

/* Calendar day in the viewer's timezone, formatted YYYY-MM-DD to match the
   value of an <input type="date">. en-CA is the locale whose short date is
   already in that shape. */
export function localDay(iso: string): string {
  /* The shop's day, not the viewer's: the SQL reports bucket by Asia/Dhaka,
     and a laptop left on UTC would otherwise move every evening sale into
     the next day. */
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka" }).format(new Date(iso));
}

export type DailySummary = {
  orders: AdminOrder[];
  movements: StockMovement[];
  /* Every order placed that day, including ones since cancelled. */
  orderCount: number;
  /* The cancelled/refunded share of orderCount, so a tile can show both
     rather than a total that silently includes them. */
  cancelledCount: number;
  salesTotal: number;
  unitsIn: number;
  unitsOut: number;
};

export function summarizeDay(
  orders: AdminOrder[],
  movements: StockMovement[],
  day: string,
): DailySummary {
  const dayOrders = orders.filter((order) => localDay(order.placedIso) === day);
  const dayMovements = movements.filter(
    (movement) => localDay(movement.occurredAt) === day,
  );

  return {
    orders: dayOrders,
    movements: dayMovements,
    orderCount: dayOrders.length,
    cancelledCount: dayOrders.filter(
      (order) => order.status === "cancelled" || order.status === "refunded",
    ).length,
    salesTotal: dayOrders
      .filter(
        (order) =>
          order.status !== "cancelled" && order.status !== "refunded",
      )
      .reduce((sum, order) => sum + order.total, 0),
    unitsIn: dayMovements
      .filter((movement) => movement.quantity > 0)
      .reduce((sum, movement) => sum + movement.quantity, 0),
    unitsOut: dayMovements
      .filter((movement) => movement.quantity < 0)
      .reduce((sum, movement) => sum + Math.abs(movement.quantity), 0),
  };
}

/* Monthly trading rows come only from get_monthly_report, where revenue,
   purchase actuals, and line-level cost snapshots are evaluated together. */
export type MonthlyRow = {
  /* YYYY-MM */
  month: string;
  orders: number;
  revenue: number;
  profit: number;
  purchases: number;
};

/* One row per purchase-order line: the flat "what did we buy, at what rate"
   list, newest order first (the loader already sorts orders that way). */
export type PurchaseLine = {
  id: string;
  /* The parent order, so a row can be edited or removed from the lines tab
     without searching by order number. */
  purchaseOrderId: string;
  variantId: string;
  orderNumber: string;
  supplier: string;
  createdAt: string;
  label: string;
  ordered: number;
  received: number;
  unitCost: number;
  total: number;
  status: PurchaseOrder["status"];
};

export function flattenPurchaseLines(
  orders: PurchaseOrder[],
): PurchaseLine[] {
  return orders.flatMap((order) =>
    order.lines.map((line) => ({
      id: line.id,
      purchaseOrderId: order.id,
      variantId: line.variantId,
      orderNumber: order.number,
      supplier: order.supplier,
      createdAt: order.createdAt,
      label: line.label,
      ordered: line.ordered,
      received: line.received,
      unitCost: line.unitCost,
      total: line.ordered * line.unitCost,
      status: order.status,
    })),
  );
}

/* A variant with no buy rate recorded has an unknown margin, not a 100% one.
   Every margin readout in the portal and the MCP goes through this so a
   zero or missing cost never reads as pure profit. */
export function hasKnownCost(item: { unitCost: number }): boolean {
  return Number.isFinite(item.unitCost) && item.unitCost > 0;
}

/* Margin as a percentage of the sell rate, or null when either rate is
   missing — the caller renders null as "—". */
export function marginPercentOf(item: {
  unitCost: number;
  price: number;
}): number | null {
  if (!hasKnownCost(item) || !(item.price > 0)) return null;
  return ((item.price - item.unitCost) / item.price) * 100;
}

export type MarginState = "unknown" | "negative" | "ok";

/* unknown: buy rate not recorded (0/blank) or no sell rate; negative: sell
   rate below buy rate; ok: a real margin that can be shown as a percentage. */
export function marginState(price: number, cost: number): MarginState {
  if (!Number.isFinite(cost) || !(cost > 0)) return "unknown";
  if (!Number.isFinite(price) || !(price > 0)) return "unknown";
  return price < cost ? "negative" : "ok";
}

/* Stock-wide buy/sell position. Cost and sell values are taken over every
   on-hand unit, to match the "Total stock value" tile. Profit and margin are
   taken only over variants whose buy rate is known: a variant costed at 0
   would otherwise post its whole retail value as profit. `unpricedItems`
   says how many variants were left out so the tile can say so. */
export function pricingSummary(
  inventory: Array<Pick<InventoryItem, "onHand" | "unitCost" | "price">>,
): {
  costValue: number;
  sellValue: number;
  potentialProfit: number;
  marginPercent: number | null;
  unpricedItems: number;
} {
  const costValue = inventory.reduce(
    (sum, item) => sum + item.onHand * item.unitCost,
    0,
  );
  const sellValue = inventory.reduce(
    (sum, item) => sum + item.onHand * item.price,
    0,
  );
  const priced = inventory.filter(hasKnownCost);
  const pricedSellValue = priced.reduce(
    (sum, item) => sum + item.onHand * item.price,
    0,
  );
  const pricedCostValue = priced.reduce(
    (sum, item) => sum + item.onHand * item.unitCost,
    0,
  );
  const potentialProfit = pricedSellValue - pricedCostValue;
  return {
    costValue,
    sellValue,
    potentialProfit,
    marginPercent:
      pricedSellValue > 0 ? (potentialProfit / pricedSellValue) * 100 : null,
    unpricedItems: inventory.length - priced.length,
  };
}

/* One definition of "how many products", shared by the Overview tile, the
   reports header, and the MCP snapshot. The inventory list is one row per
   variant, so its length is the variant count; a product is a distinct
   productId, which is what the Products page groups by. */
export function catalogCounts(
  inventory: Array<Pick<InventoryItem, "productId" | "published" | "onHand">>,
): {
  products: number;
  publishedProducts: number;
  variants: number;
  unitsOnHand: number;
} {
  const products = new Set<string>();
  const published = new Set<string>();
  let unitsOnHand = 0;
  for (const item of inventory) {
    products.add(item.productId);
    if (item.published) published.add(item.productId);
    unitsOnHand += item.onHand;
  }
  return {
    products: products.size,
    publishedProducts: published.size,
    variants: inventory.length,
    unitsOnHand,
  };
}

/* Plain counts (units, orders, products) with digit grouping, so a figure
   that drifts into the millions is still readable at a glance. Grouped the
   Bangladeshi way to match the currency formatter. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-BD", { maximumFractionDigits: 0 }).format(
    value,
  );
}

/* Hero banner editing.
 *
 * Numeric settings are held as strings while editing: clearing a number input
 * yields "", and coercing that on every keystroke snaps the field back to 0 and
 * fights the person typing. Coercion happens once, at save. */
export type HeroSettingsDraft = Omit<
  HeroBannerSettings,
  | "heightDesktop"
  | "heightTablet"
  | "heightMobile"
  | "autoplayInterval"
  | "transitionDuration"
> & {
  heightDesktop: string;
  heightTablet: string;
  heightMobile: string;
  autoplayInterval: string;
  transitionDuration: string;
};

export type HeroBannerDraft = {
  settings: HeroSettingsDraft;
  slides: HeroSlide[];
};

export const heroTextPositions: Array<{
  value: HeroTextPosition;
  label: string;
}> = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

/* Labelled by the artwork the colour is for rather than by the colour itself:
   the person choosing is looking at their image, not at a swatch. */
export const heroTextColors: Array<{
  value: HeroTextColor;
  label: string;
}> = [
  { value: "light", label: "Light text (dark image)" },
  { value: "dark", label: "Dark text (light image)" },
];

export const heroButtonTextLimit = 40;
export const heroSlideHeadingLimit = 80;
export const heroSlideDescriptionLimit = 200;

export function toHeroDraft(config: HeroBannerConfig): HeroBannerDraft {
  const { settings } = config;
  return {
    settings: {
      buttonText: settings.buttonText,
      buttonUrl: settings.buttonUrl,
      heightDesktop: String(settings.heightDesktop),
      heightTablet: String(settings.heightTablet),
      heightMobile: String(settings.heightMobile),
      overlayEnabled: settings.overlayEnabled,
      overlayColor: settings.overlayColor,
      overlayOpacity: settings.overlayOpacity,
      autoplayEnabled: settings.autoplayEnabled,
      autoplayInterval: String(settings.autoplayInterval),
      transitionDuration: String(settings.transitionDuration),
      infiniteLoop: settings.infiniteLoop,
      pauseOnHover: settings.pauseOnHover,
    },
    slides: config.slides.map((slide) => ({ ...slide })),
  };
}

function toWholeNumber(value: string, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export function fromHeroDraft(draft: HeroBannerDraft): HeroBannerConfig {
  const { settings } = draft;
  return {
    settings: {
      buttonText: settings.buttonText.trim(),
      buttonUrl: settings.buttonUrl.trim(),
      heightDesktop: toWholeNumber(settings.heightDesktop, 560),
      heightTablet: toWholeNumber(settings.heightTablet, 460),
      heightMobile: toWholeNumber(settings.heightMobile, 380),
      overlayEnabled: settings.overlayEnabled,
      overlayColor: settings.overlayColor,
      overlayOpacity: settings.overlayOpacity,
      autoplayEnabled: settings.autoplayEnabled,
      autoplayInterval: toWholeNumber(settings.autoplayInterval, 6000),
      transitionDuration: toWholeNumber(settings.transitionDuration, 600),
      infiniteLoop: settings.infiniteLoop,
      pauseOnHover: settings.pauseOnHover,
    },
    slides: draft.slides.map((slide) => ({
      ...slide,
      heading: slide.heading.trim(),
      description: slide.description.trim(),
    })),
  };
}

/* Compared field by field rather than tracked with a flag, because a flag never
   clears when someone types a character and deletes it again. The slide loop is
   index-aware so a pure reorder still counts as a change. */
export function heroDraftEquals(
  a: HeroBannerDraft,
  b: HeroBannerDraft,
): boolean {
  const left = a.settings;
  const right = b.settings;
  const sameSettings =
    left.buttonText === right.buttonText &&
    left.buttonUrl === right.buttonUrl &&
    left.heightDesktop === right.heightDesktop &&
    left.heightTablet === right.heightTablet &&
    left.heightMobile === right.heightMobile &&
    left.overlayEnabled === right.overlayEnabled &&
    left.overlayColor === right.overlayColor &&
    left.overlayOpacity === right.overlayOpacity &&
    left.autoplayEnabled === right.autoplayEnabled &&
    left.autoplayInterval === right.autoplayInterval &&
    left.transitionDuration === right.transitionDuration &&
    left.infiniteLoop === right.infiniteLoop &&
    left.pauseOnHover === right.pauseOnHover;

  if (!sameSettings) return false;
  if (a.slides.length !== b.slides.length) return false;

  return a.slides.every((slide, index) => {
    const other = b.slides[index];
    return (
      slide.id === other.id &&
      slide.imageUrl === other.imageUrl &&
      slide.imagePath === other.imagePath &&
      slide.textColor === other.textColor &&
      slide.heading === other.heading &&
      slide.description === other.description &&
      slide.textPosition === other.textPosition &&
      slide.isActive === other.isActive
    );
  });
}

function isWithin(value: string, low: number, high: number): boolean {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed >= low && parsed <= high;
}

/* The same rule as safeHeroButtonUrl in lib/supabase/hero-banner.ts, which is
   what the storefront actually renders with. Restated rather than imported
   because the node test runner loads this module and cannot resolve an
   extensionless value import; "the two agree" is held by test instead. They
   disagreed about "#shop" once — the shipped default — and the banner lost its
   button with nothing said about it. */
function isUsableLink(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith("#")) return true;
  if (trimmed.startsWith("/") && !trimmed.startsWith("//")) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/* Pure, so it can be unit-tested without a DOM. Keys are the field paths the
   editor renders errors against: settings.buttonUrl, slide.<id>.heading. */
export function validateHeroBanner(
  draft: HeroBannerDraft,
  pendingSlideIds: ReadonlySet<string>,
): Record<string, string> {
  const errors: Record<string, string> = {};
  const { settings } = draft;
  const buttonText = settings.buttonText.trim();
  const buttonUrl = settings.buttonUrl.trim();

  /* Leaving both blank is a real choice: it renders a banner with no button. */
  if (buttonUrl !== "" && buttonText === "") {
    errors["settings.buttonText"] = "Add the text for the button.";
  }
  if (buttonText.length > heroButtonTextLimit) {
    errors["settings.buttonText"] =
      "Keep the button text under " + heroButtonTextLimit + " characters.";
  }
  if (buttonText !== "" && buttonUrl === "") {
    errors["settings.buttonUrl"] = "Add where the button should go.";
  }
  if (buttonUrl !== "" && !isUsableLink(buttonUrl)) {
    errors["settings.buttonUrl"] =
      "Use a full web address, or a path such as /shop or #shop.";
  }

  const heightFields = ["heightDesktop", "heightTablet", "heightMobile"] as const;
  for (const field of heightFields) {
    if (!isWithin(settings[field], 200, 1200)) {
      errors["settings." + field] = "Choose a height between 200 and 1200 px.";
    }
  }

  if (settings.autoplayEnabled) {
    const intervalOk = isWithin(settings.autoplayInterval, 1000, 30000);
    const durationOk = isWithin(settings.transitionDuration, 100, 3000);
    if (!intervalOk) {
      errors["settings.autoplayInterval"] =
        "Choose an interval between 1000 and 30000 ms.";
    }
    if (!durationOk) {
      errors["settings.transitionDuration"] =
        "Choose a duration between 100 and 3000 ms.";
    }
    /* A transition that outlasts its interval never finishes before the next
       slide begins, and the banner visibly stutters. */
    if (
      intervalOk &&
      durationOk &&
      Number.parseInt(settings.transitionDuration, 10) >=
        Number.parseInt(settings.autoplayInterval, 10)
    ) {
      errors["settings.transitionDuration"] =
        "The transition must be shorter than the autoplay interval.";
    }
  }

  for (const slide of draft.slides) {
    if (slide.imageUrl.trim() === "" && !pendingSlideIds.has(slide.id)) {
      errors["slide." + slide.id + ".imageUrl"] = "Add a background image.";
    }
    const heading = slide.heading.trim();
    if (heading === "") {
      errors["slide." + slide.id + ".heading"] = "Add a heading.";
    } else if (heading.length > heroSlideHeadingLimit) {
      errors["slide." + slide.id + ".heading"] =
        "Keep the heading under " + heroSlideHeadingLimit + " characters.";
    }
    if (slide.description.trim().length > heroSlideDescriptionLimit) {
      errors["slide." + slide.id + ".description"] =
        "Keep the description under " + heroSlideDescriptionLimit + " characters.";
    }
  }

  return errors;
}
/* Homepage section editing.
 *
 * Same shape as the hero draft above, and for the same reasons: maxProducts is
 * held as a string while editing so clearing the input does not snap it to 0
 * mid-keystroke, and coercion happens once, at save.
 *
 * The limits are written out here rather than imported from
 * lib/supabase/homepage-sections. This file is loaded by the tests through
 * node's type-stripping loader, which resolves no extensionless runtime import,
 * so every import above is type-only and must stay that way. Keep these in step
 * with the check constraints in 20260730000200_homepage_sections.sql. */
export const homepageSectionTitleLimit = 60;
export const homepageMinProducts = 1;
export const homepageMaxProducts = 24;

export type HomepageSectionDraft = Omit<HomepageSection, "maxProducts"> & {
  maxProducts: string;
};

export const homepageTitleAlignments: Array<{
  value: HomepageTitleAlignment;
  label: string;
}> = [
  { value: "left", label: "Left" },
  { value: "center", label: "Center" },
  { value: "right", label: "Right" },
];

export function toHomepageDraft(
  sections: HomepageSection[],
): HomepageSectionDraft[] {
  return sections.map((section) => ({
    ...section,
    maxProducts: String(section.maxProducts),
    products: section.products.map((product) => ({ ...product })),
  }));
}

export function fromHomepageDraft(
  draft: HomepageSectionDraft[],
): HomepageSection[] {
  return draft.map((section) => ({
    ...section,
    title: section.title.trim(),
    maxProducts: toWholeNumber(section.maxProducts, 12),
    products: section.products.map((product) => ({ ...product })),
  }));
}

/* Compared field by field rather than tracked with a flag, for the reason
   heroDraftEquals is: a flag never clears when someone types a character and
   deletes it again. Both loops are index-aware so a pure reorder — of sections,
   or of the products inside one — still counts as a change.

   sku is deliberately not compared. It is derived from the variant, never
   edited, and the admin read leaves it empty while the save response fills it
   in, so comparing it would mark a freshly saved page dirty. */
export function homepageDraftEquals(
  a: HomepageSectionDraft[],
  b: HomepageSectionDraft[],
): boolean {
  if (a.length !== b.length) return false;

  return a.every((section, index) => {
    const other = b[index];
    if (
      section.id !== other.id ||
      section.title !== other.title ||
      section.titleAlignment !== other.titleAlignment ||
      section.maxProducts !== other.maxProducts ||
      section.isActive !== other.isActive ||
      section.products.length !== other.products.length
    ) {
      return false;
    }
    return section.products.every(
      (product, position) =>
        product.variantId === other.products[position].variantId,
    );
  });
}

/* Pure, so it can be unit-tested without a DOM. Keys are the field paths the
   editor renders errors against: section.<id>.title, section.<id>.products. */
export function validateHomepageSections(
  draft: HomepageSectionDraft[],
): Record<string, string> {
  const errors: Record<string, string> = {};

  for (const section of draft) {
    const title = section.title.trim();
    if (title === "") {
      errors["section." + section.id + ".title"] = "Add a section title.";
    } else if (title.length > homepageSectionTitleLimit) {
      errors["section." + section.id + ".title"] =
        "Keep the title under " + homepageSectionTitleLimit + " characters.";
    }

    /* An empty section would publish a heading with nothing under it, which
       reads as a broken page rather than an editorial choice. Switching it off
       is how you hide a row you are still building. */
    if (section.products.length === 0) {
      errors["section." + section.id + ".products"] =
        "Choose at least one product.";
    }

    if (
      !isWithin(section.maxProducts, homepageMinProducts, homepageMaxProducts)
    ) {
      errors["section." + section.id + ".maxProducts"] =
        "Choose between " +
        homepageMinProducts +
        " and " +
        homepageMaxProducts +
        " products to display.";
    }
  }

  return errors;
}
