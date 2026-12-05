/* Turning a staff spreadsheet into records the portal can create.
 *
 * Everything here is pure so the tests exercise it without a DOM, and — like
 * admin-data.ts — every import in this file is type-only: the tests load it
 * through node's type-stripping loader, which resolves no extensionless
 * runtime import. The three functions this needs from the dashboard
 * (generateSku, convertQuantity, normalizeUnit) arrive on the context instead
 * of being imported, so there stays exactly one copy of each rule in the app.
 *
 * The shape of the job: read a header row, map it onto known columns however
 * they happen to be spelled, validate every data row, and group the rows into
 * the things that will actually be created — a product with its variants, an
 * order with its lines, a purchase order with its lines. Nothing is written
 * until staff have seen the preview. */

import type { PurchaseOrder } from "./admin-data";

export type ImportKind =
  | "products"
  | "orders"
  | "purchase_orders"
  | "customers"
  | "vendors";

export type ImportColumn = {
  key: string;
  /* Header written into the downloadable template. */
  label: string;
  /* Other spellings accepted from a file staff already keep. Compared after
     normalizing, so case, spaces, and punctuation do not matter. */
  aliases?: string[];
  required?: boolean;
  hint: string;
};

export type ImportPlan = {
  kind: ImportKind;
  title: string;
  /* One line under the dialog title. */
  summary: string;
  /* What a single row of the file means. */
  rowMeaning: string;
  columns: ImportColumn[];
  /* Example rows for the template, aligned to `columns`. */
  samples: string[][];
};

/* Header keys are compared with case, spacing, and punctuation removed, so
   "Sell price", "sell_price", and "SELL PRICE (BDT)" all land on one column. */
