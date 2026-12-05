// Correcting a stock figure from the shop floor.
//
// This is the one thing a person holding the phone in front of the shelf can
// do that nobody at the PC can: count what is actually there. The app could
// already show every stock number and change none of them, so a miscount
// found at the shelf had to be carried back to the till and retyped from
// memory — which is how a correction becomes a second error.
//
// It goes through the same public `adjust_inventory` RPC the portal's own
// adjustment workflow uses, against the same MAIN location the opening stock
// in add_product_screen posts to. The RPC requires an admin or manager role
// and refuses a blank reason; both refusals are translated here into
// something a shop floor can read, rather than shown as a Postgres error.
//
// Three ways to say the same thing: add some, remove some, or state the
// counted total and let the sheet work out the movement. The third is the
// one a stock count actually wants — nobody counting a shelf of 37 wants to
// first look up that the record says 41 and then type "remove 4".
//
// The reason is a closed list (stock_rules.dart), stored as "[Reason] free
// text" so the movement log can be grouped by it later. Restocking a
// delivery is NOT an adjustment and lives in stock_restock.dart; this sheet
// is for when the record and the shelf disagree.

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'brand.dart';
import 'catalog_row.dart';
import 'load_error.dart';
import 'logic.dart';
import 'stock_rules.dart';

