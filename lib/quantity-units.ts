export const storedQuantityDecimals = 3;
/* The historic limit is 999 major units. A product stored in grams or ml needs
   the equivalent minor-unit ceiling or an ordinary 1 kg / 1 ltr entry would
   be rejected at 1000. Database functions enforce the same unit-aware rule. */
export function maxStoredLineQuantity(baseUnit?: string | null): number {
  const unit = normalizeQuantityUnit(baseUnit);
  return unit === "g" || unit === "ml" ? 999_000 : 999;
}

const unitAliases: Record<string, string> = {
  kg: "kg",
  kilogram: "kg",
  kilograms: "kg",
  kilo: "kg",
  kilos: "kg",
  g: "g",
  gm: "g",
  gram: "g",
  grams: "g",
  l: "ltr",
  ltr: "ltr",
  liter: "ltr",
  liters: "ltr",
  litre: "ltr",
  litres: "ltr",
  ml: "ml",
  milliliter: "ml",
  milliliters: "ml",
  millilitre: "ml",
  millilitres: "ml",
  pc: "piece",
  pcs: "piece",
  piece: "piece",
  pieces: "piece",
  dz: "dozen",
  dozen: "dozen",
  dozens: "dozen",
};

const unitLabels: Record<string, string> = {
  kg: "kg",
  g: "g",
  ltr: "ltr",
  ml: "ml",
  piece: "piece",
  dozen: "dozen",
};

export function normalizeQuantityUnit(value?: string | null): string {
  const raw = (value ?? "").trim().toLowerCase();
  if (!raw) return "unit";
  return unitAliases[raw] ?? raw;
}

export function quantityUnitLabel(value?: string | null): string {
  const unit = normalizeQuantityUnit(value);
  return unitLabels[unit] ?? unit;
}

export function compatibleQuantityUnits(baseUnit?: string | null): string[] {
  const unit = normalizeQuantityUnit(baseUnit);
  if (unit === "kg" || unit === "g") return ["kg", "g"];
  if (unit === "ltr" || unit === "ml") return ["ltr", "ml"];
  if (unit === "piece" || unit === "dozen") return ["piece", "dozen"];
  return [unit];
}

function quantityUnitFamily(value: string): string {
  const unit = normalizeQuantityUnit(value);
  if (unit === "kg" || unit === "g") return "weight";
  if (unit === "ltr" || unit === "ml") return "volume";
  if (unit === "piece" || unit === "dozen") return "count";
  return unit;
}

function quantityUnitFactor(value: string): number {
  const unit = normalizeQuantityUnit(value);
  if (unit === "kg" || unit === "ltr") return 1000;
  if (unit === "dozen") return 12;
  return 1;
}

function roundTo(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function roundStoredQuantity(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return roundTo(value, storedQuantityDecimals);
}

export function convertQuantity(
  value: number,
  fromUnit: string,
  toUnit: string,
): number {
  if (!Number.isFinite(value)) return 0;
  const from = normalizeQuantityUnit(fromUnit);
  const to = normalizeQuantityUnit(toUnit);
  if (quantityUnitFamily(from) !== quantityUnitFamily(to)) {
    throw new Error(
      `${quantityUnitLabel(from)} cannot be converted to ${quantityUnitLabel(to)}.`,
    );
  }
  return value * (quantityUnitFactor(from) / quantityUnitFactor(to));
}

/* Supabase cart quantities are always expressed in the variant's stored unit
   and kept to three decimals, matching the customer commerce boundary. */
export function toStoredQuantity(
  displayQuantity: number,
  displayUnit: string,
  baseUnit: string,
): number {
  return roundStoredQuantity(
    convertQuantity(displayQuantity, displayUnit, baseUnit),
  );
}

export function fromStoredQuantity(
  storedQuantity: number,
  baseUnit: string,
  displayUnit: string,
): number {
  const converted = convertQuantity(storedQuantity, baseUnit, displayUnit);
  /* One piece is 0.083 dozen at three stored decimals. Re-express that as the
     shopper's intended whole piece instead of the distracting 0.996. */
  if (
    normalizeQuantityUnit(baseUnit) === "dozen" &&
    normalizeQuantityUnit(displayUnit) === "piece"
  ) {
    const nearestPiece = Math.round(converted);
    if (Math.abs(converted - nearestPiece) <= 0.006) return nearestPiece;
  }
  return roundStoredQuantity(converted);
}

/* Flooring the stock boundary prevents a rounded customer quantity from ever
   creeping above current availability. */
export function clampStoredQuantity(quantity: number, stock: number): number {
  const rounded = Math.max(0, roundStoredQuantity(quantity));
  if (!Number.isFinite(stock)) return rounded;
  const factor = 10 ** storedQuantityDecimals;
  const stockLimit = Math.max(
    0,
    Math.floor((stock + Number.EPSILON) * factor) / factor,
  );
  return Math.min(rounded, stockLimit);
}

export function formatQuantity(value: number): string {
  return String(roundStoredQuantity(value));
}

export function preferredQuantityUnit(
  baseUnit: string,
  storedQuantity: number,
): string {
  const base = normalizeQuantityUnit(baseUnit);
  if (storedQuantity > 0 && storedQuantity < 1) {
    if (base === "kg") return "g";
    if (base === "ltr") return "ml";
    if (base === "dozen") return "piece";
  }
  return base;
}

/* Grams and millilitres are most useful in grocery-sized 100-unit steps when
   the inventory is stored in kilograms or litres. Every other +/- action moves
   by one of the unit currently shown beside the input. */
export function quantityButtonStep(displayUnit: string, baseUnit: string): number {
  const display = normalizeQuantityUnit(displayUnit);
  const base = normalizeQuantityUnit(baseUnit);
  if ((display === "g" && base === "kg") || (display === "ml" && base === "ltr")) {
    return 100;
  }
  return 1;
}