export function normalizeHeader(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/* ------------------------------------------------------------------- plans */

export const importPlans: Record<ImportKind, ImportPlan> = {
  products: {
    kind: "products",
    title: "Import products",
    summary:
      "Adds products and their variants to the catalog, with opening stock and buy price if you include them.",
    rowMeaning:
      "One row per variant. Rows that repeat the same product name become sizes of that one product.",
    columns: [
      {
        key: "product",
        label: "Product",
        aliases: ["name", "productname", "item", "itemname", "title"],
        required: true,
        hint: "Product name. Repeat it to add more sizes to the same product.",
      },
      {
        key: "variant",
        label: "Variant",
        aliases: ["size", "pack", "packsize", "variantname", "weight"],
        hint: "Size or pack, e.g. 1 KG or 500 ML. Blank becomes Default.",
      },
      {
        key: "unit",
        label: "Unit",
        aliases: ["uom", "unitname", "salesunit", "sellunit"],
        hint: "How it is sold: kg, g, ltr, ml, piece, dozen, pack… Blank becomes piece.",
      },
      {
        key: "sku",
        label: "SKU",
        aliases: ["code", "itemcode", "productcode", "skucode"],
        hint: "Leave blank and one is generated in the house style.",
      },
      {
        key: "barcode",
        label: "Barcode",
        aliases: ["ean", "upc", "barcodeno"],
        hint: "Optional EAN/UPC printed on the pack.",
      },
      {
        key: "category",
        label: "Category",
        aliases: ["categoryname", "department", "section"],
        hint: "Matched to an existing category, or created if it is new.",
      },
      {
        key: "brand",
        label: "Brand",
        aliases: ["brandname", "company"],
        hint: "Brand printed on the pack, e.g. Pran or ACI.",
      },
      {
        key: "group",
        label: "Group",
        aliases: ["stockgroup", "productgroup"],
        hint: "Stock group A to E. Optional.",
      },
      {
        key: "price",
        label: "Sell price",
        aliases: ["price", "sellingprice", "sellprice", "mrp", "rate", "retailprice"],
        required: true,
        hint: "Price per unit, in BDT.",
      },
      {
        key: "buy",
        label: "Buy price",
        aliases: ["cost", "costprice", "purchaseprice", "buyingprice", "buyrate"],
        hint: "What you pay per unit. Sets the stored cost.",
      },
      {
        key: "compareAt",
        label: "Compare at",
        aliases: ["compareatprice", "oldprice", "wasprice", "strikeprice"],
        hint: "Struck-through price on the website. Must be at least the sell price.",
      },
      {
        key: "stock",
        label: "Opening stock",
        aliases: ["stock", "quantity", "qty", "openingqty", "onhand", "openingbalance"],
        hint: "Units on the shelf now. Posted as an Opening stock movement.",
      },
      {
        key: "stockUnit",
        label: "Stock unit",
        aliases: ["openingstockunit", "qtyunit", "quantityunit"],
        hint: "Unit the opening stock is counted in. Blank uses the product's own unit.",
      },
      {
        key: "reorder",
        label: "Reorder point",
        aliases: ["reorder", "reorderlevel", "minstock", "lowstock", "lowstocklevel"],
        hint: "Low-stock warning level. Blank becomes 0.",
      },
      {
        key: "vendor",
        label: "Vendor",
        aliases: ["supplier", "vendorname", "suppliername"],
        hint: "Vendor to link this product to. Created if the name is new.",
      },
      {
        key: "image",
        label: "Image URL",
        aliases: ["image", "photo", "imageurl", "photourl", "picture"],
        hint: "Web address of the product photo.",
      },
      {
        key: "published",
        label: "Published",
        aliases: ["status", "visible", "active", "live", "showonsite"],
        hint: "Yes shows it on the website. Blank means yes.",
      },
    ],
    samples: [
      [
        "Miniket Rice", "5 KG", "kg", "", "", "Rice & Grains", "Fresh", "A",
        "520", "470", "560", "40", "kg", "10", "Fresh Agro Ltd", "", "Yes",
      ],
      [
        "Miniket Rice", "25 KG", "kg", "", "", "Rice & Grains", "Fresh", "A",
        "2500", "2320", "", "12", "kg", "4", "Fresh Agro Ltd", "", "Yes",
      ],
      [
        "Soybean Oil", "1 LTR", "ltr", "ADM-OIL-1LTR", "8901234567890", "Cooking Oil",
        "Rupchanda", "B", "185", "168", "195", "60", "ltr", "24", "", "", "Yes",
      ],
    ],
  },

  orders: {
    kind: "orders",
    title: "Import orders",
    summary:
      "Records completed sales against existing products. Stock moves exactly as it would from the counter.",
    rowMeaning:
      "One row per order line. Rows sharing an order reference become one order.",
    columns: [
      {
        key: "reference",
        label: "Order ref",
        aliases: ["order", "orderno", "ordernumber", "orderid", "invoice", "invoiceno", "ref", "billno"],
        hint: "Your own reference. Rows sharing it become one order; blank rows stand alone.",
      },
      {
        key: "customer",
        label: "Customer",
        aliases: ["customername", "name", "buyer", "client"],
        hint: "Customer name. Blank becomes Walk-in.",
      },
      {
        key: "phone",
        label: "Phone",
        aliases: ["mobile", "contact", "phonenumber", "mobileno", "cell"],
        hint: "Required for a due (baki) sale, and how repeat customers are matched.",
      },
      {
        key: "email",
        label: "Email",
        aliases: ["emailaddress", "mail"],
        hint: "Optional.",
      },
      {
        key: "address",
        label: "Address",
        aliases: ["addressline1", "deliveryaddress", "street", "location"],
        hint: "Delivery address. Blank becomes In-store.",
      },
      {
        key: "city",
        label: "City",
        aliases: ["town", "district", "area"],
        hint: "Blank becomes Dhaka.",
      },
      {
        key: "payment",
        label: "Payment",
        aliases: ["paymentmethod", "method", "paymode", "paymenttype", "paidby"],
        hint: "Cash, bKash, Nagad, Card, or Due. Blank becomes Cash.",
      },
      {
        key: "sku",
        label: "SKU",
        aliases: ["code", "itemcode", "productcode", "barcode", "skucode"],
        required: true,
        hint: "SKU or barcode of a product already in the catalog.",
      },
      {
        key: "quantity",
        label: "Quantity",
        aliases: ["qty", "units", "pcs", "amount"],
        required: true,
        hint: "How much was sold.",
      },
      {
        key: "unit",
        label: "Unit",
        aliases: ["qtyunit", "uom", "quantityunit"],
        hint: "Unit the quantity is in, e.g. g when the product is sold by kg.",
      },
      {
        key: "price",
        label: "Unit price",
        aliases: ["price", "rate", "sellingprice", "unitrate"],
        hint: "Negotiated price per unit. Blank charges the catalog price.",
      },
      {
        key: "notes",
        label: "Notes",
        aliases: ["note", "remarks", "comment", "comments"],
        hint: "Kept on the order.",
      },
    ],
    samples: [
      ["INV-1001", "Samira Khan", "01711000111", "", "House 12, Road 4", "Dhaka", "Cash", "ADM-RIC-5KG", "2", "", "", ""],
      ["INV-1001", "Samira Khan", "01711000111", "", "House 12, Road 4", "Dhaka", "Cash", "ADM-OIL-1LTR", "3", "", "180", ""],
      ["INV-1002", "Rahim Store", "01822000222", "", "Mirpur 10", "Dhaka", "Due", "ADM-RIC-25KG", "1", "", "", "Monthly account"],
    ],
  },

  purchase_orders: {
    kind: "purchase_orders",
    title: "Import purchase orders",
    summary:
      "Creates draft purchase orders against existing vendors and products. Nothing is received until you post the receipt.",
    rowMeaning:
      "One row per order line. Rows sharing a PO reference become one purchase order.",
    columns: [
      {
        key: "reference",
        label: "PO ref",
        aliases: ["po", "pono", "ponumber", "purchaseorder", "orderref", "ref", "orderno"],
        hint: "Your own reference. Rows sharing it become one purchase order.",
      },
      {
        key: "vendor",
        label: "Vendor",
        aliases: ["supplier", "vendorname", "suppliername", "company"],
        required: true,
        hint: "Must already exist and be active. Add it on the Vendors page first.",
      },
      {
        key: "expected",
        label: "Expected date",
        aliases: ["expected", "expectedat", "deliverydate", "eta", "duedate", "date"],
        hint: "When delivery is due. Day first, e.g. 25/12/2026.",
      },
      {
        key: "sku",
        label: "SKU",
        aliases: ["code", "itemcode", "productcode", "barcode", "skucode"],
        required: true,
        hint: "SKU or barcode of a product already in the catalog.",
      },
      {
        key: "quantity",
        label: "Quantity",
        aliases: ["qty", "units", "ordered", "orderqty"],
        required: true,
        hint: "How much is being ordered.",
      },
      {
        key: "unit",
        label: "Unit",
        aliases: ["qtyunit", "uom", "quantityunit"],
        hint: "Unit the quantity is in. Blank uses the product's own unit.",
      },
      {
        key: "cost",
        label: "Unit cost",
        aliases: ["cost", "buyprice", "rate", "purchaserate", "unitprice", "price"],
        required: true,
        hint: "Agreed price per unit, in BDT.",
      },
      {
        key: "notes",
        label: "Notes",
        aliases: ["note", "remarks", "comment", "terms"],
        hint: "Kept on the purchase order.",
      },
    ],
    samples: [
      ["PO-2026-01", "Fresh Agro Ltd", "25/12/2026", "ADM-RIC-5KG", "100", "kg", "470", "Quarterly stock-up"],
      ["PO-2026-01", "Fresh Agro Ltd", "25/12/2026", "ADM-RIC-25KG", "40", "kg", "2320", ""],
      ["PO-2026-02", "Rupchanda Distributors", "02/01/2027", "ADM-OIL-1LTR", "240", "ltr", "168", ""],
    ],
  },

  customers: {
    kind: "customers",
    title: "Import customers",
    summary: "Adds customer contacts. Their order history builds up as they buy.",
    rowMeaning: "One row per customer.",
    columns: [
      {
        key: "name",
        label: "Customer",
        aliases: ["customername", "name", "fullname", "buyer", "client"],
        required: true,
        hint: "Full name.",
      },
      {
        key: "phone",
        label: "Phone",
        aliases: ["mobile", "contact", "phonenumber", "mobileno", "cell"],
        required: true,
        hint: "Must be unique — it is how a customer is recognised.",
      },
      { key: "email", label: "Email", aliases: ["emailaddress", "mail"], hint: "Optional." },
      {
        key: "address",
        label: "Address",
        aliases: ["addressline1", "street", "location", "deliveryaddress"],
        hint: "Blank becomes In-store.",
      },
      { key: "city", label: "City", aliases: ["town", "district", "area"], hint: "Blank becomes Dhaka." },
    ],
    samples: [
      ["Samira Khan", "01711000111", "samira@example.com", "House 12, Road 4, Dhanmondi", "Dhaka"],
      ["Rahim Store", "01822000222", "", "Mirpur 10 circle", "Dhaka"],
    ],
  },

  vendors: {
    kind: "vendors",
    title: "Import vendors",
    summary: "Adds the suppliers you buy from, ready to raise purchase orders against.",
    rowMeaning: "One row per vendor.",
    columns: [
      {
        key: "name",
        label: "Vendor",
        aliases: ["vendorname", "suppliername", "name", "company", "companyname"],
        required: true,
        hint: "Business name. Must be unique.",
      },
      {
        key: "companyType",
        label: "Company type",
        aliases: ["type", "businesstype", "category"],
        hint: "Manufacturer, Importer, Distributor, Wholesaler…",
      },
      { key: "brand", label: "Brand", aliases: ["brands", "brandname"], hint: "Main brand they carry." },
      { key: "group", label: "Group", aliases: ["vendorgroup", "stockgroup"], hint: "Vendor group A to E." },
      {
        key: "contact",
        label: "Contact person",
        aliases: ["contact", "contactperson", "person", "representative"],
        hint: "Who you deal with.",
      },
      { key: "phone", label: "Phone", aliases: ["mobile", "phonenumber", "mobileno"], hint: "Optional." },
      { key: "email", label: "Email", aliases: ["emailaddress", "mail"], hint: "Optional." },
      {
        key: "terms",
        label: "Payment terms",
        aliases: ["terms", "paymentterms", "leadtime", "credit"],
        hint: "Free text, e.g. 30 days or Cash on delivery.",
      },
      { key: "logo", label: "Logo URL", aliases: ["logo", "logourl", "image", "imageurl"], hint: "Web address of their logo." },
    ],
    samples: [
      ["Fresh Agro Ltd", "Distributor", "Fresh", "A", "Imran Hossain", "01911000333", "sales@freshagro.example", "30 days", ""],
      ["Rupchanda Distributors", "Wholesaler", "Rupchanda", "B", "Nasrin Akter", "01911000444", "", "Cash on delivery", ""],
    ],
  },
};

/* ------------------------------------------------------------------ parsing */

/* Staff sheets carry money as "৳ 1,250.00", "1250", or "1.250,00" depending on
   where the file came from. Whichever separator appears last is the decimal
   one; everything before it is grouping. */
export function parseAmount(input: string): number | null {
  const raw = input.trim();
  if (raw === "") return null;

  const negative = /^\(.*\)$/.test(raw) || raw.startsWith("-");
  const digits = raw.replace(/[^0-9.,]/g, "");
  if (digits === "") return null;

  const lastDot = digits.lastIndexOf(".");
  const lastComma = digits.lastIndexOf(",");
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalAt = Math.max(lastDot, lastComma);
    normalized =
      digits.slice(0, decimalAt).replace(/[.,]/g, "") +
      "." +
      digits.slice(decimalAt + 1).replace(/[.,]/g, "");
  } else if (lastComma >= 0) {
    /* A lone comma is a decimal point only when it is the only one and is
       followed by one or two digits: "1,5" is one and a half, "1,500" is
       fifteen hundred. */
    const tail = digits.slice(lastComma + 1);
    normalized =
      /^\d{1,2}$/.test(tail) && digits.indexOf(",") === lastComma
        ? digits.replace(",", ".")
        : digits.replace(/,/g, "");
  } else {
    normalized = digits;
  }

  const value = Number(normalized);
  if (!Number.isFinite(value)) return null;
  return negative ? -value : value;
}

