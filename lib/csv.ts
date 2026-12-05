export type CsvCell = string | number | boolean | null | undefined;

function escapeSpreadsheetFormula(value: string) {
  return /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
}

function serializeCell(value: CsvCell) {
  const text =
    value === null || value === undefined
      ? ""
      : typeof value === "string"
        ? escapeSpreadsheetFormula(value)
        : String(value);

  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function buildCsv(headers: string[], rows: CsvCell[][]) {
  if (!headers.length) {
    throw new Error("CSV exports need at least one column.");
  }

  const invalidRow = rows.find((row) => row.length !== headers.length);
  if (invalidRow) {
    throw new Error("Every CSV row must match the header column count.");
  }

  return [headers, ...rows]
    .map((row) => row.map(serializeCell).join(","))
    .join("\r\n")
    .concat("\r\n");
}

export function downloadCsv(filename: string, csv: string) {
  const safeFilename = filename
    .replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const finalFilename = `${safeFilename || "adhel-export"}.csv`;
  const url = URL.createObjectURL(
    new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" }),
  );
  const anchor = document.createElement("a");

  anchor.href = url;
  anchor.download = finalFilename;
  anchor.hidden = true;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
