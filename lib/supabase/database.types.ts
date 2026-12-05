export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[];

export type InventoryResult = {
  operation_id: string;
  movement_id: string;
  variant_id: string;
  location_id: string;
  previous_on_hand: number;
  new_on_hand: number;
  previous_reserved: number;
  new_reserved: number;
  previous_damaged: number;
  new_damaged: number;
  previous_in_transit: number;
  new_in_transit: number;
  previous_available: number;
  new_available: number;
  idempotent: boolean;
  receipt_id?: string;
};

export type StockCountResult = InventoryResult & {
  stock_count_id: string;
  count_number: string;
};

export type ReturnInspectionResult = {
  return_id: string;
  return_number: string;
  disposition: Database["public"]["Enums"]["return_disposition"];
  receipt: InventoryResult;
  damage: InventoryResult | null;
  idempotent: boolean;
};

export type CartResult = {
  cart_id: string | null;
  currency: string;
  lines: Array<{
    variant_id: string;
    product_id: string;
    name: string;
    variant: string;
    sku: string;
    quantity: number;
    price: number;
    available: number;
  }>;
};

export type StorefrontCatalogItem = {
  product_id: string;
  variant_id: string;
  sku: string;
  product_name: string;
  /* Optional until 20260806001000 is applied to an existing hosted project. */
  description?: string | null;
  /* Optional until 20260906000400 is applied to an existing hosted project. */
  seo_title?: string | null;
  seo_description?: string | null;
  tags?: string[] | null;
  variant_name: string;
  unit_name: string;
  brand: string | null;
  image_url: string | null;
  category_name: string | null;
  price: number;
  compare_at_price: number | null;
  is_featured: boolean;
  available: number;
  /* Optional until 20260808000200 is applied to an existing hosted project. */
  rating_average?: number | null;
  rating_count?: number | null;
};

export type StorefrontCatalog = StorefrontCatalogItem[];

/* One customer's review as the public read returns it: a first name at most,
   never anything else that identifies the shopper. */
export type ProductReviewPayload = {
  id: string;
  rating: number;
  body: string | null;
  author: string | null;
  created_at: string;
};

export type SavedProductReviewPayload = {
  id: string;
  rating: number;
  body: string | null;
  created_at: string;
};

export type HeroBannerSettingsPayload = {
  button_text: string;
  button_url: string;
  height_desktop: number;
  height_tablet: number;
  height_mobile: number;
  overlay_enabled: boolean;
  overlay_color: string;
  overlay_opacity: number;
  autoplay_enabled: boolean;
  autoplay_interval_ms: number;
  transition_duration_ms: number;
  infinite_loop: boolean;
  pause_on_hover: boolean;
};

export type HeroBannerSlidePayload = {
  id: string;
  image_url: string;
  image_path: string | null;
  heading: string;
  description: string;
  text_position: "left" | "center" | "right";
  text_color: "light" | "dark";
  sort_order: number;
  is_active: boolean;
};

/* settings is null until the banner has been saved once: the storefront falls
   back to its built-in defaults rather than refusing to render. */
export type HeroBannerConfigPayload = {
  settings: HeroBannerSettingsPayload | null;
  slides: HeroBannerSlidePayload[];
};

/* A section carries references, never prices. The storefront resolves sku
   against the catalog it already holds, which is what keeps one source of truth
   for price and availability and lets a section render in preview mode. */
export type HomepageSectionProductPayload = {
  variant_id: string;
  sku: string;
};

export type HomepageSectionPayload = {
  id: string;
  title: string;
  title_alignment: "left" | "center" | "right";
  max_products: number;
  sort_order: number;
  is_active: boolean;
  products: HomepageSectionProductPayload[];
};

export type CatalogItemResult = {
  product_id: string;
  variant_id: string;
  /* update_catalog_item sets this when renaming a variant that had siblings
     moved it into a product of its own. Declared so callers can say so —
     it has been in the RPC's answer since 20260806000900 unread. */
  split?: boolean;
};

/* The name comes back so the confirmation can say what was removed after the
   row it came from has already gone from the table. */
export type CatalogDeletionResult = {
  product_id: string;
  name: string;
};

export type ProductStatusResult = {
  product_id: string;
  status: Database["public"]["Enums"]["product_status"];
};

/* The previous rate comes back so a bulk correction can report what it moved
   away from, after the rows it read are already stale. */
export type VariantCostResult = {
  variant_id: string;
  label: string;
  previous_unit_cost: number;
  unit_cost: number;
};

export type OrderPlacementResult = {
  operation_id: string;
  order_id: string;
  order_number: string;
  status: Database["public"]["Enums"]["order_status"];
  subtotal: number;
  delivery_fee: number;
  total: number;
  currency: string;
  payment_method: string;
  payment_intent_id: string;
  reservation_expires_at: string | null;
  idempotent: boolean;
  /* Present when a coupon was applied: what came off, and which code. */
  discount?: number;
  coupon_code?: string | null;
};