/* Day first, as everything in the shop is written. An Excel date cell already
   arrives as YYYY-MM-DD from the reader; a CSV can still hold a raw serial. */
export function parseDateValue(input: string): string | null {
  const raw = input.trim();
  if (raw === "") return null;

  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T].*)?$/.exec(raw);
  if (iso) return isoDay(Number(iso[1]), Number(iso[2]), Number(iso[3]));

  const dmy = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/.exec(raw);
  if (dmy) {
    let day = Number(dmy[1]);
    let month = Number(dmy[2]);
    /* A first part above 12 can only be the day; otherwise day-first wins. */
    if (day <= 12 && month > 12) [day, month] = [month, day];
    const year = Number(dmy[3]) < 100 ? 2000 + Number(dmy[3]) : Number(dmy[3]);
    return isoDay(year, month, day);
  }

  /* A bare five-digit number is an Excel day count in the 1900 system. */
  if (/^\d{5}(\.\d+)?$/.test(raw)) {
    const date = new Date(Math.round((Number(raw) - 25569) * 86_400_000));
    return Number.isNaN(date.getTime()) ? null : date.toISOString().slice(0, 10);
  }

  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString().slice(0, 10);
}

function isoDay(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

const trueWords = new Set([
  "yes", "y", "true", "1", "active", "published", "live", "visible", "on",
]);
const falseWords = new Set([
  "no", "n", "false", "0", "inactive", "hidden", "draft", "archived", "off",
]);

export function parseBooleanValue(input: string, fallback: boolean): boolean {
  const raw = input.trim().toLowerCase();
  if (raw === "") return fallback;
  if (trueWords.has(raw)) return true;
  if (falseWords.has(raw)) return false;
  return fallback;
}

export type SalePaymentMethod =
  | "cash_on_delivery"
  | "bkash"
  | "nagad"
  | "card"
  | "due";

export function parsePaymentMethod(input: string): SalePaymentMethod | null {
  const raw = normalizeHeader(input);
  if (raw === "") return "cash_on_delivery";
  if (["cash", "cod", "cashondelivery", "cashinhand"].includes(raw)) {
    return "cash_on_delivery";
  }
  if (raw === "bkash") return "bkash";
  if (raw === "nagad") return "nagad";
  if (["card", "debitcard", "creditcard", "visa", "mastercard"].includes(raw)) {
    return "card";
  }
  if (["due", "baki", "credit", "onaccount", "unpaid"].includes(raw)) return "due";
  return null;
}

/* ----------------------------------------------------------------- context */

export type ImportCatalogVariant = {
  id: string;
  productId: string;
  product: string;
  variant: string;
  sku: string;
  barcode: string;
  unitName: string;
  price: number;
  available: number;
  published: boolean;
};

export type ImportContext = {
  variants: ImportCatalogVariant[];
  categories: Array<{ id: string; name: string }>;
  vendors: Array<{ id: string; name: string; active: boolean }>;
  customers: Array<{ name: string; phone?: string }>;
  /* Units a variant may be sold in, for the error message that lists them. */
  units: readonly string[];
  /* Group letters allowed by the products table's check constraint. */
  groups: readonly string[];
  generateSku: (product: string, variant: string, taken: Iterable<string>) => string;
  convertQuantity: (value: number, fromUnit: string, toUnit: string) => number;
  /* Returns the canonical unit for a spelling, or "" when unrecognised. */
  normalizeUnit: (value: string) => string;
};

/* ----------------------------------------------------------------- results */

export type ProductImportVariant = {
  line: number;
  variant: string;
  unit: string;
  sku: string;
  barcode: string;
  price: number;
  compareAt: number | null;
  buyPrice: number;
  /* Already converted into `unit`. */
  openingStock: number;
  reorderPoint: number;
};

export type ProductImportGroup = {
  product: string;
  /* Set when the name matches a product already in the catalog: the rows
     become variants added to it rather than a second product entry. */
  existingProductId: string | null;
  categoryName: string;
  brand: string;
  group: string;
  imageUrl: string;
  vendorName: string;
  published: boolean;
  variants: ProductImportVariant[];
};

export type OrderImportLine = {
  line: number;
  sku: string;
  label: string;
  /* In the variant's own stored unit, ready for create_staff_sale. */
  quantity: number;
  price: number | null;
};

export type OrderImportGroup = {
  reference: string;
  customerName: string;
  phone: string;
  email: string;
  addressLine1: string;
  city: string;
  paymentMethod: SalePaymentMethod;
  notes: string;
  lines: OrderImportLine[];
  total: number;
};

export type PurchaseImportLine = {
  line: number;
  variantId: string;
  label: string;
  quantity: number;
  unitCost: number;
};

export type PurchaseImportGroup = {
  reference: string;
  vendorId: string;
  vendorName: string;
  expectedAt: string | null;
  notes: string;
  lines: PurchaseImportLine[];
  total: number;
};

export type CustomerImportRow = {
  line: number;
  fullName: string;
  phone: string;
  email: string;
  addressLine1: string;
  city: string;
};

export type VendorImportRow = {
  line: number;
  name: string;
  companyType: string;
  brand: string;
  group: string;
  contact: string;
  phone: string;
  email: string;
  paymentTerms: string;
  logoUrl: string;
};

/* One thing that will be created, carrying the file lines behind it so a
   failure is reported against rows staff can find. */
export type ImportUnit =
  | { kind: "products"; label: string; lines: number[]; product: ProductImportGroup }
  | { kind: "orders"; label: string; lines: number[]; order: OrderImportGroup }
  | {
      kind: "purchase_orders";
      label: string;
      lines: number[];
      purchaseOrder: PurchaseImportGroup;
    }
  | { kind: "customers"; label: string; lines: number[]; customer: CustomerImportRow }
  | { kind: "vendors"; label: string; lines: number[]; vendor: VendorImportRow };

export type ImportPreviewRow = {
  line: number;
  cells: string[];
  errors: string[];
};

export type ImportPreview = {
  kind: ImportKind;
  /* Labels of required columns the header row did not contain. Nothing can be
     imported while this is non-empty. */
  missingRequired: string[];
  /* Headers in the file that matched no known column: ignored, but worth
     saying out loud in case one was mistyped. */
  unmatchedHeaders: string[];
  /* Column labels that were found, for the "we read these" line. */
  matchedLabels: string[];
  headers: string[];
  rows: ImportPreviewRow[];
  units: ImportUnit[];
  blockedRows: number;
};

/* --------------------------------------------------------------- machinery */

type Reader = (key: string) => string;

/* A heading is tried as written, then again with any parenthetical stripped:
   "Selling Price (BDT)" and "Quantity (kg)" are how these files are labelled,
   and the note in brackets is never the name of the column. */
function headerForms(header: string): [string, string] {
  const exact = normalizeHeader(header);
  const stripped = normalizeHeader(header.replace(/\([^)]*\)/g, " "));
  return [exact, stripped || exact];
}

