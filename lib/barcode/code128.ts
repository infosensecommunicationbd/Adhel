/* Code 128 encoding for the staff portal's printed labels.
 *
 * Code 128 rather than EAN-13 because the portal's SKUs are alphanumeric —
 * EAN only carries 13 digits. Any 1D laser or camera scanner reads Code 128.
 *
 * Pure functions with no DOM: the caller renders the returned bars as SVG
 * rects, and the hermetic test suite checks the table and the encoding.
 */

/* Bar/space widths for symbol values 0–105, six digits each, alternating
   bar, space, bar, space, bar, space. Every symbol is 11 modules wide and
   carries an even number of dark modules — the test suite asserts both,
   because one wrong digit here prints labels no scanner will read. */
export const CODE128_WIDTHS = [
  "212222", "222122", "222221", "121223", "121322", "131222", "122213",
  "122312", "132212", "221213", "221312", "231212", "112232", "122132",
  "122231", "113222", "123122", "123221", "223211", "221132", "221231",
  "213212", "223112", "312131", "311222", "321122", "321221", "312212",
  "322112", "322211", "212123", "212321", "232121", "111323", "131123",
  "131321", "112313", "132113", "132311", "211313", "231113", "231311",
  "112133", "112331", "132131", "113123", "113321", "133121", "313121",
  "211331", "231131", "213113", "213311", "213131", "311123", "311321",
  "331121", "312113", "312311", "332111", "314111", "221411", "431111",
  "111224", "111422", "121124", "121421", "141122", "141221", "112214",
  "112412", "122114", "122411", "142112", "142211", "241211", "221114",
  "413111", "241112", "134111", "111242", "121142", "121241", "114212",
  "124112", "124211", "411212", "421112", "421211", "212141", "214121",
  "412121", "111143", "111341", "131141", "114113", "114311", "411113",
  "411311", "113141", "114131", "311141", "411131", "211412", "211214",
  "211232",
];

/* The stop symbol is the one 13-module pattern; it ends every Code 128. */
export const CODE128_STOP = "2331112";

const CODE_C = 99;
const CODE_B = 100;
const START_B = 104;
const START_C = 105;

function digitRunLength(value: string, from: number): number {
  let length = 0;
  while (
    from + length < value.length &&
    value[from + length] >= "0" &&
    value[from + length] <= "9"
  ) {
    length += 1;
  }
  return length;
}

/* Symbol values from start code through checksum, or null when the value is
 * empty or holds characters outside printable ASCII (code set B's range).
 * Runs of four or more digits switch to code set C, which packs two digits
 * per symbol — that is what keeps an EAN-length code narrow enough for a
 * 40 mm label. */
export function encodeCode128(value: string): number[] | null {
  if (!value.length) return null;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 32 || code > 126) return null;
  }

  const codes: number[] = [];
  let set: "B" | "C";
  if (digitRunLength(value, 0) >= 4) {
    codes.push(START_C);
    set = "C";
  } else {
    codes.push(START_B);
    set = "B";
  }

  let at = 0;
  while (at < value.length) {
    if (set === "C") {
      if (digitRunLength(value, at) >= 2) {
        codes.push(Number(value.slice(at, at + 2)));
        at += 2;
      } else {
        codes.push(CODE_B);
        set = "B";
      }
    } else if (digitRunLength(value, at) >= 4) {
      codes.push(CODE_C);
      set = "C";
    } else {
      codes.push(value.charCodeAt(at) - 32);
      at += 1;
    }
  }

  let sum = codes[0];
  for (let position = 1; position < codes.length; position += 1) {
    sum += codes[position] * position;
  }
  codes.push(sum % 103);
  return codes;
}

export type BarcodeBar = { x: number; width: number };

/* The printable geometry: dark bars with module offsets, plus the symbol's
 * total width in modules (quiet zones are the renderer's concern). */
export function code128Bars(
  value: string,
): { bars: BarcodeBar[]; width: number } | null {
  const codes = encodeCode128(value);
  if (!codes) return null;

  const patterns = codes.map((code) => CODE128_WIDTHS[code]);
  patterns.push(CODE128_STOP);

  const bars: BarcodeBar[] = [];
  let x = 0;
  for (const pattern of patterns) {
    for (let index = 0; index < pattern.length; index += 1) {
      const width = Number(pattern[index]);
      if (index % 2 === 0) bars.push({ x, width });
      x += width;
    }
  }
  return { bars, width: x };
}