/// Failure carrying wording already fit for the screen.
class StockAdjustException implements Exception {
  const StockAdjustException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// Which inventory location holds the shelf count.
///
/// Same reasoning as add_product_screen's opening stock: a variant is seeded
/// a balance row per active location, and taking whichever row PostgREST
/// happened to return first would post a shop-floor count to a warehouse
/// nobody at the counter can see. MAIN wins when there is a choice; with one
/// row there is nothing to choose.
Future<String> resolveStockLocation(
  SupabaseClient client,
  String variantId,
) async {
  final balanceRows = await client
      .from('inventory_balances')
      .select('location_id')
      .eq('variant_id', variantId);
  final locationIds = [
    for (final row in balanceRows) '${row['location_id'] ?? ''}',
  ].where((id) => id.isNotEmpty).toList();
  if (locationIds.isEmpty) {
    throw const StockAdjustException(
      'This product has no stock record to adjust.',
    );
  }
  if (locationIds.length == 1) return locationIds.first;
  try {
    final locations = await client
        .from('inventory_locations')
        .select('id, code')
        .inFilter('id', locationIds);
    for (final row in locations) {
      if ('${row['code'] ?? ''}'.toUpperCase() == 'MAIN') {
        return '${row['id'] ?? ''}';
      }
    }
  } catch (_) {
    // Keep the first seeded location rather than refusing a correction over
    // a naming lookup.
  }
  return locationIds.first;
}

/// The variant's on-hand total, summed across locations. This is the figure
/// `adjust_inventory` moves, so it is the one a counted total is compared
/// against — not `available`, which also subtracts stock promised to open
/// orders that is still physically on the shelf being counted.
Future<num> readStockOnHand(SupabaseClient client, String variantId) async {
  final rows = await client
      .from('inventory_balances')
      .select('on_hand')
      .eq('variant_id', variantId);
  num onHand = 0;
  for (final row in rows) {
    onHand += asNum(row['on_hand']);
  }
  return onHand;
}

/// The variant's available total, summed across locations the same way the
/// Products tab sums it, so a caller shows a figure it actually read rather
/// than one it computed and hoped for.
Future<num> readAvailableTotal(SupabaseClient client, String variantId) async {
  final rows = await client
      .from('inventory_balances')
      .select('available, on_hand, reserved, damaged')
      .eq('variant_id', variantId);
  num available = 0;
  for (final row in rows) {
    available +=
        num.tryParse('${row['available']}') ??
        (asNum(row['on_hand']) -
            asNum(row['reserved']) -
            asNum(row['damaged']));
  }
  return available;
}

/// Posts the adjustment and reads the resulting balance back.
///
/// Returns the variant's new available total.
Future<num> applyStockAdjustment(
  SupabaseClient client, {
  required String variantId,
  required num delta,
  required String reason,
  required String idempotencyKey,
}) async {
  final locationId = await resolveStockLocation(client, variantId);
  await client.rpc<dynamic>(
    'adjust_inventory',
    params: {
      'variant_id': variantId,
      'location_id': locationId,
      'quantity_delta': delta,
      'reference_id': null,
      'reason': reason,
      'idempotency_key': idempotencyKey,
      // The portal's own default. Letting available go negative would put
      // the storefront in a state where it can sell what the shelf does not
      // have; a count that says otherwise is a count worth re-checking.
      'allow_negative_available': false,
    },
  );
  return readAvailableTotal(client, variantId);
}

/// Turns whatever the database said into something a shop floor can act on.
///
/// The three refusals a counter will actually meet get plain words. Anything
/// else is passed through load_error's wording with the server's own
/// message and code intact — never a generic line, because "something went
/// wrong" is exactly what leaves a staffer retrying a change that will
/// never land.
String describeStockFailure(Object error, {String what = 'the stock change'}) {
  if (error is StockAdjustException) return error.message;
  if (error is PostgrestException) {
    final detail = error.message.toLowerCase();
    if (error.code == '42501') {
      // The RPCs say exactly which role they wanted ("A manager role is
      // required", "A staff role is required"); repeat that rather than
      // guess, since Restock and Adjust want different ones.
      final said = error.message.trim();
      return said.isEmpty
          ? 'This account is not allowed to change stock (error 42501).'
          : '$said (error 42501). If your role was changed, sign out and '
                'in again.';
    }
    // The RPC raises this when the correction would drive available below
    // zero — the one refusal a counter will actually meet.
    if (detail.contains('negative')) {
      return 'That would leave less than zero in stock. Check the count.';
    }
    /* apply_inventory_change refuses unless BOTH the variant and its product
       are active, and says "the product variant is not active" either way.
       On this app that is almost always the product being hidden from the
       shop — the variant is fine — so the raw wording sends staff looking at
       the wrong thing. */
    if (detail.contains('not active')) {
      return 'This product is hidden from the shop, and stock cannot be '
          'changed while it is. Show it in the shop first — the pencil at '
          'the top of this page.';
    }
  }
  return describeSaveError(error, what: what);
}

/// Asks before a figure that looks like a slip goes to the database.
/// Returns true only when the staffer chose to go ahead.
Future<bool> confirmLargeQuantity(
  BuildContext context, {
  required String title,
  required String message,
  required String confirmLabel,
}) async {
  final confirmed = await showDialog<bool>(
    context: context,
    builder: (dialogContext) => AlertDialog(
      backgroundColor: const Color(0xFF1F1F1F),
      title: Text(
        title,
        style: const TextStyle(color: Colors.white, fontSize: 16),
      ),
      content: Text(
        message,
        style: const TextStyle(
          color: Colors.white70,
          fontSize: 13.5,
          height: 1.4,
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(dialogContext).pop(false),
          child: const Text('Go back'),
        ),
        FilledButton(
          style: FilledButton.styleFrom(backgroundColor: adhelRed),
          onPressed: () => Navigator.of(dialogContext).pop(true),
          child: Text(confirmLabel),
        ),
      ],
    ),
  );
  return confirmed == true;
}

/// The field styling both stock sheets share.
InputDecoration stockFieldDecoration(
  String label, {
  String? suffix,
  String? hint,
}) {
  return InputDecoration(
    labelText: label,
    labelStyle: const TextStyle(color: kLabelText),
    hintText: hint,
    hintStyle: const TextStyle(color: kMutedText),
    suffixText: suffix,
    suffixStyle: const TextStyle(color: kMutedText),
    enabledBorder: const OutlineInputBorder(
      borderSide: BorderSide(color: kHairline),
    ),
    focusedBorder: const OutlineInputBorder(
      borderSide: BorderSide(color: adhelRed),
    ),
  );
}

/// Digits and one decimal point. The validators still check the parse — a
/// pasted "NaN" never reaches them, but a second "." can — so this only
/// spares the keyboard, it does not stand in for the rules.
final List<TextInputFormatter> quantityInputFormatters = [
  FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
];

/// The Cancel / submit row both sheets end with. Both are disabled while a
/// request is in flight: neither sheet can be swiped away mid-request, and
/// Cancel is the only other way out.
Widget stockSheetActions({
  required bool saving,
  required VoidCallback onCancel,
  required VoidCallback onSubmit,
  required String submitLabel,
}) {
  return Row(
    children: [
      SizedBox(
        height: 46,
        child: TextButton(
          style: TextButton.styleFrom(foregroundColor: kLabelText),
          onPressed: saving ? null : onCancel,
          child: const Text('Cancel'),
        ),
      ),
      const SizedBox(width: 8),
      Expanded(
        // A floor, not a fixed height: "Remove from stock" is the longest
        // label in the app and clipped inside a fixed 46 once the text
        // scale passed about 1.6x on a narrow phone.
        child: ConstrainedBox(
          constraints: const BoxConstraints(minHeight: 46),
          child: FilledButton(
            style: FilledButton.styleFrom(
              backgroundColor: adhelRed,
              foregroundColor: Colors.white,
              disabledBackgroundColor: adhelRed.withValues(alpha: 0.35),
            ),
            onPressed: saving ? null : onSubmit,
            child: saving
                ? const SizedBox(
                    width: 18,
                    height: 18,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: Colors.white,
                    ),
                  )
                : Text(submitLabel),
          ),
        ),
      ),
    ],
  );
}

