/* What kind of code a barcode string is. The staff portal reads this when it
   prints a label or files a scan; the MCP tools read it when an AI client
   types or pastes a code in. Both share this one reading so a 13-digit retail
   pack lands as EAN_13 whichever door it came through — a barcode recorded as
   MANUAL still scans, but it stops the label printer from checking digits and
   makes the stored symbology a lie. */

export type BarcodeSymbology =
  | "EAN_13"
  | "EAN_8"
  | "UPC_A"
  | "UPC_E"
  | "CODE_128"
  | "QR"
  | "MANUAL";

export function inferBarcodeSymbology(value: string): BarcodeSymbology {
  const normalized = value.trim();
  if (/^\d{13}$/.test(normalized)) return "EAN_13";
  if (/^\d{12}$/.test(normalized)) return "UPC_A";
  if (/^\d{8}$/.test(normalized)) return "EAN_8";
  if (/^\d{6}$/.test(normalized)) return "UPC_E";
  if (/^https?:\/\//i.test(normalized)) return "QR";
  if (/^[\x20-\x7E]+$/.test(normalized)) return "CODE_128";
  return "MANUAL";
}
