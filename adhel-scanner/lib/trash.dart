// The trash as the phone sees it: pure parsing and wording, no Flutter
// import, so the rules are unit-tested like logic.dart. The portal's
// lib/supabase/trash.ts is the same shape in TypeScript; the two must keep
// agreeing about what a list_trash row means. The RPC calls themselves live
// in trash_screen.dart.

/// How long a deleted record waits before the nightly purge takes it.
const trashRetentionDays = 30;

/// The kinds the database files (trash_items.kind check constraint).
const trashKinds = [
  'product',
  'customer',
  'vendor',
  'category',
  'order',
  'purchase_order',
  'coupon',
];

/// The result a product page hands back when it moved its product to the
/// trash, so the list drops the row instead of adopting a refetched copy.
const productMovedToTrash = 'moved-to-trash';

String trashKindLabel(String kind) {
  switch (kind) {
    case 'product':
      return 'Product';
    case 'customer':
      return 'Customer';
    case 'vendor':
      return 'Vendor';
    case 'category':
      return 'Category';
    case 'order':
      return 'Order';
    case 'purchase_order':
      return 'Purchase order';
    case 'coupon':
      return 'Coupon';
  }
  return kind;
}

class TrashItem {
  const TrashItem({
    required this.id,
    required this.kind,
    required this.recordId,
    required this.label,
    required this.detail,
    required this.deletedAt,
    required this.expiresAt,
    required this.deletedBy,
    required this.rowCount,
  });

  final String id;
  final String kind;
  final String recordId;
  final String label;
  final String detail;
  final DateTime? deletedAt;
  final DateTime? expiresAt;
  final String deletedBy;

  /// Database rows in the snapshot, as a rough size.
  final int rowCount;
}

DateTime? _date(dynamic value) {
  if (value == null) return null;
  return DateTime.tryParse('$value')?.toLocal();
}

/// One list_trash row, or null when it is not one. A half-empty line is
/// worse than a missing one: nobody should restore blind.
TrashItem? parseTrashItem(dynamic raw) {
  if (raw is! Map) return null;
  final id = '${raw['id'] ?? ''}'.trim();
  final kind = '${raw['kind'] ?? ''}'.trim();
  final recordId = '${raw['record_id'] ?? ''}'.trim();
  if (id.isEmpty || recordId.isEmpty || !trashKinds.contains(kind)) {
    return null;
  }
  final label = '${raw['label'] ?? ''}'.trim();
  final rowCount = num.tryParse('${raw['row_count'] ?? 0}') ?? 0;
  return TrashItem(
    id: id,
    kind: kind,
    recordId: recordId,
    label: label.isEmpty ? '(unnamed)' : label,
    detail: '${raw['detail'] ?? ''}'.trim(),
    deletedAt: _date(raw['deleted_at']),
    expiresAt: _date(raw['expires_at']),
    deletedBy: '${raw['deleted_by'] ?? ''}'.trim(),
    rowCount: rowCount < 0 ? 0 : rowCount.round(),
  );
}

List<TrashItem> parseTrashList(dynamic data) {
  if (data is! List) return const [];
  return [for (final raw in data) ?parseTrashItem(raw)];
}

/// Whole days before the purge takes the item; never negative.
int daysUntilPurge(DateTime? expiresAt, DateTime now) {
  if (expiresAt == null) return 0;
  final remaining = expiresAt.difference(now);
  if (remaining.isNegative || remaining == Duration.zero) return 0;
  return (remaining.inSeconds / 86400).ceil();
}

String describeTrashExpiry(DateTime? expiresAt, DateTime now) {
  final days = daysUntilPurge(expiresAt, now);
  if (days == 0) return 'Gone at the next purge';
  if (days == 1) return 'Gone tomorrow';
  return 'Gone in $days days';
}

/// What a restore managed. Linked rows that could not come back are
/// counted, with the database's first reason kept for the message.
class TrashRestoreResult {
  const TrashRestoreResult({
    required this.kind,
    required this.label,
    required this.skipped,
    required this.firstReason,
  });

  final String kind;
  final String label;
  final int skipped;
  final String firstReason;
}

TrashRestoreResult parseRestoreResult(dynamic data) {
  final map = data is Map ? data : const {};
  final skipped = map['skipped'];
  final stock = map['stock_restores_skipped'];
  final problems = [
    if (skipped is List) ...skipped,
    if (stock is List) ...stock,
  ];
  var reason = '';
  for (final entry in problems) {
    if (entry is Map && '${entry['reason'] ?? ''}'.trim().isNotEmpty) {
      reason = '${entry['reason']}'.trim();
      break;
    }
  }
  return TrashRestoreResult(
    kind: '${map['kind'] ?? 'product'}',
    label: '${map['label'] ?? ''}'.trim(),
    skipped: problems.length,
    firstReason: reason,
  );
}

String describeRestore(TrashRestoreResult result) {
  final what = '${trashKindLabel(result.kind)} ${result.label}'.trim();
  if (result.skipped == 0) return '$what restored.';
  final noun = result.skipped == 1 ? 'record' : 'records';
  final why = result.firstReason.isEmpty
      ? 'see the portal'
      : result.firstReason;
  return '$what restored, but ${result.skipped} linked $noun could not come '
      'back: $why';
}

/// PostgREST answers PGRST202 for an RPC the database does not have. A
/// phone can be newer than the shop database for a while; say so rather
/// than printing the raw error.
bool isMissingRpc(String? code, String message) {
  if ((code ?? '').trim() == 'PGRST202') return true;
  final text = message.toLowerCase();
  return text.contains('could not find the function') ||
      (text.contains('schema cache') && text.contains('function'));
}

const trashNotInstalledMessage =
    'The trash is not installed on the shop database yet, so deletes still '
    'remove records outright. Ask the owner to apply the trash migration.';
