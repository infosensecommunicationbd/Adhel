// The Trash: everything staff deleted in the last 30 days, with Restore and
// Delete forever, the same list the portal's Trash page shows. The rows are
// the database's, read on open and after every action, never a local copy.
//
// The RPCs are the portal's (20261112000300_trash_bin.sql): list_trash,
// restore_from_trash, purge_trash_item, empty_trash. A phone can be newer
// than the shop database for a while, so a missing RPC is reported as
// "not installed", not as a raw PostgREST error.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'brand.dart';
import 'load_error.dart';
import 'staff_profile.dart';
import 'trash.dart';

Future<List<TrashItem>> loadTrash(SupabaseClient client) async {
  final data = await client.rpc('list_trash');
  return parseTrashList(data);
}

Future<TrashRestoreResult> restoreFromTrash(
  SupabaseClient client,
  String trashId,
) async {
  final data = await client.rpc(
    'restore_from_trash',
    params: {'trash_id': trashId},
  );
  return parseRestoreResult(data);
}

Future<void> purgeTrashItem(SupabaseClient client, String trashId) =>
    client.rpc('purge_trash_item', params: {'trash_id': trashId});

Future<int> emptyTrash(SupabaseClient client) async {
  final data = await client.rpc('empty_trash');
  final purged = data is Map ? num.tryParse('${data['purged'] ?? 0}') : null;
  return (purged ?? 0).round();
}

/// Moves a product to the trash through the portal's own function. Returns
/// true when the database filed it in the trash, false when an older
/// database deleted it outright (no trash_id in the answer).
Future<bool> moveProductToTrash(SupabaseClient client, String productId) async {
  final data = await client.rpc(
    'delete_catalog_item',
    params: {'product_id': productId},
  );
  return data is Map && '${data['trash_id'] ?? ''}'.isNotEmpty;
}

/// The message for a trash call that failed: "not installed" for a missing
/// RPC, the server's own words for everything else.
String describeTrashError(Object error, {required String what}) {
  if (error is PostgrestException && isMissingRpc(error.code, error.message)) {
    return trashNotInstalledMessage;
  }
  return describeSaveError(error, what: what);
}

class TrashScreen extends StatefulWidget {
  const TrashScreen({super.key, this.staff});

  /// Only an administrator may empty the whole trash: it holds orders.
  final StaffProfile? staff;

  @override
  State<TrashScreen> createState() => _TrashScreenState();
}

class _TrashScreenState extends State<TrashScreen> {
  List<TrashItem>? _items;
  String? _error;
  String? _busyId;
  String _kind = 'all';

