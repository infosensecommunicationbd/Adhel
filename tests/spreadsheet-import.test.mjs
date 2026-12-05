import assert from "node:assert/strict";
import test from "node:test";
import {
  excelSerialToText,
  parseDelimitedText,
  readSpreadsheet,
  toTable,
} from "../lib/spreadsheet.ts";
import {
  buildImportPreview,
  importTemplate,
  parseAmount,
  parseBooleanValue,
  parseDateValue,
  parsePaymentMethod,
} from "../app/staff-portal/import-data.ts";
import { generateSku } from "../app/staff-portal/admin-data.ts";
import { convertQuantity } from "../lib/quantity-units.ts";

/* ------------------------------------------------------------ zip fixtures */

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  return (crc ^ 0xffffffff) >>> 0;
}

async function deflateRaw(bytes) {
  const stream = new Response(bytes).body.pipeThrough(
    new CompressionStream("deflate-raw"),
  );
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/* Writes a real ZIP so the reader is exercised end to end rather than against
   a mock: one entry stored, the rest deflated, which is what Excel emits. */
async function makeZip(files) {
  const encoder = new TextEncoder();
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const file of files) {
    const name = encoder.encode(file.name);
    const raw = encoder.encode(file.text);
    const compressed = file.stored ? raw : await deflateRaw(raw);
    const method = file.stored ? 0 : 8;
    const crc = crc32(raw);

    const local = new Uint8Array(30 + name.length + compressed.length);
    const localView = new DataView(local.buffer);
    localView.setUint32(0, 0x04034b50, true);
    localView.setUint16(4, 20, true);
    localView.setUint16(8, method, true);
    localView.setUint32(14, crc, true);
    localView.setUint32(18, compressed.length, true);
    localView.setUint32(22, raw.length, true);
    localView.setUint16(26, name.length, true);
    local.set(name, 30);
    local.set(compressed, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const centralView = new DataView(central.buffer);
    centralView.setUint32(0, 0x02014b50, true);
    centralView.setUint16(4, 20, true);
    centralView.setUint16(6, 20, true);
    centralView.setUint16(10, method, true);
    centralView.setUint32(16, crc, true);
    centralView.setUint32(20, compressed.length, true);
    centralView.setUint32(24, raw.length, true);
    centralView.setUint16(28, name.length, true);
    centralView.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);

    offset += local.length;
  }

  const directorySize = centrals.reduce((sum, entry) => sum + entry.length, 0);
  const end = new Uint8Array(22);
  const endView = new DataView(end.buffer);
  endView.setUint32(0, 0x06054b50, true);
  endView.setUint16(8, files.length, true);
  endView.setUint16(10, files.length, true);
  endView.setUint32(12, directorySize, true);
  endView.setUint32(16, offset, true);

  const total =
    locals.reduce((sum, entry) => sum + entry.length, 0) + directorySize + 22;
  const zip = new Uint8Array(total);
  let at = 0;
  for (const chunk of [...locals, ...centrals, end]) {
    zip.set(chunk, at);
    at += chunk.length;
  }
  return zip;
}

function asFile(name, bytes) {
  return {
    name,
    arrayBuffer: async () =>
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
  };
}

/* --------------------------------------------------------------- delimited */

test("CSV rows survive quotes, embedded newlines, and a BOM", () => {
  const rows = parseDelimitedText(
    '﻿Product,Sell price\r\n"Rice, 5 kg",520\r\n"Say ""hi""","line 1\nline 2"\r\n',
  );

  assert.deepEqual(rows, [
    ["Product", "Sell price"],
    ["Rice, 5 kg", "520"],
    ['Say "hi"', "line 1\nline 2"],
  ]);
});

test("a semicolon export is read without being told the delimiter", () => {
  const rows = parseDelimitedText("Product;Sell price\nRice;520\n");
  assert.deepEqual(rows, [
    ["Product", "Sell price"],
    ["Rice", "520"],
  ]);
});

test("a comma inside a quoted field does not outvote the real delimiter", () => {
  const rows = parseDelimitedText('Product\tNotes\nRice\t"one, two, three"\n');
  assert.deepEqual(rows, [
    ["Product", "Notes"],
    ["Rice", "one, two, three"],
  ]);
});

test("the table keeps spreadsheet line numbers through blank rows", () => {
  const table = toTable([
    [],
    ["Product", "Sell price"],
    ["Rice", "520"],
    ["", ""],
    ["Oil", "185"],
  ]);

  assert.deepEqual(table.headers, ["Product", "Sell price"]);
  assert.deepEqual(
    table.rows.map((row) => [row.line, row.cells[0]]),
    [
      [3, "Rice"],
      [5, "Oil"],
    ],
  );
});

