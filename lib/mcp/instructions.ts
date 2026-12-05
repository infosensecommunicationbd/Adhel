/* What any AI driving the shop is told before it sees a tool. The MCP
   connector sends it in the initialize handshake and the Telegram agent
   puts it in its system prompt, so both doors get the same guidance. */

export const MCP_INSTRUCTIONS =
  "Manage the Adhel Mart grocery store: products and stock, categories, " +
  "customers, vendors, purchase orders, counter sales, orders, and reports. " +
  "Prices and totals are in BDT (Bangladeshi Taka); daily and monthly " +
  "reports follow Asia/Dhaka time. Products are identified by SKU — when " +
  "unsure, call list_products with a search term first, or " +
  "find_product_by_barcode when you have a scanned code. " +
  "Renaming a product: use update_product_details, not update_product — the " +
  "latter renames one variant and splits it off from its siblings. " +
  "Two things stay in the staff portal and have no tool here: restoring a " +
  "backup, which overwrites the whole shop, and bulk spreadsheet import. " +
  "Say so rather than approximating either with other tools.";