import assert from "node:assert/strict";
import test from "node:test";
import {
  CODE128_STOP,
  CODE128_WIDTHS,
  code128Bars,
  encodeCode128,
} from "../lib/barcode/code128.ts";
import { createScanBuffer } from "../lib/barcode/scan-input.ts";
import { inferBarcodeSymbology } from "../lib/barcode/symbology.ts";

/* The width table is the part a typo would silently break: a wrong digit
   still renders plausible-looking bars that no scanner reads. Code 128's
   structure makes typos detectable — every symbol is six elements, 11
   modules, with an even count of dark modules, and no two symbols share a
   pattern. */
test("code 128 width table holds 106 structurally valid unique symbols", () => {
  assert.equal(CODE128_WIDTHS.length, 106);
  const seen = new Set();
  for (const pattern of CODE128_WIDTHS) {
    assert.match(pattern, /^[1-4]{6}$/);
    const digits = [...pattern].map(Number);
    assert.equal(digits.reduce((sum, digit) => sum + digit, 0), 11);
    const darkModules = digits[0] + digits[2] + digits[4];
    assert.equal(darkModules % 2, 0, `odd parity in ${pattern}`);
    assert.ok(!seen.has(pattern), `duplicate pattern ${pattern}`);
    seen.add(pattern);
  }
  /* Stop symbol: 13 modules, four bars, even parity. */
  assert.match(CODE128_STOP, /^[1-4]{7}$/);
  const stop = [...CODE128_STOP].map(Number);
  assert.equal(stop.reduce((sum, digit) => sum + digit, 0), 13);
  assert.equal((stop[0] + stop[2] + stop[4] + stop[6]) % 2, 0);
});

test("well-known symbols sit at their assigned values", () => {
  assert.equal(CODE128_WIDTHS[0], "212222"); // space
  assert.equal(CODE128_WIDTHS[99], "113141"); // CODE C
  assert.equal(CODE128_WIDTHS[100], "114131"); // CODE B
  assert.equal(CODE128_WIDTHS[104], "211214"); // Start B
  assert.equal(CODE128_WIDTHS[105], "211232"); // Start C
});

function checksumOf(codes) {
  return (
    codes.reduce(
      (sum, code, position) => sum + code * Math.max(position, 1),
      0,
    ) % 103
  );
}

test("alphanumeric SKUs encode in set B with a valid checksum", () => {
  const codes = encodeCode128("AB-12");
  assert.ok(codes);
  const body = codes.slice(0, -1);
  /* Start B, then each character as ASCII minus 32. */
  assert.deepEqual(body, [104, 33, 34, 13, 17, 18]);
  assert.equal(codes.at(-1), checksumOf(body));
});

test("digit runs compress into set C pairs", () => {
  const evenRun = encodeCode128("12345678");
  assert.ok(evenRun);
  assert.deepEqual(evenRun.slice(0, -1), [105, 12, 34, 56, 78]);
  assert.equal(evenRun.at(-1), checksumOf(evenRun.slice(0, -1)));

  /* An odd tail digit falls back to set B rather than losing the pairing. */
  const oddRun = encodeCode128("12345");
  assert.ok(oddRun);
  assert.deepEqual(oddRun.slice(0, -1), [105, 12, 34, 100, 21]);

  /* A run inside letters switches to C and back. */
  const mixed = encodeCode128("AB1234CD");
  assert.ok(mixed);
  assert.deepEqual(mixed.slice(0, -1), [104, 33, 34, 99, 12, 34, 100, 35, 36]);
});

test("unencodable values return null instead of a broken barcode", () => {
  assert.equal(encodeCode128(""), null);
  assert.equal(encodeCode128("চাল"), null);
  assert.equal(code128Bars(""), null);
});