/* -------------------------------------------------------------------- xlsx */

const dateSerial = Math.round(Date.UTC(2026, 11, 25) / 86_400_000) + 25569;

function sampleWorkbook() {
  return makeZip([
    {
      name: "xl/workbook.xml",
      stored: true,
      text: '<workbook><sheets><sheet name="Stock" sheetId="1" r:id="rId1"/></sheets></workbook>',
    },
    {
      name: "xl/_rels/workbook.xml.rels",
      text: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    },
    {
      name: "xl/sharedStrings.xml",
      text:
        "<sst><si><t>Product</t></si><si><t>SKU</t></si><si><t>Sell price</t></si>" +
        "<si><t>Expected date</t></si><si><r><t>Miniket</t></r><r><t> Rice</t></r></si>" +
        "<si><t>ADM-RIC-5KG</t></si></sst>",
    },
    {
      name: "xl/styles.xml",
      text: '<styleSheet><cellXfs count="2"><xf numFmtId="0"/><xf numFmtId="14"/></cellXfs></styleSheet>',
    },
    {
      name: "xl/worksheets/sheet1.xml",
      text:
        "<worksheet><sheetData>" +
        '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c>' +
        '<c r="C1" t="s"><v>2</v></c><c r="D1" t="inlineStr"><is><t>Expected date</t></is></c></row>' +
        '<row r="3"><c r="A3" t="s"><v>4</v></c><c r="B3" t="s"><v>5</v></c>' +
        `<c r="C3"><v>519.99999999999994</v></c><c r="D3" s="1"><v>${dateSerial}</v></c></row>` +
        "</sheetData></worksheet>",
    },
  ]);
}

test("an xlsx workbook is unzipped and read without a parser dependency", async () => {
  const grid = await readSpreadsheet(asFile("stock.xlsx", await sampleWorkbook()));

  assert.equal(grid.sheetName, "Stock");
  assert.deepEqual(grid.rows[0], ["Product", "SKU", "Sell price", "Expected date"]);
  /* Row 2 is missing from the XML entirely; its place is kept so the line
     numbers staff see match the spreadsheet. */
  assert.deepEqual(grid.rows[1], []);
  assert.deepEqual(grid.rows[2], [
    "Miniket Rice",
    "ADM-RIC-5KG",
    "520",
    "2026-12-25",
  ]);
});

test("an .xls file is refused with an instruction rather than a parse error", async () => {
  const legacy = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0]);
  await assert.rejects(
    () => readSpreadsheet(asFile("old.xls", legacy)),
    /save as \.xlsx or CSV/,
  );
});

test("a file whose extension lies is read by its bytes", async () => {
  const csv = new TextEncoder().encode("Product,Sell price\nRice,520\n");
  const grid = await readSpreadsheet(asFile("stock.xlsx", csv));
  assert.deepEqual(grid.rows[1], ["Rice", "520"]);
});

test("Excel day counts become dates, with and without a time", () => {
  assert.equal(excelSerialToText(dateSerial), "2026-12-25");
  assert.equal(excelSerialToText(dateSerial + 0.5), "2026-12-25 12:00:00");
});

/* ------------------------------------------------------------ value typing */

test("money is read whichever way the separators fall", () => {
  assert.equal(parseAmount("৳ 1,250.50"), 1250.5);
  assert.equal(parseAmount("1.250,50"), 1250.5);
  assert.equal(parseAmount("1,5"), 1.5);
  assert.equal(parseAmount("1,500"), 1500);
  assert.equal(parseAmount("(240)"), -240);
  assert.equal(parseAmount(""), null);
  assert.equal(parseAmount("n/a"), null);
});

test("dates are read day-first, and a stray serial still works", () => {
  assert.equal(parseDateValue("25/12/2026"), "2026-12-25");
  assert.equal(parseDateValue("2026-12-25"), "2026-12-25");
  assert.equal(parseDateValue("5-1-27"), "2027-01-05");
  assert.equal(parseDateValue(String(dateSerial)), "2026-12-25");
  assert.equal(parseDateValue("32/13/2026"), null);
});

test("yes/no columns and payment names are understood", () => {
  assert.equal(parseBooleanValue("", true), true);
  assert.equal(parseBooleanValue("Hidden", true), false);
  assert.equal(parsePaymentMethod("Cash on delivery"), "cash_on_delivery");
  assert.equal(parsePaymentMethod("baki"), "due");
  assert.equal(parsePaymentMethod("cheque"), null);
});

