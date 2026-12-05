// Tests for the pure trash rules in lib/trash.dart: list parsing, the
// expiry wording, the restore summary, and the missing-RPC detection that
// keeps a newer phone from printing a raw PostgREST error.

import 'package:flutter_test/flutter_test.dart';

import 'package:adhel_scanner/trash.dart';

Map<String, dynamic> row([Map<String, dynamic> changes = const {}]) => {
  'id': 't1',
  'kind': 'product',
  'record_id': 'p1',
  'label': 'Eggs',
  'detail': 'ADM-EGG-DEFA',
  'deleted_at': '2026-11-12T10:00:00.000Z',
  'expires_at': '2026-12-12T10:00:00.000Z',
  'deleted_by': 'Adhel Mart Staff',
  'row_count': 14,
  ...changes,
};

void main() {
  group('list parsing', () {
    test('a well-formed row is kept whole', () {
      final item = parseTrashItem(row())!;
      expect(item.kind, 'product');
      expect(item.recordId, 'p1');
      expect(item.rowCount, 14);
      expect(item.deletedBy, 'Adhel Mart Staff');
      expect(item.expiresAt, isNotNull);
    });

    test('a malformed row is dropped rather than shown half-empty', () {
      expect(parseTrashItem(row({'kind': 'widget'})), isNull);
      expect(parseTrashItem(row({'id': ''})), isNull);
      expect(parseTrashItem('nope'), isNull);
      expect(parseTrashItem(row({'label': '  '}))!.label, '(unnamed)');
      expect(parseTrashItem(row({'row_count': 'x'}))!.rowCount, 0);
      expect(
        parseTrashList([
          row(),
          7,
          row({'kind': 'bad'}),
        ]).length,
        1,
      );
      expect(parseTrashList(null), isEmpty);
    });

    test('every kind the database files has a label', () {
      for (final kind in trashKinds) {
        expect(trashKindLabel(kind), isNot(kind.contains('_')));
        expect(trashKindLabel(kind), isNotEmpty);
      }
      expect(trashKindLabel('purchase_order'), 'Purchase order');
      expect(trashRetentionDays, 30);
    });
  });

  group('expiry wording', () {
    final expires = DateTime.utc(2026, 12, 12, 10);
    test('days left never go negative', () {
      expect(daysUntilPurge(expires, DateTime.utc(2026, 11, 12, 10)), 30);
      expect(daysUntilPurge(expires, DateTime.utc(2026, 12, 11, 12)), 1);
      expect(daysUntilPurge(expires, DateTime.utc(2027, 1, 1)), 0);
      expect(daysUntilPurge(null, DateTime.utc(2026, 1, 1)), 0);
    });

    test('reads naturally', () {
      expect(
        describeTrashExpiry(expires, DateTime.utc(2026, 11, 12, 10)),
        'Gone in 30 days',
      );
      expect(
        describeTrashExpiry(expires, DateTime.utc(2026, 12, 11, 12)),
        'Gone tomorrow',
      );
      expect(
        describeTrashExpiry(expires, DateTime.utc(2027, 1, 1)),
        'Gone at the next purge',
      );
    });
  });

  group('restore summary', () {
    test('a clean restore says so', () {
      final result = parseRestoreResult({
        'kind': 'customer',
        'label': 'Rahim',
        'skipped': [],
      });
      expect(describeRestore(result), 'Customer Rahim restored.');
    });

    test('skipped rows are counted with the first reason', () {
      final result = parseRestoreResult({
        'kind': 'product',
        'label': 'Eggs',
        'skipped': [
          {'table': 'purchase_order_items', 'reason': 'the order is gone'},
        ],
        'stock_restores_skipped': [
          {'movement': 'reservation', 'reason': 'not active'},
        ],
      });
      expect(result.skipped, 2);
      expect(
        describeRestore(result),
        'Product Eggs restored, but 2 linked records could not come back: '
        'the order is gone',
      );
      expect(parseRestoreResult(null).kind, 'product');
    });
  });

  group('missing RPC', () {
    test('PGRST202 and its message both count', () {
      expect(isMissingRpc('PGRST202', 'anything'), isTrue);
      expect(
        isMissingRpc(
          null,
          'Could not find the function public.list_trash in the schema cache',
        ),
        isTrue,
      );
      expect(isMissingRpc('42501', 'permission denied'), isFalse);
    });
  });
}
