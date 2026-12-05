/* A purchase order as a printable record.

   Staff print an order to file it or hand it to the vendor with the goods,
   so the page carries everything the portal knows about the order and
   nothing it does not: a missing expected date prints as "Not set", an
   absent vendor contact as "—". Every value passes through `escapeHtml`
   because product labels and notes are free text typed by staff.

   This module deliberately imports nothing. The unit tests run it under
   node's type stripping, which cannot resolve extensionless relative
   imports, so formatting helpers live here rather than in lib/commerce-totals. */

export type PurchaseOrderPrintLine = {
  label: string;
  ordered: number;
  received: number;
  unitCost: number;
};

export type PurchaseOrderPrintInput = {
  shop: {
    name: string;
    phone: string;
    email: string;
    address?: string;
  };
  order: {
    number: string;
    status: string;
    /* ISO timestamp the order was raised. */
    createdAt: string;
    /* "YYYY-MM-DD", an ISO timestamp, or empty when no date was set. */
    expected: string;
    notes: string;
    total: number;
    lines: PurchaseOrderPrintLine[];
  };
  vendor?: {
    name: string;
    contact?: string;
    phone?: string;
    email?: string;
  };
  /* ISO timestamp of the moment the printout was produced. */
  printedAt: string;
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/* BDT with the shop's grouping. Unit costs can carry paisa, so up to two
   decimals are kept; whole amounts print without a trailing ".00". */
export function formatPrintMoney(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-BD", {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(value);
}

const shopTimeZone = "Asia/Dhaka";

/* Dates are pinned to Dhaka time: a "YYYY-MM-DD" expected date parses as
   UTC midnight, which a browser west of UTC would otherwise show as the
   previous day. */
export function formatPrintDate(value: string, withTime = false): string {
  if (!value) return "Not set";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en-BD", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    timeZone: shopTimeZone,
    ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}),
  }).format(date);
}

function formatCount(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return new Intl.NumberFormat("en-BD", { maximumFractionDigits: 3 }).format(
    value,
  );
}

function orDash(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  return trimmed ? escapeHtml(trimmed) : "—";
}

const styles = `
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 24px;
    font: 13px/1.45 "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    color: #111;
    background: #fff;
  }
  .sheet { max-width: 760px; margin: 0 auto; }
  header { display: flex; justify-content: space-between; gap: 24px; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 12px; }
  header h1 { margin: 0; font-size: 20px; letter-spacing: 0.02em; }
  header p { margin: 2px 0 0; color: #333; }
  .doc-title { text-align: right; }
  .doc-title h2 { margin: 0; font-size: 22px; text-transform: uppercase; letter-spacing: 0.08em; }
  .doc-title .number { font-size: 16px; font-weight: 600; margin-top: 4px; }
  .meta { display: grid; grid-template-columns: repeat(2, 1fr); gap: 16px 32px; margin: 18px 0; }
  .meta dl { margin: 0; display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; }
  .meta dt { color: #555; }
  .meta dd { margin: 0; font-weight: 600; }
  .block h3 { margin: 0 0 6px; font-size: 11px; text-transform: uppercase; letter-spacing: 0.08em; color: #555; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { padding: 7px 8px; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; }
  th { background: #f2f2f2; font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #333; }
  th.num, td.num { text-align: right; white-space: nowrap; }
  tfoot td { border-bottom: none; border-top: 2px solid #111; font-weight: 700; font-size: 14px; }
  .notes { margin-top: 18px; white-space: pre-wrap; }
  .signatures { display: grid; grid-template-columns: 1fr 1fr; gap: 48px; margin-top: 56px; }
  .signatures div { border-top: 1px solid #111; padding-top: 6px; color: #333; }
  footer { margin-top: 32px; font-size: 11px; color: #666; display: flex; justify-content: space-between; }
  @page { size: A4; margin: 14mm; }
  @media print {
    body { padding: 0; }
    .sheet { max-width: none; }
    thead { display: table-header-group; }
    tr { page-break-inside: avoid; }
  }
`;