/* ----------------------------------------------------------------- preview */

const units = ["kg", "g", "ltr", "ml", "piece", "dozen", "pack"];

function normalizeUnit(value) {
  const raw = value.trim().toLowerCase();
  if (raw === "gram" || raw === "gm") return "g";
  if (raw === "litre" || raw === "liter" || raw === "l") return "ltr";
  if (raw === "kilogram") return "kg";
  return units.includes(raw) ? raw : "";
}

function context(overrides = {}) {
  return {
    variants: [],
    categories: [],
    vendors: [],
    customers: [],
    units,
    groups: ["A", "B", "C", "D", "E"],
    generateSku,
    convertQuantity,
    normalizeUnit,
    ...overrides,
  };
}

function variant(overrides = {}) {
  return {
    id: "v1",
    productId: "p1",
    product: "Miniket Rice",
    variant: "5 KG",
    sku: "ADM-RIC-5KG",
    barcode: "8901234567890",
    unitName: "kg",
    price: 520,
    available: 40,
    published: true,
    ...overrides,
  };
}

function table(headers, rows) {
  return {
    headers,
    rows: rows.map((cells, index) => ({ line: index + 2, cells })),
  };
}

test("a missing required column blocks the whole file and says which", () => {
  const preview = buildImportPreview(
    "products",
    table(["Product", "Variant"], [["Rice", "5 KG"]]),
    context(),
  );

  assert.deepEqual(preview.missingRequired, ["Sell price"]);
  assert.equal(preview.units.length, 0);
});

test("headers are matched however they are spelled, and extras are named", () => {
  const preview = buildImportPreview(
    "products",
    table(
      ["ITEM NAME", "pack_size", "UoM", "Selling Price (BDT)", "Shelf"],
      [["Soybean Oil", "1 LTR", "litre", "185", "3B"]],
    ),
    context(),
  );

  assert.deepEqual(preview.missingRequired, []);
  assert.deepEqual(preview.unmatchedHeaders, ["Shelf"]);
  assert.equal(preview.units.length, 1);
  assert.equal(preview.units[0].product.variants[0].unit, "ltr");
});

test("rows repeating a product name become one product with its variants", () => {
  const preview = buildImportPreview(
    "products",
    table(
      ["Product", "Variant", "Unit", "Sell price", "Category", "Opening stock", "Stock unit"],
      [
        ["Miniket Rice", "5 KG", "kg", "520", "Rice & Grains", "40", "kg"],
        ["Miniket Rice", "25 KG", "kg", "2500", "", "8000", "g"],
        ["Soybean Oil", "1 LTR", "ltr", "185", "Cooking Oil", "", ""],
      ],
    ),
    context(),
  );

  assert.equal(preview.units.length, 2);
  const [rice, oil] = preview.units;
  assert.equal(rice.product.product, "Miniket Rice");
  assert.deepEqual(rice.lines, [2, 3]);
  assert.equal(rice.product.categoryName, "Rice & Grains");
  assert.deepEqual(
    rice.product.variants.map((entry) => [entry.variant, entry.openingStock]),
    [
      ["5 KG", 40],
      /* 8000 g of a product sold by the kg is 8 kg. */
      ["25 KG", 8],
    ],
  );
  /* Blank SKUs are filled in, uniquely, in the house style. */
  assert.equal(rice.product.variants[0].sku, "ADM-RIC-5KG");
  assert.equal(rice.product.variants[1].sku, "ADM-RIC-25KG");
  assert.equal(oil.product.variants[0].sku, "ADM-OIL-1LTR");
});

test("a product already in the catalog gains variants instead of a duplicate", () => {
  const preview = buildImportPreview(
    "products",
    table(
      ["Product", "Variant", "Unit", "Sell price"],
      [
        ["Miniket Rice", "10 KG", "kg", "1050"],
        ["Miniket Rice", "5 KG", "kg", "520"],
      ],
    ),
    context({ variants: [variant()] }),
  );

  assert.equal(preview.units.length, 1);
  assert.equal(preview.units[0].product.existingProductId, "p1");
  assert.deepEqual(
    preview.units[0].product.variants.map((entry) => entry.variant),
    ["10 KG"],
  );
  /* The 5 KG row is refused rather than silently creating a second one. */
  assert.match(preview.rows[1].errors.join(" "), /already has a 5 KG variant/);
  assert.equal(preview.blockedRows, 1);
});

