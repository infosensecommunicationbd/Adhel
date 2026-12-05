// Tests for the rules behind the Restock and Adjust stock sheets
// (lib/stock_rules.dart): what counts as low or out, how a reason becomes
// the stored note, which quantities are refused outright, and which only
// ask first. Pure functions, so every branch runs without a widget tree.

import 'package:adhel_scanner/load_error.dart';
import 'package:adhel_scanner/staff_profile.dart';
import 'package:adhel_scanner/stock_rules.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

StaffProfile profile(String role, {bool active = true}) => StaffProfile(
  id: 'id',
  email: 'x@example.com',
  fullName: 'X',
  phone: '',
  role: role,
  isActive: active,
);

void main() {
  group('stock classification', () {
    test('out when nothing is available, including negative', () {
      expect(classifyStock(0, 5), StockLevel.out);
      expect(classifyStock(-2, 5), StockLevel.out);
      expect(classifyStock(0, 0), StockLevel.out);
    });

    test('low at or below the reorder point, ok above it', () {
      expect(classifyStock(5, 5), StockLevel.low);
      expect(classifyStock(1, 5), StockLevel.low);
      expect(classifyStock(6, 5), StockLevel.ok);
      expect(classifyStock(0.5, 0.5), StockLevel.low);
    });

    test('a zero reorder point never reads low', () {
      expect(classifyStock(1, 0), StockLevel.ok);
      expect(classifyStock(0.001, 0), StockLevel.ok);
    });

    test('each level has its word', () {
      expect(stockLevelLabel(StockLevel.out), 'Out of stock');
      expect(stockLevelLabel(StockLevel.low), 'Low stock');
      expect(stockLevelLabel(StockLevel.ok), 'In stock');
    });
  });

  group('adjustment reasons', () {
    test('the closed list is the one the log groups by', () {
      expect(adjustReasons, [
        'Stock count variance',
        'Found stock',
        'Theft/loss',
        'Correction',
        'Reversal',
        'Other',
      ]);
    });

    test('only Other, Correction and Reversal need free text', () {
      expect(reasonNeedsDetail('Other'), isTrue);
      expect(reasonNeedsDetail('Correction'), isTrue);
      expect(reasonNeedsDetail('Reversal'), isTrue);
      expect(reasonNeedsDetail('Stock count variance'), isFalse);
      expect(reasonNeedsDetail('Found stock'), isFalse);
      expect(reasonNeedsDetail('Theft/loss'), isFalse);
    });

    test('the note is "[Reason] free text"', () {
      expect(
        formatAdjustNote('Theft/loss', 'two bottles missing'),
        '[Theft/loss] two bottles missing',
      );
      expect(formatAdjustNote('Found stock', ''), '[Found stock]');
      expect(formatAdjustNote('Found stock', '   '), '[Found stock]');
    });

    test('free text is flattened, never dropped', () {
      expect(
        formatAdjustNote('Other', '  spilt \n during   unpacking  '),
        '[Other] spilt during unpacking',
      );
    });

    test('a missing reason is refused before the RPC sees it', () {
      expect(adjustReasonError(null, 'anything'), isNotNull);
      expect(adjustReasonError('', 'anything'), isNotNull);
      expect(adjustReasonError('Found stock', ''), isNull);
    });

    test('the three open-ended reasons are refused without detail', () {
      expect(adjustReasonError('Other', ''), isNotNull);
      expect(adjustReasonError('Correction', '  '), isNotNull);
      expect(adjustReasonError('Reversal', ''), isNotNull);
      expect(adjustReasonError('Other', 'box crushed'), isNull);
      expect(adjustReasonError('Correction', 'typed 12 for 21'), isNull);
      expect(adjustReasonError('Reversal', 'undo receipt'), isNull);
    });
  });

  group('quantity parsing', () {
    test('plain numbers parse, with surrounding space', () {
      expect(parseQuantity('12'), 12);
      expect(parseQuantity(' 0.25 '), 0.25);
    });

    test('NaN and infinity are not quantities', () {
      // num.tryParse accepts both; every bound check would then pass.
      expect(parseQuantity('NaN'), isNull);
      expect(parseQuantity('Infinity'), isNull);
      expect(parseQuantity('-Infinity'), isNull);
    });

    test('text and empties do not parse', () {
      expect(parseQuantity(''), isNull);
      expect(parseQuantity('ten'), isNull);
      expect(parseQuantity('1.2.3'), isNull);
    });
  });

  group('quantity validation', () {
    test('zero, negative and non-numbers are refused', () {
      expect(quantityError(null), isNotNull);
      expect(quantityError(0), isNotNull);
      expect(quantityError(-3), isNotNull);
    });

    test('the million ceiling is refused, just under it is not', () {
      expect(quantityError(maxStockQuantity), isNotNull);
      expect(quantityError(maxStockQuantity + 1), isNotNull);
      expect(quantityError(999999), isNull);
    });

    test('three decimals are stored, a fourth is refused', () {
      expect(quantityError(0.125), isNull);
      expect(quantityError(0.0001), isNotNull);
      expect(quantityError(12.3456), isNotNull);
      expect(tooManyDecimals(2.5), isFalse);
      expect(tooManyDecimals(2.0005), isTrue);
    });

    test('a counted total may be zero but not negative', () {
      expect(countedQuantityError(0), isNull);
      expect(countedQuantityError(37), isNull);
      expect(countedQuantityError(-1), isNotNull);
      expect(countedQuantityError(null), isNotNull);
      expect(countedQuantityError(maxStockQuantity), isNotNull);
      expect(countedQuantityError(1.2345), isNotNull);
    });

    test('a counted total becomes the movement that reaches it', () {
      expect(deltaForCount(37, 41), -4);
      expect(deltaForCount(45, 41), 4);
      expect(deltaForCount(41, 41), 0);
      expect(deltaForCount(0, 12), -12);
    });
  });

  group('confirm threshold', () {
    test('more than a thousand always asks', () {
      expect(needsQuantityConfirm(1001, 100000), isTrue);
      expect(needsQuantityConfirm(1000, 100000), isFalse);
      expect(needsQuantityConfirm(-1001, 100000), isTrue);
    });

    test('more than ten times what is on hand asks', () {
      expect(needsQuantityConfirm(201, 20), isTrue);
      expect(needsQuantityConfirm(200, 20), isFalse);
      expect(needsQuantityConfirm(-201, 20), isTrue);
    });

    test('an empty shelf only asks past the absolute ceiling', () {
      // Every delivery is infinitely many times zero; a confirm on each
      // restock of an out-of-stock item would be tapped through blind.
      expect(needsQuantityConfirm(50, 0), isFalse);
      expect(needsQuantityConfirm(50, -3), isFalse);
      expect(needsQuantityConfirm(1001, 0), isTrue);
    });

    test('the thresholds are the documented ones', () {
      expect(confirmQuantityAbove, 1000);
      expect(confirmMultipleOfOnHand, 10);
      expect(maxStockQuantity, 1000000);
    });
  });

  group('who sees which button', () {
    test('every active staff role may restock', () {
      expect(canRestock(profile('admin')), isTrue);
      expect(canRestock(profile('manager')), isTrue);
      expect(canRestock(profile('staff')), isTrue);
      expect(canRestock(profile('customer')), isFalse);
      expect(canRestock(profile('staff', active: false)), isFalse);
    });

    test('only admin and manager may adjust', () {
      expect(canAdjustStock(profile('admin')), isTrue);
      expect(canAdjustStock(profile('manager')), isTrue);
      expect(canAdjustStock(profile('staff')), isFalse);
      expect(canAdjustStock(profile('customer')), isFalse);
      expect(canAdjustStock(profile('admin', active: false)), isFalse);
    });

    test('an unreachable lookup offers both and lets the RPC decide', () {
      expect(canRestock(null), isTrue);
      expect(canAdjustStock(null), isTrue);
    });
  });

  group('save errors keep the real message', () {
    test('a server refusal names the code and the message', () {
      final text = describeSaveError(
        const PostgrestException(
          message: 'Adjustment quantity cannot be zero',
          code: '22023',
        ),
        what: 'the adjustment',
      );
      expect(text, contains('22023'));
      expect(text, contains('Adjustment quantity cannot be zero'));
      expect(text, startsWith('Could not save the adjustment'));
    });

    test('load wording is untouched', () {
      expect(
        describeLoadError(const FormatException('x')),
        startsWith('Could not read the products'),
      );
    });
  });
}