function buildIndex(
  headers: string[],
  plan: ImportPlan,
): { indexByKey: Map<string, number>; unmatched: string[] } {
  const indexByKey = new Map<string, number>();
  const claimed = new Set<number>();
  const forms = headers.map(headerForms);

  /* Exact matches are settled for every column before the looser pass runs,
     so a file with both "Price" and "Unit price (BDT)" pairs them correctly. */
  for (const pass of [0, 1] as const) {
    for (const column of plan.columns) {
      if (indexByKey.has(column.key)) continue;
      const names = new Set([
        normalizeHeader(column.label),
        normalizeHeader(column.key),
        ...(column.aliases ?? []).map(normalizeHeader),
      ]);
      const at = headers.findIndex(
        (header, index) => !claimed.has(index) && names.has(forms[index][pass]),
      );
      if (at >= 0) {
        indexByKey.set(column.key, at);
        claimed.add(at);
      }
    }
  }

  const unmatched = headers.filter(
    (header, index) => header.trim() !== "" && !claimed.has(index),
  );

  return { indexByKey, unmatched };
}

function keyOf(value: string): string {
  return value.trim().toLowerCase();
}

/* ---------------------------------------------------------------- products */

function buildProducts(
  rows: Array<{ line: number; read: Reader }>,
  context: ImportContext,
  push: (line: number, error: string) => void,
): ImportUnit[] {
  const takenSkus = new Set(
    context.variants
      .map((variant) => variant.sku.trim().toUpperCase())
      .filter(Boolean),
  );
  const existingProducts = new Map<string, string>();
  for (const variant of context.variants) {
    if (!existingProducts.has(keyOf(variant.product))) {
      existingProducts.set(keyOf(variant.product), variant.productId);
    }
  }
  const existingVariantNames = new Set(
    context.variants.map(
      (variant) => `${keyOf(variant.product)} · ${keyOf(variant.variant)}`,
    ),
  );

  const groups = new Map<string, ProductImportGroup>();
  const linesByGroup = new Map<string, number[]>();

  for (const { line, read } of rows) {
    const errors: string[] = [];
    const product = read("product").trim();
    if (!product) {
      push(line, "Product name is required.");
      continue;
    }

    const variantName = read("variant").trim() || "Default";
    const rawUnit = read("unit").trim();
    const unit = rawUnit ? context.normalizeUnit(rawUnit) : "piece";
    if (!unit) {
      errors.push(
        `"${rawUnit}" is not a unit we sell in. Use one of: ${context.units.join(", ")}.`,
      );
    }

    const price = parseAmount(read("price"));
    if (price === null || price < 0) {
      errors.push("Sell price must be a number of 0 or more.");
    }

    const compareAtRaw = read("compareAt").trim();
    let compareAt: number | null = null;
    if (compareAtRaw) {
      compareAt = parseAmount(compareAtRaw);
      if (compareAt === null || compareAt < 0) {
        errors.push("Compare-at price must be a number.");
        compareAt = null;
      } else if (price !== null && compareAt < price) {
        errors.push("Compare-at price must be at least the sell price.");
      }
    }

    const buyRaw = read("buy").trim();
    let buyPrice = 0;
    if (buyRaw) {
      const parsed = parseAmount(buyRaw);
      if (parsed === null || parsed < 0) {
        errors.push("Buy price must be a number of 0 or more.");
      } else {
        buyPrice = parsed;
      }
    }

    const reorderRaw = read("reorder").trim();
    let reorderPoint = 0;
    if (reorderRaw) {
      const parsed = parseAmount(reorderRaw);
      if (parsed === null || parsed < 0) {
        errors.push("Reorder point must be a number of 0 or more.");
      } else {
        reorderPoint = parsed;
      }
    }

    const stockRaw = read("stock").trim();
    let openingStock = 0;
    if (stockRaw) {
      const parsed = parseAmount(stockRaw);
      if (parsed === null || parsed < 0) {
        errors.push("Opening stock must be a number of 0 or more.");
      } else if (unit) {
        const stockUnitRaw = read("stockUnit").trim();
        const stockUnit = stockUnitRaw ? context.normalizeUnit(stockUnitRaw) : unit;
        if (!stockUnit) {
          errors.push(`"${stockUnitRaw}" is not a unit we count in.`);
        } else {
          try {
            openingStock = context.convertQuantity(parsed, stockUnit, unit);
          } catch (error) {
            errors.push(
              error instanceof Error
                ? error.message
                : "Opening stock cannot be converted.",
            );
          }
        }
      }
    }

    const groupLetter = read("group").trim().toUpperCase();
    if (groupLetter && !context.groups.includes(groupLetter)) {
      errors.push(`Group must be one of ${context.groups.join(", ")}.`);
    }

    let sku = read("sku").trim().toUpperCase();
    if (sku && takenSkus.has(sku)) {
      errors.push(`SKU ${sku} is already in use. Import only adds new products.`);
    }
    if (!sku) {
      sku = context.generateSku(product, variantName, takenSkus);
      if (!sku) errors.push("A SKU could not be generated from this product name.");
    }

    const productKey = keyOf(product);
    const variantKey = `${productKey} · ${keyOf(variantName)}`;
    if (existingVariantNames.has(variantKey)) {
      errors.push(`${product} already has a ${variantName} variant.`);
    }

    if (errors.length) {
      for (const error of errors) push(line, error);
      continue;
    }

    takenSkus.add(sku);
    existingVariantNames.add(variantKey);

    let group = groups.get(productKey);
    if (!group) {
      group = {
        product,
        existingProductId: existingProducts.get(productKey) ?? null,
        /* Product-scope fields come from the first row of the group; the rows
           after it are sizes of the same thing. */
        categoryName: read("category").trim(),
        brand: read("brand").trim(),
        group: groupLetter,
        imageUrl: read("image").trim(),
        vendorName: read("vendor").trim(),
        published: parseBooleanValue(read("published"), true),
        variants: [],
      };
      groups.set(productKey, group);
      linesByGroup.set(productKey, []);
    }
    group.variants.push({
      line,
      variant: variantName,
      unit,
      sku,
      barcode: read("barcode").trim(),
      price: price ?? 0,
      compareAt,
      buyPrice,
      openingStock,
      reorderPoint,
    });
    linesByGroup.get(productKey)?.push(line);
  }

  return [...groups.entries()].map(([key, product]) => ({
    kind: "products" as const,
    label:
      product.variants.length === 1
        ? `${product.product} · ${product.variants[0].variant}`
        : `${product.product} · ${product.variants.length} variants`,
    lines: linesByGroup.get(key) ?? [],
    product,
  }));
}