test("a SKU already in use is refused, and a bad unit lists the good ones", () => {
  const preview = buildImportPreview(
    "products",
    table(
      ["Product", "Variant", "Unit", "SKU", "Sell price"],
      [
        ["Basmati Rice", "5 KG", "kg", "adm-ric-5kg", "700"],
        ["Basmati Rice", "1 KG", "sack", "", "150"],
      ],
    ),
    context({ variants: [variant()] }),
  );

  assert.match(preview.rows[0].errors.join(" "), /ADM-RIC-5KG is already in use/);
  assert.match(preview.rows[1].errors.join(" "), /not a unit we sell in/);
  assert.equal(preview.units.length, 0);
});

test("compare-at below the sell price is refused", () => {
  const preview = buildImportPreview(
    "products",
    table(["Product", "Sell price", "Compare at"], [["Sugar", "120", "100"]]),
    context(),
  );

  assert.match(preview.rows[0].errors.join(" "), /at least the sell price/);
});

test("order rows sharing a reference become one order priced from the catalog", () => {
  const preview = buildImportPreview(
    "orders",
    table(
      ["Order ref", "Customer", "Phone", "Payment", "SKU", "Quantity", "Unit", "Unit price"],
      [
        ["INV-1", "Samira Khan", "01711000111", "Cash", "ADM-RIC-5KG", "2", "kg", ""],
        ["INV-1", "Samira Khan", "01711000111", "Cash", "ADM-OIL-1LTR", "3", "", "180"],
        ["INV-2", "Rahim Store", "01822000222", "Due", "ADM-RIC-5KG", "1", "kg", ""],
      ],
    ),
    context({
      variants: [
        variant(),
        variant({
          id: "v2",
          productId: "p2",
          product: "Soybean Oil",
          variant: "1 LTR",
          sku: "ADM-OIL-1LTR",
          barcode: "",
          unitName: "ltr",
          price: 185,
          available: 60,
        }),
      ],
    }),
  );

  assert.equal(preview.units.length, 2);
  const [first, second] = preview.units;
  assert.equal(first.order.lines.length, 2);
  /* 2 kg at the catalog 520, plus 3 ltr at the negotiated 180. */
  assert.equal(first.order.total, 2 * 520 + 3 * 180);
  assert.equal(first.order.lines[1].price, 180);
  assert.equal(second.order.paymentMethod, "due");
  assert.deepEqual(second.lines, [4]);
});

test("a file cannot sell more stock than exists, counting every order in it", () => {
  const preview = buildImportPreview(
    "orders",
    table(
      ["Order ref", "SKU", "Quantity", "Payment"],
      [
        ["INV-1", "ADM-RIC-5KG", "30", "Cash"],
        ["INV-2", "ADM-RIC-5KG", "30", "Cash"],
      ],
    ),
    context({ variants: [variant({ available: 40 })] }),
  );

  assert.equal(preview.rows[0].errors.length, 0);
  assert.match(
    preview.rows[1].errors.join(" "),
    /already claimed earlier in this file/,
  );
  assert.equal(preview.units.length, 1);
});

