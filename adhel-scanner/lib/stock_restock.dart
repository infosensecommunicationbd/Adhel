// Booking a delivery onto the shelf from the phone.
//
// A product the Products tab paints amber or red is a product somebody is
// about to restock, and until now the only way to record that from the
// shop floor was the Adjust sheet with "Received from vendor" typed as the
// reason — an adjustment_in in the movement log, indistinguishable from a
// correction. Receiving is its own movement type, and the portal's own
// Receive dialog posts it through `receive_stock`; this sheet posts the
// same RPC with the same reference type ('manual_receipt'), so a delivery
// booked on the phone reads in the log exactly like one booked on the PC.
//
// `receive_stock` admits every staff role, not just managers — a delivery
// is routine, a correction is not — so a plain staff account can use this
// sheet and not the other.
//
// There is deliberately NO buy-cost field. `receive_stock(variant_id,
// location_id, quantity, reference_type, reference_id, note,
// idempotency_key)` carries no unit cost; the only receipt path that moves
// the buy rate is `receive_purchase_order_item`, which needs a purchase
// order line. Inventing a cost here would have meant a second write to the
// variant's cost through a different RPC, outside the receipt's own
// idempotency — a half-landed delivery could then re-price the product. The
// buy rate stays the portal's job.

import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'brand.dart';
import 'catalog_row.dart';
import 'logic.dart';
import 'stock_adjust.dart';
import 'stock_rules.dart';

/// Posts the receipt and reads the resulting balance back. Returns the
/// variant's new available total.
Future<num> applyStockReceipt(
  SupabaseClient client, {
  required String variantId,
  required num quantity,
  required String? note,
  required String idempotencyKey,
}) async {
  final locationId = await resolveStockLocation(client, variantId);
  await client.rpc<dynamic>(
    'receive_stock',
    params: {
      'variant_id': variantId,
      'location_id': locationId,
      'quantity': quantity,
      // The portal's Receive dialog files an off-PO delivery under this
      // same type (app/staff-portal/page.tsx), so the log does not split
      // phone receipts from PC receipts.
      'reference_type': 'manual_receipt',
      'reference_id': null,
      'note': note,
      'idempotency_key': idempotencyKey,
    },
  );
  return readAvailableTotal(client, variantId);
}

/// The sheet. Returns the variant's new available total once the receipt
/// is durable, or null if nothing was posted.
///
/// [onHand] is the current on-hand figure when the caller already has it;
/// otherwise the sheet reads it, because the "is this a slip" check
/// compares the delivery against what is already there.
Future<num?> showStockRestockSheet(
  BuildContext context,
  VariantRow row, {
  num? onHand,
}) {
  return showStockSheet(context, _RestockSheet(row: row, onHand: onHand));
}

class _RestockSheet extends StatefulWidget {
  const _RestockSheet({required this.row, required this.onHand});

  final VariantRow row;
  final num? onHand;

  @override
  State<_RestockSheet> createState() => _RestockSheetState();
}

class _RestockSheetState extends State<_RestockSheet> {
  final TextEditingController _quantity = TextEditingController();
  final TextEditingController _note = TextEditingController();

  bool _saving = false;
  String? _error;

  /// Read for the confirm threshold only; a failed read falls back to the
  /// row's available figure, which is close enough to catch a slipped digit.
  late num? _onHand = widget.onHand;

  /// One key per (quantity, note) attempt, replayed on retry so a timeout
  /// on a receipt that landed cannot book the delivery twice.
  String? _key;
  String? _keyFingerprint;

  @override
  void initState() {
    super.initState();
    if (_onHand == null) _readOnHand();
  }

  Future<void> _readOnHand() async {
    try {
      final onHand = await readStockOnHand(
        Supabase.instance.client,
        widget.row.variantId,
      );
      if (!mounted) return;
      setState(() => _onHand = onHand);
    } catch (_) {
      // The line under the title keeps showing the available figure; the
      // confirm check uses it too.
    }
  }