/* ------------------------------------------------------------------ orders */

function findVariant(
  context: ImportContext,
  code: string,
): ImportCatalogVariant | undefined {
  const wanted = code.trim().toUpperCase();
  if (!wanted) return undefined;
  return (
    context.variants.find((variant) => variant.sku.trim().toUpperCase() === wanted) ??
    context.variants.find((variant) => variant.barcode.trim().toUpperCase() === wanted)
  );
}

function buildOrders(
  rows: Array<{ line: number; read: Reader }>,
  context: ImportContext,
  push: (line: number, error: string) => void,
): ImportUnit[] {
  const groups = new Map<string, OrderImportGroup>();
  const linesByGroup = new Map<string, number[]>();
  /* Stock is finite across the whole file, not per order: two orders that each
     fit on their own can still oversell together, and the second RPC call
     would fail after the first had already committed. */
  const demandByVariant = new Map<string, number>();

  for (const { line, read } of rows) {
    const errors: string[] = [];
    const code = read("sku").trim();
    const variant = findVariant(context, code);
    if (!variant) {
      push(
        line,
        code ? `No product has the SKU or barcode ${code}.` : "SKU is required.",
      );
      continue;
    }
    if (!variant.published) {
      errors.push(`${variant.product} is hidden and cannot be sold.`);
    }

    const quantityRaw = parseAmount(read("quantity"));
    let quantity = 0;
    if (quantityRaw === null || quantityRaw <= 0) {
      errors.push("Quantity must be a number above 0.");
    } else {
      const unitRaw = read("unit").trim();
      const unit = unitRaw ? context.normalizeUnit(unitRaw) : variant.unitName;
      if (!unit) {
        errors.push(`"${unitRaw}" is not a unit we sell in.`);
      } else {
        try {
          quantity = context.convertQuantity(quantityRaw, unit, variant.unitName);
        } catch (error) {
          errors.push(
            error instanceof Error ? error.message : "Quantity cannot be converted.",
          );
        }
      }
    }

    if (quantity > 0) {
      const alreadyClaimed = demandByVariant.get(variant.id) ?? 0;
      if (alreadyClaimed + quantity > variant.available) {
        errors.push(
          `Only ${variant.available} ${variant.unitName} of ${variant.product} available` +
            (alreadyClaimed > 0
              ? `, and ${alreadyClaimed} is already claimed earlier in this file.`
              : "."),
        );
      }
    }

    const priceRaw = read("price").trim();
    let price: number | null = null;
    if (priceRaw) {
      const parsed = parseAmount(priceRaw);
      if (parsed === null || parsed < 0) {
        errors.push("Unit price must be a number of 0 or more.");
      } else {
        price = Math.round(parsed * 100) / 100;
      }
    }

    const paymentRaw = read("payment").trim();
    const paymentMethod = parsePaymentMethod(paymentRaw);
    if (!paymentMethod) {
      errors.push(
        `"${paymentRaw}" is not a payment method. Use Cash, bKash, Nagad, Card, or Due.`,
      );
    }

    const phone = read("phone").trim();
    if (paymentMethod === "due" && !phone) {
      errors.push("A due sale needs the customer's phone number.");
    }

    if (errors.length) {
      for (const error of errors) push(line, error);
      continue;
    }

    demandByVariant.set(variant.id, (demandByVariant.get(variant.id) ?? 0) + quantity);

    const reference = read("reference").trim();
    const groupKey = reference ? `ref:${keyOf(reference)}` : `line:${line}`;
    let group = groups.get(groupKey);
    if (!group) {
      group = {
        reference: reference || `Row ${line}`,
        customerName: read("customer").trim() || "Walk-in",
        phone,
        email: read("email").trim(),
        addressLine1: read("address").trim() || "In-store",
        city: read("city").trim() || "Dhaka",
        paymentMethod: paymentMethod ?? "cash_on_delivery",
        notes: read("notes").trim(),
        lines: [],
        total: 0,
      };
      groups.set(groupKey, group);
      linesByGroup.set(groupKey, []);
    }

    group.lines.push({
      line,
      sku: variant.sku,
      label: `${variant.product} · ${variant.variant}`,
      quantity,
      price,
    });
    group.total += (price ?? variant.price) * quantity;
    linesByGroup.get(groupKey)?.push(line);
  }

  return [...groups.entries()].map(([key, order]) => ({
    kind: "orders" as const,
    label: `${order.reference} · ${order.customerName}`,
    lines: linesByGroup.get(key) ?? [],
    order,
  }));
}