export type StaffCustomerResult = {
  customer_id: string;
  full_name: string;
  phone: string;
  email: string | null;
  created: boolean;
};

export type StaffSaleResult = OrderPlacementResult & {
  customer_id: string;
};

export type CustomerPhotoRow = {
  customer_id: string;
  /* Private customer-images path, or a legacy http(s) URL awaiting the
     documented storage cleanup. Null for a customer with no photo — the RPC
     returns c.photo_url, which is nullable. */
  photo_path: string | null;
};

export type CustomerOrder = {
  id: string;
  order_number: string;
  status: Database["public"]["Enums"]["order_status"];
  total: number;
  currency: string;
  created_at: string;
  reservation_expires_at: string | null;
  shipping_address: Json;
  /* How the order is being paid for. A bKash order has been paid already but
     is unverified until staff match the reference, and the storefront has to
     say so rather than reusing the cash wording. */
  payment_method: string;
  payment_status: string;
  payment_reference: string | null;
  items: Array<{
    id: string;
    name: string;
    variant: string;
    sku: string;
    quantity: number;
    unit_price: number;
  }>;
  events: Array<{
    status: Database["public"]["Enums"]["order_status"];
    note: string | null;
    created_at: string;
  }>;
};

export type MonthlyReportRow = {
  /* YYYY-MM */
  month: string;
  orders: number;
  revenue: number;
  cogs: number;
  profit: number;
  units_sold: number;
  purchases: number;
};

export type StaffOrder = {
  id: string;
  order_number: string;
  customer_id?: string;
  customer: string | null;
  customer_name?: string | null;
  phone?: string | null;
  email?: string | null;
  status: Database["public"]["Enums"]["order_status"];
  total: number;
  items: number;
  item_line_count?: number;
  item_quantity?: number;
  placed_at: string;
  address?: string | null;
  shipping_address?: Json | null;
  notes?: string | null;
  payment_method: string | null;
  payment_status: string | null;
  /* The bKash transaction ID the shopper typed at checkout, so staff can match
     the order against the merchant statement. Null for cash on delivery. */
  payment_reference?: string | null;
};

export type StaffOrderPage = {
  data: StaffOrder[];
  pagination: {
    page: number;
    page_size: number;
    total: number;
    total_pages: number;
  };
};

