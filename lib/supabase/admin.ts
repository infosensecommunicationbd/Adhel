/* No "use client" directive: the staff portal (a client component) and the
   MCP route handler (server) both import these operations. The module itself
   is isomorphic — every function takes the Supabase client it should use. */
import type { SupabaseClient } from "@supabase/supabase-js";
import type {
  CategoryOption,
  CustomerRecord,
  InventoryItem,
  OrderLine,
  PurchaseOrder,
  PurchaseReceipt,
  ReturnRecord,
  StaffProfile,
  StockMovement,
  Supplier,
} from "../../app/staff-portal/admin-data";
import { categorySlug } from "../../app/staff-portal/admin-data";
import type {
  Database,
  Json,
  MonthlyReportRow,
  StaffOrder,
  StaffOrderPage,
} from "./database.types";
import { batchPostgrestFilterValues, loadAllPages } from "./pagination";
import {
  customerImageSignedUrl,
  isLegacyCustomerImageUrl,
} from "./storage";

type Client = SupabaseClient<Database>;

function requireData<T>(
  result: { data: T | null; error: { message: string } | null },
  label: string,
): T {
  if (result.error) {
    throw new Error(`${label}: ${result.error.message}`);
  }
  if (!result.data) {
    throw new Error(`${label}: no data returned`);
  }
  return result.data;
}

function purchaseOrderLabel(
  status: Database["public"]["Enums"]["purchase_order_status"],
): PurchaseOrder["status"] {
  if (status === "partially_received") return "Part received";
  if (status === "received" || status === "closed") return "Received";
  if (status === "submitted") return "Submitted";
  if (status === "approved") return "Approved";
  if (status === "cancelled") return "Cancelled";
  return "Draft";
}

function returnStatusLabel(
  status: Database["public"]["Enums"]["return_status"],
): ReturnRecord["status"] {
  if (status === "completed") return "Completed";
  if (status === "rejected") return "Rejected";
  if (status === "cancelled") return "Cancelled";
  if (status === "approved" || status === "received" || status === "inspected") {
    return "Inspected";
  }
  return "Requested";
}

function returnDispositionLabel(
  disposition: Database["public"]["Enums"]["return_disposition"],
): ReturnRecord["disposition"] {
  if (disposition === "restock") return "Restock";
  if (disposition === "supplier_return") return "Supplier return";
  if (disposition === "damaged" || disposition === "discard" || disposition === "quarantine") {
    return "Damaged";
  }
  return "Pending";
}

