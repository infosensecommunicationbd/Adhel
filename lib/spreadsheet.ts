/* Reading spreadsheets staff hand us.
 *
 * Deliberately dependency-free. An .xlsx file is a ZIP of XML, and every
 * runtime this app targets — the browser, the Cloudflare Worker, and node in
 * the test suite — ships DecompressionStream and TextDecoder, so the whole
 * reader is a few hundred lines rather than a megabyte of SheetJS in the
 * bundle. Everything here is pure at the call boundary (bytes in, strings out)
 * so the tests exercise it without a DOM.
 *
 * Values always come back as trimmed strings. Typing is the importer's job:
 * this layer only has to answer "what did the cell say", and a SKU of 007 must
 * not become 7 on the way through. */

export type SheetGrid = {
  /* Name of the sheet the rows came from; shown back to staff so importing
     the wrong tab of a multi-sheet workbook is obvious. */
  sheetName: string;
  /* All sheet names in workbook order, so the dialog can say what it skipped. */
  sheetNames: string[];
  rows: string[][];
};

/* A browser File satisfies this; the tests pass a plain object. */
export type SpreadsheetSource = {
  name: string;
  arrayBuffer: () => Promise<ArrayBuffer>;
};

/* Guards against a mis-picked file locking up the tab. A 5 MB xlsx is already
   tens of thousands of rows. */
export const maxSpreadsheetBytes = 8 * 1024 * 1024;
export const maxSpreadsheetRows = 20_000;

/* ---------------------------------------------------------------- delimited */

function detectDelimiter(text: string): string {
  /* Count candidates in the first line only, ignoring quoted spans: a
     description field full of commas must not outvote a semicolon file, which
     is what Excel writes in several locales. */
  const candidates = [",", ";", "\t", "|"];
  const counts = new Map(candidates.map((value) => [value, 0]));
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        index += 1;
        continue;
      }
      quoted = !quoted;
      continue;
    }
    if (quoted) continue;
    if (char === "\n" || char === "\r") break;
    const seen = counts.get(char);
    if (seen !== undefined) counts.set(char, seen + 1);
  }

  let best = ",";
  let bestCount = 0;
  for (const candidate of candidates) {
    const count = counts.get(candidate) ?? 0;
    if (count > bestCount) {
      best = candidate;
      bestCount = count;
    }
  }
  return best;
}

/* RFC 4180 with the tolerances real files need: a BOM, either line ending, and
   a delimiter that is not always a comma. */
export function parseDelimitedText(input: string, delimiter?: string): string[][] {
  const text = input.replace(/^﻿/, "");
  if (text.trim() === "") return [];
  const separator = delimiter ?? detectDelimiter(text);

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;

  const endCell = () => {
    row.push(cell.trim());
    cell = "";
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          cell += '"';
          index += 1;
          continue;
        }
        quoted = false;
        continue;
      }
      cell += char;
      continue;
    }

    if (char === '"' && cell.trim() === "") {
      /* Only a quote at the start of a field opens a quoted span; a stray
         quote mid-value is just a character. */
      cell = "";
      quoted = true;
      continue;
    }
    if (char === separator) {
      endCell();
      continue;
    }
    if (char === "\r") {
      if (text[index + 1] === "\n") index += 1;
      endRow();
      continue;
    }
    if (char === "\n") {
      endRow();
      continue;
    }
    cell += char;
  }

  if (cell !== "" || row.length) endRow();
  return rows;
}

/* --------------------------------------------------------------------- zip */

const textDecoder = new TextDecoder();

/* Fed and drained through the stream directly rather than through Response:
   the entry is a view onto the whole archive, and every runtime here agrees on
   ReadableStream while their BodyInit definitions differ. */
async function inflateRaw(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const source = new ReadableStream<BufferSource>({
    start(controller) {
      controller.enqueue(bytes);
      controller.close();
    },
  });
  const reader = source
    .pipeThrough(new DecompressionStream("deflate-raw"))
    .getReader();

  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.length;
  }

  const inflated = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    inflated.set(chunk, at);
    at += chunk.length;
  }
  return inflated;
}

type ZipEntry = {
  method: number;
  compressedSize: number;
  localHeaderOffset: number;
};

/* Reads the central directory rather than scanning local headers: the central
   directory is the only place a streamed archive records true sizes. */
