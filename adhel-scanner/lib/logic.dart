// Pure logic extracted from the scanner screens so it can be unit-tested
// without a camera, a network, or a widget tree. Nothing in this file may
// import Flutter — these rules are exactly where past reviews found the
// app's real defects, and tests only stay cheap while this stays pure.

import 'dart:math';

/// Lenient numeric parse for values coming out of jsonb ("42", 42, 42.5).
num asNum(dynamic value) => num.tryParse('$value') ?? 0;

/// Three-digit grouping for money. Western grouping, not lakh/crore: the
/// portal renders the same figures through Intl.NumberFormat('en-BD'), and
/// the two devices must not disagree about what a number says.
String groupDigits(int value) {
  final digits = value.abs().toString();
  final buffer = StringBuffer();
  for (var i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 == 0) buffer.write(',');
    buffer.write(digits[i]);
  }
  return '${value < 0 ? '-' : ''}$buffer';
}

/// Money formatting used across the app: whole taka, no decimals. An
/// ungrouped stock value ran to seven digits with nothing to hold on to.
String taka(dynamic value) => '৳${groupDigits(asNum(value).round())}';

/// The same unit families the portal's sale cart offers: switching
/// re-expresses the amount, so the price never changes.
List<String> unitChoicesFor(String unit) {
  switch (unit) {
    case 'kg':
    case 'g':
      return const ['kg', 'g'];
    case 'ltr':
    case 'ml':
      return const ['ltr', 'ml'];
    case 'piece':
    case 'dozen':
      return const ['piece', 'dozen'];
    default:
      return [unit];
  }
}

/// Display label for a unit — the shop writes grams as "gm".
String unitLabel(String unit) => unit == 'g' ? 'gm' : unit;

/// Quantities are numeric(14,3): whole numbers read as integers so the
/// common case is "12 kg" rather than "12.0 kg", and fractions keep up to
/// three trimmed decimals — 0.25 must never read "0.3".
String qtyLabel(num value) {
  if (value == value.roundToDouble()) return '${value.round()}';
  var text = value.toStringAsFixed(3);
  text = text.replaceFirst(RegExp(r'0+$'), '');
  if (text.endsWith('.')) text = text.substring(0, text.length - 1);
  return text;
}

/// Gross margin on a sale, as a percentage of the sell price. Null when
/// there is nothing honest to show — no price to divide by, or no buy rate
/// recorded yet — so the detail page stays silent instead of claiming a
/// 100% margin on a cost nobody has entered.
double? marginPercent(num price, num cost) {
  if (price <= 0 || cost <= 0) return null;
  return (price - cost) / price * 100;
}

/// Dates the way the shop writes them: "3 Aug 2026". No intl package — one
/// locale ships, and a month table is smaller than the dependency.
String shortDate(DateTime? at) {
  if (at == null) return '';
  const months = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
  ];
  return '${at.day} ${months[at.month - 1]} ${at.year}';
}

/// How old the catalog figures on screen are, in the shop's words. A stock
/// number with no age on it invites a staffer to trust an hour-old reading;
/// this is what the Products tab prints beside its list.
String freshnessLabel(DateTime? loadedAt, DateTime now) {
  if (loadedAt == null) return '';
  final age = now.difference(loadedAt);
  // Negative ages happen when the phone's clock jumps back; "just now" is
  // the only honest thing to say about a reading from the future.
  // Under a minute, not under 45 seconds: inMinutes truncates, so the
  // 45-59 second band used to print "Updated 0 min ago".
  if (age.inSeconds < 60) return 'Updated just now';
  if (age.inMinutes < 60) return 'Updated ${age.inMinutes} min ago';
  final hours = age.inHours;
  return 'Updated $hours ${hours == 1 ? 'hour' : 'hours'} ago';
}

/// The single letter a product's photo falls back to.
///
/// By rune, not by code unit. `name[0]` takes half a surrogate pair and
/// renders as a replacement box, and this shop's product names are routinely
/// Bengali — the very case where the naive index is wrong. '?' only when
/// there is genuinely nothing to take a letter from.
String initialOf(String name) {
  final trimmed = name.trim();
  if (trimmed.isEmpty) return '?';
  return String.fromCharCode(trimmed.runes.first).toUpperCase();
}