export async function loadAdminWorkspace(client: Client) {
  const [
    balances,
    variants,
    products,
    barcodes,
    stockMovements,
    supplierRows,
    orderRows,
    orderItems,
    receiptRows,
    receiptItems,
    profiles,
    returnRows,
    returnItems,
    categoryRows,
    supplierProductRows,
    customerRows,
    customerAddressRows,
    locationRows,
  ] = await Promise.all([
    loadAllPages("Inventory balances", (from, to) =>
      client
        .from("inventory_balances")
        .select("*")
        .order("updated_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    /* The table itself no longer hands out the cost or reorder columns to the
       shared roles (20260921000100); staff read the whole row through this
       role-guarded function instead. */
    loadAllPages("Product variants", (from, to) =>
      client
        .rpc("get_staff_variants")
        .select("*")
        .eq("status", "active")
        .order("id")
        .range(from, to),
    ),
    /* Archived products stay in the workspace so staff can publish them again;
       the storefront is what filters on status. */
    loadAllPages("Products", (from, to) =>
      client.from("products").select("*").order("id").range(from, to),
    ),
    loadAllPages("Barcodes", (from, to) =>
      client
        .from("product_barcodes")
        .select("*")
        .eq("is_active", true)
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Stock movements", (from, to) =>
      client
        .from("stock_movements")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Suppliers", (from, to) =>
      client.from("suppliers").select("*").order("name").order("id").range(from, to),
    ),
    loadAllPages("Purchase orders", (from, to) =>
      client
        .from("purchase_orders")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Purchase-order items", (from, to) =>
      client.from("purchase_order_items").select("*").order("id").range(from, to),
    ),
    /* Deliveries, newest first: one row per receiving event, which is what the
       vendor page and the product card replay as purchase history. */
    loadAllPages("Purchase-order receipts", (from, to) =>
      client
        .from("purchase_order_receipts")
        .select("*")
        .order("received_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Purchase-order receipt items", (from, to) =>
      client
        .from("purchase_order_receipt_items")
        .select("*")
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Staff profiles", (from, to) =>
      client.from("profiles").select("*").order("id").range(from, to),
    ),
    loadAllPages("Returns", (from, to) =>
      client
        .from("returns")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Return items", (from, to) =>
      client.from("return_items").select("*").order("id").range(from, to),
    ),
    loadAllPages("Categories", (from, to) =>
      client
        .from("categories")
        .select("*")
        .eq("is_active", true)
        .order("sort_order")
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Supplier products", (from, to) =>
      client.from("supplier_products").select("*").order("id").range(from, to),
    ),
    loadAllPages("Customers", (from, to) =>
      client
        .from("customers")
        .select("*")
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Customer addresses", (from, to) =>
      client
        .from("customer_addresses")
        .select("*")
        .eq("is_default", true)
        .order("id")
        .range(from, to),
    ),
    loadAllPages("Inventory locations", (from, to) =>
      client
        .from("inventory_locations")
        .select("*")
        .eq("is_active", true)
        .order("created_at")
        .order("id")
        .range(from, to),
    ),
  ]);

  const categoriesById = new Map(categoryRows.map((category) => [category.id, category]));
  const categoryOptions: CategoryOption[] = categoryRows.map((category) => ({
    id: category.id,
    name: category.name,
  }));

  const variantsById = new Map(variants.map((variant) => [variant.id, variant]));
  const productsById = new Map(products.map((product) => [product.id, product]));
  const suppliersById = new Map(supplierRows.map((supplier) => [supplier.id, supplier]));
  const staffProfiles: StaffProfile[] = profiles
    .filter(
      (
        profile,
      ): profile is typeof profile & {
        role: StaffProfile["role"];
      } => profile.role !== "customer",
    )
    .map((profile) => ({
      id: profile.id,
      fullName: profile.full_name?.trim() || "Unnamed staff member",
      phone: profile.phone?.trim() || "Not provided",
      role: profile.role,
      active: profile.is_active,
      joinedAt: new Intl.DateTimeFormat("en-BD", {
        day: "2-digit",
        month: "short",
        year: "numeric",
      }).format(new Date(profile.created_at)),
    }));
  const defaultAddressByCustomer = new Map(
    customerAddressRows.map((address) => [address.customer_id, address]),
  );
  const customers: CustomerRecord[] = customerRows.map((customer) => {
    const address = defaultAddressByCustomer.get(customer.id);
    const phone = customer.phone?.trim() || undefined;
    const name =
      customer.full_name?.trim() ||
      (phone === "walk-in" ? "Walk-in" : phone || customer.email?.trim() || "Unnamed customer");

    return {
      id: customer.id,
      name,
      address: address
        ? [
            address.address_line_1,
            address.address_line_2,
            address.area,
            address.city,
            address.postal_code,
          ]
            .filter(Boolean)
            .join(", ")
        : "",
      phone,
      email: customer.email?.trim() || undefined,
      /* Private object paths are resolved through get_customer_photos below;
         only already-public legacy URLs are safe to place directly in an img. */
      photoUrl:
        customer.photo_url && isLegacyCustomerImageUrl(customer.photo_url)
          ? customer.photo_url.trim()
          : undefined,
      orders: 0,
      items: 0,
      totalSpent: 0,
      due: 0,
      lastOrderIso: customer.created_at,
    };
  });
  const primaryBarcodeByVariant = new Map(
    barcodes
      .filter((barcode) => barcode.is_primary)
      .map((barcode) => [barcode.variant_id, barcode.barcode]),
  );

  /* The customer checkout and staff-sale functions fulfill from MAIN (or the
     oldest active location when MAIN is absent). Until the portal gains an
     explicit location switcher, use that same single location everywhere so
     a SKU is never duplicated and displayed stock is actually fulfillable. */
  const fulfillmentLocation = [...locationRows].sort((left, right) => {
    const leftRank = left.code === "MAIN" ? 0 : 1;
    const rightRank = right.code === "MAIN" ? 0 : 1;
    return leftRank - rightRank || left.created_at.localeCompare(right.created_at);
  })[0];
  if (!fulfillmentLocation) {
    throw new Error("Inventory locations: no active fulfillment location is configured");
  }
  const balanceByVariant = new Map(
    balances
      .filter((balance) => balance.location_id === fulfillmentLocation.id)
      .map((balance) => [balance.variant_id, balance]),
  );

  /* Reverse index for the product table: which vendor supplies a variant.
     A preferred link wins; otherwise the first one recorded. */
  const supplierByVariant = new Map<string, string>();
  for (const row of [...supplierProductRows].sort(
    (a, b) => Number(b.is_preferred) - Number(a.is_preferred),
  )) {
    if (!supplierByVariant.has(row.variant_id)) {
      supplierByVariant.set(row.variant_id, row.supplier_id);
    }
  }

  const inventory: InventoryItem[] = variants.flatMap((variant) => {
    const product = variant ? productsById.get(variant.product_id) : undefined;
    if (!variant || !product) return [];
    const balance = balanceByVariant.get(variant.id);

    return [{
      id: variant.id,
      productId: product.id,
      locationId: fulfillmentLocation.id,
      product: product.name,
      variant: variant.name,
      sku: variant.sku,
      barcode: primaryBarcodeByVariant.get(variant.id) ?? "—",
      onHand: Number(balance?.on_hand ?? 0),
      reserved: Number(balance?.reserved ?? 0),
      damaged: Number(balance?.damaged ?? 0),
      inTransit: Number(balance?.in_transit ?? 0),
      available: Number(balance?.available ?? 0),
      reorder: Number(variant.reorder_point),
      unitCost: Number(variant.weighted_average_cost),
      price: Number(variant.price),
      compareAt:
        variant.compare_at_price === null
          ? undefined
          : Number(variant.compare_at_price),
      category: product.category_id
        ? categoriesById.get(product.category_id)?.name ?? "Uncategorised"
        : "Uncategorised",
      categoryId: product.category_id,
      brand: product.brand ?? "",
      group: product.product_group ?? "",
      supplierId: supplierByVariant.get(variant.id) ?? null,
      supplierName: (() => {
        const id = supplierByVariant.get(variant.id);
        return id ? suppliersById.get(id)?.name ?? "" : "";
      })(),
      imageUrl: product.image_url ?? "",
      unitName: variant.unit_name,
      published: product.status === "active",
      featured: product.is_featured,
      description: product.description ?? "",
      seoTitle: product.seo_title ?? "",
      seoDescription: product.seo_description ?? "",
      tags: product.tags ?? [],
    }];
  });

  const movements: StockMovement[] = stockMovements
    .filter((movement) => movement.location_id === fulfillmentLocation.id)
    .flatMap((movement) => {
    const variant = variantsById.get(movement.variant_id);
    const product = variant ? productsById.get(variant.product_id) : undefined;
    if (!variant || !product) return [];

    return [{
      id: movement.id,
      type: movement.movement_type
        .split("_")
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(" "),
      reference: (() => {
        const kind = movement.reference_type || "";
        const id = movement.reference_id || "";
        if (!id) return kind.replaceAll("_", " ").toUpperCase() || "—";
        const short = id.slice(0, 8).toUpperCase();
        if (kind === "purchase_order") return `PO-${short}`;
        if (kind === "purchase_receipt") return `RCV-${short}`;
        if (kind === "order") return `ORD-${short}`;
        return `${kind.replaceAll("_", " ").toUpperCase()}-${id.slice(0, 6)}`;
      })(),
      item: `${product.name} · ${variant.name}`,
      quantity: Number(movement.on_hand_delta || movement.damaged_delta),
      time: new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }).format(new Date(movement.created_at)),
      occurredAt: movement.created_at,
      note: movement.note ?? null,
      sku: variant.sku,
    }];
    });

  /* Vendor history from their purchase orders: how many distinct products
     each has supplied, and the lifetime ordered value. */
  const purchaseOrdersById = new Map(orderRows.map((order) => [order.id, order]));
  const supplierVariants = new Map<string, Set<string>>();
  const supplierPurchased = new Map<string, number>();
  for (const item of orderItems) {
    const order = purchaseOrdersById.get(item.purchase_order_id);
    if (!order || order.status === "cancelled") continue;
    const variants = supplierVariants.get(order.supplier_id) ?? new Set<string>();
    variants.add(item.variant_id);
    supplierVariants.set(order.supplier_id, variants);
    supplierPurchased.set(
      order.supplier_id,
      (supplierPurchased.get(order.supplier_id) ?? 0) +
        Number(item.quantity_ordered) * Number(item.unit_cost),
    );
  }

  const supplierCatalogs = new Map<string, Supplier["catalog"]>();
  for (const row of supplierProductRows) {
    const variant = variantsById.get(row.variant_id);
    const product = variant ? productsById.get(variant.product_id) : undefined;
    if (!variant || !product) continue;
    const lines = supplierCatalogs.get(row.supplier_id) ?? [];
    lines.push({
      variantId: row.variant_id,
      label: `${product.name} · ${variant.name}`,
      sku: variant.sku,
      lastCost: Number(row.last_cost),
    });
    supplierCatalogs.set(row.supplier_id, lines);
  }

  const suppliers: Supplier[] = supplierRows.map((supplier) => ({
    id: supplier.id,
    name: supplier.name,
    companyType: supplier.company_type ?? "",
    brand: supplier.brand ?? "",
    group: supplier.vendor_group ?? "",
    contact: supplier.contact_name ?? "Not assigned",
    phone: supplier.phone ?? "—",
    email: supplier.email ?? "—",
    /* The catalog is what they can supply; purchase orders may reference more
       variants than the catalog lists, so count whichever set is larger. */
    products: Math.max(
      supplierVariants.get(supplier.id)?.size ?? 0,
      supplierCatalogs.get(supplier.id)?.length ?? 0,
    ),
    purchased: supplierPurchased.get(supplier.id) ?? 0,
    leadTime: supplier.payment_terms ?? "Not set",
    active: supplier.is_active,
    logoUrl: supplier.logo_url ?? "",
    brandImages: parseBrandImages(supplier.brand_images),
    catalog: (supplierCatalogs.get(supplier.id) ?? []).sort((a, b) =>
      a.label.localeCompare(b.label),
    ),
  }));

  const purchaseOrders: PurchaseOrder[] = orderRows.map((order) => {
    const items = orderItems.filter((item) => item.purchase_order_id === order.id);
    return {
      id: order.id,
      number: order.order_number,
      supplierId: order.supplier_id,
      supplier: suppliersById.get(order.supplier_id)?.name ?? "Unknown supplier",
      createdAt: order.created_at,
      status: purchaseOrderLabel(order.status),
      expected: order.expected_at
        ? new Intl.DateTimeFormat("en-BD", { day: "2-digit", month: "short" }).format(
            new Date(`${order.expected_at}T00:00:00`),
          )
        : "Not set",
      /* `expected` is a label — "12 Aug", no year — so it cannot be put back
         into a date input or an update. Keep what the column actually holds
         next to it for the paths that have to write the value again. */
      expectedAt: order.expected_at ?? "",
      items: items.length,
      units: items.reduce((total, item) => total + Number(item.quantity_ordered), 0),
      total:
        Number(order.subtotal) -
        Number(order.discount) +
        Number(order.tax) +
        Number(order.freight),
      notes: order.notes ?? "",
      lines: items.map((item) => {
        const variant = variantsById.get(item.variant_id);
        const product = variant ? productsById.get(variant.product_id) : undefined;
        return {
          id: item.id,
          variantId: item.variant_id,
          label: product && variant
            ? `${product.name} · ${variant.name}`
            : `Variant ${item.variant_id.slice(0, 6)}`,
          ordered: Number(item.quantity_ordered),
          received: Number(item.quantity_received),
          unitCost: Number(item.unit_cost),
        };
      }),
    };
  });

  /* Purchase history, flattened to one row per product per delivery. The
     order is what was promised; a receipt is what turned up, so the two are
     kept apart deliberately — a short delivery, a second drop and a price
     that moved between them all stay visible instead of collapsing into a
     single "received" figure on the order. */
  const purchaseOrderItemsById = new Map(orderItems.map((item) => [item.id, item]));
  const receiptsById = new Map(receiptRows.map((receipt) => [receipt.id, receipt]));
  const profileNamesById = new Map(
    profiles.map((profile) => [
      profile.id,
      profile.full_name?.trim() || "Unnamed staff member",
    ]),
  );

  const purchaseReceipts: PurchaseReceipt[] = receiptItems.flatMap((line) => {
    const receipt = receiptsById.get(line.receipt_id);
    const orderItem = purchaseOrderItemsById.get(line.purchase_order_item_id);
    if (!receipt || !orderItem) return [];
    const order = purchaseOrdersById.get(receipt.purchase_order_id);
    if (!order) return [];
    const variant = variantsById.get(orderItem.variant_id);
    const product = variant ? productsById.get(variant.product_id) : undefined;
    const quantity = Number(line.quantity_received);
    const unitCost = Number(line.unit_cost);

    return [
      {
        id: line.id,
        receiptNumber: receipt.receipt_number,
        purchaseOrderId: receipt.purchase_order_id,
        orderNumber: order.order_number,
        supplierId: order.supplier_id,
        supplier: suppliersById.get(order.supplier_id)?.name ?? "Unknown supplier",
        variantId: orderItem.variant_id,
        label:
          product && variant
            ? `${product.name} · ${variant.name}`
            : `Variant ${orderItem.variant_id.slice(0, 6)}`,
        sku: variant?.sku ?? "",
        quantity,
        unitName: variant?.unit_name ?? "piece",
        unitCost,
        sellPrice: line.sell_price === null ? null : Number(line.sell_price),
        total: quantity * unitCost,
        receivedAt: receipt.received_at,
        receivedBy:
          profileNamesById.get(receipt.received_by) ?? "Unknown staff member",
        notes: receipt.notes ?? "",
      },
    ];
  });
  purchaseReceipts.sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));

  const returns: ReturnRecord[] = returnRows
    .filter((returnRow) => returnRow.location_id === fulfillmentLocation.id)
    .flatMap((returnRow) => {
    const items = returnItems.filter((item) => item.return_id === returnRow.id);

    return items.map((item) => {
      /* No variant while the product is in the trash. */
      const variant = item.variant_id ? variantsById.get(item.variant_id) : undefined;
      const product = variant ? productsById.get(variant.product_id) : undefined;
      const source = returnRow.order_id
        ? `Order ${returnRow.order_id.slice(0, 8).toUpperCase()}`
        : returnRow.supplier_id
          ? suppliersById.get(returnRow.supplier_id)?.name ?? "Supplier"
          : "Manual inspection";

      return {
        id: item.id,
        number: returnRow.return_number,
        source,
        item: product && variant
          ? `${product.name} · ${variant.name}`
          : item.variant_id
            ? `Variant ${item.variant_id.slice(0, 8)}`
            : "Deleted product",
        quantity: Number(item.quantity),
        disposition: returnDispositionLabel(item.disposition),
        status: returnStatusLabel(returnRow.status),
      };
    });
    });

  return {
    inventory,
    movements,
    suppliers,
    purchaseOrders,
    purchaseReceipts,
    returns,
    staffProfiles,
    categoryOptions,
    customers,
  };
}