  @override
  void dispose() {
    _quantity.dispose();
    _note.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    final quantity = parseQuantity(_quantity.text);
    final problem = quantityError(quantity);
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }
    setState(() => _error = null);
    final unit = unitLabel(widget.row.unitName);
    final against = _onHand ?? widget.row.available;
    if (needsQuantityConfirm(quantity!, against)) {
      final confirmed = await confirmLargeQuantity(
        context,
        title: 'Receive ${qtyLabel(quantity)} $unit?',
        message:
            'That is a big delivery against the ${qtyLabel(against)} $unit on '
            'record for ${widget.row.title}. Book it anyway?',
        confirmLabel: 'Book it',
      );
      if (!confirmed || !mounted) return;
    }
    final note = _note.text.replaceAll(RegExp(r'\s+'), ' ').trim();
    final fingerprint = '$quantity|$note';
    if (_key == null || _keyFingerprint != fingerprint) {
      _key = uuidV4();
      _keyFingerprint = fingerprint;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final available = await applyStockReceipt(
        Supabase.instance.client,
        variantId: widget.row.variantId,
        quantity: quantity,
        note: note.isEmpty ? null : note,
        idempotencyKey: _key!,
      );
      if (!mounted) return;
      Navigator.of(context).pop(available);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        // The key survives a failure on purpose — see the field comment.
        _error = describeStockFailure(error, what: 'the delivery');
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final unit = unitLabel(widget.row.unitName);
    final onHand = _onHand;
    final level = widget.row.level;
    return PopScope(
      // The back button and gesture would tear the sheet down mid-save just
      // as a swipe would; this is the only thing that refuses them.
      canPop: !_saving,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'RESTOCK',
                style: TextStyle(
                  color: kMutedText,
                  fontSize: 11,
                  fontWeight: FontWeight.w700,
                  letterSpacing: 0.9,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                widget.row.title,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: kPrimaryText,
                  fontSize: 15.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 3),
              Row(
                children: [
                  if (level != StockLevel.ok) ...[
                    Icon(
                      level == StockLevel.out
                          ? Icons.remove_circle_outline
                          : Icons.warning_amber_rounded,
                      size: 14,
                      color: level == StockLevel.out ? adhelRedText : stockLow,
                    ),
                    const SizedBox(width: 4),
                  ],
                  Flexible(
                    child: Text(
                      onHand == null
                          ? 'Available to sell now: '
                                '${qtyLabel(widget.row.available)} $unit'
                          : 'On hand now: ${qtyLabel(onHand)} $unit · '
                                'reorder at ${qtyLabel(widget.row.reorderPoint)}',
                      maxLines: 2,
                      style: const TextStyle(color: kLabelText, fontSize: 12.5),
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              TextField(
                controller: _quantity,
                autofocus: true,
                enabled: !_saving,
                keyboardType: const TextInputType.numberWithOptions(
                  decimal: true,
                ),
                inputFormatters: quantityInputFormatters,
                style: const TextStyle(color: kPrimaryText, fontSize: 16),
                decoration: stockFieldDecoration(
                  'Quantity received',
                  suffix: unit,
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _note,
                enabled: !_saving,
                textCapitalization: TextCapitalization.sentences,
                style: const TextStyle(color: kPrimaryText, fontSize: 15),
                decoration: stockFieldDecoration(
                  'Supplier or reference (optional)',
                  hint: 'Vendor name, invoice or challan number',
                ),
              ),
              const SizedBox(height: 8),
              const Text(
                'The buy rate is not changed here — set it from the product '
                'page or the portal.',
                style: TextStyle(color: kMutedText, fontSize: 12),
              ),
              if (_error != null) ...[
                const SizedBox(height: 12),
                Text(
                  _error!,
                  style: const TextStyle(color: adhelRedText, fontSize: 12.5),
                ),
              ],
              const SizedBox(height: 16),
              stockSheetActions(
                saving: _saving,
                onCancel: () => Navigator.of(context).pop(),
                onSubmit: _save,
                submitLabel: 'Add to stock',
              ),
            ],
          ),
        ),
      ),
    );
  }
}