test("a due sale without a phone number, and a hidden product, are refused", () => {
  const preview = buildImportPreview(
    "orders",
    table(
      ["SKU", "Quantity", "Payment"],
      [
        ["ADM-RIC-5KG", "1", "Due"],
        ["ADM-OIL-1LTR", "1", "Cash"],
      ],
    ),
    context({
      variants: [
        variant(),
        variant({
          id: "v2",
          sku: "ADM-OIL-1LTR",
          barcode: "",
          product: "Soybean Oil",
          published: false,
        }),
      ],
    }),
  );

  assert.match(preview.rows[0].errors.join(" "), /needs the customer's phone/);
  assert.match(preview.rows[1].errors.join(" "), /hidden and cannot be sold/);
  assert.equal(preview.units.length, 0);
});

test("an order line can be matched by barcode when no SKU is to hand", () => {
  const preview = buildImportPreview(
    "orders",
    table(["SKU", "Quantity"], [["8901234567890", "2"]]),
    context({ variants: [variant()] }),
  );

  assert.equal(preview.units.length, 1);
  assert.equal(preview.units[0].order.lines[0].sku, "ADM-RIC-5KG");
});

test("purchase order rows group by reference and convert to the stored unit", () => {
  const preview = buildImportPreview(
    "purchase_orders",
    table(
      ["PO ref", "Vendor", "Expected date", "SKU", "Quantity", "Unit", "Unit cost"],
      [
        ["PO-1", "Fresh Agro Ltd", "25/12/2026", "ADM-RIC-5KG", "500", "kg", "470"],
        ["PO-1", "Fresh Agro Ltd", "25/12/2026", "ADM-RIC-25KG", "4000", "g", "460"],
      ],
    ),
    context({
      vendors: [{ id: "s1", name: "fresh agro ltd", active: true }],
      variants: [
        variant(),
        variant({ id: "v2", sku: "ADM-RIC-25KG", variant: "25 KG", barcode: "" }),
      ],
    }),
  );

  assert.equal(preview.units.length, 1);
  const order = preview.units[0].purchaseOrder;
  assert.equal(order.vendorId, "s1");
  assert.equal(order.expectedAt, "2026-12-25");
  assert.deepEqual(
    order.lines.map((line) => [line.variantId, line.quantity]),
    [
      ["v1", 500],
      ["v2", 4],
    ],
  );
  assert.equal(order.total, 500 * 470 + 4 * 460);
});

test("purchase orders refuse an unknown vendor and a repeated product", () => {
  const preview = buildImportPreview(
    "purchase_orders",
    table(
      ["PO ref", "Vendor", "SKU", "Quantity", "Unit cost"],
      [
        ["PO-1", "Fresh Agro Ltd", "ADM-RIC-5KG", "10", "470"],
        ["PO-1", "Fresh Agro Ltd", "ADM-RIC-5KG", "5", "470"],
        ["PO-2", "Nobody Ltd", "ADM-RIC-5KG", "5", "470"],
      ],
    ),
    context({
      vendors: [{ id: "s1", name: "Fresh Agro Ltd", active: true }],
      variants: [variant()],
    }),
  );

  assert.equal(preview.rows[0].errors.length, 0);
  assert.match(preview.rows[1].errors.join(" "), /on this purchase order twice/);
  assert.match(preview.rows[2].errors.join(" "), /No vendor named Nobody Ltd/);
  assert.equal(preview.units.length, 1);
  assert.equal(preview.units[0].purchaseOrder.lines.length, 1);
});

test("customers need a name and an unused phone number", () => {
  const preview = buildImportPreview(
    "customers",
    table(
      ["Customer", "Phone", "City"],
      [
        ["Samira Khan", "01711000111", ""],
        ["Repeat Person", "01711000111", ""],
        ["Known Person", "01822000222", "Khulna"],
        ["", "01933000333", ""],
      ],
    ),
    context({ customers: [{ name: "Known Person", phone: "01822000222" }] }),
  );

  assert.equal(preview.units.length, 1);
  assert.equal(preview.units[0].customer.city, "Dhaka");
  assert.equal(preview.units[0].customer.addressLine1, "In-store");
  assert.match(preview.rows[1].errors.join(" "), /already belongs to a customer/);
  assert.match(preview.rows[2].errors.join(" "), /already belongs to a customer/);
  assert.match(preview.rows[3].errors.join(" "), /name is required/);
});

test("vendors are refused when the name is already on the list", () => {
  const preview = buildImportPreview(
    "vendors",
    table(
      ["Vendor", "Company type", "Group"],
      [
        ["New Supplies Ltd", "Distributor", "B"],
        ["fresh agro ltd", "Wholesaler", ""],
        ["Bad Group Ltd", "", "Z"],
      ],
    ),
    context({ vendors: [{ id: "s1", name: "Fresh Agro Ltd", active: true }] }),
  );

  assert.equal(preview.units.length, 1);
  assert.equal(preview.units[0].vendor.companyType, "Distributor");
  assert.match(preview.rows[1].errors.join(" "), /is already a vendor/);
  assert.match(preview.rows[2].errors.join(" "), /Group must be one of A, B, C, D, E/);
});

test("every template has a heading for each column and matching sample rows", () => {
  for (const kind of ["products", "orders", "purchase_orders", "customers", "vendors"]) {
    const template = importTemplate(kind);
    assert.ok(template.headers.length > 0, `${kind} has headings`);
    assert.ok(template.rows.length > 0, `${kind} has samples`);
    for (const row of template.rows) {
      assert.equal(
        row.length,
        template.headers.length,
        `${kind} sample rows match the heading count`,
      );
    }
  }
});

test("the products template can be read back by the importer it came from", async () => {
  const template = importTemplate("products");
  const csv = [template.headers, ...template.rows]
    .map((row) => row.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(","))
    .join("\r\n");
  const grid = await readSpreadsheet(
    asFile("template.csv", new TextEncoder().encode(csv)),
  );
  const preview = buildImportPreview("products", toTable(grid.rows), context());

  assert.deepEqual(preview.missingRequired, []);
  assert.equal(preview.blockedRows, 0);
  /* Two rice rows fold into one product; the oil stands alone. */
  assert.equal(preview.units.length, 2);
});