export async function createCatalogItem(
  client: Client,
  input: {
    productName: string;
    variantName: string;
    sku: string;
    barcode: string;
    symbology: string;
    price: number;
    reorderPoint: number;
    unitName: string;
    brand?: string;
    categoryId?: string | null;
    imageUrl?: string;
    compareAtPrice?: number | null;
    productGroup?: string;
  },
) {
  const result = await client.rpc("create_catalog_item", {
    product_name: input.productName,
    variant_name: input.variantName,
    sku: input.sku,
    barcode: input.barcode,
    symbology: input.symbology,
    price: input.price,
    reorder_point: input.reorderPoint,
    unit_name: input.unitName,
    brand: input.brand ?? null,
    category_id: input.categoryId ?? null,
    image_url: input.imageUrl ?? null,
    compare_at_price: input.compareAtPrice ?? null,
    product_group: input.productGroup ?? null,
  });

  return requireData(result, "Create product");
}

/* A new product name on a variant that has siblings splits the variant into
   its own product server-side; the returned jsonb carries `split: true` when
   that happened so the caller can word the confirmation accordingly. */
export async function updateCatalogItem(
  client: Client,
  input: {
    variantId: string;
    productName: string;
    variantName: string;
    unitName: string;
    price: number;
    compareAtPrice?: number | null;
    brand?: string;
    categoryId?: string | null;
    imageUrl?: string;
    reorderPoint?: number | null;
    productGroup?: string;
  },
) {
  const result = await client.rpc("update_catalog_item", {
    variant_id: input.variantId,
    product_name: input.productName,
    variant_name: input.variantName,
    unit_name: input.unitName,
    price: input.price,
    compare_at_price: input.compareAtPrice ?? null,
    brand: input.brand ?? null,
    category_id: input.categoryId ?? null,
    image_url: input.imageUrl ?? null,
    reorder_point: input.reorderPoint ?? null,
    product_group: input.productGroup ?? null,
  });

  return requireData(result, "Update product");
}