function readZipDirectory(view: DataView<ArrayBuffer>): Map<string, ZipEntry> {
  const length = view.byteLength;
  let eocd = -1;
  const earliest = Math.max(0, length - 66_000);
  for (let offset = length - 22; offset >= earliest; offset -= 1) {
    if (view.getUint32(offset, true) === 0x06054b50) {
      eocd = offset;
      break;
    }
  }
  if (eocd < 0) {
    throw new Error("This is not a readable .xlsx file.");
  }

  const entryCount = view.getUint16(eocd + 10, true);
  let directoryOffset = view.getUint32(eocd + 16, true);
  if (entryCount === 0xffff || directoryOffset === 0xffffffff) {
    throw new Error("This workbook is too large to read. Export it as CSV.");
  }

  const entries = new Map<string, ZipEntry>();
  for (let index = 0; index < entryCount; index += 1) {
    if (view.getUint32(directoryOffset, true) !== 0x02014b50) break;
    const method = view.getUint16(directoryOffset + 10, true);
    let compressedSize = view.getUint32(directoryOffset + 20, true);
    const nameLength = view.getUint16(directoryOffset + 28, true);
    const extraLength = view.getUint16(directoryOffset + 30, true);
    const commentLength = view.getUint16(directoryOffset + 32, true);
    let localHeaderOffset = view.getUint32(directoryOffset + 42, true);
    const name = textDecoder.decode(
      new Uint8Array(view.buffer, view.byteOffset + directoryOffset + 46, nameLength),
    );

    /* ZIP64 moves the oversized fields into an extra block, in a fixed order
       and only for the ones that overflowed. */
    if (compressedSize === 0xffffffff || localHeaderOffset === 0xffffffff) {
      let cursor = directoryOffset + 46 + nameLength;
      const extraEnd = cursor + extraLength;
      while (cursor + 4 <= extraEnd) {
        const headerId = view.getUint16(cursor, true);
        const blockSize = view.getUint16(cursor + 2, true);
        if (headerId === 0x0001) {
          let field = cursor + 4;
          /* Uncompressed size comes first when it overflowed. It is not used
             here, but it still occupies its slot. */
          if (view.getUint32(directoryOffset + 24, true) === 0xffffffff) field += 8;
          if (compressedSize === 0xffffffff) {
            compressedSize = Number(view.getBigUint64(field, true));
            field += 8;
          }
          if (localHeaderOffset === 0xffffffff) {
            localHeaderOffset = Number(view.getBigUint64(field, true));
          }
          break;
        }
        cursor += 4 + blockSize;
      }
    }

    entries.set(name, { method, compressedSize, localHeaderOffset });
    directoryOffset += 46 + nameLength + extraLength + commentLength;
  }

  return entries;
}

async function readZipFile(
  view: DataView<ArrayBuffer>,
  entries: Map<string, ZipEntry>,
  name: string,
): Promise<string | null> {
  const entry = entries.get(name);
  if (!entry) return null;

  const header = entry.localHeaderOffset;
  if (view.getUint32(header, true) !== 0x04034b50) {
    throw new Error("This .xlsx file is damaged.");
  }
  const nameLength = view.getUint16(header + 26, true);
  const extraLength = view.getUint16(header + 28, true);
  const start = header + 30 + nameLength + extraLength;
  const bytes = new Uint8Array(
    view.buffer,
    view.byteOffset + start,
    entry.compressedSize,
  );

  if (entry.method === 0) return textDecoder.decode(bytes);
  if (entry.method !== 8) {
    throw new Error("This .xlsx file uses an unsupported compression method.");
  }
  return textDecoder.decode(await inflateRaw(bytes));
}

/* --------------------------------------------------------------------- xml */

const entityNames: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