/// Search over a row's haystack term by term, so "coke 500" finds
/// "Coca-Cola · 500 ml" even though the words are apart and in that order
/// only by luck. Every term must appear; an empty query matches all.
bool matchesSearch(String haystack, String query) {
  for (final term in query.toLowerCase().split(RegExp(r'\s+'))) {
    if (term.isEmpty) continue;
    if (!haystack.contains(term)) return false;
  }
  return true;
}

/// How many catalog rows the Products tab renders before the first scroll,
/// and how many more it adds each time the list nears its end. Keeping the
/// window small is what stops a long catalog decoding every photo at once.
const catalogPageSize = 15;

/// The next render window: one page more, never past [total].
int growWindow(int shown, int total, {int step = catalogPageSize}) {
  final next = shown + step;
  return next > total ? total : next;
}

/// True when `latest` (e.g. "v0.8.0" or "0.8.0") is strictly newer than
/// `current` ("0.7.0" or "0.7.0+7" — build metadata is ignored).
bool isNewerVersion(String current, String latest) {
  List<int> parts(String version) => version
      .replaceFirst(RegExp(r'^v'), '')
      .split('+')
      .first
      .split('.')
      .map((part) => int.tryParse(part.trim()) ?? 0)
      .toList();
  final currentParts = parts(current);
  final latestParts = parts(latest);
  final length = currentParts.length > latestParts.length
      ? currentParts.length
      : latestParts.length;
  for (var i = 0; i < length; i++) {
    final have = i < currentParts.length ? currentParts[i] : 0;
    final offered = i < latestParts.length ? latestParts[i] : 0;
    if (offered > have) return true;
    if (offered < have) return false;
  }
  return false;
}