/* Product-scope edit: touches only the shared products row, so a rename never
   trips the variant-split path in update_catalog_item. Direct table write is
   allowed for admins/managers by the products_manager_write policy. Slug and
   status are deliberately left alone. */
export async function updateProductDetails(
  client: Client,
  input: {
    productId: string;
    name: string;
    brand: string;
    productGroup: string;
    categoryId: string | null;
    imageUrl: string;
  },
) {
  const result = await client
    .from("products")
    .update({
      name: input.name.trim(),
      brand: input.brand.trim() || null,
      product_group: input.productGroup.trim().toUpperCase() || null,
      category_id: input.categoryId,
      image_url: input.imageUrl.trim() || null,
    })
    .eq("id", input.productId);
  if (result.error) {
    throw new Error(`Update product: ${result.error.message}`);
  }
}

/* Shop copy for the product page. create_catalog_item and update_catalog_item
   predate the description column and do not carry it, so this writes the one
   field on its own — the products_manager_write policy allows the direct
   write, same as updateProductDetails. Empty copy clears the field rather
   than storing a blank string, so the page falls back cleanly. */
export async function setProductDescription(
  client: Client,
  productId: string,
  description: string,
) {
  const result = await client
    .from("products")
    .update({ description: description.trim() || null })
    .eq("id", productId);
  if (result.error) {
    throw new Error(`Update description: ${result.error.message}`);
  }
}

/* The listing fields the assistant drafts, written together: shop copy, the
   search-result title and description, and the tag list. Blank strings clear
   a field, as setProductDescription does, so the product page falls back to
   copy assembled from the row. Tags are stored lower-case and deduplicated —
   the same rule the assistant applies — so a hand-typed list ends up the
   same as a drafted one. */
export async function setProductListing(
  client: Client,
  productId: string,
  listing: {
    description: string;
    seoTitle: string;
    seoDescription: string;
    tags: string[];
  },
) {
  const tags = [
    ...new Set(
      listing.tags
        .map((tag) => tag.replace(/\s+/g, " ").trim().toLowerCase())
        .filter(Boolean),
    ),
  ].slice(0, 20);
  const result = await client
    .from("products")
    .update({
      description: listing.description.trim() || null,
      seo_title: listing.seoTitle.trim() || null,
      seo_description: listing.seoDescription.trim() || null,
      tags,
    })
    .eq("id", productId);
  if (result.error) {
    throw new Error(`Update listing: ${result.error.message}`);
  }
}

/* Replaces a variant's active barcode: deactivates whatever it had, then
   inserts the new value as the primary. An empty barcode just clears.
   Direct table writes are allowed for admins/managers by the
   barcodes_manager_write policy; the partial unique index on active
   barcode values is the final guard against a code that is already on
   another variant. */
export async function setVariantBarcode(
  client: Client,
  input: { variantId: string; barcode: string; symbology: string },
) {
  const clear = await client
    .from("product_barcodes")
    .update({ is_active: false, is_primary: false })
    .eq("variant_id", input.variantId)
    .eq("is_active", true);
  if (clear.error) {
    throw new Error(`Update barcode: ${clear.error.message}`);
  }
  const barcode = input.barcode.trim();
  if (!barcode) return;
  const insert = await client.from("product_barcodes").insert({
    variant_id: input.variantId,
    barcode,
    symbology: input.symbology,
    is_primary: true,
  });
  if (insert.error) {
    throw new Error(`Update barcode: ${insert.error.message}`);
  }
}

/* Adds one more size/pack option (100 ML, 250 ML, 1 KG…) to a product that
   already exists, without creating a second product entry. */
export async function addCatalogVariant(
  client: Client,
  input: {
    productId: string;
    variantName: string;
    sku: string;
    barcode: string;
    symbology: string;
    price: number;
    reorderPoint: number;
    unitName: string;
    compareAtPrice?: number | null;
  },
) {
  const result = await client.rpc("add_catalog_variant", {
    product_id: input.productId,
    variant_name: input.variantName,
    sku: input.sku,
    barcode: input.barcode,
    symbology: input.symbology,
    price: input.price,
    reorder_point: input.reorderPoint,
    unit_name: input.unitName,
    compare_at_price: input.compareAtPrice ?? null,
  });

  return requireData(result, "Add variant");
}

export async function setProductStatus(
  client: Client,
  productId: string,
  published: boolean,
) {
  const result = await client.rpc("set_product_status", {
    product_id: productId,
    status: published ? "active" : "archived",
  });

  return requireData(result, "Publish product");
}

/* The Featured badge on a product card, and the whole Hot products page — that
   page is the featured list and nothing else, so this is how the shop curates
   it. Product-grained like setProductStatus: featuring is a property of the
   product, not of one of its sizes. */
export async function setProductFeatured(
  client: Client,
  productId: string,
  featured: boolean,
) {
  return requireData(
    await client.rpc("set_product_featured", {
      product_id: productId,
      featured,
    }),
    "Feature product",
  );
}

/* PostgREST's code for an RPC the hosted database does not have yet: a
   deployed client can briefly be newer than its database. */
const MISSING_FUNCTION = "PGRST202";

/* Into the trash for 30 days (lib/supabase/trash.ts), unlike setProductStatus
   which only hides it. Sales and returns on record no longer block it: their
   lines keep the product's name, SKU and price and are re-pointed at the
   product if it is restored. */