/// The frame both stock sheets open in: nothing but an explicit button
/// closes it, and the keyboard pushes it up rather than covering it.
Future<num?> showStockSheet(BuildContext context, Widget sheet) {
  return showModalBottomSheet<num>(
    context: context,
    backgroundColor: const Color(0xFF141414),
    isScrollControlled: true,
    /* Neither a swipe nor a tap outside may close this. Both default to
       true, and either one landing while the RPC was in flight tore down
       the sheet's State: the adjustment still committed, but the value it
       returns is delivered by popping THIS route, so the detail page never
       heard, showed the old figure, and invited a staffer to make the same
       correction a second time — which would apply twice, because a new
       sheet mints a new idempotency key. Cancel is an explicit button. */
    isDismissible: false,
    enableDrag: false,
    builder: (sheetContext) => Padding(
      padding: EdgeInsets.only(
        bottom: MediaQuery.of(sheetContext).viewInsets.bottom,
      ),
      // Scrollable, because the keyboard leaves very little of a short
      // screen: with the fields, a chip strip and two buttons, the column
      // is taller than what remains and would overflow off the bottom.
      child: SingleChildScrollView(child: sheet),
    ),
  );
}

/// The sheet itself. Returns the variant's new available total once the
/// adjustment is durable, or null if nothing was changed.
///
/// [onHand] is the current on-hand figure when the caller already has it
/// (the detail page does); otherwise the sheet reads it, because "set the
/// counted total" cannot compute a movement without it.
Future<num?> showStockAdjustSheet(
  BuildContext context,
  VariantRow row, {
  num? onHand,
}) {
  return showStockSheet(context, _StockAdjustSheet(row: row, onHand: onHand));
}

/// The three things an adjustment can say.
enum _Mode { add, remove, count }

class _StockAdjustSheet extends StatefulWidget {
  const _StockAdjustSheet({required this.row, required this.onHand});

  final VariantRow row;
  final num? onHand;

  @override
  State<_StockAdjustSheet> createState() => _StockAdjustSheetState();
}

class _StockAdjustSheetState extends State<_StockAdjustSheet> {
  final TextEditingController _quantity = TextEditingController();
  final TextEditingController _detail = TextEditingController();