/// Raised when a sale line asks for a conversion that does not exist —
/// grams into pieces. Lives here rather than in the sale screen so the
/// arithmetic below can be tested without a widget tree.
class UnitMismatchException implements Exception {
  const UnitMismatchException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// The unit set the portal's sale accepts (productUnitOptions in
/// app/staff-portal/admin-data.ts) — anything else normalizes to "" and
/// falls through as its own family, so unknown units only ever convert to
/// themselves.
const Set<String> saleUnits = {
  'kg',
  'g',
  'ltr',
  'ml',
  'piece',
  'dozen',
  'pack',
  'bag',
  'bottle',
  'box',
  'carton',
  'sachet',
  'jar',
  'can',
};

/// Port of the portal's normalizeSaleUnit: spelled-out units collapse to
/// the short forms the family/factor tables know.
String normalizeSaleUnit(String? value) {
  final raw = (value ?? '').trim().toLowerCase();
  if (raw.isEmpty) return '';
  if (raw == 'liter' || raw == 'litre' || raw == 'l') return 'ltr';
  if (raw == 'gram' || raw == 'gm' || raw == 'grams') return 'g';
  if (raw == 'kilogram' || raw == 'kilo') return 'kg';
  if (raw == 'milliliter' || raw == 'millilitre') return 'ml';
  if (saleUnits.contains(raw)) return raw;
  return '';
}

/// Sub-unit factors (portal's quantityUnitFactor): kg and ltr carry 1000 of
/// their small unit, a dozen carries 12 pieces. Takes pre-normalized units.
num unitFactor(String unit) {
  if (unit == 'kg' || unit == 'ltr') return 1000;
  if (unit == 'dozen') return 12;
  return 1;
}

/// Convertibility families (portal's quantityUnitFamily): only weight to
/// weight, volume to volume, count to count convert; every other unit is
/// its own family. Takes pre-normalized units.
String unitFamily(String unit) {
  if (unit == 'kg' || unit == 'g') return 'weight';
  if (unit == 'ltr' || unit == 'ml') return 'volume';
  if (unit == 'piece' || unit == 'dozen') return 'count';
  return unit;
}

/// numeric(14,3) rounding, epsilon-nudged like the portal's convertQuantity
/// so 0.0835 does not land as 0.083 when Postgres would store 0.084.
double roundStored(num value) {
  // JS Number.EPSILON — the port must round the exact same values the
  // portal does, or the two sides submit different quantities.
  const epsilon = 2.220446049250313e-16;
  return ((value + epsilon) * 1000).round() / 1000;
}

/// Faithful port of the portal's convertQuantity (page.tsx): same family
/// check, same factors, same 3-decimal storage rounding, and the same
/// dozen-to-piece snap — 2 dozen must submit as exactly 24 pieces, never
/// 23.999. Quantities used for pricing and reservation must be identical to
/// what Postgres stores as numeric(14,3), or the reservation comparison
/// rejects them.
double convertQuantity(num value, String fromUnit, String toUnit) {
  final fromNormalized = normalizeSaleUnit(fromUnit);
  final from = fromNormalized.isEmpty ? fromUnit : fromNormalized;
  final toNormalized = normalizeSaleUnit(toUnit);
  final to = toNormalized.isEmpty ? toUnit : toNormalized;
  if (unitFamily(from) != unitFamily(to)) {
    throw UnitMismatchException(
      '${unitLabel(from)} cannot be converted to ${unitLabel(to)}.',
    );
  }
  final converted = value * (unitFactor(from) / unitFactor(to));
  final stored = roundStored(converted);
  if (from == 'dozen' && to == 'piece') {
    final nearestPiece = stored.round();
    if ((stored - nearestPiece).abs() <= 0.006) return nearestPiece.toDouble();
  }
  return stored;
}

/// Random v4 UUID, for storage keys and the idempotency keys every write
/// RPC takes. The web uses crypto.randomUUID(); Dart has no built-in, and
/// sixteen random bytes are not worth a dependency. Lives here so the three
/// screens that need one share it rather than each keeping a copy.
String uuidV4() {
  final random = Random.secure();
  final bytes = List<int>.generate(16, (_) => random.nextInt(256));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  final hex = [
    for (final byte in bytes) byte.toRadixString(16).padLeft(2, '0'),
  ].join();
  return '${hex.substring(0, 8)}-${hex.substring(8, 12)}-'
      '${hex.substring(12, 16)}-${hex.substring(16, 20)}-${hex.substring(20)}';
}

/// The camera's stay-based gating: an item counts once per stay in front
/// of the lens, at supermarket pace. Pull it away for a beat and show it
/// again to count it twice.
class ScanGate {
  final Map<String, DateTime> _seenAt = {};
  final Set<String> _countedInStay = {};
  DateTime _lastAddAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// Whether this sighting of [code] at [now] should ring the item up.
  /// Mutates the gate's memory either way — every sighting extends the
  /// current stay.
  bool shouldCount(String code, DateTime now) {
    final lastSeen = _seenAt[code];
    _seenAt[code] = now;
    if (_seenAt.length > 64) {
      _seenAt.removeWhere((key, at) {
        final stale = now.difference(at) > const Duration(seconds: 30);
        if (stale) _countedInStay.remove(key);
        return stale;
      });
    }
    // Away long enough = a new stay in front of the camera.
    if (lastSeen == null ||
        now.difference(lastSeen) > const Duration(milliseconds: 1500)) {
      _countedInStay.remove(code);
    }
    if (_countedInStay.contains(code)) return false;
    // One item at a time. The item is deliberately not marked counted
    // while paced out — it rings up on its next sighting instead of being
    // swallowed.
    if (now.difference(_lastAddAt) < const Duration(seconds: 1)) return false;
    _countedInStay.add(code);
    _lastAddAt = now;
    return true;
  }
}

/// The phone's copy of the portal's published cart row, with the ordering
/// rules that keep it truthful: a realtime record always wins, an older
/// REST snapshot arriving late never overwrites a newer one, and a cart
/// untouched for hours is treated as abandoned.
class CartMirror {
  Map<String, dynamic>? cart;
  DateTime? cartAt;

  /// When THIS device last received the row over REALTIME. A live push
  /// proves an actively-writing portal no matter what its clock says; a
  /// REST fetch proves nothing about liveness, so it never sets this —
  /// otherwise every app start would revive a long-abandoned draft for
  /// another 12 hours.
  DateTime? receivedAt;

