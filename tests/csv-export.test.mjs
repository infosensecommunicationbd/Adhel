import assert from "node:assert/strict";
import test from "node:test";
import { buildCsv } from "../lib/csv.ts";

test("CSV export quotes commas, newlines, and embedded quotes", () => {
  const csv = buildCsv(
    ["Name", "Value"],
    [
      ["Rice, 5 kg", 42],
      ['Say "hello"', "line 1\nline 2"],
    ],
  );

  assert.equal(
    csv,
    'Name,Value\r\n"Rice, 5 kg",42\r\n"Say ""hello""","line 1\nline 2"\r\n',
  );
});

test("CSV export neutralizes spreadsheet formulas without changing numbers", () => {
  const csv = buildCsv(
    ["Code", "Quantity"],
    [
      ["=SUM(B1:B2)", -4],
      ["@external", 2],
    ],
  );

  assert.equal(
    csv,
    "Code,Quantity\r\n'=SUM(B1:B2),-4\r\n'@external,2\r\n",
  );
});

test("CSV export rejects rows with the wrong number of columns", () => {
  assert.throws(
    () => buildCsv(["One", "Two"], [["only one"]]),
    /header column count/,
  );
});