export function purchaseOrderPrintHtml(input: PurchaseOrderPrintInput): string {
  const { shop, order, vendor } = input;
  const number = escapeHtml(order.number);

  const rows = order.lines
    .map((line, index) => {
      const lineTotal = line.ordered * line.unitCost;
      return `<tr>
        <td class="num">${index + 1}</td>
        <td>${escapeHtml(line.label)}</td>
        <td class="num">${formatCount(line.ordered)}</td>
        <td class="num">${formatCount(line.received)}</td>
        <td class="num">${formatPrintMoney(line.unitCost)}</td>
        <td class="num">${formatPrintMoney(lineTotal)}</td>
      </tr>`;
    })
    .join("\n");

  const vendorBlock = vendor
    ? `<dl>
        <dt>Vendor</dt><dd>${escapeHtml(vendor.name)}</dd>
        <dt>Contact</dt><dd>${orDash(vendor.contact)}</dd>
        <dt>Phone</dt><dd>${orDash(vendor.phone)}</dd>
        <dt>Email</dt><dd>${orDash(vendor.email)}</dd>
      </dl>`
    : `<dl><dt>Vendor</dt><dd>—</dd></dl>`;

  const notes = order.notes.trim();

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${number} — Purchase order — ${escapeHtml(shop.name)}</title>
<style>${styles}</style>
</head>
<body>
<div class="sheet">
  <header>
    <div>
      <h1>${escapeHtml(shop.name)}</h1>
      ${shop.address ? `<p>${escapeHtml(shop.address)}</p>` : ""}
      <p>${escapeHtml(shop.phone)} · ${escapeHtml(shop.email)}</p>
    </div>
    <div class="doc-title">
      <h2>Purchase order</h2>
      <div class="number">${number}</div>
    </div>
  </header>

  <section class="meta">
    <div class="block">
      <h3>Order</h3>
      <dl>
        <dt>Raised</dt><dd>${escapeHtml(formatPrintDate(order.createdAt, true))}</dd>
        <dt>Expected delivery</dt><dd>${escapeHtml(formatPrintDate(order.expected))}</dd>
        <dt>Status</dt><dd>${escapeHtml(order.status)}</dd>
      </dl>
    </div>
    <div class="block">
      <h3>Supplier</h3>
      ${vendorBlock}
    </div>
  </section>

  <table>
    <thead>
      <tr>
        <th class="num">#</th>
        <th>Product</th>
        <th class="num">Ordered</th>
        <th class="num">Received</th>
        <th class="num">Unit cost (BDT)</th>
        <th class="num">Line total (BDT)</th>
      </tr>
    </thead>
    <tbody>
${rows || `      <tr><td colspan="6">No lines on this order.</td></tr>`}
    </tbody>
    <tfoot>
      <tr>
        <td colspan="5" class="num">Grand total (BDT)</td>
        <td class="num">${formatPrintMoney(order.total)}</td>
      </tr>
    </tfoot>
  </table>

  <section class="notes block">
    <h3>Notes</h3>
    <div>${notes ? escapeHtml(notes) : "—"}</div>
  </section>

  <section class="signatures">
    <div>Prepared by</div>
    <div>Received by</div>
  </section>

  <footer>
    <span>${escapeHtml(shop.name)} · ${number}</span>
    <span>Printed ${escapeHtml(formatPrintDate(input.printedAt, true))}</span>
  </footer>
</div>
</body>
</html>`;
}

/* Opens the printout in its own tab and hands it to the browser's print
   dialog. Returns false when the browser blocked the pop-up, so the caller
   can tell the user to allow it rather than silently printing nothing. */
export function printPurchaseOrder(input: PurchaseOrderPrintInput): boolean {
  if (typeof window === "undefined") return false;
  /* Not opened with the "noopener" feature: the spec makes window.open
     return null in that case, which would look exactly like a blocked
     pop-up and leave nothing to write into. The opener link is cut by hand
     instead, once the window exists. */
  const popup = window.open("", "_blank");
  if (!popup) return false;
  popup.opener = null;
  const html = purchaseOrderPrintHtml(input);
  popup.document.open();
  popup.document.write(html);
  popup.document.close();
  const run = () => {
    popup.focus();
    popup.print();
  };
  if (popup.document.readyState === "complete") {
    run();
  } else {
    popup.addEventListener("load", run, { once: true });
  }
  return true;
}