export type Database = {
  public: {
    Tables: {
      profiles: {
        Row: {
          id: string;
          full_name: string | null;
          phone: string | null;
          role: Database["public"]["Enums"]["app_role"];
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id: string;
          full_name?: string | null;
          phone?: string | null;
          role?: Database["public"]["Enums"]["app_role"];
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          full_name?: string | null;
          phone?: string | null;
          role?: Database["public"]["Enums"]["app_role"];
          is_active?: boolean;
          updated_at?: string;
        };
        Relationships: [];
      };
      customers: {
        Row: {
          id: string;
          user_id: string | null;
          email: string | null;
          phone: string | null;
          full_name: string | null;
          photo_url: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id?: string | null;
          email?: string | null;
          phone?: string | null;
          full_name?: string | null;
          photo_url?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["customers"]["Insert"]>;
        Relationships: [];
      };
      customer_addresses: {
        Row: {
          id: string;
          customer_id: string;
          label: string;
          recipient_name: string;
          phone: string;
          address_line_1: string;
          address_line_2: string | null;
          area: string | null;
          city: string;
          postal_code: string | null;
          delivery_notes: string | null;
          is_default: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          customer_id: string;
          label?: string;
          recipient_name: string;
          phone: string;
          address_line_1: string;
          address_line_2?: string | null;
          area?: string | null;
          city: string;
          postal_code?: string | null;
          delivery_notes?: string | null;
          is_default?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["customer_addresses"]["Insert"]>;
        Relationships: [];
      };
      /* Orders are read directly only as a compatibility path when the
         paginated staff-order RPC has not reached the hosted database yet.
         Creation and mutation still go through the audited commerce RPCs. */
      orders: {
        Row: {
          id: string;
          order_number: string;
          customer_id: string;
          fulfillment_location_id: string;
          status: Database["public"]["Enums"]["order_status"];
          currency: string;
          subtotal: number;
          discount: number;
          delivery_fee: number;
          tax: number;
          total: number;
          shipping_address: Json;
          reservation_expires_at: string | null;
          notes: string | null;
          order_source: "storefront" | "staff";
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      categories: {
        Row: {
          id: string;
          parent_id: string | null;
          name: string;
          slug: string;
          description: string | null;
          sort_order: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          parent_id?: string | null;
          name: string;
          slug: string;
          description?: string | null;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["categories"]["Insert"]>;
        Relationships: [];
      };
      delivery_settings: {
        Row: {
          id: string;
          delivery_fee: number;
          free_delivery_threshold: number;
          free_delivery_enabled: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          delivery_fee?: number;
          free_delivery_threshold?: number;
          free_delivery_enabled?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          delivery_fee?: number;
          free_delivery_threshold?: number;
          free_delivery_enabled?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      trash_items: {
        Row: {
          id: string;
          kind: string;
          record_id: string;
          label: string;
          detail: string;
          payload: Json;
          deleted_by: string | null;
          deleted_at: string;
          expires_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      store_settings: {
        Row: {
          id: string;
          maintenance_mode: boolean;
          maintenance_message: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          maintenance_mode?: boolean;
          maintenance_message?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          maintenance_mode?: boolean;
          maintenance_message?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      coupons: {
        Row: {
          id: string;
          code: string;
          kind: string;
          value: number;
          min_subtotal: number;
          starts_at: string | null;
          ends_at: string | null;
          is_active: boolean;
          max_uses: number | null;
          times_used: number;
          note: string;
          first_order_only: boolean;
          max_discount: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          kind: string;
          value: number;
          min_subtotal?: number;
          starts_at?: string | null;
          ends_at?: string | null;
          is_active?: boolean;
          max_uses?: number | null;
          times_used?: number;
          note?: string;
          first_order_only?: boolean;
          max_discount?: number | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          code?: string;
          kind?: string;
          value?: number;
          min_subtotal?: number;
          starts_at?: string | null;
          ends_at?: string | null;
          is_active?: boolean;
          max_uses?: number | null;
          times_used?: number;
          note?: string;
          first_order_only?: boolean;
          max_discount?: number | null;
        };
        Relationships: [];
      };
      hero_banner_settings: {
        Row: {
          id: string;
          button_text: string;
          button_url: string;
          height_desktop: number;
          height_tablet: number;
          height_mobile: number;
          overlay_enabled: boolean;
          overlay_color: string;
          overlay_opacity: number;
          autoplay_enabled: boolean;
          autoplay_interval_ms: number;
          transition_duration_ms: number;
          infinite_loop: boolean;
          pause_on_hover: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          button_text?: string;
          button_url?: string;
          height_desktop?: number;
          height_tablet?: number;
          height_mobile?: number;
          overlay_enabled?: boolean;
          overlay_color?: string;
          overlay_opacity?: number;
          autoplay_enabled?: boolean;
          autoplay_interval_ms?: number;
          transition_duration_ms?: number;
          infinite_loop?: boolean;
          pause_on_hover?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["hero_banner_settings"]["Insert"]
        >;
        Relationships: [];
      };
      hero_banner_slides: {
        Row: {
          id: string;
          image_url: string;
          image_path: string | null;
          heading: string;
          description: string;
          text_position: string;
          text_color: string;
          sort_order: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          image_url: string;
          image_path?: string | null;
          heading: string;
          description?: string;
          text_position?: string;
          text_color?: string;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["hero_banner_slides"]["Insert"]
        >;
        Relationships: [];
      };
      homepage_sections: {
        Row: {
          id: string;
          title: string;
          title_alignment: string;
          max_products: number;
          sort_order: number;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          title: string;
          title_alignment?: string;
          max_products?: number;
          sort_order?: number;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["homepage_sections"]["Insert"]
        >;
        Relationships: [];
      };
      homepage_section_products: {
        Row: {
          id: string;
          section_id: string;
          variant_id: string;
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          section_id: string;
          variant_id: string;
          sort_order?: number;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["homepage_section_products"]["Insert"]
        >;
        Relationships: [];
      };
      products: {
        Row: {
          id: string;
          category_id: string | null;
          name: string;
          slug: string;
          description: string | null;
          brand: string | null;
          product_group: string | null;
          seo_title: string | null;
          seo_description: string | null;
          tags: string[];
          image_url: string | null;
          status: Database["public"]["Enums"]["product_status"];
          is_featured: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          category_id?: string | null;
          name: string;
          slug: string;
          description?: string | null;
          brand?: string | null;
          product_group?: string | null;
          seo_title?: string | null;
          seo_description?: string | null;
          tags?: string[];
          image_url?: string | null;
          status?: Database["public"]["Enums"]["product_status"];
          is_featured?: boolean;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["products"]["Insert"]>;
        Relationships: [];
      };
      product_variants: {
        Row: {
          id: string;
          product_id: string;
          name: string;
          sku: string;
          unit_name: string;
          package_quantity: number;
          price: number;
          compare_at_price: number | null;
          weighted_average_cost: number;
          reorder_point: number;
          reorder_quantity: number;
          status: Database["public"]["Enums"]["product_status"];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          product_id: string;
          name: string;
          sku: string;
          unit_name?: string;
          package_quantity?: number;
          price?: number;
          compare_at_price?: number | null;
          weighted_average_cost?: number;
          reorder_point?: number;
          reorder_quantity?: number;
          status?: Database["public"]["Enums"]["product_status"];
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["product_variants"]["Insert"]
        >;
        Relationships: [];
      };
      product_barcodes: {
        Row: {
          id: string;
          variant_id: string;
          barcode: string;
          symbology: string;
          package_quantity: number;
          is_primary: boolean;
          is_active: boolean;
          created_at: string;
        };
        Insert: {
          id?: string;
          variant_id: string;
          barcode: string;
          symbology: string;
          package_quantity?: number;
          is_primary?: boolean;
          is_active?: boolean;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["product_barcodes"]["Insert"]
        >;
        Relationships: [];
      };
      scan_events: {
        Row: {
          id: string;
          code: string | null;
          payload: Json | null;
          scanned_by: string;
          created_at: string;
        };
        Insert: {
          id?: string;
          code?: string | null;
          payload?: Json | null;
          scanned_by?: string;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["scan_events"]["Insert"]
        >;
        Relationships: [];
      };
      live_carts: {
        Row: {
          staff_id: string;
          lines: Json;
          total: number;
          is_open: boolean;
          last_event: Json | null;
          updated_at: string;
        };
        Insert: {
          staff_id?: string;
          lines?: Json;
          total?: number;
          is_open?: boolean;
          last_event?: Json | null;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["live_carts"]["Insert"]
        >;
        Relationships: [];
      };
      suppliers: {
        Row: {
          id: string;
          name: string;
          contact_name: string | null;
          email: string | null;
          phone: string | null;
          address: Json;
          payment_terms: string | null;
          company_type: string | null;
          brand: string | null;
          vendor_group: string | null;
          is_active: boolean;
          logo_url: string | null;
          brand_images: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          name: string;
          contact_name?: string | null;
          email?: string | null;
          phone?: string | null;
          address?: Json;
          payment_terms?: string | null;
          company_type?: string | null;
          brand?: string | null;
          vendor_group?: string | null;
          is_active?: boolean;
          logo_url?: string | null;
          brand_images?: Json;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["suppliers"]["Insert"]>;
        Relationships: [];
      };
      supplier_products: {
        Row: {
          id: string;
          supplier_id: string;
          variant_id: string;
          supplier_sku: string | null;
          last_cost: number;
          minimum_order_quantity: number;
          lead_time_days: number | null;
          is_preferred: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          supplier_id: string;
          variant_id: string;
          supplier_sku?: string | null;
          last_cost?: number;
          minimum_order_quantity?: number;
          lead_time_days?: number | null;
          is_preferred?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["supplier_products"]["Insert"]
        >;
        Relationships: [];
      };
      purchase_orders: {
        Row: {
          id: string;
          order_number: string;
          supplier_id: string;
          destination_location_id: string;
          status: Database["public"]["Enums"]["purchase_order_status"];
          expected_at: string | null;
          currency: string;
          subtotal: number;
          discount: number;
          tax: number;
          freight: number;
          notes: string | null;
          created_by: string;
          approved_by: string | null;
          approved_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          order_number: string;
          supplier_id: string;
          destination_location_id: string;
          status?: Database["public"]["Enums"]["purchase_order_status"];
          expected_at?: string | null;
          currency?: string;
          subtotal?: number;
          discount?: number;
          tax?: number;
          freight?: number;
          notes?: string | null;
          created_by: string;
          approved_by?: string | null;
          approved_at?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["purchase_orders"]["Insert"]
        >;
        Relationships: [];
      };
      purchase_order_items: {
        Row: {
          id: string;
          purchase_order_id: string;
          variant_id: string;
          quantity_ordered: number;
          quantity_received: number;
          unit_cost: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          purchase_order_id: string;
          variant_id: string;
          quantity_ordered: number;
          quantity_received?: number;
          unit_cost: number;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["purchase_order_items"]["Insert"]
        >;
        Relationships: [];
      };
      purchase_order_receipts: {
        Row: {
          id: string;
          receipt_number: string;
          purchase_order_id: string;
          location_id: string;
          received_by: string;
          received_at: string;
          notes: string | null;
        };
        Insert: {
          id?: string;
          receipt_number: string;
          purchase_order_id: string;
          location_id: string;
          received_by: string;
          received_at?: string;
          notes?: string | null;
        };
        Update: Partial<
          Database["public"]["Tables"]["purchase_order_receipts"]["Insert"]
        >;
        Relationships: [];
      };
      purchase_order_receipt_items: {
        Row: {
          id: string;
          receipt_id: string;
          purchase_order_item_id: string;
          stock_movement_id: string;
          quantity_received: number;
          unit_cost: number;
          /* Shelf price when the delivery landed; null on receipts posted
             before the rate snapshot existed. */
          sell_price: number | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          receipt_id: string;
          purchase_order_item_id: string;
          stock_movement_id: string;
          quantity_received: number;
          unit_cost: number;
          sell_price?: number | null;
          created_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["purchase_order_receipt_items"]["Insert"]
        >;
        Relationships: [];
      };
      stock_counts: {
        Row: {
          id: string;
          count_number: string;
          location_id: string;
          status: Database["public"]["Enums"]["stock_count_status"];
          scope: Json;
          started_by: string;
          submitted_by: string | null;
          posted_by: string | null;
          started_at: string | null;
          submitted_at: string | null;
          posted_at: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      stock_count_items: {
        Row: {
          id: string;
          stock_count_id: string;
          variant_id: string;
          expected_quantity: number;
          counted_quantity: number | null;
          stock_movement_id: string | null;
          counted_by: string | null;
          counted_at: string | null;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      returns: {
        Row: {
          id: string;
          return_number: string;
          order_id: string | null;
          supplier_id: string | null;
          location_id: string;
          status: Database["public"]["Enums"]["return_status"];
          reason: string | null;
          created_by: string;
          approved_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      return_items: {
        Row: {
          id: string;
          return_id: string;
          /* Null while the product is in the trash. */
          variant_id: string | null;
          quantity: number;
          disposition: Database["public"]["Enums"]["return_disposition"];
          stock_movement_id: string | null;
          note: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      inventory_locations: {
        Row: {
          id: string;
          code: string;
          name: string;
          address: Json;
          is_active: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          name: string;
          address?: Json;
          is_active?: boolean;
          created_at?: string;
          updated_at?: string;
        };
        Update: Partial<
          Database["public"]["Tables"]["inventory_locations"]["Insert"]
        >;
        Relationships: [];
      };
      /* Customers may read the payment intent for an order they own. Writes
         stay behind the commerce functions and verified staff workflows. */
      payment_intents: {
        Row: {
          id: string;
          order_id: string;
          provider: string;
          status: string;
          amount: number;
          currency: string;
          provider_reference: string | null;
          idempotency_key: string;
          metadata: Json;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      /* Read-only here: every status change is written by a database function.
         A shopper may read the events of their own orders (RLS), which is what
         the storefront bell's catch-up query and realtime subscription rely
         on. */
      order_status_events: {
        Row: {
          id: string;
          order_id: string;
          status: Database["public"]["Enums"]["order_status"];
          note: string | null;
          actor_id: string | null;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      /* Read-only here: lines are written by place_order and create_staff_sale,
         never by the client. The staff panel reads them to show an order's
         contents. */
      order_items: {
        Row: {
          id: string;
          order_id: string;
          /* Null while the product is in the trash; the line keeps its name, SKU and price. */
          variant_id: string | null;
          product_name: string;
          variant_name: string;
          sku: string;
          quantity: number;
          reserved_quantity: number;
          fulfilled_quantity: number;
          unit_price: number;
          unit_cost: number;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      inventory_balances: {
        Row: {
          id: string;
          variant_id: string;
          location_id: string;
          on_hand: number;
          reserved: number;
          damaged: number;
          in_transit: number;
          available: number;
          version: number;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      stock_movements: {
        Row: {
          id: string;
          operation_id: string;
          variant_id: string;
          location_id: string;
          movement_type: Database["public"]["Enums"]["stock_movement_type"];
          quantity: number;
          on_hand_delta: number;
          reserved_delta: number;
          damaged_delta: number;
          in_transit_delta: number;
          previous_on_hand: number;
          new_on_hand: number;
          previous_reserved: number;
          new_reserved: number;
          previous_damaged: number;
          new_damaged: number;
          previous_in_transit: number;
          new_in_transit: number;
          previous_available: number;
          new_available: number;
          actor_id: string;
          reference_type: string;
          reference_id: string | null;
          note: string | null;
          idempotency_key: string;
          created_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Views: Record<string, never>;
    Functions: {
      get_my_cart: {
        Args: Record<PropertyKey, never>;
        Returns: CartResult;
      };
      set_cart_item: {
        Args: {
          sku: string;
          quantity: number;
        };
        Returns: CartResult;
      };
      place_order: {
        Args: {
          items: Json;
          customer_name: string;
          email: string;
          phone: string;
          shipping_address: Json;
          payment_method: string;
          notes: string;
          idempotency_key: string;
          /* Required by the function when payment_method is 'bkash' and
             ignored otherwise — a condition SQL expresses with defaults and a
             raise, which a TypeScript signature cannot. Optional here; the
             database is what refuses the order. */
          payment_reference?: string | null;
          payment_sender?: string | null;
          /* Checked and applied by the function; null means no coupon. */
          coupon_code?: string | null;
        };
        Returns: OrderPlacementResult;
      };
      get_my_orders: {
        Args: Record<PropertyKey, never>;
        Returns: CustomerOrder[];
      };
      cancel_order: {
        Args: {
          order_id: string;
          reason: string;
          idempotency_key: string;
        };
        Returns: {
          operation_id: string;
          order_id: string;
          order_number: string;
          status: "cancelled";
          idempotent: boolean;
        };
      };
      get_staff_orders: {
        Args: Record<PropertyKey, never>;
        Returns: StaffOrder[];
      };
      /* The whole product_variants row, cost columns included, for staff
         only; the table grant for the shared roles stops at the shopper-safe
         columns (20260921000100). */
      get_staff_variants: {
        Args: Record<PropertyKey, never>;
        Returns: Database["public"]["Tables"]["product_variants"]["Row"][];
      };
      get_staff_orders_page: {
        Args: {
          page?: number;
          page_size?: number;
          search?: string | null;
          status?: Database["public"]["Enums"]["order_status"] | null;
        };
        Returns: StaffOrderPage;
      };
      create_staff_customer: {
        Args: {
          full_name: string;
          phone: string;
          email: string;
          address_line_1: string;
          city: string;
        };
        Returns: StaffCustomerResult;
      };
      create_staff_sale: {
        Args: {
          customer_name: string;
          phone: string;
          email: string;
          shipping_address: Json;
          payment_method: string;
          items: Json;
          notes: string;
          idempotency_key: string;
        };
        Returns: StaffSaleResult;
      };
      get_monthly_report: {
        Args: Record<PropertyKey, never>;
        Returns: MonthlyReportRow[];
      };
      set_customer_photo: {
        Args: { customer_id: string; new_photo_path: string };
        Returns: {
          customer_id: string;
          photo_path: string | null;
        };
      };
      get_customer_photos: {
        Args: Record<PropertyKey, never>;
        Returns: CustomerPhotoRow[];
      };
      ensure_my_customer: {
        Args: Record<PropertyKey, never>;
        Returns: { customer_id: string };
      };
      update_my_customer: {
        Args: { new_full_name: string; new_phone: string };
        Returns: {
          customer_id: string;
          full_name: string | null;
          phone: string | null;
        };
      };
      set_my_customer_photo: {
        Args: { new_photo_path: string | null };
        Returns: {
          customer_id: string;
          photo_path: string | null;
        };
      };
      record_due_payment: {
        Args: { order_id: string };
        Returns: Json;
      };
      clear_variant_movement_log: {
        Args: { variant_id: string };
        Returns: {
          cleared: number;
          name: string;
        };
      };
      delete_staff_customer: {
        Args: { phone: string };
        Returns: {
          deleted: boolean;
          name: string;
        };
      };
      /* Settings > Backup. Admin-only inside the functions: the whole
         database out as one JSON document, and back in on another server. */
      export_full_backup: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      import_full_backup: {
        Args: { payload: Json };
        Returns: Json;
      };
      set_product_featured: {
        Args: { product_id: string; featured: boolean };
        Returns: {
          product_id: string;
          is_featured: boolean;
        };
      };
      list_trash: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      restore_from_trash: {
        Args: { trash_id: string };
        Returns: Json;
      };
      purge_trash_item: {
        Args: { trash_id: string };
        Returns: Json;
      };
      empty_trash: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      delete_supplier: {
        Args: { supplier_id: string };
        Returns: Json;
      };
      delete_category: {
        Args: { category_id: string };
        Returns: Json;
      };
      delete_coupon: {
        Args: { coupon_id: string };
        Returns: Json;
      };
      delete_staff_customer_by_id: {
        Args: { customer_id: string };
        Returns: {
          deleted: boolean;
          name: string;
        };
      };
      update_staff_customer: {
        Args: {
          customer_id: string;
          full_name: string;
          phone: string;
          email: string;
          address_line_1: string;
          city: string;
        };
        Returns: {
          customer_id: string;
          full_name: string;
          phone: string | null;
        };
      };
      delete_staff_order: {
        Args: { order_id: string };
        Returns: {
          order_id: string;
          order_number: string;
          deleted: boolean;
        };
      };
      update_staff_order: {
        Args: {
          order_id: string;
          customer_name: string;
          phone: string;
          address_line: string;
          city: string;
          notes: string;
          items: Json;
          idempotency_key: string;
        };
        Returns: {
          order_id: string;
          order_number: string;
          status: Database["public"]["Enums"]["order_status"];
          subtotal: number;
          total: number;
          items: number;
        };
      };
      set_staff_order_notes: {
        Args: { order_id: string; notes: string };
        Returns: {
          order_id: string;
          order_number: string;
          notes: string | null;
        };
      };
      update_order_status: {
        Args: {
          order_id: string;
          status: Database["public"]["Enums"]["order_status"];
          note: string;
        };
        Returns: {
          order_id: string;
          order_number: string;
          status: Database["public"]["Enums"]["order_status"];
          idempotent: boolean;
        };
      };
      create_purchase_order: {
        Args: {
          supplier_id: string;
          destination_location_id: string;
          expected_at: string | null;
          notes: string | null;
          lines: Json;
          idempotency_key: string;
        };
        Returns: {
          purchase_order_id: string;
          order_number: string;
          status: "draft";
          subtotal: number;
          line_count: number;
          idempotent: boolean;
        };
      };
      update_purchase_order_status: {
        Args: {
          purchase_order_id: string;
          status: Database["public"]["Enums"]["purchase_order_status"];
          idempotency_key: string;
        };
        Returns: {
          purchase_order_id: string;
          order_number: string;
          previous_status: Database["public"]["Enums"]["purchase_order_status"];
          status: Database["public"]["Enums"]["purchase_order_status"];
          idempotent: boolean;
        };
      };
      create_catalog_item: {
        Args: {
          product_name: string;
          variant_name: string;
          sku: string;
          barcode: string;
          symbology: string;
          price: number;
          reorder_point: number;
          unit_name: string;
          brand?: string | null;
          category_id?: string | null;
          image_url?: string | null;
          compare_at_price?: number | null;
          product_group?: string | null;
        };
        Returns: {
          product_id: string;
          variant_id: string;
          barcode_id: string | null;
          sku: string;
        };
      };
      add_catalog_variant: {
        Args: {
          product_id: string;
          variant_name: string;
          sku: string;
          barcode: string;
          symbology: string;
          price: number;
          reorder_point: number;
          unit_name: string;
          compare_at_price?: number | null;
        };
        Returns: {
          product_id: string;
          variant_id: string;
          barcode_id: string | null;
          sku: string;
        };
      };
      update_purchase_order: {
        Args: {
          purchase_order_id: string;
          supplier_id: string;
          expected_at: string | null;
          notes: string | null;
          lines: Json;
        };
        Returns: {
          purchase_order_id: string;
          order_number: string;
          status: Database["public"]["Enums"]["purchase_order_status"];
          subtotal: number;
          line_count: number;
        };
      };
      /* Admin only. Refuses approved or partially received orders (cancel
         first, so the incoming stock is removed) and any order that already
         has a recorded delivery. */
      delete_purchase_order: {
        Args: { purchase_order_id: string };
        Returns: {
          purchase_order_id: string;
          order_number: string;
          deleted: boolean;
        };
      };
      update_catalog_item: {
        Args: {
          variant_id: string;
          product_name: string;
          variant_name: string;
          unit_name: string;
          price: number;
          compare_at_price?: number | null;
          brand?: string | null;
          category_id?: string | null;
          image_url?: string | null;
          reorder_point?: number | null;
          product_group?: string | null;
        };
        Returns: CatalogItemResult;
      };
      set_product_status: {
        Args: {
          product_id: string;
          status: Database["public"]["Enums"]["product_status"];
        };
        Returns: ProductStatusResult;
      };
      delete_catalog_item: {
        Args: {
          product_id: string;
        };
        Returns: CatalogDeletionResult;
      };
      set_variant_cost: {
        Args: {
          variant_id: string;
          unit_cost: number;
        };
        Returns: VariantCostResult;
      };
      get_storefront_catalog: {
        Args: Record<PropertyKey, never>;
        Returns: StorefrontCatalog;
      };
      get_product_reviews: {
        Args: {
          target_product_id: string;
        };
        Returns: ProductReviewPayload[];
      };
      can_review_product: {
        Args: {
          target_product_id: string;
        };
        Returns: boolean;
      };
      /* Null when this shopper has not reviewed the product. */
      get_my_product_review: {
        Args: {
          target_product_id: string;
        };
        Returns: SavedProductReviewPayload | null;
      };
      save_product_review: {
        Args: {
          target_product_id: string;
          target_rating: number;
          target_body?: string | null;
        };
        Returns: SavedProductReviewPayload;
      };
      delete_product_review: {
        Args: {
          target_product_id: string;
        };
        Returns: void;
      };
      get_hero_banner_config: {
        Args: Record<PropertyKey, never>;
        Returns: HeroBannerConfigPayload;
      };
      save_hero_banner_config: {
        Args: {
          settings: Json;
          slides: Json;
        };
        Returns: HeroBannerConfigPayload;
      };
      get_homepage_sections: {
        Args: Record<PropertyKey, never>;
        Returns: HomepageSectionPayload[];
      };
      save_homepage_sections: {
        Args: {
          sections: Json;
        };
        Returns: HomepageSectionPayload[];
      };
      get_homepage_content: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      get_promo_popup: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      save_promo_popup: {
        Args: {
          content: Json;
        };
        Returns: Json;
      };
      get_site_links: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      save_site_links: {
        Args: {
          content: Json;
        };
        Returns: Json;
      };
      send_order_alert_test: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      telegram_agent_claim_update: {
        Args: {
          p_update_id: number;
          p_chat_id: number;
        };
        Returns: boolean;
      };
      telegram_agent_history: {
        Args: {
          p_chat_id: number;
          p_limit?: number;
        };
        Returns: Json;
      };
      telegram_agent_record_turn: {
        Args: {
          p_chat_id: number;
          p_role: string;
          p_content: string;
        };
        Returns: undefined;
      };
      get_telegram_settings: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      save_telegram_settings: {
        Args: {
          content: Json;
        };
        Returns: Json;
      };
      telegram_pairing_code: {
        Args: Record<PropertyKey, never>;
        Returns: Json;
      };
      telegram_link_chat: {
        Args: {
          p_code: string;
          p_chat_id: number;
          p_title: string;
        };
        Returns: Json;
      };
      check_coupon: {
        Args: {
          code: string;
          subtotal: number | null;
          phone?: string | null;
        };
        Returns: Json;
      };
      save_homepage_content: {
        Args: {
          content: Json;
        };
        Returns: Json;
      };
      post_physical_count: {
        Args: {
          variant_id: string;
          location_id: string;
          counted_quantity: number;
          reference_id: string | null;
          note: string;
          idempotency_key: string;
        };
        Returns: StockCountResult;
      };
      inspect_return: {
        Args: {
          variant_id: string;
          location_id: string;
          quantity: number;
          disposition: Database["public"]["Enums"]["return_disposition"];
          reference_id: string | null;
          reason: string;
          receipt_idempotency_key: string;
          disposition_idempotency_key: string;
        };
        Returns: ReturnInspectionResult;
      };
      adjust_inventory: {
        Args: {
          variant_id: string;
          location_id: string;
          quantity_delta: number;
          reference_id: string | null;
          reason: string;
          idempotency_key: string;
          allow_negative_available?: boolean;
        };
        Returns: InventoryResult;
      };
      receive_stock: {
        Args: {
          variant_id: string;
          location_id: string;
          quantity: number;
          reference_type: string;
          reference_id: string | null;
          note: string | null;
          idempotency_key: string;
        };
        Returns: InventoryResult;
      };
      receive_purchase_order_item: {
        /* Two overloads live behind this name: the original four arguments,
           and the rate-carrying form the staff portal posts receipts with.
           PostgREST picks between them by argument name. */
        Args: {
          purchase_order_item_id: string;
          quantity: number;
          note: string | null;
          idempotency_key: string;
          unit_cost?: number | null;
          sell_price?: number | null;
        };
        Returns: InventoryResult;
      };
      reserve_order_item: {
        Args: {
          order_item_id: string;
          location_id: string;
          quantity: number;
          expires_at: string | null;
          idempotency_key: string;
        };
        Returns: InventoryResult;
      };
      release_reservation: {
        Args: {
          reservation_id: string;
          quantity: number;
          reason: string;
          idempotency_key: string;
        };
        Returns: InventoryResult;
      };
      fulfill_reservation: {
        Args: {
          reservation_id: string;
          quantity: number;
          idempotency_key: string;
        };
        Returns: InventoryResult;
      };
      record_damage: {
        Args: {
          variant_id: string;
          location_id: string;
          quantity: number;
          reference_id: string | null;
          reason: string;
          idempotency_key: string;
        };
        Returns: InventoryResult;
      };
      dispose_damaged_stock: {
        Args: {
          variant_id: string;
          location_id: string;
          quantity: number;
          reference_id: string | null;
          reason: string;
          idempotency_key: string;
        };
        Returns: InventoryResult;
      };
      set_user_role: {
        Args: {
          user_id: string;
          role: Database["public"]["Enums"]["app_role"];
          is_active?: boolean;
        };
        Returns: Database["public"]["Tables"]["profiles"]["Row"];
      };
    };
    Enums: {
      app_role: "admin" | "manager" | "staff" | "customer";
      product_status: "draft" | "active" | "archived";
      purchase_order_status:
        | "draft"
        | "submitted"
        | "approved"
        | "partially_received"
        | "received"
        | "closed"
        | "cancelled";
      order_status:
        | "draft"
        | "pending_payment"
        | "paid"
        | "processing"
        | "partially_fulfilled"
        | "fulfilled"
        | "cancelled"
        | "refunded";
      stock_count_status:
        | "draft"
        | "in_progress"
        | "submitted"
        | "posted"
        | "cancelled";
      return_status:
        | "requested"
        | "approved"
        | "received"
        | "inspected"
        | "completed"
        | "rejected"
        | "cancelled";
      return_disposition:
        | "pending"
        | "restock"
        | "damaged"
        | "quarantine"
        | "supplier_return"
        | "discard";
      stock_movement_type:
        | "opening_balance"
        | "receipt"
        | "sale"
        | "return_in"
        | "return_out"
        | "adjustment_in"
        | "adjustment_out"
        | "damage"
        | "damage_disposal"
        | "count"
        | "reservation"
        | "reservation_release"
        | "fulfillment"
        | "transfer_in"
        | "transfer_out";
    };
    CompositeTypes: Record<string, never>;
  };
};