  /// Applies a snapshot; returns true when the mirror changed.
  /// [receivedAt] is injectable for tests; it defaults to now.
  bool apply(
    Map<String, dynamic>? row, {
    required bool fromRealtime,
    DateTime? receivedAt,
  }) {
    if (row == null || row.isEmpty) {
      // A realtime DELETE clears outright; an empty REST answer only
      // counts when nothing newer has arrived meanwhile.
      if (fromRealtime || cartAt == null) {
        cart = null;
        cartAt = null;
        this.receivedAt = null;
        return true;
      }
      return false;
    }
    final at = DateTime.tryParse('${row['updated_at']}');
    if (!fromRealtime && cartAt != null && at != null && at.isBefore(cartAt!)) {
      return false;
    }
    cart = row;
    cartAt = at ?? cartAt;
    if (fromRealtime) this.receivedAt = receivedAt ?? DateTime.now();
    return true;
  }

  /// Whether an open sale should be shown as of [now].
  bool isOpenAt(DateTime now) {
    if (!((cart?['is_open'] as bool?) ?? false)) return false;
    // A cart nobody has touched for hours is an abandoned row (portal
    // crash, power cut) — treat it as closed. Fresh either way suffices:
    // a recent realtime push (local receipt clock) covers a portal whose
    // own clock is wrong, while the portal stamp keeps RESTed rows honest
    // and lets abandoned drafts actually expire.
    if (receivedAt == null && cartAt == null) return true;
    const window = Duration(hours: 12);
    final byReceipt =
        receivedAt != null &&
        now.toUtc().difference(receivedAt!.toUtc()) < window;
    final byStamp =
        cartAt != null && now.toUtc().difference(cartAt!.toUtc()) < window;
    return byReceipt || byStamp;
  }

  List<dynamic> get lines => (cart?['lines'] as List<dynamic>?) ?? const [];
}

/// One verdict the portal reported back for a scan or cart edit.
class CartEvent {
  const CartEvent({
    required this.ok,
    required this.message,
    required this.code,
  });

  final bool ok;
  final String message;
  final String code;
}

/// Filters the last_event field of cart snapshots down to the events that
/// deserve a pill: each id at most once, never one that predates this
/// session, and never an old verdict resurfaced by a refetch.
///
/// The freshness test used to compare the PORTAL's `at` stamp against the
/// PHONE's clock with a fifteen-second budget, which two devices spend on
/// wall-clock skew alone. When it tripped, every verdict went dark: the pill
/// froze on "Sent · <code>", history rows never left the grey cloud, and —
/// the part that costs money — "No product matches that barcode" never
/// reached the person holding the item, so it left the shop uncharged while
/// the phone looked healthy.
///
/// A realtime push is proof of liveness by itself, so it needs no clock
/// comparison at all. What the window was really guarding against is the
/// FIRST snapshot of a session carrying a verdict from hours ago; that is
/// handled directly, by consuming whatever the row already held when this
/// app started without showing it.
class CartEventFilter {
  String? _lastId;

  /// Whether this session has seen the cart row at all yet.
  bool _primed = false;

  /// Marks the session as having seen the cart, without consuming an event.
  ///
  /// The startup fetch can fail — offline, RLS, a dropped socket — and it
  /// swallows its error. Priming only inside [accept] meant that after a
  /// failed first fetch the filter was still waiting for its first sighting,
  /// so the NEXT thing it saw was treated as a leftover from before the app
  /// opened and consumed in silence. That first thing is the verdict on the
  /// staffer's first scan of the shift.
  void prime() => _primed = true;