export async function deleteCatalogItem(client: Client, productId: string) {
  const result = await client.rpc("delete_catalog_item", {
    product_id: productId,
  });

  return requireData(result, "Delete product");
}

/* Corrects the stored buy rate. Receiving stock is what normally moves it, by
   blending in the purchase price, so this exists for the rates that are simply
   wrong rather than out of date — it writes no movement and leaves the cost
   snapshot on past orders alone. */
export async function setVariantCost(
  client: Client,
  variantId: string,
  unitCost: number,
) {
  const result = await client.rpc("set_variant_cost", {
    variant_id: variantId,
    unit_cost: unitCost,
  });

  return requireData(result, "Update buy rate");
}

/* Direct insert rather than an RPC: the categories_manager_write policy
   already restricts writes to admins and managers. The storefront picks the
   category up automatically once a live product is assigned to it. */
export async function createCategory(
  client: Client,
  name: string,
): Promise<CategoryOption> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Give the category a name.");
  /* Bengali and other non-Latin names slug to nothing; they still deserve a
     unique slug rather than a rejection. */
  const slug =
    categorySlug(trimmed) || `category-${crypto.randomUUID().slice(0, 8)}`;

  const result = await client
    .from("categories")
    .insert({ name: trimmed, slug })
    .select()
    .single();

  if (result.error?.code === "23505") {
    throw new Error("A category with that name already exists.");
  }
  const row = requireData(result, "Create category");
  return { id: row.id, name: row.name };
}

export async function updateCategory(
  client: Client,
  categoryId: string,
  name: string,
): Promise<CategoryOption> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Give the category a name.");
  /* The slug follows the rename so storefront category links keep matching
     the visible name; Bengali names fall back the same way as on create. */
  const slug =
    categorySlug(trimmed) || `category-${crypto.randomUUID().slice(0, 8)}`;

  const result = await client
    .from("categories")
    .update({ name: trimmed, slug })
    .eq("id", categoryId)
    .select()
    .single();

  if (result.error?.code === "23505") {
    throw new Error("A category with that name already exists.");
  }
  const row = requireData(result, "Rename category");
  return { id: row.id, name: row.name };
}

/* Deleting is refused by the database while products still reference the
   category; the caller checks first, this message covers the race. */
export async function deleteCategory(
  client: Client,
  categoryId: string,
): Promise<void> {
  /* Into the trash for 30 days. Products in the category are left without
     one until it is restored, which puts them back under it. */
  const result = await client.rpc("delete_category", { category_id: categoryId });
  if (result.error?.code === MISSING_FUNCTION) {
    /* The database predates the trash: delete outright, as before. */
    const { error } = await client.from("categories").delete().eq("id", categoryId);
    if (error) throw new Error(`Delete category: ${error.message}`);
    return;
  }
  requireData(result, "Delete category");
}

/* brand_images arrives as raw jsonb; only well-formed {name, url} entries
   survive so a hand-edited row cannot break the vendor page. */
function parseBrandImages(value: Json): Supplier["brandImages"] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) return [];
    const name = "name" in entry && typeof entry.name === "string" ? entry.name : "";
    const url = "url" in entry && typeof entry.url === "string" ? entry.url : "";
    return url ? [{ name, url }] : [];
  });
}

/* Records that a vendor supplies a variant. Upserted on the table's
   (supplier_id, variant_id) key so re-saving a product is not an error, and
   any other vendor link for the variant steps down from preferred. */
export async function linkVariantToSupplier(
  client: Client,
  input: { supplierId: string; variantId: string; unitCost?: number },
) {
  const result = await client
    .from("supplier_products")
    .upsert(
      {
        supplier_id: input.supplierId,
        variant_id: input.variantId,
        last_cost: input.unitCost ?? 0,
        is_preferred: true,
      },
      { onConflict: "supplier_id,variant_id" },
    )
    .select()
    .single();

  const link = requireData(result, "Link vendor to product");

  const { error } = await client
    .from("supplier_products")
    .update({ is_preferred: false })
    .eq("variant_id", input.variantId)
    .neq("supplier_id", input.supplierId);
  if (error) throw new Error(`Link vendor to product: ${error.message}`);

  return link;
}

/* Removes every vendor link for a variant — the "No vendor" choice. */
export async function unlinkVariantSuppliers(
  client: Client,
  variantId: string,
) {
  const { error } = await client
    .from("supplier_products")
    .delete()
    .eq("variant_id", variantId);
  if (error) throw new Error(`Clear vendor: ${error.message}`);
}

export async function createSupplier(
  client: Client,
  input: {
    name: string;
    companyType: string;
    brand: string;
    group: string;
    contact: string;
    phone: string;
    email: string;
    paymentTerms: string;
    logoUrl: string;
    brandImages: Supplier["brandImages"];
  },
) {
  const result = await client
    .from("suppliers")
    .insert({
      name: input.name,
      company_type: input.companyType || null,
      brand: input.brand || null,
      vendor_group: input.group || null,
      contact_name: input.contact || null,
      phone: input.phone || null,
      email: input.email || null,
      payment_terms: input.paymentTerms || null,
      logo_url: input.logoUrl || null,
      brand_images: input.brandImages,
    })
    .select()
    .single();

  return requireData(result, "Create supplier");
}

/* The vendor catalog records what a vendor offers, independent of orders and
   of our own stock level: receiving purchase orders keeps it fresh through a
   trigger, and staff can add or remove lines by hand here. */
export async function addSupplierProduct(
  client: Client,
  supplierId: string,
  variantId: string,
  lastCost: number,
) {
  const result = await client
    .from("supplier_products")
    .upsert(
      {
        supplier_id: supplierId,
        variant_id: variantId,
        last_cost: lastCost,
      },
      { onConflict: "supplier_id,variant_id" },
    )
    .select()
    .single();

  return requireData(result, "Add vendor product");
}

export async function removeSupplierProduct(
  client: Client,
  supplierId: string,
  variantId: string,
) {
  const result = await client
    .from("supplier_products")
    .delete()
    .eq("supplier_id", supplierId)
    .eq("variant_id", variantId);

  if (result.error) {
    throw new Error(`Remove vendor product: ${result.error.message}`);
  }
}

export async function updateSupplier(
  client: Client,
  supplierId: string,
  input: {
    name: string;
    companyType: string;
    brand: string;
    group: string;
    contact: string;
    phone: string;
    email: string;
    paymentTerms: string;
    logoUrl: string;
    brandImages: Supplier["brandImages"];
  },
) {
  const result = await client
    .from("suppliers")
    .update({
      name: input.name,
      company_type: input.companyType || null,
      brand: input.brand || null,
      vendor_group: input.group || null,
      contact_name: input.contact || null,
      phone: input.phone || null,
      email: input.email || null,
      payment_terms: input.paymentTerms || null,
      logo_url: input.logoUrl || null,
      brand_images: input.brandImages,
    })
    .eq("id", supplierId)
    .select()
    .single();

  return requireData(result, "Update vendor");
}