/* --------------------------------------------------------- purchase orders */

function buildPurchaseOrders(
  rows: Array<{ line: number; read: Reader }>,
  context: ImportContext,
  push: (line: number, error: string) => void,
): ImportUnit[] {
  const groups = new Map<string, PurchaseImportGroup>();
  const linesByGroup = new Map<string, number[]>();
  const variantsPerGroup = new Map<string, Set<string>>();

  for (const { line, read } of rows) {
    const errors: string[] = [];

    const vendorName = read("vendor").trim();
    const vendor = context.vendors.find(
      (entry) => keyOf(entry.name) === keyOf(vendorName),
    );
    if (!vendorName) {
      errors.push("Vendor is required.");
    } else if (!vendor) {
      errors.push(`No vendor named ${vendorName}. Add it on the Vendors page first.`);
    } else if (!vendor.active) {
      errors.push(`${vendor.name} is not active, so it cannot be ordered from.`);
    }

    const code = read("sku").trim();
    const variant = findVariant(context, code);
    if (!variant) {
      errors.push(
        code ? `No product has the SKU or barcode ${code}.` : "SKU is required.",
      );
    }

    const quantityRaw = parseAmount(read("quantity"));
    let quantity = 0;
    if (quantityRaw === null || quantityRaw <= 0) {
      errors.push("Quantity must be a number above 0.");
    } else if (variant) {
      const unitRaw = read("unit").trim();
      const unit = unitRaw ? context.normalizeUnit(unitRaw) : variant.unitName;
      if (!unit) {
        errors.push(`"${unitRaw}" is not a unit we count in.`);
      } else {
        try {
          quantity = context.convertQuantity(quantityRaw, unit, variant.unitName);
        } catch (error) {
          errors.push(
            error instanceof Error ? error.message : "Quantity cannot be converted.",
          );
        }
      }
    }

    const cost = parseAmount(read("cost"));
    if (cost === null || cost < 0) {
      errors.push("Unit cost must be a number of 0 or more.");
    }

    const expectedRaw = read("expected").trim();
    let expectedAt: string | null = null;
    if (expectedRaw) {
      expectedAt = parseDateValue(expectedRaw);
      if (!expectedAt) {
        errors.push(`"${expectedRaw}" is not a date we can read. Use 25/12/2026.`);
      }
    }

    const reference = read("reference").trim();
    const groupKey = reference
      ? `ref:${keyOf(reference)}`
      : `vendor:${keyOf(vendorName)}|line:${line}`;
    const existing = groups.get(groupKey);

    if (variant && variantsPerGroup.get(groupKey)?.has(variant.id)) {
      errors.push(
        `${variant.product} · ${variant.variant} is on this purchase order twice. Combine the rows.`,
      );
    }
    if (existing && vendor && existing.vendorId !== vendor.id) {
      errors.push(
        `${reference} is already going to ${existing.vendorName}. One purchase order has one vendor.`,
      );
    }

    if (errors.length || !variant || !vendor) {
      for (const error of errors) push(line, error);
      continue;
    }

    let group = existing;
    if (!group) {
      group = {
        reference: reference || `${vendor.name} · row ${line}`,
        vendorId: vendor.id,
        vendorName: vendor.name,
        expectedAt,
        notes: read("notes").trim(),
        lines: [],
        total: 0,
      };
      groups.set(groupKey, group);
      linesByGroup.set(groupKey, []);
      variantsPerGroup.set(groupKey, new Set());
    }

    group.lines.push({
      line,
      variantId: variant.id,
      label: `${variant.product} · ${variant.variant}`,
      quantity,
      unitCost: cost ?? 0,
    });
    group.total += (cost ?? 0) * quantity;
    variantsPerGroup.get(groupKey)?.add(variant.id);
    linesByGroup.get(groupKey)?.push(line);
  }

  return [...groups.entries()].map(([key, purchaseOrder]) => ({
    kind: "purchase_orders" as const,
    label: `${purchaseOrder.reference} · ${purchaseOrder.vendorName}`,
    lines: linesByGroup.get(key) ?? [],
    purchaseOrder,
  }));
}