  _Mode _mode = _Mode.add;
  String? _reason;
  bool _saving = false;
  String? _error;

  /// The record's on-hand figure. Null until read; stays null if the read
  /// failed, in which case "Set count" is withheld rather than computed
  /// against a number the sheet does not have.
  late num? _onHand = widget.onHand;
  bool _onHandFailed = false;

  /// Minted once per (delta, note) so a retry after a timeout replays the
  /// same key and the server's dedupe returns the movement it already
  /// recorded instead of counting the stock twice.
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
      if (!mounted) return;
      setState(() => _onHandFailed = true);
    }
  }

  @override
  void dispose() {
    _quantity.dispose();
    _detail.dispose();
    super.dispose();
  }

  Future<void> _save() async {
    if (_saving) return;
    final typed = parseQuantity(_quantity.text);
    final num delta;
    if (_mode == _Mode.count) {
      final onHand = _onHand;
      if (onHand == null) {
        setState(
          () => _error = _onHandFailed
              ? 'The current count could not be read, so a total cannot be '
                    'set. Use Add or Remove, or try again.'
              : 'Still reading the current count — one moment.',
        );
        return;
      }
      final problem = countedQuantityError(typed);
      if (problem != null) {
        setState(() => _error = problem);
        return;
      }
      delta = deltaForCount(typed!, onHand);
      if (delta == 0) {
        setState(
          () => _error =
              'The record already says ${qtyLabel(onHand)} — nothing to '
              'change.',
        );
        return;
      }
    } else {
      final problem = quantityError(typed);
      if (problem != null) {
        setState(() => _error = problem);
        return;
      }
      delta = _mode == _Mode.add ? typed! : -typed!;
    }
    final reasonProblem = adjustReasonError(_reason, _detail.text);
    if (reasonProblem != null) {
      setState(() => _error = reasonProblem);
      return;
    }
    final note = formatAdjustNote(_reason!, _detail.text);
    setState(() => _error = null);

    final unit = unitLabel(widget.row.unitName);
    final against = _onHand ?? widget.row.available;
    if (needsQuantityConfirm(delta, against)) {
      final size = qtyLabel(delta.abs());
      final confirmed = await confirmLargeQuantity(
        context,
        title: delta > 0 ? 'Add $size $unit?' : 'Remove $size $unit?',
        message:
            'That is a big change against the ${qtyLabel(against)} $unit on '
            'record for ${widget.row.title}. Post it anyway?',
        confirmLabel: delta > 0 ? 'Add it' : 'Remove it',
      );
      if (!confirmed || !mounted) return;
    }

    final fingerprint = '$delta|$note';
    if (_key == null || _keyFingerprint != fingerprint) {
      _key = uuidV4();
      _keyFingerprint = fingerprint;
    }
    setState(() {
      _saving = true;
      _error = null;
    });
    try {
      final available = await applyStockAdjustment(
        Supabase.instance.client,
        variantId: widget.row.variantId,
        delta: delta,
        reason: note,
        idempotencyKey: _key!,
      );
      if (!mounted) return;
      Navigator.of(context).pop(available);
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        // The key deliberately survives: if this was a timeout on a change
        // that landed, the replayed key stops the retry counting it twice.
        _error = describeStockFailure(error, what: 'the adjustment');
      });
    }
  }

  String get _submitLabel {
    switch (_mode) {
      case _Mode.add:
        return 'Add to stock';
      case _Mode.remove:
        return 'Remove from stock';
      case _Mode.count:
        return 'Set the count';
    }
  }

  String get _onHandLine {
    final unit = unitLabel(widget.row.unitName);
    final onHand = _onHand;
    final available = qtyLabel(widget.row.available);
    if (onHand == null) {
      return _onHandFailed
          ? 'Available to sell: $available $unit · on hand not read'
          : 'Available to sell: $available $unit · reading on hand…';
    }
    return 'On hand: ${qtyLabel(onHand)} $unit · available to sell: '
        '$available $unit';
  }

  @override
  Widget build(BuildContext context) {
    final unit = unitLabel(widget.row.unitName);
    final reason = _reason;
    final detailRequired = reason != null && reasonNeedsDetail(reason);
    return PopScope(
      /* isDismissible and enableDrag stop a tap outside and a swipe, but
         neither touches the Android back button or the back gesture — and
         those tear the sheet down just as completely, losing the returned
         figure while the adjustment still commits. This is the only thing
         that refuses a back press mid-save. */
      canPop: !_saving,
      child: SafeArea(
        child: Padding(
          padding: const EdgeInsets.fromLTRB(18, 14, 18, 18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'ADJUST STOCK',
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
              Text(
                _onHandLine,
                style: const TextStyle(color: kLabelText, fontSize: 12.5),
              ),
              const SizedBox(height: 14),
              Row(
                children: [
                  Expanded(child: _modeChip('Add', Icons.add, _Mode.add)),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _modeChip('Remove', Icons.remove, _Mode.remove),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: _modeChip(
                      'Set count',
                      Icons.fact_check_outlined,
                      _Mode.count,
                      // Withheld, not greyed into mystery: the line above
                      // says the count is still being read or was not.
                      enabled: _onHand != null,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 12),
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
                  _mode == _Mode.count ? 'Counted total' : 'How many',
                  suffix: unit,
                ),
              ),
              const SizedBox(height: 12),
              InputDecorator(
                decoration: stockFieldDecoration('Reason'),
                isEmpty: reason == null,
                child: DropdownButtonHideUnderline(
                  child: DropdownButton<String>(
                    value: reason,
                    isExpanded: true,
                    isDense: true,
                    dropdownColor: const Color(0xFF1F1F1F),
                    style: const TextStyle(color: kPrimaryText, fontSize: 15),
                    hint: const Text(
                      'Pick one',
                      style: TextStyle(color: kMutedText, fontSize: 15),
                    ),
                    onChanged: _saving
                        ? null
                        : (next) => setState(() => _reason = next),
                    items: [
                      for (final option in adjustReasons)
                        DropdownMenuItem(value: option, child: Text(option)),
                    ],
                  ),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _detail,
                enabled: !_saving,
                textCapitalization: TextCapitalization.sentences,
                style: const TextStyle(color: kPrimaryText, fontSize: 15),
                decoration: stockFieldDecoration(
                  detailRequired ? 'Details (required)' : 'Details (optional)',
                  hint: detailRequired
                      ? 'What happened, in a few words'
                      : 'Anything the log should keep',
                ),
              ),
              if (reason != null) ...[
                const SizedBox(height: 8),
                ValueListenableBuilder<TextEditingValue>(
                  valueListenable: _detail,
                  builder: (context, value, child) => Text(
                    'Log entry: ${formatAdjustNote(reason, value.text)}',
                    maxLines: 2,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: kMutedText, fontSize: 12),
                  ),
                ),
              ],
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
                submitLabel: _submitLabel,
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _modeChip(
    String label,
    IconData icon,
    _Mode mode, {
    bool enabled = true,
  }) {
    final selected = _mode == mode;
    final tone = switch (mode) {
      _Mode.add => stockOk,
      _Mode.remove => adhelRed,
      _Mode.count => stockLow,
    };
    return Opacity(
      opacity: enabled ? 1 : 0.45,
      child: Material(
        color: selected ? tone.withValues(alpha: 0.20) : kCardFill,
        borderRadius: BorderRadius.circular(10),
        child: InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: _saving || !enabled
              ? null
              : () => setState(() {
                  _mode = mode;
                  _error = null;
                }),
          child: Container(
            height: 42,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(10),
              border: Border.all(color: selected ? tone : kHairline),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  icon,
                  size: 17,
                  color: selected ? kPrimaryText : kMutedText,
                ),
                const SizedBox(width: 6),
                Flexible(
                  child: Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(
                      color: selected ? kPrimaryText : kLabelText,
                      fontSize: 13.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
