// Tests for the pure rules in lib/logic.dart — the scan gating, cart
// mirror ordering, feedback filtering, and version compare that keep the
// phone and the portal telling the same story.

import 'package:flutter_test/flutter_test.dart';

import 'package:adhel_scanner/logic.dart';

/// Offset from epoch so the gate's initial "never added" sentinel (epoch)
/// reads as long ago, the way any real clock time does.
DateTime at(int ms) =>
    DateTime.fromMillisecondsSinceEpoch(1000000 + ms, isUtc: true);

void main() {
  group('units and money', () {
    test('unit families match the portal sale cart', () {
      expect(unitChoicesFor('kg'), ['kg', 'g']);
      expect(unitChoicesFor('g'), ['kg', 'g']);
      expect(unitChoicesFor('ltr'), ['ltr', 'ml']);
      expect(unitChoicesFor('ml'), ['ltr', 'ml']);
      expect(unitChoicesFor('piece'), ['piece', 'dozen']);
      expect(unitChoicesFor('dozen'), ['piece', 'dozen']);
      expect(unitChoicesFor('pack'), ['pack']);
      expect(unitChoicesFor(''), ['']);
    });

    test('grams display as gm, everything else as itself', () {
      expect(unitLabel('g'), 'gm');
      expect(unitLabel('kg'), 'kg');
      expect(unitLabel('piece'), 'piece');
    });

    test('taka rounds to whole currency from jsonb-ish values', () {
      expect(taka(42), '৳42');
      expect(taka('42.60'), '৳43');
      expect(taka(null), '৳0');
      expect(taka('nonsense'), '৳0');
    });

    test('taka groups thousands the way the portal does', () {
      // Western three-digit grouping, NOT lakh/crore: the portal renders the
      // same figure through Intl.NumberFormat('en-BD'), and the phone and
      // the PC must not disagree about what a number says.
      expect(taka(999), '৳999');
      expect(taka(1000), '৳1,000');
      expect(taka(12345), '৳12,345');
      expect(taka(1284730), '৳1,284,730');
      expect(taka('1234.6'), '৳1,235');
    });

    test('grouping survives zero and negatives', () {
      expect(groupDigits(0), '0');
      expect(groupDigits(100), '100');
      expect(groupDigits(-1500), '-1,500');
      expect(taka(-1500), '৳-1,500');
    });
  });

  group('quantities, margin and dates', () {
    test('whole quantities read as integers, fractions keep 3 trimmed', () {
      expect(qtyLabel(12), '12');
      expect(qtyLabel(12.0), '12');
      expect(qtyLabel(0.25), '0.25');
      expect(qtyLabel(0.125), '0.125');
      // The rounding trap this rule exists for: 0.25 must never read 0.3.
      expect(qtyLabel(0.25), isNot('0.3'));
      expect(qtyLabel(0), '0');
    });

    test('margin is a percentage of the sell price', () {
      expect(marginPercent(100, 60), closeTo(40, 0.001));
      expect(marginPercent(50, 50), closeTo(0, 0.001));
      // Selling under cost is a real state and reads negative, not null.
      expect(marginPercent(40, 50), closeTo(-25, 0.001));
    });

    test('margin stays silent when there is nothing honest to show', () {
      // No buy rate recorded yet must not read as a 100% margin.
      expect(marginPercent(100, 0), isNull);
      expect(marginPercent(0, 60), isNull);
      expect(marginPercent(0, 0), isNull);
    });

    test('dates read the way the shop writes them', () {
      expect(shortDate(DateTime(2026, 8, 3)), '3 Aug 2026');
      expect(shortDate(DateTime(2026, 12, 31)), '31 Dec 2026');
      expect(shortDate(DateTime(2026, 1, 1)), '1 Jan 2026');
      expect(shortDate(null), '');
    });
  });

  group('barcode symbology', () {
    test('digit counts pick the retail symbologies', () {
      expect(inferBarcodeSymbology('4006381333931'), 'EAN_13');
      expect(inferBarcodeSymbology('012345678905'), 'UPC_A');
      expect(inferBarcodeSymbology('40123455'), 'EAN_8');
      expect(inferBarcodeSymbology('012345'), 'UPC_E');
    });

    test('urls are QR, other printable ascii is Code 128', () {
      expect(inferBarcodeSymbology('https://adhel-one.vercel.app'), 'QR');
      expect(inferBarcodeSymbology('HTTP://ADHEL.TEST'), 'QR');
      expect(inferBarcodeSymbology('ADM-RIC-5KG'), 'CODE_128');
    });

    test('anything else is MANUAL, and spacing is forgiven', () {
      expect(inferBarcodeSymbology('  4006381333931  '), 'EAN_13');
      // Non-ascii cannot be printed as Code 128 by a label printer.
      expect(inferBarcodeSymbology('চাল'), 'MANUAL');
    });
  });

  group('sku drafting', () {
    test('house style is ADM, the noun, then the variant', () {
      expect(generateSku('Basmati Rice', 'Default'), 'ADM-RIC-DEFA');
      expect(generateSku('Soybean Oil', '5 ltr'), 'ADM-OIL-5LTR');
    });

    test('a name in Bengali still gets a code instead of being refused', () {
      // The shop writes plenty of names in Bengali. These clean down to no
      // Latin characters at all, and used to yield "", which the caller
      // reported as "Product name is required" - blaming the one field that
      // was filled in, and making the product unaddable from the phone.
      expect(generateSku('চাল', 'Default'), 'ADM-PRD-DEFA');
      expect(generateSku('সয়াবিন তেল', '5 ltr'), 'ADM-PRD-5LTR');
      expect(generateSku('!!!', 'Default'), 'ADM-PRD-DEFA');
    });

    test('only a truly empty name yields no sku', () {
      expect(generateSku('', 'Default'), '');
      expect(generateSku('   ', 'Default'), '');
    });

    test('a digits-only name falls back to the generic noun', () {
      // No A-Z anywhere in the last word, so there is no noun to cut.
      expect(generateSku('2024', 'Default'), 'ADM-PRD-DEFA');
      // But a name that merely STARTS with a digit keeps its real noun.
      expect(generateSku('7 Up', 'Default'), 'ADM-UP-DEFA');
    });
  });

  group('sku collisions', () {
    test('a free base is taken as-is', () {
      expect(pickUnusedSku('ADM-RIC-DEFA', const []), 'ADM-RIC-DEFA');
      expect(
        pickUnusedSku('ADM-RIC-DEFA', const ['ADM-OIL-DEFA']),
        'ADM-RIC-DEFA',
      );
    });

    test('collisions number upward from 2, ignoring case and spacing', () {
      expect(
        pickUnusedSku('ADM-RIC-DEFA', const ['adm-ric-defa']),
        'ADM-RIC-DEFA-2',
      );
      expect(
        pickUnusedSku('ADM-RIC-DEFA', const [
          'ADM-RIC-DEFA',
          '  adm-ric-defa-2  ',
        ]),
        'ADM-RIC-DEFA-3',
      );
    });
  });

  group('catalog search and paging', () {
    const haystack = 'coca-cola 500 ml cc-500 8801234567890';

    test('every term must appear, in any order', () {
      expect(matchesSearch(haystack, 'coca'), isTrue);
      expect(matchesSearch(haystack, 'coke'), isFalse);
      // Words apart in the haystack still match when both are present.
      expect(matchesSearch(haystack, 'cola 500'), isTrue);
      expect(matchesSearch(haystack, '500 cola'), isTrue);
      expect(matchesSearch(haystack, 'cola pepsi'), isFalse);
    });

    test('sku and barcode are searchable, case and spacing forgiven', () {
      expect(matchesSearch(haystack, 'CC-500'), isTrue);
      expect(matchesSearch(haystack, '8801234567890'), isTrue);
      expect(matchesSearch(haystack, '  cola   ml  '), isTrue);
    });

    test('an empty query matches everything', () {
      expect(matchesSearch(haystack, ''), isTrue);
      expect(matchesSearch(haystack, '   '), isTrue);
      expect(matchesSearch('', ''), isTrue);
    });

    test('the window grows a page at a time and stops at the total', () {
      expect(catalogPageSize, 15);
      expect(growWindow(15, 100), 30);
      expect(growWindow(30, 100), 45);
      // Never past the end: the list must not build phantom rows.
      expect(growWindow(15, 20), 20);
      expect(growWindow(15, 15), 15);
      expect(growWindow(15, 0), 0);
    });
  });

  group('isNewerVersion', () {
    test('strictly newer wins, equal and older do not', () {
      expect(isNewerVersion('0.7.0', 'v0.8.0'), isTrue);
      expect(isNewerVersion('0.7.0', '0.7.1'), isTrue);
      expect(isNewerVersion('0.7.0', '1.0.0'), isTrue);
      expect(isNewerVersion('0.7.0', 'v0.7.0'), isFalse);
      expect(isNewerVersion('0.8.0', '0.7.9'), isFalse);
    });

    test('build metadata and missing parts are ignored', () {
      expect(isNewerVersion('0.7.0+7', 'v0.8.0'), isTrue);
      expect(isNewerVersion('0.7.0', '0.7'), isFalse);
      expect(isNewerVersion('0.7', '0.7.1'), isTrue);
      expect(isNewerVersion('0.7.0', 'garbage'), isFalse);
    });
  });

  group('ScanGate', () {
    test('an item counts once per stay in front of the camera', () {
      final gate = ScanGate();
      expect(gate.shouldCount('A', at(0)), isTrue);
      // Still in frame — repeated sightings do not recount.
      expect(gate.shouldCount('A', at(400)), isFalse);
      expect(gate.shouldCount('A', at(1200)), isFalse);
      // Away 1.5s+ then back: a new stay, counts again.
      expect(gate.shouldCount('A', at(3000)), isTrue);
    });

    test('different items are paced to one per second', () {
      final gate = ScanGate();
      expect(gate.shouldCount('A', at(0)), isTrue);
      // Too soon — paced out, but not swallowed…
      expect(gate.shouldCount('B', at(500)), isFalse);
      // …the next sighting of B after the pace window rings up.
      expect(gate.shouldCount('B', at(1100)), isTrue);
    });

    test('a paced-out item is not marked counted for its stay', () {
      final gate = ScanGate();
      expect(gate.shouldCount('A', at(0)), isTrue);
      expect(gate.shouldCount('B', at(900)), isFalse);
      // B stayed in frame across the pace window: still counts once the
      // pace allows, because pacing must not swallow a real item.
      expect(gate.shouldCount('B', at(1400)), isTrue);
      // And B does not count twice within the same stay.
      expect(gate.shouldCount('B', at(1900)), isFalse);
    });
  });

  group('CartMirror', () {
    Map<String, dynamic> row(String updatedAt, {bool open = true}) => {
      'is_open': open,
      'updated_at': updatedAt,
      'lines': [
        {'label': 'Alu'},
      ],
    };

    test('an older REST snapshot never overwrites a newer record', () {
      final mirror = CartMirror();
      expect(
        mirror.apply(row('2026-08-18T10:00:10Z'), fromRealtime: true),
        isTrue,
      );
      expect(
        mirror.apply(row('2026-08-18T10:00:05Z'), fromRealtime: false),
        isFalse,
      );
      expect(mirror.cartAt, DateTime.parse('2026-08-18T10:00:10Z'));
    });

    test('realtime always applies, including a delete', () {
      final mirror = CartMirror();
      mirror.apply(row('2026-08-18T10:00:10Z'), fromRealtime: false);
      expect(mirror.apply(null, fromRealtime: true), isTrue);
      expect(mirror.cart, isNull);
      expect(mirror.lines, isEmpty);
    });

    test('an empty REST answer only clears when nothing newer arrived', () {
      final mirror = CartMirror();
      mirror.apply(row('2026-08-18T10:00:10Z'), fromRealtime: true);
      expect(mirror.apply(null, fromRealtime: false), isFalse);
      expect(mirror.cart, isNotNull);
    });

    test('a cart untouched for 12 hours reads as closed', () {
      final mirror = CartMirror();
      mirror.apply(
        row('2026-08-18T00:00:00Z'),
        fromRealtime: true,
        receivedAt: DateTime.parse('2026-08-18T00:00:00Z'),
      );
      expect(
        mirror.isOpenAt(DateTime.parse('2026-08-18T11:59:00Z')),
        isTrue,
      );
      expect(
        mirror.isOpenAt(DateTime.parse('2026-08-18T12:01:00Z')),
        isFalse,
      );
    });

    test('a live realtime push outranks a wrong portal clock', () {
      final mirror = CartMirror();
      // The PC stamped a time 3 days in this phone's past (wrong clock);
      // the snapshot still just arrived over realtime, so the cart shows.
      mirror.apply(
        row('2026-08-15T00:00:00Z'),
        fromRealtime: true,
        receivedAt: DateTime.parse('2026-08-18T10:00:00Z'),
      );
      expect(
        mirror.isOpenAt(DateTime.parse('2026-08-18T10:00:05Z')),
        isTrue,
      );
    });

    test('a REST fetch never revives an abandoned draft', () {
      final mirror = CartMirror();
      // App start refetches a row a crashed portal left 3 days ago; the
      // fetch itself proves nothing, so the stale stamp keeps it closed.
      mirror.apply(
        row('2026-08-15T00:00:00Z'),
        fromRealtime: false,
        receivedAt: DateTime.parse('2026-08-18T10:00:00Z'),
      );
      expect(
        mirror.isOpenAt(DateTime.parse('2026-08-18T10:00:05Z')),
        isFalse,
      );
    });

    test('is_open false is closed regardless of age', () {
      final mirror = CartMirror();
      mirror.apply(
        row('2026-08-18T10:00:00Z', open: false),
        fromRealtime: true,
        receivedAt: DateTime.parse('2026-08-18T10:00:00Z'),
      );
      expect(
        mirror.isOpenAt(DateTime.parse('2026-08-18T10:00:01Z')),
        isFalse,
      );
    });
  });

  /* The sale's unit arithmetic — a hand-port of the portal's convertQuantity
     (app/staff-portal/page.tsx) that had no tests at all, on the one path in
     the app that charges money. Every quantity the phone submits passes
     through here and must land on exactly what Postgres stores as
     numeric(14,3), or the RPC's reservation comparison rejects the sale. */
  group('sale unit arithmetic', () {
    test('spelled-out units collapse to the short forms', () {
      expect(normalizeSaleUnit('Litre'), 'ltr');
      expect(normalizeSaleUnit('L'), 'ltr');
      expect(normalizeSaleUnit('gm'), 'g');
      expect(normalizeSaleUnit('grams'), 'g');
      expect(normalizeSaleUnit('Kilo'), 'kg');
      expect(normalizeSaleUnit('millilitre'), 'ml');
      expect(normalizeSaleUnit('sachet'), 'sachet');
      // Anything the portal does not offer normalizes away, so it can only
      // ever convert to itself.
      expect(normalizeSaleUnit('crate'), '');
      expect(normalizeSaleUnit(null), '');
    });

    test('only units in the same family convert', () {
      expect(unitFamily('kg'), unitFamily('g'));
      expect(unitFamily('ltr'), unitFamily('ml'));
      expect(unitFamily('piece'), unitFamily('dozen'));
      expect(unitFamily('kg') == unitFamily('ltr'), isFalse);
      expect(unitFamily('bottle') == unitFamily('box'), isFalse);
      expect(
        () => convertQuantity(1, 'kg', 'piece'),
        throwsA(isA<UnitMismatchException>()),
      );
    });

    test('a unit converts to itself unchanged, known or not', () {
      expect(convertQuantity(3, 'piece', 'piece'), 3);
      expect(convertQuantity(2.5, 'kg', 'kg'), 2.5);
      expect(convertQuantity(7, 'crate', 'crate'), 7);
    });

    test('weight and volume convert by a thousand, both ways', () {
      expect(convertQuantity(1, 'kg', 'g'), 1000);
      expect(convertQuantity(250, 'g', 'kg'), 0.25);
      expect(convertQuantity(1.5, 'ltr', 'ml'), 1500);
      expect(convertQuantity(500, 'ml', 'ltr'), 0.5);
    });

    test('two dozen submits as exactly 24 pieces, never 23.999', () {
      expect(convertQuantity(2, 'dozen', 'piece'), 24);
      expect(convertQuantity(1, 'dozen', 'piece'), 12);
      expect(convertQuantity(12, 'piece', 'dozen'), 1);
    });

    test('quantities round to the three decimals the column stores', () {
      // numeric(14,3): the value submitted must equal what Postgres keeps,
      // or the reservation comparison inside the RPC refuses the line.
      expect(roundStored(0.0835), 0.084);
      expect(roundStored(1.23456), 1.235);
      expect(roundStored(2), 2);
      expect(convertQuantity(83.5, 'g', 'kg'), 0.084);
    });

    test('a gram-priced product sells by the kilogram', () {
      // The case the shop actually hits: loose rice is stocked in grams and
      // sold by the kilo. 2 kg has to reach the RPC as 2000 g.
      expect(convertQuantity(2, 'kg', 'g'), 2000);
    });
  });

  group('freshnessLabel', () {
    final at = DateTime.parse('2026-08-23T10:00:00Z');

    test('a reading with no timestamp says nothing at all', () {
      expect(freshnessLabel(null, at), '');
    });

    test('recent readings read as just now, right up to the minute', () {
      expect(freshnessLabel(at, at.add(const Duration(seconds: 44))),
          'Updated just now');
      // The 45-59 second band used to fall through to the minutes branch,
      // where inMinutes truncates, and printed "Updated 0 min ago".
      expect(freshnessLabel(at, at.add(const Duration(seconds: 50))),
          'Updated just now');
      expect(freshnessLabel(at, at.add(const Duration(seconds: 59))),
          'Updated just now');
      expect(freshnessLabel(at, at.add(const Duration(seconds: 60))),
          'Updated 1 min ago');
    });

    test('minutes and hours are spelled out, singular hour included', () {
      expect(freshnessLabel(at, at.add(const Duration(minutes: 3))),
          'Updated 3 min ago');
      expect(freshnessLabel(at, at.add(const Duration(minutes: 59))),
          'Updated 59 min ago');
      expect(freshnessLabel(at, at.add(const Duration(hours: 1))),
          'Updated 1 hour ago');
      expect(freshnessLabel(at, at.add(const Duration(hours: 5))),
          'Updated 5 hours ago');
    });

    test('a clock that jumped backwards still reads as just now', () {
      expect(freshnessLabel(at, at.subtract(const Duration(minutes: 10))),
          'Updated just now');
    });
  });

  group('CartEventFilter', () {
    Map<String, dynamic> event(String id, String atIso) => {
      'id': id,
      'ok': true,
      'message': 'Added Alu · 1 kg',
      'code': 'SKU1',
      'at': atIso,
    };

    /// The filter is primed by the first snapshot of a session, so every
    /// test that wants a verdict SHOWN has to get past that first.
    CartEventFilter primed(DateTime now) {
      final filter = CartEventFilter();
      filter.accept(event('seed', '2026-08-18T09:59:00Z'), now,
          fromRealtime: true);
      return filter;
    }

    test('the verdict already on the row at startup is never flashed', () {
      final filter = CartEventFilter();
      final now = DateTime.parse('2026-08-18T10:00:05Z');
      // Fresh by every measure — but it belongs to a scan made before this
      // app was open, so it must not appear as if it just happened.
      expect(
        filter.accept(event('old', '2026-08-18T10:00:00Z'), now,
            fromRealtime: false),
        isNull,
      );
      // The next one is genuinely new.
      expect(
        filter.accept(event('e1', '2026-08-18T10:00:04Z'), now,
            fromRealtime: true),
        isNotNull,
      );
    });

    test('a fresh event passes once and never replays', () {
      final now = DateTime.parse('2026-08-18T10:00:05Z');
      final filter = primed(now);
      final accepted = filter.accept(
        event('e1', '2026-08-18T10:00:00Z'),
        now,
        fromRealtime: true,
      );
      expect(accepted, isNotNull);
      expect(accepted!.ok, isTrue);
      expect(accepted.code, 'SKU1');
      expect(
        filter.accept(event('e1', '2026-08-18T10:00:00Z'), now,
            fromRealtime: true),
        isNull,
      );
    });

    test('a realtime verdict survives a phone clock that disagrees', () {
      // The regression this guards: the portal stamps `at` from the PC and
      // the phone judged it against its own clock with a 15-second budget,
      // so two devices a minute apart lost every verdict — including "No
      // product matches that barcode", which is the one that costs money.
      final now = DateTime.parse('2026-08-18T10:00:00Z');
      final filter = primed(now);
      expect(
        filter.accept(event('e2', '2026-08-18T10:06:00Z'), now,
            fromRealtime: true),
        isNotNull,
      );
      expect(
        filter.accept(event('e3', '2026-08-18T09:54:00Z'), now,
            fromRealtime: true),
        isNotNull,
      );
    });

    test('a REST refetch does not revive an hours-old verdict', () {
      final now = DateTime.parse('2026-08-18T10:00:00Z');
      final filter = primed(now);
      expect(
        filter.accept(event('e4', '2026-08-18T08:00:00Z'), now,
            fromRealtime: false),
        isNull,
      );
      // Still within the REST window, so a verdict missed while the socket
      // was down does reach the operator.
      expect(
        filter.accept(event('e5', '2026-08-18T09:59:00Z'), now,
            fromRealtime: false),
        isNotNull,
      );
    });

    test('a REST verdict refused for skew still arrives over realtime', () {
      // The two carry the SAME portal write. Consuming the id on the refused
      // REST answer blocked the realtime copy, which needs no clock
      // comparison to be trusted — and the verdict was lost outright.
      final now = DateTime.parse('2026-08-18T10:00:00Z');
      final filter = primed(now);
      final stale = event('e6', '2026-08-18T08:00:00Z');
      expect(filter.accept(stale, now, fromRealtime: false), isNull);
      expect(filter.accept(stale, now, fromRealtime: true), isNotNull);
    });

    test('a delivered verdict is still consumed exactly once', () {
      final now = DateTime.parse('2026-08-18T10:00:00Z');
      final filter = primed(now);
      final fresh = event('e7', '2026-08-18T09:59:50Z');
      expect(filter.accept(fresh, now, fromRealtime: true), isNotNull);
      expect(filter.accept(fresh, now, fromRealtime: true), isNull);
      expect(filter.accept(fresh, now, fromRealtime: false), isNull);
    });

    test('garbage shapes are ignored', () {
      final filter = CartEventFilter();
      final now = DateTime.parse('2026-08-18T10:00:00Z');
      expect(filter.accept(null, now, fromRealtime: true), isNull);
      expect(filter.accept('text', now, fromRealtime: true), isNull);
      expect(
        filter.accept(<String, dynamic>{}, now, fromRealtime: true),
        isNull,
      );
      // Primed by the shapes above, so this one is judged on its merits: a
      // realtime push needs no parseable stamp, because the push itself is
      // the proof that it is live.
      expect(
        filter.accept({'id': 'e9', 'at': 'not-a-date'}, now,
            fromRealtime: true),
        isNotNull,
      );
      // Over REST the unparseable stamp is all there is, so it is refused.
      expect(
        filter.accept({'id': 'e10', 'at': 'not-a-date'}, now,
            fromRealtime: false),
        isNull,
      );
    });
  });
}