/* ---------------------------------------------------------------- contacts */

function buildCustomers(
  rows: Array<{ line: number; read: Reader }>,
  context: ImportContext,
  push: (line: number, error: string) => void,
): ImportUnit[] {
  const takenPhones = new Set(
    context.customers
      .map((customer) => (customer.phone ?? "").replace(/\s+/g, ""))
      .filter(Boolean),
  );
  const units: ImportUnit[] = [];

  for (const { line, read } of rows) {
    const errors: string[] = [];
    const fullName = read("name").trim();
    const phone = read("phone").trim();
    if (!fullName) errors.push("Customer name is required.");
    if (!phone) {
      errors.push("Phone is required — it is how a customer is recognised.");
    } else if (takenPhones.has(phone.replace(/\s+/g, ""))) {
      errors.push(`${phone} already belongs to a customer.`);
    }

    if (errors.length) {
      for (const error of errors) push(line, error);
      continue;
    }
    takenPhones.add(phone.replace(/\s+/g, ""));

    units.push({
      kind: "customers",
      label: `${fullName} · ${phone}`,
      lines: [line],
      customer: {
        line,
        fullName,
        phone,
        email: read("email").trim(),
        addressLine1: read("address").trim() || "In-store",
        city: read("city").trim() || "Dhaka",
      },
    });
  }

  return units;
}