/* Retiring or reinstating a vendor, on its own. updateSupplier rewrites every
   editable column, which is right for the form but wrong for a bulk toggle —
   it would push a whole row back from possibly stale state. */
export async function setSupplierActive(
  client: Client,
  supplierId: string,
  active: boolean,
) {
  const result = await client
    .from("suppliers")
    .update({ is_active: active })
    .eq("id", supplierId)
    .select()
    .single();

  return requireData(result, "Update vendor");
}

export async function createStaffCustomer(
  client: Client,
  input: {
    fullName: string;
    phone: string;
    email: string;
    addressLine1: string;
    city: string;
  },
) {
  return requireData(
    await client.rpc("create_staff_customer", {
      full_name: input.fullName,
      phone: input.phone,
      email: input.email,
      address_line_1: input.addressLine1,
      city: input.city,
    }),
    "Create customer",
  );
}

/* Keyed by the customers row id so storefront accounts without a phone are
   editable too; the RPC refuses the walk-in identity and phone collisions. */
export async function updateStaffCustomer(
  client: Client,
  input: {
    customerId: string;
    fullName: string;
    phone: string;
    email: string;
    addressLine1: string;
    city: string;
  },
) {
  return requireData(
    await client.rpc("update_staff_customer", {
      customer_id: input.customerId,
      full_name: input.fullName,
      phone: input.phone,
      email: input.email,
      address_line_1: input.addressLine1,
      city: input.city,
    }),
    "Update customer",
  );
}

export async function createStaffSale(
  client: Client,
  input: {
    customerName: string;
    phone: string;
    email: string;
    shippingAddress: {
      address_line_1: string;
      address_line_2?: string;
      area?: string;
      city: string;
    };
    paymentMethod: "cash_on_delivery" | "bkash" | "nagad" | "card" | "due";
    /* price: optional negotiated BDT per base unit — the customer paid less
       (or more) than the catalog price. Omit to charge the catalog price. */
    items: Array<{ sku: string; quantity: number; price?: number }>;
    notes?: string;
    idempotencyKey: string;
  },
) {
  return requireData(
    await client.rpc("create_staff_sale", {
      customer_name: input.customerName,
      phone: input.phone,
      email: input.email,
      shipping_address: input.shippingAddress as Json,
      payment_method: input.paymentMethod,
      items: input.items as Json,
      notes: input.notes ?? "",
      idempotency_key: input.idempotencyKey,
    }),
    "Record sale",
  );
}

export async function createPurchaseOrder(
  client: Client,
  input: {
    supplierId: string;
    destinationLocationId: string;
    expectedAt: string | null;
    notes: string;
    lines: Array<{
      variantId: string;
      quantity: number;
      unitCost: number;
    }>;
    idempotencyKey: string;
  },
) {
  return requireData(
    await client.rpc("create_purchase_order", {
      supplier_id: input.supplierId,
      destination_location_id: input.destinationLocationId,
      expected_at: input.expectedAt,
      notes: input.notes || null,
      /* The RPC reads snake_case keys from each line. */
      lines: input.lines.map((line) => ({
        variant_id: line.variantId,
        quantity: line.quantity,
        unit_cost: line.unitCost,
      })) as unknown as Json,
      idempotency_key: input.idempotencyKey,
    }),
    "Create purchase order",
  );
}

/* Draft-only edit: the whole header and line set are replaced. Confirmed
   orders refuse this server-side. */
export async function updatePurchaseOrder(
  client: Client,
  input: {
    purchaseOrderId: string;
    supplierId: string;
    expectedAt: string | null;
    notes: string;
    lines: Array<{
      variantId: string;
      quantity: number;
      unitCost: number;
    }>;
  },
) {
  return requireData(
    await client.rpc("update_purchase_order", {
      purchase_order_id: input.purchaseOrderId,
      supplier_id: input.supplierId,
      expected_at: input.expectedAt,
      notes: input.notes || null,
      lines: input.lines.map((line) => ({
        variant_id: line.variantId,
        quantity: line.quantity,
        unit_cost: line.unitCost,
      })) as unknown as Json,
    }),
    "Update purchase order",
  );
}

export async function updatePurchaseOrderStatus(
  client: Client,
  purchaseOrderId: string,
  /* "closed" records that the missing remainder of a short delivery will
     never arrive; received quantities keep their receipts. */
  status: "submitted" | "approved" | "cancelled" | "closed",
  idempotencyKey: string,
) {
  return requireData(
    await client.rpc("update_purchase_order_status", {
      purchase_order_id: purchaseOrderId,
      status,
      idempotency_key: idempotencyKey,
    }),
    "Update purchase order",
  );
}

/* Removes the order record outright. The database refuses anything that
   still holds incoming stock or has a delivery on file, so the caller
   cancels an approved order first and passes the refusal message through. */
export async function deletePurchaseOrder(
  client: Client,
  purchaseOrderId: string,
) {
  return requireData(
    await client.rpc("delete_purchase_order", {
      purchase_order_id: purchaseOrderId,
    }),
    "Delete purchase order",
  );
}

/* The paginated RPC is the efficient primary feed, but a deployed client can
   briefly be newer than its hosted database. The underlying tables already
   have staff-only read policies, so this compatibility loader reconstructs
   the same truthful view without using the legacy RPC's invented payment
   defaults. Every table and ID filter is paged to avoid silent row caps. */