function decodeXml(value: string): string {
  return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body: string) => {
    if (body.startsWith("#x") || body.startsWith("#X")) {
      const code = Number.parseInt(body.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (body.startsWith("#")) {
      const code = Number.parseInt(body.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return entityNames[body] ?? match;
  });
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`).exec(tag);
  return match ? decodeXml(match[1]) : null;
}

/* ------------------------------------------------------------------- dates */

/* Excel keeps dates as a day count. 25569 is 1970-01-01 in the 1900 system,
   already accounting for the deliberate 1900 leap-year bug; the 1904 system
   used by some Mac workbooks is 1462 days later. */
export function excelSerialToText(serial: number, epoch1904 = false): string {
  const offset = epoch1904 ? 24107 : 25569;
  const ms = Math.round((serial - offset) * 86_400_000);
  const date = new Date(ms);
  if (Number.isNaN(date.getTime())) return String(serial);
  const day = date.toISOString().slice(0, 10);
  const hasTime = Math.abs(serial % 1) > 1e-9;
  return hasTime ? `${day} ${date.toISOString().slice(11, 19)}` : day;
}

const builtInDateFormats = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

/* Maps a cell's style index to "is this a date". A custom format counts when
   its code carries y/d/h/s outside a literal or a colour block. */
function readDateStyles(stylesXml: string | null): Set<number> {
  const dateStyles = new Set<number>();
  if (!stylesXml) return dateStyles;

  const customDateFormats = new Set<number>();
  for (const match of stylesXml.matchAll(/<numFmt\b[^>]*\/?>/g)) {
    const id = Number(attribute(match[0], "numFmtId"));
    const code = attribute(match[0], "formatCode") ?? "";
    const stripped = code.replace(/\[[^\]]*\]/g, "").replace(/"[^"]*"/g, "");
    if (Number.isFinite(id) && /[ymdhs]/i.test(stripped)) customDateFormats.add(id);
  }

  const cellXfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(stylesXml);
  if (!cellXfs) return dateStyles;

  let index = 0;
  for (const match of cellXfs[1].matchAll(/<xf\b[^>]*\/?>/g)) {
    const id = Number(attribute(match[0], "numFmtId") ?? "0");
    if (builtInDateFormats.has(id) || customDateFormats.has(id)) {
      dateStyles.add(index);
    }
    index += 1;
  }
  return dateStyles;
}

/* ----------------------------------------------------------------- workbook */

function columnIndex(reference: string): number {
  const letters = /^([A-Z]+)/.exec(reference.toUpperCase());
  if (!letters) return -1;
  let index = 0;
  for (const char of letters[1]) {
    index = index * 26 + (char.charCodeAt(0) - 64);
  }
  return index - 1;
}

function sharedStringList(xml: string | null): string[] {
  if (!xml) return [];
  const strings: string[] = [];
  for (const item of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>|<si\b[^>]*\/>/g)) {
    const body = item[1] ?? "";
    /* Phonetic guides sit in their own element and are not part of the value
       a person sees in the cell. */
    const visible = body.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "");
    let text = "";
    for (const run of visible.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
      text += decodeXml(run[1]);
    }
    strings.push(text);
  }
  return strings;
}

function numberToText(raw: string): string {
  const value = Number(raw);
  if (!Number.isFinite(value)) return raw.trim();
  /* Binary floats surface as 12.199999999999999; 15 significant digits is
     what Excel itself displays and round-trips. */
  return String(Number(value.toPrecision(15)));
}

function parseSheet(
  xml: string,
  shared: string[],
  dateStyles: Set<number>,
  epoch1904: boolean,
): string[][] {
  const rows: string[][] = [];

  for (const rowMatch of xml.matchAll(
    /<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g,
  )) {
    if (rows.length >= maxSpreadsheetRows) {
      throw new Error(
        `This sheet has more than ${maxSpreadsheetRows.toLocaleString("en-US")} rows. Split it into smaller files.`,
      );
    }
    const body = rowMatch[2] ?? "";
    const cells: string[] = [];

    for (const cellMatch of body.matchAll(
      /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,
    )) {
      const tag = cellMatch[1] ?? "";
      const content = cellMatch[2] ?? "";
      const reference = attribute(tag, "r");
      const at = reference ? columnIndex(reference) : cells.length;
      const type = attribute(tag, "t") ?? "n";

      let value = "";
      if (type === "inlineStr") {
        for (const run of content.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
          value += decodeXml(run[1]);
        }
      } else {
        const raw = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(content)?.[1] ?? "";
        const decoded = decodeXml(raw);
        if (type === "s") {
          value = shared[Number(decoded)] ?? "";
        } else if (type === "b") {
          value = decoded === "1" ? "TRUE" : "FALSE";
        } else if (type === "e") {
          value = "";
        } else if (type === "str" || decoded === "") {
          value = decoded;
        } else {
          const style = Number(attribute(tag, "s") ?? "-1");
          value = dateStyles.has(style)
            ? excelSerialToText(Number(decoded), epoch1904)
            : numberToText(decoded);
        }
      }

      const target = at >= 0 ? at : cells.length;
      while (cells.length < target) cells.push("");
      cells[target] = value.trim();
    }

    const rowNumber = Number(attribute(rowMatch[1] ?? "", "r") ?? "0");
    if (rowNumber > 0) {
      /* Blank rows are omitted from the XML entirely; keeping their place
         means a row number in an error message matches the spreadsheet. */
      while (rows.length < rowNumber - 1) rows.push([]);
      rows[rowNumber - 1] = cells;
    } else {
      rows.push(cells);
    }
  }

  return rows;
}

export async function readXlsx(data: ArrayBuffer): Promise<SheetGrid> {
  const view = new DataView(data);
  const entries = readZipDirectory(view);

  const workbookXml = await readZipFile(view, entries, "xl/workbook.xml");
  if (!workbookXml) throw new Error("This .xlsx file has no workbook inside it.");

  const epoch1904 = /date1904\s*=\s*"(1|true)"/i.test(workbookXml);
  const relsXml = await readZipFile(view, entries, "xl/_rels/workbook.xml.rels");
  const targetById = new Map<string, string>();
  for (const match of (relsXml ?? "").matchAll(/<Relationship\b[^>]*\/?>/g)) {
    const id = attribute(match[0], "Id");
    const target = attribute(match[0], "Target");
    if (id && target) targetById.set(id, target.replace(/^\/?xl\//, ""));
  }

  const sheets: Array<{ name: string; path: string }> = [];
  for (const match of (
    /<sheets\b[^>]*>([\s\S]*?)<\/sheets>/.exec(workbookXml)?.[1] ?? ""
  ).matchAll(/<sheet\b[^>]*\/?>/g)) {
    const name = attribute(match[0], "name") ?? `Sheet ${sheets.length + 1}`;
    const relationId =
      attribute(match[0], "r:id") ?? attribute(match[0], "relationshipId");
    const target = relationId ? targetById.get(relationId) : null;
    sheets.push({
      name,
      path: `xl/${target ?? `worksheets/sheet${sheets.length + 1}.xml`}`,
    });
  }
  if (!sheets.length) throw new Error("This workbook has no sheets.");

  const shared = sharedStringList(
    await readZipFile(view, entries, "xl/sharedStrings.xml"),
  );
  const dateStyles = readDateStyles(
    await readZipFile(view, entries, "xl/styles.xml"),
  );

  /* Staff routinely leave an empty first tab in front of their data, so the
     first sheet that actually holds rows wins. */
  for (const sheet of sheets) {
    const sheetXml = await readZipFile(view, entries, sheet.path);
    if (!sheetXml) continue;
    const rows = parseSheet(sheetXml, shared, dateStyles, epoch1904);
    if (rows.some((row) => row.some((cell) => cell !== ""))) {
      return {
        sheetName: sheet.name,
        sheetNames: sheets.map((entry) => entry.name),
        rows,
      };
    }
  }

  return {
    sheetName: sheets[0].name,
    sheetNames: sheets.map((entry) => entry.name),
    rows: [],
  };
}

/* Picks the reader from the bytes rather than the extension: a file renamed
   to .xlsx that is really a CSV is a routine way for this to arrive. */
export async function readSpreadsheet(file: SpreadsheetSource): Promise<SheetGrid> {
  const data = await file.arrayBuffer();
  if (data.byteLength === 0) {
    throw new Error("That file is empty.");
  }
  if (data.byteLength > maxSpreadsheetBytes) {
    throw new Error(
      `That file is larger than ${Math.round(maxSpreadsheetBytes / (1024 * 1024))} MB. Split it into smaller files.`,
    );
  }

  const head = new Uint8Array(data.slice(0, 8));
  const isZip = head[0] === 0x50 && head[1] === 0x4b;
  const isLegacyXls =
    head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;

  if (isLegacyXls) {
    throw new Error(
      "Old .xls files cannot be read. Open it in Excel and save as .xlsx or CSV.",
    );
  }
  if (isZip) return readXlsx(data);

  const rows = parseDelimitedText(textDecoder.decode(data));
  if (rows.length > maxSpreadsheetRows) {
    throw new Error(
      `That file has more than ${maxSpreadsheetRows.toLocaleString("en-US")} rows. Split it into smaller files.`,
    );
  }
  return { sheetName: file.name, sheetNames: [file.name], rows };
}

/* ----------------------------------------------------------------- records */

export type SheetTable = {
  /* Header text exactly as it appeared, for echoing back in messages. */
  headers: string[];
  /* One entry per data row: the cells, plus the 1-based line number in the
     sheet so an error points at a row staff can actually find. */
  rows: Array<{ line: number; cells: string[] }>;
};

/* Splits a grid into its header row and the data under it. Leading blank rows
   are skipped, interior blank rows are dropped, and nothing is renumbered. */
export function toTable(grid: string[][]): SheetTable {
  const headerIndex = grid.findIndex((row) =>
    row.some((cell) => cell.trim() !== ""),
  );
  if (headerIndex < 0) return { headers: [], rows: [] };

  const headers = grid[headerIndex].map((cell) => cell.trim());
  const rows: SheetTable["rows"] = [];
  for (let index = headerIndex + 1; index < grid.length; index += 1) {
    const cells = grid[index] ?? [];
    if (!cells.some((cell) => cell.trim() !== "")) continue;
    rows.push({ line: index + 1, cells: cells.map((cell) => cell.trim()) });
  }
  return { headers, rows };
}