  /// [fromRealtime] marks a verdict that arrived over the websocket.
  CartEvent? accept(
    dynamic raw,
    DateTime now, {
    required bool fromRealtime,
  }) {
    // Even a row with no verdict on it primes the filter: the session has
    // now seen the cart, so the next event genuinely is new.
    if (raw is! Map) {
      _primed = true;
      return null;
    }
    final id = '${raw['id'] ?? ''}';
    if (id.isEmpty) {
      _primed = true;
      return null;
    }
    if (id == _lastId) return null;
    final firstSighting = !_primed;
    _primed = true;
    if (firstSighting) {
      _lastId = id;
      // Whatever the row already carried at startup belongs to a scan made
      // before this app was open — possibly yesterday's. Consume it in
      // silence rather than flash it as if it had just happened.
      return null;
    }
    if (!fromRealtime) {
      // A REST refetch says nothing about WHEN the event happened, so this
      // path still needs the stamp. Two minutes rather than fifteen seconds:
      // wide enough that ordinary clock skew between the phone and the PC
      // cannot swallow a verdict, narrow enough that a refetch after a break
      // does not revive one.
      final at = DateTime.tryParse('${raw['at'] ?? ''}');
      if (at == null ||
          now.toUtc().difference(at.toUtc()).abs() >
              const Duration(minutes: 2)) {
        // Deliberately NOT marked seen. Burning it here meant a REST answer
        // refused for stamp skew also blocked the realtime push carrying the
        // very same portal write, which needs no stamp to be trusted.
        return null;
      }
    }
    _lastId = id;
    return CartEvent(
      ok: raw['ok'] == true,
      message: '${raw['message'] ?? ''}',
      code: '${raw['code'] ?? ''}',
    );
  }
}

/// Mirrors the portal's inferBarcodeSymbology (page.tsx) so the same code
/// lands with the same symbology no matter which device typed it in.
String inferBarcodeSymbology(String value) {
  final normalized = value.trim();
  if (RegExp(r'^\d{13}$').hasMatch(normalized)) return 'EAN_13';
  if (RegExp(r'^\d{12}$').hasMatch(normalized)) return 'UPC_A';
  if (RegExp(r'^\d{8}$').hasMatch(normalized)) return 'EAN_8';
  if (RegExp(r'^\d{6}$').hasMatch(normalized)) return 'UPC_E';
  if (RegExp(r'^https?://', caseSensitive: false).hasMatch(normalized)) {
    return 'QR';
  }
  if (RegExp(r'^[\x20-\x7E]+$').hasMatch(normalized)) return 'CODE_128';
  return 'MANUAL';
}

/// Draft SKU in the portal's house style (admin-data.ts generateSku):
/// ADM, the product's last word — usually the noun — cut to three letters,
/// and the variant compacted to four.
///
/// A name carrying no Latin letters at all — a Bengali one such as the word
/// for rice — cleans down to nothing. That used to return "", which the
/// caller reported as "Product name is required", blaming the one field that
/// WAS filled in, and no such product could be added from the phone at all.
/// The generic "PRD" stands in instead, and pickUnusedSku numbers collisions.
String generateSku(String productName, String variantName) {
  if (productName.trim().isEmpty) return '';
  String clean(String value) =>
      value.toUpperCase().replaceAll(RegExp(r'[^A-Z0-9]+'), ' ').trim();
  final words =
      clean(productName).split(' ').where((word) => word.isNotEmpty).toList();
  final noun = words.isEmpty ? '' : words.last.replaceAll(RegExp(r'[^A-Z]'), '');
  final productPart =
      noun.isEmpty ? 'PRD' : noun.substring(0, min(3, noun.length));
  final compacted = clean(variantName).replaceAll(' ', '');
  final variantPart = compacted.substring(0, min(4, compacted.length));
  return ['ADM', productPart, variantPart]
      .where((part) => part.isNotEmpty)
      .join('-');
}

/// The web checks new SKUs against the whole loaded inventory; the phone
/// has no inventory list, so it asks the database for near-misses instead
/// and applies the same numbered-suffix rule. The unique constraint on
/// product_variants.sku remains the final guard either way.
String pickUnusedSku(String base, Iterable<String> existing) {
  final taken = existing.map((sku) => sku.trim().toUpperCase()).toSet();
  if (!taken.contains(base)) return base;
  for (var suffix = 2;; suffix += 1) {
    final candidate = '$base-$suffix';
    if (!taken.contains(candidate)) return candidate;
  }
}