async function loadStaffOrdersFromTables(
  client: Client,
): Promise<StaffOrder[]> {
  const orderRows = await loadAllPages("Load orders", (from, to) =>
    client
      .from("orders")
      .select(
        "id, order_number, customer_id, status, total, shipping_address, notes, created_at",
      )
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .range(from, to),
  );
  if (!orderRows.length) return [];

  const customerRows: Array<{
    id: string;
    full_name: string | null;
    phone: string | null;
    email: string | null;
  }> = [];
  const itemRows: Array<{
    id: string;
    order_id: string;
    quantity: number;
  }> = [];
  const paymentRows: Array<{
    id: string;
    order_id: string;
    provider: string;
    status: string;
    provider_reference: string | null;
    created_at: string;
  }> = [];

  for (const [index, batch] of batchPostgrestFilterValues(
    orderRows.map((row) => row.customer_id),
  ).entries()) {
    customerRows.push(
      ...(await loadAllPages(
        `Load order customers (batch ${index + 1})`,
        (from, to) =>
          client
            .from("customers")
            .select("id, full_name, phone, email")
            .in("id", batch)
            .order("id")
            .range(from, to),
      )),
    );
  }

  const orderIdBatches = batchPostgrestFilterValues(
    orderRows.map((row) => row.id),
  );
  for (const [index, batch] of orderIdBatches.entries()) {
    const [items, payments] = await Promise.all([
      loadAllPages(
        `Load order summaries (batch ${index + 1})`,
        (from, to) =>
          client
            .from("order_items")
            .select("id, order_id, quantity")
            .in("order_id", batch)
            .order("order_id")
            .order("id")
            .range(from, to),
      ),
      loadAllPages(
        `Load order payments (batch ${index + 1})`,
        (from, to) =>
          client
            .from("payment_intents")
            .select("id, order_id, provider, status, provider_reference, created_at")
            .in("order_id", batch)
            .order("order_id")
            .order("created_at", { ascending: false })
            .order("id", { ascending: false })
            .range(from, to),
      ),
    ]);
    itemRows.push(...items);
    paymentRows.push(...payments);
  }

  const customersById = new Map(customerRows.map((row) => [row.id, row]));
  if (orderRows.some((row) => !customersById.has(row.customer_id))) {
    throw new Error(
      "Load order customers: a referenced customer is unavailable",
    );
  }
  const summariesByOrderId = new Map<
    string,
    { lineCount: number; quantity: number }
  >();
  for (const row of itemRows) {
    const summary = summariesByOrderId.get(row.order_id) ?? {
      lineCount: 0,
      quantity: 0,
    };
    summary.lineCount += 1;
    summary.quantity += Number(row.quantity);
    summariesByOrderId.set(row.order_id, summary);
  }

  /* Rows are ordered newest-first within each order, so retaining the first
     one mirrors the RPC's deterministic latest-payment lateral join. */
  const latestPaymentByOrderId = new Map<
    string,
    (typeof paymentRows)[number]
  >();
  for (const row of paymentRows) {
    if (!latestPaymentByOrderId.has(row.order_id)) {
      latestPaymentByOrderId.set(row.order_id, row);
    }
  }

  return orderRows.map((row) => {
    const customer = customersById.get(row.customer_id)!;
    const customerName = [
      customer.full_name,
      customer.email,
      customer.phone,
    ].find((value) => typeof value === "string" && Boolean(value.trim()));
    const summary = summariesByOrderId.get(row.id) ?? {
      lineCount: 0,
      quantity: 0,
    };
    const payment = latestPaymentByOrderId.get(row.id);

    return {
      id: row.id,
      order_number: row.order_number,
      customer_id: row.customer_id,
      customer: customerName?.trim() ?? null,
      customer_name: customerName?.trim() ?? null,
      phone: customer.phone,
      email: customer.email,
      status: row.status,
      total: Number(row.total),
      items: summary.lineCount,
      item_line_count: summary.lineCount,
      item_quantity: summary.quantity,
      placed_at: row.created_at,
      shipping_address: row.shipping_address,
      notes: row.notes,
      payment_method: payment?.provider ?? null,
      payment_status: payment?.status ?? null,
      payment_reference: payment?.provider_reference ?? null,
    };
  });
}

export async function loadStaffOrders(client: Client): Promise<StaffOrder[]> {
  const orders: StaffOrder[] = [];

  for (let page = 1; ; page += 1) {
    const result = await client.rpc("get_staff_orders_page", {
      page,
      page_size: 100,
      search: null,
      status: null,
    });

    if (result.error) {
      const missingFunction =
        result.error.code === "PGRST202" ||
        /get_staff_orders_page.*(schema cache|does not exist|not find)/i.test(
          result.error.message,
        );
      if (page === 1 && missingFunction) {
        return loadStaffOrdersFromTables(client);
      }
      throw new Error(`Load orders: ${result.error.message}`);
    }

    const payload = result.data as StaffOrderPage | null;
    if (!payload || !Array.isArray(payload.data) || !payload.pagination) {
      throw new Error("Load orders: invalid paginated response");
    }
    orders.push(...payload.data);
    if (page >= Number(payload.pagination.total_pages || 0)) return orders;
  }
}

export async function recordDuePayment(client: Client, orderId: string) {
  return requireData(
    await client.rpc("record_due_payment", { order_id: orderId }),
    "Record due payment",
  );
}

export async function loadMonthlyReport(
  client: Client,
): Promise<MonthlyReportRow[]> {
  return requireData(
    await client.rpc("get_monthly_report"),
    "Load monthly report",
  );
}

export async function updateOrderStatus(
  client: Client,
  orderId: string,
  status: Database["public"]["Enums"]["order_status"],
  note: string,
) {
  return requireData(
    await client.rpc("update_order_status", {
      order_id: orderId,
      status,
      note,
    }),
    "Update order",
  );
}

/* Edits an order after the fact — quantities, added or removed lines, and the
   customer details. The database function adjusts reservations or on-hand
   stock to match and recomputes the totals. */
export async function updateStaffOrder(
  client: Client,
  input: {
    orderId: string;
    customerName: string;
    phone: string;
    addressLine: string;
    city: string;
    notes: string;
    /* price: optional negotiated BDT per base unit for that line. */
    items: Array<{ sku: string; quantity: number; price?: number }>;
    idempotencyKey: string;
  },
) {
  return requireData(
    await client.rpc("update_staff_order", {
      order_id: input.orderId,
      customer_name: input.customerName,
      phone: input.phone,
      address_line: input.addressLine,
      city: input.city,
      notes: input.notes,
      items: input.items,
      idempotency_key: input.idempotencyKey,
    }),
    "Edit order",
  );
}

export async function setStaffOrderNotes(
  client: Client,
  orderId: string,
  notes: string,
): Promise<boolean> {
  const result = await client.rpc("set_staff_order_notes", {
    order_id: orderId,
    notes,
  });
  if (result.error) {
    const missingFunction =
      result.error.code === "PGRST202" ||
      /set_staff_order_notes.*(schema cache|does not exist|not find)/i.test(
        result.error.message,
      );
    if (missingFunction) return false;
    throw new Error(`Save order note: ${result.error.message}`);
  }
  return true;
}

/* Removes a vendor. RLS limits this to managers, and the database refuses a
   vendor with purchase orders or returns on record (deactivate those
   instead); their catalog links cascade away. */
/* Into the trash for 30 days (lib/supabase/trash.ts). Purchase orders on
   record no longer block it: they move to the shared "Deleted vendor" row
   until the vendor is restored. */
export async function deleteSupplier(client: Client, supplierId: string) {
  const result = await client.rpc("delete_supplier", { supplier_id: supplierId });
  if (result.error?.code === MISSING_FUNCTION) {
    /* The database predates the trash: delete outright, as before. */
    const rows = requireData(
      await client.from("suppliers").delete().eq("id", supplierId).select("id"),
      "Delete vendor",
    );
    if (!rows.length) {
      throw new Error("Delete vendor: the vendor could not be deleted.");
    }
    return;
  }
  requireData(result, "Delete vendor");
}