test("bar geometry covers every module exactly once", () => {
  const value = "ADH-RICE-5KG";
  const codes = encodeCode128(value);
  const geometry = code128Bars(value);
  assert.ok(codes && geometry);

  const patterns = [...codes.map((code) => CODE128_WIDTHS[code]), CODE128_STOP];
  const totalModules = patterns
    .flatMap((pattern) => [...pattern].map(Number))
    .reduce((sum, digit) => sum + digit, 0);
  assert.equal(geometry.width, totalModules);

  /* Three bars per symbol, four in the stop. */
  assert.equal(geometry.bars.length, codes.length * 3 + 4);
  assert.equal(geometry.bars[0].x, 0);
  const last = geometry.bars.at(-1);
  assert.equal(last.x + last.width, geometry.width);
});

test("a scanner-speed burst ending in Enter reads out as a code", () => {
  const buffer = createScanBuffer();
  let result = null;
  const code = "ADH-EGGS-12";
  [...code].forEach((char, index) => {
    result = buffer.feed(char, index * 15);
  });
  assert.equal(result, null);
  assert.equal(buffer.feed("Enter", code.length * 15), code);
});

test("human-paced typing never reads as a scan", () => {
  const buffer = createScanBuffer();
  [..."RICE"].forEach((char, index) => buffer.feed(char, index * 200));
  assert.equal(buffer.feed("Enter", 900), null);
});

test("shift keys pass through and control keys reset the burst", () => {
  const withShift = createScanBuffer();
  withShift.feed("Shift", 0);
  withShift.feed("A", 5);
  withShift.feed("Shift", 10);
  withShift.feed("B", 15);
  withShift.feed("1", 25);
  withShift.feed("2", 35);
  assert.equal(withShift.feed("Enter", 45), "AB12");

  const withArrow = createScanBuffer();
  [..."AB12"].forEach((char, index) => withArrow.feed(char, index * 10));
  withArrow.feed("ArrowDown", 45);
  assert.equal(withArrow.feed("Enter", 50), null);
});

test("a pause restarts the burst and Tab terminates like Enter", () => {
  const buffer = createScanBuffer();
  buffer.feed("A", 0);
  buffer.feed("B", 10);
  /* The pause throws away AB; the fast tail is the real scan. */
  [..."CDEF"].forEach((char, index) => buffer.feed(char, 800 + index * 10));
  assert.equal(buffer.feed("Tab", 840), "CDEF");

  const short = createScanBuffer();
  [..."123"].forEach((char, index) => short.feed(char, index * 10));
  assert.equal(short.feed("Enter", 30), null);
});

/* The portal (label printing, scan handling) and the MCP tools (codes an AI
   client types in) now read this one function, so a barcode is filed the same
   way whichever door it came through. */
test("symbology is read from the shape of the code itself", () => {
  assert.equal(inferBarcodeSymbology("8889779150138"), "EAN_13");
  assert.equal(inferBarcodeSymbology("012345678905"), "UPC_A");
  assert.equal(inferBarcodeSymbology("96385074"), "EAN_8");
  assert.equal(inferBarcodeSymbology("123456"), "UPC_E");
  assert.equal(inferBarcodeSymbology("https://adhel-one.vercel.app/p/1"), "QR");
  assert.equal(inferBarcodeSymbology("ADM-OIL-5L"), "CODE_128");
  /* Surrounding whitespace is a scanner artefact, not a different code. */
  assert.equal(inferBarcodeSymbology("  8889779150138  "), "EAN_13");
  /* Non-ASCII cannot be encoded as Code 128, so it stays hand-entered. */
  assert.equal(inferBarcodeSymbology("সয়াবিন"), "MANUAL");
});

/* A generated SKU is what a variant gets when no printed code exists, and it
   must come back as Code 128 — that is what the label renderer encodes. */
test("a generated SKU is a printable Code 128 payload", () => {
  const sku = "ADM-RICE-1KG";
  assert.equal(inferBarcodeSymbology(sku), "CODE_128");
  assert.ok(encodeCode128(sku));
});
