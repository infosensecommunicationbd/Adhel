// The rules behind the Restock and Adjust stock sheets, kept free of
// Flutter and Supabase so a test can exercise every branch without a
// widget tree or a network.
//
// Two sheets share these: Restock (receive_stock) and Adjust stock
// (adjust_inventory). Both accept a typed quantity, both refuse the same
// nonsense, and both ask before posting a figure that looks like a slip —
// one shared definition of "looks like a slip" keeps them honest with each
// other.

/// How much of a thing is on the shelf, as the Products tab, the detail page
/// and the sheets all classify it. One definition, so a row the list paints
/// amber cannot open onto a page that calls it fine.
enum StockLevel { out, low, ok }

/// Out when nothing is available to sell; low when what is left has reached
/// the reorder point. A reorder point of zero therefore never reads "low":
/// the only threshold it can cross is zero itself, which is "out".
StockLevel classifyStock(num available, num reorderPoint) {
  if (available <= 0) return StockLevel.out;
  if (available <= reorderPoint) return StockLevel.low;
  return StockLevel.ok;
}

/// The word that goes with the colour. Colour never carries a state on its
/// own in this app.
String stockLevelLabel(StockLevel level) {
  switch (level) {
    case StockLevel.out:
      return 'Out of stock';
    case StockLevel.low:
      return 'Low stock';
    case StockLevel.ok:
      return 'In stock';
  }
}

/// Why an adjustment was made. These are the movement log's vocabulary, so
/// the list is closed: a month from now "Theft/loss" can be totalled and
/// free text cannot.
const adjustReasons = [
  'Stock count variance',
  'Found stock',
  'Theft/loss',
  'Correction',
  'Reversal',
  'Other',
];

/// Reasons that say nothing by themselves. "Correction" of what? "Reversal"
/// of which movement? "Other" explains nothing at all. These three need the
/// free text; the rest are complete sentences on their own.
bool reasonNeedsDetail(String reason) =>
    reason == 'Other' || reason == 'Correction' || reason == 'Reversal';

/// The note the RPC stores: "[Reason] free text", or just "[Reason]" when
/// there is no free text. The bracketed prefix is what lets the portal's
/// movement log group adjustments by reason later.
String formatAdjustNote(String reason, String detail) {
  final trimmedReason = reason.trim();
  final trimmedDetail = detail.replaceAll(RegExp(r'\s+'), ' ').trim();
  if (trimmedDetail.isEmpty) return '[$trimmedReason]';
  return '[$trimmedReason] $trimmedDetail';
}

/// Null when the reason and its detail are acceptable, otherwise the line to
/// show under the field.
String? adjustReasonError(String? reason, String detail) {
  if (reason == null || reason.trim().isEmpty) {
    return 'Pick a reason — the stock log keeps this.';
  }
  if (reasonNeedsDetail(reason) && detail.trim().isEmpty) {
    return 'Say what "$reason" means here — a few words is enough.';
  }
  return null;
}

/// Hard ceiling. Nothing in this shop is counted in millions, so a figure
/// at or past this is a slipped finger, not a delivery, and is refused
/// outright rather than confirmed.
const maxStockQuantity = 1000000;

/// Past this many units the sheet asks before posting, whatever is on hand.
const confirmQuantityAbove = 1000;

/// A change bigger than this many times the current on-hand figure also
/// asks first — a "50" typed as "500" is the slip this catches.
const confirmMultipleOfOnHand = 10;

/// numeric(14,3): the database keeps three decimals, so a fourth would be
/// silently rounded away and the shelf and the record would disagree.
const maxQuantityDecimals = 3;

/// What the quantity field says, as a number — or null when it is not one.
///
/// `num.tryParse` happily returns NaN for "NaN" and infinity for
/// "Infinity"; both compare false against every bound the validators check,
/// so they would have slipped straight through to the RPC. Neither is a
/// quantity, so neither parses.
num? parseQuantity(String text) {
  final value = num.tryParse(text.trim());
  if (value == null) return null;
  if (value is double && (value.isNaN || value.isInfinite)) return null;
  return value;
}

/// True when [value] carries more decimals than the database can store.
bool tooManyDecimals(num value) {
  final scaled = value * 1000;
  return (scaled - scaled.roundToDouble()).abs() > 1e-6;
}

/// Why a restock or add/remove quantity cannot be posted, or null when it
/// can. Zero, negative, not-a-number and the million ceiling are all
/// refused here so the RPC's own refusals are never the first a staffer
/// hears of them.
String? quantityError(num? value) {
  if (value == null) return 'Enter how many, as a number.';
  if (value <= 0) return 'Enter how many, above zero.';
  if (value >= maxStockQuantity) return 'That is more than the shop can hold.';
  if (tooManyDecimals(value)) return 'Up to three decimals.';
  return null;
}

/// Why a counted total cannot be posted, or null when it can. A count of
/// zero IS a valid count — the shelf is empty — so unlike [quantityError]
/// this allows it; the delta it produces is checked separately.
String? countedQuantityError(num? counted) {
  if (counted == null) return 'Enter the count, as a number.';
  if (counted < 0) return 'A count cannot be below zero.';
  if (counted >= maxStockQuantity) {
    return 'That is more than the shop can hold.';
  }
  if (tooManyDecimals(counted)) return 'Up to three decimals.';
  return null;
}

/// The movement that turns [onHand] into [counted]. Zero means the record
/// already says what the shelf says, and there is nothing to post.
num deltaForCount(num counted, num onHand) => counted - onHand;

/// Whether to ask before posting [quantity] against a shelf holding
/// [onHand]. Either trigger is enough: more than [confirmQuantityAbove]
/// units, or more than [confirmMultipleOfOnHand] times what is there.
///
/// The multiple is only tested when something IS on hand. Against an empty
/// shelf every delivery is infinitely many times the current count, and a
/// confirm on every single restock of an out-of-stock item would be the
/// dialog staff learn to tap through without reading.
bool needsQuantityConfirm(num quantity, num onHand) {
  final size = quantity.abs();
  if (size > confirmQuantityAbove) return true;
  if (onHand > 0 && size > onHand * confirmMultipleOfOnHand) return true;
  return false;
}
