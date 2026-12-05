"use client";

/* Public brand assets are served directly because the deployed image optimizer is unavailable. */
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { QuantityUnitControl } from "../quantity-unit-control";
import {
  AlertTriangle,
  ArrowDown,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  Barcode,
  Boxes,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Clock3,
  Download,
  Eye,
  FileBarChart,
  LayoutDashboard,
  Settings,
  LogOut,
  Menu,
  Minus,
  MoreVertical,
  PackageCheck,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Star,
  Trash2,
  Truck,
  Upload,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { FormEvent, ReactNode } from "react";
import {
  BD_MOBILE_EXAMPLE,
  bdMobileTelLink,
  bdMobileWhatsAppLink,
  formatBdMobile,
  normalizeBdMobile,
} from "../../lib/phone";
import {
  adjustInventory,
  disposeDamagedStock,
  inspectReturn,
  receivePurchaseOrderItem,
  receiveStock,
  recordDamage,
} from "../../lib/supabase/inventory";
import {
  addCatalogVariant,
  clearVariantMovements,
  createCatalogItem,
  createCategory,
  createPurchaseOrder,
  createStaffCustomer,
  createStaffSale,
  createSupplier,
  updateSupplier,
  setSupplierActive,
  deleteCategory,
  updateCategory,
  addSupplierProduct,
  removeSupplierProduct,
  deleteCatalogItem,
  setVariantBarcode,
  setVariantCost,
  loadAdminWorkspace,
  loadCustomerPhotos,
  loadOrderItems,
  loadOrderItemsForOrders,
  setCustomerPhoto,
  linkVariantToSupplier,
  loadMonthlyReport,
  loadStaffOrders,
  recordDuePayment,
  unlinkVariantSuppliers,
  setProductFeatured,
  setProductListing,
  setProductStatus,
  updateCatalogItem,
  updateOrderStatus,
  updateStaffOrder,
  setStaffOrderNotes,
  deleteStaffOrder,
  deletePurchaseOrder,
  deleteStaffCustomer,
  deleteSupplier,
  updateProductDetails,
  updateStaffCustomer,
  updatePurchaseOrder,
  updatePurchaseOrderStatus,
  updateStaffAccess,
} from "../../lib/supabase/admin";
import { uploadCustomerImage, uploadProductImage, uploadVendorImage } from "../../lib/supabase/storage";
import { createClient } from "../../lib/supabase/client";
import {
  enqueueOutboxWithWorkspace,
  listOutbox,
  loadWorkspaceSnapshot,
  outboxCounts,
  resolveOutboxEntry,
  retryFailedOutboxEntries,
  saveWorkspaceSnapshot,
} from "../../lib/offline/store";
import type { Database } from "../../lib/supabase/database.types";
import { code128Bars } from "../../lib/barcode/code128";
import { createScanBuffer } from "../../lib/barcode/scan-input";
import { inferBarcodeSymbology } from "../../lib/barcode/symbology";
import type { SupabaseClient } from "@supabase/supabase-js";
import { buildCsv, downloadCsv, type CsvCell } from "../../lib/csv";
import {
  aggregateCustomers,
  allowedStaffOrderStatusChanges,
  buildVariantDrafts,
  canEditStaffOrderStatus,
  catalogCounts,
  flattenPurchaseLines,
  formatCount,
  generateSku,
  hasKnownCost,
  hasOutstandingOrderPayment,
  localDay,
  marginPercentOf,
  marginState,
  mergeCustomers,
  pricingSummary,
  productUnitOptions,
  productGroupOptions,
  summarizeDay,
  type MonthlyRow,
  type AdminSection,
  type AdminOrder,
  type CategoryOption,
  type CustomerRecord,
  type DataState,
  type InventoryItem,
  type OrderLine,
  type PurchaseLine,
  type PurchaseOrder,
  type PurchaseReceipt,
  type ReturnRecord,
  type StaffProfile,
  type StockMovement,
  type Supplier,
  type SupplierBrandImage,
} from "./admin-data";
import type {
  ImportContext,
  ImportKind,
  ImportUnit,
  ProductImportGroup,
} from "./import-data";
import { ImportDialog, type ImportRun } from "./import-dialog";
import { ConnectAiSection } from "./connect-ai-section";
import { ListingAssistantFields } from "./listing-assistant";
import { ListingBulkSection } from "./listing-bulk-section";
import { parseTagInput } from "../../lib/listing/format";
import { BackupSection } from "./backup-section";
import { DeliverySection } from "./delivery-section";
import { MaintenanceSection } from "./maintenance-section";
import { TrashSection } from "./trash-section";
import { TRASH_RETENTION_DAYS } from "../../lib/supabase/trash";
import { HeroBannerSection } from "./hero-banner-section";
import { HomepageSectionsSection } from "./homepage-sections-section";
import { HomepageContentSection } from "./homepage-content-section";
import { PromoPopupSection } from "./promo-popup-section";
import { CouponsSection } from "./coupons-section";
import { CancelOrderDialog } from "./cancel-order-dialog";
import { SiteLinksSection } from "./site-links-section";
import { TelegramSection } from "./telegram-section";
import {
  DesktopAlertNudge,
  NewOrderAlert,
  OrderNoticeBell,
  useOrderNotices,
} from "./order-notifications";
import type { OrderNotice } from "../../lib/order-notices";
import { printPurchaseOrder } from "../../lib/purchase-order-print";
import { STORE_CONTACT } from "../../lib/store-contact";
import { StaffLoginScreen, StaffUnavailableScreen } from "./login-screen";
type Workflow =
  | "receive"
  | "po_receive"
  | "adjust"
  | "damage"
  | "dispose"
  | "return"
  | "product"
  | "product_edit"
  | "variant_edit"
  | "variant_add"
  | "category"
  | "supplier"
  | "supplier_edit"
  | "purchase_order"
  | "customer"
  | "customer_edit"
  | "sale";

const liveWriteRequired =
  "A live connection is required for this change. Offline mode only supports queued sales.";
const managerAccessRequired =
  "Manager or administrator access is required for this action.";

/* Stock movements that change a balance by hand (adjust / damage) must be
   filed under a reason code; the free-text note is appended after it so the
   movement log stays searchable by code. */
const adjustReasonCodes = [
  "Stock count variance",
  "Found stock",
  "Theft/loss",
  "Correction",
  "Reversal",
  "Other",
] as const;
const damageReasonCodes = [
  "Broken",
  "Expired",
  "Spoiled/melted",
  "Packaging damaged",
  "Other",
] as const;
/* Codes that say nothing on their own — a note is mandatory with them. */
const reasonCodesNeedingDetail = new Set<string>(["Other", "Correction", "Reversal"]);
/* Ask before posting a movement this far out of the ordinary … */
const stockMovementConfirmMultipleOfOnHand = 10;
const stockMovementConfirmUnits = 1000;
/* … and refuse one this large outright: nothing in this shop moves a million
   units in one go, so it is a typo or a mis-scanned barcode. */
const stockMovementHardLimitUnits = 1_000_000;

function composeStockReason(code: string, detail: string) {
  const note = detail.trim();
  return note ? `[${code}] ${note}` : `[${code}]`;
}

const managerWorkflows = new Set<Workflow>([
  "product",
  "product_edit",
  "variant_edit",
  "variant_add",
  "category",
  "supplier",
  "supplier_edit",
  "purchase_order",
  "po_receive",
  /* adjust_inventory and dispose_damaged_stock both require a manager in
     SQL; offering them to staff only produced a refusal after the form. */
  "adjust",
  "dispose",
]);

const staffRoles = new Set(["admin", "manager", "staff"]);

class StaffAccessError extends Error {
  constructor() {
    super("This account does not have active staff portal access.");
    this.name = "StaffAccessError";
  }
}

async function requireActiveStaffProfile(
  client: SupabaseClient<Database>,
  userId: string,
) {
  const { data, error } = await client
    .from("profiles")
    .select("role, is_active")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!data || !data.is_active || !staffRoles.has(data.role)) {
    throw new StaffAccessError();
  }
}

/* Seven top-level destinations. Everything else is a tab inside its parent:
   supply chores live under Purchasing, the day/month/profit views are all
   Reports, and storefront editing plus staff access are Settings. A parent is
   highlighted while any of its tabs is the open section, and choosing it
   opens its first tab. */
const navigation: Array<{
  id: AdminSection;
  label: string;
  icon: typeof Boxes;
  children?: Array<{ id: AdminSection; label: string }>;
}> = [
  { id: "overview", label: "Overview", icon: LayoutDashboard },
  { id: "products", label: "Products", icon: Boxes },
  { id: "orders", label: "Orders", icon: ShoppingCart },
  { id: "customers", label: "Customers", icon: UserRound },
  { id: "returns", label: "Returns", icon: RotateCcw },
  {
    id: "suppliers",
    label: "Vendors",
    icon: Truck,
    children: [
      { id: "suppliers", label: "Vendors" },
      { id: "purchasing", label: "Purchase orders" },
      { id: "purchase_lines", label: "Order lines" },
    ],
  },
  {
    id: "reports",
    label: "Reports",
    icon: FileBarChart,
    children: [
      { id: "reports", label: "Profit & stock" },
      { id: "daily", label: "Daily sales" },
      { id: "monthly", label: "Monthly summary" },
    ],
  },
  { id: "trash", label: "Trash", icon: Trash2 },
  {
    id: "hero",
    label: "Settings",
    icon: Settings,
    children: [
      { id: "hero", label: "Hero" },
      { id: "homepage", label: "Homepage" },
      { id: "content", label: "Page content" },
      { id: "popup", label: "Pop-up offer" },
      { id: "coupons", label: "Coupons" },
      { id: "delivery", label: "Delivery" },
      { id: "maintenance", label: "Maintenance" },
      { id: "links", label: "Social & payments" },
      { id: "alerts", label: "Telegram" },
      { id: "access", label: "Staff access" },
      { id: "connect", label: "Connect AI" },
      { id: "listings", label: "AI listings" },
      { id: "backup", label: "Backup" },
    ],
  },
];


/* Staff-portal deep-link hash <-> AdminSection. Unknown hashes fall back. */
const ADMIN_SECTION_IDS = new Set<AdminSection>([
  "overview", "products", "orders", "customers", "daily", "monthly",
  "purchasing", "purchase_lines", "returns", "suppliers", "hero", "homepage",
  "content", "popup", "coupons", "links", "alerts", "delivery", "maintenance", "access", "connect",
  "listings", "backup", "reports", "trash",
]);

function parseAdminSectionHash(hash: string): AdminSection | null {
  const raw = hash.replace(/^#/, "").split(/[/?]/)[0]?.trim().toLowerCase() ?? "";
  if (!raw) return null;
  return ADMIN_SECTION_IDS.has(raw as AdminSection) ? (raw as AdminSection) : null;
}

function adminSectionHash(section: AdminSection): string {
  return `#${section}`;
}

/* Title-case SCREAMING_SNAKE / spaced movement types for the ledger UI. */
function humanizeMovementType(type: string): string {
  return type
    .trim()
    .split(/[_\s]+/)
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

/* What a movement row says about itself in the ledger UI. Adjust / damage
   notes are filed as "[Code] detail"; a Correction or Reversal code is worth
   showing in place of the generic "Adjustment In/Out" label, with the bracket
   prefix dropped from the note. One historical pair on ADM-EGG-DEFA
   (+20,000,000 / −19,999,700) predates reason codes and was a correction; it
   is labelled here in display only — the stored rows are untouched. Every
   movement table reads this one function so the ledger agrees with itself. */
const movementLabelByNotePrefix: ReadonlyArray<[prefix: string, label: string]> = [
  ["[Correction]", "Correction"],
  ["[Reversal]", "Reversal"],
];
const legacyCorrectionSku = "ADM-EGG-DEFA";
const legacyCorrectionQuantities = new Set([20_000_000, -19_999_700]);

function movementDisplayLabel(movement: StockMovement): {
  label: string;
  /* True when the label replaces the raw movement type (badge styling). */
  flagged: boolean;
  note: string;
} {
  const rawNote = (movement.note ?? "").trim();
  for (const [prefix, label] of movementLabelByNotePrefix) {
    if (rawNote.startsWith(prefix)) {
      return { label, flagged: true, note: rawNote.slice(prefix.length).trim() };
    }
  }
  if (
    movement.sku === legacyCorrectionSku &&
    /adjustment/i.test(movement.type) &&
    legacyCorrectionQuantities.has(movement.quantity)
  ) {
    return { label: "Correction", flagged: true, note: rawNote };
  }
  return { label: movement.type, flagged: false, note: rawNote };
}

/* The "Movement" cell every stock-history table shares: label (badge when it
   replaces the raw type) plus the filed note underneath, if any. */
function MovementTypeCell({ movement }: { movement: StockMovement }) {
  const display = movementDisplayLabel(movement);
  return (
    <>
      <strong className={display.flagged ? "movement-type movement-type-flagged" : "movement-type"}>
        {display.label}
      </strong>
      {display.note ? <small className="movement-note">{display.note}</small> : null}
    </>
  );
}

/* One definition of "needs reorder" for the sidebar badge, the overview and
   report tiles and the Products filter: at or below the reorder point, with
   out-of-stock rows included. "Low stock" is the still-in-stock slice of that
   and "Out of stock" the rest, so the two always add up to it. */
type ReorderGauge = { available: number; reorder: number };
function needsReorder(item: ReorderGauge): boolean {
  return item.available <= item.reorder;
}
function isOutOfStock(item: ReorderGauge): boolean {
  return item.available <= 0;
}
function isLowStock(item: ReorderGauge): boolean {
  return !isOutOfStock(item) && needsReorder(item);
}

/* BD numeric date dd/MM/yyyy for inventory / PO history surfaces. */
const bdDateFormat = new Intl.DateTimeFormat("en-GB", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function formatBdDate(value: string | Date): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return bdDateFormat.format(date);
}

/* Prefer a short human PO ref; never show a bare UUID as the only label. */
function friendlyPoNumber(raw: string | null | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return "PO";
  const uuid =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (uuid.test(value)) return `PO-${value.slice(0, 8).toUpperCase()}`;
  return value;
}

function useEscapeToClose(onClose: () => void, enabled = true) {
  useEffect(() => {
    if (!enabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, enabled]);
}

const sectionTitles: Record<AdminSection, string> = {
  overview: "Overview",
  products: "Products & inventory",
  orders: "Orders",
  customers: "Customers",
  daily: "Daily sales",
  monthly: "Monthly summary",
  purchasing: "Purchasing",
  purchase_lines: "Purchasing",
  returns: "Returns",
  suppliers: "Vendors",
  hero: "Hero banner",
  homepage: "Homepage sections",
  content: "Homepage content",
  popup: "Pop-up offer",
  coupons: "Coupons",
  links: "Social media & payments",
  alerts: "Telegram",
  delivery: "Delivery charges",
  maintenance: "Maintenance mode",
  access: "Staff access",
  connect: "Connect AI",
  listings: "AI listings",
  backup: "Backup",
  reports: "Reports",
  trash: "Trash",
};

/* The "Listing & search" section's four fields, as the product submit
   handlers read them. A form that never rendered the section (nothing is
   named "description" anywhere else in it) reads as untouched rather than as
   "clear everything". */
function readListingFields(form: FormData) {
  if (!form.has("description")) return null;
  return {
    description: String(form.get("description") ?? "").trim(),
    seoTitle: String(form.get("seoTitle") ?? "").trim(),
    seoDescription: String(form.get("seoDescription") ?? "").trim(),
    tags: parseTagInput(String(form.get("tags") ?? "")),
  };
}

const workflowCopy: Record<Workflow, { title: string; description: string }> = {
  receive: {
    title: "Receive stock",
    description: "",
  },
  po_receive: {
    title: "Receive PO",
    description: "",
  },
  adjust: {
    title: "Adjust stock",
    description: "",
  },
  damage: {
    title: "Damage",
    description: "",
  },
  dispose: {
    title: "Dispose",
    description: "",
  },
  return: {
    title: "Return",
    description: "",
  },
  product: {
    title: "New product",
    description: "",
  },
  product_edit: {
    title: "Edit product",
    description: "",
  },
  variant_edit: {
    title: "Edit variant",
    description: "",
  },
  variant_add: {
    title: "Add variant",
    description: "",
  },
  category: {
    title: "Category",
    description: "",
  },
  supplier: {
    title: "Add vendor",
    description: "",
  },
  supplier_edit: {
    title: "Edit vendor",
    description: "",
  },
  purchase_order: {
    title: "Purchase order",
    description: "",
  },
  customer: {
    title: "Customer",
    description: "",
  },
  customer_edit: {
    title: "Edit customer",
    description: "",
  },
  sale: {
    title: "Sale",
    description: "",
  },
};

function paymentLabel(method: string) {
  if (method === "cash_on_delivery") return "Cash";
  if (method === "bkash") return "bKash";
  if (method === "nagad") return "Nagad";
  if (method === "card") return "Card";
  if (method === "due") return "Due";
  return method;
}

function recordedPaymentMethod(method: string | null) {
  const value = method?.trim();
  return value ? paymentLabel(value) : "Not recorded";
}

function recordedPaymentStatus(status: string | null) {
  const value = status?.trim();
  return value ? value.replaceAll("_", " ") : "Not recorded";
}

function money(value: number) {
  return new Intl.NumberFormat("en-BD", {
    style: "currency",
    currency: "BDT",
    maximumFractionDigits: 0,
  }).format(value);
}

/* Cart-style line amounts stay bare digits; only totals carry BDT. */
function amountText(value: number) {
  return money(value).replace(/^BDT\s?/, "");
}

function matchesProductSearch(
  search: string,
  ...values: Array<string | number | null | undefined>
) {
  const query = search.trim().toLowerCase();
  return (
    !query ||
    values.some((value) => String(value ?? "").toLowerCase().includes(query))
  );
}

const SALE_UNITS = productUnitOptions;

function normalizeSaleUnit(value?: string | null) {
  const raw = (value ?? "").trim().toLowerCase();
  if (!raw) return "";
  if (raw === "liter" || raw === "litre" || raw === "l") return "ltr";
  if (raw === "gram" || raw === "gm" || raw === "grams") return "g";
  if (raw === "kilogram" || raw === "kilo") return "kg";
  if (raw === "milliliter" || raw === "millilitre") return "ml";
  if ((SALE_UNITS as readonly string[]).includes(raw)) return raw;
  return "";
}

const productUnitLabels: Record<string, string> = {
  kg: "Kilogram (kg)",
  g: "Gram (gm)",
  ltr: "Litre (ltr)",
  ml: "Millilitre (ml)",
  piece: "Piece",
  dozen: "Dozen",
  pack: "Pack",
  bag: "Bag",
  bottle: "Bottle",
  box: "Box",
  carton: "Carton",
  sachet: "Sachet",
  jar: "Jar",
  can: "Can",
};

function quantityUnitLabel(value?: string | null) {
  const unit = normalizeSaleUnit(value) || (value ?? "piece");
  if (unit === "g") return "gm";
  return unit;
}

function quantityUnitsFor(baseUnit?: string | null) {
  const unit = normalizeSaleUnit(baseUnit) || (baseUnit ?? "piece");
  if (unit === "kg" || unit === "g") return ["kg", "g"];
  if (unit === "ltr" || unit === "ml") return ["ltr", "ml"];
  if (unit === "piece" || unit === "dozen") return ["piece", "dozen"];
  return [unit];
}

function quantityUnitFactor(unit: string) {
  const normalized = normalizeSaleUnit(unit) || unit;
  if (normalized === "kg" || normalized === "ltr") return 1000;
  if (normalized === "dozen") return 12;
  return 1;
}

function quantityUnitFamily(unit: string) {
  const normalized = normalizeSaleUnit(unit) || unit;
  if (normalized === "kg" || normalized === "g") return "weight";
  if (normalized === "ltr" || normalized === "ml") return "volume";
  if (normalized === "piece" || normalized === "dozen") return "count";
  return normalized;
}

function convertQuantity(value: number, fromUnit: string, toUnit: string) {
  const from = normalizeSaleUnit(fromUnit) || fromUnit;
  const to = normalizeSaleUnit(toUnit) || toUnit;
  if (quantityUnitFamily(from) !== quantityUnitFamily(to)) {
    throw new Error(
      `${quantityUnitLabel(from)} cannot be converted to ${quantityUnitLabel(to)}.`,
    );
  }
  const converted = value * (quantityUnitFactor(from) / quantityUnitFactor(to));
  /* Every inventory quantity column is numeric(14,3). Keep the value used for
     validation, pricing, and RPC submission identical to what Postgres stores;
     otherwise a value such as one piece (0.083333 dozen) can be inserted as
     0.083 and then rejected by the reservation comparison. */
  const stored = Math.round((converted + Number.EPSILON) * 1_000) / 1_000;
  if (from === "dozen" && to === "piece") {
    const nearestPiece = Math.round(stored);
    if (Math.abs(stored - nearestPiece) <= 0.006) return nearestPiece;
  }
  return stored;
}

function convertQuantityInput(value: string, fromUnit: string, toUnit: string) {
  if (!value.trim()) return value;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return value;
  try {
    return String(convertQuantity(parsed, fromUnit, toUnit));
  } catch {
    return value;
  }
}

/* How far one tap of the +/- buttons moves a quantity. Grams and millilitres
   arrive by the hundred in a grocery delivery, so stepping them singly would
   be useless; every other unit moves by one of itself. Same reasoning as the
   shopper cart in lib/quantity-units.ts, in this file's unit vocabulary. */
function quantityStepFor(unit: string) {
  const normalized = normalizeSaleUnit(unit) || unit;
  return normalized === "g" || normalized === "ml" ? 100 : 1;
}

/* Steps a typed quantity, holding it to the numeric(14,3) the stock columns
   store so a stepped value never lands somewhere Postgres would round away.
   A blank or unreadable field counts as zero, which is what staff mean when
   they tap + on a line they have not filled in yet. */
function stepQuantityInput(value: string, unit: string, direction: -1 | 1) {
  const parsed = Number(value.trim());
  const current = Number.isFinite(parsed) ? parsed : 0;
  const next = Math.max(0, current + direction * quantityStepFor(unit));
  return String(Math.round((next + Number.EPSILON) * 1_000) / 1_000);
}

type SortDir = "asc" | "desc";
const DEFAULT_PAGE_SIZE = 10;
const PAGE_SIZE_OPTIONS = [10, 25, 50] as const;

function compareSortValues(
  left: string | number | boolean | null | undefined,
  right: string | number | boolean | null | undefined,
  dir: SortDir,
) {
  const emptyLeft = left == null || left === "";
  const emptyRight = right == null || right === "";
  if (emptyLeft && emptyRight) return 0;
  if (emptyLeft) return 1;
  if (emptyRight) return -1;

  let result = 0;
  if (typeof left === "number" && typeof right === "number") {
    result = left - right;
  } else if (typeof left === "boolean" && typeof right === "boolean") {
    result = Number(left) - Number(right);
  } else {
    result = String(left).localeCompare(String(right), undefined, {
      numeric: true,
      sensitivity: "base",
    });
  }
  return dir === "asc" ? result : -result;
}

function visiblePageNumbers(page: number, totalPages: number) {
  if (totalPages <= 5) {
    return Array.from({ length: totalPages }, (_, index) => index + 1);
  }
  if (page <= 3) return [1, 2, 3, 4, 5];
  if (page >= totalPages - 2) {
    return [
      totalPages - 4,
      totalPages - 3,
      totalPages - 2,
      totalPages - 1,
      totalPages,
    ];
  }
  return [page - 2, page - 1, page, page + 1, page + 2];
}

type SortAccessors<T> = Record<
  string,
  (item: T) => string | number | boolean | null | undefined
>;

function useSortedPage<T>(
  items: T[],
  accessors: SortAccessors<T>,
  defaultKey: string,
  resetKey: string,
  defaultDir: SortDir = "asc",
  defaultPageSize = DEFAULT_PAGE_SIZE,
) {
  const [sortKey, setSortKey] = useState(defaultKey);
  const [sortDir, setSortDir] = useState<SortDir>(defaultDir);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(defaultPageSize);

  /* Filters or page size changing invalidates the current page number. This
     adjusts state during render (the sanctioned pattern) instead of in an
     effect, so there is no flash of the stale page. */
  const [prevPageReset, setPrevPageReset] = useState({ resetKey, pageSize });
  if (prevPageReset.resetKey !== resetKey || prevPageReset.pageSize !== pageSize) {
    setPrevPageReset({ resetKey, pageSize });
    setPage(1);
  }

  const sorted = useMemo(() => {
    const read = accessors[sortKey] ?? accessors[defaultKey];
    const next = [...items];
    if (!read) return next;
    next.sort((a, b) => compareSortValues(read(a), read(b), sortDir));
    return next;
  }, [accessors, defaultKey, items, sortDir, sortKey]);

  const total = sorted.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize) || 1);
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * pageSize;
    return sorted.slice(start, start + pageSize);
  }, [pageSize, safePage, sorted]);

  const toggleSort = useCallback(
    (key: string) => {
      if (key === sortKey) {
        setSortDir((current) => (current === "asc" ? "desc" : "asc"));
      } else {
        setSortKey(key);
        setSortDir("asc");
      }
      setPage(1);
    },
    [sortKey],
  );

  const setSort = useCallback((key: string, dir: SortDir) => {
    setSortKey(key);
    setSortDir(dir);
    setPage(1);
  }, []);

  const changePageSize = useCallback((size: number) => {
    setPageSize(size);
    setPage(1);
  }, []);

  return {
    pageItems,
    sortKey,
    sortDir,
    toggleSort,
    setSort,
    page: safePage,
    setPage,
    totalPages,
    pageSize,
    changePageSize,
    total,
    from: total ? (safePage - 1) * pageSize + 1 : 0,
    to: Math.min(safePage * pageSize, total),
  };
}

const NOTHING_SELECTED: ReadonlySet<string> = new Set();

type RowSelection = {
  /* Ids in list order, already intersected with what is on screen. */
  ids: string[];
  count: number;
  /* Every row the current search and filter match, not just the page. */
  total: number;
  isSelected: (id: string) => boolean;
  toggle: (id: string) => void;
  /* Set several ids at once — the parent-product checkbox in the grouped
     products table selects or clears all of its variants together. */
  setMany: (ids: string[], on: boolean) => void;
  togglePage: () => void;
  selectAll: () => void;
  clear: () => void;
  pageAllSelected: boolean;
  pageSomeSelected: boolean;
};

/* Row selection for every list in the panel. Ids rather than row positions, so
   a selection survives sorting and paging; cleared whenever the section,
   search, or filter changes, so a bulk action can never reach a row the
   operator has since navigated away from. Rows that leave the list — deleted,
   or filtered out — drop out of the count too, because a count that keeps
   promising rows no action can touch is worse than no count. */
function useRowSelection<T>(
  allItems: T[],
  pageItems: T[],
  getId: (item: T) => string,
  resetKey: string,
): RowSelection {
  const [selected, setSelected] = useState<ReadonlySet<string>>(NOTHING_SELECTED);

  const [prevReset, setPrevReset] = useState(resetKey);
  if (prevReset !== resetKey) {
    setPrevReset(resetKey);
    setSelected(NOTHING_SELECTED);
  }

  const ids = allItems.map(getId).filter((id) => selected.has(id));
  const pageIds = pageItems.map(getId);
  const pageSelected = pageIds.filter((id) => selected.has(id)).length;

  const toggle = useCallback((id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }, []);

  const clear = useCallback(() => setSelected(NOTHING_SELECTED), []);

  const setMany = useCallback((memberIds: string[], on: boolean) => {
    setSelected((current) => {
      const next = new Set(current);
      for (const id of memberIds) {
        if (on) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  return {
    ids,
    count: ids.length,
    total: allItems.length,
    isSelected: (id) => selected.has(id),
    toggle,
    setMany,
    /* The header checkbox works on the page in view, the way a spreadsheet
       header does; taking everything behind the filter is the separate,
       explicit action offered in the bulk bar. */
    togglePage: () =>
      setSelected((current) => {
        const next = new Set(current);
        if (pageIds.every((id) => current.has(id))) {
          for (const id of pageIds) next.delete(id);
        } else {
          for (const id of pageIds) next.add(id);
        }
        return next;
      }),
    selectAll: () => setSelected(new Set(allItems.map(getId))),
    clear,
    pageAllSelected: pageIds.length > 0 && pageSelected === pageIds.length,
    pageSomeSelected: pageSelected > 0,
  };
}

/* Indeterminate is a DOM property with no attribute behind it, so the header
   checkbox has to be told about the half-selected page imperatively. */
function SelectCheckbox({
  checked,
  indeterminate = false,
  onChange,
  label,
  disabled = false,
}: {
  checked: boolean;
  indeterminate?: boolean;
  onChange: () => void;
  label: string;
  disabled?: boolean;
}) {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate;
  }, [indeterminate]);

  return (
    <input
      ref={ref}
      type="checkbox"
      className="row-select"
      checked={checked}
      disabled={disabled}
      onChange={onChange}
      onClick={(event) => event.stopPropagation()}
      aria-label={label}
    />
  );
}

function SelectAllTh({
  selection,
  noun,
}: {
  selection: RowSelection;
  noun: string;
}) {
  return (
    <th className="th-select">
      <SelectCheckbox
        checked={selection.pageAllSelected}
        indeterminate={selection.pageSomeSelected && !selection.pageAllSelected}
        onChange={selection.togglePage}
        label={`Select every ${noun} on this page`}
      />
    </th>
  );
}

function SelectTd({
  selection,
  id,
  label,
  stopClick = false,
}: {
  selection: RowSelection;
  id: string;
  label: string;
  /* Set on tables whose <tr> is itself clickable: without it, ticking a row
     also fires the row's own handler and opens a dialog over the list. */
  stopClick?: boolean;
}) {
  return (
    <td
      className="td-select"
      onClick={stopClick ? (event) => event.stopPropagation() : undefined}
    >
      <SelectCheckbox
        checked={selection.isSelected(id)}
        onChange={() => selection.toggle(id)}
        label={`Select ${label}`}
      />
    </td>
  );
}

/* Sits above the list and only while something is selected, so the ordinary
   view stays exactly as it was. Every action it offers acts on
   selection.ids. */
function BulkBar({
  selection,
  noun,
  children,
}: {
  selection: RowSelection;
  noun: string;
  children?: ReactNode;
}) {
  if (!selection.count) return null;

  return (
    <div className="bulk-bar" role="region" aria-label="Bulk actions">
      <span className="bulk-bar-count">
        <strong>{selection.count}</strong> {selection.count === 1 ? noun : `${noun}s`} selected
      </span>
      {selection.count < selection.total ? (
        <button type="button" className="bulk-bar-link" onClick={selection.selectAll}>
          Select all {selection.total}
        </button>
      ) : null}
      <div className="bulk-bar-actions">{children}</div>
      <button
        type="button"
        className="bulk-bar-clear"
        onClick={selection.clear}
        aria-label="Clear selection"
      >
        <X size={14} />
      </button>
    </div>
  );
}

/* Every bulk number field works the same way: leave it alone, set it, or move
   it by an amount or a percentage. "Set" is the one that ignores the current
   value, which is why it is the default a field starts on. */
type BulkNumberMode =
  | "none"
  | "set"
  | "increase"
  | "decrease"
  | "increase_percent"
  | "decrease_percent";

type BulkNumberChange = { mode: BulkNumberMode; value: string };

const NO_CHANGE: BulkNumberChange = { mode: "none", value: "" };

const RATE_MODE_OPTIONS: Array<{ value: BulkNumberMode; label: string }> = [
  { value: "none", label: "Leave unchanged" },
  { value: "set", label: "Set to" },
  { value: "increase", label: "Increase by (BDT)" },
  { value: "decrease", label: "Decrease by (BDT)" },
  { value: "increase_percent", label: "Increase by (%)" },
  { value: "decrease_percent", label: "Decrease by (%)" },
];

const COUNT_MODE_OPTIONS: Array<{ value: BulkNumberMode; label: string }> = [
  { value: "none", label: "Leave unchanged" },
  { value: "set", label: "Set to" },
  { value: "increase", label: "Add" },
  { value: "decrease", label: "Subtract" },
];

function applyBulkNumber(
  current: number,
  change: BulkNumberChange,
  round: (value: number) => number,
) {
  if (!bulkNumberActive(change)) return current;
  const amount = Number(change.value);

  const next =
    change.mode === "set"
      ? amount
      : change.mode === "increase"
        ? current + amount
        : change.mode === "decrease"
          ? current - amount
          : change.mode === "increase_percent"
            ? current * (1 + amount / 100)
            : current * (1 - amount / 100);

  /* Nothing here can legitimately go negative — a rate, a reorder point, and a
     shelf count are all floors at zero — so a percentage cut deeper than 100%
     lands on zero rather than on a number the database would reject. */
  return Math.max(0, round(next));
}

/* Blocked site data makes storage throw; the rail preference is cosmetic and
   must never take the workspace down with it. */
const sidebarPreferenceKey = "adhel-staff-sidebar";

function readSidebarPreference() {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(sidebarPreferenceKey);
  } catch {
    return null;
  }
}

function writeSidebarPreference(value: string) {
  try {
    window.localStorage.setItem(sidebarPreferenceKey, value);
  } catch {
    /* The rail simply reverts to its default on the next visit. */
  }
}

const roundMoney = (value: number) => Math.round(value * 100) / 100;
const roundWhole = (value: number) => Math.round(value);
/* Stock is stored to three decimals, so weighed goods keep their fractional
   balance instead of snapping to the nearest whole kg. */
const roundQuantity = (value: number) =>
  Math.round((value + Number.EPSILON) * 1_000) / 1_000;

/* A change is only worth sending if the field was touched and the typed value
   parses; an empty box next to "Set to" is an unfinished thought, not an
   instruction to set the rate to zero. */
function bulkNumberActive(change: BulkNumberChange) {
  return change.mode !== "none" && change.value.trim() !== "" &&
    Number.isFinite(Number(change.value));
}

type ProductBulkEdit = {
  price: BulkNumberChange;
  unitCost: BulkNumberChange;
  reorder: BulkNumberChange;
  stock: BulkNumberChange;
  /* An empty string means "leave the category alone". */
  categoryId: string;
  publish: "none" | "publish" | "hide";
};

function bulkEditTargets(item: InventoryItem, edit: ProductBulkEdit) {
  return {
    price: applyBulkNumber(item.price, edit.price, roundMoney),
    unitCost: applyBulkNumber(item.unitCost, edit.unitCost, roundMoney),
    reorder: applyBulkNumber(item.reorder, edit.reorder, roundWhole),
    onHand: applyBulkNumber(item.onHand, edit.stock, roundQuantity),
  };
}

/* Bulk product edit. Each field is independent and starts on "leave
   unchanged", so the dialog only ever sends what was actually filled in, and a
   preview of the first few rows shows the arithmetic before it is committed —
   a percentage applied to a hundred products is not something to find out
   about afterwards. */
function ProductBulkDialog({
  items,
  categoryOptions,
  processing,
  onApply,
  onClose,
}: {
  items: InventoryItem[];
  categoryOptions: CategoryOption[];
  processing: boolean;
  onApply: (edit: ProductBulkEdit) => void;
  onClose: () => void;
}) {
  const [edit, setEdit] = useState<ProductBulkEdit>({
    price: NO_CHANGE,
    unitCost: NO_CHANGE,
    reorder: NO_CHANGE,
    stock: NO_CHANGE,
    categoryId: "",
    publish: "none",
  });

  const patch = (next: Partial<ProductBulkEdit>) =>
    setEdit((current) => ({ ...current, ...next }));

  const numberField = (
    key: "price" | "unitCost" | "reorder" | "stock",
    label: string,
    options: Array<{ value: BulkNumberMode; label: string }>,
    hint: string,
  ) => (
    <div className="bulk-field">
      <span className="bulk-field-label">{label}</span>
      <div className="bulk-field-row">
        <select
          value={edit[key].mode}
          aria-label={`${label} change`}
          onChange={(event) =>
            patch({
              [key]: {
                mode: event.target.value as BulkNumberMode,
                value: edit[key].value,
              },
            } as Partial<ProductBulkEdit>)
          }
        >
          {options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <input
          type="number"
          min="0"
          step={key === "reorder" || key === "stock" ? "1" : "0.01"}
          inputMode="decimal"
          placeholder="0"
          aria-label={`${label} amount`}
          disabled={edit[key].mode === "none"}
          value={edit[key].value}
          onChange={(event) =>
            patch({
              [key]: { mode: edit[key].mode, value: event.target.value },
            } as Partial<ProductBulkEdit>)
          }
        />
      </div>
      <small>{hint}</small>
    </div>
  );

  const changesSomething =
    bulkNumberActive(edit.price) ||
    bulkNumberActive(edit.unitCost) ||
    bulkNumberActive(edit.reorder) ||
    bulkNumberActive(edit.stock) ||
    edit.categoryId !== "" ||
    edit.publish !== "none";

  const preview = items.slice(0, 5);

  useEscapeToClose(onClose);

  return (
    <div className="admin-modal-layer">
      <button
        className="admin-modal-backdrop"
        type="button"
        onClick={onClose}
        aria-label="Close bulk edit"
      />
      <div
        className="admin-modal workflow-modal workflow-modal-lg"
        role="dialog"
        aria-modal="true"
        aria-labelledby="bulk-edit-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close bulk edit">
          <X size={20} />
        </button>
        <div className="modal-heading">
          <span className="modal-icon" aria-hidden="true"><SlidersHorizontal size={20} /></span>
          <div>
            <h2 id="bulk-edit-title">Edit {items.length} {items.length === 1 ? "product" : "products"}</h2>
          </div>
        </div>

        <div className="workflow-form-body bulk-workflow-body">
        <div className="bulk-field-grid">
          {numberField("price", "Sell rate", RATE_MODE_OPTIONS, "What customers pay.")}
          {numberField(
            "unitCost",
            "Buy rate",
            RATE_MODE_OPTIONS,
            "Corrects the stored cost. Past orders keep the cost they were booked at.",
          )}
          {numberField(
            "stock",
            "Stock on hand",
            COUNT_MODE_OPTIONS,
            "Posts an adjustment per product; reserved and damaged units are untouched.",
          )}
          {numberField("reorder", "Reorder point", COUNT_MODE_OPTIONS, "At or below this, the item counts as Needs reorder.")}

          <div className="bulk-field">
            <span className="bulk-field-label">Category</span>
            <select
              value={edit.categoryId}
              aria-label="Category change"
              onChange={(event) => patch({ categoryId: event.target.value })}
            >
              <option value="">Leave unchanged</option>
              {categoryOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  Move to {option.name}
                </option>
              ))}
            </select>
            <small>Moves every selected product into one category.</small>
          </div>

          <div className="bulk-field">
            <span className="bulk-field-label">Website</span>
            <select
              value={edit.publish}
              aria-label="Website visibility change"
              onChange={(event) =>
                patch({ publish: event.target.value as ProductBulkEdit["publish"] })
              }
            >
              <option value="none">Leave unchanged</option>
              <option value="publish">Publish to the website</option>
              <option value="hide">Hide from the website</option>
            </select>
            <small>Hiding keeps the product and its history; it only leaves the shop.</small>
          </div>
        </div>

        {changesSomething ? (
          <div className="bulk-preview">
            <strong>Preview</strong>
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Buy rate</th>
                  <th>Sell rate</th>
                  <th>Stock</th>
                  <th>Reorder</th>
                </tr>
              </thead>
              <tbody>
                {preview.map((item) => {
                  const next = bulkEditTargets(item, edit);
                  const cell = (
                    from: number,
                    to: number,
                    format: (value: number) => string,
                  ) =>
                    from === to ? (
                      <span className="bulk-same">{format(from)}</span>
                    ) : (
                      <>
                        <span className="bulk-from">{format(from)}</span>
                        <span className="bulk-to">{format(to)}</span>
                      </>
                    );
                  return (
                    <tr key={item.id}>
                      <td><div><strong>{item.product}</strong><small>{item.variant}</small></div></td>
                      <td>{cell(item.unitCost, next.unitCost, money)}</td>
                      <td>{cell(item.price, next.price, money)}</td>
                      <td>{cell(item.onHand, next.onHand, String)}</td>
                      <td>{cell(item.reorder, next.reorder, String)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {items.length > preview.length ? (
              <small>
                and {items.length - preview.length} more, changed the same way.
              </small>
            ) : null}
          </div>
        ) : (
          <p className="bulk-empty-note">
            Nothing is set to change yet. Pick a field above.
          </p>
        )}
        </div>

        <div className="workflow-form-footer">
          <button type="button" className="modal-secondary" onClick={onClose} disabled={processing}>
            Cancel
          </button>
          <button
            type="button"
            className="admin-primary-button modal-primary"
            disabled={processing || !changesSomething}
            onClick={() => onApply(edit)}
          >
            {processing
              ? "Applying…"
              : `Apply to ${items.length} ${items.length === 1 ? "product" : "products"}`}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ListSortBar used to give the card lists a sort dropdown. Every list is now a
   table with sortable headers, so the dropdown has no reason to exist. */

const inventorySortAccessors: SortAccessors<InventoryItem> = {
  product: (item) => item.product,
  sku: (item) => item.sku,
  onHand: (item) => item.onHand,
  reserved: (item) => item.reserved,
  damaged: (item) => item.damaged,
  available: (item) => item.available,
  status: (item) =>
    item.available <= 0 ? 2 : item.available <= item.reorder ? 1 : 0,
  category: (item) => item.category,
  brand: (item) => item.brand,
  unitCost: (item) => item.unitCost,
  price: (item) => item.price,
  /* No buy rate means an unknown profit, not a free one; null sorts last. */
  profit: (item) => (hasKnownCost(item) ? item.price - item.unitCost : null),
  margin: (item) => marginPercentOf(item),
  potential: (item) =>
    hasKnownCost(item) ? (item.price - item.unitCost) * item.onHand : null,
  reorder: (item) => item.reorder,
  published: (item) => (item.published ? 1 : 0),
};

/* One row per product in the products table; variants nest underneath. The
   aggregates exist so the parent row can sort and read like a summary. */
/* Margin readout shared by the Products list and the pricing report: an
   unknown buy rate is a dash plus a "No cost" badge (never 100%), and a sell
   rate below the buy rate gets a red "Loss" badge. */
function MarginReadout({ price, cost }: { price: number; cost: number }) {
  const state = marginState(price, cost);
  if (state === "unknown") {
    return (
      <>
        {"\u2014"}{" "}
        {cost > 0 ? null : (
          <span
            className="cost-badge cost-badge-missing"
            title="No buy rate recorded, so margin and profit are unknown"
          >
            No cost
          </span>
        )}
      </>
    );
  }
  const pct = Math.round(((price - cost) / price) * 100);
  return (
    <>
      {pct}%
      {state === "negative" ? (
        <>
          {" "}
          <span
            className="cost-badge cost-badge-loss"
            title="Loss: the sell rate is below the buy rate"
          >
            Loss
          </span>
        </>
      ) : null}
    </>
  );
}

type ProductGroupRow = {
  productId: string;
  product: string;
  brand: string;
  category: string;
  supplierName: string;
  imageUrl: string;
  published: boolean;
  variants: InventoryItem[];
  minPrice: number;
  maxPrice: number;
  minCost: number;
  maxCost: number;
  /* Best margin percent across variants with a known buy rate; null when
     none of them has one. */
  bestMargin: number | null;
  totalAvailable: number;
  anyLow: boolean;
  anyOut: boolean;
};

const productGroupSortAccessors: SortAccessors<ProductGroupRow> = {
  product: (group) => group.product,
  sku: (group) => group.variants[0]?.sku ?? "",
  category: (group) => group.category,
  brand: (group) => group.brand,
  unitCost: (group) => group.minCost,
  price: (group) => group.minPrice,
  margin: (group) => group.bestMargin,
  available: (group) => group.totalAvailable,
  status: (group) => (group.anyOut ? 2 : group.anyLow ? 1 : 0),
  published: (group) => (group.published ? 1 : 0),
};

const customerSortAccessors: SortAccessors<CustomerRecord> = {
  name: (item) => item.name,
  phone: (item) => item.phone ?? "",
  address: (item) => item.address,
  orders: (item) => item.orders,
  items: (item) => item.items,
  totalSpent: (item) => item.totalSpent,
  due: (item) => item.due,
  lastOrder: (item) => item.lastOrderIso,
};

const orderSortAccessors: SortAccessors<AdminOrder> = {
  orderNumber: (item) => item.orderNumber,
  customer: (item) => item.customer,
  placedAt: (item) => item.placedIso,
  items: (item) => item.items,
  payment: (item) => item.paymentMethod ?? "",
  total: (item) => item.total,
  status: (item) => item.status,
};

const monthlySortAccessors: SortAccessors<MonthlyRow> = {
  month: (item) => item.month,
  orders: (item) => item.orders,
  revenue: (item) => item.revenue,
  profit: (item) => item.profit,
  margin: (item) => (item.revenue > 0 ? item.profit / item.revenue : 0),
  purchases: (item) => item.purchases,
};

const staffSortAccessors: SortAccessors<StaffProfile> = {
  name: (item) => item.fullName,
  phone: (item) => item.phone,
  role: (item) => item.role,
  status: (item) => (item.active ? 1 : 0),
  /* joinedAt is a display label; sort on the instant it names. */
  joined: (item) => Date.parse(item.joinedAt) || 0,
};

const supplierSortAccessors: SortAccessors<Supplier> = {
  name: (item) => item.name,
  contact: (item) => item.contact,
  products: (item) => item.products,
  purchased: (item) => item.purchased,
  status: (item) => (item.active ? 1 : 0),
};

const returnSortAccessors: SortAccessors<ReturnRecord> = {
  number: (item) => item.number,
  item: (item) => item.item,
  source: (item) => item.source,
  quantity: (item) => item.quantity,
  disposition: (item) => item.disposition,
  status: (item) => item.status,
};

const purchaseOrderSortAccessors: SortAccessors<PurchaseOrder> = {
  number: (item) => item.number,
  supplier: (item) => item.supplier,
  /* The ISO date, not the "12 Aug" label — labels sort alphabetically. */
  expected: (item) => item.expectedAt,
  items: (item) => item.items,
  total: (item) => item.total,
  status: (item) => item.status,
};

const purchaseLineSortAccessors: SortAccessors<PurchaseLine> = {
  date: (item) => item.createdAt,
  order: (item) => item.orderNumber,
  supplier: (item) => item.supplier,
  product: (item) => item.label,
  received: (item) => item.received,
  unitCost: (item) => item.unitCost,
  total: (item) => item.total,
  status: (item) => item.status,
};

const movementSortAccessors: SortAccessors<StockMovement> = {
  /* Sort on what the column shows, so Corrections group together. */
  type: (item) => movementDisplayLabel(item).label,
  item: (item) => item.item,
  reference: (item) => item.reference,
  quantity: (item) => item.quantity,
  /* Sort on the raw timestamp, not the localized label, or "3:05 PM" orders
     ahead of "11:40 AM" as a string. */
  time: (item) => item.occurredAt,
};

function SortableTh({
  label,
  column,
  sortKey,
  sortDir,
  onSort,
  align = "left",
}: {
  label: string;
  column: string;
  sortKey: string;
  sortDir: SortDir;
  onSort: (column: string) => void;
  align?: "left" | "right";
}) {
  const active = sortKey === column;
  return (
    <th className={align === "right" ? "th-right" : undefined}>
      <button
        type="button"
        className={`th-sort${active ? " is-active" : ""}`}
        onClick={() => onSort(column)}
        aria-label={`Sort by ${label}${active ? `, ${sortDir === "asc" ? "ascending" : "descending"}` : ""}`}
      >
        <span>{label}</span>
        {active ? (
          sortDir === "asc" ? (
            <ArrowUp size={13} aria-hidden="true" />
          ) : (
            <ArrowDown size={13} aria-hidden="true" />
          )
        ) : (
          <ArrowUpDown size={13} aria-hidden="true" />
        )}
      </button>
    </th>
  );
}

function TablePagination({
  page,
  totalPages,
  total,
  from,
  to,
  pageSize,
  onPage,
  onPageSize,
  label = "rows",
}: {
  page: number;
  totalPages: number;
  total: number;
  from: number;
  to: number;
  pageSize: number;
  onPage: (page: number) => void;
  onPageSize: (size: number) => void;
  label?: string;
}) {
  if (total === 0) return null;
  const pages = visiblePageNumbers(page, totalPages);

  return (
    <div className="table-pagination" role="navigation" aria-label="Pagination">
      <div className="table-pagination-meta">
        <span>
          <strong>{from}</strong>–<strong>{to}</strong> / <strong>{total}</strong>{" "}
          {label}
        </span>
        <label className="page-size-select">
          <span>Per page</span>
          <select
            value={pageSize}
            onChange={(event) => onPageSize(Number(event.target.value))}
            aria-label="Rows per page"
          >
            {PAGE_SIZE_OPTIONS.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="table-pagination-controls">
        <button
          type="button"
          className="page-nav"
          disabled={page <= 1}
          onClick={() => onPage(page - 1)}
          aria-label="Previous page"
        >
          <ChevronLeft size={16} />
          <span>Previous</span>
        </button>
        <div className="page-numbers">
          {pages.map((entry) => (
            <button
              key={entry}
              type="button"
              className={`page-number${entry === page ? " is-active" : ""}`}
              onClick={() => onPage(entry)}
              aria-label={`Page ${entry}`}
              aria-current={entry === page ? "page" : undefined}
            >
              {entry}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="page-nav"
          disabled={page >= totalPages}
          onClick={() => onPage(page + 1)}
          aria-label="Next page"
        >
          <span>Next</span>
          <ChevronRight size={16} />
        </button>
      </div>
    </div>
  );
}

function monthLabel(month: string) {
  return new Intl.DateTimeFormat("en-BD", {
    month: "long",
    year: "numeric",
  }).format(new Date(`${month}-01T00:00:00`));
}

function statusClass(value: string) {
  /* Database statuses arrive snake_cased (pending_payment); the pill classes are
     kebab-cased, so both separators have to collapse to the same hyphen. */
  return value.toLowerCase().replaceAll(" ", "-").replaceAll("_", "-");
}

/* Two customers can legitimately share a display name, so the database id is
   the only stable row identity; only order-derived contacts fall back to it. */
function customerKey(customer: CustomerRecord) {
  return customer.id ?? `name:${customer.name.toLowerCase()}`;
}

function initials(value: string) {
  return value
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function roleLabel(role: StaffProfile["role"]) {
  if (role === "admin") return "Administrator";
  if (role === "manager") return "Manager";
  return "Staff";
}

/* The code a printed label carries: the variant's recorded barcode when one
   exists, otherwise the SKU (the dash is the workspace's empty placeholder). */
function labelCodeFor(item: InventoryItem): string {
  const barcode = item.barcode.trim();
  return barcode && barcode !== "—" ? barcode : item.sku;
}

/* The human-readable digits under the bars, spaced the way retail packs
   print them: EAN-13 as 1-6-6 ("8 889779 150138"), UPC-A as 1-5-5-1,
   EAN-8 as 4-4. Anything else (a SKU) prints as-is. */
function formatLabelDigits(code: string): string {
  if (/^\d{13}$/.test(code)) {
    return `${code[0]} ${code.slice(1, 7)} ${code.slice(7)}`;
  }
  if (/^\d{12}$/.test(code)) {
    return `${code[0]} ${code.slice(1, 6)} ${code.slice(6, 11)} ${code[11]}`;
  }
  if (/^\d{8}$/.test(code)) {
    return `${code.slice(0, 4)} ${code.slice(4)}`;
  }
  return code;
}

/* Exact-match lookup for scanned codes — a scan must never ring up a
   lookalike the way the fuzzy search box happily suggests one. */
function matchInventoryCode(
  inventory: InventoryItem[],
  code: string,
): InventoryItem | undefined {
  const wanted = code.trim().toUpperCase();
  if (!wanted) return undefined;
  return inventory.find(
    (item) =>
      item.sku.trim().toUpperCase() === wanted ||
      labelCodeFor(item).toUpperCase() === wanted,
  );
}

/* Keystrokes aimed at a field belong to that field; the page-wide scan
   listener only acts when nothing editable holds focus. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

/* Scalable Code 128 rendering. The viewBox is in barcode modules, so the
   label CSS chooses the printed size while bar proportions stay exact; ten
   quiet-zone modules each side are the spec's minimum, not padding taste. */
function Code128Svg({ value }: { value: string }) {
  const encoded = useMemo(() => code128Bars(value), [value]);
  if (!encoded) return null;
  const quiet = 10;
  return (
    <svg
      viewBox={`0 0 ${encoded.width + quiet * 2} 32`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {encoded.bars.map((bar, index) => (
        <rect key={index} x={bar.x + quiet} y={0} width={bar.width} height={32} />
      ))}
    </svg>
  );
}

/* The everyday quick actions, one set of buttons rendered in two homes:
   the top bar on desktop (reachable from any page) and the Overview
   toolbar below the breakpoint, where the top bar has no room. CSS shows
   exactly one of the two. */
function QuickActionButtons({
  canManage,
  onOpen,
}: {
  canManage: boolean;
  onOpen: (workflow: Workflow) => void;
}) {
  return (
    <>
      {canManage ? (
        <button type="button" className="heading-chip" onClick={() => onOpen("product")}>
          <Plus size={14} /> Product
        </button>
      ) : null}
      <button type="button" className="heading-chip" onClick={() => onOpen("customer")}>
        <UserRound size={14} /> Customer
      </button>
      {canManage ? (
        <button type="button" className="heading-chip" onClick={() => onOpen("supplier")}>
          <Truck size={14} /> Vendor
        </button>
      ) : null}
      {canManage ? (
        <button type="button" className="heading-chip" onClick={() => onOpen("purchase_order")}>
          <Plus size={14} /> New PO
        </button>
      ) : null}
      <button type="button" className="admin-primary-button" onClick={() => onOpen("sale")}>
        <ShoppingCart size={15} /> Sale
      </button>
    </>
  );
}

type LabelQueueLine = { variantId: string; count: number };

/* One cart line as published to live_carts: the display fields the phone
   shows (label/quantity/amount/image) plus the raw fields that let the
   portal reopen the draft exactly as it was left. */
type SaleCartLine = {
  variantId: string;
  label: string;
  quantity: string;
  amount: number;
  rawQuantity: string;
  unit: string;
  /* The phone's per-line "+1" button rings this code through scan_events,
     the same path a camera scan takes. */
  sku: string;
  /* Product photo for the phone's cart rows; empty when none. */
  image: string;
  customAmount?: string;
};

/* One edit on its way into the open sale. "add" comes from a scan (local
   gun or phone camera); the rest arrive from the phone's cart controls
   through the scan_events queue. Every op targets a variant, which is
   unique per cart — addSaleItem never creates a second line for one. */
type SaleCartOp =
  | { op: "add"; variantId: string }
  | { op: "step"; variantId: string; delta: 1 | -1 }
  | { op: "remove"; variantId: string }
  | { op: "unit"; variantId: string; unit: string }
  /* Absolute quantity, in the line's current entry unit. */
  | { op: "set"; variantId: string; quantity: number }
  /* Negotiated line total in BDT; null restores the catalog price. */
  | { op: "amount"; variantId: string; amount: number | null };

/* What a scan attempt came to, in the words the portal toasts — reported
   back to the phone so it can stop pretending "sent" means "rang up". */
type ScanFeedback = { ok: boolean; message: string };

/* The product workflows whose variant rows can catch a phone-scanned
   barcode ("Add product" mode on the phone). */
const PRODUCT_WORKFLOWS = [
  "product",
  "product_edit",
  "variant_add",
  "variant_edit",
] as const;

/* A phone scan made in "Add product" mode: the code is destined for the
   open product form's barcode field, not the sale. Malformed → null, and
   the queue row is still consumed. */
function parseRegisterCode(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const raw = payload as Record<string, unknown>;
  if (raw.op !== "register") return null;
  const code = raw.code;
  if (typeof code !== "string") return null;
  const trimmed = code.trim();
  return trimmed && trimmed.length <= 128 ? trimmed : null;
}

/* Validates a scan_events payload into a cart op. Only the phone's edit
   ops pass — "add" stays scan-only so it always goes through the stock
   and published checks in the scan path. Anything malformed is null and
   the row is simply consumed. */
function parseCartOp(payload: unknown): SaleCartOp | null {
  if (typeof payload !== "object" || payload === null) return null;
  const raw = payload as Record<string, unknown>;
  const variantId = raw.variantId;
  if (typeof variantId !== "string" || !variantId || variantId.length > 64) {
    return null;
  }
  if (raw.op === "remove") return { op: "remove", variantId };
  if (raw.op === "step" && (raw.delta === 1 || raw.delta === -1)) {
    return { op: "step", variantId, delta: raw.delta };
  }
  if (
    raw.op === "unit" &&
    typeof raw.unit === "string" &&
    (SALE_UNITS as readonly string[]).includes(raw.unit)
  ) {
    return { op: "unit", variantId, unit: raw.unit };
  }
  if (
    raw.op === "set" &&
    typeof raw.quantity === "number" &&
    Number.isFinite(raw.quantity) &&
    raw.quantity > 0 &&
    raw.quantity <= 1_000_000
  ) {
    return { op: "set", variantId, quantity: raw.quantity };
  }
  if (
    raw.op === "amount" &&
    (raw.amount === null ||
      (typeof raw.amount === "number" &&
        Number.isFinite(raw.amount) &&
        raw.amount >= 0 &&
        raw.amount <= 100_000_000))
  ) {
    return { op: "amount", variantId, amount: raw.amount };
  }
  return null;
}

type SaleCartSnapshot = {
  lines: SaleCartLine[];
  total: number;
};

/* How long an unchanged cart may stay deduped before it is written again
   anyway. Only an actual write moves live_carts.updated_at, and the phone
   treats a cart whose updated_at has gone stale as abandoned — deduped
   forever, a sale left open in this tab overnight would still show here
   while the phone refuses it. The periodic re-send also repairs the row
   after another writer replaced it (the phone's "Complete sale", a backup
   restore) and retries an upsert that failed silently (offline dialog). */
const SALE_CART_RESTAMP_MS = 60_000;

/* What restores into a fresh sale dialog from the saved draft. */
type SaleDraftLine = {
  variantId: string;
  quantity: string;
  unit: string;
  amount?: string;
};

const LABEL_BATCH_LIMIT = 520;

/* One sticker, shared by the dialog preview and the print sheet so what is
   previewed is exactly what prints: the full product name (wrapping, never
   trimmed to "…"), the MRP in taka, the bars, and the digits under them. */
function LabelSticker({ item }: { item: InventoryItem }) {
  return (
    <div className="print-label">
      <span className="print-label-name">
        {item.product} · {item.variant}
      </span>
      <span className="print-label-price">
        MRP {item.price.toLocaleString("en-BD", { maximumFractionDigits: 2 })} Tk
      </span>
      <Code128Svg value={labelCodeFor(item)} />
      <span className="print-label-digits">
        {formatLabelDigits(labelCodeFor(item))}
      </span>
    </div>
  );
}

/* Sticker printing for shelf and product labels. Three layouts cover the
   printers a shop actually has: a 40×25 mm thermal label roll, and two A4
   sticker-paper grids — 65 bigger labels or 90 smaller ones per page. Both
   A4 grids print a dashed border around every label as a cutting guide.
   The browser's print dialog does the printing; the portal only lays the
   labels out. */
function LabelPrintDialog({
  queue,
  inventory,
  onChange,
  onClose,
}: {
  queue: LabelQueueLine[];
  inventory: InventoryItem[];
  onChange: (queue: LabelQueueLine[]) => void;
  onClose: () => void;
}) {
  const [layout, setLayout] = useState<"roll" | "a4" | "a4cut">("a4cut");
  const lines = queue.flatMap((line) => {
    const item = inventory.find((entry) => entry.id === line.variantId);
    return item ? [{ line, item }] : [];
  });
  const totalLabels = lines.reduce((sum, entry) => sum + entry.line.count, 0);
  const overLimit = totalLabels > LABEL_BATCH_LIMIT;
  const labelsPerPage = layout === "a4" ? 65 : 90;
  const pageCount = Math.ceil(totalLabels / labelsPerPage);

  const addVariant = (variantId: string) => {
    onChange(
      queue.some((line) => line.variantId === variantId)
        ? queue.map((line) =>
            line.variantId === variantId
              ? { ...line, count: line.count + 1 }
              : line,
          )
        : [...queue, { variantId, count: 1 }],
    );
  };
  const setCount = (variantId: string, count: number) => {
    onChange(
      queue.map((line) =>
        line.variantId === variantId
          ? {
              ...line,
              count: Math.max(1, Math.min(200, Math.round(count) || 1)),
            }
          : line,
      ),
    );
  };
  const removeVariant = (variantId: string) => {
    onChange(queue.filter((line) => line.variantId !== variantId));
  };

  const labels = lines.flatMap((entry) =>
    Array.from({ length: entry.line.count }, () => entry.item),
  );

  useEscapeToClose(onClose);

  return (
    <div className="admin-modal-layer">
      <button
        className="admin-modal-backdrop"
        type="button"
        onClick={onClose}
        aria-label="Close label printing"
      />
      <div
        className="admin-modal workflow-modal label-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="label-print-title"
      >
        <button
          className="modal-close"
          type="button"
          onClick={onClose}
          aria-label="Close label printing"
        >
          <X size={20} />
        </button>
        <header className="modal-heading">
          <span className="modal-icon">
            <Printer size={20} />
          </span>
          <div className="modal-heading-text">
            <h2 id="label-print-title">Print barcode labels</h2>
            <p>
              Scannable Code 128 stickers — scan them at the counter to ring
              items up.
            </p>
          </div>
        </header>

        <div className="workflow-form-body">
          <ProductPicker
            inventory={inventory}
            name="labelPicker"
            searchToShow
            dropdown
            hideSelected
            onChange={(id) => addVariant(id)}
            onCodeEnter={(code) => {
              const match = matchInventoryCode(inventory, code);
              if (!match) return false;
              addVariant(match.id);
              return true;
            }}
          />

          {lines.length ? (
            <div className="table-scroll">
              <table className="inventory-table">
                <thead>
                  <tr>
                    <th>Product</th>
                    <th>Code</th>
                    <th>Price</th>
                    <th>Labels</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lines.map(({ line, item }) => (
                    <tr key={item.id}>
                      <td>
                        <div>
                          <strong>{item.product}</strong>
                          <small>{item.variant}</small>
                        </div>
                      </td>
                      <td>
                        <code>{labelCodeFor(item)}</code>
                      </td>
                      <td>{money(item.price)}</td>
                      <td>
                        <input
                          className="label-count-input"
                          type="number"
                          min={1}
                          max={200}
                          value={line.count}
                          onChange={(event) =>
                            setCount(item.id, Number(event.target.value))
                          }
                          aria-label={`Labels for ${item.product} ${item.variant}`}
                        />
                      </td>
                      <td>
                        <div className="row-actions">
                          <button
                            type="button"
                            onClick={() => removeVariant(item.id)}
                          >
                            Remove
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <div className="admin-empty-state">
              Search above — or scan a product — to queue its labels.
            </div>
          )}

          <div className="form-grid form-grid-2">
            <label>
              <span className="field-label">Label layout</span>
              <select
                value={layout}
                onChange={(event) => {
                  const value = event.target.value;
                  setLayout(value === "roll" || value === "a4" ? value : "a4cut");
                }}
              >
                <option value="a4cut">
                  A4 sticker paper · 90 small labels, cut lines
                </option>
                <option value="a4">
                  A4 sticker paper · 65 bigger labels, cut lines
                </option>
                <option value="roll">Label roll · 40×25 mm, one per label</option>
              </select>
              {totalLabels ? (
                <small className="label-sheet-note">
                  {layout === "roll"
                    ? `${totalLabels} stickers, one per roll label`
                    : `${totalLabels} labels fill ${pageCount} A4 ${
                        pageCount === 1 ? "page" : "pages"
                      } (${labelsPerPage} per page)`}
                </small>
              ) : null}
            </label>
            {lines[0] ? (
              <div className={`label-preview label-preview-${layout}`}>
                <span className="field-label">Actual size preview</span>
                <LabelSticker item={lines[0].item} />
              </div>
            ) : null}
          </div>
          {overLimit ? (
            <p className="label-limit-note">
              {totalLabels} labels is more than one print run handles well —
              keep a batch under {LABEL_BATCH_LIMIT}.
            </p>
          ) : null}
        </div>

        <div className="workflow-form-footer">
          <button type="button" className="modal-secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            type="button"
            className="admin-primary-button modal-primary"
            disabled={!totalLabels || overLimit}
            onClick={() => window.print()}
          >
            <Printer size={15} /> Print {totalLabels}{" "}
            {totalLabels === 1 ? "label" : "labels"}
          </button>
        </div>

        {createPortal(
          <div
            className={`label-print-sheet label-print-sheet-${layout}`}
            aria-hidden="true"
          >
            <style>
              {layout === "roll"
                ? "@page { size: 40mm 25mm; margin: 0; }"
                : layout === "a4"
                  ? "@page { size: A4; margin: 10.7mm 4.75mm; }"
                  : "@page { size: A4; margin: 13.5mm 9mm; }"}
            </style>
            {labels.map((item, index) => (
              <LabelSticker item={item} key={`${item.id}:${index}`} />
            ))}
          </div>,
          document.body,
        )}
      </div>
    </div>
  );
}

/* The form collects brand images as plain lines — "Name | URL" or just the
   URL — so vendors can be described without a separate upload flow. */
function parseBrandImageLines(text: string): SupplierBrandImage[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .flatMap((line) => {
      const separator = line.indexOf("|");
      const name = separator === -1 ? "" : line.slice(0, separator).trim();
      const url = (separator === -1 ? line : line.slice(separator + 1)).trim();
      return /^https?:\/\//i.test(url) ? [{ name, url }] : [];
    });
}

function brandImagesToLines(images: SupplierBrandImage[]): string {
  return images
    .map((image) => (image.name ? `${image.name} | ${image.url}` : image.url))
    .join("\n");
}

/* The step the primary row button takes. Cash orders skip "paid" because the
   money arrives at the door, so confirming payment before preparing would be a
   step the shop never actually performs. */
function nextOrderStatus(order: AdminOrder): AdminOrder["status"] | null {
  if (order.status === "pending_payment") {
    return order.paymentMethod?.toLowerCase() === "cash_on_delivery"
      ? "processing"
      : "paid";
  }
  if (order.status === "paid") return "processing";
  if (order.status === "processing") return "fulfilled";
  if (order.status === "partially_fulfilled") return "fulfilled";
  return null;
}

/* Exactly the transitions update_order_status allows, so the menu never offers
   a step the database will answer with an error. */
function orderStatusOptions(order: AdminOrder): AdminOrder["status"][] {
  return allowedStaffOrderStatusChanges(order);
}

function orderStatusLabel(status: AdminOrder["status"]) {
  if (status === "draft") return "Draft";
  if (status === "pending_payment") return "Awaiting payment";
  if (status === "paid") return "Paid";
  if (status === "processing") return "Preparing";
  if (status === "partially_fulfilled") return "Partially fulfilled";
  if (status === "fulfilled") return "Fulfilled";
  if (status === "refunded") return "Refunded";
  return "Cancelled";
}

function purchaseOrderActionLabel(status: PurchaseOrder["status"]) {
  if (status === "Draft") return "Confirm";
  if (status === "Submitted") return "Approve";
  if (status === "Approved" || status === "Part received") return "Receive";
  return null;
}

/* Live buy-vs-sell readout shown inside the pricing forms: profit per unit
   and margin, or a loss warning when the sell price is below cost. */
function PricingProfitHint({ buy, sell }: { buy: string; sell: string }) {
  const buyValue = Number(buy);
  const sellValue = Number(sell);
  if (!buy.trim() || !sell.trim()) return null;
  if (!Number.isFinite(buyValue) || !Number.isFinite(sellValue) || sellValue <= 0) {
    return null;
  }
  /* A buy rate of 0 is "not recorded", and an unknown cost is not a 100%
     margin — say so instead of flattering the number. */
  if (buyValue <= 0) {
    return (
      <div
        className="form-span-2 pricing-profit-hint"
        style={{ fontSize: 13, fontWeight: 600, color: "#6b7280" }}
      >
        Add a buy rate to see profit and margin.
      </div>
    );
  }
  const profit = sellValue - buyValue;
  const margin = Math.round((profit / sellValue) * 100);
  return (
    <div
      className="form-span-2 pricing-profit-hint"
      style={{
        fontSize: 13,
        fontWeight: 600,
        color: profit >= 0 ? "#15803d" : "#b91c1c",
      }}
    >
      {profit >= 0
        ? `Profit ৳${profit.toLocaleString("en-BD")} per unit (${margin}% margin)`
        : `Loss ৳${Math.abs(profit).toLocaleString("en-BD")} per unit — selling below cost`}
    </div>
  );
}

/* Buy + sell inputs for the edit-product form. Uncontrolled siblings can't
   feed a live profit readout, so this small component owns the two values;
   the inputs keep their form names so the submit handler reads them as before. */
function EditPricingFields({ initialBuy, initialSell }: { initialBuy: number; initialSell: number }) {
  const [buy, setBuy] = useState(initialBuy > 0 ? String(initialBuy) : "");
  const [sell, setSell] = useState(String(initialSell));
  return (
    <>
      <label>
        <span className="field-label">Buy price <span className="field-optional">cost</span></span>
        <div className="field-affix">
          <span>৳</span>
          <input
            name="buyPrice"
            type="number"
            min="0"
            step="0.01"
            placeholder="What you pay"
            value={buy}
            onChange={(event) => setBuy(event.target.value)}
          />
        </div>
      </label>
      <label>
        <span className="field-label">Sell price <em>*</em></span>
        <div className="field-affix">
          <span>৳</span>
          <input
            name="price"
            type="number"
            min="0"
            step="0.01"
            value={sell}
            required
            onChange={(event) => setSell(event.target.value)}
          />
        </div>
      </label>
      <PricingProfitHint buy={buy} sell={sell} />
    </>
  );
}

const newOptionValue = "__new__";

type ComboOption = {
  value: string;
  label: string;
  /* Second line under the label — a phone number, brand, or due amount. */
  hint?: string;
  /* Extra text the search also matches, beyond label and hint. */
  keywords?: string;
  /* Always listed regardless of the query — "No vendor", "+ Add new…". */
  pinned?: boolean;
};

/* A dropdown whose options are searchable: type to filter, click or
   arrow-and-Enter to pick. Strict mode (vendor and supplier pickers) always
   resolves to one of the options and submits through a hidden input; free-text
   mode (the sale's customer box) keeps whatever was typed as the value while
   offering existing records as suggestions. */
function SearchCombobox({
  options,
  value,
  onPick,
  name,
  placeholder,
  freeText = false,
  onText,
  required = false,
  ariaLabel,
}: {
  options: ComboOption[];
  value: string;
  onPick: (option: ComboOption) => void;
  name?: string;
  placeholder?: string;
  freeText?: boolean;
  onText?: (text: string) => void;
  required?: boolean;
  ariaLabel?: string;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  /* Strict mode edits this local query while the list is open; closed, the
     box shows the picked option's label. Free-text mode always shows value. */
  const [query, setQuery] = useState<string | null>(null);
  /* -1 means nothing keyboard-highlighted, so Enter on a typed name never
     silently swaps it for the first suggestion. */
  const [highlight, setHighlight] = useState(-1);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
        setQuery(null);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [open]);

  const selected = options.find((option) => option.value === value);
  const text = freeText ? value : query !== null ? query : selected?.label ?? "";
  const q = (freeText ? value : query ?? "").trim().toLowerCase();
  const filtered = options.filter(
    (option) =>
      option.pinned ||
      !q ||
      option.label.toLowerCase().includes(q) ||
      (option.hint ?? "").toLowerCase().includes(q) ||
      (option.keywords ?? "").toLowerCase().includes(q),
  );

  const pick = (option: ComboOption) => {
    onPick(option);
    setQuery(null);
    setOpen(false);
    setHighlight(-1);
  };

  return (
    <div className="search-combobox" ref={rootRef}>
      {!freeText && name ? <input type="hidden" name={name} value={value} /> : null}
      <input
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={
          open && highlight >= 0 && filtered[highlight]
            ? `${listId}-${highlight}`
            : undefined
        }
        aria-label={ariaLabel}
        name={freeText ? name : undefined}
        value={text}
        placeholder={placeholder}
        required={required && (freeText || !value)}
        autoComplete="off"
        onFocus={() => {
          setOpen(true);
          setHighlight(-1);
        }}
        onBlur={(event) => {
          /* Tabbing away closes the list; clicks inside land before blur. */
          if (rootRef.current && !rootRef.current.contains(event.relatedTarget as Node)) {
            setOpen(false);
            setQuery(null);
          }
        }}
        onChange={(event) => {
          if (freeText) onText?.(event.target.value);
          else setQuery(event.target.value);
          setOpen(true);
          setHighlight(-1);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setOpen(true);
            setHighlight((current) => Math.min(current + 1, filtered.length - 1));
          } else if (event.key === "ArrowUp") {
            event.preventDefault();
            setHighlight((current) => Math.max(current - 1, -1));
          } else if (event.key === "Enter") {
            /* The picker sits inside larger forms; Enter here must never
               fire the form's submit under the staff member's fingers. */
            event.preventDefault();
            if (open && highlight >= 0 && filtered[highlight]) pick(filtered[highlight]);
            else {
              setOpen(false);
              setQuery(null);
            }
          } else if (event.key === "Escape") {
            setOpen(false);
            setQuery(null);
          }
        }}
      />
      <ChevronDown size={14} className="search-combobox-caret" aria-hidden="true" />
      {open && filtered.length ? (
        <div className="search-combobox-list" role="listbox" id={listId}>
          {filtered.map((option, index) => (
            <button
              type="button"
              key={option.value}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={option.value === value && !freeText}
              className={`search-combobox-option${index === highlight ? " is-highlighted" : ""}${option.value === value && !freeText ? " is-selected" : ""}`}
              onMouseEnter={() => setHighlight(index)}
              /* Keep focus in the input: in browsers where a button click
                 does not focus it (Safari), blur would close the list before
                 the click could land. */
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => pick(option)}
            >
              <span>{option.label}</span>
              {option.hint ? <small>{option.hint}</small> : null}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
}

/* Brand, vendor, and category are choices first. Their create fields only
   appear after an explicit “Add new…” choice, keeping the common path short
   without removing the quick-create capability. */
function ProductClassificationFields({
  suppliers,
  categories,
  brands,
  brandChoice,
  supplierChoice,
  categoryChoice,
  groupValue,
  showGroup,
  showSupplier = true,
  onBrandChange,
  onSupplierChange,
  onCategoryChange,
}: {
  suppliers: Supplier[];
  categories: CategoryOption[];
  brands: string[];
  brandChoice: string;
  supplierChoice: string;
  categoryChoice: string;
  groupValue: string;
  showGroup: boolean;
  /* The vendor lives on the variant, so the product-scope edit hides it. */
  showSupplier?: boolean;
  onBrandChange: (value: string) => void;
  onSupplierChange: (value: string) => void;
  onCategoryChange: (value: string) => void;
}) {
  return (
    <>
      <label>
        <span className="field-label">Brand</span>
        <select name="brand" value={brandChoice} onChange={(event) => onBrandChange(event.target.value)}>
          <option value="">No brand</option>
          {brands.map((entry) => (
            <option value={entry} key={entry}>{entry}</option>
          ))}
          <option value={newOptionValue}>+ Add new brand</option>
        </select>
      </label>
      {brandChoice === newOptionValue ? (
        <label className="progressive-field">
          <span className="field-label">New brand name <em>*</em></span>
          <input name="newBrandName" placeholder="e.g. ACI, Fresh, Pran" required />
        </label>
      ) : null}
      {showGroup ? <label>
        <span className="field-label">Group</span>
        <select name="productGroup" defaultValue={groupValue}>
          <option value="">No group</option>
          {productGroupOptions.map((entry) => (
            <option value={entry} key={entry}>Group {entry}</option>
          ))}
        </select>
      </label> : null}
      {showSupplier ? (
        <label>
          <span className="field-label">Vendor</span>
          <SearchCombobox
            name="supplierName"
            value={supplierChoice}
            onPick={(option) => onSupplierChange(option.value)}
            ariaLabel="Vendor"
            placeholder="Search vendors…"
            options={[
              { value: "", label: "No vendor", pinned: true },
              ...suppliers.map((supplier) => ({
                value: supplier.name,
                label: supplier.name,
                hint:
                  [supplier.brand, supplier.group ? `Group ${supplier.group}` : ""]
                    .filter(Boolean)
                    .join(" · ") || undefined,
                keywords: `${supplier.contact} ${supplier.phone}`,
              })),
              { value: newOptionValue, label: "+ Add new vendor", pinned: true },
            ]}
          />
        </label>
      ) : null}
      {showSupplier && supplierChoice === newOptionValue ? (
        <label className="progressive-field">
          <span className="field-label">New vendor name <em>*</em></span>
          <input name="newSupplierName" placeholder="Company or vendor name" required />
          <small className="field-hint">You can add contact details later from Vendors.</small>
        </label>
      ) : null}
      <label>
        <span className="field-label">Category</span>
        <select name="categoryId" value={categoryChoice} onChange={(event) => onCategoryChange(event.target.value)}>
          <option value="">Uncategorised</option>
          {categories.map((option) => (
            <option value={option.id} key={option.id}>{option.name}</option>
          ))}
          <option value={newOptionValue}>+ Add new category</option>
        </select>
      </label>
      {categoryChoice === newOptionValue ? (
        <label className="progressive-field">
          <span className="field-label">New category name <em>*</em></span>
          <input name="newCategoryName" placeholder="e.g. Snacks" required />
        </label>
      ) : null}
    </>
  );
}

/* One product line of a customer's purchase history: everything they ever
   bought of it, across however many orders. */
type CustomerHistoryLine = {
  key: string;
  label: string;
  sku: string;
  quantity: number;
  orders: number;
  total: number;
  lastIso: string;
};

/* Orders belong to a customer by id when both sides have one; older orders
   and walk-in sales carry only a name, and match on that. The customer list
   and the customer page must agree on this rule, or the page shows fewer
   orders than the row that opened it. */
function ordersForCustomer(orders: AdminOrder[], customer: CustomerRecord) {
  return orders.filter((order) =>
    customer.id && order.customerId
      ? order.customerId === customer.id
      : order.customer === customer.name,
  );
}

type CustomerTab = "orders" | "products" | "details";
type CustomerOrderFilter = "all" | "open" | "fulfilled" | "cancelled" | "due";

const openOrderStatuses: AdminOrder["status"][] = [
  "pending_payment",
  "paid",
  "processing",
  "partially_fulfilled",
];

/* The customer's page: who they are, what they owe, every order they have
   placed, and every product they have bought. Built on the vendor page's
   shell so the two read alike — a person and a vendor are the two parties
   the shop trades with. */
function CustomerHistoryDialog({
  customer,
  orders,
  lines,
  error,
  canManage,
  canUpload,
  uploadBusy,
  onSetPhoto,
  onEdit,
  onOpenOrder,
  onOpenOrders,
  onClose,
}: {
  customer: CustomerRecord;
  /* Every order this customer placed, any status. */
  orders: AdminOrder[];
  lines: CustomerHistoryLine[] | null;
  error: string | null;
  canManage: boolean;
  canUpload: boolean;
  uploadBusy: boolean;
  onSetPhoto: (file: File) => void;
  onEdit: () => void;
  onOpenOrder: (order: AdminOrder) => void;
  onOpenOrders: () => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<CustomerTab>("orders");
  const [productSearch, setProductSearch] = useState("");
  const [orderSearch, setOrderSearch] = useState("");
  const [orderFilter, setOrderFilter] = useState<CustomerOrderFilter>("all");
  /* A long history is paged ten at a time rather than scrolled forever. */
  const [shown, setShown] = useState(10);

  const dayFormat = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const dateTimeFormat = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  const sortedOrders = [...orders].sort((a, b) =>
    b.placedIso.localeCompare(a.placedIso),
  );
  const counts = {
    open: orders.filter((order) => openOrderStatuses.includes(order.status)).length,
    fulfilled: orders.filter((order) => order.status === "fulfilled").length,
    cancelled: orders.filter(
      (order) => order.status === "cancelled" || order.status === "refunded",
    ).length,
    due: orders.filter((order) => hasOutstandingOrderPayment(order)).length,
  };
  /* Cancelled and refunded orders sit in the history but bought nothing, so
     the average is over the orders that actually count toward spend. */
  const countedOrders = orders.length - counts.cancelled;
  const averageOrder = countedOrders > 0 ? customer.totalSpent / countedOrders : 0;
  const firstOrderIso = sortedOrders[sortedOrders.length - 1]?.placedIso;
  const lastOrderIso = sortedOrders[0]?.placedIso;

  const query = orderSearch.trim().toLowerCase();
  const filteredOrders = sortedOrders.filter((order) => {
    const matchesSearch =
      !query ||
      order.orderNumber.toLowerCase().includes(query) ||
      (order.address ?? "").toLowerCase().includes(query) ||
      orderStatusLabel(order.status).toLowerCase().includes(query);
    const matchesFilter =
      orderFilter === "all" ||
      (orderFilter === "open" && openOrderStatuses.includes(order.status)) ||
      (orderFilter === "fulfilled" && order.status === "fulfilled") ||
      (orderFilter === "cancelled" &&
        (order.status === "cancelled" || order.status === "refunded")) ||
      (orderFilter === "due" && hasOutstandingOrderPayment(order));
    return matchesSearch && matchesFilter;
  });
  const remaining = Math.max(0, filteredOrders.length - shown);

  const visibleLines = (lines ?? []).filter((line) =>
    matchesProductSearch(productSearch, line.label, line.sku),
  );

  const tabs: Array<{ id: CustomerTab; label: string; count: number | null }> = [
    { id: "orders", label: "Orders", count: orders.length },
    { id: "products", label: "Products", count: lines ? lines.length : null },
    { id: "details", label: "Details", count: null },
  ];

  const relationship =
    customer.orders === 0
      ? "Contact only"
      : customer.orders === 1
        ? "First order"
        : "Returning";

  useEscapeToClose(onClose);

  return (
    <div className="admin-modal-layer">
      <button
        className="admin-modal-backdrop"
        type="button"
        onClick={onClose}
        aria-label="Close customer"
      />
      <div
        className="admin-modal vendor-modal vendor-detail-modal customer-history-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="customer-history-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close customer">
          <X size={20} />
        </button>

        <header className="vendor-head">
          {customer.photoUrl ? (
            <img
              src={customer.photoUrl}
              alt={`Photo of ${customer.name}`}
              width={54}
              height={54}
              style={{ objectFit: "cover", borderRadius: "50%" }}
            />
          ) : (
            <span className="vendor-fallback">{initials(customer.name)}</span>
          )}
          <div>
            <h2 id="customer-history-title">{customer.name}</h2>
            <p>
              {[customer.phone, customer.email, customer.address]
                .filter(Boolean)
                .join(" · ") || "No contact details on record"}
            </p>
          </div>
          <span className={`stock-status ${customer.due > 0 ? "stock-low" : "stock-healthy"}`}>
            {customer.due > 0 ? "Payment due" : relationship}
          </span>
          {canUpload ? (
            <label style={{ cursor: "pointer", flex: "none" }}>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                style={{ display: "none" }}
                disabled={uploadBusy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onSetPhoto(file);
                  event.target.value = "";
                }}
              />
              <span className="admin-primary-button" role="button">
                {uploadBusy
                  ? "Uploading…"
                  : customer.photoUrl
                    ? "Change photo"
                    : "Add photo"}
              </span>
            </label>
          ) : null}
        </header>

        <div className="vendor-stats customer-stats">
          <article>
            <span>Orders</span>
            <strong>{customer.orders}</strong>
            <small>
              {orders.length
                ? `${counts.open} open · ${counts.fulfilled} fulfilled`
                : "No orders yet"}
            </small>
          </article>
          <article>
            <span>Total spent</span>
            <strong>{money(customer.totalSpent)}</strong>
            <small>
              {countedOrders > 0
                ? `${money(averageOrder)} per order`
                : "No completed orders"}
            </small>
          </article>
          <article>
            <span>Items bought</span>
            <strong>{customer.items}</strong>
            <small>
              {lines
                ? `${lines.length} distinct ${lines.length === 1 ? "product" : "products"}`
                : "Loading products…"}
            </small>
          </article>
          <article className={customer.due > 0 ? "is-due" : undefined}>
            <span>Due</span>
            <strong>{customer.due > 0 ? money(customer.due) : "—"}</strong>
            <small>
              {counts.due
                ? `${counts.due} ${counts.due === 1 ? "order" : "orders"} awaiting payment`
                : "Nothing owed"}
            </small>
          </article>
        </div>

        <div className="vendor-tabs" role="tablist" aria-label="Customer sections">
          {tabs.map((entry) => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              aria-selected={tab === entry.id}
              className={tab === entry.id ? "active" : ""}
              onClick={() => setTab(entry.id)}
            >
              {entry.label}
              {entry.count !== null ? <span>{entry.count}</span> : null}
            </button>
          ))}
        </div>

        {tab === "orders" ? (
          <section className="customer-orders" aria-label="Orders placed by this customer">
            <div className="vendor-section-head">
              <div>
                <h3>Order history</h3>
                <small>
                  {orders.length
                    ? `${orders.length} ${orders.length === 1 ? "order" : "orders"} · first ${firstOrderIso ? dayFormat.format(new Date(firstOrderIso)) : "—"} · last ${lastOrderIso ? dayFormat.format(new Date(lastOrderIso)) : "—"}`
                    : "Nothing ordered yet"}
                </small>
              </div>
              {orders.length ? (
                <div className="customer-orders-tools">
                  <select
                    value={orderFilter}
                    aria-label="Filter orders"
                    onChange={(event) => {
                      setOrderFilter(event.target.value as CustomerOrderFilter);
                      setShown(10);
                    }}
                  >
                    <option value="all">All orders</option>
                    <option value="open">Open ({counts.open})</option>
                    <option value="fulfilled">Fulfilled ({counts.fulfilled})</option>
                    <option value="due">Payment due ({counts.due})</option>
                    <option value="cancelled">Cancelled ({counts.cancelled})</option>
                  </select>
                  <ProductListSearch
                    value={orderSearch}
                    onChange={(value) => {
                      setOrderSearch(value);
                      setShown(10);
                    }}
                    label={`Search ${customer.name}'s orders`}
                  />
                </div>
              ) : null}
            </div>
            {orders.length === 0 ? (
              <p className="vendor-empty">
                No orders from this customer yet. Website orders and counter sales
                in their name will be listed here.
              </p>
            ) : filteredOrders.length === 0 ? (
              <p className="vendor-empty">No orders match this filter.</p>
            ) : (
              <div className="customer-order-list">
                {filteredOrders.slice(0, shown).map((order) => (
                  <article key={order.id} className="customer-order-row">
                    <div className="customer-order-main">
                      <strong>{order.orderNumber}</strong>
                      <small>
                        {dateTimeFormat.format(new Date(order.placedIso))}
                        {order.address ? ` · ${order.address}` : ""}
                      </small>
                    </div>
                    <span className={`record-status status-${statusClass(order.status)}`}>
                      {orderStatusLabel(order.status)}
                    </span>
                    <span className="customer-order-pay">
                      {order.paymentMethod ? paymentLabel(order.paymentMethod) : "—"}
                      {hasOutstandingOrderPayment(order) ? <em> · due</em> : null}
                    </span>
                    <span className="customer-order-items">
                      {order.items} {order.items === 1 ? "item" : "items"}
                    </span>
                    <b>{money(order.total)}</b>
                    <button type="button" onClick={() => onOpenOrder(order)}>
                      View
                    </button>
                  </article>
                ))}
                {remaining > 0 ? (
                  <button
                    type="button"
                    className="customer-orders-more"
                    onClick={() => setShown((current) => current + 10)}
                  >
                    Show {Math.min(10, remaining)} more · {remaining} older
                  </button>
                ) : null}
              </div>
            )}
          </section>
        ) : null}

        {tab === "products" ? (
          <section className="customer-products" aria-label="Products this customer has bought">
            <div className="vendor-section-head">
              <div>
                <h3>Purchased products</h3>
                <small>
                  {lines
                    ? `${visibleLines.length} of ${lines.length}`
                    : "Loading…"}
                </small>
              </div>
              {lines && lines.length ? (
                <ProductListSearch
                  value={productSearch}
                  onChange={setProductSearch}
                  label={`Search ${customer.name}'s purchased products`}
                />
              ) : null}
            </div>
            {error ? (
              <div className="admin-empty-state">{error}</div>
            ) : lines === null ? (
              <div className="admin-empty-state">Loading purchase history…</div>
            ) : lines.length === 0 ? (
              <p className="vendor-empty">No products on record for this customer yet.</p>
            ) : visibleLines.length ? (
              <div className="table-scroll">
                <table className="inventory-table">
                  <thead>
                    <tr>
                      <th>Product</th>
                      <th>SKU</th>
                      <th>Qty</th>
                      <th>Orders</th>
                      <th>Last bought</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleLines.map((line) => (
                      <tr key={line.key}>
                        <td><strong>{line.label}</strong></td>
                        <td><code>{line.sku}</code></td>
                        <td>{line.quantity}</td>
                        <td>{line.orders}</td>
                        <td>{dayFormat.format(new Date(line.lastIso))}</td>
                        <td><strong>{money(line.total)}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="vendor-empty">No purchased products match this search.</p>
            )}
          </section>
        ) : null}

        {tab === "details" ? (
          <section className="customer-details" aria-label="Customer details">
            <div className="vendor-section-head">
              <div>
                <h3>Details</h3>
                <small>Contact and account</small>
              </div>
              {canManage && customer.id ? (
                <button type="button" className="vendor-new-po" onClick={onEdit}>
                  Edit customer
                </button>
              ) : null}
            </div>
            <dl className="customer-facts">
              <div>
                <dt>Phone</dt>
                <dd>
                  {customer.phone ? (
                    <a href={`tel:${customer.phone}`}>{customer.phone}</a>
                  ) : (
                    "Not recorded"
                  )}
                </dd>
              </div>
              <div>
                <dt>Email</dt>
                <dd>
                  {customer.email ? (
                    <a href={`mailto:${customer.email}`}>{customer.email}</a>
                  ) : (
                    "Not recorded"
                  )}
                </dd>
              </div>
              <div>
                <dt>Address</dt>
                <dd>{customer.address || "Not recorded"}</dd>
              </div>
              <div>
                <dt>Customer since</dt>
                <dd>{firstOrderIso ? dayFormat.format(new Date(firstOrderIso)) : "No orders yet"}</dd>
              </div>
              <div>
                <dt>Last order</dt>
                <dd>{lastOrderIso ? dayFormat.format(new Date(lastOrderIso)) : "—"}</dd>
              </div>
              <div>
                <dt>Record</dt>
                <dd>
                  {customer.id
                    ? "Saved customer"
                    : "Order history only — no saved record"}
                </dd>
              </div>
            </dl>
          </section>
        ) : null}

        <footer className="vendor-actions-row">
          <div>
            <button type="button" onClick={onOpenOrders}>Open in Orders</button>
            {canManage && customer.id ? (
              <button type="button" onClick={onEdit}>Edit customer</button>
            ) : null}
          </div>
        </footer>
      </div>
    </div>
  );
}

/* Read-only product card: everything the table has no room for — cost and
   profit, the full stock breakdown, identifiers, vendor — plus this item's
   recent stock movements. */
/* One delivery, spelled out: when it landed, which order and receipt it
   belongs to, how much arrived, and both rates it arrived at. The vendor card
   and the product card show the same rows and differ only in which name leads
   them, because they are asking the same question from two directions —
   "what has this vendor sent us" and "where did this stock come from". */
function PurchaseHistoryPanel({
  receipts,
  lead,
  title,
  empty,
}: {
  receipts: PurchaseReceipt[];
  lead: "product" | "vendor";
  title: string;
  empty: string;
}) {
  const dayFormat = new Intl.DateTimeFormat("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
  const timeFormat = new Intl.DateTimeFormat("en-GB", {
    hour: "numeric",
    minute: "2-digit",
  });
  const totals = receipts.reduce(
    (sum, receipt) => ({
      units: sum.units + receipt.quantity,
      value: sum.value + receipt.total,
    }),
    { units: 0, value: 0 },
  );
  /* Buy rates move between deliveries, so the useful average is weighted by
     what was actually bought rather than a plain mean of the rates. */
  const averageCost = totals.units > 0 ? totals.value / totals.units : 0;

  return (
    <section className="purchase-history" aria-label={title}>
      <div className="vendor-section-head">
        <div>
          <h3>{title}</h3>
          <small>
            {receipts.length} {receipts.length === 1 ? "delivery" : "deliveries"} recorded
          </small>
        </div>
      </div>
      {receipts.length ? (
        <>
          <div className="purchase-history-stats">
            <article>
              <span>Units received</span>
              <strong>{Number(totals.units.toFixed(3))}</strong>
            </article>
            <article>
              <span>Total paid</span>
              <strong>{money(totals.value)}</strong>
            </article>
            <article>
              <span>Average buy rate</span>
              <strong>{money(averageCost)}</strong>
            </article>
            <article>
              <span>Last delivery</span>
              <strong>{dayFormat.format(new Date(receipts[0].receivedAt))}</strong>
            </article>
          </div>
          <ol className="purchase-history-list">
            {receipts.map((receipt) => (
              <li key={receipt.id}>
                <span className="purchase-history-when">
                  <strong>{dayFormat.format(new Date(receipt.receivedAt))}</strong>
                  <small>{timeFormat.format(new Date(receipt.receivedAt))}</small>
                </span>
                <span className="purchase-history-what">
                  <strong>{lead === "product" ? receipt.label : receipt.supplier}</strong>
                  <small>
                    <code title={receipt.orderNumber}>{friendlyPoNumber(receipt.orderNumber)}</code> · receipt {receipt.receiptNumber} ·{" "}
                    {receipt.receivedBy}
                  </small>
                </span>
                <span className="purchase-history-figure">
                  <small>Received</small>
                  <strong>
                    {Number(receipt.quantity.toFixed(3))} {quantityUnitLabel(receipt.unitName)}
                  </strong>
                </span>
                <span className="purchase-history-figure">
                  <small>Buy rate</small>
                  <strong>{money(receipt.unitCost)}</strong>
                </span>
                <span className="purchase-history-figure">
                  <small>Sell rate</small>
                  <strong>
                    {receipt.sellPrice === null ? (
                      <em className="purchase-history-unset">not recorded</em>
                    ) : (
                      money(receipt.sellPrice)
                    )}
                  </strong>
                </span>
                <span className="purchase-history-total">{money(receipt.total)}</span>
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="vendor-empty">{empty}</p>
      )}
    </section>
  );
}

function ProductDetailsDialog({
  item,
  movements,
  receipts,
  onClose,
  onEdit,
  onAdjust,
  onViewAllMovements,
  onClearLog,
}: {
  item: InventoryItem;
  movements: StockMovement[];
  /* Deliveries of this variant, newest first. */
  receipts: PurchaseReceipt[];
  onClose: () => void;
  onEdit?: () => void;
  onAdjust: () => void;
  onViewAllMovements?: () => void;
  onClearLog?: () => void;
}) {
  const itemLabel = `${item.product} · ${item.variant}`;
  const itemMovements = movements.filter((movement) => movement.item === itemLabel);
  const profit = item.price - item.unitCost;
  const marginPercent = marginPercentOf(item);
  const margin = marginPercent === null ? null : Math.round(marginPercent);
  const stockNote =
    item.available <= 0 ? "Out of stock" : item.available <= item.reorder ? "Low stock" : "In stock";

  useEscapeToClose(onClose);

  return (
    <div className="admin-modal-layer">
      <button
        className="admin-modal-backdrop"
        type="button"
        onClick={onClose}
        aria-label="Close product details"
      />
      <div
        className="admin-modal vendor-modal product-view"
        role="dialog"
        aria-modal="true"
        aria-labelledby="product-details-title"
        tabIndex={-1}
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close product details">
          <X size={20} />
        </button>
        <header className="vendor-head">
          {item.imageUrl ? (
            <img src={item.imageUrl} alt={item.product} width={68} height={68} />
          ) : (
            <span className="vendor-fallback">{item.product.slice(0, 2).toUpperCase()}</span>
          )}
          <div>
            <h2 id="product-details-title">{item.product}</h2>
            <p>
              {[item.variant, item.brand || "No brand", item.supplierName]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <span className={`stock-status ${item.published ? "stock-healthy" : "stock-low"}`}>
            {item.published ? "Published" : "Hidden"}
          </span>
          {/* Shown only when set: an "unfeatured" chip on every other product
              would be noise, since most products are not featured. */}
          {item.featured ? (
            <span className="stock-status stock-featured">
              <Star size={12} aria-hidden="true" /> Featured
            </span>
          ) : null}
          {item.available <= item.reorder ? (
            <span className="stock-status stock-low">{stockNote}</span>
          ) : null}
          <div className="vendor-actions-row product-view-actions">
            <button type="button" onClick={onAdjust}>Adjust stock</button>
            {onEdit ? (
              <button type="button" className="admin-primary-button" onClick={onEdit}>
                Edit product
              </button>
            ) : null}
          </div>
        </header>

        <div className="vendor-stats">
          <article>
            <span>Sell rate</span>
            <strong>{money(item.price)}</strong>
            <small>
              {item.compareAt ? `Compare-at ${money(item.compareAt)}` : "Storefront price"}
            </small>
          </article>
          <article>
            <span>Buy rate</span>
            <strong>{money(item.unitCost)}</strong>
            <small>
              {margin === null
                ? hasKnownCost(item)
                  ? "Set a sell rate to see profit"
                  : "Add a buy rate to see profit and margin"
                : profit >= 0
                  ? `Profit ${money(profit)} · ${margin}% margin`
                  : `Loss ${money(Math.abs(profit))} per ${item.unitName || "unit"}`}
            </small>
          </article>
          <article>
            <span>Available stock</span>
            <strong>{item.available}</strong>
            <small className={item.available <= item.reorder ? "stat-alert" : undefined}>
              {stockNote} · reorder at {item.reorder}
            </small>
          </article>
        </div>

        <div className="product-view-columns">
          <section className="product-view-card">
            <h3>Details</h3>
            <dl className="order-detail-facts">
              <div><dt>SKU</dt><dd><code>{item.sku}</code></dd></div>
              <div><dt>Barcode</dt><dd>{item.barcode || "—"}</dd></div>
              <div><dt>Category</dt><dd>{item.category || "—"}</dd></div>
              <div><dt>Group</dt><dd>{item.group ? `Group ${item.group}` : "—"}</dd></div>
              <div><dt>Vendor</dt><dd>{item.supplierName || "—"}</dd></div>
              <div><dt>Sold as</dt><dd>{item.unitName || "—"}</dd></div>
            </dl>
            <h3>Stock breakdown</h3>
            <div className="product-view-stock">
              <div>
                <span>On hand</span>
                <strong>{item.onHand}</strong>
              </div>
              <div>
                <span>Reserved</span>
                <strong>{item.reserved}</strong>
              </div>
              <div>
                <span>In transit</span>
                <strong>{item.inTransit}</strong>
              </div>
              <div className={item.damaged > 0 ? "stock-tile-alert" : undefined}>
                <span>Damaged</span>
                <strong>{item.damaged}</strong>
              </div>
            </div>
          </section>

          <div className="order-detail-lines">
            <div className="compact-card-meta">
              <strong>Recent movements</strong>
              <span className="inventory-result-count">{itemMovements.length}</span>
            </div>
            {itemMovements.length ? (
              <div className="table-scroll">
                <table className="inventory-table">
                  <thead>
                    <tr>
                      <th>Movement</th>
                      <th>Reference</th>
                      <th>Qty</th>
                      <th>Time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {itemMovements.slice(0, 5).map((movement) => (
                      <tr key={movement.id}>
                        <td><MovementTypeCell movement={movement} /></td>
                        <td><code>{movement.reference}</code></td>
                        <td>
                          <strong className={movement.quantity < 0 ? "qty-out" : undefined}>
                            {movement.quantity > 0 ? `+${movement.quantity}` : movement.quantity}
                          </strong>
                        </td>
                        <td>{movement.time}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <div className="admin-empty-state">No recent stock movements for this product.</div>
            )}
            {itemMovements.length ? (
              <div className="movement-log-actions">
                {itemMovements.length > 5 && onViewAllMovements ? (
                  <button type="button" onClick={onViewAllMovements}>
                    View all {itemMovements.length} movements
                  </button>
                ) : null}
                {onClearLog ? (
                  <button type="button" className="movement-log-clear" onClick={onClearLog}>
                    Clear log
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        </div>

        <PurchaseHistoryPanel
          receipts={receipts}
          lead="vendor"
          title="Where this stock came from"
          empty={
            itemMovements.some((m) => /stock\s*receipt/i.test(m.type))
              ? "No purchase-order delivery is linked yet. Stock receipt movements above may be from counts or adjustments — raise a PO and receive it to list vendor deliveries here."
              : "No purchase-order delivery has been recorded for this product yet. Raise a purchase order and receive it, and every drop is listed here with its vendor and rates."
          }
        />
      </div>
    </div>
  );
}

/* The complete movement history for one product, as its own full page. The
   details card shows only the latest five; this is where "View all" lands.
   Clearing removes the display log (and, live, the variant's ledger rows) —
   stock balances are stored separately and are not touched. */
function MovementLogDialog({
  item,
  movements,
  onClose,
  onClearLog,
}: {
  item: InventoryItem;
  movements: StockMovement[];
  onClose: () => void;
  onClearLog?: () => void;
}) {
  const itemLabel = `${item.product} · ${item.variant}`;
  const itemMovements = movements.filter((movement) => movement.item === itemLabel);
  const table = useSortedPage(
    itemMovements,
    movementSortAccessors,
    "time",
    item.id,
    "desc",
    DEFAULT_PAGE_SIZE,
  );
  useEscapeToClose(onClose);

  return (
    <div className="admin-modal-layer">
      <button
        className="admin-modal-backdrop"
        type="button"
        onClick={onClose}
        aria-label="Close movement log"
      />
      <div
        className="admin-modal vendor-modal movement-log-page"
        role="dialog"
        aria-modal="true"
        aria-labelledby="movement-log-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close movement log">
          <X size={20} />
        </button>
        <header className="vendor-head">
          <div>
            <h2 id="movement-log-title">Movement log</h2>
            <p>
              {itemLabel} · {itemMovements.length}{" "}
              {itemMovements.length === 1 ? "entry" : "entries"}
            </p>
          </div>
          {onClearLog && itemMovements.length ? (
            <div className="vendor-actions-row">
              <button type="button" className="movement-log-clear" onClick={onClearLog}>
                Clear log
              </button>
            </div>
          ) : null}
        </header>
        {itemMovements.length ? (
          <>
            <div className="table-scroll">
              <table className="inventory-table">
                <thead>
                  <tr>
                    <SortableTh label="Movement" column="type" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
                    <SortableTh label="Reference" column="reference" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
                    <SortableTh label="Qty" column="quantity" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
                    <SortableTh label="Time" column="time" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
                  </tr>
                </thead>
                <tbody>
                  {table.pageItems.map((movement) => (
                    <tr key={movement.id}>
                      <td><MovementTypeCell movement={movement} /></td>
                      <td><code>{movement.reference}</code></td>
                      <td>
                        <strong className={movement.quantity < 0 ? "qty-out" : undefined}>
                          {movement.quantity > 0 ? `+${movement.quantity}` : movement.quantity}
                        </strong>
                      </td>
                      <td>{movement.time}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <TablePagination
              page={table.page}
              totalPages={table.totalPages}
              total={table.total}
              from={table.from}
              to={table.to}
              pageSize={table.pageSize}
              onPage={table.setPage}
              onPageSize={table.changePageSize}
              label="movements"
            />
          </>
        ) : (
          <div className="admin-empty-state">
            No stock movements on record for this product.
          </div>
        )}
      </div>
    </div>
  );
}

/* Everything the portal needs to render offline, persisted to IndexedDB after
   every successful live load and rehydrated before the first network attempt. */
type WorkspaceSnapshot = {
  inventory: InventoryItem[];
  movements: StockMovement[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  /* Optional so snapshots written before purchase history existed still
     hydrate; they simply show no deliveries until the next live load. */
  purchaseReceipts?: PurchaseReceipt[];
  returns: ReturnRecord[];
  staffProfiles: StaffProfile[];
  categoryOptions: CategoryOption[];
  /* Real customer rows, including contacts who have not placed an order. */
  manualCustomers?: CustomerRecord[];
  orders: AdminOrder[];
  monthlyLive: MonthlyRow[] | null;
  currentUserId: string | null;
  /* customer UUID -> signed/legacy photo URL; optional so older snapshots
     still hydrate (old name-keyed entries are ignored safely). */
  customerPhotos?: Record<string, string>;
};

export default function AdminDashboard() {
  /* Offline spike: cache the portal shell so it reloads without a network.
     The worker never touches Supabase requests; see public/sw.js. */
  useEffect(() => {
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker
        .register("/sw.js", { scope: "/staff-portal" })
        .catch(() => {});
    }
  }, []);

  const [section, setSection] = useState<AdminSection>(() => {
    if (typeof window === "undefined") return "overview";
    return parseAdminSectionHash(window.location.hash) ?? "overview";
  });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  /* Desktop-only icon rail. Remembered per browser the same way the preview
     unlock is; the mobile off-canvas sheet ignores it. */
  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => readSidebarPreference() === "collapsed",
  );
  const [profileOpen, setProfileOpen] = useState(false);
  const [activeWorkflow, setActiveWorkflow] = useState<Workflow | null>(null);
  const [selectedPurchaseOrder, setSelectedPurchaseOrder] = useState<PurchaseOrder | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState("All stock");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const profileMenuRef = useRef<HTMLDivElement | null>(null);
  const [dataState, setDataState] = useState<DataState>("checking");
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectionAttempt, setConnectionAttempt] = useState(0);
  /* Sales recorded offline and still waiting to reach Supabase. */
  const [queuedSales, setQueuedSales] = useState(0);
  const [failedSales, setFailedSales] = useState(0);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  /* Which offline/sync notice the user closed; the notice returns when the
     situation changes (a sale queues, sync starts, or offline recurs after
     a successful sync refreshes lastSyncedAt). */
  const [dismissedSyncNotice, setDismissedSyncNotice] = useState<string | null>(null);
  const [inventory, setInventory] = useState<InventoryItem[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  /* Every delivery ever posted, one row per product per receipt. */
  const [purchaseReceipts, setPurchaseReceipts] = useState<PurchaseReceipt[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [returns, setReturns] = useState<ReturnRecord[]>([]);
  const [staffProfiles, setStaffProfiles] = useState<StaffProfile[]>([]);
  const [manualCustomers, setManualCustomers] = useState<CustomerRecord[]>([]);
  const [currentUserId, setCurrentUserId] = useState<string | null>(null);
  const [categoryOptions, setCategoryOptions] = useState<CategoryOption[]>([]);
  /* The daily-transactions view is anchored to one calendar day, today by
     default, in the viewer's timezone. */
  const [reportDate, setReportDate] = useState(() =>
    localDay(new Date().toISOString()),
  );
  /* Real monthly figures from the backend. Null means the report RPC is
     unavailable; it is never replaced with a client-side estimate. */
  const [monthlyLive, setMonthlyLive] = useState<MonthlyRow[] | null>(null);
  const [workflowItem, setWorkflowItem] = useState<InventoryItem | null>(null);
  const [workflowSupplier, setWorkflowSupplier] = useState<Supplier | null>(null);
  const [workflowCustomer, setWorkflowCustomer] = useState<CustomerRecord | null>(null);
  const [supplierDetail, setSupplierDetail] = useState<Supplier | null>(null);
  /* Read-only product card opened from the View button on a product row. */
  const [detailsItem, setDetailsItem] = useState<InventoryItem | null>(null);
  /* Full-page movement history, opened from the product details card. */
  const [movementLogItem, setMovementLogItem] = useState<InventoryItem | null>(null);
  /* Purchase-history dialog: which customer, and their aggregated product
     lines (null while the live rows are still loading). */
  const [historyCustomer, setHistoryCustomer] = useState<CustomerRecord | null>(null);
  const [historyLines, setHistoryLines] = useState<CustomerHistoryLine[] | null>(null);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const historyRequestRef = useRef(0);
  /* Customer UUID -> short-lived signed URL (or a legacy http(s) URL), loaded
     with the workspace. A signed URL cached offline may expire harmlessly. */
  const [customerPhotos, setCustomerPhotos] = useState<Record<string, string>>({});
  const [photoBusy, setPhotoBusy] = useState(false);
  const [vendorPhotoBusy, setVendorPhotoBusy] = useState(false);

  /* Delete a category once nothing uses it. The dialog disables the button
     while products are attached; this re-check covers the race, and the
     database FK refuses as the last line of defence. */
  const removeCategoryOption = async (option: CategoryOption) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    const used = inventory.filter((item) => item.categoryId === option.id).length;
    if (used > 0) {
      setToast(
        `${option.name} still has ${used} product${used === 1 ? "" : "s"} — move them first.`,
      );
      return;
    }
    if (
      !window.confirm(
        `Delete the "${option.name}" category? Products are untouched; the category disappears from the website and the filters. This cannot be undone.`,
      )
    ) {
      return;
    }
    try {
      await deleteCategory(clientRef.current, option.id);
      setCategoryOptions((current) =>
        current.filter((entry) => entry.id !== option.id),
      );
      setToast(`${option.name} deleted.`);
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "The category could not be deleted.",
      );
    }
  };

  /* Wipe one product's movement history. Balances live in their own table,
     so the shelf numbers do not move — only the log disappears. Live mode
     deletes the variant's ledger rows through clear_variant_movement_log. */
  const clearMovementLog = async (item: InventoryItem) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    if (
      !window.confirm(
        `Clear the movement log for ${item.product} · ${item.variant}? Stock numbers stay as they are, but the history cannot be recovered.`,
      )
    ) {
      return;
    }
    try {
      await clearVariantMovements(clientRef.current, item.id);
      const label = `${item.product} · ${item.variant}`;
      setMovements((current) =>
        current.filter((movement) => movement.item !== label),
      );
      setToast("Movement log cleared.");
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "The log could not be cleared.",
      );
    }
  };

  /* Upload + attach a photo to a customer. Live-only: the photo must reach
     storage and the customers row; offline queuing a binary is Phase-3+ work. */
  const saveCustomerPhoto = async (customer: CustomerRecord, file: File) => {
    if (!(dataState === "live" && clientRef.current)) {
      setToast("Connect to the internet to set customer photos.");
      return;
    }
    if (!customer.id) {
      setToast("Refresh this customer before adding a photo.");
      return;
    }
    const customerId = customer.id;
    setPhotoBusy(true);
    try {
      const { path, signedUrl } = await uploadCustomerImage(
        clientRef.current,
        customerId,
        file,
      );
      await setCustomerPhoto(clientRef.current, customerId, path);
      setCustomerPhotos((current) => ({
        ...current,
        [customerId]: signedUrl,
      }));
      setHistoryCustomer((current) =>
        current?.id === customerId
          ? { ...current, photoUrl: signedUrl }
          : current,
      );
      setToast("Customer photo saved.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Photo upload failed.");
    } finally {
      setPhotoBusy(false);
    }
  };

  /* updateSupplier writes every column, so carrying the vendor's current
     values over means stripping the display placeholders back to empty
     before they reach the database. */
  const supplierWriteInput = (supplier: Supplier) => ({
    name: supplier.name,
    companyType: supplier.companyType,
    brand: supplier.brand ?? "",
    group: supplier.group ?? "",
    contact: supplier.contact === "Not assigned" ? "" : supplier.contact,
    phone: supplier.phone === "—" ? "" : supplier.phone,
    email: supplier.email === "—" ? "" : supplier.email,
    paymentTerms: supplier.leadTime === "Not set" ? "" : supplier.leadTime,
    logoUrl: supplier.logoUrl,
    brandImages: supplier.brandImages,
  });

  /* The vendor's own picture: one photo, and uploading again replaces it. */
  const saveVendorPhoto = async (supplier: Supplier, file: File) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (!(dataState === "live" && clientRef.current)) {
      setToast("Connect to the internet to set vendor photos.");
      return;
    }
    setVendorPhotoBusy(true);
    try {
      const { publicUrl } = await uploadVendorImage(clientRef.current, file, "logo");
      await updateSupplier(clientRef.current, supplier.id, {
        ...supplierWriteInput(supplier),
        logoUrl: publicUrl,
      });
      setSuppliers((current) =>
        current.map((entry) =>
          entry.id === supplier.id ? { ...entry, logoUrl: publicUrl } : entry,
        ),
      );
      setSupplierDetail((current) =>
        current && current.id === supplier.id
          ? { ...current, logoUrl: publicUrl }
          : current,
      );
      setToast("Vendor photo saved.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Photo upload failed.");
    } finally {
      setVendorPhotoBusy(false);
    }
  };

  /* The stored picture list is the whole source of truth for the brand
     strip, so writing the filtered list back is the delete. */
  const removeVendorBrandImage = async (
    supplier: Supplier,
    image: SupplierBrandImage,
  ) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    const nextImages = supplier.brandImages.filter(
      (entry) => entry.url !== image.url,
    );
    try {
      await updateSupplier(clientRef.current, supplier.id, {
        ...supplierWriteInput(supplier),
        brandImages: nextImages,
      });
      setSuppliers((current) =>
        current.map((entry) =>
          entry.id === supplier.id ? { ...entry, brandImages: nextImages } : entry,
        ),
      );
      setSupplierDetail((current) =>
        current && current.id === supplier.id
          ? { ...current, brandImages: nextImages }
          : current,
      );
      setToast("Brand picture removed.");
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "Could not remove the picture.",
      );
    }
  };

  const openCustomerHistory = (customer: CustomerRecord) => {
    /* The dialog can be closed, or another customer opened, while this read is
       in flight; only the newest request may answer. */
    const run = ++historyRequestRef.current;
    setHistoryCustomer(customer);
    setHistoryLines(null);
    setHistoryError(null);
    const customerOrders = ordersForCustomer(orders, customer);
    const isoByOrder = new Map(
      customerOrders.map((order) => [order.id, order.placedIso]),
    );
    const aggregate = (
      rows: Array<{
        orderId: string;
        product: string;
        variant: string;
        sku: string;
        quantity: number;
        total: number;
      }>,
    ) => {
      const byProduct = new Map<string, CustomerHistoryLine>();
      for (const row of rows) {
        const key = `${row.product} · ${row.variant}`;
        const iso = isoByOrder.get(row.orderId) ?? customer.lastOrderIso;
        const entry = byProduct.get(key);
        if (entry) {
          entry.quantity += row.quantity;
          entry.total += row.total;
          entry.orders += 1;
          if (iso > entry.lastIso) entry.lastIso = iso;
        } else {
          byProduct.set(key, {
            key,
            label: key,
            sku: row.sku,
            quantity: row.quantity,
            orders: 1,
            total: row.total,
            lastIso: iso,
          });
        }
      }
      return [...byProduct.values()].sort((a, b) => b.total - a.total);
    };

    if (dataState === "live" && clientRef.current) {
      void loadOrderItemsForOrders(
        clientRef.current,
        customerOrders.map((order) => order.id),
      )
        .then((rows) => {
          if (run !== historyRequestRef.current) return;
          setHistoryLines(
            aggregate(
              rows.map((row) => ({
                orderId: row.orderId,
                product: row.product,
                variant: row.variant,
                sku: row.sku,
                quantity: row.quantity,
                total: row.total,
              })),
            ),
          );
        })
        .catch((error: unknown) => {
          if (run !== historyRequestRef.current) return;
          setHistoryLines([]);
          setHistoryError(
            error instanceof Error
              ? error.message
              : "Purchase history could not be loaded.",
          );
        });
    } else {
      setHistoryLines([]);
      setHistoryError(
        "Product-level purchase history is unavailable offline because order lines are not stored in the workspace cache.",
      );
    }
  };
  const [processing, setProcessing] = useState(false);
  const [bulkEditOpen, setBulkEditOpen] = useState(false);
  /* null lines means the fetch is still out; an error means it came back
     empty-handed and the dialog should say so rather than imply the order has
     no contents. */
  /* Orders waiting on a cancellation reason; the dialog fills it in and the
     status change then runs with that reason as the customer-facing note. */
  const [cancelRequest, setCancelRequest] = useState<{
    orders: AdminOrder[];
    bulk: boolean;
  } | null>(null);
  const [orderDetail, setOrderDetail] = useState<{
    order: AdminOrder;
    lines: OrderLine[] | null;
    error: string | null;
  } | null>(null);
  const [orderEdit, setOrderEdit] = useState<{
    order: AdminOrder;
    lines: OrderLine[] | null;
    error: string | null;
  } | null>(null);
  /* Spreadsheet import: which kind of file is being brought in, and how far
     the write loop has got once it starts. */
  const [importKind, setImportKind] = useState<ImportKind | null>(null);
  const [importRun, setImportRun] = useState<ImportRun | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  /* Both storefront editors save behind one button rather than per record, so
     the shell has to know when leaving one would drop work. */
  const [heroDirty, setHeroDirty] = useState(false);
  const [homepageDirty, setHomepageDirty] = useState(false);
  const [contentDirty, setContentDirty] = useState(false);
  const [popupDirty, setPopupDirty] = useState(false);
  const [linksDirty, setLinksDirty] = useState(false);
  const clientRef = useRef<SupabaseClient<Database> | null>(null);

  const rejectStaffSession = useCallback(async () => {
    await clientRef.current?.auth.signOut().catch(() => undefined);
    setCurrentUserId(null);
    setQueuedSales(0);
    setFailedSales(0);
    setConnectionError(null);
    setDataState("sign_in");
  }, []);

  const loadLiveData = useCallback(async () => {
    const client = clientRef.current ?? createClient();
    clientRef.current = client;
    const { data: sessionData } = await client.auth.getSession();

    if (!sessionData.session) {
      setDataState("sign_in");
      return;
    }
    const sessionUserId = sessionData.session.user.id;
    await requireActiveStaffProfile(client, sessionUserId);
    setCurrentUserId(sessionUserId);
    try {
      const counts = await outboxCounts(sessionUserId);
      setQueuedSales(counts.pending);
      setFailedSales(counts.failed);
    } catch {
      /* IndexedDB is optional; live workspace loading still continues. */
    }

    const [workspace, staffOrders, monthlyReport, photoMap] = await Promise.all([
      loadAdminWorkspace(client),
      loadStaffOrders(client),
      /* Report availability is independent of the operational workspace.
         A failure becomes an explicit unavailable state, never an estimate. */
      loadMonthlyReport(client).catch(() => null),
      /* Photos are decoration; their absence must never fail a load. */
      loadCustomerPhotos(client).catch(() => ({}) as Record<string, string>),
    ]);
    setCustomerPhotos(photoMap);
    const mappedMonthly =
      monthlyReport &&
      monthlyReport.map((row) => ({
        month: row.month,
        orders: Number(row.orders),
        revenue: Number(row.revenue),
        profit: Number(row.profit),
        purchases: Number(row.purchases),
      }));
    setMonthlyLive(mappedMonthly);
    setInventory(workspace.inventory);
    setMovements(workspace.movements);
    setSuppliers(workspace.suppliers);
    setPurchaseOrders(workspace.purchaseOrders);
    setPurchaseReceipts(workspace.purchaseReceipts);
    setReturns(workspace.returns);
    setStaffProfiles(workspace.staffProfiles);
    setCategoryOptions(workspace.categoryOptions);
    setManualCustomers(workspace.customers);
    const mappedOrders: AdminOrder[] = staffOrders.map((order) => {
      const shippingAddress =
        order.shipping_address &&
        typeof order.shipping_address === "object" &&
        !Array.isArray(order.shipping_address)
          ? (order.shipping_address as Record<string, unknown>)
          : null;
      const addressParts = shippingAddress
        ? [
            shippingAddress.address_line_1,
            shippingAddress.address_line_2,
            shippingAddress.area,
            shippingAddress.city,
          ].filter(
            (value): value is string =>
              typeof value === "string" && Boolean(value.trim()),
          )
        : [];
      const address = order.address?.trim() || addressParts.join(", ") || null;

      return {
        id: order.id,
        orderNumber: order.order_number,
        customerId: order.customer_id,
        customer:
          order.customer_name?.trim() ||
          order.customer?.trim() ||
          "Customer name not recorded",
        phone: order.phone || undefined,
        email: order.email || undefined,
        status: order.status,
        total: Number(order.total),
        items: Number(order.item_quantity ?? order.items),
        placedAt: new Intl.DateTimeFormat("en-BD", {
          day: "2-digit",
          month: "short",
          hour: "numeric",
          minute: "2-digit",
        }).format(new Date(order.placed_at)),
        placedIso: order.placed_at,
        address,
        shippingAddress,
        notes: order.notes ?? undefined,
        paymentMethod: order.payment_method?.trim() || null,
        paymentStatus: order.payment_status?.trim() || null,
        paymentReference: order.payment_reference?.trim() || null,
      };
    });
    setOrders(mappedOrders);

    /* Persist for offline boots. A cache failure must never break live mode. */
    try {
      const snapshot: WorkspaceSnapshot = {
        inventory: workspace.inventory,
        movements: workspace.movements,
        suppliers: workspace.suppliers,
        purchaseOrders: workspace.purchaseOrders,
        purchaseReceipts: workspace.purchaseReceipts,
        returns: workspace.returns,
        staffProfiles: workspace.staffProfiles,
        categoryOptions: workspace.categoryOptions,
        manualCustomers: workspace.customers,
        orders: mappedOrders,
        monthlyLive: mappedMonthly,
        currentUserId: sessionUserId,
        customerPhotos: photoMap,
      };
      await saveWorkspaceSnapshot(snapshot, sessionUserId);
      setLastSyncedAt(new Date().toISOString());
    } catch {
      /* e.g. IndexedDB blocked in private browsing */
    }
    setDataState("live");
  }, []);

  const refreshQueueCount = useCallback(async (ownerId: string) => {
    try {
      const counts = await outboxCounts(ownerId);
      setQueuedSales(counts.pending);
      setFailedSales(counts.failed);
    } catch {
      /* Never leave another session's queue metadata on screen. */
      setQueuedSales(0);
      setFailedSales(0);
    }
  }, []);

  const applySnapshot = useCallback((snapshot: WorkspaceSnapshot) => {
    setInventory(snapshot.inventory);
    setMovements(snapshot.movements);
    setSuppliers(snapshot.suppliers);
    setPurchaseOrders(snapshot.purchaseOrders);
    setPurchaseReceipts(snapshot.purchaseReceipts ?? []);
    setReturns(snapshot.returns);
    setStaffProfiles(snapshot.staffProfiles);
    setCategoryOptions(snapshot.categoryOptions);
    setManualCustomers(snapshot.manualCustomers ?? []);
    setOrders(snapshot.orders);
    setMonthlyLive(snapshot.monthlyLive);
    if (snapshot.currentUserId) setCurrentUserId(snapshot.currentUserId);
    setCustomerPhotos(snapshot.customerPhotos ?? {});
  }, []);

  /* Replays queued offline work against Supabase, oldest first, before any
     pull so the refreshed workspace already includes it. Stops at the first
     network-level failure (still offline). A server-rejected entry burns one
     of its attempts and eventually parks as "failed" instead of blocking the
     queue; idempotency keys inside each payload make replays double-safe. */
  const flushQueuedWork = useCallback(async () => {
    const client = clientRef.current ?? createClient();
    clientRef.current = client;
    const { data: sessionData, error: sessionError } =
      await client.auth.getSession();
    if (sessionError) throw sessionError;
    if (!sessionData.session) throw new StaffAccessError();
    const ownerId = sessionData.session.user.id;
    await requireActiveStaffProfile(client, ownerId);
    let entries;
    try {
      entries = (await listOutbox(ownerId)).filter(
        (entry) => entry.status === "pending",
      );
    } catch {
      return;
    }
    if (!entries.length) {
      await refreshQueueCount(ownerId);
      return;
    }
    for (const entry of entries) {
      try {
        if (entry.kind === "staff_sale") {
          await createStaffSale(
            client,
            entry.payload as Parameters<typeof createStaffSale>[1],
          );
        } else {
          await resolveOutboxEntry(
            entry.id,
            ownerId,
            false,
            `Unknown kind: ${entry.kind}`,
          );
          continue;
        }
        await resolveOutboxEntry(entry.id, ownerId, true);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        if (/failed to fetch|networkerror|fetch failed|load failed/i.test(message)) {
          break;
        }
        await resolveOutboxEntry(entry.id, ownerId, false, message);
      }
    }
    await refreshQueueCount(ownerId);
  }, [refreshQueueCount]);

  useEffect(() => {
    let active = true;

    void (async () => {
      setDataState("checking");
      setConnectionError(null);

      /* A cached workspace is only trusted for the same locally authenticated
         staff user who created it. This check uses Supabase's local session and
         happens before any cached business data is rendered. */
      let sessionUserId: string;
      try {
        const client = clientRef.current ?? createClient();
        clientRef.current = client;
        const { data, error } = await client.auth.getSession();
        if (error) throw error;
        if (!data.session) {
          if (active) setDataState("sign_in");
          return;
        }
        sessionUserId = data.session.user.id;
        setCurrentUserId(sessionUserId);
      } catch (error) {
        if (active) {
          setConnectionError(
            error instanceof Error
              ? error.message
              : "The staff session could not be verified.",
          );
          setDataState("error");
        }
        return;
      }

      let cached: Awaited<ReturnType<typeof loadWorkspaceSnapshot>> = null;
      try {
        cached = await loadWorkspaceSnapshot(sessionUserId);
      } catch {
        /* IndexedDB is optional; a live connection can still load normally. */
      }

      let hasCache = false;
      if (cached && active) {
        try {
          const snapshot = cached.data as WorkspaceSnapshot;
          const cachedProfile = snapshot.staffProfiles?.find(
            (profile) => profile.id === sessionUserId,
          );
          if (
            snapshot.currentUserId === sessionUserId &&
            cachedProfile?.active &&
            staffRoles.has(cachedProfile.role)
          ) {
            applySnapshot(snapshot);
            setLastSyncedAt(cached.savedAt);
            hasCache = true;
          }
        } catch {
          /* Ignore malformed or obsolete cache records. */
        }
      }
      if (hasCache) await refreshQueueCount(sessionUserId);
      if (!active) return;

      try {
        const response = await fetch("/api/system/status", { cache: "no-store" });
        const payload = (await response.json()) as {
          status?: string;
          message?: string;
        };
        if (!active) return;
        if (payload.status !== "connected") {
          setConnectionError(
            payload.message || "The live staff database is unavailable.",
          );
          setDataState(hasCache ? "offline" : "error");
          return;
        }
        try {
          /* Session verification above prevents a logged-out page load from
             consuming retry attempts on genuine queued offline sales. */
          await flushQueuedWork();
          await loadLiveData();
        } catch (error) {
          if (error instanceof StaffAccessError) {
            if (active) await rejectStaffSession();
            return;
          }
          if (active) {
            setConnectionError(
              error instanceof Error
                ? error.message
                : "The live staff workspace could not be loaded.",
            );
            setDataState(hasCache ? "offline" : "error");
          }
        }
      } catch (error) {
        if (active) {
          setConnectionError(
            error instanceof Error
              ? error.message
              : "The live staff database could not be reached.",
          );
          setDataState(hasCache ? "offline" : "error");
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [
    loadLiveData,
    flushQueuedWork,
    applySnapshot,
    refreshQueueCount,
    rejectStaffSession,
    connectionAttempt,
  ]);

  /* Auto-sync: push queued sales the moment connectivity returns (or on the
     minute), and pull a fresh workspace as a safety net alongside realtime.
     A pull failure while live degrades to offline instead of erroring. */
  useEffect(() => {
    if (dataState !== "live" && dataState !== "offline") return;
    let cancelled = false;
    let running = false;
    const attempt = async () => {
      if (cancelled || running) return;
      running = true;
      try {
        await flushQueuedWork();
        await loadLiveData();
      } catch (error) {
        if (cancelled) return;
        if (error instanceof StaffAccessError) {
          await rejectStaffSession();
        } else {
          setDataState("offline");
        }
      } finally {
        running = false;
      }
    };
    const onOnline = () => {
      void attempt();
    };
    window.addEventListener("online", onOnline);
    const interval = window.setInterval(() => {
      void attempt();
    }, 60_000);
    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      window.clearInterval(interval);
    };
  }, [dataState, flushQueuedWork, loadLiveData, rejectStaffSession]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    const client = clientRef.current;
    if (dataState !== "live" || !client) return;

    const refresh = () => {
      void loadLiveData().catch((error: unknown) => {
        if (error instanceof StaffAccessError) {
          void rejectStaffSession();
        } else {
          setDataState("offline");
        }
      });
    };
    const channel = client
      .channel("admin-inventory-workspace")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "inventory_balances" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "stock_movements" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "purchase_orders" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "orders" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "returns" },
        refresh,
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles" },
        refresh,
      )
      .subscribe();

    return () => {
      void client.removeChannel(channel);
    };
  }, [dataState, loadLiveData, rejectStaffSession]);

  const query = search.trim().toLowerCase();

  const visibleInventory = useMemo(() => {
    return inventory.filter((item) => {
      const matchesFilter =
        filter === "All stock" ||
        filter === "all" ||
        (filter === "Healthy" && !needsReorder(item)) ||
        (filter === "Needs reorder" && needsReorder(item)) ||
        (filter === "Low stock" && isLowStock(item)) ||
        (filter === "Out of stock" && isOutOfStock(item)) ||
        (filter === "Live" && item.published) ||
        (filter === "Hidden" && !item.published) ||
        (filter === "Missing cost" && !hasKnownCost(item)) ||
        (filter === "Negative margin" &&
          marginState(item.price, item.unitCost) === "negative");
      const matchesCategory =
        categoryFilter === "all" || item.category === categoryFilter;
      const matchesSearch =
        !query ||
        item.product.toLowerCase().includes(query) ||
        item.variant.toLowerCase().includes(query) ||
        item.sku.toLowerCase().includes(query) ||
        item.barcode.toLowerCase().includes(query) ||
        item.category.toLowerCase().includes(query) ||
        item.brand.toLowerCase().includes(query);
      return matchesFilter && matchesCategory && matchesSearch;
    });
  }, [categoryFilter, filter, inventory, query]);

  /* Grouped over the FILTERED list on purpose: a search that matches one
     variant surfaces its parent showing only the matching variants. */
  const visibleProductGroups = useMemo<ProductGroupRow[]>(() => {
    const byProduct = new Map<string, InventoryItem[]>();
    for (const item of visibleInventory) {
      const list = byProduct.get(item.productId);
      if (list) list.push(item);
      else byProduct.set(item.productId, [item]);
    }
    return [...byProduct.entries()].map(([productId, variants]) => {
      variants.sort((a, b) => a.variant.localeCompare(b.variant));
      const first = variants[0];
      const knownMargins = variants
        .map((variant) => marginPercentOf(variant))
        .filter((margin): margin is number => margin !== null);
      return {
        productId,
        product: first.product,
        brand: first.brand,
        category: first.category,
        supplierName:
          variants.find((variant) => variant.supplierName)?.supplierName ?? "",
        imageUrl: first.imageUrl,
        published: first.published,
        variants,
        minPrice: Math.min(...variants.map((variant) => variant.price)),
        maxPrice: Math.max(...variants.map((variant) => variant.price)),
        minCost: Math.min(...variants.map((variant) => variant.unitCost)),
        maxCost: Math.max(...variants.map((variant) => variant.unitCost)),
        bestMargin: knownMargins.length ? Math.max(...knownMargins) : null,
        totalAvailable: variants.reduce(
          (sum, variant) => sum + variant.available,
          0,
        ),
        anyLow: variants.some(needsReorder),
        anyOut: variants.some(isOutOfStock),
      };
    });
  }, [visibleInventory]);

  const productCategoryChoices = useMemo(() => {
    const names = new Set<string>();
    for (const option of categoryOptions) names.add(option.name);
    for (const item of inventory) if (item.category) names.add(item.category);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [categoryOptions, inventory]);

  const totals = useMemo(() => {
    const onHand = inventory.reduce((sum, item) => sum + item.onHand, 0);
    const available = inventory.reduce((sum, item) => sum + item.available, 0);
    const damaged = inventory.reduce((sum, item) => sum + item.damaged, 0);
    const incoming = inventory.reduce((sum, item) => sum + item.inTransit, 0);
    const value = inventory.reduce((sum, item) => sum + item.onHand * item.unitCost, 0);
    /* needsReorder = lowStock + outOfStock; the tiles, the sidebar badge and
       the Products filter labels all read these same three figures. */
    const needsReorderCount = inventory.filter(needsReorder).length;
    const lowStock = inventory.filter(isLowStock).length;
    const outOfStock = inventory.filter(isOutOfStock).length;
    return {
      onHand,
      available,
      damaged,
      incoming,
      value,
      needsReorder: needsReorderCount,
      lowStock,
      outOfStock,
    };
  }, [inventory]);
  /* Products vs variants: the inventory list is one row per variant, and the
     Products page groups those by product. Every "N products" figure on the
     Overview and reports reads from here so the two pages agree. */
  const catalog = useMemo(() => catalogCounts(inventory), [inventory]);

  /* Real last-7-days in/out series for the overview chart, bucketed from the
     movement ledger by local day. Heights are relative to the busiest day. */
  const movementSeries = useMemo(() => {
    const days: {
      day: string;
      label: string;
      in: number;
      out: number;
      displayIn: number;
      displayOut: number;
    }[] = [];
    for (let offset = 6; offset >= 0; offset--) {
      const date = new Date();
      date.setDate(date.getDate() - offset);
      days.push({
        day: localDay(date.toISOString()),
        label:
          offset === 0
            ? "Today"
            : new Intl.DateTimeFormat("en-BD", { weekday: "short" }).format(date),
        in: 0,
        out: 0,
        displayIn: 0,
        displayOut: 0,
      });
    }
    const byDay = new Map(days.map((entry) => [entry.day, entry]));
    /* Physical counts (and huge one-off corrections) crush the 7-day bars —
       keep them out of the overview chart so day-to-day receive/sale still
       reads. The movement log still shows every count. */
    for (const movement of movements) {
      const kind = movement.type.toLowerCase();
      if (kind === "count" || kind.includes("count")) continue;
      const entry = byDay.get(localDay(movement.occurredAt));
      if (!entry) continue;
      if (movement.quantity >= 0) entry.in += movement.quantity;
      else entry.out += Math.abs(movement.quantity);
    }
    const magnitudes = days
      .flatMap((entry) => [entry.in, entry.out])
      .filter((value) => value > 0)
      .sort((a, b) => a - b);
    const typical =
      magnitudes.length === 0
        ? 1
        : magnitudes[Math.min(magnitudes.length - 1, Math.floor(magnitudes.length * 0.75))];
    /* Soft-cap outliers so a leftover spike cannot flatten every other bar. */
    const softCap = Math.max(typical * 8, 1);
    for (const entry of days) {
      entry.displayIn = Math.min(entry.in, softCap);
      entry.displayOut = Math.min(entry.out, softCap);
    }
    const peak = Math.max(
      1,
      ...days.map((entry) => Math.max(entry.displayIn, entry.displayOut)),
    );
    const total = days.reduce(
      (sum, entry) => ({ in: sum.in + entry.in, out: sum.out + entry.out }),
      { in: 0, out: 0 },
    );
    return { days, peak, total };
  }, [movements]);

  const currentStaffProfile = useMemo(
    () =>
      staffProfiles.find((profile) => profile.id === currentUserId) ?? null,
    [currentUserId, staffProfiles],
  );
  const hasActiveStaffProfile = currentStaffProfile?.active === true;
  const canManageOperations =
    hasActiveStaffProfile &&
    (currentStaffProfile.role === "admin" || currentStaffProfile.role === "manager");
  const canDeleteOrders =
    hasActiveStaffProfile && currentStaffProfile.role === "admin";
  const canManageAccess = canDeleteOrders;

  const retryFailedSales = async () => {
    const client = clientRef.current ?? createClient();
    clientRef.current = client;
    setProcessing(true);
    try {
      const { data, error } = await client.auth.getSession();
      if (error) throw error;
      const ownerId = data.session?.user.id;
      if (
        !ownerId ||
        ownerId !== currentUserId ||
        !currentStaffProfile?.active ||
        !staffRoles.has(currentStaffProfile.role)
      ) {
        throw new StaffAccessError();
      }
      if (dataState === "live") {
        await requireActiveStaffProfile(client, ownerId);
      }
      const reset = await retryFailedOutboxEntries(ownerId);
      await refreshQueueCount(ownerId);
      setDismissedSyncNotice(null);
      if (!reset) {
        setToast("No failed sales are available to retry.");
        return;
      }
      if (dataState === "live") {
        await flushQueuedWork();
        await loadLiveData();
        setToast(`${reset} failed ${reset === 1 ? "sale" : "sales"} retried.`);
      } else {
        setToast(
          `${reset} ${reset === 1 ? "sale is" : "sales are"} ready to retry when the connection returns.`,
        );
      }
    } catch (error) {
      if (error instanceof StaffAccessError) {
        await rejectStaffSession();
      } else {
        setToast(
          error instanceof Error ? error.message : "Failed sales could not be retried.",
        );
      }
    } finally {
      setProcessing(false);
    }
  };

  const visibleNavigation = useMemo(
    () =>
      navigation
        /* The trash is only for the people who can delete. */
        .filter((entry) => entry.id !== "trash" || canManageOperations)
        .map((entry) =>
          entry.id === "hero" && entry.children
            ? {
                ...entry,
                children: entry.children.filter(
                  (child) => canManageOperations || child.id === "access",
                ),
              }
            : entry,
        ),
    [canManageOperations],
  );

  useEffect(() => {
    const opsOnlySections = new Set([
      "hero", "homepage", "content", "popup", "coupons", "links", "delivery",
      "maintenance", "connect", "listings", "backup",
    ]);
    if (canManageOperations || !opsOnlySections.has(section)) {
      return;
    }
    setHeroDirty(false);
    setHomepageDirty(false);
    setContentDirty(false);
    setPopupDirty(false);
    setLinksDirty(false);
    setSection("access");
    if (typeof window !== "undefined") {
      window.history.replaceState({ section: "access" }, "", "#access");
    }
  }, [canManageOperations, section]);
  /* Deep links: browser Back/Forward and shared #section hashes. */
  useEffect(() => {
    const syncFromUrl = () => {
      const parsed = parseAdminSectionHash(window.location.hash);
      if (!parsed) return;
      setSection((current) => (current === parsed ? current : parsed));
    };
    if (!window.location.hash) {
      window.history.replaceState({ section }, "", adminSectionHash(section));
    } else {
      syncFromUrl();
    }
    window.addEventListener("popstate", syncFromUrl);
    window.addEventListener("hashchange", syncFromUrl);
    return () => {
      window.removeEventListener("popstate", syncFromUrl);
      window.removeEventListener("hashchange", syncFromUrl);
    };
    // section only seeds replaceState on first mount when hash empty
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (canManageOperations) return;
    if (activeWorkflow && managerWorkflows.has(activeWorkflow)) {
      setActiveWorkflow(null);
      setWorkflowItem(null);
      setWorkflowSupplier(null);
      setSelectedPurchaseOrder(null);
    }
    setOrderEdit(null);
    setBulkEditOpen(false);
  }, [activeWorkflow, canManageOperations]);

  const returnSummary = useMemo(
    () => ({
      awaiting: returns.filter(
        (record) =>
          record.status === "Requested" || record.status === "Inspected",
      ).length,
      restocked: returns
        .filter(
          (record) =>
            record.status === "Completed" && record.disposition === "Restock",
        )
        .reduce((sum, record) => sum + record.quantity, 0),
    }),
    [returns],
  );

  const customers = useMemo(
    () =>
      mergeCustomers(aggregateCustomers(orders), manualCustomers).map(
        (customer) =>
          customer.id && customerPhotos[customer.id]
            ? { ...customer, photoUrl: customerPhotos[customer.id] }
            : customer,
      ),
    [orders, manualCustomers, customerPhotos],
  );
  const purchaseLines = useMemo(
    () => flattenPurchaseLines(purchaseOrders),
    [purchaseOrders],
  );
  const pricing = useMemo(() => pricingSummary(inventory), [inventory]);
  const daily = useMemo(
    () => summarizeDay(orders, movements, reportDate),
    [orders, movements, reportDate],
  );
  const monthly = useMemo(() => monthlyLive ?? [], [monthlyLive]);
  const thisMonth = useMemo(
    () =>
      monthly.find(
        (row) => row.month === localDay(new Date().toISOString()).slice(0, 7),
      ) ?? null,
    [monthly],
  );

  const visibleOrders = useMemo(() => {
    return orders.filter((order) => {
      const matchesFilter =
        filter === "all" ||
        filter === "All stock" ||
        (filter === "open" &&
          ((order.status !== "fulfilled" &&
            order.status !== "cancelled" &&
            order.status !== "refunded") ||
            /* A due sale handed over but not yet paid still needs attention. */
            (order.status === "fulfilled" &&
              order.paymentMethod === "due" &&
              hasOutstandingOrderPayment(order)))) ||
        order.status === filter;
      const matchesSearch =
        !query ||
        order.orderNumber.toLowerCase().includes(query) ||
        order.customer.toLowerCase().includes(query) ||
        (order.address ?? "").toLowerCase().includes(query) ||
        (order.paymentMethod ?? "").toLowerCase().includes(query) ||
        order.status.replaceAll("_", " ").includes(query);
      return matchesFilter && matchesSearch;
    });
  }, [filter, orders, query]);

  const visibleCustomers = useMemo(() => {
    return customers.filter((customer) => {
      const matchesFilter =
        filter === "all" ||
        filter === "All stock" ||
        (filter === "repeat" && customer.orders > 1) ||
        (filter === "new" && customer.orders === 1) ||
        (filter === "contact" && customer.orders === 0);
      const matchesSearch =
        !query ||
        customer.name.toLowerCase().includes(query) ||
        (customer.phone ?? "").toLowerCase().includes(query) ||
        (customer.email ?? "").toLowerCase().includes(query) ||
        customer.address.toLowerCase().includes(query);
      return matchesFilter && matchesSearch;
    });
  }, [customers, filter, query]);

  const visiblePurchaseOrders = useMemo(() => {
    return purchaseOrders.filter((order) => {
      const matchesFilter =
        filter === "all" ||
        filter === "All stock" ||
        order.status.toLowerCase().replaceAll(" ", "-") === filter ||
        order.status === filter;
      const matchesSearch =
        !query ||
        order.number.toLowerCase().includes(query) ||
        order.supplier.toLowerCase().includes(query) ||
        order.status.toLowerCase().includes(query);
      return matchesFilter && matchesSearch;
    });
  }, [filter, purchaseOrders, query]);

  const visiblePurchaseLines = useMemo(() => {
    return purchaseLines.filter((line) => {
      const matchesFilter =
        filter === "all" ||
        filter === "All stock" ||
        line.status.toLowerCase().replaceAll(" ", "-") === filter ||
        line.status === filter;
      const matchesSearch =
        !query ||
        line.orderNumber.toLowerCase().includes(query) ||
        line.supplier.toLowerCase().includes(query) ||
        line.label.toLowerCase().includes(query) ||
        line.status.toLowerCase().includes(query);
      return matchesFilter && matchesSearch;
    });
  }, [filter, purchaseLines, query]);

  const visibleReturns = useMemo(() => {
    return returns.filter((record) => {
      const matchesFilter =
        filter === "all" ||
        filter === "All stock" ||
        record.status.toLowerCase() === filter ||
        record.disposition.toLowerCase() === filter;
      const matchesSearch =
        !query ||
        record.number.toLowerCase().includes(query) ||
        record.item.toLowerCase().includes(query) ||
        record.source.toLowerCase().includes(query) ||
        record.status.toLowerCase().includes(query) ||
        record.disposition.toLowerCase().includes(query);
      return matchesFilter && matchesSearch;
    });
  }, [filter, query, returns]);

  const visibleSuppliers = useMemo(() => {
    return suppliers.filter((supplier) => {
      const matchesFilter =
        filter === "all" ||
        filter === "All stock" ||
        (filter === "active" && supplier.active) ||
        (filter === "inactive" && !supplier.active);
      const matchesSearch =
        !query ||
        supplier.name.toLowerCase().includes(query) ||
        supplier.companyType.toLowerCase().includes(query) ||
        supplier.contact.toLowerCase().includes(query) ||
        supplier.phone.toLowerCase().includes(query) ||
        supplier.email.toLowerCase().includes(query);
      return matchesFilter && matchesSearch;
    });
  }, [filter, query, suppliers]);

  const visibleStaff = useMemo(() => {
    return staffProfiles.filter((profile) => {
      const matchesFilter =
        filter === "all" ||
        filter === "All stock" ||
        (filter === "active" && profile.active) ||
        (filter === "inactive" && !profile.active) ||
        profile.role === filter;
      const matchesSearch =
        !query ||
        profile.fullName.toLowerCase().includes(query) ||
        profile.phone.toLowerCase().includes(query) ||
        profile.role.toLowerCase().includes(query);
      return matchesFilter && matchesSearch;
    });
  }, [filter, query, staffProfiles]);

  const visibleDailyOrders = useMemo(() => {
    return daily.orders.filter((order) => {
      const matchesFilter =
        filter === "all" ||
        filter === "All stock" ||
        order.status === filter;
      const matchesSearch =
        !query ||
        order.orderNumber.toLowerCase().includes(query) ||
        order.customer.toLowerCase().includes(query) ||
        (order.address ?? "").toLowerCase().includes(query) ||
        (order.paymentMethod ?? "").toLowerCase().includes(query) ||
        order.status.replaceAll("_", " ").includes(query);
      return matchesFilter && matchesSearch;
    });
  }, [daily.orders, filter, query]);

  const visibleMovements = useMemo(() => {
    const source = section === "daily" ? daily.movements : movements;
    if (!query) return source;
    return source.filter(
      (movement) =>
        movement.type.toLowerCase().includes(query) ||
        movement.item.toLowerCase().includes(query) ||
        movement.reference.toLowerCase().includes(query),
    );
  }, [daily.movements, movements, query, section]);

  const listResetKey = `${section}|${query}|${filter}|${categoryFilter}`;
  const productsTable = useSortedPage(
    visibleProductGroups,
    productGroupSortAccessors,
    "product",
    listResetKey,
  );
  /* The page's variants, flattened, so selection still works per variant. */
  const productsPageVariants = useMemo(
    () => productsTable.pageItems.flatMap((group) => group.variants),
    [productsTable.pageItems],
  );
  const ordersTable = useSortedPage(
    visibleOrders,
    orderSortAccessors,
    "placedAt",
    listResetKey,
    "desc",
  );
  const customersTable = useSortedPage(
    visibleCustomers,
    customerSortAccessors,
    "name",
    listResetKey,
  );
  const dailyOrdersTable = useSortedPage(
    visibleDailyOrders,
    orderSortAccessors,
    "placedAt",
    listResetKey,
    "desc",
  );
  const monthlyTable = useSortedPage(
    monthly,
    monthlySortAccessors,
    "month",
    listResetKey,
    "desc",
  );
  const purchaseOrdersTable = useSortedPage(
    visiblePurchaseOrders,
    purchaseOrderSortAccessors,
    "number",
    listResetKey,
    "desc",
  );
  const purchaseLinesTable = useSortedPage(
    visiblePurchaseLines,
    purchaseLineSortAccessors,
    "date",
    listResetKey,
    "desc",
  );
  const returnsTable = useSortedPage(
    visibleReturns,
    returnSortAccessors,
    "number",
    listResetKey,
    "desc",
  );
  const suppliersTable = useSortedPage(
    visibleSuppliers,
    supplierSortAccessors,
    "name",
    listResetKey,
  );
  const staffTable = useSortedPage(
    visibleStaff,
    staffSortAccessors,
    "name",
    listResetKey,
  );
  const pricingTable = useSortedPage(
    visibleInventory,
    inventorySortAccessors,
    "potential",
    listResetKey,
    "desc",
  );

  /* One selection per list. The reset key is the same one the tables page
     from, so changing section, search, or filter empties the selection at the
     same moment it changes what is on screen. */
  const productsSelection = useRowSelection(
    visibleInventory,
    productsPageVariants,
    (item) => item.id,
    listResetKey,
  );

  /* Which multi-variant products are unfolded. A search auto-expands every
     matched group so the hit is visible without digging; clearing it (or
     changing section/filter) folds everything back up. */
  const [expandedProducts, setExpandedProducts] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const [prevExpandReset, setPrevExpandReset] = useState(listResetKey);
  if (prevExpandReset !== listResetKey) {
    setPrevExpandReset(listResetKey);
    setExpandedProducts(
      query
        ? new Set(
            visibleProductGroups
              .filter((group) => group.variants.length > 1)
              .map((group) => group.productId),
          )
        : new Set(),
    );
  }
  const toggleExpanded = (productId: string) =>
    setExpandedProducts((current) => {
      const next = new Set(current);
      if (!next.delete(productId)) next.add(productId);
      return next;
    });
  const ordersSelection = useRowSelection(
    visibleOrders,
    ordersTable.pageItems,
    (order) => order.id,
    listResetKey,
  );
  const customersSelection = useRowSelection(
    visibleCustomers,
    customersTable.pageItems,
    customerKey,
    listResetKey,
  );
  const dailyOrdersSelection = useRowSelection(
    visibleDailyOrders,
    dailyOrdersTable.pageItems,
    (order) => order.id,
    listResetKey,
  );
  const monthlySelection = useRowSelection(
    monthly,
    monthlyTable.pageItems,
    (row) => row.month,
    listResetKey,
  );
  const purchaseOrdersSelection = useRowSelection(
    visiblePurchaseOrders,
    purchaseOrdersTable.pageItems,
    (order) => order.id,
    listResetKey,
  );
  const purchaseLinesSelection = useRowSelection(
    visiblePurchaseLines,
    purchaseLinesTable.pageItems,
    (line) => line.id,
    listResetKey,
  );
  const returnsSelection = useRowSelection(
    visibleReturns,
    returnsTable.pageItems,
    (record) => record.id,
    listResetKey,
  );
  const suppliersSelection = useRowSelection(
    visibleSuppliers,
    suppliersTable.pageItems,
    (supplier) => supplier.id,
    listResetKey,
  );
  const staffSelection = useRowSelection(
    visibleStaff,
    staffTable.pageItems,
    (profile) => profile.id,
    listResetKey,
  );
  const pricingSelection = useRowSelection(
    visibleInventory,
    pricingTable.pageItems,
    (item) => item.id,
    listResetKey,
  );

  const searchPlaceholder =
    section === "orders" || section === "daily"
      ? "Search orders or customers…"
      : section === "customers"
        ? "Search customers, phone, address…"
        : section === "purchasing" || section === "purchase_lines"
          ? "Search POs, vendors, products…"
          : section === "suppliers"
            ? "Search vendors…"
            : section === "returns"
              ? "Search returns…"
              : section === "access"
                  ? "Search team members…"
                  : "Search products, SKUs, barcodes";

  /* Tabs shown under the topbar when the open section lives inside a grouped
     nav entry (Purchasing, Reports, Settings). */
  const sectionTabs =
    visibleNavigation.find((entry) =>
      entry.children?.some((child) => child.id === section),
    )?.children ?? null;

  useEffect(() => {
    if (!profileOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (
        profileMenuRef.current &&
        !profileMenuRef.current.contains(event.target as Node)
      ) {
        setProfileOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setProfileOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [profileOpen]);

  /* The same columns either way. selectedOnly narrows each branch's source to
     what is ticked, so "Export" in the toolbar and "Export" in the bulk bar
     can never disagree about what a row looks like. */
  const exportCurrentSection = (selectedOnly = false) => {
    let headers: string[];
    let rows: CsvCell[][];

    const onlySelected = <T,>(
      source: T[],
      selection: RowSelection,
      getId: (row: T) => string,
    ) => (selectedOnly ? source.filter((row) => selection.isSelected(getId(row))) : source);

    /* The chain below ends in a bare else that assumes staff access, so a
       section with nothing tabular to export has to bail out first or it
       downloads the staff list instead. */
    if (section === "hero") {
      setToast("The hero banner has nothing to export.");
      return;
    }

    if (section === "homepage") {
      setToast("Homepage sections have nothing to export.");
      return;
    }

    if (section === "content") {
      setToast("Homepage content has nothing to export.");
      return;
    }

    if (section === "connect") {
      setToast("Connect AI has nothing to export.");
      return;
    }

    if (section === "delivery") {
      setToast("Delivery charges have nothing to export.");
      return;
    }

    if (section === "overview") {
      headers = ["Movement", "Reference", "Item", "Quantity", "Time"];
      rows = movements.map((movement) => [
        movement.type,
        movement.reference,
        movement.item,
        movement.quantity,
        movement.time,
      ]);
    } else if (
      section === "products" ||
      section === "reports"
    ) {
      headers = [
        "Product",
        "Variant",
        "SKU",
        "Barcode",
        "Brand",
        "Vendor",
        "On hand",
        "Reserved",
        "Damaged",
        "In transit",
        "Available",
        "Reorder point",
        "Buy rate BDT",
        "Sell rate BDT",
        "Profit per unit BDT",
        "Margin percent",
      ];
      const inventoryRows =
        section === "products"
          ? onlySelected(visibleInventory, productsSelection, (item) => item.id)
          : /* pricingSelection is built over visibleInventory, so exporting
               `inventory` here sent rows the table was not showing and the
               toast counted them. */
            onlySelected(visibleInventory, pricingSelection, (item) => item.id);
      rows = inventoryRows.map((item) => [
        item.product,
        item.variant,
        item.sku,
        item.barcode,
        item.brand,
        item.supplierName,
        item.onHand,
        item.reserved,
        item.damaged,
        item.inTransit,
        item.available,
        item.reorder,
        item.unitCost,
        item.price,
        hasKnownCost(item) ? item.price - item.unitCost : "",
        marginPercentOf(item) === null
          ? ""
          : Math.round(marginPercentOf(item) as number),
      ]);
    } else if (section === "customers") {
      headers = [
        "Customer",
        "Phone",
        "Address",
        "Orders",
        "Items",
        "Total spent BDT",
        "Due BDT",
        "Last order",
      ];
      rows = onlySelected(customers, customersSelection, customerKey).map((customer) => [
        customer.name,
        customer.phone || "—",
        customer.address,
        customer.orders,
        customer.items,
        customer.totalSpent,
        customer.due,
        localDay(customer.lastOrderIso),
      ]);
    } else if (section === "daily") {
      headers = ["Type", "Reference", "Detail", "Quantity", "Amount BDT", "Time"];
      rows = [
        ...onlySelected(daily.orders, dailyOrdersSelection, (order) => order.id).map((order): CsvCell[] => [
          "Order",
          order.orderNumber,
          `${order.customer} · ${order.status.replaceAll("_", " ")}`,
          order.items,
          order.total,
          order.placedAt,
        ]),
        ...daily.movements.map((movement): CsvCell[] => [
          "Stock movement",
          movement.reference,
          `${movement.type} · ${movement.item}`,
          movement.quantity,
          "",
          movement.time,
        ]),
      ];
    } else if (section === "monthly") {
      headers = [
        "Month",
        "Orders",
        "Revenue BDT",
        "Profit BDT",
        "Margin percent",
        "Purchases BDT",
      ];
      rows = onlySelected(monthly, monthlySelection, (row) => row.month).map((row) => [
        row.month,
        row.orders,
        Math.round(row.revenue),
        Math.round(row.profit),
        row.revenue > 0 ? Math.round((row.profit / row.revenue) * 100) : 0,
        Math.round(row.purchases),
      ]);
    } else if (section === "orders") {
      headers = [
        "Order",
        "Customer",
        "Status",
        "Items",
        "Total BDT",
        "Placed",
        "Address",
        "Payment method",
        "Payment status",
      ];
      rows = onlySelected(orders, ordersSelection, (order) => order.id).map((order) => [
        order.orderNumber,
        order.customer,
        order.status.replaceAll("_", " "),
        order.items,
        order.total,
        order.placedAt,
        order.address,
        order.paymentMethod,
        order.paymentStatus,
      ]);
    } else if (section === "purchasing") {
      headers = [
        "Purchase order",
        "Vendor",
        "Expected",
        "Items",
        "Total BDT",
        "Status",
        "Units",
        "Notes",
      ];
      rows = onlySelected(purchaseOrders, purchaseOrdersSelection, (order) => order.id).map((order) => [
        order.number,
        order.supplier,
        order.expected,
        order.items,
        order.total,
        order.status,
        order.units,
        order.notes,
      ]);
    } else if (section === "purchase_lines") {
      headers = [
        "Date",
        "Order",
        "Vendor",
        "Product",
        "Received",
        "Ordered",
        "Buy rate BDT",
        "Line total BDT",
        "Status",
      ];
      rows = onlySelected(purchaseLines, purchaseLinesSelection, (line) => line.id).map((line) => [
        localDay(line.createdAt),
        line.orderNumber,
        line.supplier,
        line.label,
        line.received,
        line.ordered,
        line.unitCost,
        line.total,
        line.status,
      ]);
    } else if (section === "returns") {
      headers = [
        "Return",
        "Item",
        "Source",
        "Quantity",
        "Disposition",
        "Status",
      ];
      rows = onlySelected(returns, returnsSelection, (record) => record.id).map((record) => [
        record.number,
        record.item,
        record.source,
        record.quantity,
        record.disposition,
        record.status,
      ]);
    } else if (section === "suppliers") {
      headers = [
        "Supplier",
        "Company type",
        "Contact",
        "Phone",
        "Email",
        "Products",
        "Purchased BDT",
        "Terms or lead time",
        "Active",
      ];
      rows = onlySelected(suppliers, suppliersSelection, (supplier) => supplier.id).map((supplier) => [
        supplier.name,
        supplier.companyType || "—",
        supplier.contact,
        supplier.phone,
        supplier.email,
        supplier.products,
        supplier.purchased,
        supplier.leadTime,
        supplier.active ? "Yes" : "No",
      ]);
    } else {
      headers = ["Staff member", "Phone", "Role", "Active", "Joined"];
      rows = onlySelected(staffProfiles, staffSelection, (profile) => profile.id).map((profile) => [
        profile.fullName,
        profile.phone,
        profile.role,
        profile.active ? "Yes" : "No",
        profile.joinedAt,
      ]);
    }

    const date = new Date().toISOString().slice(0, 10);
    downloadCsv(
      `adhel-${section}-${date}`,
      buildCsv(headers, rows),
    );
    setToast(`${rows.length} ${section.replaceAll("_", " ")} records exported.`);
  };

  /* Guards every route out of an editor that batches its saves. The storefront
     links in the sidebar and top bar need the same check because a client-side
     navigation never fires the beforeunload those sections register. */
  const confirmLeavingEditor = (next: AdminSection | null) => {
    if (section === "hero" && heroDirty && next !== "hero") {
      return window.confirm("Discard unsaved hero banner changes?");
    }
    if (section === "homepage" && homepageDirty && next !== "homepage") {
      return window.confirm("Discard unsaved homepage section changes?");
    }
    if (section === "content" && contentDirty && next !== "content") {
      return window.confirm("Discard unsaved homepage content changes?");
    }
    if (section === "popup" && popupDirty && next !== "popup") {
      return window.confirm("Discard unsaved pop-up offer changes?");
    }
    if (section === "links" && linksDirty && next !== "links") {
      return window.confirm("Discard unsaved social media and payment changes?");
    }
    return true;
  };

  const chooseSection = (next: AdminSection) => {
    if (
      (next === "hero" ||
        next === "homepage" ||
        next === "content" ||
        next === "popup" ||
        next === "coupons" ||
        next === "links") &&
      !canManageOperations
    ) {
      setToast("Manager or administrator access is required to edit the storefront.");
      return;
    }
    if (!confirmLeavingEditor(next)) return;
    if (next !== "hero") setHeroDirty(false);
    if (next !== "homepage") setHomepageDirty(false);
    if (next !== "content") setContentDirty(false);
    if (next !== "popup") setPopupDirty(false);
    if (next !== "links") setLinksDirty(false);
    setSection(next);
    if (typeof window !== "undefined") {
      const nextHash = adminSectionHash(next);
      if (window.location.hash !== nextHash) {
        window.history.pushState({ section: next }, "", nextHash);
      }
    }
    setSidebarOpen(false);
    setSearch("");
    setProfileOpen(false);
    /* Orders opens on the ones still needing work; fulfilled orders stay a
       dropdown choice away rather than crowding the list. */
    setFilter(next === "overview" ? "All stock" : next === "orders" ? "open" : "all");
    setCategoryFilter("all");
  };

  /* New-order notifications: the bell in the top bar, the card that slides
     in, and the browser's desktop alert. Opening one lands on that order. */
  const orderCustomerNames = useMemo(() => {
    const names = new Map<string, string>();
    for (const order of orders) names.set(order.id, order.customer);
    return names;
  }, [orders]);
  const getNoticeClient = useCallback(() => clientRef.current, []);
  const openOrderNotice = (notice: OrderNotice) => {
    chooseSection("orders");
    setFilter("all");
    setSearch(notice.orderNumber);
  };
  const orderNotices = useOrderNotices({
    getClient: getNoticeClient,
    live: dataState === "live",
    customerNames: orderCustomerNames,
    onOpenOrder: openOrderNotice,
  });

  /* One status step, with no chrome around it: no spinner, no reload, no
     toast. The single-row button and runBulk both go through here, and each
     owns the reload — one per click, one per batch, rather than one per row. */
  const applyOrderStatus = async (
    order: AdminOrder,
    nextStatus: AdminOrder["status"],
    /* For a cancellation: the reason the customer will read. */
    note?: string,
  ) => {
    if (dataState !== "live" || !clientRef.current) {
      throw new Error(liveWriteRequired);
    }
    if (!orderStatusOptions(order).includes(nextStatus)) {
      throw new Error(
        `${orderStatusLabel(order.status)} orders cannot move to ${orderStatusLabel(nextStatus).toLowerCase()}.`,
      );
    }
    await updateOrderStatus(
      clientRef.current,
      order.id,
      nextStatus,
      nextStatus === "fulfilled"
        ? "Order handed to customer"
        : nextStatus === "processing"
          ? "Order preparation started"
          : nextStatus === "cancelled"
            ? note?.trim() || "Order cancelled from the staff panel"
            : "Payment manually confirmed",
    );
  };

  const advanceOrderTo = async (order: AdminOrder) => {
    const nextStatus = nextOrderStatus(order);
    if (!nextStatus) return;
    await applyOrderStatus(order, nextStatus);
  };

  const advanceOrder = async (order: AdminOrder) => {
    const nextStatus = nextOrderStatus(order);
    if (!nextStatus) return;

    setProcessing(true);
    try {
      await applyOrderStatus(order, nextStatus);
      if (dataState === "live" && clientRef.current) await loadLiveData();
      setToast(
        nextStatus === "fulfilled"
          ? "Order fulfilled and reserved stock deducted."
          : `Order moved to ${nextStatus.replaceAll("_", " ")}.`,
      );
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Order could not be updated.");
    } finally {
      setProcessing(false);
    }
  };

  /* Any status the database will actually accept from here, so the row menu
     never offers a step that comes back as an error. */
  const changeOrderStatus = async (
    order: AdminOrder,
    nextStatus: AdminOrder["status"],
    note?: string,
  ) => {
    /* A cancellation first asks why; the dialog calls back with the note. */
    if (nextStatus === "cancelled" && note === undefined) {
      setCancelRequest({ orders: [order], bulk: false });
      return;
    }

    setProcessing(true);
    try {
      await applyOrderStatus(order, nextStatus, note);
      if (dataState === "live" && clientRef.current) await loadLiveData();
      setToast(
        `${order.orderNumber} is now ${nextStatus.replaceAll("_", " ")}.`,
      );
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Order could not be updated.");
    } finally {
      setProcessing(false);
    }
  };

  /* Works on any order: the database puts remaining stock back on the shelf
     with reversing ledger entries before removing the record. A reversal the
     ledger refuses is skipped and reported rather than blocking the delete,
     and an order's return records go with it. */
  const deleteOrder = async (order: AdminOrder) => {
    if (!canDeleteOrders) {
      setToast("Only administrators can delete orders.");
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    if (
      !window.confirm(
        `Delete ${order.orderNumber} permanently? Any stock still tied to it goes back on the shelf, and the order disappears from reports. This cannot be undone.`,
      )
    ) {
      return;
    }
    setProcessing(true);
    try {
      await deleteStaffOrder(clientRef.current, order.id);
      await loadLiveData();
      setToast(`${order.orderNumber} deleted.`);
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "The order could not be deleted.",
      );
    } finally {
      setProcessing(false);
    }
  };

  /* A purchase order can go while nothing has physically moved: drafts,
     submitted orders, and cancelled ones. An approved order still holds
     incoming stock, so it is cancelled first (which removes that stock) and
     then deleted. Anything with a delivery on file stays — its receipts are
     stock records — and the database says so. Admin only, like orders. */
  const removePurchaseOrder = async (order: PurchaseOrder) => {
    if (!canDeleteOrders) {
      setToast("Only administrators can delete purchase orders.");
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    const cancelFirst = order.status === "Approved";
    if (
      !window.confirm(
        cancelFirst
          ? `Delete ${friendlyPoNumber(order.number)} permanently? Its incoming stock is removed first, then the order disappears from reports. This cannot be undone.`
          : `Delete ${friendlyPoNumber(order.number)} permanently? It disappears from reports. This cannot be undone.`,
      )
    ) {
      return;
    }
    setProcessing(true);
    let cancelled = false;
    try {
      const client = clientRef.current;
      if (cancelFirst) {
        await updatePurchaseOrderStatus(
          client,
          order.id,
          "cancelled",
          crypto.randomUUID(),
        );
        cancelled = true;
      }
      await deletePurchaseOrder(client, order.id);
      await loadLiveData();
      setToast(`${friendlyPoNumber(order.number)} deleted.`);
    } catch (error) {
      /* The cancel went through but the delete did not: show the order in
         its real state rather than the one the row still displays. */
      if (cancelled) await loadLiveData().catch(() => undefined);
      setToast(
        error instanceof Error
          ? error.message
          : "The purchase order could not be deleted.",
      );
    } finally {
      setProcessing(false);
    }
  };

  /* A paper copy for the file or to send with the vendor. Read-only, so it
     works for any staff member and on preview data alike. */
  const printPurchaseOrderRecord = (order: PurchaseOrder) => {
    const supplier = suppliers.find((item) => item.id === order.supplierId);
    const opened = printPurchaseOrder({
      shop: {
        name: "Adhel Mart",
        phone: STORE_CONTACT.whatsapp,
        email: STORE_CONTACT.email,
      },
      order: {
        number: order.number,
        status: order.status,
        createdAt: order.createdAt,
        expected: order.expectedAt,
        notes: order.notes,
        total: order.total,
        lines: order.lines.map((line) => ({
          label: line.label,
          ordered: line.ordered,
          received: line.received,
          unitCost: line.unitCost,
        })),
      },
      vendor: supplier
        ? {
            name: supplier.name,
            contact: supplier.contact,
            phone: supplier.phone,
            email: supplier.email,
          }
        : { name: order.supplier },
      printedAt: new Date().toISOString(),
    });
    if (!opened) setToast("Allow pop-ups to print the purchase order.");
  };

  /* Everything a row's menu can do to an order. Print is read-only and open
     to all staff; the rest follows the same gates as the row button. */
  const purchaseOrderMenuActions = (order: PurchaseOrder) => {
    const actions: Array<{
      label: string;
      onClick: () => void;
      danger?: boolean;
      disabled?: boolean;
    }> = [];
    const advance = purchaseOrderActionLabel(order.status);
    if (canManageOperations && advance) {
      actions.push({
        label: advance,
        disabled: processing,
        onClick: () => void advancePurchaseOrder(order),
      });
    }
    if (
      canManageOperations &&
      (order.status === "Draft" || order.status === "Submitted")
    ) {
      actions.push({
        label: "Edit order",
        disabled: processing,
        onClick: () => openWorkflow("purchase_order", order),
      });
    }
    actions.push({
      label: "Print",
      onClick: () => printPurchaseOrderRecord(order),
    });
    if (
      canManageOperations &&
      ["Draft", "Submitted", "Approved", "Part received"].includes(order.status)
    ) {
      actions.push({
        label: "Cancel order",
        danger: true,
        disabled: processing,
        onClick: () => void advancePurchaseOrder(order, "cancelled"),
      });
    }
    if (
      canDeleteOrders &&
      ["Draft", "Submitted", "Approved", "Cancelled"].includes(order.status)
    ) {
      actions.push({
        label: "Delete order",
        danger: true,
        disabled: processing,
        onClick: () => void removePurchaseOrder(order),
      });
    }
    return actions;
  };

  /* A line can be edited or removed only while its order is still a plan
     (Draft or Submitted). After approval each line is an incoming-stock
     record and a received line is a receipt; those change by cancelling or
     receiving the order, never by editing the line. */
  const purchaseLineEditable = (line: PurchaseLine) =>
    line.status === "Draft" || line.status === "Submitted";

  const purchaseLineLockedReason = (line: PurchaseLine) =>
    line.status === "Cancelled"
      ? "This order was cancelled; its lines are kept for the record."
      : line.status === "Received"
        ? "Received lines are stock records and cannot be changed."
        : "Approved or part-received lines are stock records. Cancel or receive the order instead.";

  const purchaseLineOrder = (line: PurchaseLine) =>
    purchaseOrders.find((order) => order.id === line.purchaseOrderId) ?? null;

  const editPurchaseLine = (line: PurchaseLine) => {
    const order = purchaseLineOrder(line);
    if (!order) {
      setToast(`${line.orderNumber} is no longer loaded. Refresh and try again.`);
      return;
    }
    openWorkflow("purchase_order", order);
  };

  /* Removing a line rewrites the order with the other lines kept as they
     are. An order cannot exist with no lines, so removing the last one
     becomes a cancel of the whole order — asked as such, once. */
  const deletePurchaseLine = async (line: PurchaseLine) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    if (!purchaseLineEditable(line)) {
      setToast(purchaseLineLockedReason(line));
      return;
    }
    const order = purchaseLineOrder(line);
    if (!order) {
      setToast(`${line.orderNumber} is no longer loaded. Refresh and try again.`);
      return;
    }
    const remaining = order.lines.filter((item) => item.id !== line.id);
    const lastLine = remaining.length === 0;
    if (
      !window.confirm(
        lastLine
          ? `${line.label} is the only line on ${friendlyPoNumber(order.number)}; cancel the whole order instead?`
          : `Remove ${line.label} from ${friendlyPoNumber(order.number)}?`,
      )
    ) {
      return;
    }
    setProcessing(true);
    try {
      const client = clientRef.current;
      if (lastLine) {
        await updatePurchaseOrderStatus(
          client,
          order.id,
          "cancelled",
          crypto.randomUUID(),
        );
      } else {
        await updatePurchaseOrder(client, {
          purchaseOrderId: order.id,
          supplierId: order.supplierId,
          expectedAt: order.expectedAt || null,
          notes: order.notes,
          lines: remaining.map((item) => ({
            variantId: item.variantId,
            quantity: item.ordered,
            unitCost: item.unitCost,
          })),
        });
      }
      await loadLiveData();
      setToast(
        lastLine
          ? `${friendlyPoNumber(order.number)} cancelled.`
          : `${line.label} removed from ${friendlyPoNumber(order.number)}.`,
      );
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "The line could not be removed.",
      );
    } finally {
      setProcessing(false);
    }
  };

  /* Purchase orders and returns block a vendor's deletion at the database, so
     the raw constraint error is translated into advice. */
  const deleteVendor = async (supplier: Supplier) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    if (
      !window.confirm(
        `Delete ${supplier.name} permanently? Their catalog links go with them. This cannot be undone.`,
      )
    ) {
      return;
    }
    setProcessing(true);
    try {
      await deleteSupplier(clientRef.current, supplier.id);
      await loadLiveData();
      setToast(`${supplier.name} deleted.`);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setToast(
        /foreign key|violates/i.test(message)
          ? `${supplier.name} has purchase orders or returns recorded — deactivate them instead.`
          : message || "Unable to delete the vendor.",
      );
    } finally {
      setProcessing(false);
    }
  };

  /* Customers are identified by their row id, so a contact with no phone
     number deletes like any other. The record only goes when no orders
     reference it, and the shared walk-in identity never goes. A row with no id
     was never saved — it lives in this workspace snapshot alone, so it is
     dropped locally rather than sent to a database that has never seen it. */
  const deleteCustomer = async (customer: CustomerRecord) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (!customer.id) {
      if (
        !window.confirm(
          `Remove ${customer.name} from this workspace? They were never saved to the store, so there is nothing else to delete.`,
        )
      ) {
        return;
      }
      setManualCustomers((current) =>
        current.filter(
          (row) =>
            !(row.name === customer.name && row.phone === customer.phone),
        ),
      );
      setToast(`${customer.name} removed.`);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    if (
      !window.confirm(
        `Move ${customer.name} to the trash? Their orders stay on record under "Deleted customer" and return to them if the customer is restored within ${TRASH_RETENTION_DAYS} days.`,
      )
    ) {
      return;
    }
    setProcessing(true);
    try {
      await deleteStaffCustomer(clientRef.current, customer.id);
      await loadLiveData();
      setManualCustomers((current) =>
        current.filter(
          (row) =>
            !(row.name === customer.name && row.phone === customer.phone),
        ),
      );
      setToast(`${customer.name} deleted.`);
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "Unable to delete the customer.",
      );
    } finally {
      setProcessing(false);
    }
  };

  /* Same guardrails as the single delete: the database refuses anyone with
     orders on record and the shared walk-in identity. Selected rows that were
     never saved carry no id, so they are dropped from this workspace instead
     of being sent to the store. */
  const bulkDeleteCustomers = async () => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    const selected = customers.filter((customer) =>
      customersSelection.isSelected(customerKey(customer)),
    );
    const rows = selected.filter((customer) => customer.id);
    const unsaved = selected.filter((customer) => !customer.id);
    if (!selected.length) return;
    if (
      !window.confirm(
        `Delete ${selected.length} ${selected.length === 1 ? "customer" : "customers"} permanently? A customer with orders on record cannot be deleted — delete their orders first.${
          unsaved.length
            ? ` ${unsaved.length} never saved to the store will just be removed from this workspace.`
            : ""
        }`,
      )
    ) {
      return;
    }
    if (unsaved.length) {
      setManualCustomers((current) =>
        current.filter(
          (row) =>
            !unsaved.some(
              (customer) =>
                customer.name === row.name && customer.phone === row.phone,
            ),
        ),
      );
    }
    if (!rows.length) {
      customersSelection.clear();
      setToast(
        `${unsaved.length} ${unsaved.length === 1 ? "customer" : "customers"} removed.`,
      );
      return;
    }
    await runBulk(
      rows,
      (customer) => customer.name,
      async (customer) => {
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        const customerId = customer.id;
        if (!customerId) throw new Error("This customer was never saved.");
        await deleteStaffCustomer(client, customerId);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} deleted · ${failed} refused${firstError ? ` — ${firstError}` : ""}`
          : `${done} ${done === 1 ? "customer" : "customers"} deleted.`,
      (failed) => {
        if (!failed) {
          customersSelection.clear();
          setManualCustomers((current) =>
            current.filter(
              (row) =>
                !rows.some(
                  (customer) =>
                    customer.name === row.name && customer.phone === row.phone,
                ),
            ),
          );
        }
      },
    );
  };

  /* Purchase orders and returns block a vendor's deletion at the database, so
     refusals surface in the summary toast instead of deleting half a ledger. */
  const bulkDeleteVendors = async () => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    const rows = suppliers.filter((supplier) =>
      suppliersSelection.isSelected(supplier.id),
    );
    if (!rows.length) return;
    if (
      !window.confirm(
        `Delete ${rows.length} ${rows.length === 1 ? "vendor" : "vendors"} permanently? Their catalog links go with them. A vendor with purchase orders or returns recorded cannot be deleted — deactivate them instead. This cannot be undone.`,
      )
    ) {
      return;
    }
    await runBulk(
      rows,
      (supplier) => supplier.name,
      async (supplier) => {
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        await deleteSupplier(client, supplier.id);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} deleted · ${failed} refused${firstError ? ` — ${firstError}` : ""}`
          : `${done} ${done === 1 ? "vendor" : "vendors"} deleted.`,
      (failed) => {
        if (!failed) suppliersSelection.clear();
      },
    );
  };

  const bulkDeleteOrders = async () => {
    if (!canDeleteOrders) {
      setToast("Only administrators can delete orders.");
      return;
    }
    const rows = visibleOrders.filter((order) =>
      ordersSelection.isSelected(order.id),
    );
    if (!rows.length) return;
    if (
      !window.confirm(
        `Delete ${rows.length} ${rows.length === 1 ? "order" : "orders"} permanently? Any stock still tied to them goes back on the shelf. This cannot be undone.`,
      )
    ) {
      return;
    }
    await runBulk(
      rows,
      (order) => order.orderNumber,
      async (order) => {
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        await deleteStaffOrder(client, order.id);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} deleted · ${failed} refused${firstError ? ` — ${firstError}` : ""}`
          : `${done} ${done === 1 ? "order" : "orders"} deleted.`,
      (failed) => {
        if (!failed) ordersSelection.clear();
      },
    );
  };

  const bulkSetOrderStatus = async (
    nextStatus: AdminOrder["status"],
    note?: string,
  ) => {
    const rows = visibleOrders.filter(
      (order) =>
        ordersSelection.isSelected(order.id) &&
        orderStatusOptions(order).includes(nextStatus),
    );
    const skipped = ordersSelection.count - rows.length;
    if (!rows.length) {
      setToast(
        `No selected order can move to ${nextStatus.replaceAll("_", " ")}.`,
      );
      return;
    }
    if (nextStatus === "cancelled" && note === undefined) {
      setCancelRequest({ orders: rows, bulk: true });
      return;
    }

    await runBulk(
      rows,
      (order) => order.orderNumber,
      (order) => applyOrderStatus(order, nextStatus, note),
      (done, failed, firstError) =>
        failed
          ? `${done} updated, ${failed} refused. ${firstError}`
          : `${done} ${done === 1 ? "order" : "orders"} set to ${nextStatus.replaceAll("_", " ")}.${
              skipped ? ` ${skipped} could not make that step.` : ""
            }`,
      (failed) => {
        if (!failed && !skipped) ordersSelection.clear();
      },
    );
  };

  const openOrderDetail = async (order: AdminOrder) => {
    setOrderDetail({ order, lines: null, error: null });
    if (dataState !== "live" || !clientRef.current) {
      setOrderDetail({
        order,
        lines: [],
        error:
          "Order lines are unavailable offline because they are not stored in the workspace cache.",
      });
      return;
    }

    try {
      const lines = await loadOrderItems(clientRef.current, order.id);
      /* The dialog can be closed, or another order opened, while this is in
         flight; only answer if it is still the one on screen. */
      setOrderDetail((current) =>
        current && current.order.id === order.id
          ? { order, lines, error: null }
          : current,
      );
    } catch (error) {
      setOrderDetail((current) =>
        current && current.order.id === order.id
          ? {
              order,
              lines: [],
              error:
                error instanceof Error
                  ? error.message
                  : "The order lines could not be loaded.",
            }
          : current,
      );
    }
  };

  /* Same load pattern as the detail view: the dialog opens immediately and
     the lines follow, so a slow fetch never blocks the click. */
  const openOrderEdit = async (order: AdminOrder) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (!canEditStaffOrderStatus(order.status)) {
      setToast(`${orderStatusLabel(order.status)} orders cannot be edited.`);
      return;
    }
    setOrderEdit({ order, lines: null, error: null });
    if (dataState !== "live" || !clientRef.current) {
      setOrderEdit({
        order,
        lines: [],
        error:
          "This order cannot be edited offline because its line details are not stored in the workspace cache.",
      });
      return;
    }

    try {
      const lines = await loadOrderItems(clientRef.current, order.id);
      setOrderEdit((current) =>
        current && current.order.id === order.id
          ? { order, lines, error: null }
          : current,
      );
    } catch (error) {
      setOrderEdit((current) =>
        current && current.order.id === order.id
          ? {
              order,
              lines: [],
              error:
                error instanceof Error
                  ? error.message
                  : "The order lines could not be loaded.",
            }
          : current,
      );
    }
  };

  const saveOrderEdit = async (edit: {
    customerName: string;
    phone: string;
    addressLine: string;
    city: string;
    notes: string;
    items: Array<{ sku: string; quantity: number }>;
  }) => {
    if (!orderEdit) return;
    if (!canManageOperations) {
      setOrderEdit(null);
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    const order = orderEdit.order;
    if (!canEditStaffOrderStatus(order.status)) {
      setOrderEdit(null);
      setToast(`${orderStatusLabel(order.status)} orders cannot be edited.`);
      return;
    }
    setProcessing(true);
    try {
      await updateStaffOrder(clientRef.current, {
        orderId: order.id,
        customerName: edit.customerName,
        phone: edit.phone,
        addressLine: edit.addressLine,
        city: edit.city,
        notes: edit.notes,
        items: edit.items,
        idempotencyKey: crypto.randomUUID(),
      });
      const noteSaved = await setStaffOrderNotes(
        clientRef.current,
        order.id,
        edit.notes,
      );
      await loadLiveData();
      setOrderEdit(null);
      setToast(
        noteSaved
          ? `${order.orderNumber} updated.`
          : `${order.orderNumber} updated. Apply the latest database migration to clear a saved note.`,
      );
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "The order could not be updated.",
      );
    } finally {
      setProcessing(false);
    }
  };

  const saveStaffAccess = async (
    profile: StaffProfile,
    role: StaffProfile["role"],
    active: boolean,
  ) => {
    if (!canManageAccess) {
      setToast("Only administrators can change staff access.");
      return;
    }
    /* Demoting yourself hides the very screen that could undo it, so the change
       has to come from another administrator. private.set_user_role refuses it
       too; this only keeps the refusal from costing a round trip. */
    if (profile.id === currentUserId) {
      setToast(
        "You cannot change your own role or status. Another administrator must make this change.",
      );
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }

    if (!active) {
      const confirmed = window.confirm(
        `Deactivate ${profile.fullName}? They will lose access to inventory operations.`,
      );
      if (!confirmed) return;
    }

    setProcessing(true);
    try {
      await updateStaffAccess(clientRef.current, profile.id, role, active);
      await loadLiveData();
      setToast(
        active
          ? `${profile.fullName} now has ${role} access.`
          : `${profile.fullName} has been deactivated.`,
      );
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "Staff access could not be updated.",
      );
    } finally {
      setProcessing(false);
    }
  };

  const openWorkflow = (workflow: Workflow, order: PurchaseOrder | null = null) => {
    if (managerWorkflows.has(workflow) && !canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if ((dataState !== "live" || !clientRef.current) && workflow !== "sale") {
      setToast(liveWriteRequired);
      return;
    }
    if (workflow === "sale" && dataState === "live" && !saleDraftReady) {
      /* The saved-draft fetch is still in flight (fresh page load); the
         sale opens the moment it lands, so the draft cannot be overwritten
         by an empty or scan-only cart. */
      pendingSaleOpenRef.current = true;
      return;
    }
    if (workflow !== "sale") {
      /* Opening something else abandons any deferred sale open and its
         pending scan — neither may replay later. */
      pendingSaleOpenRef.current = false;
      setSaleScan(null);
      setRegisterScan(null);
    }
    setSelectedPurchaseOrder(order);
    setWorkflowItem(null);
    setWorkflowSupplier(null);
    setActiveWorkflow(workflow);
  };

  /* ---- Barcode labels and the scan-to-sell listener ---- */
  const [labelQueue, setLabelQueue] = useState<LabelQueueLine[] | null>(null);
  const openLabelPrint = (items: InventoryItem[]) => {
    if (!items.length) return;
    setLabelQueue(items.map((item) => ({ variantId: item.id, count: 1 })));
  };
  /* The nonce is monotonic for the whole session so scanning one product
     twice registers as two adds even across dialog closes. The list holds
     more than one entry only while the sale open is deferred behind the
     draft fetch — ops made in that window queue instead of overwriting
     one another. */
  const [saleScan, setSaleScan] = useState<{
    ops: SaleCartOp[];
    nonce: number;
  } | null>(null);
  const saleScanNonce = useRef(0);
  /* A phone scan in "Add product" mode, on its way into the open product
     form's barcode field. Same nonce discipline as saleScan. */
  const [registerScan, setRegisterScan] = useState<{
    code: string;
    nonce: number;
  } | null>(null);
  const registerScanNonce = useRef(0);
  /* Routes a register-mode scan. The dialog itself reports which variant
     caught the code (or why none could), so success returns an empty
     message and lets the dialog's feedback ride the same channel. */
  const registerScanRef = useRef<(code: string) => ScanFeedback>(() => ({
    ok: false,
    message: "",
  }));
  registerScanRef.current = (code: string): ScanFeedback => {
    if (
      !activeWorkflow ||
      !(PRODUCT_WORKFLOWS as readonly string[]).includes(activeWorkflow)
    ) {
      const message =
        "Open the product form (Add product) to catch scanned barcodes.";
      setToast(message);
      return { ok: false, message };
    }
    registerScanNonce.current += 1;
    setRegisterScan({ code, nonce: registerScanNonce.current });
    return { ok: true, message: "" };
  };
  /* Hands one op to the sale dialog, opening it first when it is closed —
     the same motion a scan makes, shared by scans and phone cart edits. */
  const queueSaleOp = (op: SaleCartOp) => {
    saleScanNonce.current += 1;
    setSaleScan((current) => ({
      ops:
        pendingSaleOpenRef.current && current
          ? [...current.ops, op]
          : [op],
      nonce: saleScanNonce.current,
    }));
    if (activeWorkflow !== "sale") openWorkflow("sale");
  };

  /* A USB or Bluetooth scanner is a keyboard that types fast and finishes
     with Enter. Every keystroke feeds the burst detector; when a burst reads
     as a scan and no input holds focus, the code resolves against the
     workspace: the label dialog queues it, an open sale takes it, and an
     idle screen opens the sale with the product already in the cart — the
     counter flow of a supermarket POS. Scans typed into a focused field
     (the sale search box, the product form's barcode field) stay with that
     field, which keeps barcode registration working unchanged. */
  const scanActionRef = useRef<(code: string) => ScanFeedback>(() => ({
    ok: false,
    message: "",
  }));
  /* Mirror of saleDraft (declared further down) for the scan handler:
     the handler is reassigned during render, before the draft state
     exists in this scope, but only READS the ref when a scan arrives. */
  const saleDraftScanRef = useRef<{ variantId: string; quantity: string; unit: string }[]>([]);
  scanActionRef.current = (code: string): ScanFeedback => {
    /* Each branch both toasts on this screen and returns the outcome, so
       the phone path can report the same words back to the scanner. */
    const done = (ok: boolean, message: string): ScanFeedback => {
      setToast(message);
      return { ok, message };
    };
    const match = matchInventoryCode(inventory, code);
    if (!match) {
      return done(false, `No product matches code ${code}.`);
    }
    if (labelQueue) {
      setLabelQueue((current) =>
        !current
          ? current
          : current.some((line) => line.variantId === match.id)
            ? current.map((line) =>
                line.variantId === match.id
                  ? { ...line, count: line.count + 1 }
                  : line,
              )
            : [...current, { variantId: match.id, count: 1 }],
      );
      return done(true, `${match.product} · ${match.variant} added to labels.`);
    }
    if (activeWorkflow && activeWorkflow !== "sale") {
      return done(false, "Finish or close the open form before scanning a sale.");
    }
    if (!activeWorkflow && document.querySelector(".admin-modal-layer")) {
      return done(false, "Close the open dialog before scanning a sale.");
    }
    if (!match.published) {
      return done(
        false,
        `${match.product} is hidden from the sale browser — publish it first.`,
      );
    }
    if (match.available <= 0) {
      return done(false, `${match.product} · ${match.variant} is out of stock.`);
    }
    /* Scanning the last unit again must say so — silently bouncing off
       the dialog's stock ceiling would leave "Added" on the phone while
       the cart stayed put. */
    const draftLine = saleDraftScanRef.current.find(
      (line) => line.variantId === match.id,
    );
    if (draftLine) {
      try {
        const inCart = convertQuantity(
          Number(draftLine.quantity) || 0,
          draftLine.unit,
          match.unitName,
        );
        if (inCart >= match.available) {
          return done(
            false,
            `Only ${match.available} left of ${match.product} · ${match.variant} — the sale already has them all.`,
          );
        }
      } catch {
        /* Unknown unit: the dialog's own stock ceiling still applies. */
      }
    }
    queueSaleOp({ op: "add", variantId: match.id });
    return done(true, `Added ${match.product} · ${match.variant}`);
  };

  /* Cart edits arriving from the phone (step, remove, unit switch, exact
     quantity, negotiated price). Same gating as a scan, minus the stock
     checks — the op targets a line that is already in the cart. Returns
     null when the op was queued, or the reason it could not be. */
  const cartEditRef = useRef<(op: SaleCartOp) => string | null>(() => null);
  cartEditRef.current = (op: SaleCartOp): string | null => {
    if (activeWorkflow && activeWorkflow !== "sale") {
      const message =
        "Finish or close the open form to edit the sale from the scanner.";
      setToast(message);
      return message;
    }
    if (!activeWorkflow && document.querySelector(".admin-modal-layer")) {
      const message =
        "Close the open dialog to edit the sale from the scanner.";
      setToast(message);
      return message;
    }
    if (
      activeWorkflow !== "sale" &&
      !pendingSaleOpenRef.current &&
      !saleDraft.length
    ) {
      /* Stale tap after the sale was submitted — nothing to edit. No
         toast: nobody at the PC did anything. */
      return "No open sale to edit.";
    }
    queueSaleOp(op);
    return null;
  };
  useEffect(() => {
    const buffer = createScanBuffer();
    const onKeyDown = (event: KeyboardEvent) => {
      const code = buffer.feed(event.key, event.timeStamp);
      if (!code || isEditableTarget(event.target)) return;
      event.preventDefault();
      scanActionRef.current(code);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  /* (The scan-events listener now lives below the cart publisher — it
     reports outcomes through the same write chain.) */

  /* Publish the open sale to live_carts so the phone scanner app can show
     the cart in real time. Debounced a beat and deduped on content; the
     close (null) goes out immediately so the phone never keeps showing a
     ghost cart after the sale is submitted.

     The published row doubles as the auto-saved draft: closing the dialog
     no longer clears it, so an accidental close, refresh, or crash loses
     nothing — the next sale opens with the draft restored. Only submitting
     the sale clears it. */
  const [saleDraft, setSaleDraft] = useState<SaleDraftLine[]>([]);
  /* Kept in step every render for the scan handler above, which cannot
     read this state directly (it is assigned earlier in the component
     body) but needs the cart's quantities to refuse over-stock scans. */
  saleDraftScanRef.current = saleDraft;
  /* Sale opening waits for this on a live session, so a freshly loaded
     portal can never overwrite the saved draft with an empty or scan-only
     cart before the draft has been fetched. */
  const [saleDraftReady, setSaleDraftReady] = useState(false);
  const saleDraftUserRef = useRef<string | null>(null);
  const pendingSaleOpenRef = useRef(false);
  const currentUserIdRef = useRef<string | null>(null);
  currentUserIdRef.current = currentUserId;
  const saleCartPublish = useRef<{
    timer: number | null;
    last: string;
    /* When `last` was last scheduled for writing. Stamped at schedule time,
       not on write success, so a persistently failing write retries once
       per SALE_CART_RESTAMP_MS instead of on every render — the mirror
       effect runs every render and would otherwise loop. */
    sentAt: number;
    pending: SaleCartSnapshot | null;
    /* All writes ride one chain so a slow snapshot request can never land
       after the close that followed it — last-writer-wins in PostgREST
       would otherwise leave a ghost open cart on the phone. */
    chain: Promise<void>;
    /* Whether the most recent write on the chain failed. The mirror stays
       best-effort and never interrupts typing, but "Save draft" makes the
       shopkeeper a promise and has to be able to tell when it was broken. */
    failed: boolean;
  }>({
    timer: null,
    last: "",
    sentAt: 0,
    pending: null,
    chain: Promise.resolve(),
    failed: false,
  });
  const sendSaleCart = useCallback((snapshot: SaleCartSnapshot | null) => {
    const state = saleCartPublish.current;
    const client = clientRef.current;
    const staffId = currentUserIdRef.current;
    if (!client || !staffId) return;
    state.chain = state.chain.then(() =>
      client
        .from("live_carts")
        .upsert({
          staff_id: staffId,
          lines: snapshot?.lines ?? [],
          total: snapshot?.total ?? 0,
          /* An empty cart is not a draft worth keeping. */
          is_open: (snapshot?.lines.length ?? 0) > 0,
          updated_at: new Date().toISOString(),
        })
        .then(
          (result) => {
            state.failed = Boolean(result.error);
          },
          () => {
            state.failed = true;
          },
        ),
    );
  }, []);
  /* A restamp keeps updated_at fresh WITHOUT re-writing the cart: the
     phone's "Complete sale" (and a backup restore) may have closed or
     replaced this row since the content was last published, and a full
     upsert here would resurrect a sold cart — double-charge bait. The
     is_open guard makes a closed row untouchable from this path. */
  const touchSaleCart = useCallback(() => {
    const state = saleCartPublish.current;
    const client = clientRef.current;
    const staffId = currentUserIdRef.current;
    if (!client || !staffId) return;
    state.chain = state.chain.then(() =>
      client
        .from("live_carts")
        .update({ updated_at: new Date().toISOString() })
        .eq("staff_id", staffId)
        .eq("is_open", true)
        .then(
          () => undefined,
          () => undefined,
        ),
    );
  }, []);
  const publishSaleCart = useCallback(
    (cart: SaleCartSnapshot | null) => {
      const state = saleCartPublish.current;
      if (cart === null) {
        if (state.timer !== null) {
          window.clearTimeout(state.timer);
          state.timer = null;
        }
        state.pending = null;
        state.last = "";
        state.sentAt = 0;
        setSaleDraft([]);
        sendSaleCart(null);
        return;
      }
      /* Dedupe before touching the timer: a same-content call (any
         re-render inside the debounce window) must leave the pending
         publish alive, not cancel it. The dedupe expires after
         SALE_CART_RESTAMP_MS — see the constant for why an unchanged
         cart must still be re-stamped now and then. */
      const payload = JSON.stringify(cart);
      const now = Date.now();
      if (payload === state.last && now - state.sentAt < SALE_CART_RESTAMP_MS) {
        return;
      }
      const contentChanged = payload !== state.last;
      state.last = payload;
      state.sentAt = now;
      if (!contentChanged) {
        /* Unchanged content only refreshes the timestamp — see
           touchSaleCart for why it must never carry the lines. It is not
           kept as `pending`: flushing a restamp would full-send stale
           content past the guard. */
        touchSaleCart();
        return;
      }
      setSaleDraft(
        cart.lines.map((line) => ({
          variantId: line.variantId,
          quantity: line.rawQuantity,
          unit: line.unit,
          ...(line.customAmount !== undefined
            ? { amount: line.customAmount }
            : {}),
        })),
      );
      if (state.timer !== null) {
        window.clearTimeout(state.timer);
        state.timer = null;
      }
      state.pending = cart;
      state.timer = window.setTimeout(() => {
        state.timer = null;
        state.pending = null;
        sendSaleCart(cart);
      }, 250);
    },
    [sendSaleCart, touchSaleCart],
  );
  /* Sends a still-debouncing snapshot right away — sign-out must not drop
     an edit made in the last 250 ms. */
  /* Returns the publish chain so a caller that told staff the draft is safe
     can wait for the write it just queued and find out whether it was. */
  const flushSaleCart = useCallback(() => {
    const state = saleCartPublish.current;
    if (state.timer !== null && state.pending) {
      window.clearTimeout(state.timer);
      state.timer = null;
      const snapshot = state.pending;
      state.pending = null;
      sendSaleCart(snapshot);
    }
    return state.chain;
  }, [sendSaleCart]);

  /* The phone can complete the sale now. When another writer closes this
     account's cart, the local copy must die with it — kept alive, the
     sold items linger as a draft, prefill the next sale, and a Confirm
     would charge them a second time. Own writes echo here too, but by
     then the local state is already empty and this stands down. */
  const externalSaleCloseRef = useRef<() => void>(() => {});
  externalSaleCloseRef.current = () => {
    /* Only a NON-EMPTY local draft counts as "something the phone just
       completed". A freshly opened empty sale publishes an empty snapshot
       (is_open false), and reacting to that own echo would slam the
       dialog shut the moment it opens. saleDraft tracks the dialog's
       lines synchronously, so empty draft = nothing to protect. */
    if (!saleDraft.length) return;
    const state = saleCartPublish.current;
    if (state.timer !== null) {
      window.clearTimeout(state.timer);
      state.timer = null;
    }
    state.pending = null;
    state.last = "";
    state.sentAt = 0;
    setSaleDraft([]);
    if (activeWorkflow === "sale") {
      setActiveWorkflow(null);
      setSelectedPurchaseOrder(null);
      setWorkflowItem(null);
      setWorkflowSupplier(null);
      setWorkflowCustomer(null);
      setSaleScan(null);
      setRegisterScan(null);
    }
    setToast("This sale was completed on the phone — the cart is done.");
  };
  useEffect(() => {
    const client = clientRef.current;
    const staffId = currentUserId;
    if (dataState !== "live" || !client || !staffId) return;
    const channel = client
      .channel("own-live-cart")
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "live_carts",
          filter: `staff_id=eq.${staffId}`,
        },
        (payload) => {
          if (payload.eventType === "DELETE") {
            /* Realtime does not apply the server-side filter to DELETE
               events, so verify ownership when the old record carries it
               (it does once live_carts has FULL replica identity). */
            const gone = payload.old as { staff_id?: string } | null;
            if (gone?.staff_id && gone.staff_id !== staffId) return;
            externalSaleCloseRef.current();
            return;
          }
          /* Only an UPDATE can be a completion: the phone's post-sale
             clear rewrites a row the open sale had published. An INSERT
             arriving closed-and-empty is the feedback writer re-creating
             a missing row — never a finished sale. */
          if (payload.eventType !== "UPDATE") return;
          /* A last_event-only touch on a row that was ALREADY closed
             echoes closed-and-empty too, and must not read as "the phone
             completed the sale". With FULL replica identity the old
             record says whether the row was actually open; without it
             is_open is absent here and this stays permissive. */
          const prev = payload.old as { is_open?: boolean } | null;
          if (prev?.is_open === false) return;
          const next = payload.new as {
            is_open?: boolean;
            lines?: unknown;
          };
          if (
            next &&
            next.is_open === false &&
            Array.isArray(next.lines) &&
            next.lines.length === 0
          ) {
            externalSaleCloseRef.current();
          }
        },
      )
      .subscribe();
    return () => {
      void client.removeChannel(channel);
    };
  }, [dataState, currentUserId]);

  /* Reports the outcome of a phone-originated scan or cart command back to
     the phone, as a small event stamped on the staff's live_carts row. It
     rides the same write chain as cart snapshots so an outcome can never
     land after the close that followed it; the snapshot publisher never
     writes last_event, so the two writers cannot erase each other. */
  const publishScanFeedback = useCallback(
    (feedback: { ok: boolean; message: string; code: string }) => {
      const state = saleCartPublish.current;
      if (!feedback.message) return;
      const event = {
        id: crypto.randomUUID(),
        ok: feedback.ok,
        message: feedback.message,
        code: feedback.code,
        at: new Date().toISOString(),
      };
      /* Deferred past the snapshot debounce (250 ms), then the pending
         snapshot is FLUSHED onto the chain before the verdict is, so the
         row always gains the scanned lines BEFORE last_event is touched.
         Enqueued immediately, the verdict would land while the row still
         held the PREVIOUS sale's closed-empty state, and that echo reads
         exactly like "the phone completed the sale" — the sale dialog a
         scan had just opened would slam itself shut. Timeouts fire FIFO,
         so verdicts still reach the phone in scan order. */
      window.setTimeout(() => {
        flushSaleCart();
        const client = clientRef.current;
        const staffId = currentUserIdRef.current;
        if (!client || !staffId) return;
        state.chain = state.chain.then(() =>
          client
            .from("live_carts")
            .upsert({
              staff_id: staffId,
              last_event: event,
              updated_at: new Date().toISOString(),
            })
            .then(
              () => undefined,
              () => undefined,
            ),
        );
      }, 350);
    },
    [flushSaleCart],
  );

  /* The phone companion app writes one scan_events row per barcode it sees
     and one per cart edit; the portal receives the insert live, claims the
     row by delete, applies it, and reports the outcome back. On (re)join
     the queue is swept: recent rows a closed portal missed are processed
     and stale ones deleted — a scan made moments before the portal opened
     still rings up, but a code scanned to a closed portal an hour ago does
     not. Needs a live session — offline mode has no channel to listen on. */
  /* Warned once per session: scans are claimed no matter which staff account
     sent them, but the cart mirror and scan verdicts land only on THIS
     account's live_carts row (RLS forbids writing any other), so a phone
     signed into a different account rings items up here yet can never see
     the cart or the verdicts. Silent, that reads as "sync is broken". */
  const crossAccountScanWarnedRef = useRef(false);
  useEffect(() => {
    const client = clientRef.current;
    if (dataState !== "live" || !client) return;
    const processRow = async (row: {
      id?: string;
      code?: string | null;
      payload?: unknown;
    }) => {
      if (!row.id) return;
      const op = parseCartOp(row.payload);
      const registerCode = parseRegisterCode(row.payload);
      const code = typeof row.code === "string" && row.code ? row.code : null;
      if (!op && !registerCode && !code && row.payload == null) return;
      /* Claim the row by deleting it first: every open portal tab gets
         this event, but only the tab whose delete lands processes the
         scan — the others see zero rows come back and stand down. A
         malformed payload row is still claimed, so the queue never
         collects junk. */
      const { data, error } = await client
        .from("scan_events")
        .delete()
        .eq("id", row.id)
        .select("id, scanned_by");
      if (error || !data?.length) return;
      if (op) {
        const blocked = cartEditRef.current(op);
        if (blocked) {
          publishScanFeedback({ ok: false, message: blocked, code: "" });
        }
      } else if (registerCode) {
        publishScanFeedback({
          ...registerScanRef.current(registerCode),
          code: registerCode,
        });
      } else if (code) {
        publishScanFeedback({ ...scanActionRef.current(code), code });
      }
      /* After dispatch, so this toast is the one left standing — a
         once-per-session diagnosis outranks one "Added …" confirmation. */
      const scannedBy = data[0]?.scanned_by;
      if (
        scannedBy &&
        currentUserIdRef.current &&
        scannedBy !== currentUserIdRef.current &&
        !crossAccountScanWarnedRef.current
      ) {
        crossAccountScanWarnedRef.current = true;
        setToast(
          "The phone is signed into a different staff account — its scans ring up here, but it can only see the cart of its own account. Sign the phone in with this portal account to see the live sale there.",
        );
      }
    };
    const sweepQueue = async () => {
      const cutoff = new Date(Date.now() - 120_000).toISOString();
      /* Anything older than the window is an abandoned scan from a closed
         portal — ringing it up now would be wrong, so it is dropped. */
      await client
        .from("scan_events")
        .delete()
        .lt("created_at", cutoff)
        .then(
          () => undefined,
          () => undefined,
        );
      try {
        const { data } = await client
          .from("scan_events")
          .select("id, code, payload")
          .order("created_at", { ascending: true });
        for (const row of data ?? []) await processRow(row);
      } catch {
        /* The next (re)join sweeps again. */
      }
    };
    const channel = client
      .channel("scan-events")
      .on(
        "postgres_changes",
        { event: "INSERT", schema: "public", table: "scan_events" },
        (payload) => {
          void processRow(
            payload.new as {
              id?: string;
              code?: string | null;
              payload?: unknown;
            },
          );
        },
      )
      .subscribe((status) => {
        /* Rejoining after a network drop replays nothing that happened
           while disconnected — the sweep closes that gap too. */
        if (status === "SUBSCRIBED") void sweepQueue();
      });
    return () => {
      void client.removeChannel(channel);
    };
  }, [dataState, publishScanFeedback]);

  /* Broadcast that this portal is open. The phone joins the same presence
     channel and shows a connected dot — and a warning when scans have
     nowhere to land. Presence only; the channel carries no cart data. */
  useEffect(() => {
    const client = clientRef.current;
    if (dataState !== "live" || !client || !currentUserId) return;
    const channel = client.channel("portal-presence", {
      config: { presence: { key: currentUserId } },
    });
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        void channel.track({ online_at: new Date().toISOString() });
      }
    });
    return () => {
      void client.removeChannel(channel);
    };
  }, [dataState, currentUserId]);

  /* After a refresh or crash the draft lives only in live_carts — pull it
     back once per signed-in user, and only while nothing has been
     published this session: a live edit always outranks the stored copy.
     A different account signing in never inherits the previous one's
     in-memory draft. */
  useEffect(() => {
    const staffId = currentUserId;
    if (!staffId) {
      saleDraftUserRef.current = null;
      setSaleDraft([]);
      setSaleDraftReady(false);
      return;
    }
    if (saleDraftUserRef.current === staffId) return;
    const client = clientRef.current;
    if (dataState !== "live" || !client) return;
    saleDraftUserRef.current = staffId;
    setSaleDraft([]);
    saleCartPublish.current.last = "";
    void client
      .from("live_carts")
      .select("lines, is_open")
      .eq("staff_id", staffId)
      .maybeSingle()
      .then(
        ({ data }) => {
          if (saleDraftUserRef.current !== staffId) return;
          if (
            data?.is_open &&
            Array.isArray(data.lines) &&
            saleCartPublish.current.last === ""
          ) {
            const lines = (
              data.lines as unknown as Array<Record<string, unknown>>
            ).flatMap((line) =>
              line &&
              typeof line.variantId === "string" &&
              typeof line.rawQuantity === "string" &&
              typeof line.unit === "string"
                ? [
                    {
                      variantId: line.variantId,
                      quantity: line.rawQuantity,
                      unit: line.unit,
                      ...(typeof line.customAmount === "string"
                        ? { amount: line.customAmount }
                        : {}),
                    },
                  ]
                : [],
            );
            if (lines.length) setSaleDraft(lines);
          }
          setSaleDraftReady(true);
        },
        () => {
          /* The fetch failing must not lock sales out forever; the draft
             is simply treated as absent. */
          if (saleDraftUserRef.current === staffId) setSaleDraftReady(true);
        },
      );
  }, [dataState, currentUserId]);

  /* A sale open deferred behind the draft fetch fires as soon as it lands.
     Staff may have moved on while the fetch ran — never steal over a
     dialog they opened in the meantime. */
  useEffect(() => {
    if (!saleDraftReady || !pendingSaleOpenRef.current) return;
    pendingSaleOpenRef.current = false;
    if (activeWorkflow === null) openWorkflow("sale");
  });

  const openProductEdit = (item: InventoryItem) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    setSelectedPurchaseOrder(null);
    setWorkflowItem(item);
    setWorkflowSupplier(null);
    setActiveWorkflow("product_edit");
  };

  /* Variant-scope edit: rates, unit, reorder — the product name is not on
     this form, so a rename can never leak to (or split from) siblings. */
  const openVariantEdit = (item: InventoryItem) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    setSelectedPurchaseOrder(null);
    setWorkflowItem(item);
    setWorkflowSupplier(null);
    setActiveWorkflow("variant_edit");
  };

  const openVariantAdd = (item: InventoryItem) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    setSelectedPurchaseOrder(null);
    setWorkflowItem(item);
    setWorkflowSupplier(null);
    setActiveWorkflow("variant_add");
  };

  const openSupplierEdit = (supplier: Supplier) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    setSelectedPurchaseOrder(null);
    setWorkflowItem(null);
    setSupplierDetail(null);
    setWorkflowSupplier(supplier);
    setActiveWorkflow("supplier_edit");
  };

  /* Editing needs the stable customers-row id; rows aggregated purely from
     order history have none, so the menu disables the action for them. */
  const openCustomerEdit = (customer: CustomerRecord) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    if (!customer.id) {
      setToast("This customer only exists in order history and cannot be edited.");
      return;
    }
    setSelectedPurchaseOrder(null);
    setWorkflowItem(null);
    setWorkflowSupplier(null);
    setWorkflowCustomer(customer);
    setActiveWorkflow("customer_edit");
  };

  /* Vendor catalog edits patch both the list and the open detail dialog so
     the change shows instantly; live mode also persists it to Supabase. */
  const patchVendorCatalog = (
    supplierId: string,
    updater: (catalog: Supplier["catalog"]) => Supplier["catalog"],
  ) => {
    const patch = (supplier: Supplier): Supplier => {
      if (supplier.id !== supplierId) return supplier;
      const catalog = updater(supplier.catalog);
      /* products is max(variants seen on purchase orders, catalog lines) and
         only the catalog half is known here. Taking the max unconditionally
         meant removing a line never lowered the count, so the stat card and
         the Products tab showed two different numbers until the next load.
         Shrink it only when the catalog was what set it. */
      const products =
        supplier.products <= supplier.catalog.length
          ? catalog.length
          : Math.max(supplier.products, catalog.length);
      return { ...supplier, catalog, products };
    };
    setSuppliers((current) => current.map(patch));
    setSupplierDetail((current) => (current ? patch(current) : current));
  };

  const addVendorProduct = async (
    supplier: Supplier,
    item: InventoryItem,
    cost: number,
  ) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    try {
      await addSupplierProduct(clientRef.current, supplier.id, item.id, cost);
      patchVendorCatalog(supplier.id, (catalog) =>
        [
          ...catalog.filter((line) => line.variantId !== item.id),
          {
            variantId: item.id,
            label: `${item.product} · ${item.variant}`,
            sku: item.sku,
            lastCost: cost,
          },
        ].sort((a, b) => a.label.localeCompare(b.label)),
      );
      setToast(`${item.product} recorded for ${supplier.name}.`);
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "The product could not be added.",
      );
    }
  };

  const removeVendorProduct = async (
    supplier: Supplier,
    line: Supplier["catalog"][number],
  ) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    try {
      await removeSupplierProduct(
        clientRef.current,
        supplier.id,
        line.variantId,
      );
      patchVendorCatalog(supplier.id, (catalog) =>
        catalog.filter((entry) => entry.variantId !== line.variantId),
      );
      setToast(`${line.label} removed from ${supplier.name}.`);
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "The product could not be removed.",
      );
    }
  };

  /* Hiding archives the product rather than deleting it: orders and the
     movement ledger keep referring to it. */
  const togglePublished = async (item: InventoryItem) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    const next = !item.published;
    setProcessing(true);
    try {
      await setProductStatus(clientRef.current, item.productId, next);
      await loadLiveData();
      setToast(next ? "Product is live on the website." : "Product hidden from the website.");
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Unable to update the product.");
    } finally {
      setProcessing(false);
    }
  };

  /* Featuring is what fills the Hot products page — that page is the featured
     list and nothing else — and puts the badge on the product's card. Separate
     from publishing: a hidden product can stay featured, and simply reappears
     on that page when it goes live again. */
  const toggleFeatured = async (item: InventoryItem) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    const next = !item.featured;
    setProcessing(true);
    try {
      await setProductFeatured(clientRef.current, item.productId, next);
      await loadLiveData();
      setToast(
        next
          ? `${item.product} is featured — it now shows on Hot products.`
          : `${item.product} is no longer featured.`,
      );
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "Unable to update the product.",
      );
    } finally {
      setProcessing(false);
    }
  };

  const bulkSetFeatured = async (featured: boolean) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    /* Product-grained like publishing: three variants of one product are one
       change, not three. */
    const rows = [
      ...new Map(
        selectedProducts()
          .filter((item) => item.featured !== featured)
          .map((item) => [item.productId, item]),
      ).values(),
    ];
    if (!rows.length) {
      setToast(
        featured
          ? "Every selected product is already featured."
          : "None of the selected products are featured.",
      );
      return;
    }

    await runBulk(
      rows,
      (item) => item.product,
      async (item) => {
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        await setProductFeatured(client, item.productId, featured);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} updated, ${failed} refused. ${firstError}`
          : featured
            ? `${done} ${done === 1 ? "product is" : "products are"} featured.`
            : `${done} ${done === 1 ? "product" : "products"} no longer featured.`,
      (failed) => {
        if (!failed) productsSelection.clear();
      },
    );
  };

  /* Deleting is the counterpart to hiding, not a shortcut for it. The database
     refuses anything a customer has ordered or returned, and anything that has
     ever moved stock, because the ledger is append-only. So the wording here
     promises removal without promising it will be allowed, and names what does
     go with it, since none of that comes back. */
  const removeProduct = async (item: InventoryItem) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    const productRows = inventory.filter(
      (row) => row.productId === item.productId,
    );
    const variantCount = new Set(productRows.map((row) => row.id)).size;
    const onHand = productRows.reduce((sum, row) => sum + row.onHand, 0);
    const stock =
      onHand > 0
        ? `\n\n${onHand} ${onHand === 1 ? "unit is" : "units are"} still on hand across this product.`
        : "";
    if (
      !window.confirm(
        `Move ${item.product} to the trash?${stock}\n\nAll ${variantCount} ${variantCount === 1 ? "variant" : "variants"}, balances, stock history, purchase-order lines and count lines go with it. Past orders keep their lines. It can be restored from Trash for ${TRASH_RETENTION_DAYS} days, then it is gone for good.`,
      )
    ) {
      return;
    }

    setProcessing(true);
    try {
      await deleteCatalogItem(clientRef.current, item.productId);
      await loadLiveData();
      setToast(`${item.product} deleted.`);
    } catch (error) {
      setToast(error instanceof Error ? error.message : "Unable to delete the product.");
    } finally {
      setProcessing(false);
    }
  };

  /* One row at a time, in list order, collecting failures instead of stopping
     at the first. A batch that is half-refused is the normal case here — the
     database turns down a delete with history behind it, a status step that no
     longer applies — and the operator needs to know how much went through, not
     just that something did. */
  const runBulk = async <T,>(
    rows: T[],
    describe: (row: T) => string,
    action: (row: T) => Promise<void>,
    summary: (done: number, failed: number, firstError: string | null) => string,
    onSettled?: (failed: number) => void,
  ) => {
    if (!rows.length) return;
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }

    setProcessing(true);
    let done = 0;
    let failed = 0;
    let firstError: string | null = null;

    try {
      for (const row of rows) {
        try {
          await action(row);
          done += 1;
        } catch (error) {
          failed += 1;
          if (!firstError) {
            firstError = `${describe(row)}: ${
              error instanceof Error ? error.message : "unknown error"
            }`;
          }
        }
      }

      await loadLiveData();
      setToast(summary(done, failed, firstError));
      onSettled?.(failed);
    } finally {
      setProcessing(false);
    }
  };

  const selectedProducts = () =>
    visibleInventory.filter((item) => productsSelection.isSelected(item.id));

  /* Each field routes to the call that owns it: the catalog RPC for anything
     stored on the variant, the cost correction for the buy rate, an inventory
     adjustment for the shelf count, and the status RPC for visibility. A
     product only pays for the calls its changed fields need. */
  const applyProductBulkEdit = async (edit: ProductBulkEdit) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    const rows = selectedProducts();
    const category = categoryOptions.find(
      (option) => option.id === edit.categoryId,
    );
    const publishTo =
      edit.publish === "none" ? null : edit.publish === "publish";

    await runBulk(
      rows,
      (item) => `${item.product} · ${item.variant}`,
      async (item) => {
        const next = bulkEditTargets(item, edit);
        const nextCategoryId = category ? category.id : item.categoryId;
        const catalogChanged =
          next.price !== item.price ||
          next.reorder !== item.reorder ||
          nextCategoryId !== item.categoryId;
        const stockDelta = next.onHand - item.onHand;

        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);

        if (catalogChanged) {
            await updateCatalogItem(client, {
              variantId: item.id,
              productName: item.product,
              variantName: item.variant,
              unitName: item.unitName,
              price: next.price,
              /* A raised sell rate can overtake the strike-through price the
                 storefront shows beside it, which the RPC rejects outright.
                 The compare-at is the weaker claim of the two, so it goes. */
              compareAtPrice:
                item.compareAt && item.compareAt >= next.price
                  ? item.compareAt
                  : null,
              brand: item.brand,
              productGroup: item.group,
              categoryId: nextCategoryId,
              imageUrl: item.imageUrl,
              reorderPoint: next.reorder,
            });
        }

        if (next.unitCost !== item.unitCost) {
          await setVariantCost(client, item.id, next.unitCost);
        }

        if (stockDelta !== 0) {
          await adjustInventory(client, {
            variantId: item.id,
            locationId: item.locationId,
            quantityDelta: stockDelta,
            referenceId: null,
            reason: "Bulk stock update",
            idempotencyKey: crypto.randomUUID(),
          });
        }

        if (publishTo !== null && publishTo !== item.published) {
          await setProductStatus(client, item.productId, publishTo);
        }
      },
      (done, failed, firstError) =>
        failed
          ? `${done} updated, ${failed} refused. ${firstError}`
          : `${done} ${done === 1 ? "product" : "products"} updated.`,
      (failed) => {
        setBulkEditOpen(false);
        if (!failed) productsSelection.clear();
      },
    );
  };

  const bulkSetPublished = async (published: boolean) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    /* Publishing is product-grained: dedupe by productId so selecting three
       variants of one product posts one status change, not three. */
    const rows = [
      ...new Map(
        selectedProducts()
          .filter((item) => item.published !== published)
          .map((item) => [item.productId, item]),
      ).values(),
    ];
    if (!rows.length) {
      setToast(
        published
          ? "Every selected product is already live."
          : "Every selected product is already hidden.",
      );
      return;
    }

    await runBulk(
      rows,
      (item) => item.product,
      async (item) => {
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        await setProductStatus(client, item.productId, published);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} updated, ${failed} refused. ${firstError}`
          : published
            ? `${done} ${done === 1 ? "product is" : "products are"} live on the website.`
            : `${done} ${done === 1 ? "product" : "products"} hidden from the website.`,
      (failed) => {
        if (!failed) productsSelection.clear();
      },
    );
  };

  /* The same rule as the single delete, said once for the whole batch: the
     database refuses anything with an audit trail behind it, so a mixed
     selection is expected to come back part-done rather than all-or-nothing. */
  const bulkDeleteProducts = async () => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    const rows = [
      ...new Map(
        selectedProducts().map((item) => [item.productId, item]),
      ).values(),
    ];
    if (!rows.length) return;

    const selectedProductIds = new Set(rows.map((item) => item.productId));
    const onHand = inventory
      .filter((item) => selectedProductIds.has(item.productId))
      .reduce((sum, item) => sum + item.onHand, 0);
    if (
      !window.confirm(
        `Delete ${rows.length} entire ${rows.length === 1 ? "product" : "products"} permanently?${
          onHand > 0 ? `\n\n${onHand} units are still on hand.` : ""
        }\n\nEvery variant under each selected product will be removed, even if only one variant row was selected. Their balances, purchase-order lines, and draft count lines go with them. This cannot be undone.\n\nAny product that has been ordered, returned, or had stock movements recorded will be refused — hide those instead.`,
      )
    ) {
      return;
    }

    await runBulk(
      rows,
      (item) => item.product,
      async (item) => {
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        await deleteCatalogItem(client, item.productId);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} deleted, ${failed} kept — they have history behind them. ${firstError}`
          : `${done} ${done === 1 ? "product" : "products"} deleted.`,
      () => productsSelection.clear(),
    );
  };

  const bulkAdvanceOrders = async () => {
    const rows = visibleOrders.filter(
      (order) =>
        ordersSelection.isSelected(order.id) &&
        nextOrderStatus(order) !== null &&
        (nextOrderStatus(order) !== "paid" || canManageOperations),
    );
    if (!rows.length) {
      setToast("No selected order has a next step.");
      return;
    }

    await runBulk(
      rows,
      (order) => order.orderNumber,
      (order) => advanceOrderTo(order),
      (done, failed, firstError) =>
        failed
          ? `${done} orders moved on, ${failed} refused. ${firstError}`
          : `${done} ${done === 1 ? "order" : "orders"} moved to the next step.`,
      (failed) => {
        if (!failed) ordersSelection.clear();
      },
    );
  };

  const bulkCollectDue = async () => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    const rows = visibleOrders.filter(
      (order) =>
        ordersSelection.isSelected(order.id) &&
        order.paymentMethod === "due" &&
        hasOutstandingOrderPayment(order),
    );
    if (!rows.length) {
      setToast("Every selected order is already paid.");
      return;
    }

    await runBulk(
      rows,
      (order) => order.orderNumber,
      async (order) => {
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        await recordDuePayment(client, order.id);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} payments recorded, ${failed} refused. ${firstError}`
          : `Payment recorded on ${done} ${done === 1 ? "order" : "orders"}.`,
      (failed) => {
        if (!failed) ordersSelection.clear();
      },
    );
  };

  /* Draft and Submitted advance without asking anything more. Approved and
     Part received need a receipt line by line, which is a per-order dialog, so
     the bulk step stops short of them and says so. */
  const bulkAdvancePurchaseOrders = async () => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    const rows = visiblePurchaseOrders.filter(
      (order) =>
        purchaseOrdersSelection.isSelected(order.id) &&
        ["Draft", "Submitted"].includes(order.status),
    );
    const skipped = purchaseOrdersSelection.count - rows.length;
    if (!rows.length) {
      setToast(
        "Only draft and submitted orders can be confirmed in bulk. Receive the rest one at a time.",
      );
      return;
    }

    await runBulk(
      rows,
      (order) => order.number,
      (order) => advancePurchaseOrderTo(order),
      (done, failed, firstError) =>
        failed
          ? `${done} confirmed, ${failed} refused. ${firstError}`
          : `${done} ${done === 1 ? "order" : "orders"} confirmed — incoming stock recorded.${
              skipped ? ` ${skipped} needed receiving instead.` : ""
            }`,
      (failed) => {
        if (!failed && !skipped) purchaseOrdersSelection.clear();
      },
    );
  };

  const bulkCancelPurchaseOrders = async () => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    const rows = visiblePurchaseOrders.filter(
      (order) =>
        purchaseOrdersSelection.isSelected(order.id) &&
        ["Draft", "Submitted", "Approved", "Part received"].includes(order.status),
    );
    if (!rows.length) {
      setToast("No selected purchase order is still open.");
      return;
    }
    if (
      !window.confirm(
        `Cancel ${rows.length} purchase ${rows.length === 1 ? "order" : "orders"} and remove their unreceived incoming quantities?`,
      )
    ) {
      return;
    }

    await runBulk(
      rows,
      (order) => order.number,
      (order) => advancePurchaseOrderTo(order, "cancelled"),
      (done, failed, firstError) =>
        failed
          ? `${done} cancelled, ${failed} refused. ${firstError}`
          : `${done} purchase ${done === 1 ? "order" : "orders"} cancelled.`,
      (failed) => {
        if (!failed) purchaseOrdersSelection.clear();
      },
    );
  };

  /* `only` is how a single row's menu drives this without going through the
     selection: clear()/toggle() are state updates that have not applied by the
     time this function reads isSelected, so a row action routed through them
     acted on the previous render's selection — usually empty, so nothing was
     written at all and the toast still claimed there was nothing to do. */
  const bulkSetSupplierActive = async (active: boolean, only?: Supplier) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    const candidates = only
      ? [only]
      : visibleSuppliers.filter((supplier) =>
          suppliersSelection.isSelected(supplier.id),
        );
    const rows = candidates.filter((supplier) => supplier.active !== active);
    if (!rows.length) {
      setToast(
        active
          ? "Every selected vendor is already active."
          : "Every selected vendor is already inactive.",
      );
      return;
    }

    await runBulk(
      rows,
      (supplier) => supplier.name,
      async (supplier) => {
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        await setSupplierActive(client, supplier.id, active);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} updated, ${failed} refused. ${firstError}`
          : `${done} ${done === 1 ? "vendor" : "vendors"} marked ${active ? "active" : "inactive"}.`,
      (failed) => {
        if (!failed && !only) suppliersSelection.clear();
      },
    );
  };

  const bulkSetStaffAccess = async (
    change: { role: StaffProfile["role"] } | { active: boolean },
  ) => {
    if (!canManageAccess) {
      setToast("Only administrators can change staff access.");
      return;
    }

    /* Your own row is skipped rather than failed: a bulk action is aimed at the
       team, and only another administrator may change your access. */
    const selected = visibleStaff.filter((profile) =>
      staffSelection.isSelected(profile.id),
    );
    const rows = selected.filter((profile) => profile.id !== currentUserId);
    if (!rows.length) {
      setToast(
        selected.length
          ? "You cannot change your own role or status. Another administrator must make this change."
          : "Select at least one team member.",
      );
      return;
    }

    const deactivating = "active" in change && !change.active;
    if (
      deactivating &&
      !window.confirm(
        `Deactivate ${rows.length} team ${rows.length === 1 ? "member" : "members"}? They will lose access to inventory operations.`,
      )
    ) {
      return;
    }

    await runBulk(
      rows,
      (profile) => profile.fullName,
      async (profile) => {
        const role = "role" in change ? change.role : profile.role;
        const active = "active" in change ? change.active : profile.active;
        const client = clientRef.current;
        if (!client) throw new Error(liveWriteRequired);
        await updateStaffAccess(client, profile.id, role, active);
      },
      (done, failed, firstError) =>
        failed
          ? `${done} updated, ${failed} refused. ${firstError}`
          : "role" in change
            ? `${done} team ${done === 1 ? "member" : "members"} now have ${roleLabel(change.role).toLowerCase()} access.`
            : `${done} team ${done === 1 ? "member" : "members"} ${change.active ? "reactivated" : "deactivated"}.`,
      (failed) => {
        if (!failed) staffSelection.clear();
      },
    );
  };

  /* Clears a due (or confirms any open payment) on an order that already
     left with the customer. */
  const collectDuePayment = async (order: AdminOrder) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    /* Only a due (baki) sale is settled here. A website order's cash or
       bKash payment is confirmed by its status steps, not by this button. */
    if (order.paymentMethod !== "due" || !hasOutstandingOrderPayment(order)) {
      setToast("Only a due sale with money still owed can have a payment recorded.");
      return;
    }
    setProcessing(true);
    try {
      await recordDuePayment(clientRef.current, order.id);
      await loadLiveData();
      setToast(`Payment received for ${order.orderNumber}.`);
    } catch (error) {
      setToast(
        error instanceof Error ? error.message : "Unable to record the payment.",
      );
    } finally {
      setProcessing(false);
    }
  };

  /* Confirming a draft submits and approves in one go: this is a single-shop
     workflow where the person raising the order is the person who signs it off,
     and approval is what records the incoming stock. */
  const purchaseOrderSteps = (
    order: PurchaseOrder,
    requestedStatus?: "cancelled",
  ): Array<"submitted" | "approved" | "cancelled"> => {
    if (requestedStatus === "cancelled") {
      return ["Draft", "Submitted", "Approved", "Part received"].includes(
        order.status,
      )
        ? ["cancelled"]
        : [];
    }
    if (order.status === "Draft") return ["submitted", "approved"];
    if (order.status === "Submitted") return ["approved"];
    return [];
  };

  /* The status walk on its own, so the row button and runBulk share it. The
     caller owns the confirm, the spinner, and the reload. */
  const advancePurchaseOrderTo = async (
    order: PurchaseOrder,
    requestedStatus?: "cancelled",
  ) => {
    const statusSteps = purchaseOrderSteps(order, requestedStatus);
    if (!statusSteps.length) return;
    await runPurchaseOrderSteps(order, statusSteps);
  };

  const advancePurchaseOrder = async (
    order: PurchaseOrder,
    requestedStatus?: "cancelled",
  ) => {
    if (!canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    if (requestedStatus === "cancelled") {
      const confirmed = window.confirm(
        `Cancel ${friendlyPoNumber(order.number)}${["Approved", "Part received"].includes(order.status) ? " and remove its unreceived incoming quantities" : ""}?`,
      );
      if (!confirmed) return;
    }

    if (order.status === "Approved" || order.status === "Part received") {
      if (requestedStatus !== "cancelled") {
        openWorkflow("po_receive", order);
        return;
      }
    }

    if (
      requestedStatus === "cancelled" &&
      !["Draft", "Submitted", "Approved", "Part received"].includes(order.status)
    ) {
      return;
    }

    const statusSteps = purchaseOrderSteps(order, requestedStatus);

    if (!statusSteps.length) {
      openWorkflow("po_receive", order);
      return;
    }
    const nextStatus = statusSteps[statusSteps.length - 1];

    setProcessing(true);
    try {
      await runPurchaseOrderSteps(order, statusSteps);
      if (dataState === "live" && clientRef.current) {
        await loadLiveData();
      }

      setToast(
        nextStatus === "submitted"
          ? `${friendlyPoNumber(order.number)} submitted for approval.`
          : nextStatus === "approved"
            ? `${friendlyPoNumber(order.number)} confirmed — incoming stock recorded.`
            : `${friendlyPoNumber(order.number)} cancelled and unreceived stock removed.`,
      );
    } catch (error) {
      setToast(
        error instanceof Error
          ? error.message
          : "The purchase order could not be updated.",
      );
    } finally {
      setProcessing(false);
    }
  };

  const runPurchaseOrderSteps = async (
    order: PurchaseOrder,
    statusSteps: Array<"submitted" | "approved" | "cancelled">,
  ) => {
    if (dataState !== "live" || !clientRef.current) {
      throw new Error(liveWriteRequired);
    }
    for (const step of statusSteps) {
      await updatePurchaseOrderStatus(
        clientRef.current,
        order.id,
        step,
        crypto.randomUUID(),
      );
    }
  };

  const completeWorkflow = async (message: string) => {
    if (dataState === "live") {
      await loadLiveData();
    }
    setActiveWorkflow(null);
    setSelectedPurchaseOrder(null);
    /* A scan consumed by this sale must not replay into the next one the
       moment a fresh sale dialog mounts. */
    setSaleScan(null);
    setRegisterScan(null);
    setToast(message);
  };

  /* Everything the spreadsheet validator needs to check a file against what
     the shop already holds. The three functions are passed in rather than
     imported so the rules for SKUs, units, and conversion live in one place. */
  const importContext = useMemo<ImportContext>(
    () => ({
      variants: inventory.map((item) => ({
        id: item.id,
        productId: item.productId,
        product: item.product,
        variant: item.variant,
        sku: item.sku,
        barcode: item.barcode,
        unitName: item.unitName,
        price: item.price,
        available: item.available,
        published: item.published,
      })),
      categories: categoryOptions,
      vendors: suppliers.map((supplier) => ({
        id: supplier.id,
        name: supplier.name,
        active: supplier.active,
      })),
      customers: customers.map((customer) => ({
        name: customer.name,
        phone: customer.phone,
      })),
      units: productUnitOptions,
      groups: productGroupOptions,
      generateSku,
      convertQuantity,
      normalizeUnit: normalizeSaleUnit,
    }),
    [categoryOptions, customers, inventory, suppliers],
  );

  /* Importing products, purchase orders, and vendors changes the catalog, so
     it sits behind the same manager gate as creating them by hand. Sales and
     contacts are counter work and stay open to staff. */
  const importNeedsManager = (kind: ImportKind) =>
    kind === "products" || kind === "purchase_orders" || kind === "vendors";

  const openImport = (kind: ImportKind) => {
    if (importNeedsManager(kind) && !canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if (dataState !== "live" || !clientRef.current) {
      setToast(liveWriteRequired);
      return;
    }
    setImportRun(null);
    setImportKind(kind);
  };

  /* Creates the records one at a time. A row the database refuses is recorded
     against its spreadsheet line and the run carries on: stopping at the first
     failure would leave staff guessing which half of a 200-row file went in. */
  const runImport = async (kind: ImportKind, units: ImportUnit[]) => {
    const client = clientRef.current;
    if (dataState !== "live" || !client) {
      setToast(liveWriteRequired);
      return;
    }
    if (importNeedsManager(kind) && !canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }

    /* A category or vendor named on several rows is created once and reused,
       so one new name never becomes five duplicate records. */
    const categoryIdByName = new Map(
      categoryOptions.map((option) => [option.name.toLowerCase(), option.id]),
    );
    const vendorIdByName = new Map(
      suppliers.map((supplier) => [supplier.name.toLowerCase(), supplier.id]),
    );
    const createdCategories: CategoryOption[] = [];

    const resolveImportCategory = async (name: string) => {
      const key = name.trim().toLowerCase();
      const known = categoryIdByName.get(key);
      if (known) return known;
      const created = await createCategory(client, name.trim());
      categoryIdByName.set(key, created.id);
      createdCategories.push(created);
      return created.id;
    };

    const resolveImportVendor = async (name: string) => {
      const key = name.trim().toLowerCase();
      const known = vendorIdByName.get(key);
      if (known) return known;
      const created = await createSupplier(client, {
        name: name.trim(),
        companyType: "",
        brand: "",
        group: "",
        contact: "",
        phone: "",
        email: "",
        paymentTerms: "",
        logoUrl: "",
        brandImages: [],
      });
      vendorIdByName.set(key, created.id);
      return created.id;
    };

    const importProduct = async (group: ProductImportGroup) => {
      const categoryId = group.categoryName
        ? await resolveImportCategory(group.categoryName)
        : null;
      const vendorId = group.vendorName
        ? await resolveImportVendor(group.vendorName)
        : null;

      const pending = [...group.variants];
      let productId = group.existingProductId;
      if (!productId) {
        /* The first variant carries the product into being; the rest are
           added to it, exactly as the New product dialog does. */
        const first = pending.shift();
        if (!first) throw new Error("This product has no variants to create.");
        const created = await createCatalogItem(client, {
          productName: group.product,
          variantName: first.variant,
          sku: first.sku,
          barcode: first.barcode,
          symbology: first.barcode ? inferBarcodeSymbology(first.barcode) : "MANUAL",
          price: first.price,
          reorderPoint: first.reorderPoint,
          unitName: first.unit,
          brand: group.brand,
          productGroup: group.group,
          categoryId,
          imageUrl: group.imageUrl,
          compareAtPrice: first.compareAt,
        });
        productId = created.product_id;
      }
      for (const variant of pending) {
        await addCatalogVariant(client, {
          productId,
          variantName: variant.variant,
          sku: variant.sku,
          barcode: variant.barcode,
          symbology: variant.barcode ? inferBarcodeSymbology(variant.barcode) : "MANUAL",
          price: variant.price,
          reorderPoint: variant.reorderPoint,
          unitName: variant.unit,
          compareAtPrice: variant.compareAt,
        });
      }

      const needsFollowUp =
        vendorId !== null ||
        group.variants.some(
          (variant) => variant.buyPrice > 0 || variant.openingStock > 0,
        );
      if (needsFollowUp) {
        const { data: freshVariants, error: freshVariantsError } = await client
          .from("product_variants")
          .select("id, sku")
          .eq("product_id", productId);
        if (freshVariantsError) {
          throw new Error(
            `Created variants could not be loaded: ${freshVariantsError.message}`,
          );
        }
        const bySku = new Map(
          group.variants.map((variant) => [variant.sku.toUpperCase(), variant]),
        );
        /* The create RPC seeded balances for every active location; opening
           stock goes to the store's primary one. */
        let stockLocationId: string | null = inventory[0]?.locationId ?? null;
        const wantsStock = group.variants.some((variant) => variant.openingStock > 0);
        if (!stockLocationId && wantsStock && freshVariants?.length) {
          const { data: balanceRow, error: balanceError } = await client
            .from("inventory_balances")
            .select("location_id")
            .eq("variant_id", freshVariants[0].id)
            .limit(1)
            .maybeSingle();
          if (balanceError) {
            throw new Error(
              `Opening-stock location could not be loaded: ${balanceError.message}`,
            );
          }
          stockLocationId = balanceRow?.location_id ?? null;
        }

        for (const row of freshVariants ?? []) {
          const variant = bySku.get(row.sku.toUpperCase());
          if (!variant) continue;
          if (vendorId) {
            await linkVariantToSupplier(client, {
              supplierId: vendorId,
              variantId: row.id,
              ...(variant.buyPrice > 0 ? { unitCost: variant.buyPrice } : {}),
            });
          }
          if (variant.buyPrice > 0) {
            await setVariantCost(client, row.id, variant.buyPrice);
          }
          if (variant.openingStock > 0) {
            if (!stockLocationId) {
              throw new Error(
                "No inventory location is available for this product's opening stock.",
              );
            }
            await adjustInventory(client, {
              variantId: row.id,
              locationId: stockLocationId,
              quantityDelta: variant.openingStock,
              referenceId: null,
              reason: "Opening stock",
              idempotencyKey: crypto.randomUUID(),
            });
          }
        }
      }

      if (!group.published) {
        await setProductStatus(client, productId, false);
      }
    };

    const importOne = async (unit: ImportUnit) => {
      if (unit.kind === "products") {
        await importProduct(unit.product);
        return;
      }
      if (unit.kind === "orders") {
        const order = unit.order;
        await createStaffSale(client, {
          customerName: order.customerName,
          phone: order.phone,
          email: order.email,
          shippingAddress: {
            address_line_1: order.addressLine1,
            city: order.city,
          },
          paymentMethod: order.paymentMethod,
          items: order.lines.map((line) => ({
            sku: line.sku,
            quantity: line.quantity,
            ...(line.price !== null ? { price: line.price } : {}),
          })),
          notes: order.notes || `Imported · ${order.reference}`,
          idempotencyKey: crypto.randomUUID(),
        });
        return;
      }
      if (unit.kind === "purchase_orders") {
        const destinationLocationId = inventory[0]?.locationId;
        if (!destinationLocationId) {
          throw new Error("No active destination location is available.");
        }
        const order = unit.purchaseOrder;
        await createPurchaseOrder(client, {
          supplierId: order.vendorId,
          destinationLocationId,
          expectedAt: order.expectedAt,
          notes: order.notes || `Imported · ${order.reference}`,
          lines: order.lines.map((line) => ({
            variantId: line.variantId,
            quantity: line.quantity,
            unitCost: line.unitCost,
          })),
          idempotencyKey: crypto.randomUUID(),
        });
        return;
      }
      if (unit.kind === "customers") {
        const customer = unit.customer;
        await createStaffCustomer(client, {
          fullName: customer.fullName,
          phone: customer.phone,
          email: customer.email,
          addressLine1: customer.addressLine1,
          city: customer.city,
        });
        return;
      }
      const vendor = unit.vendor;
      const createdVendor = await createSupplier(client, {
        name: vendor.name,
        companyType: vendor.companyType,
        brand: vendor.brand,
        group: vendor.group,
        contact: vendor.contact,
        phone: vendor.phone,
        email: vendor.email,
        paymentTerms: vendor.paymentTerms,
        logoUrl: vendor.logoUrl,
        brandImages: [],
      });
      /* Registered so a product file imported straight after this one links
         to the vendor instead of creating it a second time. */
      vendorIdByName.set(vendor.name.toLowerCase(), createdVendor.id);
    };

    const failures: ImportRun["failures"] = [];
    setImportRun({
      total: units.length,
      done: 0,
      current: units[0]?.label ?? "",
      failures: [],
      finished: false,
    });
    setProcessing(true);

    for (const [index, unit] of units.entries()) {
      setImportRun((current) =>
        current ? { ...current, done: index, current: unit.label } : current,
      );
      try {
        await importOne(unit);
      } catch (error) {
        failures.push({
          label: unit.label,
          lines: unit.lines,
          message:
            error instanceof Error ? error.message : "This record could not be created.",
        });
      }
      setImportRun((current) =>
        current ? { ...current, done: index + 1, failures: [...failures] } : current,
      );
    }

    if (createdCategories.length) {
      setCategoryOptions((current) => [...current, ...createdCategories]);
    }
    /* The records are already durable. A reload that fails must not leave the
       dialog reading "Importing…" forever, so the run is closed either way. */
    let reloaded = true;
    try {
      await loadLiveData();
    } catch {
      reloaded = false;
    }
    setProcessing(false);
    setImportRun((current) =>
      current ? { ...current, current: "", finished: true } : current,
    );

    const created = units.length - failures.length;
    setToast(
      [
        failures.length
          ? `${created} imported · ${failures.length} could not be created.`
          : `${created} imported from your spreadsheet.`,
        reloaded ? "" : "Refresh to see them.",
      ]
        .filter(Boolean)
        .join(" "),
    );
  };

  const handleWorkflow = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!activeWorkflow) return;
    if (managerWorkflows.has(activeWorkflow) && !canManageOperations) {
      setToast(managerAccessRequired);
      return;
    }
    if ((dataState !== "live" || !clientRef.current) && activeWorkflow !== "sale") {
      setToast(liveWriteRequired);
      return;
    }
    if (
      activeWorkflow === "sale" &&
      dataState === "live" &&
      !clientRef.current
    ) {
      setToast(liveWriteRequired);
      return;
    }

    const form = new FormData(event.currentTarget);
    const requireWorkflowClient = () => {
      const client = clientRef.current;
      if (dataState !== "live" || !client) {
        throw new Error(liveWriteRequired);
      }
      return client;
    };
    setProcessing(true);

    /* A typed-in category name wins over the dropdown: it is matched
       case-insensitively against the existing list or created on the spot,
       and the product is assigned to it. The website derives its category
       cards from live products, so no storefront step is needed. */
    const resolveCategory = async (
      selectedId: string,
      newName: string,
    ): Promise<{ id: string | null; name: string }> => {
      const existingId = selectedId === newOptionValue ? "" : selectedId;
      if (!newName) {
        return {
          id: existingId || null,
          name:
            categoryOptions.find((option) => option.id === existingId)?.name ??
            "Uncategorised",
        };
      }
      const existing = categoryOptions.find(
        (option) => option.name.toLowerCase() === newName.toLowerCase(),
      );
      if (existing) return { id: existing.id, name: existing.name };
      const created = await createCategory(requireWorkflowClient(), newName);
      setCategoryOptions((current) => [...current, created]);
      return created;
    };

    try {
      if (activeWorkflow === "category") {
        const name = String(form.get("name") ?? "").trim();
        const categoryId = String(form.get("categoryId") ?? "").trim();
        if (!name) throw new Error("Give the category a name.");
        if (
          categoryOptions.some(
            (option) =>
              option.name.toLowerCase() === name.toLowerCase() &&
              option.id !== categoryId,
          )
        ) {
          throw new Error("That category already exists.");
        }

        if (categoryId) {
          const previous = categoryOptions.find(
            (option) => option.id === categoryId,
          );
          await updateCategory(requireWorkflowClient(), categoryId, name);
          setCategoryOptions((current) =>
            current.map((option) =>
              option.id === categoryId ? { ...option, name } : option,
            ),
          );
          /* Products carry the category name for display, so a rename has to
             follow them, in preview exactly as the live reload would. */
          setInventory((current) =>
            current.map((item) =>
              item.categoryId === categoryId
                ? { ...item, category: name }
                : item,
            ),
          );
          await completeWorkflow(
            `${previous?.name ?? "Category"} renamed to ${name}.`,
          );
          return;
        }

        await resolveCategory("", name);
        await completeWorkflow(
          `${name} added. Assign products to it to show it on the website.`,
        );
        return;
      }

      /* A typed vendor name is matched case-insensitively against the vendor
         list and created on the spot when it is new; blank means no vendor.
         Vendors and brands are independent: one vendor may carry several
         brands, and one brand may come from several vendors. */
      const resolveSupplier = async (
        typedName: string,
      ): Promise<{ id: string | null; name: string }> => {
        if (!typedName) return { id: null, name: "" };
        const existing = suppliers.find(
          (supplier) => supplier.name.toLowerCase() === typedName.toLowerCase(),
        );
        if (existing) return { id: existing.id, name: existing.name };

        const contact = String(form.get("supplierContact") ?? "").trim();
        const phone = String(form.get("supplierPhone") ?? "").trim();
        const created = await createSupplier(requireWorkflowClient(), {
          name: typedName,
          companyType: "",
          brand: "",
          group: "",
          contact,
          phone,
          email: "",
          paymentTerms: "",
          logoUrl: "",
          brandImages: [],
        });
        return { id: created.id, name: typedName };
      };

      if (activeWorkflow === "product") {
        const productName = String(form.get("productName") ?? "").trim();
        const reorderPoint = Number(form.get("reorderPoint"));
        /* A typed-in new brand wins over the pick from the existing list. */
        const selectedBrand = String(form.get("brand") ?? "").trim();
        const brand =
          String(form.get("newBrandName") ?? "").trim() ||
          (selectedBrand === newOptionValue ? "" : selectedBrand);
        const productGroup = String(form.get("productGroup") ?? "").trim();
        const categoryId = String(form.get("categoryId") ?? "").trim();
        const imageUrl = String(form.get("imageUrl") ?? "").trim();
        if (!productName) {
          throw new Error("Product name is required.");
        }
        /* The form repeats one row of inputs per variant (100 ML, 250 ML,
           1 KG…); getAll walks them in document order so the arrays zip. */
        const units = form.getAll("variantUnit").map(String);
        const prices = form.getAll("variantPrice").map(String);
        const compareAts = form.getAll("variantCompareAt").map(String);
        const skus = form.getAll("variantSku").map(String);
        const barcodes = form.getAll("variantBarcode").map(String);
        const variants = buildVariantDrafts(
          productName,
          form.getAll("variantName").map((value, index) => ({
            name: String(value),
            unit: units[index] ?? "piece",
            price: prices[index] ?? "",
            compareAt: compareAts[index] ?? "",
            sku: skus[index] ?? "",
            barcode: barcodes[index] ?? "",
          })),
          inventory.map((item) => item.sku),
        );
        const category = await resolveCategory(
          categoryId,
          String(form.get("newCategoryName") ?? "").trim(),
        );
        const selectedSupplier = String(form.get("supplierName") ?? "").trim();
        const supplier = await resolveSupplier(
          String(form.get("newSupplierName") ?? "").trim() ||
            (selectedSupplier === newOptionValue ? "" : selectedSupplier),
        );
        const client = requireWorkflowClient();
        /* An uploaded file wins over the URL field. */
        const imageFile = form.get("imageFile");
        let finalImageUrl = imageUrl;
        if (imageFile instanceof File && imageFile.size > 0) {
          finalImageUrl = (await uploadProductImage(client, imageFile)).publicUrl;
        }

        /* Per-variant buy prices, index-aligned with the variant rows. */
        const buys = form
          .getAll("variantBuy")
          .map((value) => Number(String(value).trim() || 0));
        if (buys.some((value) => !Number.isFinite(value) || value < 0)) {
          throw new Error("Buy price cannot be negative.");
        }

        /* Opening stock per variant, so the shelf count lands with the
           product instead of needing a second receive step. */
        /* Opening stock is entered in the variant's own unit — there is no
           separate stock-unit field on this form, and the read of one was
           always empty. */
        const stocks = form.getAll("variantStock").map((value, index) => {
          const entered = Number(String(value).trim() || 0);
          const unit = variants[index]?.unit ?? "piece";
          return convertQuantity(entered, unit, unit);
        });
        if (stocks.some((value) => !Number.isFinite(value) || value < 0)) {
          throw new Error("Stock cannot be negative.");
        }

        const [first, ...rest] = variants;
          const created = await createCatalogItem(client, {
            productName,
            variantName: first.name,
            sku: first.sku,
            barcode: first.barcode,
            symbology: first.barcode
              ? inferBarcodeSymbology(first.barcode)
              : "MANUAL",
            price: first.price,
            reorderPoint,
            unitName: first.unit,
            brand,
            productGroup,
            categoryId: category.id,
            imageUrl: finalImageUrl,
            compareAtPrice: first.compareAt,
          });
          for (const variant of rest) {
            await addCatalogVariant(client, {
              productId: created.product_id,
              variantName: variant.name,
              sku: variant.sku,
              barcode: variant.barcode,
              symbology: variant.barcode
                ? inferBarcodeSymbology(variant.barcode)
                : "MANUAL",
              price: variant.price,
              reorderPoint,
              unitName: variant.unit,
              compareAtPrice: variant.compareAt,
            });
          }
          /* Listing copy is a second write, as it is for the MCP: the create
             RPC predates every one of these fields. Written only when the
             section holds something, so a product listed in a hurry costs
             nothing extra and can be drafted later from Edit product. */
          const listing = readListingFields(form);
          if (
            listing &&
            (listing.description ||
              listing.seoTitle ||
              listing.seoDescription ||
              listing.tags.length)
          ) {
            await setProductListing(client, created.product_id, listing);
          }
          /* create_catalog_item makes the product active and unfeatured, so
             only a manager who changed a switch costs an extra write. */
          if (form.get("published") === null) {
            await setProductStatus(client, created.product_id, false);
          }
          if (form.get("featured") !== null) {
            await setProductFeatured(client, created.product_id, true);
          }
          if (
            supplier.id ||
            buys.some((value) => value > 0) ||
            stocks.some((value) => value > 0)
          ) {
            const buyBySku = new Map(
              variants.map((draft, index) => [draft.sku, buys[index] ?? 0]),
            );
            const stockBySku = new Map(
              variants.map((draft, index) => [draft.sku, stocks[index] ?? 0]),
            );
            const { data: freshVariants, error: freshVariantsError } = await client
              .from("product_variants")
              .select("id, sku")
              .eq("product_id", created.product_id);
            if (freshVariantsError) {
              throw new Error(
                `Created product variants could not be loaded: ${freshVariantsError.message}`,
              );
            }
            if (!freshVariants?.length) {
              throw new Error("The created product has no variants to finish setting up.");
            }
            /* The create RPC seeded balances for every active location; the
               opening stock goes to the store's primary one. */
            let stockLocationId: string | null =
              inventory[0]?.locationId ?? null;
            if (!stockLocationId && stocks.some((value) => value > 0)) {
              const { data: balanceRow, error: balanceError } = await client
                .from("inventory_balances")
                .select("location_id")
                .eq("variant_id", freshVariants[0].id)
                .limit(1)
                .maybeSingle();
              if (balanceError) {
                throw new Error(
                  `Opening-stock location could not be loaded: ${balanceError.message}`,
                );
              }
              if (!balanceRow) {
                throw new Error(
                  "No inventory location is available for this product's opening stock.",
                );
              }
              stockLocationId = balanceRow?.location_id ?? null;
            }
            for (const row of freshVariants) {
              const buy = buyBySku.get(row.sku) ?? 0;
              if (supplier.id) {
                await linkVariantToSupplier(client, {
                  supplierId: supplier.id,
                  variantId: row.id,
                  ...(buy > 0 ? { unitCost: buy } : {}),
                });
              }
              if (buy > 0) {
                await setVariantCost(client, row.id, buy);
              }
              const stock = stockBySku.get(row.sku) ?? 0;
              if (stock > 0 && stockLocationId) {
                await adjustInventory(client, {
                  variantId: row.id,
                  locationId: stockLocationId,
                  quantityDelta: stock,
                  referenceId: null,
                  reason: "Opening stock",
                  idempotencyKey: crypto.randomUUID(),
                });
              }
            }
        }
        await completeWorkflow(
          stocks.some((value) => value > 0)
            ? variants.length === 1
              ? "Product created with opening stock — ready to sell."
              : `Product created with ${variants.length} variants and opening stock — ready to sell.`
            : variants.length === 1
              ? "Product created. Receive stock to make it sellable."
              : `Product created with ${variants.length} variants. Receive stock to make it sellable.`,
        );
        return;
      }

      if (activeWorkflow === "variant_add") {
        const item = workflowItem;
        if (!item) throw new Error("Choose a product to add the variant to.");
        const reorderPoint = Number(form.get("reorderPoint"));
        const buyPrice = Number(String(form.get("variantBuy") ?? "").trim() || 0);
        if (!Number.isFinite(buyPrice) || buyPrice < 0) {
          throw new Error("Buy price cannot be negative.");
        }
        const [variant] = buildVariantDrafts(
          item.product,
          [
            {
              name: String(form.get("variantName") ?? ""),
              unit: String(form.get("variantUnit") ?? "piece"),
              price: String(form.get("variantPrice") ?? ""),
              compareAt: String(form.get("variantCompareAt") ?? ""),
              sku: String(form.get("variantSku") ?? ""),
              barcode: String(form.get("variantBarcode") ?? ""),
            },
          ],
          inventory.map((row) => row.sku),
        );
        const openingStock = convertQuantity(
          Number(String(form.get("variantStock") ?? "").trim() || 0),
          variant.unit,
          variant.unit,
        );
        if (!Number.isFinite(openingStock) || openingStock < 0) {
          throw new Error("Opening stock cannot be negative.");
        }

        const client = requireWorkflowClient();
        await addCatalogVariant(client, {
            productId: item.productId,
            variantName: variant.name,
            sku: variant.sku,
            barcode: variant.barcode,
            symbology: variant.barcode
              ? inferBarcodeSymbology(variant.barcode)
              : "MANUAL",
            price: variant.price,
            reorderPoint,
            unitName: variant.unit,
            compareAtPrice: variant.compareAt,
          });
          if (buyPrice > 0 || openingStock > 0) {
            /* The add RPC doesn't return the new id; the fresh SKU is unique,
               so it finds the row for cost and opening-stock updates. */
            const { data: createdVariant, error: createdVariantError } = await client
              .from("product_variants")
              .select("id")
              .eq("sku", variant.sku)
              .maybeSingle();
            if (createdVariantError) {
              throw new Error(
                `The new variant could not be loaded: ${createdVariantError.message}`,
              );
            }
            if (!createdVariant) {
              throw new Error("The new variant could not be found after it was created.");
            }
            if (buyPrice > 0) {
              await setVariantCost(client, createdVariant.id, buyPrice);
            }
            if (openingStock > 0) {
              await adjustInventory(client, {
                variantId: createdVariant.id,
                locationId: item.locationId,
                quantityDelta: openingStock,
                referenceId: null,
                reason: "Opening stock",
                idempotencyKey: crypto.randomUUID(),
              });
            }
        }
        setWorkflowItem(null);
        await completeWorkflow(`${item.product} · ${variant.name} added.`);
        return;
      }

      if (activeWorkflow === "product_edit") {
        /* Product scope only: name, brand, group, category, photo — shared by
           every variant. Writes the products row directly, so a rename can
           never trip the variant-split path. */
        const item = workflowItem;
        if (!item) throw new Error("Select a product to edit.");
        const productName = String(form.get("productName") ?? "").trim();
        if (!productName) throw new Error("Product name is required.");
        /* A typed-in new brand wins over the pick from the existing list. */
        const selectedBrand = String(form.get("brand") ?? "").trim();
        const brand =
          String(form.get("newBrandName") ?? "").trim() ||
          (selectedBrand === newOptionValue ? "" : selectedBrand);
        const productGroup = String(form.get("productGroup") ?? "").trim();
        const category = await resolveCategory(
          String(form.get("categoryId") ?? "").trim(),
          String(form.get("newCategoryName") ?? "").trim(),
        );
        const client = requireWorkflowClient();
        /* An uploaded file wins over the URL field. */
        const imageFile = form.get("imageFile");
        let finalImageUrl = String(form.get("imageUrl") ?? "").trim();
        if (imageFile instanceof File && imageFile.size > 0) {
          finalImageUrl = (await uploadProductImage(client, imageFile)).publicUrl;
        }
        await updateProductDetails(client, {
          productId: item.productId,
          name: productName,
          brand,
          productGroup,
          categoryId: category.id,
          imageUrl: finalImageUrl,
        });
        /* Listing copy, written only when something in the section changed —
           the same rule the placement switches below follow. */
        const listing = readListingFields(form);
        if (
          listing &&
          (listing.description !== item.description ||
            listing.seoTitle !== item.seoTitle ||
            listing.seoDescription !== item.seoDescription ||
            listing.tags.join("\n") !== item.tags.join("\n"))
        ) {
          await setProductListing(client, item.productId, listing);
        }
        /* Placement lives on its own guarded functions, so it is written only
           when the manager actually moved a switch — an unchanged product is
           not re-published or re-featured just for opening this form. */
        const published = form.get("published") !== null;
        const featured = form.get("featured") !== null;
        if (published !== item.published) {
          await setProductStatus(client, item.productId, published);
        }
        if (featured !== item.featured) {
          await setProductFeatured(client, item.productId, featured);
        }
        /* Variant scope: the same per-variant fields Add product collects,
           written through the paths Edit variant uses. Everything is
           validated before the first variant write so a typo in row three
           cannot half-save the rows before it. The freshly saved product
           fields pass through, so update_catalog_item's rename-split can
           never fire from here. */
        const rowIds = form.getAll("editVariantId").map(String);
        const rowNames = form.getAll("variantName").map(String);
        const rowUnits = form.getAll("variantUnit").map(String);
        const rowBuys = form.getAll("variantBuy").map(String);
        const rowPrices = form.getAll("variantPrice").map(String);
        const rowCompares = form.getAll("variantCompareAt").map(String);
        const rowReorders = form.getAll("variantReorder").map(String);
        const rowBarcodes = form.getAll("variantBarcode").map(String);
        const rowSuppliers = form.getAll("variantSupplier").map(String);
        const barcodeSeen = new Set<string>();
        const variantWrites: Array<() => Promise<void>> = [];
        rowIds.forEach((variantId, index) => {
          const variant = inventory.find((row) => row.id === variantId);
          if (!variant) return;
          const variantName = (rowNames[index] ?? "").trim();
          if (!variantName) throw new Error("Every variant needs a name.");
          const price = Number(rowPrices[index]);
          if (!Number.isFinite(price) || price < 0) {
            throw new Error(`${variantName}: enter a valid sell price.`);
          }
          const compareRaw = (rowCompares[index] ?? "").trim();
          const compareAtPrice = compareRaw ? Number(compareRaw) : null;
          if (compareAtPrice !== null && compareAtPrice < price) {
            throw new Error(
              `${variantName}: the compare-at price must be at least the selling price.`,
            );
          }
          const reorderPoint = Number(rowReorders[index]);
          if (!Number.isFinite(reorderPoint) || reorderPoint < 0) {
            throw new Error(`${variantName}: enter a valid reorder point.`);
          }
          const unitName =
            (rowUnits[index] ?? "").trim() || variant.unitName || "piece";
          const buyRaw = (rowBuys[index] ?? "").trim();
          const buyPrice = buyRaw === "" ? variant.unitCost : Number(buyRaw);
          if (!Number.isFinite(buyPrice) || buyPrice < 0) {
            throw new Error(`${variantName}: buy price cannot be negative.`);
          }
          const barcode = (rowBarcodes[index] ?? "").trim();
          const currentBarcode =
            variant.barcode && variant.barcode !== "—"
              ? variant.barcode.trim()
              : "";
          if (barcode) {
            const barcodeKey = barcode.toUpperCase();
            if (barcodeSeen.has(barcodeKey)) {
              throw new Error(
                `Barcode ${barcode} appears on two variants in this form.`,
              );
            }
            barcodeSeen.add(barcodeKey);
            const clash = inventory.find(
              (row) =>
                row.id !== variantId &&
                row.barcode.trim().toUpperCase() === barcodeKey,
            );
            if (clash) {
              throw new Error(
                `Barcode ${barcode} is already on ${clash.product} · ${clash.variant}.`,
              );
            }
          }
          if (
            variantName !== variant.variant ||
            unitName !== variant.unitName ||
            price !== variant.price ||
            (compareAtPrice ?? null) !== (variant.compareAt ?? null) ||
            reorderPoint !== variant.reorder
          ) {
            variantWrites.push(() =>
              updateCatalogItem(client, {
                variantId,
                productName,
                variantName,
                unitName,
                price,
                compareAtPrice,
                brand,
                productGroup,
                categoryId: category.id,
                imageUrl: finalImageUrl,
                reorderPoint,
              }).then(() => undefined),
            );
          }
          if (buyPrice !== variant.unitCost) {
            variantWrites.push(() =>
              setVariantCost(client, variantId, buyPrice).then(() => undefined),
            );
          }
          if (barcode !== currentBarcode) {
            variantWrites.push(() =>
              setVariantBarcode(client, {
                variantId,
                barcode,
                symbology: barcode ? inferBarcodeSymbology(barcode) : "MANUAL",
              }),
            );
          }
          /* The vendor link, per variant. Linked whenever one is chosen —
             not only when it changed — because last_cost is what a purchase
             order prices from, so a buy price corrected here has to reach
             the link too. Clearing the select removes every link for that
             variant, which is what "No vendor" means. */
          const supplierId = (rowSuppliers[index] ?? "").trim();
          if (supplierId) {
            variantWrites.push(() =>
              linkVariantToSupplier(client, {
                supplierId,
                variantId,
                ...(buyPrice > 0 ? { unitCost: buyPrice } : {}),
              }).then(() => undefined),
            );
          } else if (variant.supplierId) {
            variantWrites.push(() =>
              unlinkVariantSuppliers(client, variantId),
            );
          }
        });
        for (const write of variantWrites) await write();
        setWorkflowItem(null);
        await completeWorkflow(`${productName} updated for every variant.`);
        return;
      }

      if (activeWorkflow === "variant_edit") {
        const item = workflowItem;
        if (!item) throw new Error("Select a variant to edit.");
        const variantName = String(form.get("variantName") ?? "").trim();
        const price = Number(form.get("price"));
        const reorderPoint = Number(form.get("reorderPoint"));
        /* Blank keeps the existing cost; the field is optional on purpose. */
        const buyRaw = String(form.get("buyPrice") ?? "").trim();
        const buyPrice = buyRaw === "" ? item.unitCost : Number(buyRaw);
        if (!Number.isFinite(buyPrice) || buyPrice < 0) {
          throw new Error("Buy price cannot be negative.");
        }
        const unitName = String(form.get("unitName") ?? "").trim() || "piece";
        const compareAtRaw = String(form.get("compareAt") ?? "").trim();
        const compareAtPrice = compareAtRaw ? Number(compareAtRaw) : null;
        if (!variantName) throw new Error("Variant name is required.");
        if (compareAtPrice !== null && compareAtPrice < price) {
          throw new Error(
            "The compare-at price must be at least the selling price.",
          );
        }
        const client = requireWorkflowClient();
        const selectedSupplier = String(form.get("supplierName") ?? "").trim();
        const supplier = await resolveSupplier(
          String(form.get("newSupplierName") ?? "").trim() ||
            (selectedSupplier === newOptionValue ? "" : selectedSupplier),
        );

        /* Product fields pass through unchanged, which also guarantees the
           server's rename-split path never fires from here. */
        await updateCatalogItem(client, {
          variantId: item.id,
          productName: item.product,
          variantName,
          unitName,
          price,
          compareAtPrice,
          brand: item.brand,
          productGroup: item.group,
          categoryId: item.categoryId,
          imageUrl: item.imageUrl,
          reorderPoint,
        });
        if (buyPrice !== item.unitCost) {
          await setVariantCost(client, item.id, buyPrice);
        }
        if (supplier.id) {
          await linkVariantToSupplier(client, {
            supplierId: supplier.id,
            variantId: item.id,
            unitCost: buyPrice,
          });
        } else if (item.supplierId) {
          await unlinkVariantSuppliers(client, item.id);
        }
        setWorkflowItem(null);
        await completeWorkflow(`${item.product} · ${variantName} updated.`);
        return;
      }

      if (activeWorkflow === "supplier" || activeWorkflow === "supplier_edit") {
        const name = String(form.get("name") ?? "").trim();
        /* The company-type field was dropped from the form; vendors keep
           whatever type they already have on record. */
        const companyType =
          activeWorkflow === "supplier_edit"
            ? (workflowSupplier?.companyType ?? "")
            : "";
        const vendorBrand = String(form.get("vendorBrand") ?? "").trim();
        const vendorGroup = String(form.get("vendorGroup") ?? "").trim();
        const contact = String(form.get("contact") ?? "").trim();
        const phone = String(form.get("phone") ?? "").trim();
        const email = String(form.get("email") ?? "").trim();
        const paymentTerms = String(form.get("paymentTerms") ?? "").trim();
        if (!name) throw new Error("Supplier name is required.");

        const client = requireWorkflowClient();
        /* Two separate uploads: the vendor's own picture, and pictures of the
           companies/brands they carry. An uploaded vendor picture wins over
           the URL field; brand uploads append to the URL lines. */
        let logoUrl = String(form.get("logoUrl") ?? "").trim();
        const logoFile = form.get("logoFile");
        if (logoFile instanceof File && logoFile.size > 0) {
          logoUrl = (await uploadVendorImage(client, logoFile, "logo")).publicUrl;
        }
        const brandImages = parseBrandImageLines(
          String(form.get("brandImages") ?? ""),
        );
        for (const file of form.getAll("brandImageFiles")) {
          if (!(file instanceof File) || file.size === 0) continue;
          const url = (await uploadVendorImage(client, file, "brand")).publicUrl;
          /* The file name doubles as the brand caption; staff can rename the
             line later from the textarea. */
          brandImages.push({ name: file.name.replace(/\.[^.]+$/, ""), url });
        }

        if (activeWorkflow === "supplier_edit") {
          const target = workflowSupplier;
          if (!target) throw new Error("The vendor being edited is gone.");

          await updateSupplier(client, target.id, {
            name,
            companyType,
            brand: vendorBrand,
            group: vendorGroup,
            contact,
            phone,
            email,
            paymentTerms,
            logoUrl,
            brandImages,
          });
          setWorkflowSupplier(null);
          await completeWorkflow("Vendor updated.");
          return;
        }

        await createSupplier(client, {
          name,
          companyType,
          brand: vendorBrand,
          group: vendorGroup,
          contact,
          phone,
          email,
          paymentTerms,
          logoUrl,
          brandImages,
        });
        await completeWorkflow("Vendor added.");
        return;
      }

      if (activeWorkflow === "customer") {
        const fullName = String(form.get("fullName") ?? "").trim();
        const phone = String(form.get("phone") ?? "").trim();
        const email = String(form.get("email") ?? "").trim();
        const addressLine1 = String(form.get("addressLine1") ?? "").trim();
        const city = String(form.get("city") ?? "").trim() || "Dhaka";
        if (!fullName || !phone) {
          throw new Error("Name and phone are required.");
        }

        const client = requireWorkflowClient();
        const createdCustomer = await createStaffCustomer(client, {
          fullName,
          phone,
          email,
          addressLine1: addressLine1 || "In-store",
          city,
        });

        /* Upload only after the RPC returns the stable row ID. This keeps two
           customers with the same display name from ever sharing a photo. */
        const customerPhotoFile = form.get("customerPhotoFile");
        let customerPhotoWarning = false;
        if (customerPhotoFile instanceof File && customerPhotoFile.size > 0) {
          try {
            const { path, signedUrl } = await uploadCustomerImage(
              client,
              createdCustomer.customer_id,
              customerPhotoFile,
            );
            await setCustomerPhoto(client, createdCustomer.customer_id, path);
            setCustomerPhotos((current) => ({
              ...current,
              [createdCustomer.customer_id]: signedUrl,
            }));
          } catch {
            customerPhotoWarning = true;
          }
        }

        setManualCustomers((current) => {
          const next: CustomerRecord = {
            id: createdCustomer.customer_id,
            name: fullName,
            phone,
            email: email || undefined,
            address: [addressLine1, city].filter(Boolean).join(", ") || city,
            orders: 0,
            items: 0,
            totalSpent: 0,
            due: 0,
            lastOrderIso: new Date().toISOString(),
          };
          const without = current.filter(
            (row) => row.name.toLowerCase() !== fullName.toLowerCase(),
          );
          return [next, ...without];
        });
        await completeWorkflow(
          customerPhotoWarning
            ? "Customer saved; photo not saved. Add it from Customers."
            : "Customer saved.",
        );
        return;
      }

      if (activeWorkflow === "customer_edit") {
        const customer = workflowCustomer;
        if (!customer?.id) throw new Error("Select a customer to edit.");
        const fullName = String(form.get("fullName") ?? "").trim();
        const phone = String(form.get("phone") ?? "").trim();
        const email = String(form.get("email") ?? "").trim();
        const addressLine1 = String(form.get("addressLine1") ?? "").trim();
        const city = String(form.get("city") ?? "").trim();
        if (!fullName) {
          throw new Error("Customer name is required.");
        }

        const client = requireWorkflowClient();
        const customerId = customer.id;
        await updateStaffCustomer(client, {
          customerId,
          fullName,
          phone,
          email,
          addressLine1,
          city,
        });

        /* A picked file replaces the stored photo; the old object is simply
           superseded because the row keeps a single photo path. */
        const customerPhotoFile = form.get("customerPhotoFile");
        let customerPhotoWarning = false;
        if (customerPhotoFile instanceof File && customerPhotoFile.size > 0) {
          try {
            const { path, signedUrl } = await uploadCustomerImage(
              client,
              customerId,
              customerPhotoFile,
            );
            await setCustomerPhoto(client, customerId, path);
            setCustomerPhotos((current) => ({
              ...current,
              [customerId]: signedUrl,
            }));
          } catch {
            customerPhotoWarning = true;
          }
        }
        setManualCustomers((current) =>
          current.map((row) =>
            row.id === customer.id
              ? {
                  ...row,
                  name: fullName,
                  phone: phone || undefined,
                  email: email || undefined,
                  address:
                    addressLine1 && city ? `${addressLine1}, ${city}` : row.address,
                }
              : row,
          ),
        );
        setWorkflowCustomer(null);
        await completeWorkflow(
          customerPhotoWarning
            ? `${fullName} updated; photo not saved. Try the photo again.`
            : `${fullName} updated.`,
        );
        return;
      }

      if (activeWorkflow === "sale") {
        const customerName =
          String(form.get("customerName") ?? "").trim() || "Walk-in";
        const phoneTyped = String(form.get("phone") ?? "").trim();
        /* A counter customer may give no number, but a number that is given
           must be a real mobile one, stored in the shape customer records are
           matched by. */
        if (phoneTyped && !normalizeBdMobile(phoneTyped)) {
          throw new Error(
            "Enter a Bangladeshi mobile number for the customer, for example " +
              BD_MOBILE_EXAMPLE +
              ", or leave it blank for a walk-in.",
          );
        }
        const phone = phoneTyped ? (normalizeBdMobile(phoneTyped) ?? phoneTyped) : "";
        const email = String(form.get("email") ?? "").trim();
        const paymentMethod = String(form.get("paymentMethod") ?? "cash_on_delivery");
        const addressLine1 = "In-store pickup";
        const city = "Dhaka";
        /* Checkout-style: many products per sale. Duplicate picks of the same
           product merge into one line rather than erroring at the till. */
        const saleVariantIds = form.getAll("saleVariantId").map(String);
        const saleQuantities = form.getAll("saleQuantity").map(Number);
        const salePrices = form.getAll("salePrice").map(String);
        const quantityByVariant = new Map<string, number>();
        /* A typed line amount arrives as its derived unit price; blank means
           the catalog price stands. Last typed value wins on merged lines. */
        const priceByVariant = new Map<string, number>();
        saleVariantIds.forEach((id, index) => {
          quantityByVariant.set(
            id,
            (quantityByVariant.get(id) ?? 0) + (saleQuantities[index] ?? 0),
          );
          const rawPrice = salePrices[index];
          if (rawPrice !== undefined && rawPrice !== "") {
            const value = Number(rawPrice);
            if (Number.isFinite(value) && value >= 0) {
              priceByVariant.set(id, Math.round(value * 100) / 100);
            }
          }
        });
        const saleItems: Array<{
          item: InventoryItem;
          quantity: number;
          price?: number;
        }> = [];
        for (const [variantId, quantity] of quantityByVariant) {
          const item = inventory.find((row) => row.id === variantId);
          if (!item) throw new Error("Select a product for every line.");
          if (!item.published) {
            throw new Error(`${item.product} is hidden and cannot be added to a new sale.`);
          }
          if (!Number.isFinite(quantity) || quantity <= 0) {
            throw new Error(`Enter a valid quantity for ${item.product}.`);
          }
          if (item.available < quantity) {
            throw new Error(
              `Only ${item.available} available for ${item.product}.`,
            );
          }
          saleItems.push({ item, quantity, price: priceByVariant.get(variantId) });
        }
        if (!saleItems.length) throw new Error("Add at least one product.");
        const method = (
          ["cash_on_delivery", "bkash", "nagad", "card", "due"].includes(paymentMethod)
            ? paymentMethod
            : "cash_on_delivery"
        ) as "cash_on_delivery" | "bkash" | "nagad" | "card" | "due";
        /* A due must be traceable to a person. */
        if (method === "due" && !phone) {
          throw new Error("A customer phone number is required for a due sale.");
        }
        const total = saleItems.reduce(
          (sum, line) => sum + (line.price ?? line.item.price) * line.quantity,
          0,
        );
        const unitCount = saleItems.reduce(
          (sum, line) => sum + line.quantity,
          0,
        );
        const now = new Date();
        const saleNote = `Staff sale · ${saleItems.length} ${saleItems.length === 1 ? "product" : "products"}`;
        const salePayload: Parameters<typeof createStaffSale>[1] = {
          customerName,
          phone,
          email,
          shippingAddress: {
            address_line_1: addressLine1,
            city,
          },
          paymentMethod: method,
          items: saleItems.map((line) => ({
            sku: line.item.sku,
            quantity: line.quantity,
            ...(line.price !== undefined ? { price: line.price } : {}),
          })),
          notes: saleNote,
          idempotencyKey: crypto.randomUUID(),
        };
        const saleCustomerPhotoFile = form.get("saleCustomerPhotoFile");
        if (
          saleCustomerPhotoFile instanceof File &&
          saleCustomerPhotoFile.size > 0 &&
          (!phone || customerName === "Walk-in")
        ) {
          throw new Error(
            "Enter the customer's name and phone before adding a photo.",
          );
        }
        let salePhotoWarning = false;

        if (dataState === "live" && clientRef.current) {
          const saleResult = await createStaffSale(
            clientRef.current,
            salePayload,
          );
          if (
            saleCustomerPhotoFile instanceof File &&
            saleCustomerPhotoFile.size > 0
          ) {
            try {
              const { path, signedUrl } = await uploadCustomerImage(
                clientRef.current,
                saleResult.customer_id,
                saleCustomerPhotoFile,
              );
              await setCustomerPhoto(
                clientRef.current,
                saleResult.customer_id,
                path,
              );
              setCustomerPhotos((current) => ({
                ...current,
                [saleResult.customer_id]: signedUrl,
              }));
            } catch {
              /* The sale is already durable. Treat optional media as a
                 follow-up so retrying the form cannot create a second sale. */
              salePhotoWarning = true;
            }
          }
        } else {
          /* Offline checkout is acknowledged only after the owned outbox row
             and its optimistic workspace are durable in one transaction. */
          if (dataState !== "offline") throw new Error(liveWriteRequired);
          const ownerId = currentUserId;
          const ownerProfile = staffProfiles.find(
            (profile) => profile.id === ownerId,
          );
          const client = clientRef.current ?? createClient();
          clientRef.current = client;
          const { data: sessionData, error: sessionError } =
            await client.auth.getSession();
          if (sessionError) throw sessionError;
          if (
            !ownerId ||
            sessionData.session?.user.id !== ownerId ||
            !ownerProfile?.active ||
            !staffRoles.has(ownerProfile.role)
          ) {
            throw new StaffAccessError();
          }
          const isCash = method === "cash_on_delivery";
          /* A due hands goods over unpaid; the open payment becomes the
             customer's outstanding due in the customer list. */
          const isDue = method === "due";
          const optimisticOrder: AdminOrder = {
            id: crypto.randomUUID(),
            orderNumber: `POS-${now.getFullYear()}-${String(orders.length + 1).padStart(6, "0")}`,
            customer: customerName,
            status: isCash || isDue ? "processing" : "pending_payment",
            total,
            items: unitCount,
            placedAt: now.toLocaleString("en-BD", {
              day: "2-digit",
              month: "short",
              hour: "numeric",
              minute: "2-digit",
            }),
            placedIso: now.toISOString(),
            address: addressLine1,
            paymentMethod: paymentLabel(method),
            paymentStatus: isCash ? "Paid" : "Created",
            /* A counter sale has no shopper-entered transaction ID; only
               storefront bKash orders carry one. */
            paymentReference: null,
          };
          const nextOrders = [optimisticOrder, ...orders];
          const nextInventory = inventory.map((row) => {
            const line = saleItems.find((sale) => sale.item.id === row.id);
            return line
              ? {
                  ...row,
                  reserved: row.reserved + line.quantity,
                  available: Math.max(0, row.available - line.quantity),
                }
              : row;
          });
          let nextManualCustomers = manualCustomers;
          /* Only save a customer card when staff actually typed details. */
          if (customerName !== "Walk-in" || phone) {
            const customerExists = manualCustomers.some(
              (row) => row.name.toLowerCase() === customerName.toLowerCase(),
            );
            if (!customerExists) {
              const nextCustomer: CustomerRecord = {
                name: customerName,
                phone: phone || undefined,
                email: email || undefined,
                address: addressLine1,
                orders: 0,
                items: 0,
                totalSpent: 0,
                due: 0,
                lastOrderIso: now.toISOString(),
              };
              nextManualCustomers = [nextCustomer, ...manualCustomers];
            }
          }
          const optimisticSnapshot: WorkspaceSnapshot = {
            inventory: nextInventory,
            movements,
            suppliers,
            purchaseOrders,
            /* Optional on the type, so leaving it out compiled — and
               applySnapshot then restored it as [], emptying the vendor
               Deliveries tab and "where this stock came from" until the next
               live load, over a sale that never touched a receipt. */
            purchaseReceipts,
            returns,
            staffProfiles,
            categoryOptions,
            manualCustomers: nextManualCustomers,
            orders: nextOrders,
            monthlyLive,
            currentUserId: ownerId,
            customerPhotos,
          };
          const savedAt = await enqueueOutboxWithWorkspace(
            "staff_sale",
            salePayload,
            ownerId,
            optimisticSnapshot,
          );
          setInventory(nextInventory);
          setOrders(nextOrders);
          setManualCustomers(nextManualCustomers);
          setLastSyncedAt(savedAt);
          await refreshQueueCount(ownerId);
        }
        const saleSummary = `Sale · ${money(total)} · ${unitCount} ${unitCount === 1 ? "item" : "items"}`;
        try {
          await completeWorkflow(
            salePhotoWarning
              ? `${saleSummary} · photo not saved; add it from Customers`
              : saleSummary,
          );
        } catch {
          /* The sale itself is durable — only the workspace refresh after
             it failed. Close the dialog anyway: leaving the sold cart on
             screen invites a resubmit that would sell everything twice. */
          setActiveWorkflow(null);
          setSelectedPurchaseOrder(null);
          setToast(
            `${saleSummary} · workspace refresh failed — reload to see it`,
          );
        }
        /* Clear the draft only now, after the sale dialog is gone —
           cleared any earlier, the still-mounted dialog's mirror effect
           would republish the sold cart as a fresh draft and pre-fill the
           next sale with it. */
        publishSaleCart(null);
        return;
      }

      if (activeWorkflow === "purchase_order") {
        const supplierId = String(form.get("supplierId") ?? "");
        const supplier = suppliers.find((item) => item.id === supplierId);
        const expectedAt = String(form.get("expectedAt") ?? "").trim();
        const notes = String(form.get("notes") ?? "").trim();
        const variantIds = form.getAll("poVariantId").map(String);
        const enteredQuantities = form.getAll("poQuantity").map(Number);
        const quantityUnits = form.getAll("poQuantityUnit").map(String);
        const unitCosts = form.getAll("poUnitCost").map(Number);
        const lines = variantIds.map((variantId, index) => {
          const item = inventory.find((row) => row.id === variantId);
          return {
            variantId,
            quantity: item
              ? convertQuantity(
                  enteredQuantities[index],
                  quantityUnits[index] ?? item.unitName,
                  item.unitName,
                )
              : enteredQuantities[index],
            unitCost: unitCosts[index],
          };
        });

        if (!supplier) throw new Error("Choose an active supplier.");
        /* create_purchase_order and update_purchase_order both raise "The
           supplier is not active", and only the existence of the vendor was
           being checked — so a whole order could be filled in and priced
           before the save bounced it. */
        if (!supplier.active) {
          throw new Error(
            `${supplier.name} is retired — reactivate the vendor before ordering from them.`,
          );
        }
        if (!inventory[0]?.locationId) {
          throw new Error("No active destination location is available.");
        }
        if (
          lines.length === 0 ||
          lines.some(
            (line) =>
              !line.variantId ||
              !Number.isFinite(line.quantity) ||
              line.quantity <= 0 ||
              !Number.isFinite(line.unitCost) ||
              line.unitCost < 0,
          )
        ) {
          throw new Error(
            "Every line needs an item, positive quantity, and valid unit cost.",
          );
        }
        if (new Set(variantIds).size !== variantIds.length) {
          throw new Error("Each product variant can appear only once.");
        }

        /* When the dialog was opened from a Draft or Submitted row this is an
           edit: the order keeps its number and status, but header and lines
           are replaced with what the form now holds. Approval is the point of
           no return — it records incoming stock — so nothing past it opens
           here. */
        const editingDraft =
          selectedPurchaseOrder &&
          (selectedPurchaseOrder.status === "Draft" ||
            selectedPurchaseOrder.status === "Submitted")
            ? selectedPurchaseOrder
            : null;

        if (!clientRef.current) throw new Error(liveWriteRequired);
        if (editingDraft) {
          await updatePurchaseOrder(clientRef.current, {
            purchaseOrderId: editingDraft.id,
            supplierId,
            expectedAt: expectedAt || null,
            notes,
            lines,
          });
        } else {
          await createPurchaseOrder(clientRef.current, {
            supplierId,
            destinationLocationId: inventory[0].locationId,
            expectedAt: expectedAt || null,
            notes,
            lines,
            idempotencyKey: crypto.randomUUID(),
          });
        }

        await completeWorkflow(
          editingDraft
            ? `${editingDraft.number} updated.`
            : "Draft purchase order created. Confirm it when it is final.",
        );
        return;
      }

      if (activeWorkflow === "po_receive") {
        const order = selectedPurchaseOrder;
        if (!order) throw new Error("Choose a purchase order to receive.");

        /* One quantity input per outstanding line: deliveries arrive short or
           with items missing, so every line records what actually came. */
        const lineIds = form.getAll("receiveLineId").map(String);
        const enteredQuantities = form
          .getAll("receiveQty")
          .map((value) => Number(String(value).trim() || 0));
        const quantityUnits = form.getAll("receiveUnit").map(String);
        /* The rates this delivery actually came in at. They are recorded on
           the receipt itself, so what the vendor charged and what the shop
           was selling at stay readable long after either rate moves. */
        const enteredBuyRates = form
          .getAll("receiveBuyRate")
          .map((value) => Number(String(value).trim()));
        const enteredSellRates = form
          .getAll("receiveSellRate")
          .map((value) => Number(String(value).trim()));
        const closeShort = form.get("closeShort") === "on";

        const receipts = lineIds.flatMap((lineId, index) => {
          const line = order.lines.find((item) => item.id === lineId);
          if (!line) return [];
          const item = inventory.find((row) => row.id === line.variantId);
          return [
            {
              line,
              quantity: item
                ? convertQuantity(
                    enteredQuantities[index] ?? 0,
                    quantityUnits[index] ?? item.unitName,
                    item.unitName,
                  )
                : enteredQuantities[index] ?? 0,
              buyRate: enteredBuyRates[index],
              sellRate: enteredSellRates[index],
            },
          ];
        });
        for (const { line, quantity, buyRate, sellRate } of receipts) {
          if (
            !Number.isFinite(quantity) ||
            quantity < 0 ||
            quantity > line.ordered - line.received
          ) {
            throw new Error(
              `${line.label}: the received quantity must be between 0 and ${line.ordered - line.received}.`,
            );
          }
          if (quantity > 0 && (!Number.isFinite(buyRate) || buyRate < 0)) {
            throw new Error(`${line.label}: enter a valid buy rate.`);
          }
          if (quantity > 0 && (!Number.isFinite(sellRate) || sellRate < 0)) {
            throw new Error(`${line.label}: enter a valid sell rate.`);
          }
        }
        const receiving = receipts.filter((receipt) => receipt.quantity > 0);
        const fullyReceived = receipts.every(
          ({ line, quantity }) => line.received + quantity >= line.ordered,
        );
        if (!receiving.length && !(closeShort && !fullyReceived)) {
          throw new Error(
            "Enter what arrived — or tick the close option to write off the missing items.",
          );
        }

        const client = requireWorkflowClient();
        for (const { line, quantity, buyRate, sellRate } of receiving) {
          await receivePurchaseOrderItem(client, {
            purchaseOrderItemId: line.id,
            quantity,
            note: `Received in admin workspace for ${friendlyPoNumber(order.number)}`,
            idempotencyKey: crypto.randomUUID(),
            unitCost: buyRate,
            sellPrice: sellRate,
          });
        }
        /* Closing short backs the never-arriving remainder out of the
           in-transit figure while keeping every posted receipt. */
        if (closeShort && !fullyReceived) {
          await updatePurchaseOrderStatus(
            client,
            order.id,
            "closed",
            crypto.randomUUID(),
          );
        }
        await completeWorkflow(
          closeShort && !fullyReceived
            ? "Receipt posted. The order is closed — missing items were written off."
            : "Purchase-order receipt posted.",
        );
        return;
      }

      if (activeWorkflow === "receive") {
        const client = requireWorkflowClient();
        const reference = String(form.get("reference") ?? "").trim() || "MANUAL";
        const variantIds = form.getAll("receiveVariantId").map(String);
        const quantityInputs = form.getAll("receiveQuantity").map(String);
        const units = form.getAll("receiveUnit").map(String);
        if (!variantIds.length) {
          throw new Error("Add at least one product to receive.");
        }
        const lines = variantIds.map((variantId, index) => {
          const lineItem = inventory.find((row) => row.id === variantId);
          if (!lineItem) throw new Error("Choose an inventory item.");
          const quantity = convertQuantity(
            Number(quantityInputs[index] ?? ""),
            units[index] || lineItem.unitName,
            lineItem.unitName,
          );
          if (!Number.isFinite(quantity) || quantity <= 0) {
            throw new Error(
              `Enter a quantity for ${lineItem.product} · ${lineItem.variant}.`,
            );
          }
          return { item: lineItem, quantity };
        });

        let autoPurchaseOrders = 0;
        for (const { item: lineItem, quantity } of lines) {
          if (lineItem.supplierId && canManageOperations) {
            /* The product already knows its vendor, brand, and buy rate, so
               the paperwork files itself: a one-line purchase order at the
               current buy rate, approved and received in the same breath.
               Vendor purchase totals and the monthly purchases figure stay
               true without anyone touching the PO screen. */
            const created = (await createPurchaseOrder(client, {
              supplierId: lineItem.supplierId,
              destinationLocationId: lineItem.locationId,
              expectedAt: null,
              notes: reference || `Quick restock · ${lineItem.product} · ${lineItem.variant}`,
              lines: [{ variantId: lineItem.id, quantity, unitCost: lineItem.unitCost }],
              idempotencyKey: crypto.randomUUID(),
            })) as { purchase_order_id?: string };
            const poId = created.purchase_order_id;
            if (!poId) throw new Error("The purchase order could not be created.");
            await updatePurchaseOrderStatus(client, poId, "submitted", crypto.randomUUID());
            await updatePurchaseOrderStatus(client, poId, "approved", crypto.randomUUID());
            const { data: poItems, error: poItemsError } = await client
              .from("purchase_order_items")
              .select("id")
              .eq("purchase_order_id", poId);
            if (poItemsError) {
              throw new Error(
                `The purchase-order line could not be loaded: ${poItemsError.message}`,
              );
            }
            const lineId = poItems?.[0]?.id;
            if (!lineId) throw new Error("The purchase-order line could not be found.");
            await receivePurchaseOrderItem(client, {
              purchaseOrderItemId: lineId,
              quantity,
              note: reference || "Quick restock",
              idempotencyKey: crypto.randomUUID(),
            });
            autoPurchaseOrders += 1;
          } else {
            await receiveStock(client, {
              variantId: lineItem.id,
              locationId: lineItem.locationId,
              quantity,
              referenceType: "manual_receipt",
              referenceId: null,
              note: reference,
              idempotencyKey: crypto.randomUUID(),
            });
          }
        }
        await completeWorkflow(
          `${
            lines.length === 1
              ? "Stock receipt posted."
              : `${lines.length} products received.`
          }${
            autoPurchaseOrders
              ? ` ${autoPurchaseOrders} vendor purchase ${
                  autoPurchaseOrders === 1 ? "order was" : "orders were"
                } filed automatically.`
              : ""
          }`,
        );
        return;
      }

      const itemId = String(form.get("itemId") ?? "");
      const item = inventory.find((row) => row.id === itemId);
      if (!item) throw new Error("Choose a product before posting this movement.");

      const client = requireWorkflowClient();
      const enteredQuantity = Number(form.get("quantity"));
      const quantity = convertQuantity(
        enteredQuantity,
        String(form.get("quantityUnit") ?? item.unitName),
        item.unitName,
      );
      if (!Number.isFinite(quantity)) {
        throw new Error("Enter a valid quantity.");
      }
      const reason = String(form.get("reason") ?? "").trim();
      const unitLabel = quantityUnitLabel(item.unitName);
      const productLabel = `${item.product} · ${item.variant}`;

      /* Adjust and damage file under a reason code; the note is the detail.
         Codes that explain nothing by themselves need that detail. */
      const requireReasonCode = (
        codes: readonly string[],
        movement: string,
      ) => {
        const code = String(form.get("reasonCode") ?? "").trim();
        if (!code || !codes.includes(code)) {
          throw new Error(`Choose a reason for this ${movement}.`);
        }
        if (reasonCodesNeedingDetail.has(code) && !reason) {
          throw new Error(
            `"${code}" needs a note — say what this ${movement} is for.`,
          );
        }
        return composeStockReason(code, reason);
      };

      /* Runs after the movement's own validation and before the write: an
         absurd quantity is refused, an unusual one is confirmed. A refused
         confirm returns without posting anything. */
      const confirmStockMovement = (movement: string) => {
        const magnitude = Math.abs(quantity);
        if (magnitude >= stockMovementHardLimitUnits) {
          throw new Error(
            `${magnitude.toLocaleString("en-BD")} ${unitLabel} is too large to post as one ${movement}. Do a physical count and post the real figure instead.`,
          );
        }
        if (
          magnitude > stockMovementConfirmUnits ||
          magnitude > stockMovementConfirmMultipleOfOnHand * item.onHand
        ) {
          return window.confirm(
            `Post a ${movement} of ${quantity.toLocaleString("en-BD")} ${unitLabel} for ${productLabel}?\n\nOn hand right now: ${item.onHand.toLocaleString("en-BD")} ${unitLabel}. This is well outside the usual range — check the figure before confirming.`,
          );
        }
        return true;
      };

      if (activeWorkflow === "adjust") {
        if (!quantity) {
          throw new Error("Enter a non-zero adjustment.");
        }
        const filedReason = requireReasonCode(adjustReasonCodes, "adjustment");
        if (item.available + quantity < 0) {
          throw new Error("This adjustment would make available stock negative.");
        }
        if (!confirmStockMovement("adjustment")) return;
        await adjustInventory(client, {
          variantId: item.id,
          locationId: item.locationId,
          quantityDelta: quantity,
          referenceId: null,
          reason: filedReason,
          idempotencyKey: crypto.randomUUID(),
        });
        await completeWorkflow("Inventory adjustment posted.");
        return;
      }

      if (activeWorkflow === "damage") {
        if (quantity <= 0) {
          throw new Error("Enter the damaged quantity.");
        }
        const filedReason = requireReasonCode(damageReasonCodes, "damage record");
        if (quantity > item.available) {
          throw new Error("Damaged quantity exceeds available stock.");
        }
        if (!confirmStockMovement("damage record")) return;
        await recordDamage(client, {
          variantId: item.id,
          locationId: item.locationId,
          quantity,
          referenceId: null,
          reason: filedReason,
          idempotencyKey: crypto.randomUUID(),
        });
        await completeWorkflow("Damaged stock recorded.");
        return;
      }

      if (activeWorkflow === "dispose") {
        if (quantity <= 0 || !reason) {
          throw new Error("Enter the disposal quantity and a reason.");
        }
        if (quantity > item.damaged) {
          throw new Error("Disposal quantity exceeds recorded damaged stock.");
        }
        await disposeDamagedStock(client, {
          variantId: item.id,
          locationId: item.locationId,
          quantity,
          referenceId: null,
          reason,
          idempotencyKey: crypto.randomUUID(),
        });
        await completeWorkflow("Damaged stock disposal posted.");
        return;
      }

      if (activeWorkflow === "return") {
        const disposition = String(form.get("disposition") ?? "restock");
        if (quantity <= 0) throw new Error("Return quantity must be greater than zero.");
        if (!client) throw new Error(liveWriteRequired);
        await inspectReturn(client, {
          variantId: item.id,
          locationId: item.locationId,
          quantity,
          disposition: disposition === "damaged" ? "damaged" : "restock",
          referenceId: null,
          reason:
            reason ||
            (disposition === "damaged"
              ? "Returned item failed inspection"
              : "Returned item passed inspection"),
          receiptIdempotencyKey: crypto.randomUUID(),
          dispositionIdempotencyKey: crypto.randomUUID(),
        });
        await completeWorkflow("Return inspection posted.");
      }
    } catch (error) {
      setToast(error instanceof Error ? error.message : "The action could not be completed.");
    } finally {
      setProcessing(false);
    }
  };

  const sourceLabel =
    dataState === "live"
      ? "Live inventory"
      : dataState === "offline"
        ? "Offline inventory"
      : dataState === "sign_in"
        ? "Staff sign-in required"
        : dataState === "checking"
          ? "Checking connection"
          : dataState === "error"
            ? "Connection needs attention"
            : "Inventory unavailable";

  const sourceDescription =
    dataState === "live"
      ? "Live data"
      : dataState === "offline"
        ? "Verified cached data"
      : dataState === "sign_in"
        ? "Sign in required"
        : dataState === "checking"
          ? "Connecting…"
          : dataState === "error"
            ? "Live data unavailable"
            : "No data loaded";

  const handleSignOut = async () => {
    if (!confirmLeavingEditor(null)) return;
    const client = clientRef.current ?? createClient();
    clientRef.current = client;
    /* The saved draft deliberately survives sign-out — it lives in
       live_carts and reopens with the next sale. Flush any snapshot still
       debouncing while the token works, then let the chain drain. */
    flushSaleCart();
    await saleCartPublish.current.chain;
    await client.auth.signOut().catch(() => undefined);
    setCurrentUserId(null);
    setQueuedSales(0);
    setFailedSales(0);
    setDataState("sign_in");
  };

  if (dataState === "error") {
    return (
      <StaffUnavailableScreen
        message={connectionError}
        onRetry={() => {
          setDataState("checking");
          setConnectionAttempt((current) => current + 1);
        }}
      />
    );
  }

  /* The workspace stays behind a real Supabase staff session. */
  if (dataState === "checking" || dataState === "sign_in") {
    return (
      <StaffLoginScreen
        state={dataState}
        onPasswordSignIn={async (email, password) => {
          const client = clientRef.current ?? createClient();
          clientRef.current = client;
          const { error } = await client.auth.signInWithPassword({
            email,
            password,
          });
          if (error) throw error;
          await loadLiveData();
        }}
        onEmailLink={async (email) => {
          const client = clientRef.current ?? createClient();
          clientRef.current = client;
          const { error } = await client.auth.signInWithOtp({
            email,
            options: {
              emailRedirectTo: `${window.location.origin}/auth/callback?next=/staff-portal`,
              shouldCreateUser: false,
            },
          });
          if (error) throw error;
        }}
      />
    );
  }

  return (
    <div className="admin-shell">
      <aside
        className={`admin-sidebar ${sidebarOpen ? "sidebar-open" : ""} ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}
      >
        <div className="admin-brand-row">
          <Link
            href="/"
            aria-label="Back to Adhel Mart storefront"
            onClick={(event) => {
              if (!confirmLeavingEditor(null)) event.preventDefault();
            }}
          >
            <img className="brand-full" src="/adhel-logo.png" width={174} height={32} alt="Adhel Mart" />
            <img className="brand-mark" src="/adhel-mark.png" width={30} height={30} alt="Adhel Mart" />
          </Link>
          <button
            className="sidebar-collapse-toggle"
            type="button"
            aria-label={sidebarCollapsed ? "Expand navigation" : "Collapse navigation"}
            title={sidebarCollapsed ? "Expand" : "Collapse"}
            onClick={() => {
              const next = !sidebarCollapsed;
              setSidebarCollapsed(next);
              writeSidebarPreference(next ? "collapsed" : "expanded");
            }}
          >
            {sidebarCollapsed ? <ChevronsRight size={18} /> : <ChevronsLeft size={18} />}
          </button>
          <button
            className="sidebar-close-mobile"
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Close navigation"
          >
            <X size={18} />
          </button>
        </div>
        <span className="workspace-label">Staff portal</span>
        <nav className="admin-nav" aria-label="Administration">
          {visibleNavigation.map(({ id, label, icon: Icon, children }) => {
            const active =
              section === id ||
              Boolean(children?.some((child) => child.id === section));
            return (
              <button
                key={id}
                className={active ? "active" : ""}
                type="button"
                title={sidebarCollapsed ? label : undefined}
                onClick={() => chooseSection(children ? children[0].id : id)}
              >
                <Icon size={16} />
                <em>{label}</em>
                {id === "products" && totals.needsReorder > 0 ? (
                  <span
                    title={`Needs reorder: ${totals.needsReorder} SKU${totals.needsReorder === 1 ? "" : "s"} at or below reorder point, out of stock included`}
                    aria-label={`Needs reorder: ${totals.needsReorder} SKU${totals.needsReorder === 1 ? "" : "s"} at or below reorder point, out of stock included`}
                  >
                    {totals.needsReorder}
                  </span>
                ) : null}
                {id === "hero" && (heroDirty || homepageDirty || contentDirty || popupDirty || linksDirty) ? <span>•</span> : null}
              </button>
            );
          })}
        </nav>
      </aside>

      {sidebarOpen ? (
        <button
          className="sidebar-backdrop"
          type="button"
          aria-label="Close sidebar"
          onClick={() => setSidebarOpen(false)}
        />
      ) : null}

      <div className="admin-main">
        <header className="admin-topbar">
          <button className="sidebar-trigger" type="button" onClick={() => setSidebarOpen(true)} aria-label="Open navigation">
            <Menu size={20} />
          </button>
          <h1 className="admin-topbar-title">{sectionTitles[section]}</h1>
          <label className="admin-global-search">
            <Search size={16} />
            <span className="sr-only">Search administration</span>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder={searchPlaceholder}
            />
            {search ? (
              <button
                type="button"
                className="clear-search"
                onClick={() => setSearch("")}
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            ) : null}
          </label>
          <div className="admin-heading-actions topbar-quick-actions">
            <QuickActionButtons
              canManage={canManageOperations}
              onOpen={openWorkflow}
            />
          </div>
          <div className="admin-top-actions">
            <OrderNoticeBell
              store={orderNotices.store}
              unread={orderNotices.unread}
              customerNames={orderCustomerNames}
              soundOn={orderNotices.soundOn}
              desktop={orderNotices.desktop}
              onOpen={orderNotices.openNotice}
              onMarkAllRead={orderNotices.markAllRead}
              onClear={orderNotices.clear}
              onToggleSound={orderNotices.toggleSound}
              onEnableDesktop={() => void orderNotices.enableDesktopAlerts()}
            />
            <div className="profile-menu" ref={profileMenuRef}>
              <button
                type="button"
                className="profile-menu-trigger"
                /* .profile-menu-meta is display:none below the tablet
                   breakpoint, and it holds the only text in this button — so
                   without an explicit name the control announced as "button". */
                aria-label={`Account menu — ${currentStaffProfile?.fullName ?? "Staff"}`}
                aria-expanded={profileOpen}
                aria-haspopup="menu"
                onClick={() => setProfileOpen((open) => !open)}
              >
                <span className="topbar-avatar" aria-hidden="true">
                  {initials(currentStaffProfile?.fullName ?? "Staff")}
                </span>
                <span className="profile-menu-meta">
                  <strong>{currentStaffProfile?.fullName ?? "Staff"}</strong>
                  <small>
                    {currentStaffProfile
                      ? roleLabel(currentStaffProfile.role)
                      : "Staff"}
                  </small>
                </span>
                <ChevronDown size={14} className={profileOpen ? "is-open" : undefined} />
              </button>
              {profileOpen ? (
                <div className="profile-menu-dropdown" role="menu">
                  <div className="profile-menu-card">
                    <span className="topbar-avatar" aria-hidden="true">
                      {initials(currentStaffProfile?.fullName ?? "Staff")}
                    </span>
                    <div>
                      <strong>{currentStaffProfile?.fullName ?? "Staff"}</strong>
                      <small>
                        {currentStaffProfile
                          ? roleLabel(currentStaffProfile.role)
                          : "Staff"}
                      </small>
                    </div>
                  </div>
                  <Link
                    href="/"
                    role="menuitem"
                    onClick={(event) => {
                      if (!confirmLeavingEditor(null)) event.preventDefault();
                      setProfileOpen(false);
                    }}
                  >
                    <ArrowLeft size={15} /> Storefront
                  </Link>
                  <button
                    type="button"
                    role="menuitem"
                    className="profile-signout"
                    onClick={() => {
                      setProfileOpen(false);
                      void handleSignOut();
                    }}
                  >
                    <LogOut size={15} /> Sign out
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <DesktopAlertNudge
          show={orderNotices.showNudge}
          desktop={orderNotices.desktop}
          onEnable={() => void orderNotices.enableDesktopAlerts()}
          onDismiss={orderNotices.dismissNudge}
        />

        <main id="main-content" tabIndex={-1} className="admin-content">
          {sectionTabs ? (
            <div className="section-tabs" role="tablist" aria-label="Section pages">
              {sectionTabs.map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={section === tab.id}
                  className={section === tab.id ? "active" : ""}
                  onClick={() => chooseSection(tab.id)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          ) : null}
          <div className="admin-page-toolbar">
            {section === "products" ||
            section === "reports" ||
            section === "orders" ||
            section === "customers" ||
            section === "daily" ||
            section === "purchasing" ||
            section === "purchase_lines" ||
            section === "returns" ||
            section === "suppliers" ||
            section === "access" ? (
              <ListToolbar
                search={search}
                setSearch={setSearch}
                placeholder={searchPlaceholder}
                showSearch={false}
                filter={filter}
                setFilter={setFilter}
                categoryFilter={section === "products" || section === "reports" ? categoryFilter : undefined}
                setCategoryFilter={section === "products" || section === "reports" ? setCategoryFilter : undefined}
                categoryChoices={section === "products" || section === "reports" ? productCategoryChoices : undefined}
                filterOptions={
                  section === "products" || section === "reports"
                      ? [
                          { value: "all", label: "All products" },
                          { value: "Live", label: "Live on site" },
                          { value: "Hidden", label: "Hidden" },
                          { value: "Healthy", label: "Healthy stock" },
                          /* Counts are display-only; the filter matches on
                             the value, which stays fixed. */
                          { value: "Needs reorder", label: `Needs reorder (${formatCount(totals.needsReorder)})` },
                          { value: "Low stock", label: `Low stock (${formatCount(totals.lowStock)})` },
                          { value: "Out of stock", label: `Out of stock (${formatCount(totals.outOfStock)})` },
                          { value: "Missing cost", label: "Missing cost" },
                          { value: "Negative margin", label: "Negative margin" },
                        ]
                      : section === "orders" || section === "daily"
                        ? [
                            ...(section === "orders"
                              ? [{ value: "open", label: "Needs attention" }]
                              : []),
                            { value: "all", label: "All statuses" },
                            { value: "draft", label: "Draft" },
                            { value: "pending_payment", label: "Pending payment" },
                            { value: "paid", label: "Paid" },
                            { value: "processing", label: "Processing" },
                            { value: "partially_fulfilled", label: "Partially fulfilled" },
                            { value: "fulfilled", label: "Fulfilled" },
                            { value: "cancelled", label: "Cancelled" },
                            { value: "refunded", label: "Refunded" },
                          ]
                        : section === "customers"
                          ? [
                              { value: "all", label: "All customers" },
                              { value: "repeat", label: "Repeat buyers" },
                              { value: "new", label: "First order" },
                              { value: "contact", label: "Contact only" },
                            ]
                          : section === "purchasing" || section === "purchase_lines"
                            ? [
                                { value: "all", label: "All statuses" },
                                { value: "Draft", label: "Draft" },
                                { value: "Submitted", label: "Submitted" },
                                { value: "Approved", label: "Approved" },
                                { value: "Part received", label: "Part received" },
                                { value: "Received", label: "Received" },
                                { value: "Cancelled", label: "Cancelled" },
                              ]
                            : section === "returns"
                                ? [
                                    { value: "all", label: "All returns" },
                                    { value: "requested", label: "Requested" },
                                    { value: "inspected", label: "Inspected" },
                                    { value: "completed", label: "Completed" },
                                    { value: "restock", label: "Restock" },
                                    { value: "damaged", label: "Damaged" },
                                  ]
                                : section === "suppliers"
                                  ? [
                                      { value: "all", label: "All vendors" },
                                      { value: "active", label: "Active" },
                                      { value: "inactive", label: "Inactive" },
                                    ]
                                  : [
                                      { value: "all", label: "All members" },
                                      { value: "active", label: "Active" },
                                      { value: "inactive", label: "Inactive" },
                                      { value: "admin", label: "Administrators" },
                                      { value: "manager", label: "Managers" },
                                      { value: "staff", label: "Staff" },
                                    ]
                }
                resultCount={
                  section === "products"
                      ? `${visibleProductGroups.length} of ${new Set(inventory.map((item) => item.productId)).size}`
                      : section === "reports"
                        ? undefined
                      : section === "orders"
                        ? `${visibleOrders.length} of ${orders.length}`
                        : section === "customers"
                          ? `${visibleCustomers.length} of ${customers.length}`
                          : section === "daily"
                            ? `${visibleDailyOrders.length} of ${daily.orderCount}`
                            : section === "purchasing"
                              ? `${visiblePurchaseOrders.length} of ${purchaseOrders.length}`
                              : section === "purchase_lines"
                                ? `${visiblePurchaseLines.length} of ${purchaseLines.length}`
                                : section === "returns"
                                  ? `${visibleReturns.length} of ${returns.length}`
                                  : section === "suppliers"
                                    ? `${visibleSuppliers.length} of ${suppliers.length}`
                                    : `${visibleStaff.length} of ${staffProfiles.length}`
                }
              />
            ) : null}
            <div className="admin-heading-actions">
              {section === "overview" ? (
                <div className="overview-quick-actions">
                  <QuickActionButtons
                    canManage={canManageOperations}
                    onOpen={openWorkflow}
                  />
                </div>
              ) : null}
              {section === "products" ? (
                <>
                  {canManageOperations ? (
                    <button type="button" className="heading-chip" onClick={() => openWorkflow("category")}>
                      <Plus size={14} /> Category
                    </button>
                  ) : null}
                  <button type="button" className="heading-chip" onClick={() => openWorkflow("receive")}>
                    <PackagePlus size={14} /> Receive
                  </button>
                  <button type="button" className="heading-chip" onClick={() => openWorkflow("adjust")}>
                    <RefreshCw size={14} /> Adjust
                  </button>
                  <button type="button" className="heading-chip" onClick={() => openWorkflow("damage")}>
                    <AlertTriangle size={14} /> Damage
                  </button>
                  {canManageOperations ? (
                    <button type="button" onClick={() => openImport("products")}>
                      <Upload size={14} /> Import
                    </button>
                  ) : null}
                  <button type="button" onClick={() => exportCurrentSection()}>
                    <Download size={14} /> Export
                  </button>
                  {canManageOperations ? (
                    <button type="button" className="admin-primary-button" onClick={() => openWorkflow("product")}>
                      <Plus size={15} /> Product
                    </button>
                  ) : null}
                </>
              ) : null}
              {section === "orders" ? (
                <>
                  <button type="button" onClick={() => openImport("orders")}>
                    <Upload size={14} /> Import
                  </button>
                  <button type="button" onClick={() => exportCurrentSection()}>
                    <Download size={14} /> Export
                  </button>
                  <button type="button" className="admin-primary-button" onClick={() => openWorkflow("sale")}>
                    <Plus size={15} /> Sale
                  </button>
                </>
              ) : null}
              {section === "customers" ? (
                <>
                  <button type="button" onClick={() => openImport("customers")}>
                    <Upload size={14} /> Import
                  </button>
                  <button type="button" onClick={() => exportCurrentSection()}>
                    <Download size={14} /> Export
                  </button>
                  <button type="button" className="admin-primary-button" onClick={() => openWorkflow("customer")}>
                    <Plus size={15} /> Customer
                  </button>
                </>
              ) : null}
              {section === "daily" ? (
                <>
                  <label className="heading-date">
                    <CalendarDays size={14} />
                    <input
                      type="date"
                      value={reportDate}
                      max={localDay(new Date().toISOString())}
                      onChange={(event) => {
                        if (event.target.value) setReportDate(event.target.value);
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="heading-chip"
                    onClick={() => setReportDate(localDay(new Date().toISOString()))}
                  >
                    Today
                  </button>
                  <button type="button" onClick={() => exportCurrentSection()}>
                    <Download size={14} /> Export
                  </button>
                  <button type="button" className="admin-primary-button" onClick={() => openWorkflow("sale")}>
                    <Plus size={15} /> Sale
                  </button>
                </>
              ) : null}
              {section === "monthly" ? (
                monthlyLive === null ? (
                  <button
                    type="button"
                    className="admin-primary-button"
                    onClick={() => setConnectionAttempt((current) => current + 1)}
                  >
                    <RefreshCw size={14} /> Retry report
                  </button>
                ) : (
                  <>
                  <button type="button" onClick={() => exportCurrentSection()}>
                    <Download size={14} /> Export
                  </button>
                  <button type="button" className="heading-chip" onClick={() => chooseSection("orders")}>
                    Orders
                  </button>
                  <button type="button" className="heading-chip" onClick={() => chooseSection("purchasing")}>
                    Purchases
                  </button>
                  </>
                )
              ) : null}
              {section === "purchasing" || section === "purchase_lines" ? (
                <>
                  {canManageOperations ? (
                    <button type="button" className="heading-chip" onClick={() => openWorkflow("supplier")}>
                      <Truck size={14} /> Vendor
                    </button>
                  ) : null}
                  {canManageOperations ? (
                    <button type="button" onClick={() => openImport("purchase_orders")}>
                      <Upload size={14} /> Import
                    </button>
                  ) : null}
                  <button type="button" onClick={() => exportCurrentSection()}>
                    <Download size={14} /> Export
                  </button>
                  {canManageOperations ? (
                    <button type="button" className="admin-primary-button" onClick={() => openWorkflow("purchase_order")}>
                      <Plus size={15} /> New PO
                    </button>
                  ) : null}
                </>
              ) : null}
              {section === "returns" ? (
                <>
                  <button
                    type="button"
                    className="heading-chip"
                    disabled={totals.damaged <= 0}
                    onClick={() => openWorkflow("dispose")}
                  >
                    <Trash2 size={14} /> Dispose
                  </button>
                  <button type="button" onClick={() => exportCurrentSection()}>
                    <Download size={14} /> Export
                  </button>
                  <button type="button" className="admin-primary-button" onClick={() => openWorkflow("return")}>
                    <Plus size={15} /> Inspect
                  </button>
                </>
              ) : null}
              {section === "suppliers" ? (
                <>
                  {canManageOperations ? (
                    <button type="button" onClick={() => openImport("vendors")}>
                      <Upload size={14} /> Import
                    </button>
                  ) : null}
                  <button type="button" onClick={() => exportCurrentSection()}>
                    <Download size={14} /> Export
                  </button>
                  {canManageOperations ? (
                    <button type="button" className="admin-primary-button" onClick={() => openWorkflow("supplier")}>
                      <Plus size={15} /> Vendor
                    </button>
                  ) : null}
                </>
              ) : null}
              {section === "access" ? (
                <span className="ledger-lock">
                  <ShieldCheck size={13} />
                  {canManageAccess ? "Admin" : "Read only"}
                </span>
              ) : null}
              {section === "reports" ? (
                <button type="button" onClick={() => exportCurrentSection()}>
                  <Download size={14} /> Export
                </button>
              ) : null}
            </div>
          </div>

          {dataState !== "live" ? (
            <section className={`admin-mode-banner mode-${dataState}`}>
              <div>
                <ShieldCheck size={16} />
                <span><strong>{sourceLabel}</strong>{sourceDescription}</span>
              </div>
            </section>
          ) : null}

          {section === "overview" ? (
            <>
              {/* Every tile is a shortcut into the page that explains it. */}
              <section className="admin-stat-grid" aria-label="Inventory summary">
                <button type="button" onClick={() => chooseSection("reports")}>
                  <div className="stat-icon"><Boxes size={16} /></div>
                  <span>Stock value</span><strong>{money(totals.value)}</strong>
                  <small>At buy rate · open reports</small>
                </button>
                <button type="button" onClick={() => chooseSection("products")}>
                  <div className="stat-icon"><PackagePlus size={16} /></div>
                  <span>Products</span><strong>{formatCount(catalog.products)}</strong>
                  <small>
                    {formatCount(catalog.variants)} variants · {formatCount(totals.onHand)} units on hand
                  </small>
                </button>
                <button
                  type="button"
                  className="stat-attention"
                  onClick={() => {
                    chooseSection("products");
                    setFilter("Needs reorder");
                  }}
                >
                  <div className="stat-icon"><AlertTriangle size={16} /></div>
                  <span>Needs reorder</span><strong>{formatCount(totals.needsReorder)}</strong>
                  <small>{formatCount(totals.outOfStock)} out of stock · {formatCount(totals.damaged)} damaged</small>
                </button>
                <button type="button" onClick={() => chooseSection("purchasing")}>
                  <div className="stat-icon"><Truck size={16} /></div>
                  <span>Incoming</span><strong>{formatCount(totals.incoming)}</strong>
                  <small>
                    {formatCount(purchaseOrders.filter((order) => !["Received", "Cancelled"].includes(order.status)).length)} open POs · view all
                  </small>
                </button>
              </section>

              <section
                className="order-admin-summary compact-summary overview-pulse"
                aria-label="Orders and customers"
              >
                <button
                  type="button"
                  onClick={() => {
                    chooseSection("orders");
                    setFilter("pending_payment");
                  }}
                >
                  <Clock3 size={16} /><span>Awaiting<strong>{formatCount(orders.filter((order) => order.status === "pending_payment").length)}</strong></span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    chooseSection("orders");
                    setFilter("processing");
                  }}
                >
                  <PackagePlus size={16} /><span>Preparing<strong>{formatCount(orders.filter((order) => order.status === "processing").length)}</strong></span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    chooseSection("orders");
                    setFilter("fulfilled");
                  }}
                >
                  <PackageCheck size={16} /><span>Fulfilled<strong>{formatCount(orders.filter((order) => order.status === "fulfilled").length)}</strong></span>
                </button>
                {/* Cancelled and refunded orders get their own bucket so the
                    buckets account for every order in the list; they are
                    already left out of Spent. */}
                <button
                  type="button"
                  onClick={() => {
                    chooseSection("orders");
                    setFilter("cancelled");
                  }}
                >
                  <X size={16} /><span>Cancelled<strong>{formatCount(orders.filter((order) => order.status === "cancelled" || order.status === "refunded").length)}</strong></span>
                </button>
                <button type="button" onClick={() => chooseSection("customers")}>
                  <UserRound size={16} /><span>Customers<strong>{formatCount(customers.length)}</strong></span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    chooseSection("customers");
                    setFilter("repeat");
                  }}
                >
                  <ShoppingCart size={16} /><span>Repeat<strong>{customers.filter((customer) => customer.orders > 1).length}</strong></span>
                </button>
                <button type="button" onClick={() => chooseSection("customers")}>
                  <PackageCheck size={16} /><span>Spent<strong>{money(customers.reduce((sum, customer) => sum + customer.totalSpent, 0))}</strong></span>
                </button>
              </section>

              <section className="admin-grid-split">
                <article className="admin-card movement-chart">
                  <div className="admin-card-heading">
                    <div>
                      <h2>Stock movement</h2>
                      <p>
                        Last 7 days · {formatCount(movementSeries.total.in)} in · {formatCount(movementSeries.total.out)} out
                      </p>
                    </div>
                  </div>
                  <div className="chart-legend">
                    <span><i className="legend-in" /> In</span>
                    <span><i className="legend-out" /> Out</span>
                  </div>
                  {movementSeries.total.in || movementSeries.total.out ? (
                    <div className="bar-chart" aria-label="Seven day stock movement">
                      {movementSeries.days.map((entry) => (
                        <div className="bar-group" key={entry.day}>
                          <div className="bars" title={`${entry.label}: ${entry.in} in · ${entry.out} out`}>
                            <i style={{ height: `${(entry.displayIn / movementSeries.peak) * 100}%` }} />
                            <i style={{ height: `${(entry.displayOut / movementSeries.peak) * 100}%` }} />
                          </div>
                          <span>{entry.label}</span>
                          <span className="bar-figures">
                            {entry.in ? <b>+{entry.in}</b> : null}
                            {entry.out ? <i>−{entry.out}</i> : null}
                            {!entry.in && !entry.out ? <i>0</i> : null}
                          </span>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="admin-empty-state">
                      No stock movement in the last 7 days. Receiving, sales, and
                      adjustments will show up here.
                    </div>
                  )}
                </article>

                <article className="admin-card quick-actions-card">
                  <div className="admin-card-heading"><div><h2>Stock tools</h2></div></div>
                  <div className="quick-action-grid">
                    <button type="button" onClick={() => openWorkflow("receive")}><span><PackagePlus size={16} /></span>Receive</button>
                    <button type="button" onClick={() => openWorkflow("adjust")}><span><RefreshCw size={16} /></span>Adjust</button>
                  </div>
                  <div className="sync-status">
                    <span className={`sync-dot source-${dataState}`} />
                    <div><strong>{sourceLabel}</strong><small>{sourceDescription}</small></div>
                  </div>
                </article>
              </section>

            </>
          ) : null}

          {section === "products" ? (
            <>
            <section className="admin-card admin-section-card inventory-card-compact">
              <BulkBar selection={productsSelection} noun="item">
                <button
                  type="button"
                  onClick={() =>
                    openLabelPrint(
                      inventory.filter((item) =>
                        productsSelection.isSelected(item.id),
                      ),
                    )
                  }
                >
                  <Printer size={13} /> Print labels
                </button>
                {canManageOperations ? (
                  <>
                    <button type="button" disabled={processing} onClick={() => setBulkEditOpen(true)}>
                      <SlidersHorizontal size={13} /> Edit rates & stock
                    </button>
                    <button type="button" disabled={processing} onClick={() => void bulkSetPublished(true)}>
                      Publish
                    </button>
                    <button type="button" disabled={processing} onClick={() => void bulkSetPublished(false)}>
                      Hide
                    </button>
                    <button type="button" disabled={processing} onClick={() => void bulkSetFeatured(true)}>
                      <Star size={13} /> Feature
                    </button>
                    <button type="button" disabled={processing} onClick={() => void bulkSetFeatured(false)}>
                      Unfeature
                    </button>
                  </>
                ) : null}
                <button type="button" onClick={() => exportCurrentSection(true)}>
                  <Download size={13} /> Export
                </button>
                {canManageOperations ? (
                  <button
                    type="button"
                    className="bulk-danger"
                    disabled={processing}
                    onClick={() => void bulkDeleteProducts()}
                  >
                    <Trash2 size={13} /> Delete products
                  </button>
                ) : null}
              </BulkBar>
              <div className="table-scroll">
                <table className="inventory-table product-admin-table">
                  <thead>
                    <tr>
                      <SelectAllTh selection={productsSelection} noun="item" />
                      <SortableTh label="Product" column="product" sortKey={productsTable.sortKey} sortDir={productsTable.sortDir} onSort={productsTable.toggleSort} />
                      <SortableTh label="SKU" column="sku" sortKey={productsTable.sortKey} sortDir={productsTable.sortDir} onSort={productsTable.toggleSort} />
                      <SortableTh label="Category" column="category" sortKey={productsTable.sortKey} sortDir={productsTable.sortDir} onSort={productsTable.toggleSort} />
                      <SortableTh label="Buy rate" column="unitCost" sortKey={productsTable.sortKey} sortDir={productsTable.sortDir} onSort={productsTable.toggleSort} />
                      <SortableTh label="Sell rate" column="price" sortKey={productsTable.sortKey} sortDir={productsTable.sortDir} onSort={productsTable.toggleSort} />
                      <SortableTh label="Margin" column="margin" sortKey={productsTable.sortKey} sortDir={productsTable.sortDir} onSort={productsTable.toggleSort} />
                      <SortableTh label="Stock" column="available" sortKey={productsTable.sortKey} sortDir={productsTable.sortDir} onSort={productsTable.toggleSort} />
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {productsTable.pageItems.map((group) => {
                      /* A single-variant product keeps the familiar flat row;
                         grouping only appears where it earns its chevron. */
                      if (group.variants.length === 1) {
                        const item = group.variants[0];
                        return (
                          <tr key={item.id}>
                            <SelectTd
                              selection={productsSelection}
                              id={item.id}
                              label={`${item.product} ${item.variant}`}
                            />
                            <td>
                              <div className="product-cell">
                                {item.imageUrl ? (
                                  <img className="table-product-photo table-product-photo-lg" src={item.imageUrl} alt={item.product} />
                                ) : (
                                  <span className="table-product-icon table-product-icon-lg">{item.product.slice(0, 1)}</span>
                                )}
                                <div>
                                  <strong>{item.product}</strong>
                                  <small>
                                    {item.variant} · {item.brand || "No brand"}
                                    {item.supplierName ? ` · ${item.supplierName}` : ""}
                                  </small>
                                </div>
                              </div>
                            </td>
                            <td data-label="SKU"><code>{item.sku}</code></td>
                            <td data-label="Category">{item.category}</td>
                            <td data-label="Buy rate">{hasKnownCost(item) ? money(item.unitCost) : "\u2014"}</td>
                            <td data-label="Sell rate">{money(item.price)}</td>
                            <td data-label="Margin" className={marginState(item.price, item.unitCost) === "negative" ? "quantity-out" : undefined}>
<MarginReadout price={item.price} cost={item.unitCost} />
</td>
                            <td data-label="Stock">
                              <strong>{item.available}</strong>
                              <small className="stock-cell-note">
                                {item.available <= 0
                                  ? " · out of stock"
                                  : item.available <= item.reorder
                                    ? " · low stock"
                                    : ` · reorder at ${item.reorder}`}
                              </small>
                            </td>
                            <td data-label="Actions">
                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="row-icon-btn"
                                  onClick={() => setDetailsItem(item)}
                                  aria-label={`View ${item.product}`}
                                  title="View"
                                >
                                  <Eye size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="row-icon-btn"
                                  onClick={() => {
                                    /* setSearch here re-filtered the list
                                       behind the modal and cleared every row
                                       selection; openWorkflow blanks the
                                       item, so it is set straight after. */
                                    openWorkflow("receive");
                                    setWorkflowItem(item);
                                  }}
                                  aria-label={`Receive stock for ${item.product}`}
                                  title="Receive"
                                >
                                  <PackagePlus size={14} />
                                </button>
                                <button
                                  type="button"
                                  className="row-icon-btn"
                                  onClick={() => openLabelPrint([item])}
                                  aria-label={`Print labels for ${item.product}`}
                                  title="Labels"
                                >
                                  <Printer size={14} />
                                </button>
                                {canManageOperations ? (
                                  <button
                                    type="button"
                                    className="row-icon-btn"
                                    onClick={() => openProductEdit(item)}
                                    aria-label={`Edit ${item.product}`}
                                    title="Edit"
                                  >
                                    <Pencil size={14} />
                                  </button>
                                ) : null}
                                {canManageOperations ? (
                                  <RowMenu
                                    actions={[
                                      { label: "Edit variant", onClick: () => openVariantEdit(item) },
                                      { label: "Add variant", onClick: () => openVariantAdd(item) },
                                      {
                                        label: item.published ? "Hide" : "Publish",
                                        disabled: processing,
                                        onClick: () => void togglePublished(item),
                                      },
                                      {
                                        label: item.featured
                                          ? "Remove from featured"
                                          : "Feature on Hot products",
                                        disabled: processing,
                                        onClick: () => void toggleFeatured(item),
                                      },
                                      {
                                        label: "Delete product",
                                        danger: true,
                                        disabled: processing,
                                        onClick: () => void removeProduct(item),
                                      },
                                    ]}
                                  />
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      }

                      const open = expandedProducts.has(group.productId);
                      const representative = group.variants[0];
                      const childIds = group.variants.map((variant) => variant.id);
                      const allPicked = childIds.every((id) => productsSelection.isSelected(id));
                      const somePicked = childIds.some((id) => productsSelection.isSelected(id));
                      return (
                        <Fragment key={group.productId}>
                          <tr className="product-parent-row">
                            <td className="td-select">
                              <SelectCheckbox
                                checked={allPicked}
                                indeterminate={somePicked && !allPicked}
                                onChange={() => productsSelection.setMany(childIds, !allPicked)}
                                label={`Select every variant of ${group.product}`}
                              />
                            </td>
                            <td>
                              <div className="product-cell">
                                <button
                                  type="button"
                                  className={`row-expand-toggle${open ? " active" : ""}`}
                                  onClick={() => toggleExpanded(group.productId)}
                                  aria-expanded={open}
                                  aria-label={`${open ? "Collapse" : "Expand"} ${group.product}`}
                                >
                                  <ChevronRight size={15} aria-hidden="true" />
                                </button>
                                {group.imageUrl ? (
                                  <img className="table-product-photo table-product-photo-lg" src={group.imageUrl} alt={group.product} />
                                ) : (
                                  <span className="table-product-icon table-product-icon-lg">{group.product.slice(0, 1)}</span>
                                )}
                                <div>
                                  <strong>{group.product}</strong>
                                  <small>
                                    {group.brand || "No brand"}
                                    {group.supplierName ? ` · ${group.supplierName}` : ""}
                                  </small>
                                </div>
                              </div>
                            </td>
                            <td data-label="Variants">
                              <span className="variant-count-pill">{group.variants.length} variants</span>
                            </td>
                            <td data-label="Category">{group.category}</td>
                            <td data-label="Buy rate">
                              {group.minCost === group.maxCost
                                ? money(group.minCost)
                                : `${money(group.minCost)}–${money(group.maxCost)}`}
                            </td>
                            <td data-label="Sell rate">
                              {group.minPrice === group.maxPrice
                                ? money(group.minPrice)
                                : `${money(group.minPrice)}–${money(group.maxPrice)}`}
                            </td>
                            <td data-label="Margin">
{group.bestMargin === null ? "\u2014" : `${Math.round(group.bestMargin)}%`}
{group.variants.some((v) => !hasKnownCost(v)) ? (
<>{" "}<span className="cost-badge cost-badge-missing" title="At least one variant has no buy rate recorded">No cost</span></>
) : null}
{group.variants.some((v) => marginState(v.price, v.unitCost) === "negative") ? (
<>{" "}<span className="cost-badge cost-badge-loss" title="Loss: at least one variant sells below its buy rate">Loss</span></>
) : null}
</td>
                            <td data-label="Stock">
                              <strong>{group.totalAvailable}</strong>
                              <small className="stock-cell-note">
                                {group.anyOut
                                  ? " · has out-of-stock"
                                  : group.anyLow
                                    ? " · has low stock"
                                    : ` · ${group.variants.length} variants`}
                              </small>
                            </td>
                            <td data-label="Actions">
                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="row-icon-btn"
                                  onClick={() => toggleExpanded(group.productId)}
                                  aria-label={`${open ? "Hide" : "Show"} variants of ${group.product}`}
                                  title={open ? "Hide variants" : "Show variants"}
                                >
                                  {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                </button>
                                <button
                                  type="button"
                                  className="row-icon-btn"
                                  onClick={() => openLabelPrint(group.variants)}
                                  aria-label={`Print labels for ${group.product}`}
                                  title="Labels"
                                >
                                  <Printer size={14} />
                                </button>
                                {canManageOperations ? (
                                  <button
                                    type="button"
                                    className="row-icon-btn"
                                    onClick={() => openProductEdit(representative)}
                                    aria-label={`Edit ${group.product}`}
                                    title="Edit"
                                  >
                                    <Pencil size={14} />
                                  </button>
                                ) : null}
                                {canManageOperations ? (
                                  <RowMenu
                                    actions={[
                                      { label: "Add variant", onClick: () => openVariantAdd(representative) },
                                      {
                                        label: group.published ? "Hide from website" : "Publish",
                                        disabled: processing,
                                        onClick: () => void togglePublished(representative),
                                      },
                                      {
                                        label: "Delete product",
                                        danger: true,
                                        disabled: processing,
                                        onClick: () => void removeProduct(representative),
                                      },
                                    ]}
                                  />
                                ) : null}
                              </div>
                            </td>
                          </tr>
                          {open
                            ? group.variants.map((item) => (
                                <tr key={item.id} className="variant-child-row">
                                  <SelectTd
                                    selection={productsSelection}
                                    id={item.id}
                                    label={`${item.product} ${item.variant}`}
                                  />
                                  <td>
                                    <div className="product-cell">
                                      <span className="variant-connector" aria-hidden="true" />
                                      <div>
                                        <strong>{item.variant}</strong>
                                        <small>{item.unitName}</small>
                                      </div>
                                    </div>
                                  </td>
                                  <td data-label="SKU"><code>{item.sku}</code></td>
                                  <td />
                                  <td data-label="Buy rate">{hasKnownCost(item) ? money(item.unitCost) : "\u2014"}</td>
                                  <td data-label="Sell rate">{money(item.price)}</td>
                                  <td data-label="Margin" className={marginState(item.price, item.unitCost) === "negative" ? "quantity-out" : undefined}>
<MarginReadout price={item.price} cost={item.unitCost} />
</td>
                                  <td data-label="Stock">
                                    <strong>{item.available}</strong>
                                    <small className="stock-cell-note">
                                      {item.available <= 0
                                        ? " · out of stock"
                                        : item.available <= item.reorder
                                          ? " · low stock"
                                          : ` · reorder at ${item.reorder}`}
                                    </small>
                                  </td>
                                  <td data-label="Actions">
                                    <div className="row-actions">
                                      <button
                                        type="button"
                                        className="row-icon-btn"
                                        onClick={() => setDetailsItem(item)}
                                        aria-label={`View ${item.product} ${item.variant}`}
                                        title="View"
                                      >
                                        <Eye size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        className="row-icon-btn"
                                        onClick={() => {
                                          openWorkflow("receive");
                                          setWorkflowItem(item);
                                        }}
                                        aria-label={`Receive stock for ${item.product} ${item.variant}`}
                                        title="Receive"
                                      >
                                        <PackagePlus size={14} />
                                      </button>
                                      <button
                                        type="button"
                                        className="row-icon-btn"
                                        onClick={() => openLabelPrint([item])}
                                        aria-label={`Print labels for ${item.product} ${item.variant}`}
                                        title="Labels"
                                      >
                                        <Printer size={14} />
                                      </button>
                                      {canManageOperations ? (
                                        <button
                                          type="button"
                                          className="row-icon-btn"
                                          onClick={() => openVariantEdit(item)}
                                          aria-label={`Edit ${item.product} ${item.variant}`}
                                          title="Edit"
                                        >
                                          <Pencil size={14} />
                                        </button>
                                      ) : null}
                                    </div>
                                  </td>
                                </tr>
                              ))
                            : null}
                          {open && canManageOperations ? (
                            <tr key={`${group.productId}:add`} className="variant-child-row variant-add-row">
                              <td className="td-select" />
                              <td colSpan={8}>
                                <button
                                  type="button"
                                  className="variant-add-inline"
                                  onClick={() => openVariantAdd(representative)}
                                >
                                  <Plus size={13} /> Add variant to {group.product}
                                </button>
                              </td>
                            </tr>
                          ) : null}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
                {!visibleInventory.length ? (
                  <div className="admin-empty-state">No products match this search.</div>
                ) : null}
              </div>
              <TablePagination
                page={productsTable.page}
                totalPages={productsTable.totalPages}
                total={productsTable.total}
                from={productsTable.from}
                to={productsTable.to}
                pageSize={productsTable.pageSize}
                onPage={productsTable.setPage}
                onPageSize={productsTable.changePageSize}
                label="products"
              />
            </section>
            </>
          ) : null}

          {section === "orders" ? (
            <>
              <section className="admin-card admin-section-card inventory-card-compact">
                <BulkBar selection={ordersSelection} noun="order">
                  <button type="button" disabled={processing} onClick={() => void bulkAdvanceOrders()}>
                    Next step
                  </button>
                  <button type="button" disabled={processing} onClick={() => void bulkSetOrderStatus("processing")}>
                    Preparing
                  </button>
                  <button type="button" disabled={processing} onClick={() => void bulkSetOrderStatus("fulfilled")}>
                    Fulfilled
                  </button>
                  {canManageOperations ? (
                    <button type="button" disabled={processing} onClick={() => void bulkCollectDue()}>
                      Payment received
                    </button>
                  ) : null}
                  <button type="button" onClick={() => exportCurrentSection(true)}>
                    <Download size={13} /> Export
                  </button>
                  <button
                    type="button"
                    className="bulk-danger"
                    disabled={processing}
                    onClick={() => void bulkSetOrderStatus("cancelled")}
                  >
                    Cancel orders
                  </button>
                  {canDeleteOrders ? (
                    <button
                      type="button"
                      className="bulk-danger"
                      disabled={processing}
                      onClick={() => void bulkDeleteOrders()}
                    >
                      Delete
                    </button>
                  ) : null}
                </BulkBar>
                <div className="table-scroll">
                  <table className="inventory-table order-admin-table">
                    <thead>
                      <tr>
                        <SelectAllTh selection={ordersSelection} noun="order" />
                        <SortableTh label="Order" column="orderNumber" sortKey={ordersTable.sortKey} sortDir={ordersTable.sortDir} onSort={ordersTable.toggleSort} />
                        <SortableTh label="Customer" column="customer" sortKey={ordersTable.sortKey} sortDir={ordersTable.sortDir} onSort={ordersTable.toggleSort} />
                        <SortableTh label="Placed" column="placedAt" sortKey={ordersTable.sortKey} sortDir={ordersTable.sortDir} onSort={ordersTable.toggleSort} />
                        <SortableTh label="Items" column="items" sortKey={ordersTable.sortKey} sortDir={ordersTable.sortDir} onSort={ordersTable.toggleSort} />
                        <SortableTh label="Payment" column="payment" sortKey={ordersTable.sortKey} sortDir={ordersTable.sortDir} onSort={ordersTable.toggleSort} />
                        <SortableTh label="Total" column="total" sortKey={ordersTable.sortKey} sortDir={ordersTable.sortDir} onSort={ordersTable.toggleSort} />
                        <SortableTh label="Status" column="status" sortKey={ordersTable.sortKey} sortDir={ordersTable.sortDir} onSort={ordersTable.toggleSort} />
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {ordersTable.pageItems.map((order) => {
                        const nextStatus = nextOrderStatus(order);
                        const availableStatusOptions = orderStatusOptions(order).filter(
                          (status) => status !== "paid" || canManageOperations,
                        );
                        const nextLabel =
                          nextStatus === "paid"
                            ? "Confirm payment"
                            : nextStatus === "processing"
                              ? "Start preparing"
                              : nextStatus === "fulfilled"
                                ? "Mark fulfilled"
                                : null;
                        return (
                          <tr key={order.id}>
                            <SelectTd selection={ordersSelection} id={order.id} label={order.orderNumber} />
                            <td>
                              <span className="table-product-icon"><ShoppingCart size={16} /></span>
                              <div><strong>{order.orderNumber}</strong><small>{order.address || "Not recorded"}</small></div>
                            </td>
                            <td>
                              <div className="order-customer-cell">
                                <strong>{order.customer}</strong>
                                {order.phone && order.phone !== "walk-in" ? (
                                  <small>{formatBdMobile(order.phone)}</small>
                                ) : null}
                              </div>
                            </td>
                            <td>{order.placedAt}</td>
                            <td>{order.items}</td>
                            <td>
                            {recordedPaymentMethod(order.paymentMethod)}
                            {hasOutstandingOrderPayment(order) ? (
                              <small className="payment-due-note"> · due</small>
                            ) : null}
                          </td>
                            <td><strong>{money(order.total)}</strong></td>
                            <td>
                              {availableStatusOptions.length ? (
                                <select
                                  className={`order-status-select status-${statusClass(order.status)}`}
                                  value={order.status}
                                  disabled={processing}
                                  aria-label={`Change status of ${order.orderNumber}`}
                                  onChange={(event) => {
                                    const next = event.target
                                      .value as AdminOrder["status"];
                                    if (next !== order.status) {
                                      void changeOrderStatus(order, next);
                                    }
                                  }}
                                >
                                  <option value={order.status}>
                                    {orderStatusLabel(order.status)}
                                  </option>
                                  {availableStatusOptions.map((status) => (
                                    <option value={status} key={status}>
                                      {orderStatusLabel(status)}
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className={`record-status status-${statusClass(order.status)}`}>
                                  {orderStatusLabel(order.status)}
                                </span>
                              )}
                            </td>
                            <td>
                              <div className="row-actions">
                                <button type="button" onClick={() => void openOrderDetail(order)}>
                                  View
                                </button>
                                {(canManageOperations &&
                                canEditStaffOrderStatus(order.status)) ||
                                Boolean(
                                  nextLabel &&
                                    nextStatus &&
                                    (nextStatus !== "paid" || canManageOperations),
                                ) ||
                                availableStatusOptions.length > 0 ||
                                (canManageOperations &&
                                  order.paymentMethod === "due" &&
                                  hasOutstandingOrderPayment(order)) ||
                                canDeleteOrders ? (
                                  <RowMenu
                                    actions={[
                                    ...(canManageOperations &&
                                    canEditStaffOrderStatus(order.status)
                                      ? [
                                          {
                                            label: "Edit order",
                                            disabled: processing,
                                            onClick: () => void openOrderEdit(order),
                                          },
                                        ]
                                      : []),
                                    ...(nextLabel && nextStatus &&
                                    (nextStatus !== "paid" || canManageOperations)
                                      ? [
                                          {
                                            label: nextLabel,
                                            disabled: processing,
                                            onClick: () => void advanceOrder(order),
                                          },
                                        ]
                                      : []),
                                    /* Every step the database will take from
                                       here, named plainly, so a status can be
                                       corrected and not only advanced. */
                                    ...availableStatusOptions
                                      .filter((status) => status !== nextStatus && status !== "cancelled")
                                      .map((status) => ({
                                        label: `Mark ${orderStatusLabel(status).toLowerCase()}`,
                                        disabled: processing,
                                        onClick: () => void changeOrderStatus(order, status),
                                      })),
                                    ...(canManageOperations &&
                                    order.paymentMethod === "due" &&
                                    hasOutstandingOrderPayment(order)
                                      ? [
                                          {
                                            label: "Payment received",
                                            disabled: processing,
                                            onClick: () => void collectDuePayment(order),
                                          },
                                        ]
                                      : []),
                                    ...(availableStatusOptions.includes("cancelled")
                                      ? [
                                          {
                                            label: "Cancel order",
                                            danger: true,
                                            disabled: processing,
                                            onClick: () => void changeOrderStatus(order, "cancelled"),
                                          },
                                        ]
                                      : []),
                                    ...(canDeleteOrders
                                      ? [
                                          {
                                            label: "Delete order",
                                            danger: true,
                                            disabled: processing,
                                            onClick: () => void deleteOrder(order),
                                          },
                                        ]
                                      : []),
                                  ]}
                                  />
                                ) : null}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!visibleOrders.length ? (
                    <div className="admin-empty-state">No orders match this search.</div>
                  ) : null}
                </div>
                <TablePagination
                  page={ordersTable.page}
                  totalPages={ordersTable.totalPages}
                  total={ordersTable.total}
                  from={ordersTable.from}
                  to={ordersTable.to}
                  pageSize={ordersTable.pageSize}
                  onPage={ordersTable.setPage}
                  onPageSize={ordersTable.changePageSize}
                  label="orders"
                />
              </section>
            </>
          ) : null}

          {section === "customers" ? (
            <>
              <section className="admin-card admin-section-card inventory-card-compact">
                <BulkBar selection={customersSelection} noun="customer">
                  <button type="button" onClick={() => exportCurrentSection(true)}>
                    <Download size={13} /> Export
                  </button>
                  {canManageOperations ? (
                    <button
                      type="button"
                      className="bulk-danger"
                      disabled={processing}
                      onClick={() => void bulkDeleteCustomers()}
                    >
                      <Trash2 size={13} /> Delete
                    </button>
                  ) : null}
                </BulkBar>
                <div className="table-scroll">
                  <table className="inventory-table customers-table">
                    <thead>
                      <tr>
                        <SelectAllTh selection={customersSelection} noun="customer" />
                        <SortableTh label="Customer" column="name" sortKey={customersTable.sortKey} sortDir={customersTable.sortDir} onSort={customersTable.toggleSort} />
                        <SortableTh label="Phone" column="phone" sortKey={customersTable.sortKey} sortDir={customersTable.sortDir} onSort={customersTable.toggleSort} />
                        <SortableTh label="Address" column="address" sortKey={customersTable.sortKey} sortDir={customersTable.sortDir} onSort={customersTable.toggleSort} />
                        <SortableTh label="Orders" column="orders" sortKey={customersTable.sortKey} sortDir={customersTable.sortDir} onSort={customersTable.toggleSort} />
                        <SortableTh label="Items" column="items" sortKey={customersTable.sortKey} sortDir={customersTable.sortDir} onSort={customersTable.toggleSort} />
                        <SortableTh label="Total spent" column="totalSpent" sortKey={customersTable.sortKey} sortDir={customersTable.sortDir} onSort={customersTable.toggleSort} />
                        <SortableTh label="Due" column="due" sortKey={customersTable.sortKey} sortDir={customersTable.sortDir} onSort={customersTable.toggleSort} />
                        <SortableTh label="Last order" column="lastOrder" sortKey={customersTable.sortKey} sortDir={customersTable.sortDir} onSort={customersTable.toggleSort} />
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {customersTable.pageItems.map((customer) => (
                        <tr
                          key={customerKey(customer)}
                          onClick={() => openCustomerHistory(customer)}
                          style={{ cursor: "pointer" }}
                          title={`Open ${customer.name}'s purchase history`}
                        >
                          <SelectTd selection={customersSelection} id={customerKey(customer)} label={customer.name} stopClick />
                          <td>
                            {customer.photoUrl ? (
                              <img className="table-product-photo" src={customer.photoUrl} alt={`Photo of ${customer.name}`} />
                            ) : (
                              <span className="table-product-icon">{initials(customer.name)}</span>
                            )}
                            <div>
                              {/* The row carries the click for the mouse, but a
                                  bare <tr> reaches no keyboard and no screen
                                  reader — the name is the real control. */}
                              <button
                                type="button"
                                className="table-name-button"
                                onClick={(event) => {
                                  event.stopPropagation();
                                  openCustomerHistory(customer);
                                }}
                              >
                                {customer.name}
                              </button>
                              <small>
                                {customer.orders === 0
                                  ? "Contact only"
                                  : customer.orders === 1
                                    ? "First order"
                                    : "Returning"}
                              </small>
                            </div>
                          </td>
                          <td>{customer.phone || "—"}</td>
                          <td>{customer.address || "—"}</td>
                          <td>{customer.orders}</td>
                          <td>{customer.items}</td>
                          <td><strong>{money(customer.totalSpent)}</strong></td>
                          <td className={customer.due > 0 ? "quantity-out" : undefined}>
                            <strong>{customer.due > 0 ? money(customer.due) : "—"}</strong>
                          </td>
                          <td>
                            {customer.orders === 0
                              ? "—"
                              : new Intl.DateTimeFormat("en-BD", {
                                  day: "2-digit",
                                  month: "short",
                                }).format(new Date(customer.lastOrderIso))}
                          </td>
                          {/* Stops the row's open-history click from firing
                              when the menu is used. */}
                          <td onClick={(event) => event.stopPropagation()}>
                            <div className="row-actions">
                              {canManageOperations ? (
                                <RowMenu
                                  actions={[
                                    {
                                      label: customer.id
                                        ? "Edit customer"
                                        : "Edit unavailable — order history only",
                                      disabled: processing || !customer.id,
                                      onClick: () => openCustomerEdit(customer),
                                    },
                                    {
                                      /* delete_staff_customer_by_id replaced
                                         the phone-keyed RPC in 20260811000100,
                                         and deleteCustomer handles a row with
                                         no id on its own. Gating on the phone
                                         left storefront signups and imported
                                         contacts undeletable here while the
                                         bulk bar deleted them fine. */
                                      label: "Delete customer",
                                      danger: true,
                                      disabled: processing,
                                      onClick: () => void deleteCustomer(customer),
                                    },
                                  ]}
                                />
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!visibleCustomers.length ? (
                    <div className="admin-empty-state">
                      {customers.length ? "No customers match this search." : "No customers yet. Add one or record a sale."}
                    </div>
                  ) : null}
                </div>
                <TablePagination
                  page={customersTable.page}
                  totalPages={customersTable.totalPages}
                  total={customersTable.total}
                  from={customersTable.from}
                  to={customersTable.to}
                  pageSize={customersTable.pageSize}
                  onPage={customersTable.setPage}
                  onPageSize={customersTable.changePageSize}
                  label="customers"
                />
              </section>
            </>
          ) : null}

          {section === "daily" ? (
            <>
              <section className="admin-stat-grid compact-stats" aria-label="Daily summary">
                <article>
                  <div className="stat-icon"><ShoppingCart size={16} /></div>
                  <span>Orders</span><strong>{formatCount(daily.orderCount)}</strong>
                  <small>
                    {formatCount(daily.orders.filter((order) => order.status === "fulfilled").length)} fulfilled
                    {daily.cancelledCount ? ` · ${formatCount(daily.cancelledCount)} cancelled` : ""}
                  </small>
                </article>
                <article>
                  <div className="stat-icon"><FileBarChart size={16} /></div>
                  <span>Sales</span><strong>{money(daily.salesTotal)}</strong>
                  <small>Excl. cancelled/refunded</small>
                </article>
                <article>
                  <div className="stat-icon"><ArrowDownLeft size={16} /></div>
                  <span>Units in</span><strong>{daily.unitsIn}</strong>
                </article>
                <article>
                  <div className="stat-icon"><ArrowUpRight size={16} /></div>
                  <span>Units out</span><strong>{daily.unitsOut}</strong>
                </article>
              </section>
              <section className="admin-card admin-section-card inventory-card-compact">
                <BulkBar selection={dailyOrdersSelection} noun="order">
                  <button type="button" onClick={() => exportCurrentSection(true)}>
                    <Download size={13} /> Export
                  </button>
                </BulkBar>
                <div className="table-scroll">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <SelectAllTh selection={dailyOrdersSelection} noun="order" />
                        <SortableTh label="Order" column="orderNumber" sortKey={dailyOrdersTable.sortKey} sortDir={dailyOrdersTable.sortDir} onSort={dailyOrdersTable.toggleSort} />
                        <SortableTh label="Customer" column="customer" sortKey={dailyOrdersTable.sortKey} sortDir={dailyOrdersTable.sortDir} onSort={dailyOrdersTable.toggleSort} />
                        <SortableTh label="Placed" column="placedAt" sortKey={dailyOrdersTable.sortKey} sortDir={dailyOrdersTable.sortDir} onSort={dailyOrdersTable.toggleSort} />
                        <SortableTh label="Items" column="items" sortKey={dailyOrdersTable.sortKey} sortDir={dailyOrdersTable.sortDir} onSort={dailyOrdersTable.toggleSort} />
                        <SortableTh label="Payment" column="payment" sortKey={dailyOrdersTable.sortKey} sortDir={dailyOrdersTable.sortDir} onSort={dailyOrdersTable.toggleSort} />
                        <SortableTh label="Total" column="total" sortKey={dailyOrdersTable.sortKey} sortDir={dailyOrdersTable.sortDir} onSort={dailyOrdersTable.toggleSort} />
                        <SortableTh label="Status" column="status" sortKey={dailyOrdersTable.sortKey} sortDir={dailyOrdersTable.sortDir} onSort={dailyOrdersTable.toggleSort} />
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dailyOrdersTable.pageItems.map((order) => (
                        <tr key={order.id}>
                          <SelectTd selection={dailyOrdersSelection} id={order.id} label={order.orderNumber} />
                          <td>
                            <span className="table-product-icon"><ShoppingCart size={16} /></span>
                            <div><strong>{order.orderNumber}</strong><small>{order.address || "Not recorded"}</small></div>
                          </td>
                          <td>
                            <div className="order-customer-cell">
                              <strong>{order.customer}</strong>
                              {order.phone && order.phone !== "walk-in" ? (
                                <small>{formatBdMobile(order.phone)}</small>
                              ) : null}
                            </div>
                          </td>
                          <td>{order.placedAt}</td>
                          <td>{order.items}</td>
                          <td>
                            {recordedPaymentMethod(order.paymentMethod)}
                            {hasOutstandingOrderPayment(order) ? (
                              <small className="payment-due-note"> · due</small>
                            ) : null}
                          </td>
                          <td><strong>{money(order.total)}</strong></td>
                          <td>
                            <span className={`record-status status-${statusClass(order.status)}`}>
                              {orderStatusLabel(order.status)}
                            </span>
                          </td>
                          <td>
                            <div className="row-actions">
                              <button type="button" onClick={() => void openOrderDetail(order)}>
                                View
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!visibleDailyOrders.length ? (
                    <div className="admin-empty-state">
                      {daily.orderCount ? "No orders match this search." : "No orders were placed on this day."}
                    </div>
                  ) : null}
                </div>
                <TablePagination
                  page={dailyOrdersTable.page}
                  totalPages={dailyOrdersTable.totalPages}
                  total={dailyOrdersTable.total}
                  from={dailyOrdersTable.from}
                  to={dailyOrdersTable.to}
                  pageSize={dailyOrdersTable.pageSize}
                  onPage={dailyOrdersTable.setPage}
                  onPageSize={dailyOrdersTable.changePageSize}
                  label="orders"
                />
              </section>
              {visibleMovements.length ? (
                <MovementList
                  movements={visibleMovements}
                  resetKey={listResetKey}
                  paginate
                />
              ) : (
                <section className="admin-card recent-card">
                  <div className="inventory-heading">
                    <div><h2>Movements</h2><p>{daily.movements.length ? "None match search" : "None this day"}</p></div>
                  </div>
                </section>
              )}
            </>
          ) : null}

          {section === "monthly" ? (
            monthlyLive === null ? (
              <section className="admin-card admin-section-card">
                <div className="admin-empty-state">
                  <FileBarChart size={24} aria-hidden="true" />
                  <h2>Monthly report unavailable</h2>
                  <p>
                    Revenue, profit, and purchase actuals could not be loaded.
                    No estimates are shown.
                  </p>
                  <button
                    type="button"
                    className="admin-primary-button"
                    onClick={() => setConnectionAttempt((current) => current + 1)}
                  >
                    Retry report
                  </button>
                </div>
              </section>
            ) : (
              <>
              <section className="admin-stat-grid report-stat-grid compact-stats" aria-label="This month">
                <article><span>Revenue</span><strong>{money(thisMonth?.revenue ?? 0)}</strong><small>This month</small></article>
                <article><span>Profit</span><strong>{money(thisMonth?.profit ?? 0)}</strong><small>From order costs</small></article>
                <article><span>Orders</span><strong>{thisMonth?.orders ?? 0}</strong><small>This month</small></article>
                <article><span>Purchases</span><strong>{money(thisMonth?.purchases ?? 0)}</strong><small>This month</small></article>
              </section>
              <section className="admin-card admin-section-card inventory-card-compact">
                <div className="compact-card-meta">
                  <span className="inventory-result-count">{monthly.length} months</span>
                </div>
                <BulkBar selection={monthlySelection} noun="month">
                  <button type="button" onClick={() => exportCurrentSection(true)}>
                    <Download size={13} /> Export
                  </button>
                </BulkBar>
                <div className="table-scroll">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <SelectAllTh selection={monthlySelection} noun="month" />
                        <SortableTh label="Month" column="month" sortKey={monthlyTable.sortKey} sortDir={monthlyTable.sortDir} onSort={monthlyTable.toggleSort} />
                        <SortableTh label="Orders" column="orders" sortKey={monthlyTable.sortKey} sortDir={monthlyTable.sortDir} onSort={monthlyTable.toggleSort} />
                        <SortableTh label="Revenue" column="revenue" sortKey={monthlyTable.sortKey} sortDir={monthlyTable.sortDir} onSort={monthlyTable.toggleSort} />
                        <SortableTh label="Profit" column="profit" sortKey={monthlyTable.sortKey} sortDir={monthlyTable.sortDir} onSort={monthlyTable.toggleSort} />
                        <SortableTh label="Margin" column="margin" sortKey={monthlyTable.sortKey} sortDir={monthlyTable.sortDir} onSort={monthlyTable.toggleSort} />
                        <SortableTh label="Purchases" column="purchases" sortKey={monthlyTable.sortKey} sortDir={monthlyTable.sortDir} onSort={monthlyTable.toggleSort} />
                        <th>Open</th>
                      </tr>
                    </thead>
                    <tbody>
                      {monthlyTable.pageItems.map((row) => (
                        <tr key={row.month}>
                          <SelectTd selection={monthlySelection} id={row.month} label={monthLabel(row.month)} />
                          <td>
                            <span className="table-product-icon"><CalendarDays size={16} /></span>
                            <div><strong>{monthLabel(row.month)}</strong><small>{row.orders === 1 ? "1 order" : `${row.orders} orders`}</small></div>
                          </td>
                          <td>{row.orders}</td>
                          <td><strong>{money(row.revenue)}</strong></td>
                          <td className={row.profit < 0 ? "quantity-out" : undefined}><strong>{money(row.profit)}</strong></td>
                          <td>{row.revenue > 0 ? `${Math.round((row.profit / row.revenue) * 100)}%` : "—"}</td>
                          <td>{money(row.purchases)}</td>
                          <td>
                            <div className="row-actions">
                              <button
                                type="button"
                                onClick={() => {
                                  setReportDate(
                                    row.month === localDay(new Date().toISOString()).slice(0, 7)
                                      ? localDay(new Date().toISOString())
                                      : `${row.month}-01`,
                                  );
                                  chooseSection("daily");
                                }}
                              >
                                Day book
                              </button>
                              <RowMenu
                                actions={[
                                  { label: "View orders", onClick: () => chooseSection("orders") },
                                  { label: "View purchases", onClick: () => chooseSection("purchasing") },
                                ]}
                              />
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!monthly.length ? <div className="admin-empty-state">No orders or purchases have been recorded yet.</div> : null}
                </div>
                <TablePagination
                  page={monthlyTable.page}
                  totalPages={monthlyTable.totalPages}
                  total={monthlyTable.total}
                  from={monthlyTable.from}
                  to={monthlyTable.to}
                  pageSize={monthlyTable.pageSize}
                  onPage={monthlyTable.setPage}
                  onPageSize={monthlyTable.changePageSize}
                  label="months"
                />
              </section>
              </>
            )
          ) : null}

          {section === "purchasing" ? (
            <section className="admin-card admin-section-card inventory-card-compact">
              <BulkBar selection={purchaseOrdersSelection} noun="purchase order">
                {canManageOperations ? (
                  <button type="button" disabled={processing} onClick={() => void bulkAdvancePurchaseOrders()}>
                    Confirm drafts
                  </button>
                ) : null}
                <button type="button" onClick={() => exportCurrentSection(true)}>
                  <Download size={13} /> Export
                </button>
                {canManageOperations ? (
                  <button
                    type="button"
                    className="bulk-danger"
                    disabled={processing}
                    onClick={() => void bulkCancelPurchaseOrders()}
                  >
                    Cancel orders
                  </button>
                ) : null}
              </BulkBar>
              <div className="table-scroll">
                <table className="inventory-table">
                  <thead>
                    <tr>
                      <SelectAllTh selection={purchaseOrdersSelection} noun="purchase order" />
                      <SortableTh label="Order" column="number" sortKey={purchaseOrdersTable.sortKey} sortDir={purchaseOrdersTable.sortDir} onSort={purchaseOrdersTable.toggleSort} />
                      <SortableTh label="Vendor" column="supplier" sortKey={purchaseOrdersTable.sortKey} sortDir={purchaseOrdersTable.sortDir} onSort={purchaseOrdersTable.toggleSort} />
                      <SortableTh label="Expected" column="expected" sortKey={purchaseOrdersTable.sortKey} sortDir={purchaseOrdersTable.sortDir} onSort={purchaseOrdersTable.toggleSort} />
                      <SortableTh label="Items" column="items" sortKey={purchaseOrdersTable.sortKey} sortDir={purchaseOrdersTable.sortDir} onSort={purchaseOrdersTable.toggleSort} />
                      <SortableTh label="Total" column="total" sortKey={purchaseOrdersTable.sortKey} sortDir={purchaseOrdersTable.sortDir} onSort={purchaseOrdersTable.toggleSort} />
                      <SortableTh label="Status" column="status" sortKey={purchaseOrdersTable.sortKey} sortDir={purchaseOrdersTable.sortDir} onSort={purchaseOrdersTable.toggleSort} />
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchaseOrdersTable.pageItems.map((order) => (
                      <tr key={order.id}>
                        <SelectTd selection={purchaseOrdersSelection} id={order.id} label={friendlyPoNumber(order.number)} />
                        <td>
                          <span className="table-product-icon"><Truck size={16} /></span>
                          <div><strong>{friendlyPoNumber(order.number)}</strong><small>{order.notes || "No notes"}</small></div>
                        </td>
                        <td>{order.supplier}</td>
                        <td>{order.expected}</td>
                        <td>{order.items}<small className="stock-cell-note"> {order.items === 1 ? "line" : "lines"} · {order.units} units</small></td>
                        <td><strong>{money(order.total)}</strong></td>
                        <td><span className={`record-status status-${statusClass(order.status)}`}>{order.status}</span></td>
                        <td>
                          <div className="row-actions">
                            {canManageOperations ? (
                              <button
                                type="button"
                                disabled={processing || !purchaseOrderActionLabel(order.status)}
                                onClick={() => void advancePurchaseOrder(order)}
                              >
                                {purchaseOrderActionLabel(order.status) ?? "Complete"}
                              </button>
                            ) : null}
                            {/* Every status has a menu: at minimum "Print", which
                                staff without the manager role can use too. */}
                            <RowMenu actions={purchaseOrderMenuActions(order)} />
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!visiblePurchaseOrders.length ? (
                  <div className="admin-empty-state">
                    {purchaseOrders.length ? "No purchase orders match this search." : "No purchase orders have been raised yet."}
                  </div>
                ) : null}
              </div>
              <TablePagination
                page={purchaseOrdersTable.page}
                totalPages={purchaseOrdersTable.totalPages}
                total={purchaseOrdersTable.total}
                from={purchaseOrdersTable.from}
                to={purchaseOrdersTable.to}
                pageSize={purchaseOrdersTable.pageSize}
                onPage={purchaseOrdersTable.setPage}
                onPageSize={purchaseOrdersTable.changePageSize}
                label="orders"
              />
            </section>
          ) : null}

          {section === "purchase_lines" ? (
            <section className="admin-card admin-section-card inventory-card-compact">
              <div className="compact-card-meta">
                <strong>Order lines</strong>
                <span className="inventory-result-count">
                  {money(visiblePurchaseLines.reduce((sum, line) => sum + line.total, 0))}
                </span>
              </div>
              <BulkBar selection={purchaseLinesSelection} noun="line">
                <button type="button" onClick={() => exportCurrentSection(true)}>
                  <Download size={13} /> Export
                </button>
              </BulkBar>
              <div className="table-scroll">
                <table className="inventory-table">
                  <thead>
                    <tr>
                      <SelectAllTh selection={purchaseLinesSelection} noun="line" />
                      <SortableTh label="Date" column="date" sortKey={purchaseLinesTable.sortKey} sortDir={purchaseLinesTable.sortDir} onSort={purchaseLinesTable.toggleSort} />
                      <SortableTh label="Order" column="order" sortKey={purchaseLinesTable.sortKey} sortDir={purchaseLinesTable.sortDir} onSort={purchaseLinesTable.toggleSort} />
                      <SortableTh label="Vendor" column="supplier" sortKey={purchaseLinesTable.sortKey} sortDir={purchaseLinesTable.sortDir} onSort={purchaseLinesTable.toggleSort} />
                      <SortableTh label="Product" column="product" sortKey={purchaseLinesTable.sortKey} sortDir={purchaseLinesTable.sortDir} onSort={purchaseLinesTable.toggleSort} />
                      <SortableTh label="Received / ordered" column="received" sortKey={purchaseLinesTable.sortKey} sortDir={purchaseLinesTable.sortDir} onSort={purchaseLinesTable.toggleSort} />
                      <SortableTh label="Buy rate" column="unitCost" sortKey={purchaseLinesTable.sortKey} sortDir={purchaseLinesTable.sortDir} onSort={purchaseLinesTable.toggleSort} />
                      <SortableTh label="Line total" column="total" sortKey={purchaseLinesTable.sortKey} sortDir={purchaseLinesTable.sortDir} onSort={purchaseLinesTable.toggleSort} />
                      <SortableTh label="Status" column="status" sortKey={purchaseLinesTable.sortKey} sortDir={purchaseLinesTable.sortDir} onSort={purchaseLinesTable.toggleSort} />
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {purchaseLinesTable.pageItems.map((line) => (
                      <tr key={line.id}>
                        <SelectTd selection={purchaseLinesSelection} id={line.id} label={line.label} />
                        <td>
                          {new Intl.DateTimeFormat("en-BD", {
                            day: "2-digit",
                            month: "short",
                            hour: "numeric",
                            minute: "2-digit",
                          }).format(new Date(line.createdAt))}
                        </td>
                        <td><code>{line.orderNumber}</code></td>
                        <td>{line.supplier}</td>
                        <td><strong>{line.label}</strong></td>
                        <td>{line.received} / {line.ordered}</td>
                        <td>{money(line.unitCost)}</td>
                        <td><strong>{money(line.total)}</strong></td>
                        <td><span className={`record-status status-${statusClass(line.status)}`}>{line.status}</span></td>
                        <td>
                          <div className="row-actions">
                            {canManageOperations ? (
                              <>
                                <button
                                  type="button"
                                  disabled={processing || !purchaseLineEditable(line)}
                                  title={purchaseLineEditable(line) ? `Open ${line.orderNumber} to edit its lines` : purchaseLineLockedReason(line)}
                                  onClick={() => editPurchaseLine(line)}
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={processing || !purchaseLineEditable(line)}
                                  title={purchaseLineEditable(line) ? `Remove this line from ${line.orderNumber}` : purchaseLineLockedReason(line)}
                                  onClick={() => void deletePurchaseLine(line)}
                                >
                                  Delete
                                </button>
                              </>
                            ) : (
                              <span aria-label="Order line actions are read only">—</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!visiblePurchaseLines.length ? (
                  <div className="admin-empty-state">
                    {purchaseLines.length ? "No lines match this search." : "No purchase orders have been raised yet."}
                  </div>
                ) : null}
              </div>
              <TablePagination
                page={purchaseLinesTable.page}
                totalPages={purchaseLinesTable.totalPages}
                total={purchaseLinesTable.total}
                from={purchaseLinesTable.from}
                to={purchaseLinesTable.to}
                pageSize={purchaseLinesTable.pageSize}
                onPage={purchaseLinesTable.setPage}
                onPageSize={purchaseLinesTable.changePageSize}
                label="lines"
              />
            </section>
          ) : null}

          {section === "returns" ? (
            <>
              <section className="return-summary-grid compact-summary">
                <article><RotateCcw size={16} /><span>Awaiting<strong>{returnSummary.awaiting}</strong></span></article>
                <article><Check size={16} /><span>Restocked<strong>{returnSummary.restocked}</strong></span></article>
                <article><AlertTriangle size={16} /><span>Damaged<strong>{totals.damaged}</strong></span></article>
              </section>
              <section className="admin-card admin-section-card inventory-card-compact">
                <BulkBar selection={returnsSelection} noun="return">
                  <button type="button" onClick={() => exportCurrentSection(true)}>
                    <Download size={13} /> Export
                  </button>
                </BulkBar>
                <div className="table-scroll">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <SelectAllTh selection={returnsSelection} noun="return" />
                        <SortableTh label="Return" column="number" sortKey={returnsTable.sortKey} sortDir={returnsTable.sortDir} onSort={returnsTable.toggleSort} />
                        <SortableTh label="Item" column="item" sortKey={returnsTable.sortKey} sortDir={returnsTable.sortDir} onSort={returnsTable.toggleSort} />
                        <SortableTh label="Source" column="source" sortKey={returnsTable.sortKey} sortDir={returnsTable.sortDir} onSort={returnsTable.toggleSort} />
                        <SortableTh label="Quantity" column="quantity" sortKey={returnsTable.sortKey} sortDir={returnsTable.sortDir} onSort={returnsTable.toggleSort} />
                        <SortableTh label="Disposition" column="disposition" sortKey={returnsTable.sortKey} sortDir={returnsTable.sortDir} onSort={returnsTable.toggleSort} />
                        <SortableTh label="Status" column="status" sortKey={returnsTable.sortKey} sortDir={returnsTable.sortDir} onSort={returnsTable.toggleSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {returnsTable.pageItems.map((record) => (
                        <tr key={record.id}>
                          <SelectTd selection={returnsSelection} id={record.id} label={record.number} />
                          <td>
                            <span className="table-product-icon"><RotateCcw size={16} /></span>
                            <div><strong>{record.number}</strong><small>{record.source}</small></div>
                          </td>
                          <td>{record.item}</td>
                          <td>{record.source}</td>
                          <td><strong>{record.quantity}</strong></td>
                          <td><span className={`record-status status-${statusClass(record.disposition)}`}>{record.disposition}</span></td>
                          <td><span className={`record-status status-${statusClass(record.status)}`}>{record.status}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  {!visibleReturns.length ? (
                    <div className="admin-empty-state">
                      {returns.length ? "No returns match this search." : "No returns have been inspected yet."}
                    </div>
                  ) : null}
                </div>
                <TablePagination
                  page={returnsTable.page}
                  totalPages={returnsTable.totalPages}
                  total={returnsTable.total}
                  from={returnsTable.from}
                  to={returnsTable.to}
                  pageSize={returnsTable.pageSize}
                  onPage={returnsTable.setPage}
                  onPageSize={returnsTable.changePageSize}
                  label="returns"
                />
              </section>
            </>
          ) : null}

          {section === "suppliers" ? (
            <section className="admin-card admin-section-card inventory-card-compact">
              <BulkBar selection={suppliersSelection} noun="vendor">
                {canManageOperations ? (
                  <button type="button" disabled={processing} onClick={() => void bulkSetSupplierActive(true)}>
                    Activate
                  </button>
                ) : null}
                <button type="button" onClick={() => exportCurrentSection(true)}>
                  <Download size={13} /> Export
                </button>
                {canManageOperations ? (
                  <button
                    type="button"
                    className="bulk-danger"
                    disabled={processing}
                    onClick={() => void bulkSetSupplierActive(false)}
                  >
                    Deactivate
                  </button>
                ) : null}
                {canManageOperations ? (
                  <button
                    type="button"
                    className="bulk-danger"
                    disabled={processing}
                    onClick={() => void bulkDeleteVendors()}
                  >
                    <Trash2 size={13} /> Delete
                  </button>
                ) : null}
              </BulkBar>
              <div className="table-scroll">
                <table className="inventory-table">
                  <thead>
                    <tr>
                      <SelectAllTh selection={suppliersSelection} noun="vendor" />
                      <SortableTh label="Vendor" column="name" sortKey={suppliersTable.sortKey} sortDir={suppliersTable.sortDir} onSort={suppliersTable.toggleSort} />
                      <SortableTh label="Contact" column="contact" sortKey={suppliersTable.sortKey} sortDir={suppliersTable.sortDir} onSort={suppliersTable.toggleSort} />
                      <th>Phone</th>
                      <th>Terms / lead time</th>
                      <SortableTh label="Products" column="products" sortKey={suppliersTable.sortKey} sortDir={suppliersTable.sortDir} onSort={suppliersTable.toggleSort} />
                      <SortableTh label="Purchased" column="purchased" sortKey={suppliersTable.sortKey} sortDir={suppliersTable.sortDir} onSort={suppliersTable.toggleSort} />
                      <SortableTh label="Status" column="status" sortKey={suppliersTable.sortKey} sortDir={suppliersTable.sortDir} onSort={suppliersTable.toggleSort} />
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {suppliersTable.pageItems.map((supplier) => (
                      <tr key={supplier.id}>
                        <SelectTd selection={suppliersSelection} id={supplier.id} label={supplier.name} />
                        <td>
                          {/* Falls back to the first brand picture so an upload
                              shows up whichever field it went through. */}
                          {supplier.logoUrl || supplier.brandImages[0]?.url ? (
                            <img
                              className="table-product-photo table-product-photo-lg"
                              src={supplier.logoUrl || supplier.brandImages[0]?.url}
                              alt={`${supplier.name} logo`}
                            />
                          ) : (
                            <span className="table-product-icon table-product-icon-lg">
                              {supplier.name.slice(0, 2).toUpperCase()}
                            </span>
                          )}
                          <div>
                            <strong>{supplier.name}</strong>
                            <small>
                              {supplier.companyType || "Vendor"}
                              {supplier.brandImages.length
                                ? ` · ${supplier.brandImages.length} brands`
                                : ""}
                            </small>
                          </div>
                        </td>
                        <td>{supplier.contact || "—"}<small className="stock-cell-note"> {supplier.email}</small></td>
                        <td>{supplier.phone || "—"}</td>
                        <td>{supplier.leadTime}</td>
                        <td>{supplier.products}</td>
                        <td><strong>{money(supplier.purchased)}</strong></td>
                        <td>
                          <span className={`stock-status ${supplier.active ? "stock-healthy" : "stock-low"}`}>
                            {supplier.active ? "Active" : "Inactive"}
                          </span>
                        </td>
                        <td>
                          <div className="row-actions">
                            <button type="button" onClick={() => setSupplierDetail(supplier)}>View</button>
                            {canManageOperations ? (
                              <RowMenu
                                actions={[
                                  { label: "Edit vendor", onClick: () => openSupplierEdit(supplier) },
                                  {
                                    label: supplier.active ? "Deactivate" : "Reactivate",
                                    disabled: processing,
                                    danger: supplier.active,
                                    onClick: () =>
                                      void bulkSetSupplierActive(
                                        !supplier.active,
                                        supplier,
                                      ),
                                  },
                                  {
                                    label: "Delete vendor",
                                    danger: true,
                                    disabled: processing,
                                    onClick: () => void deleteVendor(supplier),
                                  },
                                ]}
                              />
                            ) : null}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!visibleSuppliers.length ? (
                  <div className="admin-empty-state">
                    {suppliers.length ? "No vendors match this search." : "No vendors yet."}
                  </div>
                ) : null}
              </div>
              <TablePagination
                page={suppliersTable.page}
                totalPages={suppliersTable.totalPages}
                total={suppliersTable.total}
                from={suppliersTable.from}
                to={suppliersTable.to}
                pageSize={suppliersTable.pageSize}
                onPage={suppliersTable.setPage}
                onPageSize={suppliersTable.changePageSize}
                label="vendors"
              />
            </section>
          ) : null}

          {section === "hero" && canManageOperations ? (
            <HeroBannerSection
              dataState={dataState}
              onToast={setToast}
              onDirtyChange={setHeroDirty}
            />
          ) : null}

          {section === "homepage" && canManageOperations ? (
            <HomepageSectionsSection
              dataState={dataState}
              inventory={inventory}
              onToast={setToast}
              onDirtyChange={setHomepageDirty}
            />
          ) : null}

          {section === "content" && canManageOperations ? (
            <HomepageContentSection
              dataState={dataState}
              onToast={setToast}
              onDirtyChange={setContentDirty}
            />
          ) : null}

          {section === "popup" && canManageOperations ? (
            <PromoPopupSection
              dataState={dataState}
              onToast={setToast}
              onDirtyChange={setPopupDirty}
            />
          ) : null}

          {section === "coupons" && canManageOperations ? (
            <CouponsSection dataState={dataState} onToast={setToast} />
          ) : null}

          {section === "links" && canManageOperations ? (
            <SiteLinksSection
              dataState={dataState}
              onToast={setToast}
              onDirtyChange={setLinksDirty}
            />
          ) : null}

          {section === "alerts" && canManageOperations ? (
            <TelegramSection dataState={dataState} onToast={setToast} />
          ) : null}

          {section === "delivery" && canManageOperations ? (
            <DeliverySection dataState={dataState} onToast={setToast} />
          ) : null}

          {section === "maintenance" && canManageOperations ? (
            <MaintenanceSection dataState={dataState} onToast={setToast} />
          ) : null}

          {section === "trash" ? (
            canManageOperations ? (
              <TrashSection
                dataState={dataState}
                canEmptyAll={canManageAccess}
                onToast={setToast}
                onRestored={loadLiveData}
              />
            ) : (
              <section className="admin-card admin-empty-state" aria-label="Trash">
                Only an administrator or manager can see the trash.
              </section>
            )
          ) : null}

          {section === "listings" && canManageOperations ? (
            <ListingBulkSection
              inventory={inventory}
              dataState={dataState}
              onToast={setToast}
              onSaved={loadLiveData}
            />
          ) : null}

          {section === "connect" ? (
            <ConnectAiSection onToast={setToast} />
          ) : null}

          {section === "backup" ? (
            canManageAccess ? (
              <BackupSection dataState={dataState} onToast={setToast} />
            ) : (
              <section className="admin-card admin-empty-state" aria-label="Backup">
                Only an administrator can download or restore a full backup.
              </section>
            )
          ) : null}

          {section === "access" ? (
            <>
              <section className="order-admin-summary compact-summary" aria-label="Staff access summary">
                <article>
                  <ShieldCheck size={16} />
                  <span>
                    Admins
                    <strong>
                      {
                        staffProfiles.filter(
                          (profile) => profile.role === "admin" && profile.active,
                        ).length
                      }
                    </strong>
                  </span>
                </article>
                <article>
                  <Users size={16} />
                  <span>
                    Managers
                    <strong>
                      {
                        staffProfiles.filter(
                          (profile) => profile.role === "manager" && profile.active,
                        ).length
                      }
                    </strong>
                  </span>
                </article>
                <article>
                  <PackageCheck size={16} />
                  <span>
                    Staff
                    <strong>
                      {
                        staffProfiles.filter(
                          (profile) => profile.role === "staff" && profile.active,
                        ).length
                      }
                    </strong>
                  </span>
                </article>
              </section>
              <section className="admin-card admin-section-card inventory-card-compact">
                <BulkBar selection={staffSelection} noun="team member">
                  <button type="button" disabled={!canManageAccess || processing} onClick={() => void bulkSetStaffAccess({ role: "manager" })}>
                    Make manager
                  </button>
                  <button type="button" disabled={!canManageAccess || processing} onClick={() => void bulkSetStaffAccess({ role: "staff" })}>
                    Make staff
                  </button>
                  <button type="button" disabled={!canManageAccess || processing} onClick={() => void bulkSetStaffAccess({ active: true })}>
                    Reactivate
                  </button>
                  <button type="button" onClick={() => exportCurrentSection(true)}>
                    <Download size={13} /> Export
                  </button>
                  <button
                    type="button"
                    className="bulk-danger"
                    disabled={!canManageAccess || processing}
                    onClick={() => void bulkSetStaffAccess({ active: false })}
                  >
                    Deactivate
                  </button>
                </BulkBar>
                <div className="table-scroll">
                  <table className="inventory-table access-table">
                    <thead>
                      <tr>
                        <SelectAllTh selection={staffSelection} noun="team member" />
                        <SortableTh label="Team member" column="name" sortKey={staffTable.sortKey} sortDir={staffTable.sortDir} onSort={staffTable.toggleSort} />
                        <SortableTh label="Phone" column="phone" sortKey={staffTable.sortKey} sortDir={staffTable.sortDir} onSort={staffTable.toggleSort} />
                        <SortableTh label="Role" column="role" sortKey={staffTable.sortKey} sortDir={staffTable.sortDir} onSort={staffTable.toggleSort} />
                        <SortableTh label="Status" column="status" sortKey={staffTable.sortKey} sortDir={staffTable.sortDir} onSort={staffTable.toggleSort} />
                        <SortableTh label="Joined" column="joined" sortKey={staffTable.sortKey} sortDir={staffTable.sortDir} onSort={staffTable.toggleSort} />
                        <th>Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {staffTable.pageItems.map((profile) => {
                        const isCurrent = profile.id === currentUserId;
                        return (
                          <tr key={profile.id}>
                            <SelectTd selection={staffSelection} id={profile.id} label={profile.fullName} />
                            <td>
                              <span className="table-product-icon">
                                {initials(profile.fullName)}
                              </span>
                              <div>
                                <strong>{profile.fullName}</strong>
                                <small>{isCurrent ? "Current account" : "Team account"}</small>
                              </div>
                            </td>
                            <td>{profile.phone}</td>
                            <td>
                              <select
                                className="access-role-select"
                                value={profile.role}
                                disabled={!canManageAccess || processing || !profile.active || isCurrent}
                                title={isCurrent ? "Another administrator must change your role." : undefined}
                                aria-label={`Role for ${profile.fullName}`}
                                onChange={(event) =>
                                  void saveStaffAccess(
                                    profile,
                                    event.target.value as StaffProfile["role"],
                                    profile.active,
                                  )
                                }
                              >
                                <option value="admin">Administrator</option>
                                <option value="manager">Manager</option>
                                <option value="staff">Staff</option>
                              </select>
                            </td>
                            <td>
                              <span
                                className={`record-status ${
                                  profile.active
                                    ? "status-completed"
                                    : "status-cancelled"
                                }`}
                              >
                                {profile.active ? "Active" : "Inactive"}
                              </span>
                            </td>
                            <td>{profile.joinedAt}</td>
                            <td>
                              <button
                                className="table-action"
                                type="button"
                                disabled={!canManageAccess || processing || isCurrent}
                                title={isCurrent ? "Another administrator must change your status." : undefined}
                                onClick={() =>
                                  void saveStaffAccess(
                                    profile,
                                    profile.role,
                                    !profile.active,
                                  )
                                }
                              >
                                {profile.active ? "Deactivate" : "Reactivate"}
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!visibleStaff.length ? (
                    <div className="admin-empty-state">
                      {staffProfiles.length ? "No team members match this search." : "No team members yet."}
                    </div>
                  ) : null}
                </div>
                <TablePagination
                  page={staffTable.page}
                  totalPages={staffTable.totalPages}
                  total={staffTable.total}
                  from={staffTable.from}
                  to={staffTable.to}
                  pageSize={staffTable.pageSize}
                  onPage={staffTable.setPage}
                  onPageSize={staffTable.changePageSize}
                  label="team members"
                />
                {!canManageAccess ? (
                  <p className="access-readonly-note">
                    You can review team access. An administrator must make changes.
                  </p>
                ) : null}
              </section>
            </>
          ) : null}

          {section === "reports" ? (
            <>
              <section className="admin-stat-grid report-stat-grid compact-stats">
                <article><span>At buy rate</span><strong>{money(pricing.costValue)}</strong></article>
                <article><span>At sell rate</span><strong>{money(pricing.sellValue)}</strong></article>
                <article>
                  <span>Potential profit</span>
                  <strong>{pricing.marginPercent === null ? "—" : money(pricing.potentialProfit)}</strong>
                  <small>
                    {pricing.marginPercent === null
                      ? "No buy rates recorded yet"
                      : `${Math.round(pricing.marginPercent)}% margin`}
                    {pricing.unpricedItems > 0
                      ? ` · ${formatCount(pricing.unpricedItems)} without a buy rate left out`
                      : ""}
                  </small>
                </article>
                <article className="stat-attention"><span>Needs reorder</span><strong>{formatCount(totals.needsReorder)}</strong><small>SKUs at or below reorder point</small></article>
              </section>
              <section className="admin-grid-split report-grid">
                <article className="admin-card report-panel">
                  <div className="admin-card-heading"><div><h2>Value by product</h2></div></div>
                  <div className="report-bars">
                    {[...visibleInventory].sort((a, b) => b.onHand * b.unitCost - a.onHand * a.unitCost).slice(0, 5).map((item) => {
                      const value = item.onHand * item.unitCost;
                      return <div key={item.id}><span>{item.product}<small>{money(value)}</small></span><i><b style={{ width: `${Math.max(8, (value / Math.max(totals.value, 1)) * 100)}%` }} /></i></div>;
                    })}
                    {!visibleInventory.length ? (
                      <p className="admin-empty-state">No products match this search.</p>
                    ) : null}
                  </div>
                </article>
                <article className="admin-card report-panel">
                  <div className="admin-card-heading"><div><h2>Needs reorder</h2></div></div>
                  <div className="replenishment-list">
                    {visibleInventory.filter(needsReorder).map((item) => (
                      <div key={item.id}><span><strong>{item.product}</strong><small>{item.sku}</small></span><b>{item.available} available</b></div>
                    ))}
                    {!visibleInventory.some(needsReorder) ? (
                      <p className="admin-empty-state">
                        {query ? "No reorder products match this search." : "No products currently need reordering."}
                      </p>
                    ) : null}
                  </div>
                </article>
              </section>
              <section className="admin-card admin-section-card inventory-card-compact">
                <div className="compact-card-meta">
                  <strong>Pricing</strong>
                  <span className="inventory-result-count">
                    {query
                      ? `${formatCount(visibleInventory.length)} of ${formatCount(inventory.length)} variants`
                      : `${formatCount(catalog.products)} products · ${formatCount(catalog.variants)} variants`}
                  </span>
                </div>
                <BulkBar selection={pricingSelection} noun="product">
                  <button type="button" onClick={() => exportCurrentSection(true)}>
                    <Download size={13} /> Export
                  </button>
                </BulkBar>
                <div className="table-scroll">
                  <table className="inventory-table">
                    <thead>
                      <tr>
                        <SelectAllTh selection={pricingSelection} noun="product" />
                        <SortableTh label="Product" column="product" sortKey={pricingTable.sortKey} sortDir={pricingTable.sortDir} onSort={pricingTable.toggleSort} />
                        <SortableTh label="Buy rate" column="unitCost" sortKey={pricingTable.sortKey} sortDir={pricingTable.sortDir} onSort={pricingTable.toggleSort} />
                        <SortableTh label="Sell rate" column="price" sortKey={pricingTable.sortKey} sortDir={pricingTable.sortDir} onSort={pricingTable.toggleSort} />
                        <SortableTh label="Profit / unit" column="profit" sortKey={pricingTable.sortKey} sortDir={pricingTable.sortDir} onSort={pricingTable.toggleSort} />
                        <SortableTh label="Margin" column="margin" sortKey={pricingTable.sortKey} sortDir={pricingTable.sortDir} onSort={pricingTable.toggleSort} />
                        <SortableTh label="On hand" column="onHand" sortKey={pricingTable.sortKey} sortDir={pricingTable.sortDir} onSort={pricingTable.toggleSort} />
                        <SortableTh label="Potential profit" column="potential" sortKey={pricingTable.sortKey} sortDir={pricingTable.sortDir} onSort={pricingTable.toggleSort} />
                      </tr>
                    </thead>
                    <tbody>
                      {pricingTable.pageItems.map((item) => {
                        const costKnown = hasKnownCost(item);
                        const profit = item.price - item.unitCost;
                        const margin = marginPercentOf(item);
                        return (
                          <tr key={item.id}>
                            <SelectTd selection={pricingSelection} id={item.id} label={item.product} />
                            <td>
                              <span className="table-product-icon">{item.product.slice(0, 1)}</span>
                              <div><strong>{item.product}</strong><small>{item.variant}</small></div>
                            </td>
                            <td>{hasKnownCost(item) ? money(item.unitCost) : "\u2014"}</td>
                            <td>{money(item.price)}</td>
                            <td className={costKnown && profit < 0 ? "quantity-out" : undefined}>{costKnown ? money(profit) : "\u2014"}</td>
                            <td><MarginReadout price={item.price} cost={item.unitCost} /></td>
                            <td>{formatCount(item.onHand)}</td>
                            <td><strong>{costKnown ? money(profit * item.onHand) : "\u2014"}</strong></td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {!visibleInventory.length ? (
                    <div className="admin-empty-state">No products match this search.</div>
                  ) : null}
                </div>
                <TablePagination
                  page={pricingTable.page}
                  totalPages={pricingTable.totalPages}
                  total={pricingTable.total}
                  from={pricingTable.from}
                  to={pricingTable.to}
                  pageSize={pricingTable.pageSize}
                  onPage={pricingTable.setPage}
                  onPageSize={pricingTable.changePageSize}
                  label="products"
                />
              </section>
            </>
          ) : null}
        </main>
      </div>

      {activeWorkflow ? (
        <WorkflowDialog
          key={activeWorkflow}
          workflow={activeWorkflow}
          inventory={inventory}
          suppliers={suppliers}
          customers={customers}
          purchaseOrder={selectedPurchaseOrder}
          initialSearch={search}
          categoryOptions={categoryOptions}
          editItem={workflowItem}
          editSupplier={workflowSupplier}
          editCustomer={workflowCustomer}
          processing={processing}
          canUploadCustomerPhoto={dataState === "live"}
          saleScan={saleScan}
          registerScan={registerScan}
          onRegisterFeedback={publishScanFeedback}
          onSaleCartChange={publishSaleCart}
          onSaleSaveDraft={() => {
            /* The mirror publish is debounced; sending it now makes the
               draft durable before the dialog goes away, not 250 ms later —
               a tab closed right after would otherwise lose the last edit.
               The write can still be refused, and the draft then lives only
               in memory — so wait for it rather than promising blind. */
            void flushSaleCart().then(() => {
              setToast(
                saleCartPublish.current.failed
                  ? "The draft could not be saved to the shop — it is on this device only until the connection is back."
                  : "Sale saved as draft — open Sale to continue it.",
              );
            });
          }}
          initialSaleLines={saleDraft}
          onClose={() => {
            setActiveWorkflow(null);
            setSelectedPurchaseOrder(null);
            setWorkflowItem(null);
            setWorkflowSupplier(null);
            setWorkflowCustomer(null);
            setSaleScan(null);
            setRegisterScan(null);
          }}
          onSubmit={handleWorkflow}
          onDeleteCategory={removeCategoryOption}
        />
      ) : null}

      {detailsItem ? (
        <ProductDetailsDialog
          /* Re-resolve from inventory so an edit or background sync while the
             card is open shows fresh numbers, not the click-time copy. */
          item={inventory.find((entry) => entry.id === detailsItem.id) ?? detailsItem}
          movements={movements}
          receipts={purchaseReceipts.filter(
            (receipt) => receipt.variantId === detailsItem.id,
          )}
          onClose={() => setDetailsItem(null)}
          onEdit={canManageOperations ? () => {
              const current =
                inventory.find((entry) => entry.id === detailsItem.id) ?? detailsItem;
              setDetailsItem(null);
              openProductEdit(current);
            } : undefined}
          onAdjust={() => {
            const current =
              inventory.find((entry) => entry.id === detailsItem.id) ?? detailsItem;
            setDetailsItem(null);
            setSearch(current.sku);
            openWorkflow("adjust");
          }}
          onViewAllMovements={() => {
            const current =
              inventory.find((entry) => entry.id === detailsItem.id) ?? detailsItem;
            setDetailsItem(null);
            setMovementLogItem(current);
          }}
          onClearLog={
            canManageOperations
              ? () => void clearMovementLog(detailsItem)
              : undefined
          }
        />
      ) : null}

      {movementLogItem ? (
        <MovementLogDialog
          item={
            inventory.find((entry) => entry.id === movementLogItem.id) ??
            movementLogItem
          }
          movements={movements}
          onClose={() => setMovementLogItem(null)}
          onClearLog={
            canManageOperations
              ? () => void clearMovementLog(movementLogItem)
              : undefined
          }
        />
      ) : null}

      {historyCustomer ? (
        <CustomerHistoryDialog
          /* Tab, filters and paging are plain state inside the dialog; without
             a key they would survive a switch from one customer to another. */
          key={historyCustomer.id ?? historyCustomer.name}
          customer={historyCustomer}
          orders={ordersForCustomer(orders, historyCustomer)}
          lines={historyLines}
          error={historyError}
          canManage={canManageOperations}
          canUpload={dataState === "live" && Boolean(historyCustomer.id)}
          uploadBusy={photoBusy}
          onSetPhoto={(file) => void saveCustomerPhoto(historyCustomer, file)}
          onEdit={() => {
            const customer = historyCustomer;
            setHistoryCustomer(null);
            openCustomerEdit(customer);
          }}
          onOpenOrder={(order) => void openOrderDetail(order)}
          onOpenOrders={() => {
            const name = historyCustomer.name;
            setHistoryCustomer(null);
            chooseSection("orders");
            setSearch(name);
          }}
          onClose={() => {
            historyRequestRef.current += 1;
            setHistoryCustomer(null);
            setHistoryLines(null);
            setHistoryError(null);
          }}
        />
      ) : null}

      {supplierDetail ? (
        <VendorDetailDialog
          /* Tab, product search and the add-variant fields are plain state
             inside this dialog; without a key they would survive a switch
             from one vendor straight to another. */
          key={supplierDetail.id}
          supplier={supplierDetail}
          inventory={inventory}
          purchaseOrders={purchaseOrders.filter(
            (order) => order.supplierId === supplierDetail.id,
          )}
          receipts={purchaseReceipts.filter(
            (receipt) => receipt.supplierId === supplierDetail.id,
          )}
          canManage={canManageOperations}
          canUpload={canManageOperations && dataState === "live"}
          uploadBusy={vendorPhotoBusy}
          onSetPhoto={(file) => void saveVendorPhoto(supplierDetail, file)}
          onRemoveBrandImage={(image) =>
            void removeVendorBrandImage(supplierDetail, image)
          }
          onAddProduct={(item, cost) => void addVendorProduct(supplierDetail, item, cost)}
          onRemoveProduct={(line) => void removeVendorProduct(supplierDetail, line)}
          onClose={() => setSupplierDetail(null)}
          onEdit={() => openSupplierEdit(supplierDetail)}
          onOpenProduct={(sku) => {
            setSupplierDetail(null);
            chooseSection("products");
            setSearch(sku);
          }}
          onPrint={printPurchaseOrderRecord}
          onOpenPurchases={() => {
            const vendorName = supplierDetail.name;
            setSupplierDetail(null);
            chooseSection("purchasing");
            setSearch(vendorName);
          }}
          onNewPurchaseOrder={() => {
            const vendor = supplierDetail;
            setSupplierDetail(null);
            /* openWorkflow blanks the workflow supplier; setting it straight
               after is what carries this vendor into the order form, so the
               picker opens on the vendor whose page raised the order. */
            openWorkflow("purchase_order");
            setWorkflowSupplier(vendor);
          }}
        />
      ) : null}

      {orderDetail ? (
        <OrderDetailDialog
          key={orderDetail.order.id}
          order={orderDetail.order}
          lines={orderDetail.lines}
          error={orderDetail.error}
          inventory={inventory}
          processing={processing}
          canConfirmPayment={canManageOperations}
          onStatusChange={(status) => {
            setOrderDetail(null);
            void changeOrderStatus(orderDetail.order, status);
          }}
          onClose={() => setOrderDetail(null)}
        />
      ) : null}

      {orderEdit &&
      canManageOperations &&
      canEditStaffOrderStatus(orderEdit.order.status) ? (
        <OrderEditDialog
          key={orderEdit.order.id}
          order={orderEdit.order}
          lines={orderEdit.lines}
          error={orderEdit.error}
          inventory={inventory}
          processing={processing}
          onSave={(edit) => void saveOrderEdit(edit)}
          onClose={() => setOrderEdit(null)}
        />
      ) : null}

      {labelQueue ? (
        <LabelPrintDialog
          queue={labelQueue}
          inventory={inventory}
          onChange={(queue) => setLabelQueue(queue)}
          onClose={() => setLabelQueue(null)}
        />
      ) : null}

      {importKind ? (
        <ImportDialog
          key={importKind}
          kind={importKind}
          context={importContext}
          run={importRun}
          onRun={(units) => void runImport(importKind, units)}
          onClose={() => {
            setImportKind(null);
            setImportRun(null);
          }}
        />
      ) : null}

      {bulkEditOpen && canManageOperations ? (
        <ProductBulkDialog
          items={selectedProducts()}
          categoryOptions={categoryOptions}
          processing={processing}
          onApply={(edit) => void applyProductBulkEdit(edit)}
          onClose={() => setBulkEditOpen(false)}
        />
      ) : null}

      {(() => {
        if (
          dataState !== "offline" &&
          queuedSales === 0 &&
          failedSales === 0
        ) return null;
        const noticeKey = `${dataState}:${queuedSales}:${failedSales}@${lastSyncedAt ?? ""}`;
        if (dismissedSyncNotice === noticeKey) return null;
        const queueMessage =
          dataState === "offline"
            ? failedSales > 0
              ? `Offline — ${queuedSales ? `${queuedSales} waiting to sync · ` : ""}${failedSales} sale${failedSales === 1 ? "" : "s"} failed`
              : queuedSales > 0
                ? `Offline — ${queuedSales} sale${queuedSales === 1 ? "" : "s"} will sync when back online`
                : `Offline — showing data from ${
                    lastSyncedAt
                      ? new Date(lastSyncedAt).toLocaleTimeString("en-BD", {
                          hour: "numeric",
                          minute: "2-digit",
                        })
                      : "the last sync"
                  }`
            : failedSales > 0
              ? `${queuedSales ? `${queuedSales} waiting to sync · ` : ""}${failedSales} sale${failedSales === 1 ? "" : "s"} failed to sync`
              : `Syncing ${queuedSales} queued sale${queuedSales === 1 ? "" : "s"}…`;
        return (
          <div
            className="admin-toast"
            role="status"
            style={{ bottom: toast ? 76 : undefined, background: "#1f2937" }}
          >
            <RefreshCw size={16} />
            {queueMessage}
            {failedSales > 0 ? (
              <button
                type="button"
                disabled={processing}
                onClick={() => void retryFailedSales()}
                style={{
                  background: "#fff",
                  border: 0,
                  borderRadius: 6,
                  color: "#111827",
                  cursor: processing ? "wait" : "pointer",
                  fontWeight: 700,
                  marginLeft: 8,
                  padding: "5px 9px",
                }}
              >
                Retry failed
              </button>
            ) : null}
            <button
              type="button"
              aria-label="Dismiss offline notice"
              onClick={() => setDismissedSyncNotice(noticeKey)}
              style={{
                background: "none",
                border: "none",
                color: "inherit",
                cursor: "pointer",
                display: "inline-flex",
                marginLeft: 2,
                opacity: 0.75,
                padding: 2,
              }}
            >
              <X size={14} />
            </button>
          </div>
        );
      })()}
      {cancelRequest ? (
        <CancelOrderDialog
          orderNumbers={cancelRequest.orders.map((order) => order.orderNumber)}
          busy={processing}
          onClose={() => setCancelRequest(null)}
          onConfirm={(note) => {
            const request = cancelRequest;
            setCancelRequest(null);
            if (request.bulk) void bulkSetOrderStatus("cancelled", note);
            else void changeOrderStatus(request.orders[0], "cancelled", note);
          }}
        />
      ) : null}
      <NewOrderAlert
        alert={orderNotices.alert}
        customerNames={orderCustomerNames}
        onView={orderNotices.openNotice}
        onDismiss={orderNotices.dismissAlert}
      />
      {toast ? <div className="admin-toast" role="status"><Check size={16} />{toast}</div> : null}
    </div>
  );
}

/* What was actually bought. The list view can only ever show a line count, and
   the question staff keep asking of an order — what is in it, at what price —
   has no answer anywhere else in the panel. Lines are the checkout snapshot, so
   they are shown as sold rather than as the catalog reads today. */
function OrderDetailDialog({
  order,
  lines,
  error,
  inventory,
  processing,
  canConfirmPayment,
  onStatusChange,
  onClose,
}: {
  order: AdminOrder;
  lines: OrderLine[] | null;
  error: string | null;
  /* Only for artwork: order lines store no photos, the catalog does. */
  inventory: InventoryItem[];
  processing: boolean;
  canConfirmPayment: boolean;
  onStatusChange: (status: AdminOrder["status"]) => void;
  onClose: () => void;
}) {
  const availableStatusOptions = orderStatusOptions(order).filter(
    (status) => status !== "paid" || canConfirmPayment,
  );
  /* The number to ring before anything is packed. Counter sales carry the
     shared walk-in identity, which is not a phone and is not shown as one. */
  const orderPhone = order.phone && order.phone !== "walk-in" ? order.phone : "";
  const orderTel = orderPhone ? (bdMobileTelLink(orderPhone) ?? "tel:" + orderPhone) : null;
  const orderWhatsApp = orderPhone ? bdMobileWhatsAppLink(orderPhone) : null;
  const linesTotal = (lines ?? []).reduce((sum, line) => sum + line.total, 0);
  /* Delivery, discounts, and rounding live on the order rather than on any
     line, so the gap between the two is named instead of hidden. */
  const adjustment = Math.round((order.total - linesTotal) * 100) / 100;

  useEscapeToClose(onClose);

  return (
    <div className="admin-modal-layer">
      <button
        className="admin-modal-backdrop"
        type="button"
        onClick={onClose}
        aria-label="Close order"
      />
      <div
        className="admin-modal workflow-modal workflow-modal-sale order-detail-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-title"
        tabIndex={-1}
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close order">
          <X size={20} />
        </button>
        <div className="modal-heading">
          <span className="modal-icon" aria-hidden="true"><ShoppingCart size={20} /></span>
          <div>
            <h2 id="order-title">{order.orderNumber}</h2>
          </div>
          <span className={`record-status status-${statusClass(order.status)}`}>
            {orderStatusLabel(order.status)}
          </span>
          {availableStatusOptions.length ? (
            <label className="order-status-select">
              <span className="sr-only">Change order status</span>
              <select
                value={order.status}
                disabled={processing}
                onChange={(event) => {
                  const next = event.target.value as AdminOrder["status"];
                  if (next !== order.status) onStatusChange(next);
                }}
              >
                <option value={order.status} disabled>
                  {orderStatusLabel(order.status)}
                </option>
                {availableStatusOptions.map((status) => (
                  <option key={status} value={status}>
                    {status === "cancelled"
                      ? "Cancel order"
                      : `Mark ${orderStatusLabel(status).toLowerCase()}`}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <div className="workflow-form-body">
        <div className="sale-pos">
          <div className="sale-pos-browser" aria-label="Order summary">
            <section className="sale-pos-customer" aria-label="Order facts">
              <dl className="order-detail-facts">
                <div><dt>Customer</dt><dd>{order.customer}</dd></div>
                <div>
                  <dt>Phone</dt>
                  <dd className="order-detail-phone">
                    {orderPhone && orderTel ? (
                      <>
                        <a href={orderTel}>{formatBdMobile(orderPhone)}</a>
                        {orderWhatsApp ? (
                          <a href={orderWhatsApp} target="_blank" rel="noreferrer">
                            WhatsApp
                          </a>
                        ) : null}
                      </>
                    ) : (
                      "No phone recorded"
                    )}
                  </dd>
                </div>
                <div><dt>Address</dt><dd>{order.address || "Not recorded"}</dd></div>
                <div><dt>Placed</dt><dd>{order.placedAt}</dd></div>
                <div>
                  <dt>Payment</dt>
                  <dd>
                    {recordedPaymentMethod(order.paymentMethod)}
                    {order.paymentStatus
                      ? ` · ${recordedPaymentStatus(order.paymentStatus)}`
                      : ""}
                  </dd>
                </div>
                {/* The bKash transaction the shopper typed at checkout. Nothing
                    has verified it — it is here to be matched against the
                    merchant statement before the order goes out. */}
                {order.paymentReference ? (
                  <div>
                    <dt>Transaction ID</dt>
                    <dd className="order-detail-reference">{order.paymentReference}</dd>
                  </div>
                ) : null}
                {/* The shopper's own note. It was being saved and never shown,
                    which made the field on checkout worse than useless. */}
                <div className="order-detail-note">
                  <dt>Order note</dt>
                  <dd>{order.notes?.trim() || "No note from the customer"}</dd>
                </div>
              </dl>
            </section>
          </div>

          <aside className="sale-pos-cart" aria-label="Order items">
            <div className="sale-pos-cart-head">
              <strong>Items</strong>
              <small>
                {lines
                  ? `${lines.length} ${lines.length === 1 ? "item" : "items"}`
                  : `${order.items} ${order.items === 1 ? "line" : "lines"}`}
              </small>
            </div>
            <div className="sale-pos-cart-lines">
              {lines === null ? (
                <div className="admin-empty-state">Loading the order…</div>
              ) : error ? (
                <div className="admin-empty-state">{error}</div>
              ) : lines.length ? (
                lines.map((line) => {
                  const stock = inventory.find(
                    (item) => item.sku.toLowerCase() === line.sku.toLowerCase(),
                  );
                  return (
                    <div className="sale-pos-line" key={line.id}>
                      {stock?.imageUrl ? (
                        <img src={stock.imageUrl} alt={stock.product} loading="lazy" />
                      ) : (
                        <span className="sale-pos-glyph" aria-hidden="true">
                          {line.product.slice(0, 1)}
                        </span>
                      )}
                      <div className="sale-pos-line-info">
                        <strong>
                          {line.product} <small>· {line.variant}</small>
                        </strong>
                        <small>
                          {amountText(line.unitPrice)}/{quantityUnitLabel(line.unitName)}
                          {line.fulfilled > 0 && line.fulfilled < line.quantity
                            ? ` · ${line.fulfilled} of ${line.quantity} handed over`
                            : ""}
                        </small>
                      </div>
                      <div className="sale-pos-line-qty">
                        {line.quantity} {quantityUnitLabel(line.unitName)}
                      </div>
                      <div className="sale-pos-line-total">
                        <strong>{amountText(line.total)}</strong>
                      </div>
                    </div>
                  );
                })
              ) : (
                <div className="admin-empty-state">This order has no lines recorded.</div>
              )}
            </div>
            <div className="sale-pos-cart-foot">
              {adjustment !== 0 ? (
                <div className="sale-pos-adjust">
                  <span>{adjustment > 0 ? "Delivery and other charges" : "Discount"}</span>
                  <b>{money(adjustment)}</b>
                </div>
              ) : null}
              <div className="sale-pos-total">
                <span>Order total</span>
                <b>{money(order.total)}</b>
              </div>
            </div>
          </aside>
        </div>
        </div>
      </div>
    </div>
  );
}

/* Corrects an order after the fact — quantities, added or removed lines, and
   the customer details. The database function moves reserved or on-hand stock
   to match the new quantities, so this dialog only collects the intent.
   Existing lines keep the price they were sold at; added lines are charged at
   today's catalog price. */
function OrderEditDialog({
  order,
  lines,
  error,
  inventory,
  processing,
  onSave,
  onClose,
}: {
  order: AdminOrder;
  lines: OrderLine[] | null;
  error: string | null;
  inventory: InventoryItem[];
  processing: boolean;
  onSave: (edit: {
    customerName: string;
    phone: string;
    addressLine: string;
    city: string;
    notes: string;
    items: Array<{ sku: string; quantity: number }>;
  }) => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<Array<{
    key: string;
    sku: string;
    label: string;
    unitPrice: number;
    /* Stored in baseUnit at numeric(14,3) precision. The control may display
       a compatible minor/major unit, then converts back before saving. */
    quantity: number;
    baseUnit: string;
    maximumQuantity: number;
    /* Negotiated line amount in BDT typed by staff; undefined keeps the
       stored unit price. */
    amountOverride?: string;
  }> | null>(null);
  const [customerName, setCustomerName] = useState(
    order.customer === "Walk-in" ||
    order.customer === "Guest customer" ||
    order.customer === "Customer name not recorded"
      ? ""
      : order.customer,
  );
  const [phone, setPhone] = useState(
    order.phone || String(order.shippingAddress?.phone ?? ""),
  );
  const [addressLine, setAddressLine] = useState(
    String(order.shippingAddress?.address_line_1 ?? ""),
  );
  const [city, setCity] = useState(
    String(order.shippingAddress?.city ?? ""),
  );
  const [notes, setNotes] = useState(order.notes ?? "");
  const [productSearch, setProductSearch] = useState("");

  /* The lines arrive after the dialog opens; hydrate the editable rows once
     and never overwrite what the user has already changed. Deliberate lazy
     init from an async load — the setter's `current ??` guard prevents any
     cascade beyond the single hydration render. */
  useEffect(() => {
    if (lines !== null && !error) {
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setRows(
        (current) =>
          current ??
          lines.map((line) => {
            const stock = inventory.find(
              (item) => item.sku.toLowerCase() === line.sku.toLowerCase(),
            );
            return {
              key: line.id,
              sku: line.sku,
              label: `${line.product} · ${line.variant}`,
              unitPrice: line.unitPrice,
              quantity: line.quantity,
              baseUnit: line.unitName,
              maximumQuantity:
                line.quantity + Math.max(0, stock?.available ?? 0),
            };
          }),
      );
    }
  }, [error, inventory, lines]);

  const usedSkus = new Set((rows ?? []).map((row) => row.sku.toLowerCase()));
  const addable = inventory.filter(
    (item) => item.published && !usedSkus.has(item.sku.toLowerCase()),
  );
  const visibleRows = (rows ?? []).filter((row) =>
    matchesProductSearch(productSearch, row.label, row.sku),
  );
  /* The typed line amount wins; otherwise quantity times the stored price. */
  const rowAmount = (row: {
    quantity: number;
    unitPrice: number;
    amountOverride?: string;
  }) => {
    if (row.amountOverride !== undefined && row.amountOverride !== "") {
      const custom = Number(row.amountOverride);
      if (Number.isFinite(custom) && custom >= 0) return custom;
    }
    return row.quantity * row.unitPrice;
  };
  const total = (rows ?? []).reduce((sum, row) => sum + rowAmount(row), 0);
  const canSave =
    Boolean(rows?.length) &&
    (rows ?? []).every(
      (row) => Number.isFinite(row.quantity) && row.quantity > 0,
    );

  useEscapeToClose(onClose);

  return (
    <div className="admin-modal-layer">
      <button
        className="admin-modal-backdrop"
        type="button"
        onClick={onClose}
        aria-label="Close editor"
      />
      <div
        className="admin-modal workflow-modal workflow-modal-sale order-edit-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="order-edit-title"
      >
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close editor">
          <X size={20} />
        </button>
        <div className="modal-heading">
          <span className="modal-icon" aria-hidden="true"><ShoppingCart size={20} /></span>
          <div>
            <h2 id="order-edit-title">Edit {order.orderNumber}</h2>
          </div>
          <span className={`record-status status-${statusClass(order.status)}`}>
            {orderStatusLabel(order.status)}
          </span>
        </div>

        <form
          className="order-edit-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSave) return;
            onSave({
              customerName: customerName.trim(),
              phone: phone.trim(),
              addressLine: addressLine.trim(),
              city: city.trim(),
              notes: notes.trim(),
              items: (rows ?? []).map((row) => {
                const amount = rowAmount(row);
                const hasOverride =
                  row.amountOverride !== undefined &&
                  row.amountOverride !== "" &&
                  row.quantity > 0 &&
                  Math.abs(amount - row.quantity * row.unitPrice) > 0.004;
                return {
                  sku: row.sku,
                  quantity: row.quantity,
                  ...(hasOverride
                    ? { price: Number((amount / row.quantity).toFixed(4)) }
                    : {}),
                };
              }),
            });
          }}
        >
        <div className="workflow-form-body">
        <div className="sale-pos">
          <div className="sale-pos-browser" aria-label="Add products">
            <ProductPicker
              inventory={addable}
              name="orderAddProduct"
              value=""
              requireAvailable
              searchToShow
              hideSelected
              dropdown
              onChange={(_id, item) => {
                if (!item) return;
                setRows((current) => [
                  ...(current ?? []),
                  {
                    key: item.sku,
                    sku: item.sku,
                    label: `${item.product} · ${item.variant}`,
                    unitPrice: item.price,
                    quantity: Math.min(1, Math.max(0, item.available)),
                    baseUnit: item.unitName,
                    maximumQuantity: Math.max(0, item.available),
                  },
                ]);
              }}
            />
            <small className="field-hint">
              New lines use today&apos;s price. Existing lines keep their original price.
            </small>

            <section className="sale-pos-customer" aria-label="Customer and delivery">
              <div className="sale-pos-foot-grid">
                <label>
                  <span className="field-label">Customer name <span className="field-optional">optional</span></span>
                  <input
                    value={customerName}
                    onChange={(event) => setCustomerName(event.target.value)}
                    placeholder="Walk-in"
                  />
                </label>
                <label>
                  <span className="field-label">Customer phone <span className="field-optional">optional</span></span>
                  <input
                    value={phone}
                    onChange={(event) => setPhone(event.target.value)}
                    placeholder="01XXXXXXXXX"
                    inputMode="tel"
                  />
                </label>
                <label>
                  <span className="field-label">Address <span className="field-optional">optional</span></span>
                  <input
                    value={addressLine}
                    onChange={(event) => setAddressLine(event.target.value)}
                    placeholder="Street address"
                  />
                </label>
                <label>
                  <span className="field-label">City <span className="field-optional">optional</span></span>
                  <input
                    value={city}
                    onChange={(event) => setCity(event.target.value)}
                    placeholder="Dhaka"
                  />
                </label>
                <label className="form-span-2">
                  <span className="field-label">Note <span className="field-optional">optional</span></span>
                  <input
                    value={notes}
                    onChange={(event) => setNotes(event.target.value)}
                    placeholder="Why the order changed"
                  />
                </label>
              </div>
            </section>
          </div>

          <aside className="sale-pos-cart" aria-label="Order items">
            <div className="sale-pos-cart-head">
              <strong>Order items</strong>
              <small>
                {productSearch && rows
                  ? `${visibleRows.length} of ${rows.length}`
                  : `${rows?.length ?? 0} ${rows?.length === 1 ? "item" : "items"}`}
              </small>
            </div>
            {rows?.length ? (
              <div className="product-list-toolbar product-list-toolbar-compact">
                <ProductListSearch
                  value={productSearch}
                  onChange={setProductSearch}
                  label={`Search products in ${order.orderNumber}`}
                />
              </div>
            ) : null}
            <div className="sale-pos-cart-lines">
              {error ? (
                <div className="admin-empty-state">{error}</div>
              ) : rows === null ? (
                <div className="admin-empty-state">Loading the order…</div>
              ) : (
                <>
                  {visibleRows.map((row) => {
                    const stock = inventory.find(
                      (item) => item.sku.toLowerCase() === row.sku.toLowerCase(),
                    );
                    return (
                      <div className="sale-pos-line" key={row.key}>
                        {stock?.imageUrl ? (
                          <img src={stock.imageUrl} alt={stock.product} loading="lazy" />
                        ) : (
                          <span className="sale-pos-glyph" aria-hidden="true">
                            {row.label.slice(0, 1)}
                          </span>
                        )}
                        <div className="sale-pos-line-info">
                          <strong>{row.label}</strong>
                          <small>
                            {amountText(row.unitPrice)}/{row.baseUnit || "unit"}
                            {stock ? ` · ${stock.available} left` : ""}
                            {row.amountOverride !== undefined && row.amountOverride !== ""
                              ? " · custom amount"
                              : ""}
                          </small>
                        </div>
                        <QuantityUnitControl
                          value={row.quantity}
                          stock={row.maximumQuantity}
                          baseUnit={row.baseUnit}
                          label={row.label}
                          allowZero={false}
                          disabled={processing}
                          className="order-edit-quantity"
                          onChange={(quantity) =>
                            setRows((current) =>
                              (current ?? []).map((entry) =>
                                entry.key === row.key
                                  ? { ...entry, quantity }
                                  : entry,
                              ),
                            )
                          }
                        />
                        <div className="sale-pos-line-total">
                          <input
                            type="number"
                            className="sale-pos-amount"
                            min="0"
                            step="any"
                            inputMode="decimal"
                            aria-label={`${row.label} line amount in BDT`}
                            title="Amount the customer pays for this line"
                            disabled={processing}
                            value={
                              row.amountOverride !== undefined
                                ? row.amountOverride
                                : String(
                                    Math.round(row.quantity * row.unitPrice * 100) / 100,
                                  )
                            }
                            onChange={(event) =>
                              setRows((current) =>
                                (current ?? []).map((entry) =>
                                  entry.key === row.key
                                    ? { ...entry, amountOverride: event.target.value }
                                    : entry,
                                ),
                              )
                            }
                            onBlur={(event) => {
                              if (event.target.value === "") {
                                setRows((current) =>
                                  (current ?? []).map((entry) =>
                                    entry.key === row.key
                                      ? { ...entry, amountOverride: undefined }
                                      : entry,
                                  ),
                                );
                              }
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          className="sale-pos-remove"
                          aria-label={`Remove ${row.label}`}
                          onClick={() =>
                            setRows((current) =>
                              (current ?? []).filter((entry) => entry.key !== row.key),
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    );
                  })}
                  {!visibleRows.length && rows.length ? (
                    <div className="admin-empty-state">No order products match this search.</div>
                  ) : null}
                  {!rows.length ? (
                    <p className="sale-pos-empty">
                      Search on the left and click a product to add it here.
                    </p>
                  ) : null}
                </>
              )}
            </div>
            <div className="sale-pos-cart-foot">
              <div className="sale-pos-total" aria-live="polite">
                <span>Total</span>
                <b>{money(total)}</b>
              </div>
            </div>
          </aside>
        </div>
        </div>

        <div className="workflow-form-footer">
          <button type="button" className="modal-secondary" onClick={onClose} disabled={processing}>
            Cancel
          </button>
          <button
            type="submit"
            className="admin-primary-button modal-primary"
            disabled={processing || !canSave}
          >
            {processing ? "Saving…" : "Save changes"}
          </button>
        </div>
        </form>
      </div>
    </div>
  );
}

function ProductListSearch({
  value,
  onChange,
  label = "Search products",
  placeholder = "Search products or SKUs…",
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
  placeholder?: string;
}) {
  return (
    <label className="product-list-search">
      <Search size={15} aria-hidden="true" />
      <span className="sr-only">{label}</span>
      <input
        type="search"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
      />
      {value ? (
        <button
          type="button"
          className="clear-search"
          onClick={() => onChange("")}
          aria-label="Clear product search"
        >
          <X size={14} />
        </button>
      ) : null}
    </label>
  );
}

function ListToolbar({
  search,
  setSearch,
  placeholder,
  filter,
  setFilter,
  filterOptions,
  categoryFilter,
  setCategoryFilter,
  categoryChoices,
  resultCount,
  showSearch = true,
}: {
  search: string;
  setSearch: (value: string) => void;
  placeholder: string;
  filter?: string;
  setFilter?: (value: string) => void;
  filterOptions?: Array<{ value: string; label: string }>;
  categoryFilter?: string;
  setCategoryFilter?: (value: string) => void;
  categoryChoices?: string[];
  resultCount?: string;
  showSearch?: boolean;
}) {
  return (
    <div className="inventory-toolbar list-toolbar">
      {showSearch ? (
        <label>
          <Search size={15} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={placeholder}
          />
          {search ? (
            <button
              type="button"
              className="clear-search"
              onClick={() => setSearch("")}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          ) : null}
        </label>
      ) : null}
      {filterOptions && setFilter ? (
        <div className="stock-filter">
          <select
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            aria-label="Filter list"
          >
            {filterOptions.map((option) => (
              <option value={option.value} key={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {categoryChoices && setCategoryFilter ? (
        <div className="stock-filter">
          <select
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
            aria-label="Filter by category"
          >
            <option value="all">All categories</option>
            {categoryChoices.map((name) => (
              <option value={name} key={name}>
                {name}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      {resultCount ? (
        <span className="inventory-result-count toolbar-result-count">{resultCount}</span>
      ) : null}
    </div>
  );
}

/* Overflow row actions behind a ⋮ trigger. The list is position:fixed and
   anchored from the trigger's rect at open time, so it escapes the table's
   scroll clipping; any scroll, resize, click, or Escape closes it before the
   anchor can drift. */
function RowMenu({
  actions,
}: {
  actions: Array<{
    label: string;
    onClick: () => void;
    danger?: boolean;
    disabled?: boolean;
  }>;
}) {
  const [position, setPosition] = useState<{ top: number; left: number } | null>(
    null,
  );

  useEffect(() => {
    if (!position) return;
    const close = () => setPosition(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [position]);

  return (
    <>
      <button
        type="button"
        className="row-menu-trigger"
        aria-label="More actions"
        aria-haspopup="menu"
        aria-expanded={Boolean(position)}
        onClick={(event) => {
          event.stopPropagation();
          if (position) {
            setPosition(null);
            return;
          }
          const rect = event.currentTarget.getBoundingClientRect();
          setPosition({ top: rect.bottom + 4, left: rect.right });
        }}
      >
        <MoreVertical size={15} />
      </button>
      {position ? (
        <div
          className="row-menu-list"
          role="menu"
          style={{ top: position.top, left: position.left }}
        >
          {actions.length ? (
            actions.map((action) => (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                className={action.danger ? "row-menu-danger" : undefined}
                disabled={action.disabled}
                onClick={() => {
                  setPosition(null);
                  action.onClick();
                }}
              >
                {action.label}
              </button>
            ))
          ) : (
            <button type="button" role="menuitem" disabled>
              No actions available
            </button>
          )}
        </div>
      ) : null}
    </>
  );
}

function MovementList({
  movements,
  resetKey = "",
  paginate = false,
}: {
  movements: StockMovement[];
  resetKey?: string;
  paginate?: boolean;
}) {
  const table = useSortedPage(
    movements,
    movementSortAccessors,
    "time",
    resetKey,
    "desc",
    DEFAULT_PAGE_SIZE,
  );
  const rows = paginate ? table.pageItems : movements;

  return (
    <section className="admin-card recent-card inventory-card-compact">
      <div className="compact-card-meta">
        <strong>Recent movements</strong>
        <span className="inventory-result-count">{movements.length}</span>
      </div>
      <div className="table-scroll">
        <table className="inventory-table">
          <thead>
            <tr>
              <SortableTh label="Movement" column="type" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
              <SortableTh label="Item" column="item" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
              <SortableTh label="Reference" column="reference" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
              <SortableTh label="Quantity" column="quantity" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
              <SortableTh label="Time" column="time" sortKey={table.sortKey} sortDir={table.sortDir} onSort={table.toggleSort} />
            </tr>
          </thead>
          <tbody>
            {rows.map((movement) => {
              const incoming = movement.quantity >= 0;
              return (
                <tr key={movement.id}>
                  <td>
                    <span className={`movement-icon ${incoming ? "movement-in" : "movement-out"}`}>
                      {incoming ? <ArrowDownLeft size={16} /> : <ArrowUpRight size={16} />}
                    </span>
                    <div><MovementTypeCell movement={movement} /><small>{movement.item}</small></div>
                  </td>
                  <td>{movement.item}</td>
                  <td><code>{movement.reference}</code></td>
                  <td className={incoming ? "quantity-in" : "quantity-out"}>
                    <strong>{incoming ? "+" : "−"}{Math.abs(movement.quantity)}</strong>
                  </td>
                  <td>{movement.time}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!rows.length ? (
          <div className="admin-empty-state">No stock movements recorded.</div>
        ) : null}
      </div>
      {paginate ? (
        <TablePagination
          page={table.page}
          totalPages={table.totalPages}
          total={table.total}
          from={table.from}
          to={table.to}
          pageSize={table.pageSize}
          onPage={table.setPage}
          onPageSize={table.changePageSize}
          label="movements"
        />
      ) : null}
    </section>
  );
}

/* Searchable product chooser with thumbnail, category filter, and stock/price
   cues — used in sale, stock actions, and purchase-order lines. */
function ProductPicker({
  inventory,
  name,
  value,
  defaultValue,
  onChange,
  requireAvailable = false,
  showDamaged = false,
  compact = false,
  searchToShow = false,
  hideSelected = false,
  dropdown = false,
  onCodeEnter,
  emptyMessage,
  allowEmpty = false,
}: {
  inventory: InventoryItem[];
  name: string;
  value?: string;
  defaultValue?: string;
  onChange?: (id: string, item: InventoryItem | undefined) => void;
  requireAvailable?: boolean;
  showDamaged?: boolean;
  compact?: boolean;
  hideSelected?: boolean;
  /* Start with nothing chosen and never fall back to the first visible
     product: a stock movement must name the product on purpose, so the
     picker shows a "Choose a product" placeholder until staff pick one. */
  allowEmpty?: boolean;
  /* Barcode scanners type the code into the focused search box and finish
     with Enter. When the query then matches a SKU or barcode exactly, the
     handler takes it (returning true clears the box for the next scan);
     otherwise Enter stays inert and the query keeps working as a search. */
  onCodeEnter?: (code: string) => boolean;
  /* Start with an empty list and reveal products only once staff search or
     pick a category — for the sale counter, where listing the whole catalog
     up front is noise. */
  searchToShow?: boolean;
  /* Results float in a scrollable panel under the search bar instead of an
     inline list; closes on outside click or Escape, stays open on choose so
     several items can be added in a row. */
  dropdown?: boolean;
  /* Shown instead of the list when there is nothing to list at all, so the
     caller can say why — the purchase-order dialog lists nothing until a
     vendor is chosen. */
  emptyMessage?: string;
}) {
  const categories = useMemo(() => {
    const names = new Set(
      inventory.map((item) => item.category).filter(Boolean),
    );
    return ["all", ...[...names].sort((a, b) => a.localeCompare(b))];
  }, [inventory]);

  const preferred =
    defaultValue ||
    value ||
    (allowEmpty
      ? ""
      : inventory.find((item) => (requireAvailable ? item.available > 0 : true))?.id ||
        inventory[0]?.id ||
        "");

  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [selected, setSelected] = useState(preferred);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const [dropdownOpen, setDropdownOpen] = useState(false);

  useEffect(() => {
    if (!dropdown || !dropdownOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDropdownOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [dropdown, dropdownOpen]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return inventory.filter((item) => {
      if (requireAvailable && item.available <= 0) return false;
      if (showDamaged && item.damaged <= 0) return false;
      if (category !== "all" && item.category !== category) return false;
      if (!q) return true;
      return (
        item.product.toLowerCase().includes(q) ||
        item.variant.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        item.barcode.toLowerCase().includes(q) ||
        item.brand.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q)
      );
    });
  }, [category, inventory, query, requireAvailable, showDamaged]);

  /* Controlled pickers mirror the prop; uncontrolled ones fall back to the
     first visible item when filters hide the current selection. Derived at
     render rather than synced through effects, so no cascading re-renders. */
  const effectiveSelected =
    value !== undefined
      ? value
      : allowEmpty
        ? selected
        : filtered.length && !filtered.some((item) => item.id === selected)
          ? filtered[0].id
          : selected;

  const selectedItem = allowEmpty
    ? inventory.find((item) => item.id === effectiveSelected)
    : (inventory.find((item) => item.id === effectiveSelected) ??
      filtered[0] ??
      inventory[0]);

  const choose = (id: string) => {
    setSelected(id);
    onChange?.(
      id,
      inventory.find((item) => item.id === id),
    );
  };

  const showList =
    !dropdown || (dropdownOpen && (query.trim() !== "" || category !== "all"));

  return (
    <div
      ref={rootRef}
      className={`product-picker${compact ? " product-picker-compact" : ""}${dropdown ? " product-picker-dropdown" : ""}`}
    >
      <input type="hidden" name={name} value={selectedItem?.id ?? ""} required={filtered.length > 0} />
      {selectedItem && !hideSelected ? (
        <div className="product-picker-selected" aria-live="polite">
          {selectedItem.imageUrl ? (
            <img src={selectedItem.imageUrl} alt={selectedItem.product} />
          ) : (
            <span className="product-picker-glyph" aria-hidden="true">
              {selectedItem.product.slice(0, 1)}
            </span>
          )}
          <span className="product-picker-copy">
            <strong>
              {selectedItem.product}
              <small> · {selectedItem.variant}</small>
            </strong>
            <span>
              <code>{selectedItem.sku}</code>
              <em>
                {showDamaged
                  ? `${selectedItem.damaged} damaged`
                  : `${selectedItem.available} available`}
              </em>
            </span>
          </span>
          <span className="product-picker-selected-check" aria-hidden="true">
            <Check size={14} />
          </span>
          <b>{money(selectedItem.price)}</b>
        </div>
      ) : allowEmpty && !hideSelected ? (
        <div className="product-picker-selected product-picker-placeholder" aria-live="polite">
          <span className="product-picker-glyph" aria-hidden="true">?</span>
          <span className="product-picker-copy">
            <strong>Choose a product</strong>
            <span>Search or pick from the list below.</span>
          </span>
        </div>
      ) : null}
      <div className="product-picker-tools">
        <label className="product-picker-search">
          <Search size={15} />
          <input
            type="search"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              if (dropdown) setDropdownOpen(true);
            }}
            onFocus={() => {
              if (dropdown) setDropdownOpen(true);
            }}
            onKeyDown={(event) => {
              /* The picker sits inside larger forms; Enter here must never
                 fire the form's submit under the staff member's fingers. */
              if (event.key !== "Enter") return;
              event.preventDefault();
              const code = query.trim();
              if (code && onCodeEnter?.(code)) setQuery("");
            }}
            placeholder="Search name, SKU, barcode…"
          />
          {query ? (
            <button
              type="button"
              className="clear-search"
              onClick={() => setQuery("")}
              aria-label="Clear product search"
            >
              <X size={14} />
            </button>
          ) : null}
        </label>
        <div className="stock-filter product-picker-filter">
          <select
            value={category}
            onChange={(event) => {
              setCategory(event.target.value);
              if (dropdown) setDropdownOpen(true);
            }}
            aria-label="Filter products by category"
          >
            {categories.map((entry) => (
              <option value={entry} key={entry}>
                {entry === "all" ? "All categories" : entry}
              </option>
            ))}
          </select>
        </div>
      </div>

      {showList ? (
      <div className="product-picker-list" role="listbox" aria-label="Products">
        {inventory.length === 0 && emptyMessage ? (
          <div className="product-picker-empty">{emptyMessage}</div>
        ) : searchToShow && query.trim() === "" && category === "all" ? (
          <div className="product-picker-empty">
            Search by name, SKU, or barcode — or choose a category — to see
            products.
          </div>
        ) : (
          <>
        {filtered.map((item) => {
          const active = item.id === selectedItem?.id;
          const out = requireAvailable && item.available <= 0;
          return (
            <button
              type="button"
              key={item.id}
              role="option"
              aria-selected={active}
              className={`product-picker-option${active ? " is-active" : ""}${out ? " is-disabled" : ""}`}
              disabled={out}
              onClick={() => choose(item.id)}
            >
              {item.imageUrl ? (
                <img src={item.imageUrl} alt={item.product} loading="lazy" />
              ) : (
                <span className="product-picker-glyph" aria-hidden="true">
                  {item.product.slice(0, 1)}
                </span>
              )}
              <span className="product-picker-copy">
                <strong>
                  {item.product}
                  <small> · {item.variant}</small>
                </strong>
                <span>
                  <code>{item.sku}</code>
                  {item.brand ? <em>{item.brand}</em> : null}
                  <em>{item.category}</em>
                </span>
              </span>
              <span className="product-picker-meta">
                <b>{money(item.price)}</b>
                <small>
                  {showDamaged
                    ? `${item.damaged} dmg`
                    : out
                      ? "Out"
                      : `${item.available} left`}
                </small>
              </span>
            </button>
          );
        })}
        {!filtered.length ? (
          <div className="product-picker-empty">No products match this search.</div>
        ) : null}
          </>
        )}
      </div>
      ) : null}
    </div>
  );
}

type VendorTab = "products" | "deliveries" | "orders" | "brands";

const vendorOrderRaisedAt = new Intl.DateTimeFormat("en-BD", {
  day: "2-digit",
  month: "short",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
});

/* `order.expected` is the Purchasing list's short label ("12 Aug", no year);
   a vendor's history spans years, so the date is rebuilt from the raw column. */
function vendorOrderExpected(order: PurchaseOrder) {
  if (!order.expectedAt) return "No expected date";
  const date = new Date(`${order.expectedAt}T00:00:00`);
  if (Number.isNaN(date.getTime())) return `Expected ${order.expected}`;
  return `Expected ${new Intl.DateTimeFormat("en-BD", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(date)}`;
}

function VendorDetailDialog({
  supplier,
  inventory,
  purchaseOrders,
  receipts,
  canManage,
  canUpload,
  uploadBusy,
  onSetPhoto,
  onRemoveBrandImage,
  onAddProduct,
  onRemoveProduct,
  onClose,
  onEdit,
  onOpenProduct,
  onOpenPurchases,
  onPrint,
  onNewPurchaseOrder,
}: {
  supplier: Supplier;
  inventory: InventoryItem[];
  purchaseOrders: PurchaseOrder[];
  /* Everything this vendor has actually delivered, newest first. */
  receipts: PurchaseReceipt[];
  canManage: boolean;
  canUpload: boolean;
  uploadBusy: boolean;
  onSetPhoto: (file: File) => void;
  onRemoveBrandImage: (image: SupplierBrandImage) => void;
  onAddProduct: (item: InventoryItem, cost: number) => void;
  onRemoveProduct: (line: Supplier["catalog"][number]) => void;
  onClose: () => void;
  onEdit: () => void;
  onOpenProduct: (sku: string) => void;
  onOpenPurchases: () => void;
  /* Prints one order as a paper record: the same document the Purchasing
     tab prints, so the vendor page carries no copy of the layout. */
  onPrint: (order: PurchaseOrder) => void;
  onNewPurchaseOrder: () => void;
}) {
  /* Catalog lines store no artwork; the product's own photo and live stock
     come from the inventory the workspace already holds. */
  const inventoryByVariant = new Map(inventory.map((item) => [item.id, item]));
  const [addVariantId, setAddVariantId] = useState("");
  const [addCost, setAddCost] = useState("");
  const [productSearch, setProductSearch] = useState("");
  const addable = inventory.filter(
    (item) => !supplier.catalog.some((line) => line.variantId === item.id),
  );
  const visibleCatalog = supplier.catalog.filter((line) => {
    const item = inventoryByVariant.get(line.variantId);
    return matchesProductSearch(
      productSearch,
      line.label,
      line.sku,
      item?.product,
      item?.variant,
      item?.brand,
      item?.barcode,
    );
  });
  const vendorOrders = [...purchaseOrders].sort((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  );
  /* A cancelled order was never money spent, so it stays out of the total the
     heading quotes even though the card itself still lists it. */
  const vendorSpend = vendorOrders.reduce(
    (sum, order) => (order.status === "Cancelled" ? sum : sum + order.total),
    0,
  );
  /* Each order card opens on its own so two can be compared side by side. A
     short history opens the newest by default because that is the one being
     asked about; a long one starts closed so the list itself stays scannable. */
  const [expandedOrders, setExpandedOrders] = useState<Set<string>>(
    () => new Set(vendorOrders.length <= 3 && vendorOrders[0] ? [vendorOrders[0].id] : []),
  );
  const toggleOrder = (id: string) =>
    setExpandedOrders((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  /* Four unrelated readings live on this page — what they supply, what they
     have delivered, what we ordered, whose brands they carry. Stacked, they
     made one long scroll and left the column beside the catalog empty; one at
     a time, each gets the dialog's full width. Brands only earn a tab when
     there are pictures to show. */
  const vendorTabs: Array<{ id: VendorTab; label: string; count: number }> = [
    { id: "products", label: "Products", count: supplier.catalog.length },
    { id: "deliveries", label: "Deliveries", count: receipts.length },
    { id: "orders", label: "Purchase orders", count: vendorOrders.length },
    ...(supplier.brandImages.length
      ? [{ id: "brands" as const, label: "Brands", count: supplier.brandImages.length }]
      : []),
  ];
  const [vendorTab, setVendorTab] = useState<VendorTab>("products");
  /* Brands only earns a tab while there are pictures. Deleting the last one
     while that tab is open used to leave the dialog with nothing selected and
     an empty body, because the state still said "brands" and no section
     matched it. Fall back to the first tab that still exists. */
  const activeVendorTab = vendorTabs.some((tab) => tab.id === vendorTab)
    ? vendorTab
    : vendorTabs[0].id;
  useEscapeToClose(onClose);

  return (
    <div className="admin-modal-layer">
      <button className="admin-modal-backdrop" type="button" onClick={onClose} aria-label="Close vendor" />
      <div className="admin-modal vendor-modal vendor-detail-modal" role="dialog" aria-modal="true" aria-labelledby="vendor-title">
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close vendor"><X size={20} /></button>
        <header className="vendor-head">
          {supplier.logoUrl || supplier.brandImages[0]?.url ? (
            <img
              src={supplier.logoUrl || supplier.brandImages[0]?.url}
              alt={`${supplier.name} logo`}
              width={54}
              height={54}
            />
          ) : (
            <span className="vendor-fallback">{supplier.name.slice(0, 2).toUpperCase()}</span>
          )}
          <div>
            <h2 id="vendor-title">{supplier.name}</h2>
            <p>
              {[supplier.companyType, supplier.contact, supplier.phone, supplier.email]
                .filter(Boolean)
                .join(" · ")}
            </p>
          </div>
          <span className={`stock-status ${supplier.active ? "stock-healthy" : "stock-low"}`}>
            {supplier.active ? "Active" : "Inactive"}
          </span>
          {canUpload ? (
            <label style={{ cursor: "pointer", flex: "none" }}>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                style={{ display: "none" }}
                disabled={uploadBusy}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onSetPhoto(file);
                  event.target.value = "";
                }}
              />
              <span className="admin-primary-button" role="button">
                {uploadBusy
                  ? "Uploading…"
                  : supplier.logoUrl
                    ? "Change photo"
                    : "Add photo"}
              </span>
            </label>
          ) : null}
        </header>

        <div className="vendor-stats">
          <article>
            <span>Total purchased</span>
            <strong>{money(supplier.purchased)}</strong>
            <small>Lifetime purchase orders</small>
          </article>
          <article>
            <span>Products supplied</span>
            <strong>{supplier.products}</strong>
            <small>Distinct catalog items</small>
          </article>
          <article>
            <span>Terms / lead time</span>
            <strong>{supplier.leadTime}</strong>
            <small>From the vendor agreement</small>
          </article>
        </div>

        <div className="vendor-tabs" role="tablist" aria-label="Vendor detail sections">
          {vendorTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeVendorTab === tab.id}
              className={activeVendorTab === tab.id ? "active" : ""}
              onClick={() => setVendorTab(tab.id)}
            >
              {tab.label}
              <span>{tab.count}</span>
            </button>
          ))}
        </div>

        {activeVendorTab === "brands" && supplier.brandImages.length ? (
          <section className="vendor-brands" aria-label="Brands this vendor carries">
            <h3>Brands they carry</h3>
            <div>
              {supplier.brandImages.map((image) => (
                <figure key={image.url} style={{ position: "relative" }}>
                  <img src={image.url} alt={image.name || "Brand"} />
                  <figcaption>{image.name || "—"}</figcaption>
                  {canManage ? (
                    <button
                      type="button"
                      className="vendor-line-remove"
                      aria-label={`Remove brand picture ${image.name || ""}`.trim()}
                      style={{ position: "absolute", top: -6, right: -6, background: "#fff" }}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Remove this brand picture from the vendor? The image itself stays in storage.",
                          )
                        ) {
                          onRemoveBrandImage(image);
                        }
                      }}
                    >
                      <X size={12} />
                    </button>
                  ) : null}
                </figure>
              ))}
            </div>
          </section>
        ) : null}

        {activeVendorTab === "products" ? (
        <section className="vendor-catalog" aria-label="Products this vendor supplies">
          <div className="vendor-section-head">
            <div>
              <h3>Products they supply</h3>
              <small>{visibleCatalog.length} of {supplier.catalog.length}</small>
            </div>
            {supplier.catalog.length ? (
              <ProductListSearch
                value={productSearch}
                onChange={setProductSearch}
                label={`Search products supplied by ${supplier.name}`}
              />
            ) : null}
          </div>
          {supplier.catalog.length ? (
            visibleCatalog.length ? (
              <div className="vendor-catalog-list">
                {visibleCatalog.map((line) => {
                  const item = inventoryByVariant.get(line.variantId);
                  const out = item ? item.available <= 0 : false;
                  return (
                    <article key={line.variantId}>
                      {item?.imageUrl ? (
                        <img src={item.imageUrl} alt={item.product} loading="lazy" />
                      ) : (
                        <span className="vendor-line-fallback">{line.label.slice(0, 1)}</span>
                      )}
                      <div className="vendor-line-name">
                        <strong>{line.label}</strong>
                        <small>
                          <code>{line.sku}</code>
                          {item ? (
                            out ? (
                              <b className="vendor-oos"> · Out of stock — still supplied</b>
                            ) : (
                              ` · ${item.available} in stock`
                            )
                          ) : null}
                        </small>
                      </div>
                      <div className="vendor-line-cost">
                        <small>Buy rate</small>
                        <strong>{money(line.lastCost)}</strong>
                      </div>
                      <button type="button" onClick={() => onOpenProduct(line.sku)}>
                        Open
                      </button>
                      {canManage ? (
                        <button
                          type="button"
                          className="vendor-line-remove"
                          aria-label={`Stop recording ${line.label} for this vendor`}
                          onClick={() => {
                            if (
                              window.confirm(
                                `Stop recording ${line.label} as supplied by this vendor? The product itself is not deleted.`,
                              )
                            ) {
                              onRemoveProduct(line);
                            }
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      ) : null}
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="vendor-empty vendor-search-empty">No supplied products match this search.</p>
            )
          ) : (
            <p className="vendor-empty">
              Nothing recorded yet. Add what this vendor offers below — or
              receive a purchase order and it fills in automatically.
            </p>
          )}
          {canManage ? <div className="vendor-add-line">
            {addable.length ? (
              <ProductPicker
                key={`${supplier.id}-${supplier.catalog.length}`}
                inventory={addable}
                name="vendorProduct"
                value={addVariantId}
                compact
                searchToShow
                hideSelected
                onChange={(id, item) => {
                  setAddVariantId(id);
                  if (item) setAddCost(String(item.unitCost || ""));
                }}
              />
            ) : (
              <p className="vendor-empty">Every catalog product is already linked to this vendor.</p>
            )}
            {addable.length ? (
              <div className="vendor-add-line-actions">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  placeholder="Buy rate"
                  aria-label="Buy rate"
                  value={addCost}
                  onChange={(event) => setAddCost(event.target.value)}
                />
                <button
                  type="button"
                  disabled={!addVariantId}
                  onClick={() => {
                    const item = inventoryByVariant.get(addVariantId);
                    if (!item) return;
                    onAddProduct(item, Number(addCost) || 0);
                    setAddVariantId("");
                    setAddCost("");
                  }}
                >
                  <Plus size={14} /> Add product
                </button>
              </div>
            ) : null}
          </div> : null}
        </section>
        ) : null}

        {activeVendorTab === "deliveries" ? (
          <PurchaseHistoryPanel
            receipts={receipts}
            lead="product"
            title="What they have delivered"
            empty="Nothing received from this vendor yet. Once a purchase order is received, every product on it is listed here with its quantity and rates."
          />
        ) : null}

        {activeVendorTab === "orders" ? (
        <section className="vendor-orders" aria-label="Purchase orders placed with this vendor">
          <div className="vendor-section-head">
            <div>
              <h3>Purchase orders from {supplier.name}</h3>
              <small>
                {vendorOrders.length} raised · {money(vendorSpend)} in total
              </small>
            </div>
            {canManage && supplier.active ? (
              <button type="button" className="vendor-new-po" onClick={onNewPurchaseOrder}>
                <Plus size={14} /> New purchase order
              </button>
            ) : null}
          </div>
          {vendorOrders.length ? (
            <div className="vendor-orders-list">
              {vendorOrders.map((order) => {
                const open = expandedOrders.has(order.id);
                const bodyId = `vendor-po-${order.id}`;
                return (
                  <article key={order.id} className={`vendor-po-card${open ? " is-open" : ""}`}>
                    <button
                      type="button"
                      className="vendor-po-head"
                      aria-expanded={open}
                      aria-controls={bodyId}
                      onClick={() => toggleOrder(order.id)}
                    >
                      {open ? (
                        <ChevronDown size={16} aria-hidden="true" />
                      ) : (
                        <ChevronRight size={16} aria-hidden="true" />
                      )}
                      <span className="vendor-po-id">
                        <strong>{friendlyPoNumber(order.number)}</strong>
                        <small>{vendorOrderRaisedAt.format(new Date(order.createdAt))}</small>
                      </span>
                      <span className={`record-status status-${statusClass(order.status)}`}>
                        {order.status}
                      </span>
                      <span className="vendor-po-meta">
                        <small>
                          {order.items} {order.items === 1 ? "line" : "lines"} · {order.units} units
                        </small>
                        <small>{vendorOrderExpected(order)}</small>
                      </span>
                      <b>{money(order.total)}</b>
                    </button>
                    {open ? (
                      <div className="vendor-po-body" id={bodyId}>
                        {order.lines.length ? (
                          <div className="vendor-po-lines-wrap">
                            <table className="vendor-po-lines">
                              <thead>
                                <tr>
                                  <th>Product</th>
                                  <th>Ordered</th>
                                  <th>Received</th>
                                  <th>Buy rate</th>
                                  <th>Line total</th>
                                </tr>
                              </thead>
                              <tbody>
                                {order.lines.map((line) => {
                                  const item = inventoryByVariant.get(line.variantId);
                                  return (
                                    <tr key={line.id}>
                                      <td>
                                        <strong>{line.label}</strong>
                                        {item ? <code>{item.sku}</code> : null}
                                      </td>
                                      <td>{line.ordered}</td>
                                      <td
                                        className={
                                          line.received < line.ordered && order.status !== "Cancelled"
                                            ? "vendor-po-short"
                                            : undefined
                                        }
                                      >
                                        {line.received} / {line.ordered}
                                      </td>
                                      <td>{money(line.unitCost)}</td>
                                      <td>{money(line.ordered * line.unitCost)}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        ) : (
                          <p className="vendor-empty">No products recorded on this order.</p>
                        )}
                        {order.notes ? <p className="vendor-po-notes">{order.notes}</p> : null}
                        <div className="vendor-po-actions">
                          <button type="button" onClick={() => onPrint(order)}>
                            <Printer size={14} /> Print
                          </button>
                          <button type="button" onClick={onOpenPurchases}>
                            Open in Purchasing
                          </button>
                        </div>
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          ) : (
            <p className="vendor-empty">No purchase orders raised with this vendor yet.</p>
          )}
        </section>
        ) : null}

        <footer className="vendor-actions-row">
          <div>
            <button type="button" onClick={() => setVendorTab("orders")}>Purchase orders</button>
            {canManage ? (
              <button type="button" onClick={onEdit}>Edit vendor</button>
            ) : null}
          </div>
          {canManage && supplier.active ? (
            <button type="button" className="admin-primary-button" onClick={onNewPurchaseOrder}>
              <Plus size={15} /> New purchase order
            </button>
          ) : null}
        </footer>
      </div>
    </div>
  );
}

/* Native constraint validation, surfaced as one list for the "Add product"
   form instead of the browser's one-bubble-at-a-time tooltip. */
type FormControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type FormIssue = { key: string; label: string; message: string; control: FormControl };

function isFormControl(element: Node): element is FormControl {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLSelectElement ||
    element instanceof HTMLTextAreaElement
  );
}

/* The field's visible name: its label's caption span, then the label's own
   text (skipping the nested control), then aria-label, then the name attr. */
function describeFormControl(control: FormControl): string {
  const owner =
    control.closest("label") ??
    (control.id && control.form
      ? control.form.querySelector<HTMLLabelElement>(`label[for="${CSS.escape(control.id)}"]`)
      : null);
  const clean = (text: string | null | undefined) =>
    (text ?? "")
      .replace(/\s+/g, " ")
      .replace(/\s*\*\s*$/, "")
      .replace(/\s*optional\s*$/i, "")
      .trim();
  if (owner) {
    const caption = clean(owner.querySelector(".field-label")?.textContent);
    if (caption) return caption;
    const own = clean(
      Array.from(owner.childNodes)
        .filter((node) => !(node instanceof Element && (isFormControl(node) || node.tagName === "BUTTON")))
        .map((node) => node.textContent)
        .join(" "),
    );
    if (own) return own;
  }
  const aria = control.getAttribute("aria-label")?.trim();
  if (aria) return aria;
  return control.name || "Field";
}

/* Marks every control's aria-invalid to match its validity and returns the
   invalid ones; repeated labels (one per variant row) get a running number. */
function collectFormIssues(form: HTMLFormElement): FormIssue[] {
  const issues: FormIssue[] = [];
  const seen = new Map<string, number>();
  Array.from(form.elements).forEach((element, index) => {
    if (!isFormControl(element)) return;
    if (element.validity.valid) {
      element.removeAttribute("aria-invalid");
      return;
    }
    element.setAttribute("aria-invalid", "true");
    const base = describeFormControl(element);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    issues.push({
      key: `${index}-${base}`,
      label: count > 1 ? `${base} (${count})` : base,
      message: element.validationMessage,
      control: element,
    });
  });
  return issues;
}

function WorkflowDialog({
  workflow,
  inventory,
  suppliers,
  customers,
  purchaseOrder,
  initialSearch,
  categoryOptions,
  editItem,
  editSupplier,
  editCustomer,
  processing,
  canUploadCustomerPhoto,
  saleScan,
  registerScan,
  onRegisterFeedback,
  onSaleCartChange,
  onSaleSaveDraft,
  initialSaleLines,
  onClose,
  onSubmit,
  onDeleteCategory,
}: {
  workflow: Workflow;
  inventory: InventoryItem[];
  suppliers: Supplier[];
  /* Existing customers, offered as suggestions in the sale dialog so a
     repeat buyer's due and history land on one record, not a re-spelling. */
  customers: CustomerRecord[];
  purchaseOrder: PurchaseOrder | null;
  initialSearch: string;
  categoryOptions: CategoryOption[];
  editItem: InventoryItem | null;
  editSupplier: Supplier | null;
  editCustomer: CustomerRecord | null;
  processing: boolean;
  canUploadCustomerPhoto: boolean;
  /* Cart ops on their way into the sale: scans from the page-wide scan
     listener plus edits from the phone's cart controls. The nonce tells
     one batch from the next when the same op repeats. */
  saleScan: { ops: SaleCartOp[]; nonce: number } | null;
  /* A phone scan in "Add product" mode, destined for the first variant
     row without a barcode. The dialog reports what became of it. */
  registerScan: { code: string; nonce: number } | null;
  onRegisterFeedback?: (feedback: {
    ok: boolean;
    message: string;
    code: string;
  }) => void;
  /* Mirrors the open sale to the phone scanner app and doubles as the
     auto-saved draft; called with null only when a sale is submitted. The
     parent keeps this callback stable. */
  onSaleCartChange?: (cart: SaleCartSnapshot | null) => void;
  /* Flushes any still-debouncing cart snapshot to live_carts and confirms
     the save with a toast — the dialog closes itself right after, exactly
     like Cancel. Never submits the sale. */
  onSaleSaveDraft?: () => void;
  /* The saved draft a fresh sale dialog reopens with. */
  initialSaleLines: SaleDraftLine[];
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onDeleteCategory: (option: CategoryOption) => void;
}) {
  /* Product variants in the workspace are already active; published narrows
     the sale browser to products whose parent product is active as well. Other
     stock workflows intentionally retain hidden products for administration. */
  /* The customer list stores one display string ("Street, City"); split at
     the last comma so the edit form can prefill its two address fields. */
  const editCustomerAddress = (() => {
    const raw = editCustomer?.address?.trim() ?? "";
    if (!raw || raw === "—") return { line1: "", city: "" };
    const splitAt = raw.lastIndexOf(",");
    if (splitAt === -1) return { line1: raw, city: "" };
    return {
      line1: raw.slice(0, splitAt).trim(),
      city: raw.slice(splitAt + 1).trim(),
    };
  })();
  /* Receive stock takes a whole delivery at once: picking a product adds a
     line, and every line posts its own movement on submit. */
  const [receiveLines, setReceiveLines] = useState<
    Array<{ id: string; variantId: string; quantity: string; unit: string }>
  >(() =>
    /* Opened from a product row, this dialog used to appear with nothing on
       it: initialSearch only ever seeded the single-item actions and the
       purchase-order lines, never these. editItem carries the row that raised
       it, so receiving starts on the product staff clicked. */
    workflow === "receive" && editItem
      ? [
          {
            id: crypto.randomUUID(),
            variantId: editItem.id,
            quantity: "",
            unit:
              normalizeSaleUnit(editItem.unitName) ||
              editItem.unitName ||
              "piece",
          },
        ]
      : [],
  );
  const addReceiveLine = (variantId: string) => {
    const item = inventory.find((row) => row.id === variantId);
    if (!item) return;
    setReceiveLines((current) =>
      current.some((line) => line.variantId === variantId)
        ? current
        : [
            ...current,
            {
              id: crypto.randomUUID(),
              variantId,
              quantity: "",
              unit: normalizeSaleUnit(item.unitName) || item.unitName || "piece",
            },
          ],
    );
  };
  const updateReceiveLine = (
    id: string,
    patch: Partial<{ quantity: string; unit: string }>,
  ) => {
    setReceiveLines((current) =>
      current.map((line) => (line.id === id ? { ...line, ...patch } : line)),
    );
  };
  /* The +/- pair beside each receiving line, so a delivery can be counted in
     without reaching for the keyboard. Receiving has no stock ceiling the way
     a sale does — you take in whatever arrived — so only the floor at zero is
     enforced. */
  const stepReceiveLine = (id: string, direction: -1 | 1) => {
    setReceiveLines((current) =>
      current.map((line) =>
        line.id === id
          ? { ...line, quantity: stepQuantityInput(line.quantity, line.unit, direction) }
          : line,
      ),
    );
  };
  const saleInventory = useMemo(
    () => inventory.filter((item) => item.published),
    [inventory],
  );
  const actionInventory =
    workflow === "dispose"
      ? inventory.filter((item) => item.damaged > 0)
      : inventory;
  /* Adjust / damage / dispose / return post against one product, and that
     product must be chosen on purpose: these open with nothing selected
     unless a product row or drawer opened them. Falling back to the first
     catalogue row used to preselect whichever product sorted first. */
  const stockMovementWorkflow = ["adjust", "damage", "dispose", "return"].includes(workflow);
  const searchedItem = actionInventory.find((item) => item.sku === initialSearch);
  const initialItem = stockMovementWorkflow
    ? (editItem ?? searchedItem)
    : (searchedItem ?? actionInventory[0]);
  /* The same lookup without the fallback: "the product this dialog was opened
     from", which is empty when it was opened from a heading. */
  const poSeedItem = editItem ?? searchedItem;
  const [actionItemId, setActionItemId] = useState(initialItem?.id ?? "");
  const [actionQuantity, setActionQuantity] = useState("");
  const [actionQuantityUnit, setActionQuantityUnit] = useState(
    normalizeSaleUnit(initialItem?.unitName) || initialItem?.unitName || "piece",
  );
  const [actionReasonCode, setActionReasonCode] = useState("");
  const actionItem = stockMovementWorkflow
    ? actionInventory.find((item) => item.id === actionItemId)
    : (actionInventory.find((item) => item.id === actionItemId) ?? initialItem);
  const copy = workflowCopy[workflow];
  /* Which existing category the manager dialog is renaming; null adds new. */
  const [categoryEdit, setCategoryEdit] = useState<CategoryOption | null>(null);
  /* Brands already in use, offered as type-ahead so one brand is not spelled
     three ways across products. */
  const dialogBrandSuggestions = useMemo(
    () =>
      [...new Set(inventory.map((item) => item.brand).filter(Boolean))].sort(
        (a, b) => a.localeCompare(b),
      ),
    [inventory],
  );
  const [brandChoice, setBrandChoice] = useState(
    workflow === "product_edit" ? editItem?.brand ?? "" : "",
  );
  const [supplierChoice, setSupplierChoice] = useState(
    workflow === "variant_edit" ? editItem?.supplierName ?? "" : "",
  );
  const [categoryChoice, setCategoryChoice] = useState(
    workflow === "product_edit" ? editItem?.categoryId ?? "" : "",
  );
  const [showProductExtras, setShowProductExtras] = useState(false);
  /* How many variants share this product — the Edit-product dialog says so. */
  const editVariantCount =
    workflow === "product_edit" && editItem
      ? inventory.filter((row) => row.productId === editItem.productId).length
      : 0;
  const [showSaleCustomerDetails, setShowSaleCustomerDetails] = useState(false);
  const [salePaymentMethod, setSalePaymentMethod] = useState("cash_on_delivery");
  /* Controlled so picking an existing customer fills all three at once. The
     inputs keep their form names, so the submit handler reads them as before. */
  const [saleCustomerName, setSaleCustomerName] = useState("");
  const [saleCustomerPhone, setSaleCustomerPhone] = useState("");
  const [saleCustomerEmail, setSaleCustomerEmail] = useState("");
  const saleCustomerOptions = useMemo(
    () =>
      customers
        .filter((customer) => customer.name && customer.name !== "Walk-in")
        .map((customer) => ({
          value: customerKey(customer),
          label: customer.name,
          hint:
            [customer.phone, customer.due > 0 ? `due ${money(customer.due)}` : ""]
              .filter(Boolean)
              .join(" · ") || undefined,
          keywords: `${customer.phone ?? ""} ${customer.email ?? ""}`,
        })),
    [customers],
  );
  const pickSaleCustomer = (option: ComboOption) => {
    const customer = customers.find((row) => customerKey(row) === option.value);
    if (!customer) return;
    /* A malformed stored email would fail the email field's native check at
       submit and hold up the till; leave it blank instead of autofilling. */
    const email = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(customer.email ?? "")
      ? customer.email ?? ""
      : "";
    setSaleCustomerName(customer.name);
    setSaleCustomerPhone(customer.phone ?? "");
    setSaleCustomerEmail(email);
    /* Open the contact fields so the filled phone and email are visible —
       and, being rendered, get submitted with the form. */
    if (customer.phone || email) setShowSaleCustomerDetails(true);
  };
  /* Completing a sale is final for stock and money, so the Confirm button
     opens a Yes/No check; Yes re-submits with this ref set. */
  const saleFormRef = useRef<HTMLFormElement | null>(null);
  const saleConfirmedRef = useRef(false);
  const [saleConfirmOpen, setSaleConfirmOpen] = useState(false);
  /* "Add product" only: typing anything marks the form dirty, and every close
     path (Escape, backdrop, X, Cancel) then asks before throwing it away. A
     successful submit is closed by the parent, so it never meets the prompt.
     Validation runs by hand (noValidate) so all misses show in one list. */
  const isProductWorkflow = workflow === "product";
  const [productFormDirty, setProductFormDirty] = useState(false);
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false);
  const [validationIssues, setValidationIssues] = useState<FormIssue[]>([]);
  const [validationFocusNonce, setValidationFocusNonce] = useState(0);
  const validationSummaryRef = useRef<HTMLDivElement | null>(null);
  const productBodyRef = useRef<HTMLDivElement | null>(null);
  const [productSectionChips, setProductSectionChips] = useState<string[]>([]);
  /* Reset the guard state when the dialog is reused for another workflow. */
  const [guardedWorkflow, setGuardedWorkflow] = useState(workflow);
  if (guardedWorkflow !== workflow) {
    setGuardedWorkflow(workflow);
    setProductFormDirty(false);
    setDiscardConfirmOpen(false);
    setValidationIssues([]);
  }
  const requestClose = useCallback(() => {
    if (isProductWorkflow && productFormDirty) {
      setDiscardConfirmOpen(true);
      return;
    }
    onClose();
  }, [isProductWorkflow, productFormDirty, onClose]);
  useEffect(() => {
    if (validationFocusNonce === 0) return;
    validationSummaryRef.current?.focus();
  }, [validationFocusNonce]);
  /* Chip per section for the phone layout, read off the rendered headings
     so the listing-assistant section (its own component) is included. */
  useEffect(() => {
    if (!isProductWorkflow) return;
    const headings = Array.from(
      productBodyRef.current?.querySelectorAll(".form-section > .form-section-head > h3") ?? [],
    )
      .map((node) => node.textContent?.replace(/\s+/g, " ").trim() ?? "")
      .filter(Boolean);
    /* Reading the DOM the sections just rendered into is the point of this
       effect; the equality check keeps it from re-rendering in a loop. */
    setProductSectionChips((current) =>
      current.length === headings.length && current.every((label, index) => label === headings[index])
        ? current
        : headings,
    );
  }, [isProductWorkflow, showProductExtras]);
  const scrollToProductSection = (label: string) => {
    const target = Array.from(
      productBodyRef.current?.querySelectorAll<HTMLElement>(".form-section") ?? [],
    ).find(
      (section) =>
        section.querySelector(":scope > .form-section-head > h3")?.textContent?.replace(/\s+/g, " ").trim() === label,
    );
    target?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const focusFormIssue = (issue: FormIssue) => {
    issue.control.scrollIntoView({ block: "center", behavior: "smooth" });
    issue.control.focus({ preventScroll: true });
  };
  /* The order's vendor, behind a searchable picker. A draft whose vendor has
     since been deactivated still shows and keeps that vendor rather than
     silently jumping to the first active one. */
  const [poSupplierId, setPoSupplierId] = useState(
    () =>
      purchaseOrder?.supplierId ??
      /* Raised from a vendor's own page, the order starts on that vendor
         rather than on whichever active one happens to sort first. */
      (workflow === "purchase_order" ? editSupplier?.id : undefined) ??
      suppliers.find((supplier) => supplier.active)?.id ??
      "",
  );
  /* The order lists only what its vendor supplies: the vendor's own catalog
     (supplier_products) plus any variant whose vendor field names them.
     Nothing is listed until a vendor is chosen — with thousands of products
     an unfiltered list turns every order into a search exercise, and a line
     from the wrong vendor is the easiest mistake to make. */
  const poSupplier = suppliers.find((supplier) => supplier.id === poSupplierId);
  const poPickerInventory = useMemo(() => {
    if (!poSupplier) return [] as InventoryItem[];
    const supplied = new Set(poSupplier.catalog.map((line) => line.variantId));
    return inventory.filter(
      (item) => supplied.has(item.id) || item.supplierId === poSupplier.id,
    );
  }, [inventory, poSupplier]);
  const poSupplierOptions = useMemo(() => {
    const listed = suppliers.filter(
      (supplier) =>
        supplier.active ||
        supplier.id === (purchaseOrder?.supplierId ?? "") ||
        supplier.id === (editSupplier?.id ?? ""),
    );
    return listed.map((supplier) => ({
      value: supplier.id,
      label: supplier.name,
      hint:
        [
          supplier.brand,
          supplier.group ? `Group ${supplier.group}` : "",
          supplier.active ? "" : "inactive",
        ]
          .filter(Boolean)
          .join(" · ") || undefined,
      keywords: `${supplier.contact} ${supplier.phone}`,
    }));
  }, [suppliers, purchaseOrder, editSupplier]);
  /* Opening the order dialog from a Draft row is an edit: the rows start
     from what the draft already holds instead of a blank line. */
  const [purchaseOrderLines, setPurchaseOrderLines] = useState(() =>
    workflow === "purchase_order" && purchaseOrder
      ? purchaseOrder.lines.map((line) => ({
          id: line.id,
          variantId: line.variantId,
          quantity: String(line.ordered),
          unit:
            normalizeSaleUnit(
              inventory.find((item) => item.id === line.variantId)?.unitName,
            ) ||
            inventory.find((item) => item.id === line.variantId)?.unitName ||
            "piece",
          unitCost: String(line.unitCost),
        }))
      : /* initialItem falls back to actionInventory[0] — whichever balance
           moved most recently — so a purchase order raised from the heading
           opened with an unrelated product already on it at quantity 1, and
           the only submit guard is that the list is not empty. Seed a line
           only when the dialog was opened from a specific product. */
        poSeedItem
        ? [
            {
              id: "initial-line",
              variantId: poSeedItem.id,
              quantity: "1",
              unit:
                normalizeSaleUnit(poSeedItem.unitName) ||
                poSeedItem.unitName ||
                "piece",
              unitCost: String(poSeedItem.unitCost ?? 0),
            },
          ]
        : [],
  );
  /* Rates start at what the order was raised at and what the product sells
     for today, so a delivery that came in exactly as agreed is still a single
     Post receipt click. Typing over either one records what actually
     happened and moves the live rate with it. */
  const [purchaseReceiptLines, setPurchaseReceiptLines] = useState(() =>
    workflow === "po_receive" && purchaseOrder
      ? purchaseOrder.lines
          .filter((line) => line.received < line.ordered)
          .map((line) => {
            const item = inventory.find((row) => row.id === line.variantId);
            return {
              id: line.id,
              quantity: String(line.ordered - line.received),
              unit: normalizeSaleUnit(item?.unitName) || item?.unitName || "piece",
              buyRate: String(line.unitCost ?? 0),
              sellRate: String(item?.price ?? 0),
            };
          })
      : [],
  );

  /* What this delivery adds up to, in the product's own selling unit so the
     figure matches the vendor's invoice regardless of the unit each line was
     typed in. Lines left at zero are skipped: they did not arrive. */
  const receiptTotals = useMemo(
    () =>
      purchaseReceiptLines.reduce(
        (sum, receipt) => {
          const line = purchaseOrder?.lines.find((entry) => entry.id === receipt.id);
          const item = line
            ? inventory.find((row) => row.id === line.variantId)
            : undefined;
          const baseQuantity = item
            ? convertQuantity(Number(receipt.quantity) || 0, receipt.unit, item.unitName)
            : Number(receipt.quantity) || 0;
          if (!Number.isFinite(baseQuantity) || baseQuantity <= 0) return sum;
          return {
            products: sum.products + 1,
            units: sum.units + baseQuantity,
            value: sum.value + baseQuantity * (Number(receipt.buyRate) || 0),
          };
        },
        { products: 0, units: 0, value: 0 },
      ),
    [purchaseReceiptLines, purchaseOrder, inventory],
  );

  /* Multi-variant product form: one row per size/pack (100 ML, 250 ML,
     1 KG…). Each row drafts its own SKU from the product and variant names
     until someone types one; clearing the field hands it back. */
  type VariantRow = {
    id: string;
    name: string;
    unit: string;
    /* What the shop pays per unit; drives the live profit hint and is stored
       on the variant so margins read correctly from day one. */
    buy: string;
    price: string;
    compareAt: string;
    sku: string;
    skuEdited: boolean;
    barcode: string;
    stock: string;
    stockUnit: string;
    /* Per-variant reorder point — Add product reads it from its own form
       field, Edit product edits it per row. */
    reorder: string;
    /* Which vendor supplies THIS variant. supplier_products is unique on
       (supplier_id, variant_id), so the vendor is a per-variant fact — which
       is why the product-scope fields above cannot carry it and why Edit
       product asks per row, the same way it asks for price and barcode.
       Empty means no vendor. */
    supplierId: string;
  };
  const [productNameDraft, setProductNameDraft] = useState(
    (workflow === "variant_add" || workflow === "product_edit") && editItem
      ? editItem.product
      : "",
  );
  const [variantRows, setVariantRows] = useState<VariantRow[]>(() =>
    /* Edit product opens with every variant of the product as a row, so
       the dialog carries the same fields Add product has — including the
       barcode a phone scan in "Add product" mode fills. Row ids are the
       real variant ids; skuEdited keeps the SKU drafts locked. */
    workflow === "product_edit" && editItem
      ? inventory
          .filter((row) => row.productId === editItem.productId)
          .map((row) => ({
            id: row.id,
            name: row.variant,
            unit: row.unitName || "kg",
            buy: row.unitCost ? String(row.unitCost) : "",
            price: String(row.price ?? ""),
            compareAt: row.compareAt != null ? String(row.compareAt) : "",
            sku: row.sku,
            skuEdited: true,
            barcode: row.barcode && row.barcode !== "—" ? row.barcode : "",
            stock: "",
            stockUnit: row.unitName || "kg",
            reorder: String(row.reorder ?? 10),
            supplierId: row.supplierId ?? "",
          }))
      : [
          {
            id: "initial-variant",
            name: workflow === "variant_add" ? "" : "Default",
            unit: workflow === "variant_add" && editItem ? editItem.unitName || "kg" : "kg",
            buy: "",
            price: "",
            compareAt: "",
            supplierId: "",
            sku: "",
            skuEdited: false,
            barcode: "",
            stock: "",
            stockUnit:
              workflow === "variant_add" && editItem
                ? normalizeSaleUnit(editItem.unitName) || editItem.unitName || "kg"
                : "kg",
            reorder: "",
          },
        ],
  );
  const regenerateRowSkus = (rows: VariantRow[], productName: string) => {
    const taken = new Set(inventory.map((item) => item.sku.toUpperCase()));
    for (const row of rows) {
      if (row.skuEdited && row.sku.trim()) taken.add(row.sku.trim().toUpperCase());
    }
    return rows.map((row) => {
      if (row.skuEdited && row.sku.trim()) return row;
      const sku = productName.trim()
        ? generateSku(productName, row.name, taken)
        : "";
      if (sku) taken.add(sku);
      return { ...row, sku };
    });
  };
  const applyProductName = (value: string) => {
    setProductNameDraft(value);
    setVariantRows((current) => regenerateRowSkus(current, value));
  };
  const updateVariantRow = (id: string, patch: Partial<VariantRow>) => {
    setVariantRows((current) =>
      regenerateRowSkus(
        current.map((row) => (row.id === id ? { ...row, ...patch } : row)),
        productNameDraft,
      ),
    );
  };
  /* Catches a phone scan made in "Add product" mode: the code lands in
     the first variant row without a barcode, the extras section opens so
     staff see it arrive, and the outcome is reported back to the phone.
     Runs every render, guarded by the nonce, like the saleScan effect. */
  const registerScanSeen = useRef(0);
  /* Deps-less on purpose: the nonce guard makes reruns free, and a deps
     list would miss a scan handed over in the same render that changes
     other state — the saleScan effect above works the same way. */
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (
      !registerScan ||
      !(PRODUCT_WORKFLOWS as readonly string[]).includes(workflow)
    ) {
      return;
    }
    if (registerScan.nonce === registerScanSeen.current) return;
    registerScanSeen.current = registerScan.nonce;
    const code = registerScan.code;
    const taken = variantRows.find((row) => row.barcode.trim() === code);
    if (taken) {
      onRegisterFeedback?.({
        ok: false,
        message: `That barcode is already on ${taken.name || "a variant"}.`,
        code,
      });
      return;
    }
    const open = variantRows.find((row) => !row.barcode.trim());
    if (!open) {
      onRegisterFeedback?.({
        ok: false,
        message: "Every variant here already has a barcode — clear one first.",
        code,
      });
      return;
    }
    /* Applying an external event (a phone scan) to form state is exactly
       what this effect is for — same pattern as the saleScan ops above. */
    // eslint-disable-next-line react-hooks/set-state-in-effect
    updateVariantRow(open.id, { barcode: code });
    setShowProductExtras(true);
    onRegisterFeedback?.({
      ok: true,
      message:
        variantRows.length > 1 && open.name
          ? `Barcode filled in for ${open.name}.`
          : "Barcode filled into the product form.",
      code,
    });
  });
  const addVariantRow = () => {
    setVariantRows((current) =>
      regenerateRowSkus(
        [
          ...current,
          {
            id: crypto.randomUUID(),
            name: "",
            unit: current[current.length - 1]?.unit ?? "kg",
            buy: "",
            price: "",
            compareAt: "",
            // A new row starts unassigned; Add product's own Vendor field
            // covers every row it creates.
            supplierId: "",
            sku: "",
            skuEdited: false,
            barcode: "",
            stock: "",
            stockUnit: current[current.length - 1]?.unit ?? "kg",
            reorder: "",
          },
        ],
        productNameDraft,
      ),
    );
  };

  /* POS-style: the browser on the left adds products; the cart on the right
     holds them. Compatible units are converted back to the product's stored
     unit before pricing or submission, so every stock path uses one balance. */
  const [saleLines, setSaleLines] = useState<
    Array<{
      id: string;
      variantId: string;
      quantity: string;
      unit: string;
      /* Negotiated line amount in BDT ("customer gave 45 for the 50 kg of
         alu") — undefined means the catalog price applies. */
      amount?: string;
    }>
  >(() =>
    /* A fresh sale reopens the saved draft, so an accidental close or a
       refresh loses nothing. Variants that vanished since drop out. */
    workflow === "sale"
      ? initialSaleLines.flatMap((line) =>
          inventory.some((item) => item.id === line.variantId)
            ? [
                {
                  id: crypto.randomUUID(),
                  variantId: line.variantId,
                  quantity: line.quantity,
                  unit: line.unit,
                  ...(line.amount !== undefined ? { amount: line.amount } : {}),
                },
              ]
            : [],
        )
      : [],
  );
  const saleBaseQuantity = (
    line: { quantity: string; unit: string },
    item: InventoryItem,
  ) => {
    const raw = Number(line.quantity);
    if (!Number.isFinite(raw) || raw <= 0) return 0;
    return convertQuantity(raw, line.unit, item.unitName);
  };
  const saleLineAmount = (
    line: { quantity: string; unit: string; amount?: string },
    item: InventoryItem,
  ) => {
    if (line.amount !== undefined && line.amount !== "") {
      const custom = Number(line.amount);
      if (Number.isFinite(custom) && custom >= 0) return custom;
    }
    const quantity = saleBaseQuantity(line, item);
    return quantity > 0 ? item.price * quantity : 0;
  };
  const saleTotal = saleLines.reduce((sum, line) => {
    const item = inventory.find((row) => row.id === line.variantId);
    return item ? sum + saleLineAmount(line, item) : sum;
  }, 0);
  /* The most a line may hold, in the line's ENTRY unit — available stock
     is tracked in the variant's base unit. Selling what the shelf does not
     have only creates a correction later, so every quantity path (typed,
     stepped, scanned, phone-sent) stops here. Infinity when the units
     cannot convert, which the pickers never produce. */
  const saleQuantityCap = (unit: string, item: InventoryItem) => {
    const available = Math.max(0, Number(item.available) || 0);
    try {
      return convertQuantity(available, item.unitName, unit);
    } catch {
      return Number.POSITIVE_INFINITY;
    }
  };
  const addSaleItem = (variantId: string) => {
    setSaleLines((current) => {
      const existing = current.find((line) => line.variantId === variantId);
      const item = saleInventory.find((row) => row.id === variantId);
      if (!item) return current;
      if (existing) {
        return current.map((line) => {
          if (line.variantId !== variantId) return line;
          const previous = Number(line.quantity) || 0;
          /* One more base unit, expressed in the line's entry unit —
             clamped to stock. A draft already above stock keeps its value
             but cannot grow. */
          const next = Math.min(
            previous + convertQuantity(1, item.unitName, line.unit),
            Math.max(saleQuantityCap(line.unit, item), previous),
          );
          if (next <= previous) return line;
          return { ...line, quantity: String(next) };
        });
      }
      const unit = normalizeSaleUnit(item.unitName) || item.unitName || "piece";
      const cap = saleQuantityCap(unit, item);
      /* Nothing on the shelf: no line. Less than one unit: start with what
         is actually there (0.5 kg, not a full kilogram). */
      if (cap <= 0) return current;
      return [
        ...current,
        {
          id: crypto.randomUUID(),
          variantId,
          quantity: String(Math.min(1, cap)),
          unit,
        },
      ];
    });
  };
  /* Runs every render, guarded by the nonce: the parent may hand the scan
     over in the same update that opens this dialog, and a deps array around
     an unmemoized addSaleItem would either miss it or loop. */
  const saleScanSeen = useRef(0);
  /* Mirror the open sale to the phone app. Runs every render — cheap — and
     the parent debounces and skips unchanged snapshots before writing. */
  useEffect(() => {
    if (workflow !== "sale" || !onSaleCartChange) return;
    onSaleCartChange({
      lines: saleLines.flatMap((line) => {
        const item = inventory.find((row) => row.id === line.variantId);
        if (!item) return [];
        return [
          {
            variantId: line.variantId,
            label: `${item.product} · ${item.variant}`,
            quantity: `${line.quantity} ${line.unit}`,
            amount: saleLineAmount(line, item),
            rawQuantity: line.quantity,
            unit: line.unit,
            sku: item.sku,
            image: item.imageUrl,
            ...(line.amount !== undefined && line.amount !== ""
              ? { customAmount: line.amount }
              : {}),
          },
        ];
      }),
      total: saleTotal,
    });
  });
  /* Deliberately no close-on-unmount: the published cart is the auto-saved
     draft, and closing the dialog must leave it in live_carts. Only a
     submitted sale clears it (the parent does that explicitly). */
  /* Stepping to zero removes the line, so “−” doubles as a gentle delete.
     Gram mode steps by 100 g — one step of 1 g would be pointless. Keyed
     by variant, which is unique per cart, so the phone's ops and the
     on-screen buttons drive the exact same code. */
  const stepSaleQuantity = (variantId: string, delta: number) => {
    setSaleLines((current) =>
      current.flatMap((line) => {
        if (line.variantId !== variantId) return [line];
        const item = inventory.find((row) => row.id === line.variantId);
        const baseUnit = normalizeSaleUnit(item?.unitName) || item?.unitName || line.unit;
        const step =
          line.unit !== baseUnit && (line.unit === "g" || line.unit === "ml")
            ? 100
            : 1;
        const previous = Number(line.quantity) || 0;
        let next = previous + delta * step;
        /* Growth stops at available stock; an over-stock draft keeps its
           value but cannot climb further. */
        if (delta > 0 && item) {
          next = Math.min(next, Math.max(saleQuantityCap(line.unit, item), previous));
        }
        if (next <= 0) return [];
        return [{ ...line, quantity: String(next) }];
      }),
    );
  };
  /* Switching units re-expresses the same physical amount, so the price never
     changes while staff move between kg/g, ltr/ml, or piece/dozen. The
     family check matters for phone-sent units — the on-screen select only
     ever offers compatible ones. */
  const switchSaleUnit = (variantId: string, nextUnit: string) => {
    setSaleLines((current) =>
      current.map((line) => {
        if (line.variantId !== variantId || line.unit === nextUnit) return line;
        const item = inventory.find((row) => row.id === line.variantId);
        const baseUnit =
          normalizeSaleUnit(item?.unitName) || item?.unitName || line.unit;
        if (!quantityUnitsFor(baseUnit).includes(nextUnit)) return line;
        return {
          ...line,
          unit: nextUnit,
          quantity: convertQuantityInput(line.quantity, line.unit, nextUnit),
        };
      }),
    );
  };
  const removeSaleLine = (variantId: string) => {
    setSaleLines((current) =>
      current.filter((line) => line.variantId !== variantId),
    );
  };
  /* Absolute quantity from the phone's number pad, in the line's entry
     unit. Rounded to the numeric(14,3) the database stores, like every
     other quantity path. */
  const setSaleQuantity = (variantId: string, quantity: number) => {
    const rounded = Math.round((quantity + Number.EPSILON) * 1_000) / 1_000;
    if (rounded <= 0) return;
    setSaleLines((current) =>
      current.map((line) => {
        if (line.variantId !== variantId) return line;
        const item = inventory.find((row) => row.id === line.variantId);
        /* An exact quantity may shrink freely but never exceed stock. */
        const capped = item
          ? Math.min(rounded, saleQuantityCap(line.unit, item))
          : rounded;
        if (capped <= 0) return line;
        return { ...line, quantity: String(capped) };
      }),
    );
  };
  /* Negotiated line total from the phone; null hands the line back to the
     catalog price — the same meaning as blanking the amount field here. */
  const setSaleAmount = (variantId: string, amount: number | null) => {
    setSaleLines((current) =>
      current.map((line) =>
        line.variantId === variantId
          ? {
              ...line,
              amount:
                amount === null
                  ? undefined
                  : String(Math.round(amount * 100) / 100),
            }
          : line,
      ),
    );
  };
  /* Runs every render, guarded by the nonce — see saleScanSeen above. Ops
     arrive from scans and from the phone's cart controls alike. */
  useEffect(() => {
    if (!saleScan || workflow !== "sale") return;
    if (saleScan.nonce === saleScanSeen.current) return;
    saleScanSeen.current = saleScan.nonce;
    saleScan.ops.forEach((op) => {
      if (op.op === "add") addSaleItem(op.variantId);
      else if (op.op === "step") stepSaleQuantity(op.variantId, op.delta);
      else if (op.op === "unit") switchSaleUnit(op.variantId, op.unit);
      else if (op.op === "set") setSaleQuantity(op.variantId, op.quantity);
      else if (op.op === "amount") setSaleAmount(op.variantId, op.amount);
      else removeSaleLine(op.variantId);
    });
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || processing) return;
      /* The confirmation is the innermost overlay, so it answers Escape first —
         otherwise the key closed the whole counter straight through the one
         check that stands before a sale is recorded. */
      if (saleConfirmOpen) {
        setSaleConfirmOpen(false);
        return;
      }
      if (discardConfirmOpen) {
        setDiscardConfirmOpen(false);
        return;
      }
      requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestClose, processing, saleConfirmOpen, discardConfirmOpen]);

  const addPurchaseOrderLine = (variantId?: string) => {
    const used = new Set(purchaseOrderLines.map((line) => line.variantId));
    const nextItem = variantId
      ? inventory.find((item) => item.id === variantId)
      : (inventory.find((item) => !used.has(item.id)) ?? inventory[0]);
    if (!nextItem) return;
    setPurchaseOrderLines((current) => {
      /* Clicking an already-added product bumps its quantity, cart-style. */
      const existing = current.find((line) => line.variantId === nextItem.id);
      if (existing) {
        return current.map((line) =>
          line.id === existing.id
            ? {
                ...line,
                quantity: String((Number.parseFloat(line.quantity) || 0) + 1),
              }
            : line,
        );
      }
      return [
        ...current,
        {
          id: crypto.randomUUID(),
          variantId: nextItem.id,
          quantity: "1",
          unit: normalizeSaleUnit(nextItem.unitName) || nextItem.unitName || "piece",
          unitCost: String(nextItem.unitCost),
        },
      ];
    });
  };

  const submitLabel = (() => {
    if (processing) return "…";
    if (workflow === "purchase_order") return purchaseOrder ? "Save draft" : "Save as draft";
    if (workflow === "sale") return "Confirm";
    if (workflow === "product") return "Add product";
    if (workflow === "product_edit" || workflow === "variant_edit" || workflow === "supplier_edit") return "Save changes";
    if (workflow === "variant_add") return "Add variant";
    if (workflow === "supplier") return "Add vendor";
    if (workflow === "category") return categoryEdit ? "Save category" : "Add category";
    if (workflow === "customer") return "Save customer";
    if (workflow === "customer_edit") return "Save changes";
    if (workflow === "receive") return "Receive stock";
    if (workflow === "po_receive") return "Post receipt";
    if (workflow === "adjust") return "Apply adjustment";
    if (workflow === "damage") return "Record damage";
    if (workflow === "dispose") return "Record disposal";
    return "Record return";
  })();

  return (
    <div className="admin-modal-layer">
      <button className="admin-modal-backdrop" type="button" onClick={requestClose} aria-label="Close action" />
      <div
        className={`admin-modal workflow-modal${
          workflow === "purchase_order"
            ? " workflow-modal-xl"
            : workflow === "sale"
              ? " workflow-modal-sale"
              : ["product", "product_edit", "variant_add", "supplier", "supplier_edit", "customer", "customer_edit", "receive", "adjust", "damage", "dispose", "return", "po_receive"].includes(workflow)
                ? " workflow-modal-lg"
                : ""
        }${workflow === "product" ? " workflow-modal-product" : ""}${workflow === "product_edit" ? " workflow-modal-product-edit" : ""}${workflow === "supplier" || workflow === "supplier_edit" ? " workflow-modal-supplier" : ""}${["category", "variant_add", "variant_edit", "customer", "customer_edit", "po_receive", "adjust", "damage", "dispose", "return"].includes(workflow) ? " workflow-modal-compact" : ""}${workflow === "receive" ? " workflow-modal-receive" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="action-title"
      >
        <button className="modal-close" type="button" onClick={requestClose} aria-label="Close action"><X size={20} /></button>
        <div className="modal-heading">
          <span className="modal-icon" aria-hidden="true">
            {workflow === "supplier" || workflow === "supplier_edit"
              ? <Truck size={20} />
                : workflow === "purchase_order"
                  ? <Truck size={20} />
                  : workflow === "customer" || workflow === "customer_edit"
                    ? <UserRound size={20} />
                    : workflow === "sale"
                      ? <ShoppingCart size={20} />
                      : workflow === "product" || workflow === "product_edit" || workflow === "variant_edit" || workflow === "variant_add"
                        ? <Barcode size={20} />
                        : workflow === "damage" || workflow === "dispose"
                          ? <AlertTriangle size={20} />
                          : <PackagePlus size={20} />}
          </span>
          <div className="modal-heading-text">
            <h2 id="action-title">
              {workflow === "purchase_order" && purchaseOrder
                ? "Edit order"
                : copy.title}
            </h2>
          </div>
        </div>
        <form
          ref={saleFormRef}
          noValidate={isProductWorkflow}
          onInput={
            isProductWorkflow
              ? (event) => {
                  setProductFormDirty(true);
                  if (validationIssues.length > 0) {
                    const next = collectFormIssues(event.currentTarget);
                    setValidationIssues(next);
                  }
                }
              : undefined
          }
          onChange={isProductWorkflow ? () => setProductFormDirty(true) : undefined}
          onSubmit={(event) => {
            if (workflow === "sale" && !saleConfirmedRef.current) {
              event.preventDefault();
              setSaleConfirmOpen(true);
              return;
            }
            if (isProductWorkflow) {
              const form = event.currentTarget;
              if (!form.checkValidity()) {
                event.preventDefault();
                setValidationIssues(collectFormIssues(form));
                setValidationFocusNonce((nonce) => nonce + 1);
                return;
              }
              collectFormIssues(form);
              setValidationIssues([]);
            }
            saleConfirmedRef.current = false;
            onSubmit(event);
          }}
        >
          {discardConfirmOpen ? (
            <div
              className="sale-confirm-layer"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="discard-confirm-title"
            >
              <button
                type="button"
                className="admin-modal-backdrop"
                aria-label="Keep editing"
                onClick={() => setDiscardConfirmOpen(false)}
              />
              <div className="sale-confirm-box">
                <strong id="discard-confirm-title">Discard unsaved changes?</strong>
                <p>This product has not been added yet. Closing now loses what you typed.</p>
                <div className="sale-confirm-actions">
                  <button type="button" autoFocus onClick={() => setDiscardConfirmOpen(false)}>
                    Keep editing
                  </button>
                  <button
                    type="button"
                    className="sale-confirm-yes"
                    onClick={() => {
                      setDiscardConfirmOpen(false);
                      onClose();
                    }}
                  >
                    Discard
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          {saleConfirmOpen ? (
            <div
              className="sale-confirm-layer"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="sale-confirm-title"
            >
              <button
                type="button"
                className="admin-modal-backdrop"
                aria-label="Cancel this sale check"
                onClick={() => setSaleConfirmOpen(false)}
              />
              <div className="sale-confirm-box">
                <strong id="sale-confirm-title">Complete this sale?</strong>
                <p>
                  {saleLines.length} {saleLines.length === 1 ? "item" : "items"} ·{" "}
                  {saleTotal > 0 ? money(saleTotal) : "—"}
                </p>
                <div className="sale-confirm-actions">
                  <button type="button" onClick={() => setSaleConfirmOpen(false)}>
                    No
                  </button>
                  <button
                    type="button"
                    className="sale-confirm-yes"
                    autoFocus
                    onClick={() => {
                      saleConfirmedRef.current = true;
                      setSaleConfirmOpen(false);
                      saleFormRef.current?.requestSubmit();
                    }}
                  >
                    Yes, complete
                  </button>
                </div>
              </div>
            </div>
          ) : null}
          <div className="workflow-form-body" ref={isProductWorkflow ? productBodyRef : undefined}>
          {isProductWorkflow && productSectionChips.length > 1 ? (
            <nav className="form-section-chips" aria-label="Jump to section">
              {productSectionChips.map((label) => (
                <button key={label} type="button" onClick={() => scrollToProductSection(label)}>
                  {label}
                </button>
              ))}
            </nav>
          ) : null}
          {isProductWorkflow && validationIssues.length > 0 ? (
            <div
              className="form-validation-summary"
              role="alert"
              tabIndex={-1}
              ref={validationSummaryRef}
            >
              <strong>
                {validationIssues.length === 1
                  ? "1 field needs attention before the product can be added"
                  : `${validationIssues.length} fields need attention before the product can be added`}
              </strong>
              <ul>
                {validationIssues.map((issue) => (
                  <li key={issue.key}>
                    <button type="button" onClick={() => focusFormIssue(issue)}>
                      <span>{issue.label}</span>
                      <em>{issue.message}</em>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
          {workflow === "category" ? (
            <section className="form-section">
              <div className="form-section-head">
                <h3>Category</h3>
                <p>
                  {categoryEdit
                    ? `Renaming “${categoryEdit.name}” updates every product that uses it.`
                    : "Shows on the website once a published product uses it."}
                </p>
              </div>
              <div className="form-grid form-grid-2">
                <label className="form-span-2">
                  <span className="field-label">
                    {categoryEdit ? "New name" : "Name"} <em>*</em>
                  </span>
                  <input
                    name="name"
                    key={categoryEdit?.id ?? "new-category"}
                    defaultValue={categoryEdit?.name ?? ""}
                    placeholder="e.g. Snacks"
                    autoFocus
                    required
                  />
                </label>
              </div>
              {categoryEdit ? (
                <input type="hidden" name="categoryId" value={categoryEdit.id} />
              ) : null}
              {categoryEdit ? (() => {
                const usedBy = inventory.filter(
                  (item) => item.categoryId === categoryEdit.id,
                ).length;
                return (
                  <button
                    type="button"
                    className="hero-danger"
                    style={{ marginTop: 8, display: "inline-flex", alignItems: "center", gap: 6 }}
                    disabled={usedBy > 0}
                    title={
                      usedBy > 0
                        ? `${usedBy} product${usedBy === 1 ? "" : "s"} still use this category — move them first.`
                        : undefined
                    }
                    onClick={() => {
                      onDeleteCategory(categoryEdit);
                      setCategoryEdit(null);
                    }}
                  >
                    <Trash2 size={14} />
                    {usedBy > 0
                      ? `In use by ${usedBy} product${usedBy === 1 ? "" : "s"}`
                      : `Delete “${categoryEdit.name}”`}
                  </button>
                );
              })() : null}
              {categoryOptions.length ? (
                <div className="category-manage-list">
                  <span>Existing categories — pick one to edit it</span>
                  <div>
                    {categoryOptions.map((option) => (
                      <button
                        type="button"
                        key={option.id}
                        className={categoryEdit?.id === option.id ? "active" : ""}
                        onClick={() =>
                          setCategoryEdit(
                            categoryEdit?.id === option.id ? null : option,
                          )
                        }
                      >
                        {option.name}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}
            </section>
          ) : null}

          {workflow === "product" ? (
            <>
              <section className="form-section">
                <div className="form-section-head">
                  <h3>Basics</h3>
                  <p>What customers see on the storefront.</p>
                </div>
                <div className="form-grid form-grid-2">
                  <label className="form-span-2">
                    <span className="field-label">Product name <em>*</em></span>
                    <input
                      name="productName"
                      placeholder="e.g. Soybean Oil"
                      autoFocus
                      required
                      onChange={(event) => applyProductName(event.target.value)}
                    />
                  </label>
                  <ProductClassificationFields
                    suppliers={suppliers}
                    categories={categoryOptions}
                    brands={dialogBrandSuggestions}
                    brandChoice={brandChoice}
                    supplierChoice={supplierChoice}
                    categoryChoice={categoryChoice}
                    groupValue=""
                    showGroup={true}
                    onBrandChange={setBrandChoice}
                    onSupplierChange={setSupplierChoice}
                    onCategoryChange={setCategoryChoice}
                  />
                </div>
                {/* The same two switches Edit product carries, so a product can
                    be featured as it is created rather than in a second pass.
                    A new product goes live by default because that is what
                    create_catalog_item already does. */}
                <div className="placement-toggles">
                  <label className="placement-toggle">
                    <input type="checkbox" name="published" defaultChecked />
                    <span>
                      <strong>Show on the website</strong>
                      <small>Uncheck to add it now and publish it later.</small>
                    </span>
                  </label>
                  <label className="placement-toggle">
                    <input type="checkbox" name="featured" />
                    <span>
                      <strong>Featured — also fills Hot products</strong>
                      <small>
                        Adds a Featured badge and puts it on the Hot products
                        page.
                      </small>
                    </span>
                  </label>
                </div>
                {/* Last row of the card, right above the full-width section it
                    reveals, so the control sits next to what it controls. */}
                <button
                  type="button"
                  className={`form-disclosure-toggle${showProductExtras ? " active" : ""}`}
                  onClick={() => setShowProductExtras((current) => !current)}
                  aria-expanded={showProductExtras}
                >
                  {showProductExtras ? "Hide extra details" : "Add group, SKU, barcode, compare price or photo"}
                  <ChevronDown size={15} aria-hidden="true" />
                </button>
              </section>
              {/* The copy Google and the shop's search read. Facts flow in from
                  the fields above as they are typed, so an auto-draft has the
                  brand and category to work from, not just the name. */}
              <ListingAssistantFields
                mode="create"
                initial={{ description: "", seoTitle: "", seoDescription: "", tags: [] }}
                facts={{
                  name: productNameDraft,
                  brand: brandChoice === newOptionValue ? undefined : brandChoice,
                  category: categoryOptions.find(
                    (option) =>
                      option.id === categoryChoice || option.name === categoryChoice,
                  )?.name,
                  unit: variantRows[0]?.unit,
                  variants: variantRows.map((row) => row.name),
                }}
              />
              <section className="form-section product-variants-section">
                <div className="form-section-head">
                  <h3>Variants</h3>
                  <p>
                    One row per size or pack you sell — 100 ML, 250 ML, 1 KG, a
                    dozen… Each has its own price, SKU, and barcode.
                  </p>
                </div>
                {variantRows.map((row, index) => (
                  <div className="variant-row" key={row.id}>
                    <div className="form-grid form-grid-2">
                      <label>
                        <span className="field-label">Variant <em>*</em></span>
                        <input
                          name="variantName"
                          placeholder="e.g. 250 ML or 1 KG"
                          value={row.name}
                          required
                          onChange={(event) => updateVariantRow(row.id, { name: event.target.value })}
                        />
                      </label>
                      <label>
                        <span className="field-label">Sold as</span>
                        <select
                          name="variantUnit"
                          value={row.unit}
                          onChange={(event) => {
                            const unit = event.target.value;
                            updateVariantRow(row.id, { unit, stockUnit: unit });
                          }}
                        >
                          {productUnitOptions.map((unit) => (
                            <option value={unit} key={unit}>{productUnitLabels[unit] ?? unit}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        <span className="field-label">Buy price <span className="field-optional">cost</span></span>
                        <div className="field-affix">
                          <span>৳</span>
                          <input
                            name="variantBuy"
                            type="number"
                            min="0"
                            step="0.01"
                            placeholder="What you pay"
                            value={row.buy}
                            onChange={(event) => updateVariantRow(row.id, { buy: event.target.value })}
                          />
                        </div>
                      </label>
                      <label>
                        <span className="field-label">Sell price <em>*</em></span>
                        <div className="field-affix">
                          <span>৳</span>
                          <input
                            name="variantPrice"
                            type="number"
                            min="0"
                            step="0.01"
                            value={row.price}
                            required
                            onChange={(event) => updateVariantRow(row.id, { price: event.target.value })}
                          />
                        </div>
                      </label>
                      <label>
                        <span className="field-label">
                          Stock <span className="field-optional">{quantityUnitLabel(row.unit)} on hand</span>
                        </span>
                        <input
                          name="variantStock"
                          type="number"
                          min="0"
                          step="any"
                          placeholder="0"
                          value={row.stock}
                          onChange={(event) => updateVariantRow(row.id, { stock: event.target.value })}
                        />
                      </label>
                      {index === 0 ? (
                        <label>
                          <span className="field-label">Reorder at <em>*</em></span>
                          <input name="reorderPoint" type="number" min="0" step="1" defaultValue="10" required />
                        </label>
                      ) : null}
                      <PricingProfitHint buy={row.buy} sell={row.price} />
                      {!showProductExtras ? (
                        <>
                          <input type="hidden" name="variantCompareAt" value={row.compareAt} />
                          <input type="hidden" name="variantSku" value={row.sku} />
                          <input type="hidden" name="variantBarcode" value={row.barcode} />
                        </>
                      ) : null}
                    </div>
                    {variantRows.length > 1 ? (
                      <button
                        type="button"
                        className="variant-row-remove"
                        aria-label={`Remove variant ${row.name || index + 1}`}
                        onClick={() =>
                          setVariantRows((current) =>
                            current.filter((currentRow) => currentRow.id !== row.id),
                          )
                        }
                      >
                        <Trash2 size={14} /> Remove
                      </button>
                    ) : null}
                  </div>
                ))}
                <button
                  className="add-purchase-order-line"
                  type="button"
                  onClick={addVariantRow}
                >
                  <Plus size={15} /> Add another variant
                </button>
              </section>
              {showProductExtras ? <section className="form-section progressive-field product-photo-section">
                <div className="form-section-head">
                  <h3>Extra details</h3>
                  <p>Compare-at price, SKU, and barcode for each variant, plus the product photo.</p>
                </div>
                {variantRows.map((row, index) => (
                  <div className="form-grid form-grid-2" key={row.id}>
                    {variantRows.length > 1 ? (
                      <strong className="form-span-2 variant-extras-name">
                        {row.name || `Variant ${index + 1}`}
                      </strong>
                    ) : null}
                    <label>
                      <span className="field-label">Compare-at <span className="field-optional">optional</span></span>
                      <div className="field-affix">
                        <span>৳</span>
                        <input
                          name="variantCompareAt"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Was price"
                          value={row.compareAt}
                          onChange={(event) => updateVariantRow(row.id, { compareAt: event.target.value })}
                        />
                      </div>
                    </label>
                    <label>
                      <span className="field-label">SKU</span>
                      <input
                        name="variantSku"
                        placeholder="Auto-generated"
                        value={row.sku}
                        onChange={(event) =>
                          updateVariantRow(row.id, {
                            sku: event.target.value,
                            skuEdited: event.target.value.trim() !== "",
                          })
                        }
                      />
                    </label>
                    <label>
                      <span className="field-label">Barcode <span className="field-optional">optional</span></span>
                      <input
                        name="variantBarcode"
                        placeholder="Scan or paste"
                        value={row.barcode}
                        onChange={(event) => updateVariantRow(row.id, { barcode: event.target.value })}
                      />
                    </label>
                    {/* Vendor is per VARIANT — supplier_products is unique on
                        (supplier_id, variant_id) — so it belongs on the row,
                        not in the product-scope block above, where one answer
                        could not be right for a product whose sizes come from
                        different suppliers. A plain select rather than the
                        combobox used elsewhere: this repeats once per row, and
                        "+ Add new vendor" from six rows at once is a mess.
                        Inactive vendors stay listed so a row already pointing
                        at one can show it instead of silently reading as
                        "No vendor" and being unlinked on save. */}
                    <label>
                      <span className="field-label">Vendor <span className="field-optional">optional</span></span>
                      <select
                        name="variantSupplier"
                        value={row.supplierId}
                        onChange={(event) =>
                          updateVariantRow(row.id, { supplierId: event.target.value })
                        }
                      >
                        <option value="">No vendor</option>
                        {suppliers.some((supplier) => supplier.id === row.supplierId) ||
                        !row.supplierId ? null : (
                          <option value={row.supplierId}>
                            {inventory.find((entry) => entry.id === row.id)?.supplierName ||
                              "Current vendor"}
                          </option>
                        )}
                        {suppliers.map((supplier) => (
                          <option value={supplier.id} key={supplier.id}>
                            {supplier.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                ))}
                <div className="form-grid form-grid-2">
                  <label>
                    <span className="field-label">Upload photo <span className="field-optional">optional</span></span>
                    <input name="imageFile" type="file" accept="image/jpeg,image/png,image/webp" />
                  </label>
                </div>
              </section> : null}
            </>
          ) : null}

          {workflow === "variant_add" && editItem ? (
            <section className="form-section">
              <div className="form-section-head">
                <h3>{editItem.product}</h3>
                <p>
                  Add another size or pack of this product. It shares the
                  product page, photo, and category.
                </p>
              </div>
              <div className="form-grid form-grid-2">
                <label>
                  <span className="field-label">Variant <em>*</em></span>
                  <input
                    name="variantName"
                    placeholder="e.g. 250 ML or 1 KG"
                    value={variantRows[0]?.name ?? ""}
                    autoFocus
                    required
                    onChange={(event) =>
                      updateVariantRow(variantRows[0]?.id ?? "", { name: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span className="field-label">Sold as</span>
                  <select
                    name="variantUnit"
                    value={variantRows[0]?.unit ?? "kg"}
                    onChange={(event) => {
                      const row = variantRows[0];
                      if (!row) return;
                      const unit = event.target.value;
                      updateVariantRow(row.id, { unit, stockUnit: unit });
                    }}
                  >
                    {productUnitOptions.map((unit) => (
                      <option value={unit} key={unit}>{productUnitLabels[unit] ?? unit}</option>
                    ))}
                  </select>
                </label>
                <label>
                  <span className="field-label">Buy price <span className="field-optional">cost</span></span>
                  <div className="field-affix">
                    <span>৳</span>
                    <input
                      name="variantBuy"
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="What you pay"
                      value={variantRows[0]?.buy ?? ""}
                      onChange={(event) =>
                        updateVariantRow(variantRows[0]?.id ?? "", { buy: event.target.value })
                      }
                    />
                  </div>
                </label>
                <label>
                  <span className="field-label">Sell price <em>*</em></span>
                  <div className="field-affix">
                    <span>৳</span>
                    <input
                      name="variantPrice"
                      type="number"
                      min="0"
                      step="0.01"
                      value={variantRows[0]?.price ?? ""}
                      required
                      onChange={(event) =>
                        updateVariantRow(variantRows[0]?.id ?? "", { price: event.target.value })
                      }
                    />
                  </div>
                </label>
                <label>
                  <span className="field-label">
                    Stock <span className="field-optional">{quantityUnitLabel(variantRows[0]?.unit ?? "kg")} on hand</span>
                  </span>
                  <input
                    name="variantStock"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0"
                    value={variantRows[0]?.stock ?? ""}
                    onChange={(event) =>
                      updateVariantRow(variantRows[0]?.id ?? "", { stock: event.target.value })
                    }
                  />
                </label>
                <label>
                  <span className="field-label">Reorder at <em>*</em></span>
                  <input
                    name="reorderPoint"
                    type="number"
                    min="0"
                    step="1"
                    defaultValue={editItem.reorder || 10}
                    required
                  />
                </label>
                <PricingProfitHint
                  buy={variantRows[0]?.buy ?? ""}
                  sell={variantRows[0]?.price ?? ""}
                />
                {!showProductExtras ? (
                  <>
                    <input type="hidden" name="variantCompareAt" value={variantRows[0]?.compareAt ?? ""} />
                    <input type="hidden" name="variantSku" value={variantRows[0]?.sku ?? ""} />
                    <input type="hidden" name="variantBarcode" value={variantRows[0]?.barcode ?? ""} />
                  </>
                ) : null}
                {showProductExtras ? <label className="progressive-field">
                  <span className="field-label">Compare-at <span className="field-optional">optional</span></span>
                  <div className="field-affix">
                    <span>৳</span>
                    <input
                      name="variantCompareAt"
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Was price"
                      value={variantRows[0]?.compareAt ?? ""}
                      onChange={(event) =>
                        updateVariantRow(variantRows[0]?.id ?? "", { compareAt: event.target.value })
                      }
                    />
                  </div>
                </label> : null}
                {showProductExtras ? <label className="progressive-field">
                  <span className="field-label">SKU</span>
                  <input
                    name="variantSku"
                    placeholder="Auto-generated"
                    value={variantRows[0]?.sku ?? ""}
                    onChange={(event) =>
                      updateVariantRow(variantRows[0]?.id ?? "", {
                        sku: event.target.value,
                        skuEdited: event.target.value.trim() !== "",
                      })
                    }
                  />
                </label> : null}
                {showProductExtras ? <label className="progressive-field">
                  <span className="field-label">Barcode <span className="field-optional">optional</span></span>
                  <input
                    name="variantBarcode"
                    placeholder="Scan or paste"
                    value={variantRows[0]?.barcode ?? ""}
                    onChange={(event) =>
                      updateVariantRow(variantRows[0]?.id ?? "", { barcode: event.target.value })
                    }
                  />
                </label> : null}
              </div>
              <button
                type="button"
                className={`form-disclosure-toggle${showProductExtras ? " active" : ""}`}
                onClick={() => setShowProductExtras((current) => !current)}
                aria-expanded={showProductExtras}
              >
                {showProductExtras ? "Hide extra details" : "Add compare price, SKU or barcode"}
                <ChevronDown size={15} aria-hidden="true" />
              </button>
            </section>
          ) : null}

          {workflow === "product_edit" && editItem ? (
            <section className="form-section product-edit-basics">
              <div className="form-section-head">
                <h3>Product details</h3>
                <p>
                  {editVariantCount > 1
                    ? `Shared across all ${editVariantCount} variants.`
                    : "Name, brand, category, group, and photo."}
                </p>
              </div>
              <div className="form-grid form-grid-2">
                <label className="form-span-2">
                  <span className="field-label">Product name <em>*</em></span>
                  <input
                    name="productName"
                    defaultValue={editItem.product}
                    autoFocus
                    required
                  />
                  {editVariantCount > 1 ? (
                    <small className="field-hint">
                      Renames all {editVariantCount} variants together. To rename
                      one size or pack, use Edit variant on its row.
                    </small>
                  ) : null}
                </label>
                <ProductClassificationFields
                  suppliers={suppliers}
                  categories={categoryOptions}
                  brands={dialogBrandSuggestions}
                  brandChoice={brandChoice}
                  supplierChoice={supplierChoice}
                  categoryChoice={categoryChoice}
                  groupValue={editItem.group}
                  showGroup
                  showSupplier={false}
                  onBrandChange={setBrandChoice}
                  onSupplierChange={setSupplierChoice}
                  onCategoryChange={setCategoryChoice}
                />
                <div className="form-span-2 product-photo-field">
                  {editItem.imageUrl ? (
                    <img src={editItem.imageUrl} alt="Current product photo" />
                  ) : (
                    <span className="photo-placeholder">{editItem.product.slice(0, 1)}</span>
                  )}
                  <label>
                    <span className="field-label">Upload new photo <span className="field-optional">optional</span></span>
                    <input name="imageFile" type="file" accept="image/jpeg,image/png,image/webp" />
                  </label>
                </div>
                {/* The saved photo rides along hidden so an edit without a new
                    upload keeps the current image. */}
                <input type="hidden" name="imageUrl" value={editItem.imageUrl} />
              </div>
            </section>
          ) : null}

          {workflow === "product_edit" && editItem ? (
            <ListingAssistantFields
              mode="edit"
              initial={{
                description: editItem.description,
                seoTitle: editItem.seoTitle,
                seoDescription: editItem.seoDescription,
                tags: editItem.tags,
              }}
              facts={{
                name: editItem.product,
                brand: editItem.brand || undefined,
                category:
                  editItem.category === "Uncategorised"
                    ? undefined
                    : editItem.category,
                unit: editItem.unitName,
                variants: variantRows.map((row) => row.name),
              }}
            />
          ) : null}

          {/* Where the product appears on the website. Both flags belong to the
              product rather than to one size, so they sit on this form and not
              on Edit variant. Deals is deliberately absent: that row is
              computed from each variant's compare-at price, so it is earned by
              pricing rather than switched on here. */}
          {workflow === "product_edit" && editItem ? (
            <section className="form-section">
              <div className="form-section-head">
                <h3>Storefront placement</h3>
                <p>Where this product shows for shoppers.</p>
              </div>
              <div className="placement-toggles">
                <label className="placement-toggle">
                  <input
                    type="checkbox"
                    name="published"
                    defaultChecked={editItem.published}
                  />
                  <span>
                    <strong>Show on the website</strong>
                    <small>
                      Unchecked hides it from shoppers without losing its
                      history, stock, or past orders.
                    </small>
                  </span>
                </label>
                <label className="placement-toggle">
                  <input
                    type="checkbox"
                    name="featured"
                    defaultChecked={editItem.featured}
                  />
                  <span>
                    <strong>Featured — also fills Hot products</strong>
                    <small>
                      Puts a Featured badge on the product card. The Hot
                      products page is exactly this list, so featuring is how a
                      product gets onto it.
                    </small>
                  </span>
                </label>
              </div>
            </section>
          ) : null}

          {/* The same per-variant fields Add product has — pricing, unit,
              compare-at, barcode, reorder — one block per existing variant.
              SKU stays locked so open carts and orders keep their link, and
              stock is absent on purpose: stock moves only through the
              receive/adjust flows that write the movement ledger. */}
          {workflow === "product_edit" && editItem ? (
            <section className="form-section product-variants-section">
              <div className="form-section-head">
                <h3>{variantRows.length === 1 ? "Pricing & details" : "Variants"}</h3>
                <p>
                  Price, unit, barcode, and reorder point
                  {variantRows.length > 1 ? " for each size or pack." : "."}
                </p>
              </div>
              {variantRows.map((row, index) => (
                <div className="variant-row" key={row.id}>
                  <div className="form-grid form-grid-2">
                    {variantRows.length > 1 ? (
                      <strong className="form-span-2 variant-extras-name">
                        {row.name || `Variant ${index + 1}`}
                      </strong>
                    ) : null}
                    <input type="hidden" name="editVariantId" value={row.id} />
                    <label>
                      <span className="field-label">Variant <em>*</em></span>
                      <input
                        name="variantName"
                        placeholder="e.g. 250 ML or 1 KG"
                        value={row.name}
                        required
                        onChange={(event) => updateVariantRow(row.id, { name: event.target.value })}
                      />
                    </label>
                    <label>
                      <span className="field-label">Sold as</span>
                      <select
                        name="variantUnit"
                        value={row.unit}
                        onChange={(event) => updateVariantRow(row.id, { unit: event.target.value })}
                      >
                        {productUnitOptions.includes(
                          row.unit as (typeof productUnitOptions)[number],
                        ) || !row.unit ? null : <option>{row.unit}</option>}
                        {productUnitOptions.map((unit) => (
                          <option value={unit} key={unit}>{productUnitLabels[unit] ?? unit}</option>
                        ))}
                      </select>
                    </label>
                    <label>
                      <span className="field-label">Buy price <span className="field-optional">cost</span></span>
                      <div className="field-affix">
                        <span>৳</span>
                        <input
                          name="variantBuy"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="What you pay"
                          value={row.buy}
                          onChange={(event) => updateVariantRow(row.id, { buy: event.target.value })}
                        />
                      </div>
                    </label>
                    <label>
                      <span className="field-label">Sell price <em>*</em></span>
                      <div className="field-affix">
                        <span>৳</span>
                        <input
                          name="variantPrice"
                          type="number"
                          min="0"
                          step="0.01"
                          value={row.price}
                          required
                          onChange={(event) => updateVariantRow(row.id, { price: event.target.value })}
                        />
                      </div>
                    </label>
                    <label>
                      <span className="field-label">Compare-at <span className="field-optional">optional</span></span>
                      <div className="field-affix">
                        <span>৳</span>
                        <input
                          name="variantCompareAt"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Was price"
                          value={row.compareAt}
                          onChange={(event) => updateVariantRow(row.id, { compareAt: event.target.value })}
                        />
                      </div>
                    </label>
                    <label>
                      <span className="field-label">Reorder at <em>*</em></span>
                      <input
                        name="variantReorder"
                        type="number"
                        min="0"
                        step="1"
                        value={row.reorder}
                        required
                        onChange={(event) => updateVariantRow(row.id, { reorder: event.target.value })}
                      />
                    </label>
                    <label>
                      <span className="field-label">SKU</span>
                      <input value={row.sku} readOnly disabled title="Locked so open carts and orders stay linked." />
                    </label>
                    <label>
                      <span className="field-label">Barcode <span className="field-optional">optional</span></span>
                      <input
                        name="variantBarcode"
                        placeholder="Scan or paste"
                        value={row.barcode}
                        onChange={(event) => updateVariantRow(row.id, { barcode: event.target.value })}
                      />
                    </label>
                    <PricingProfitHint buy={row.buy} sell={row.price} />
                  </div>
                </div>
              ))}
            </section>
          ) : null}

          {workflow === "variant_edit" && editItem ? (
            <>
              <section className="form-section product-edit-basics">
                <div className="form-section-head">
                  <h3>{editItem.product}</h3>
                  <p>This size or pack only — the product name stays shared. SKU is locked so open carts and orders stay linked.</p>
                </div>
                <div className="form-grid form-grid-2">
                  <label>
                    <span className="field-label">Variant <em>*</em></span>
                    <input name="variantName" defaultValue={editItem.variant} autoFocus required />
                  </label>
                  <label>
                    <span className="field-label">SKU</span>
                    <input value={editItem.sku} readOnly disabled />
                  </label>
                  <label>
                    <span className="field-label">Vendor</span>
                    <SearchCombobox
                      name="supplierName"
                      value={supplierChoice}
                      onPick={(option) => setSupplierChoice(option.value)}
                      ariaLabel="Vendor"
                      placeholder="Search vendors…"
                      options={[
                        { value: "", label: "No vendor", pinned: true },
                        ...suppliers.map((supplier) => ({
                          value: supplier.name,
                          label: supplier.name,
                          hint:
                            [supplier.brand, supplier.group ? `Group ${supplier.group}` : ""]
                              .filter(Boolean)
                              .join(" · ") || undefined,
                          keywords: `${supplier.contact} ${supplier.phone}`,
                        })),
                        { value: newOptionValue, label: "+ Add new vendor", pinned: true },
                      ]}
                    />
                  </label>
                  {supplierChoice === newOptionValue ? (
                    <label className="progressive-field">
                      <span className="field-label">New vendor name <em>*</em></span>
                      <input name="newSupplierName" placeholder="Company or vendor name" required />
                    </label>
                  ) : null}
                </div>
              </section>
              <section className="form-section product-edit-pricing">
                <div className="form-section-head">
                  <h3>Pricing &amp; stock alerts</h3>
                </div>
                <div className="form-grid form-grid-2">
                  <EditPricingFields
                    key={editItem.id}
                    initialBuy={editItem.unitCost}
                    initialSell={editItem.price}
                  />
                  <label>
                    <span className="field-label">Compare-at <span className="field-optional">optional</span></span>
                    <div className="field-affix">
                      <span>৳</span>
                      <input name="compareAt" type="number" min="0" step="0.01" defaultValue={editItem.compareAt ?? ""} />
                    </div>
                  </label>
                  <label>
                    <span className="field-label">Unit</span>
                    <select name="unitName" defaultValue={editItem.unitName || "kg"}>
                      {productUnitOptions.includes(
                        editItem.unitName as (typeof productUnitOptions)[number],
                      ) || !editItem.unitName ? null : (
                        <option>{editItem.unitName}</option>
                      )}
                      {productUnitOptions.map((unit) => (
                        <option value={unit} key={unit}>{productUnitLabels[unit] ?? unit}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">Reorder at <em>*</em></span>
                    <input name="reorderPoint" type="number" min="0" step="1" defaultValue={editItem.reorder} required />
                  </label>
                </div>
              </section>
            </>
          ) : null}

          {workflow === "supplier" || workflow === "supplier_edit" ? (
            <>
              <section className="form-section supplier-contact-section">
                <div className="form-section-head">
                  <h3>Contact</h3>
                  <p>Only the vendor name is required — add the rest when you have it.</p>
                </div>
                <div className="form-grid form-grid-2">
                  <label className="form-span-2">
                    <span className="field-label">Vendor name <em>*</em></span>
                    <input
                      name="name"
                      defaultValue={editSupplier?.name ?? ""}
                      placeholder="Company or supplier name"
                      autoFocus
                      required
                    />
                  </label>
                  <label>
                    <span className="field-label">Brand <span className="field-optional">optional</span></span>
                    <input
                      name="vendorBrand"
                      defaultValue={editSupplier?.brand ?? ""}
                      placeholder="e.g. ACI, Fresh, Pran"
                    />
                  </label>
                  <label>
                    <span className="field-label">Group <span className="field-optional">optional</span></span>
                    <select name="vendorGroup" defaultValue={editSupplier?.group ?? ""}>
                      <option value="">No group</option>
                      {productGroupOptions.map((group) => (
                        <option value={group} key={group}>Group {group}</option>
                      ))}
                    </select>
                  </label>
                  <label>
                    <span className="field-label">Contact person <span className="field-optional">optional</span></span>
                    <input
                      name="contact"
                      defaultValue={editSupplier && editSupplier.contact !== "Not assigned" ? editSupplier.contact : ""}
                      placeholder="Full name"
                    />
                  </label>
                  <label>
                    <span className="field-label">Phone <span className="field-optional">optional</span></span>
                    <input
                      name="phone"
                      defaultValue={editSupplier && editSupplier.phone !== "—" ? editSupplier.phone : ""}
                      placeholder="01XXXXXXXXX"
                      inputMode="tel"
                    />
                  </label>
                  <label className="form-span-2">
                    <span className="field-label">Email <span className="field-optional">optional</span></span>
                    <input
                      name="email"
                      type="email"
                      defaultValue={editSupplier && editSupplier.email !== "—" ? editSupplier.email : ""}
                      placeholder="orders@supplier.com"
                    />
                  </label>
                  <label className="form-span-2">
                    <span className="field-label">Terms / lead time <span className="field-optional">optional</span></span>
                    <input
                      name="paymentTerms"
                      defaultValue={editSupplier && editSupplier.leadTime !== "Not set" ? editSupplier.leadTime : ""}
                      placeholder="e.g. Net 30 · 3–4 days"
                    />
                  </label>
                </div>
              </section>
              <section className="form-section supplier-picture-section">
                <div className="form-section-head">
                  <h3>Vendor picture</h3>
                  <p>The vendor&rsquo;s own photo or logo, shown on their card.</p>
                </div>
                <div className="form-grid form-grid-2">
                  <div className="form-span-2 product-photo-field">
                    {editSupplier?.logoUrl ? (
                      <img src={editSupplier.logoUrl} alt="Current vendor picture" />
                    ) : null}
                    <label>
                      <span className="field-label">Upload picture <span className="field-optional">optional</span></span>
                      <input name="logoFile" type="file" accept="image/jpeg,image/png,image/webp" />
                    </label>
                  </div>
                  {/* The saved picture rides along hidden so an edit without a
                      new upload keeps the current image. */}
                  <input type="hidden" name="logoUrl" value={editSupplier?.logoUrl ?? ""} />
                </div>
              </section>
              <section className="form-section supplier-brands-section">
                <div className="form-section-head">
                  <h3>Company / brand pictures</h3>
                  <p>
                    Pictures of the companies whose products this vendor
                    carries — shown as the brand strip on their card.
                  </p>
                </div>
                <div className="form-grid form-grid-2">
                  <label className="form-span-2">
                    <span className="field-label">Upload brand pictures <span className="field-optional">optional</span></span>
                    <input
                      name="brandImageFiles"
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      multiple
                    />
                    <small className="field-hint">
                      You can choose several at once; the file name becomes the
                      brand caption.
                    </small>
                  </label>
                  {/* Existing brand pictures ride along hidden; new uploads
                      append to them. */}
                  <input
                    type="hidden"
                    name="brandImages"
                    value={brandImagesToLines(editSupplier?.brandImages ?? [])}
                  />
                </div>
              </section>
            </>
          ) : null}

          {workflow === "customer" ? (
            <section className="form-section">
              <div className="form-section-head">
                <h3>Customer details</h3>
                <p>Name and phone are enough for walk-ins. Address helps with delivery later.</p>
              </div>
              <div className="form-grid form-grid-2">
                <label>
                  <span className="field-label">Full name <em>*</em></span>
                  <input name="fullName" placeholder="Customer name" autoFocus required />
                </label>
                <label>
                  <span className="field-label">Phone <em>*</em></span>
                  <input name="phone" placeholder="01XXXXXXXXX" inputMode="tel" required />
                </label>
                <label>
                  <span className="field-label">Photo <span className="field-optional">optional</span></span>
                  <input name="customerPhotoFile" type="file" accept="image/jpeg,image/png,image/webp" />
                </label>
                <label>
                  <span className="field-label">Email <span className="field-optional">optional</span></span>
                  <input name="email" type="email" placeholder="name@email.com" />
                </label>
                <label>
                  <span className="field-label">Address <span className="field-optional">optional</span></span>
                  <input name="addressLine1" placeholder="Street / area" />
                </label>
                <label>
                  <span className="field-label">City</span>
                  <input name="city" placeholder="Dhaka" defaultValue="Dhaka" />
                </label>
              </div>
            </section>
          ) : null}

          {workflow === "customer_edit" && editCustomer ? (
            <section className="form-section">
              <div className="form-section-head">
                <h3>Customer details</h3>
                <p>Changes apply to the record and its default delivery address.</p>
              </div>
              <div className="form-grid form-grid-2">
                <label>
                  <span className="field-label">Full name <em>*</em></span>
                  <input name="fullName" defaultValue={editCustomer.name} autoFocus required />
                </label>
                <label>
                  <span className="field-label">Phone <span className="field-optional">optional</span></span>
                  <input name="phone" defaultValue={editCustomer.phone ?? ""} placeholder="01XXXXXXXXX" inputMode="tel" />
                </label>
                <label>
                  <span className="field-label">Email <span className="field-optional">optional</span></span>
                  <input name="email" type="email" defaultValue={editCustomer.email ?? ""} placeholder="name@email.com" />
                </label>
                {canUploadCustomerPhoto ? (
                  <label>
                    <span className="field-label">
                      {editCustomer.photoUrl ? "Replace photo" : "Photo"}{" "}
                      <span className="field-optional">optional</span>
                    </span>
                    <span className="customer-edit-photo-row">
                      {editCustomer.photoUrl ? (
                        <img className="table-product-photo" src={editCustomer.photoUrl} alt="Current photo" />
                      ) : null}
                      <input name="customerPhotoFile" type="file" accept="image/jpeg,image/png,image/webp" />
                    </span>
                  </label>
                ) : null}
                <label>
                  <span className="field-label">Address <span className="field-optional">optional</span></span>
                  <input name="addressLine1" defaultValue={editCustomerAddress.line1} placeholder="Street / area" />
                </label>
                <label>
                  <span className="field-label">City</span>
                  <input name="city" defaultValue={editCustomerAddress.city || "Dhaka"} placeholder="Dhaka" />
                </label>
              </div>
            </section>
          ) : null}

          {workflow === "sale" ? (
            <div className="sale-pos">
              <div className="sale-pos-browser" aria-label="Find products">
                <ProductPicker
                  inventory={saleInventory}
                  name="saleBrowser"
                  requireAvailable
                  searchToShow
                  dropdown
                  onChange={(id) => addSaleItem(id)}
                  onCodeEnter={(code) => {
                    const match = matchInventoryCode(saleInventory, code);
                    if (!match || match.available <= 0) return false;
                    addSaleItem(match.id);
                    return true;
                  }}
                />

                <section className="sale-pos-customer" aria-label="Payment and customer">
                  <div className="sale-pos-foot-grid">
                    <label>
                      <span className="field-label">Pay</span>
                      <select
                        name="paymentMethod"
                        value={salePaymentMethod}
                        onChange={(event) => {
                          setSalePaymentMethod(event.target.value);
                          if (event.target.value === "due") setShowSaleCustomerDetails(true);
                        }}
                      >
                        <option value="cash_on_delivery">Cash</option>
                        <option value="bkash">bKash</option>
                        <option value="nagad">Nagad</option>
                        <option value="card">Card</option>
                        <option value="due">Due (pay later)</option>
                      </select>
                    </label>
                    <label>
                      <span className="field-label">Customer</span>
                      <SearchCombobox
                        name="customerName"
                        freeText
                        value={saleCustomerName}
                        onText={setSaleCustomerName}
                        onPick={pickSaleCustomer}
                        options={saleCustomerOptions}
                        placeholder="Walk-in"
                        ariaLabel="Customer"
                      />
                    </label>
                    {showSaleCustomerDetails ? <label className="progressive-field">
                      <span className="field-label">Phone</span>
                      <input name="phone" placeholder={salePaymentMethod === "due" ? "Required for due sale" : "Optional"} inputMode="tel" required={salePaymentMethod === "due"} value={saleCustomerPhone} onChange={(event) => setSaleCustomerPhone(event.target.value)} />
                    </label> : null}
                    {showSaleCustomerDetails ? <label className="progressive-field">
                      <span className="field-label">Email</span>
                      <input name="email" type="email" placeholder="Optional" value={saleCustomerEmail} onChange={(event) => setSaleCustomerEmail(event.target.value)} />
                    </label> : null}
                    {showSaleCustomerDetails && canUploadCustomerPhoto ? (
                      <label className="progressive-field">
                        <span className="field-label">
                          Customer photo <span className="field-optional">optional</span>
                        </span>
                        <input
                          name="saleCustomerPhotoFile"
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                        />
                      </label>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className={`sale-customer-toggle${showSaleCustomerDetails ? " active" : ""}`}
                    onClick={() => setShowSaleCustomerDetails((current) => !current)}
                    aria-expanded={showSaleCustomerDetails}
                    disabled={salePaymentMethod === "due"}
                  >
                    {salePaymentMethod === "due"
                      ? "Customer phone is required for due sales"
                      : showSaleCustomerDetails
                        ? "Hide contact fields"
                        : "Add customer contact"}
                    <ChevronDown size={14} aria-hidden="true" />
                  </button>
                </section>
              </div>

              <aside className="sale-pos-cart" aria-label="Added items">
                <div className="sale-pos-cart-head">
                  <strong>Added items</strong>
                  <small>
                    {saleLines.length} {saleLines.length === 1 ? "item" : "items"}
                  </small>
                </div>

                <div className="sale-pos-cart-lines">
                  {saleLines.map((line) => {
                    const item = inventory.find((row) => row.id === line.variantId);
                    if (!item) return null;
                    const baseUnit =
                      normalizeSaleUnit(item.unitName) || item.unitName || "piece";
                    const compatibleUnits = quantityUnitsFor(baseUnit);
                    const baseQuantity = saleBaseQuantity(line, item);
                    const hasCustomAmount =
                      line.amount !== undefined && line.amount !== "";
                    const effectiveAmount = saleLineAmount(line, item);
                    const quantityCap = saleQuantityCap(line.unit, item);
                    const atStockCap =
                      Number.isFinite(quantityCap) &&
                      (Number(line.quantity) || 0) >= quantityCap;
                    return (
                      <div className="sale-pos-line" key={line.id}>
                        <input type="hidden" name="saleVariantId" value={line.variantId} />
                        {/* The handler reads this, already converted to the
                            base unit — 500 g submits as 0.5. */}
                        <input type="hidden" name="saleQuantity" value={String(baseQuantity)} />
                        {/* Unit price only when the staff typed their own
                            amount; blank means charge the catalog price. */}
                        <input
                          type="hidden"
                          name="salePrice"
                          value={
                            hasCustomAmount && baseQuantity > 0
                              ? String(effectiveAmount / baseQuantity)
                              : ""
                          }
                        />
                        {item.imageUrl ? (
                          <img src={item.imageUrl} alt={item.product} loading="lazy" />
                        ) : (
                          <span className="sale-pos-glyph" aria-hidden="true">
                            {item.product.slice(0, 1)}
                          </span>
                        )}
                        <div className="sale-pos-line-info">
                          <strong>
                            {item.product} <small>· {item.variant}</small>
                          </strong>
                          <small>
                            {amountText(item.price)}/{item.unitName || "unit"} · {item.available} left
                            {line.unit !== baseUnit && baseQuantity > 0
                              ? ` · ${line.quantity} ${quantityUnitLabel(line.unit)} = ${baseQuantity} ${quantityUnitLabel(baseUnit)}`
                              : ""}
                            {hasCustomAmount ? " · custom amount" : ""}
                          </small>
                        </div>
                        <div className="sale-pos-qty">
                          <button type="button" aria-label={`Less ${item.product}`} onClick={() => stepSaleQuantity(line.variantId, -1)}>−</button>
                          <input
                            type="number"
                            min="0.001"
                            max={Number.isFinite(quantityCap) ? String(quantityCap) : undefined}
                            step="any"
                            value={line.quantity}
                            aria-label={`${item.product} quantity in ${quantityUnitLabel(line.unit)}`}
                            onChange={(event) => {
                              /* Free typing, but never past the stock
                                 ceiling — a typed 6 snaps to the 3 the
                                 shelf actually holds. */
                              const raw = event.target.value;
                              const typed = Number(raw);
                              const value =
                                Number.isFinite(typed) &&
                                Number.isFinite(quantityCap) &&
                                typed > quantityCap
                                  ? String(quantityCap)
                                  : raw;
                              setSaleLines((current) =>
                                current.map((currentLine) =>
                                  currentLine.id === line.id
                                    ? { ...currentLine, quantity: value }
                                    : currentLine,
                                ),
                              );
                            }}
                            required
                          />
                          <button
                            type="button"
                            aria-label={`More ${item.product}`}
                            title={
                              atStockCap
                                ? `Only ${item.available} left in stock`
                                : undefined
                            }
                            disabled={atStockCap}
                            onClick={() => stepSaleQuantity(line.variantId, 1)}
                          >+</button>
                          {compatibleUnits.length > 1 ? (
                            <select
                              className="sale-pos-unit"
                              value={line.unit}
                              aria-label={`${item.product} unit`}
                              onChange={(event) =>
                                switchSaleUnit(line.variantId, event.target.value)
                              }
                            >
                              {compatibleUnits.map((unit) => (
                                <option value={unit} key={unit}>{quantityUnitLabel(unit)}</option>
                              ))}
                            </select>
                          ) : null}
                        </div>
                        <div className="sale-pos-line-total">
                          <input
                            type="number"
                            className="sale-pos-amount"
                            min="0"
                            step="any"
                            inputMode="decimal"
                            aria-label={`${item.product} line amount in BDT`}
                            title="Amount the customer pays for this line"
                            value={
                              line.amount !== undefined
                                ? line.amount
                                : baseQuantity > 0
                                  ? String(Math.round(item.price * baseQuantity * 100) / 100)
                                  : ""
                            }
                            onChange={(event) =>
                              setSaleLines((current) =>
                                current.map((currentLine) =>
                                  currentLine.id === line.id
                                    ? { ...currentLine, amount: event.target.value }
                                    : currentLine,
                                ),
                              )
                            }
                            onBlur={(event) => {
                              if (event.target.value === "") {
                                setSaleLines((current) =>
                                  current.map((currentLine) =>
                                    currentLine.id === line.id
                                      ? { ...currentLine, amount: undefined }
                                      : currentLine,
                                  ),
                                );
                              }
                            }}
                          />
                        </div>
                        <button
                          type="button"
                          className="sale-pos-remove"
                          aria-label={`Remove ${item.product}`}
                          onClick={() =>
                            setSaleLines((current) =>
                              current.filter((currentLine) => currentLine.id !== line.id),
                            )
                          }
                        >
                          <Trash2 size={15} />
                        </button>
                      </div>
                    );
                  })}
                  {!saleLines.length ? (
                    <p className="sale-pos-empty">
                      Search on the left and click a product to add it here.
                    </p>
                  ) : null}
                </div>

                <div className="sale-pos-cart-foot">
                  <div className="sale-pos-total" aria-live="polite">
                    <span>Total</span>
                    <b>{saleTotal > 0 ? money(saleTotal) : "—"}</b>
                  </div>
                </div>
              </aside>
            </div>
          ) : null}

          {workflow === "purchase_order" ? (
            <div className="receive-split purchase-order-split">
              <section className="form-section receive-split-picker">
                <div className="form-section-head">
                  <h3>Products{poSupplier ? ` · ${poSupplier.name}` : ""}</h3>
                  <p>
                    {poSupplier
                      ? "Only what this vendor supplies is listed. Click a product to add it — click again to raise its quantity."
                      : "Choose a supplier on the right to see the products they supply."}
                  </p>
                </div>
                <div className="product-picker-field">
                  <ProductPicker
                    inventory={poPickerInventory}
                    name="poBrowser"
                    hideSelected
                    emptyMessage={
                      poSupplier
                        ? `${poSupplier.name} has no products linked yet. Set the vendor on a product (Edit product) and it will be listed here.`
                        : "Choose a supplier to see the products they supply."
                    }
                    onChange={(id) => addPurchaseOrderLine(id)}
                  />
                </div>
              </section>
              <section className="form-section receive-split-lines">
                <div className="form-section-head">
                  <h3>
                    Order
                    {purchaseOrderLines.length
                      ? ` · ${purchaseOrderLines.length} ${purchaseOrderLines.length === 1 ? "item" : "items"}`
                      : ""}
                  </h3>
                </div>
                <div className="form-grid form-grid-2">
                  <label>
                    <span className="field-label">Supplier <em>*</em></span>
                    <SearchCombobox
                      name="supplierId"
                      value={poSupplierId}
                      onPick={(option) => setPoSupplierId(option.value)}
                      options={poSupplierOptions}
                      placeholder="Search vendors…"
                      ariaLabel="Supplier"
                      required
                    />
                  </label>
                  <label>
                    <span className="field-label">Expected delivery <span className="field-optional">optional</span></span>
                    <input
                      name="expectedAt"
                      type="date"
                      /* Without this the field opens blank on a draft edit and
                         the save writes expected_at = null, quietly erasing a
                         date nobody touched. */
                      defaultValue={purchaseOrder?.expectedAt ?? ""}
                      /* A draft raised last week legitimately holds a past
                         date; holding new orders to today must not make the
                         saved value unselectable. */
                      min={
                        purchaseOrder?.expectedAt &&
                        purchaseOrder.expectedAt <
                          new Date().toISOString().slice(0, 10)
                          ? purchaseOrder.expectedAt
                          : new Date().toISOString().slice(0, 10)
                      }
                    />
                  </label>
                </div>
                {purchaseOrderLines.length ? (
                  <div className="receive-lines">
                    {purchaseOrderLines.map((line) => {
                      const lineItem = inventory.find((row) => row.id === line.variantId);
                      if (!lineItem) return null;
                      return (
                        <div className="receive-line po-split-line" key={line.id}>
                          <div className="receive-line-info">
                            <strong>{lineItem.product}</strong>
                            <small>{lineItem.variant} · {lineItem.available} available</small>
                          </div>
                          <input type="hidden" name="poVariantId" value={line.variantId} />
                          <div className="quantity-unit-input quantity-unit-input-compact">
                            <input
                              name="poQuantity"
                              type="number"
                              min="0.001"
                              step="any"
                              value={line.quantity}
                              aria-label={`Quantity for ${lineItem.product}`}
                              onChange={(event) =>
                                setPurchaseOrderLines((current) =>
                                  current.map((currentLine) =>
                                    currentLine.id === line.id
                                      ? { ...currentLine, quantity: event.target.value }
                                      : currentLine,
                                  ),
                                )
                              }
                              required
                            />
                            <select
                              name="poQuantityUnit"
                              value={line.unit}
                              aria-label={`Purchase quantity unit for ${lineItem.product}`}
                              onChange={(event) => {
                                const unit = event.target.value;
                                setPurchaseOrderLines((current) =>
                                  current.map((currentLine) =>
                                    currentLine.id === line.id
                                      ? {
                                          ...currentLine,
                                          quantity: convertQuantityInput(
                                            currentLine.quantity,
                                            currentLine.unit,
                                            unit,
                                          ),
                                          unit,
                                        }
                                      : currentLine,
                                  ),
                                );
                              }}
                            >
                              {quantityUnitsFor(lineItem.unitName).map((unit) => (
                                <option value={unit} key={unit}>{quantityUnitLabel(unit)}</option>
                              ))}
                            </select>
                          </div>
                          <div className="field-affix po-line-cost">
                            <span>৳</span>
                            <input
                              name="poUnitCost"
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.unitCost}
                              aria-label={`Unit cost per ${quantityUnitLabel(lineItem.unitName)} for ${lineItem.product}`}
                              onChange={(event) =>
                                setPurchaseOrderLines((current) =>
                                  current.map((currentLine) =>
                                    currentLine.id === line.id
                                      ? { ...currentLine, unitCost: event.target.value }
                                      : currentLine,
                                  ),
                                )
                              }
                              required
                            />
                          </div>
                          <button
                            type="button"
                            className="receive-line-remove"
                            aria-label={`Remove ${lineItem.product}`}
                            onClick={() =>
                              setPurchaseOrderLines((current) =>
                                current.filter((currentLine) => currentLine.id !== line.id),
                              )
                            }
                          >
                            <X size={15} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="admin-empty-state">
                    Pick products on the left — each becomes an order line.
                  </div>
                )}
                <label>
                  <span className="field-label">Internal notes <span className="field-optional">optional</span></span>
                  <textarea name="notes" rows={3} defaultValue={purchaseOrder?.notes ?? ""} placeholder="Delivery instructions or purchasing context" />
                </label>
              </section>
            </div>
          ) : null}

          {workflow === "po_receive" ? (
            <section className="form-section">
              <div className="selected-order"><Truck size={17} /><span><strong>{purchaseOrder?.number}</strong><small>{purchaseOrder?.supplier}</small></span></div>
              <div className="form-section-head">
                <h3>What arrived, and at what rates?</h3>
                <p>
                  Enter what actually turned up — 0 for anything missing. The
                  rates start from the order and the current shelf price;
                  change either and this delivery is recorded at the new one.
                </p>
              </div>
              <div className="po-receive-lines">
                {purchaseReceiptLines.map((receipt, index) => {
                  const line = purchaseOrder?.lines.find((entry) => entry.id === receipt.id);
                  if (!line) return null;
                  const item = inventory.find((row) => row.id === line.variantId);
                  const remaining = line.ordered - line.received;
                  const maximum = item
                    ? convertQuantity(remaining, item.unitName, receipt.unit)
                    : remaining;
                  /* Quantities are typed in whichever unit the delivery came
                     in (carton, kg, piece); rates are always per selling
                     unit, so the line total converts before multiplying. */
                  const baseQuantity = item
                    ? convertQuantity(Number(receipt.quantity) || 0, receipt.unit, item.unitName)
                    : Number(receipt.quantity) || 0;
                  const buyRate = Number(receipt.buyRate) || 0;
                  const sellRate = Number(receipt.sellRate) || 0;
                  const lineTotal = baseQuantity * buyRate;
                  const perUnitProfit = sellRate - buyRate;
                  /* Both rates are needed for a margin; a blank buy rate is
                     not a free purchase. */
                  const marginPercent =
                    buyRate > 0 && sellRate > 0
                      ? Math.round((perUnitProfit / sellRate) * 100)
                      : null;
                  const updateLine = (
                    patch: Partial<(typeof purchaseReceiptLines)[number]>,
                  ) =>
                    setPurchaseReceiptLines((current) =>
                      current.map((entry) =>
                        entry.id === receipt.id ? { ...entry, ...patch } : entry,
                      ),
                    );
                  return (
                    <article className="po-receive-line" key={line.id}>
                      <header className="po-receive-line-head">
                        {item?.imageUrl ? (
                          <img src={item.imageUrl} alt={item.product} loading="lazy" />
                        ) : (
                          <span className="po-receive-line-fallback">
                            {line.label.slice(0, 1).toUpperCase()}
                          </span>
                        )}
                        <span className="po-receive-line-name">
                          <strong>{line.label}</strong>
                          <small>
                            {remaining} {quantityUnitLabel(item?.unitName)} still to come of{" "}
                            {line.ordered} ordered
                          </small>
                        </span>
                      </header>
                      <input type="hidden" name="receiveLineId" value={line.id} />
                      <div className="po-receive-fields">
                        <label className="po-receive-field">
                          <span className="field-label">Arrived</span>
                          <div className="quantity-unit-input quantity-unit-input-compact">
                            <input
                              name="receiveQty"
                              type="number"
                              min="0"
                              max={maximum}
                              step="any"
                              value={receipt.quantity}
                              aria-label={`Quantity received for ${line.label}`}
                              autoFocus={index === 0}
                              onChange={(event) => updateLine({ quantity: event.target.value })}
                              required
                            />
                            <select
                              name="receiveUnit"
                              value={receipt.unit}
                              aria-label={`Receipt unit for ${line.label}`}
                              onChange={(event) => {
                                const unit = event.target.value;
                                updateLine({
                                  quantity: convertQuantityInput(
                                    receipt.quantity,
                                    receipt.unit,
                                    unit,
                                  ),
                                  unit,
                                });
                              }}
                            >
                              {quantityUnitsFor(item?.unitName).map((unit) => (
                                <option value={unit} key={unit}>{quantityUnitLabel(unit)}</option>
                              ))}
                            </select>
                          </div>
                        </label>
                        <label className="po-receive-field">
                          <span className="field-label">Buy rate</span>
                          <input
                            name="receiveBuyRate"
                            type="number"
                            min="0"
                            step="0.01"
                            value={receipt.buyRate}
                            aria-label={`Buy rate for ${line.label}`}
                            onChange={(event) => updateLine({ buyRate: event.target.value })}
                            required
                          />
                        </label>
                        <label className="po-receive-field">
                          <span className="field-label">Sell rate</span>
                          <input
                            name="receiveSellRate"
                            type="number"
                            min="0"
                            step="0.01"
                            value={receipt.sellRate}
                            aria-label={`Sell rate for ${line.label}`}
                            onChange={(event) => updateLine({ sellRate: event.target.value })}
                            required
                          />
                        </label>
                      </div>
                      <footer className="po-receive-line-foot">
                        <span>
                          Costs <strong>{money(lineTotal)}</strong>
                        </span>
                        <span className={perUnitProfit < 0 ? "po-receive-loss" : undefined}>
                          {sellRate <= 0
                            ? "No sell rate set"
                            : buyRate <= 0
                              ? "No buy rate set"
                              : perUnitProfit >= 0
                              ? `Profit ${money(perUnitProfit)} per ${quantityUnitLabel(item?.unitName)}${marginPercent === null ? "" : ` · ${marginPercent}%`}`
                              : `Loss ${money(Math.abs(perUnitProfit))} per ${quantityUnitLabel(item?.unitName)}`}
                        </span>
                      </footer>
                    </article>
                  );
                })}
              </div>
              {/* The one figure the person receiving is checking against the
                  vendor's invoice, so it sits under the lines rather than
                  being left to be added up by hand. */}
              <div className="po-receive-total">
                <span>
                  {receiptTotals.products}{" "}
                  {receiptTotals.products === 1 ? "product" : "products"} ·{" "}
                  {Number(receiptTotals.units.toFixed(3))} units arriving
                </span>
                <strong>{money(receiptTotals.value)}</strong>
              </div>
              <label className="po-receive-close">
                <input type="checkbox" name="closeShort" />
                <span>
                  Close this order after posting — anything still missing was
                  not available and will not arrive.
                </span>
              </label>
            </section>
          ) : null}

          {workflow === "receive" ? (
            <div className="receive-split">
              <section className="form-section receive-split-picker">
                <div className="form-section-head">
                  <h3>Products</h3>
                  <p>Pick every product from this delivery — each becomes a line.</p>
                </div>
                <div className="product-picker-field">
                  <ProductPicker
                    inventory={inventory}
                    name="receiveBrowser"
                    hideSelected
                    onChange={(id) => addReceiveLine(id)}
                  />
                </div>
              </section>
              <section className="form-section receive-split-lines">
                <div className="form-section-head">
                  <h3>Receiving{receiveLines.length ? ` · ${receiveLines.length}` : ""}</h3>
                  <p>Each line posts its own immutable stock movement.</p>
                </div>
                {receiveLines.length ? (
                  <div className="receive-lines">
                    {receiveLines.map((line) => {
                      const lineItem = inventory.find((row) => row.id === line.variantId);
                      if (!lineItem) return null;
                      return (
                        <div className="receive-line" key={line.id}>
                          <div className="receive-line-info">
                            <strong>{lineItem.product}</strong>
                            <small>{lineItem.variant} · {lineItem.available} available</small>
                          </div>
                          <input type="hidden" name="receiveVariantId" value={line.variantId} />
                          <div className="quantity-unit-input quantity-unit-input-stepped">
                            <button
                              type="button"
                              className="quantity-unit-step"
                              aria-label={`Reduce ${lineItem.product} by ${quantityStepFor(line.unit)} ${quantityUnitLabel(line.unit)}`}
                              disabled={!(Number(line.quantity) > 0)}
                              onClick={() => stepReceiveLine(line.id, -1)}
                            >
                              <Minus size={14} />
                            </button>
                            <input
                              name="receiveQuantity"
                              type="number"
                              step="any"
                              min="0"
                              placeholder="0"
                              value={line.quantity}
                              onChange={(event) =>
                                updateReceiveLine(line.id, { quantity: event.target.value })
                              }
                              required
                            />
                            <button
                              type="button"
                              className="quantity-unit-step"
                              aria-label={`Add ${quantityStepFor(line.unit)} ${quantityUnitLabel(line.unit)} to ${lineItem.product}`}
                              onClick={() => stepReceiveLine(line.id, 1)}
                            >
                              <Plus size={14} />
                            </button>
                            <select
                              name="receiveUnit"
                              value={line.unit}
                              aria-label={`Unit for ${lineItem.product}`}
                              onChange={(event) => {
                                const unit = event.target.value;
                                updateReceiveLine(line.id, {
                                  quantity: convertQuantityInput(line.quantity, line.unit, unit),
                                  unit,
                                });
                              }}
                            >
                              {quantityUnitsFor(lineItem.unitName).map((unit) => (
                                <option value={unit} key={unit}>{quantityUnitLabel(unit)}</option>
                              ))}
                            </select>
                          </div>
                          <button
                            type="button"
                            className="receive-line-remove"
                            aria-label={`Remove ${lineItem.product}`}
                            onClick={() =>
                              setReceiveLines((current) =>
                                current.filter((entry) => entry.id !== line.id),
                              )
                            }
                          >
                            <X size={15} />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="admin-empty-state">
                    Pick products on the left — they line up here and post together.
                  </div>
                )}
                <label>
                  <span className="field-label">Reference <span className="field-optional">optional</span></span>
                  <input name="reference" placeholder="Delivery note or reference" />
                </label>
                <div className="workflow-assurance">
                  <ShieldCheck size={16} />
                  <span>Stock changes post one immutable movement.</span>
                </div>
              </section>
            </div>
          ) : null}

          {["adjust", "damage", "dispose", "return"].includes(workflow) ? (
            <section className="form-section">
              <div className="form-section-head">
                <h3>Product</h3>
                <p>Search or filter, then enter the quantity for this movement.</p>
              </div>
              <div className="product-picker-field">
                <ProductPicker
                  inventory={actionInventory}
                  name="itemId"
                  value={actionItemId}
                  allowEmpty
                  requireAvailable={false}
                  showDamaged={workflow === "dispose"}
                  onChange={(id, item) => {
                    setActionItemId(id);
                    setActionQuantity("");
                    setActionQuantityUnit(
                      normalizeSaleUnit(item?.unitName) || item?.unitName || "piece",
                    );
                  }}
                />
              </div>
              <div className="form-grid form-grid-2">
                <label>
                  <span className="field-label">
                    {workflow === "adjust"
                      ? "Quantity change (+ / −)"
                      : "Quantity"}{" "}
                    <em>*</em>
                  </span>
                  <div className="quantity-unit-input">
                    <input
                      name="quantity"
                      type="number"
                      step="any"
                      min={workflow === "adjust" ? undefined : "0"}
                      placeholder="0"
                      value={actionQuantity}
                      onChange={(event) => setActionQuantity(event.target.value)}
                      required
                      autoFocus
                    />
                    <select
                      name="quantityUnit"
                      value={actionQuantityUnit}
                      aria-label="Quantity unit"
                      onChange={(event) => {
                        const unit = event.target.value;
                        setActionQuantity((current) =>
                          convertQuantityInput(current, actionQuantityUnit, unit),
                        );
                        setActionQuantityUnit(unit);
                      }}
                    >
                      {quantityUnitsFor(actionItem?.unitName).map((unit) => (
                        <option value={unit} key={unit}>{quantityUnitLabel(unit)}</option>
                      ))}
                    </select>
                  </div>
                  <small className="field-hint">
                    {actionItem
                      ? `On hand: ${actionItem.onHand.toLocaleString("en-BD")} ${quantityUnitLabel(actionItem.unitName)}` +
                        (workflow === "dispose"
                          ? ` · damaged: ${actionItem.damaged.toLocaleString("en-BD")}`
                          : "") +
                        "; other compatible units convert automatically."
                      : "On hand: — (choose a product first)"}
                  </small>
                </label>
                {workflow === "receive" ? (
                  <label>
                    <span className="field-label">Reference <span className="field-optional">optional</span></span>
                    <input name="reference" placeholder="Delivery note or reference" />
                  </label>
                ) : null}
                {workflow === "adjust" || workflow === "damage" ? (
                  <label>
                    <span className="field-label">Reason <em>*</em></span>
                    <select
                      name="reasonCode"
                      value={actionReasonCode}
                      onChange={(event) => setActionReasonCode(event.target.value)}
                      required
                    >
                      <option value="">Choose a reason</option>
                      {(workflow === "adjust" ? adjustReasonCodes : damageReasonCodes).map((code) => (
                        <option value={code} key={code}>{code}</option>
                      ))}
                    </select>
                  </label>
                ) : null}
                {workflow === "adjust" || workflow === "damage" ? (
                  <label className="form-span-2">
                    <span className="field-label">
                      Note{" "}
                      {reasonCodesNeedingDetail.has(actionReasonCode) ? (
                        <em>*</em>
                      ) : (
                        <span className="field-optional">optional</span>
                      )}
                    </span>
                    <input
                      name="reason"
                      placeholder={
                        reasonCodesNeedingDetail.has(actionReasonCode)
                          ? `Say what this ${actionReasonCode.toLowerCase()} is for`
                          : "Anything worth recording with this movement"
                      }
                      required={reasonCodesNeedingDetail.has(actionReasonCode)}
                    />
                    <small className="field-hint">
                      Saved as “[{actionReasonCode || "Reason"}] note” on the movement.
                    </small>
                  </label>
                ) : null}
                {workflow === "dispose" || workflow === "return" ? (
                  <label className={workflow === "return" ? "" : "form-span-2"}>
                    <span className="field-label">
                      Reason {workflow !== "return" ? <em>*</em> : <span className="field-optional">optional</span>}
                    </span>
                    <input name="reason" placeholder="Why is this change needed?" required={workflow !== "return"} />
                  </label>
                ) : null}
                {workflow === "return" ? (
                  <label>
                    <span className="field-label">Disposition</span>
                    <select name="disposition">
                      <option value="restock">Restock after inspection</option>
                      <option value="damaged">Mark as damaged</option>
                    </select>
                  </label>
                ) : null}
              </div>
              <div className="workflow-assurance">
                <ShieldCheck size={16} />
                <span>Stock changes post one immutable movement.</span>
              </div>
            </section>
          ) : null}
          </div>

          <div className="workflow-form-footer">
            <button type="button" className="modal-secondary" onClick={requestClose} disabled={processing}>
              Cancel
            </button>
            {workflow === "sale" && saleLines.length > 0 && onSaleSaveDraft ? (
              /* Not a submit: the open sale already IS the auto-saved draft
                 in live_carts — this only guarantees the newest snapshot got
                 there before closing, for staff who want an explicit "kept"
                 moment instead of trusting the Cancel path. */
              <button
                type="button"
                className="modal-secondary"
                onClick={() => {
                  onSaleSaveDraft();
                  onClose();
                }}
                disabled={processing}
              >
                Save draft
              </button>
            ) : null}
            <button
              type="submit"
              className="admin-primary-button modal-primary"
              disabled={
                processing ||
                (workflow === "sale" && saleLines.length === 0) ||
                (workflow === "receive" && receiveLines.length === 0) ||
                (workflow === "purchase_order" && purchaseOrderLines.length === 0)
              }
            >
              {submitLabel}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