function buildVendors(
  rows: Array<{ line: number; read: Reader }>,
  context: ImportContext,
  push: (line: number, error: string) => void,
): ImportUnit[] {
  const takenNames = new Set(context.vendors.map((vendor) => keyOf(vendor.name)));
  const units: ImportUnit[] = [];

  for (const { line, read } of rows) {
    const errors: string[] = [];
    const name = read("name").trim();
    if (!name) {
      errors.push("Vendor name is required.");
    } else if (takenNames.has(keyOf(name))) {
      errors.push(`${name} is already a vendor.`);
    }

    const group = read("group").trim().toUpperCase();
    if (group && !context.groups.includes(group)) {
      errors.push(`Group must be one of ${context.groups.join(", ")}.`);
    }

    if (errors.length) {
      for (const error of errors) push(line, error);
      continue;
    }
    takenNames.add(keyOf(name));

    units.push({
      kind: "vendors",
      label: name,
      lines: [line],
      vendor: {
        line,
        name,
        companyType: read("companyType").trim(),
        brand: read("brand").trim(),
        group,
        contact: read("contact").trim(),
        phone: read("phone").trim(),
        email: read("email").trim(),
        paymentTerms: read("terms").trim(),
        logoUrl: read("logo").trim(),
      },
    });
  }

  return units;
}

/* ---------------------------------------------------------------- assembly */

/* Reads a whole sheet against one plan. A row that fails validation is left
   out of `units` while staying in `rows` with its reasons: the preview shows
   every row, so the fix is made in the spreadsheet and the file picked again,
   rather than half a file being written and the rest silently dropped. */
export function buildImportPreview(
  kind: ImportKind,
  table: { headers: string[]; rows: Array<{ line: number; cells: string[] }> },
  context: ImportContext,
): ImportPreview {
  const plan = importPlans[kind];
  const { indexByKey, unmatched } = buildIndex(table.headers, plan);
  const missingRequired = plan.columns
    .filter((column) => column.required && !indexByKey.has(column.key))
    .map((column) => column.label);
  const matchedLabels = plan.columns
    .filter((column) => indexByKey.has(column.key))
    .map((column) => column.label);

  const errorsByLine = new Map<number, string[]>();
  const push = (line: number, error: string) => {
    const existing = errorsByLine.get(line);
    if (existing) existing.push(error);
    else errorsByLine.set(line, [error]);
  };

  const readers = table.rows.map((row) => ({
    line: row.line,
    read: (key: string) => {
      const at = indexByKey.get(key);
      return at === undefined ? "" : (row.cells[at] ?? "");
    },
  }));

  let units: ImportUnit[] = [];
  if (!missingRequired.length) {
    if (kind === "products") units = buildProducts(readers, context, push);
    else if (kind === "orders") units = buildOrders(readers, context, push);
    else if (kind === "purchase_orders") {
      units = buildPurchaseOrders(readers, context, push);
    } else if (kind === "customers") units = buildCustomers(readers, context, push);
    else units = buildVendors(readers, context, push);
  }

  /* The preview shows only the columns the plan understands, in plan order,
     so a wide export stays readable. */
  const shownColumns = plan.columns.filter((column) => indexByKey.has(column.key));
  const rows: ImportPreviewRow[] = table.rows.map((row) => ({
    line: row.line,
    cells: shownColumns.map((column) => {
      const at = indexByKey.get(column.key);
      return at === undefined ? "" : (row.cells[at] ?? "");
    }),
    errors: errorsByLine.get(row.line) ?? [],
  }));

  return {
    kind,
    missingRequired,
    unmatchedHeaders: unmatched,
    matchedLabels,
    headers: shownColumns.map((column) => column.label),
    rows,
    units,
    blockedRows: rows.filter((row) => row.errors.length > 0).length,
  };
}

/* Header row plus example rows for the downloadable template. */
export function importTemplate(kind: ImportKind): {
  headers: string[];
  rows: string[][];
} {
  const plan = importPlans[kind];
  return {
    headers: plan.columns.map((column) => column.label),
    rows: plan.samples,
  };
}

/* Imported purchase orders always land as drafts, so they can be checked
   before they bind. */
export const importedPurchaseOrderStatus: PurchaseOrder["status"] = "Draft";