/* Removes a customer record by phone. The database refuses the shared
   walk-in identity and any customer with orders on record. */
/* Keyed by the customers row id, like updateStaffCustomer above: a storefront
   account or an imported contact can have no phone at all, and phone-keyed
   deletion both locked those records in place and removed every row sharing a
   number. The RPC still refuses the walk-in identity and anyone with orders. */
export async function deleteStaffCustomer(client: Client, customerId: string) {
  return requireData(
    await client.rpc("delete_staff_customer_by_id", {
      customer_id: customerId,
    }),
    "Delete customer",
  );
}

/* Removes an order outright, in any status. The database puts remaining
   stock back through the ledger where the ledger allows it, lists any
   reversal it could not make under stock_reversals_skipped, and removes the
   order's return records with it. Only a non-admin caller is refused. */
export async function deleteStaffOrder(client: Client, orderId: string) {
  return requireData(
    await client.rpc("delete_staff_order", { order_id: orderId }),
    "Delete order",
  );
}

/* An order's contents, fetched only when somebody opens one. The list RPC
   deliberately returns a line count rather than the lines themselves — most
   orders are never opened — and order_items_owner_or_staff_read already lets
   staff read them directly, so no new function is needed for this. */
async function loadVariantUnitNames(
  client: Client,
  variantIds: string[],
): Promise<Map<string, string>> {
  const batches = batchPostgrestFilterValues(variantIds);
  if (!batches.length) return new Map();
  const ids = batches.flat();
  const rows: Array<{ id: string; unit_name: string }> = [];
  for (const [index, batch] of batches.entries()) {
    rows.push(
      ...(await loadAllPages(
        `Load order item units (batch ${index + 1})`,
        (from, to) =>
          client
            .from("product_variants")
            .select("id, unit_name")
            .in("id", batch)
            .order("id")
            .range(from, to),
      )),
    );
  }
  const units = new Map(rows.map((row) => [row.id, row.unit_name]));
  if (ids.some((id) => !units.has(id))) {
    throw new Error("Load order item units: a variant unit is unavailable");
  }
  return units;
}

export async function loadOrderItems(
  client: Client,
  orderId: string,
): Promise<OrderLine[]> {
  const result = await client
    .from("order_items")
    .select(
      "id, variant_id, product_name, variant_name, sku, quantity, fulfilled_quantity, unit_price",
    )
    .eq("order_id", orderId)
    .order("product_name");

  const rows = requireData(result, "Load order items");
  const units = await loadVariantUnitNames(
    client,
    rows.flatMap((row) => (row.variant_id ? [row.variant_id] : [])),
  );
  return rows.map((row) => ({
    id: row.id,
    product: row.product_name,
    variant: row.variant_name,
    sku: row.sku,
    /* A line whose product is in the trash has no variant to ask. */
    unitName: (row.variant_id ? units.get(row.variant_id) : undefined) ?? "unit",
    quantity: Number(row.quantity),
    fulfilled: Number(row.fulfilled_quantity),
    unitPrice: Number(row.unit_price),
    total: Number(row.quantity) * Number(row.unit_price),
  }));
}

/* A customer's purchase history needs lines across many orders at once. Both
   the IN filter and each response are bounded so neither URL size nor the
   PostgREST row cap can silently truncate a long history. */
export async function loadOrderItemsForOrders(
  client: Client,
  orderIds: string[],
): Promise<Array<OrderLine & { orderId: string }>> {
  const batches = batchPostgrestFilterValues(orderIds);
  if (!batches.length) return [];
  const rows: Array<{
    id: string;
    order_id: string;
    variant_id: string | null;
    product_name: string;
    variant_name: string;
    sku: string;
    quantity: number;
    fulfilled_quantity: number;
    unit_price: number;
  }> = [];
  for (const [index, batch] of batches.entries()) {
    rows.push(
      ...(await loadAllPages(
        `Load purchase history (batch ${index + 1})`,
        (from, to) =>
          client
            .from("order_items")
            .select(
              "id, order_id, variant_id, product_name, variant_name, sku, quantity, fulfilled_quantity, unit_price",
            )
            .in("order_id", batch)
            .order("order_id")
            .order("id")
            .range(from, to),
      )),
    );
  }
  const units = await loadVariantUnitNames(
    client,
    rows.flatMap((row) => (row.variant_id ? [row.variant_id] : [])),
  );
  return rows.map((row) => ({
    id: row.id,
    orderId: row.order_id,
    product: row.product_name,
    variant: row.variant_name,
    sku: row.sku,
    /* A line whose product is in the trash has no variant to ask. */
    unitName: (row.variant_id ? units.get(row.variant_id) : undefined) ?? "unit",
    quantity: Number(row.quantity),
    fulfilled: Number(row.fulfilled_quantity),
    unitPrice: Number(row.unit_price),
    total: Number(row.quantity) * Number(row.unit_price),
  }));
}

/* Wipes one variant's slice of the stock ledger (admin/manager only).
   Balances are untouched — this clears history, not stock. */
export async function clearVariantMovements(
  client: Client,
  variantId: string,
) {
  return requireData(
    await client.rpc("clear_variant_movement_log", { variant_id: variantId }),
    "Clear movement log",
  );
}

/* Customer media is keyed by immutable customer UUID. Names can collide or be
   edited and therefore must never select the owner of a private photo. */
export async function setCustomerPhoto(
  client: Client,
  customerId: string,
  photoPath: string,
) {
  return requireData(
    await client.rpc("set_customer_photo", {
      customer_id: customerId,
      new_photo_path: photoPath,
    }),
    "Save customer photo",
  );
}

export async function loadCustomerPhotos(
  client: Client,
): Promise<Record<string, string>> {
  const rows = requireData(
    await client.rpc("get_customer_photos"),
    "Load customer photos",
  );
  const byCustomerId: Record<string, string> = {};
  await Promise.all(
    rows.map(async (row) => {
      const path = row.photo_path?.trim();
      if (!row.customer_id || !path) return;
      if (isLegacyCustomerImageUrl(path)) {
        byCustomerId[row.customer_id] = path;
        return;
      }
      if (!path.startsWith(`${row.customer_id}/`)) return;
      try {
        byCustomerId[row.customer_id] = await customerImageSignedUrl(
          client,
          path,
        );
      } catch {
        /* A missing object should hide only that decoration, not the customer
           list. Storage/database drift remains visible in operational audits. */
      }
    }),
  );
  return byCustomerId;
}

export async function updateStaffAccess(
  client: Client,
  userId: string,
  role: StaffProfile["role"],
  active: boolean,
) {
  return requireData(
    await client.rpc("set_user_role", {
      user_id: userId,
      role,
      is_active: active,
    }),
    "Update staff access",
  );
}