  /// True once a restore landed, so the Products tab reloads on return.
  bool _restored = false;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final items = await loadTrash(Supabase.instance.client);
      if (!mounted) return;
      setState(() {
        _items = items;
        _error = null;
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _items ??= const [];
        _error =
            error is PostgrestException &&
                isMissingRpc(error.code, error.message)
            ? trashNotInstalledMessage
            : describeLoadError(error, what: 'the trash');
      });
    }
  }

  Future<bool> _confirm({
    required String title,
    required String body,
    required String action,
  }) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: const Color(0xFF1F1F1F),
        title: Text(
          title,
          style: const TextStyle(color: kPrimaryText, fontSize: 16),
        ),
        content: Text(
          body,
          style: const TextStyle(color: kLabelText, fontSize: 13.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: adhelRed),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: Text(action),
          ),
        ],
      ),
    );
    return confirmed == true;
  }

  Future<void> _restore(TrashItem item) async {
    final messenger = ScaffoldMessenger.of(context);
    final ok = await _confirm(
      title: 'Restore ${trashKindLabel(item.kind).toLowerCase()}?',
      body:
          '${item.label} comes back exactly as it was, and anything that '
          'pointed at it points at it again.',
      action: 'Restore',
    );
    if (!ok || !mounted) return;
    setState(() => _busyId = item.id);
    try {
      final result = await restoreFromTrash(Supabase.instance.client, item.id);
      _restored = true;
      await _load();
      messenger.showSnackBar(SnackBar(content: Text(describeRestore(result))));
    } catch (error) {
      messenger.showSnackBar(
        SnackBar(content: Text(describeTrashError(error, what: 'the restore'))),
      );
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  Future<void> _purge(TrashItem item) async {
    final messenger = ScaffoldMessenger.of(context);
    final ok = await _confirm(
      title: 'Delete forever?',
      body: '${item.label} is removed for good. This cannot be undone.',
      action: 'Delete forever',
    );
    if (!ok || !mounted) return;
    setState(() => _busyId = item.id);
    try {
      await purgeTrashItem(Supabase.instance.client, item.id);
      await _load();
      messenger.showSnackBar(
        SnackBar(content: Text('${item.label} deleted forever.')),
      );
    } catch (error) {
      messenger.showSnackBar(
        SnackBar(content: Text(describeTrashError(error, what: 'the delete'))),
      );
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  Future<void> _emptyAll() async {
    final messenger = ScaffoldMessenger.of(context);
    final count = _items?.length ?? 0;
    final ok = await _confirm(
      title: 'Empty the trash?',
      body:
          'All $count ${count == 1 ? 'item' : 'items'} are removed for good. '
          'This cannot be undone.',
      action: 'Empty trash',
    );
    if (!ok || !mounted) return;
    setState(() => _busyId = 'all');
    try {
      final purged = await emptyTrash(Supabase.instance.client);
      await _load();
      messenger.showSnackBar(
        SnackBar(content: Text('Trash emptied: $purged deleted forever.')),
      );
    } catch (error) {
      messenger.showSnackBar(
        SnackBar(content: Text(describeTrashError(error, what: 'the trash'))),
      );
    } finally {
      if (mounted) setState(() => _busyId = null);
    }
  }

  @override
  Widget build(BuildContext context) {
    final items = _items;
    final canEmpty = widget.staff?.role == 'admin';
    final counts = <String, int>{};
    for (final item in items ?? const <TrashItem>[]) {
      counts[item.kind] = (counts[item.kind] ?? 0) + 1;
    }
    final visible = items == null
        ? const <TrashItem>[]
        : (_kind == 'all'
              ? items
              : items.where((item) => item.kind == _kind).toList());
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop) Navigator.of(context).pop<bool>(_restored);
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: kPrimaryText,
          title: const Text('Trash'),
          leading: IconButton(
            icon: const Icon(Icons.arrow_back),
            tooltip: 'Back',
            onPressed: () => Navigator.of(context).pop<bool>(_restored),
          ),
          actions: [
            if (canEmpty && (items?.isNotEmpty ?? false))
              TextButton.icon(
                onPressed: _busyId == null
                    ? () => unawaited(_emptyAll())
                    : null,
                icon: const Icon(Icons.delete_sweep_outlined, size: 18),
                label: const Text('Empty'),
                style: TextButton.styleFrom(foregroundColor: adhelRedText),
              ),
          ],
        ),
        body: RefreshIndicator(
          color: adhelRed,
          onRefresh: _load,
          child: ListView(
            physics: const AlwaysScrollableScrollPhysics(),
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 32),
            children: [
              const Text(
                'Deleted products, customers, vendors, categories, orders, '
                'purchase orders and coupons wait here for '
                '$trashRetentionDays days, then go for good at the nightly '
                'purge.',
                style: TextStyle(color: kLabelText, fontSize: 13, height: 1.4),
              ),
              const SizedBox(height: 12),
              if (_error != null)
                Container(
                  padding: const EdgeInsets.all(12),
                  decoration: BoxDecoration(
                    color: kCardFill,
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Text(
                    _error!,
                    style: const TextStyle(color: adhelRedText, fontSize: 13),
                  ),
                )
              else if (items == null)
                const Padding(
                  padding: EdgeInsets.only(top: 40),
                  child: Center(
                    child: CircularProgressIndicator(color: adhelRed),
                  ),
                )
              else if (items.isEmpty)
                const Padding(
                  padding: EdgeInsets.only(top: 40),
                  child: Center(
                    child: Text(
                      'The trash is empty.',
                      style: TextStyle(color: kLabelText, fontSize: 14),
                    ),
                  ),
                )
              else ...[
                Wrap(
                  spacing: 6,
                  runSpacing: 6,
                  children: [
                    _chip('all', 'All (${items.length})'),
                    for (final kind in trashKinds)
                      if (counts.containsKey(kind))
                        _chip(
                          kind,
                          '${trashKindLabel(kind)}s (${counts[kind]})',
                        ),
                  ],
                ),
                const SizedBox(height: 10),
                for (final item in visible) _row(item),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _chip(String kind, String label) {
    final selected = _kind == kind;
    return ChoiceChip(
      label: Text(label),
      selected: selected,
      selectedColor: adhelRed,
      backgroundColor: kCardFill,
      labelStyle: TextStyle(
        color: selected ? Colors.white : kLabelText,
        fontSize: 12.5,
      ),
      onSelected: (_) => setState(() => _kind = kind),
    );
  }

  Widget _row(TrashItem item) {
    final busy = _busyId != null;
    final when = item.deletedAt;
    final deleted = when == null
        ? ''
        : '${when.day}/${when.month} '
              '${when.hour.toString().padLeft(2, '0')}:'
              '${when.minute.toString().padLeft(2, '0')}';
    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: kCardFill,
        borderRadius: BorderRadius.circular(12),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.12),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: Text(
                  trashKindLabel(item.kind),
                  style: const TextStyle(color: kLabelText, fontSize: 11.5),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  item.label,
                  maxLines: 2,
                  overflow: TextOverflow.ellipsis,
                  style: const TextStyle(
                    color: kPrimaryText,
                    fontSize: 14.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ],
          ),
          if (item.detail.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              item.detail,
              style: const TextStyle(color: kLabelText, fontSize: 12.5),
            ),
          ],
          const SizedBox(height: 6),
          Text(
            [
              if (deleted.isNotEmpty) 'Deleted $deleted',
              if (item.deletedBy.isNotEmpty) 'by ${item.deletedBy}',
            ].join(' '),
            style: const TextStyle(color: kMutedText, fontSize: 12),
          ),
          Text(
            describeTrashExpiry(item.expiresAt, DateTime.now()),
            style: const TextStyle(
              color: adhelRedText,
              fontSize: 12,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 10),
          Row(
            children: [
              FilledButton.icon(
                style: FilledButton.styleFrom(backgroundColor: adhelRed),
                onPressed: busy ? null : () => unawaited(_restore(item)),
                icon: const Icon(Icons.restore, size: 16),
                label: const Text('Restore'),
              ),
              const SizedBox(width: 8),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: adhelRedText,
                  side: const BorderSide(color: Colors.white24),
                ),
                onPressed: busy ? null : () => unawaited(_purge(item)),
                icon: const Icon(Icons.delete_forever_outlined, size: 16),
                label: const Text('Delete forever'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}
