// Completing a walk-in cash sale straight from the phone. The Cart tab
// mirrors the portal's open sale through live_carts; this bar turns that
// mirror into a finished order by calling the same public create_staff_sale
// RPC the portal's sale dialog submits through (web repo:
// lib/supabase/admin.ts createStaffSale → private.create_staff_sale in
// migrations 20260804000100_staff_sale_walkin.sql and
// 20260807000200_custom_line_amounts.sql). Deliberately the minimal counter
// path only — no customer record, cash payment — anything fancier (dues,
// customer photos, bkash) belongs on the PC where the full dialog lives.

import 'dart:async';
import 'dart:convert';
import 'dart:math';

import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'brand.dart';
import 'logic.dart';

/// Compact bottom action bar the Cart tab mounts under the line list: one
/// full-width "Complete sale" button (the total already shows above, so the
/// bar stays minimal), a confirmation dialog, and a spinner while the RPC
/// runs. Calls [onSubmitted] with a human message once the sale is durable.
class CartSaleBar extends StatefulWidget {
  const CartSaleBar({
    super.key,
    required this.cartRow,
    required this.onSubmitted,
    this.blocked = false,
  });

  /// True while a cart edit is still travelling to the portal. Charging
  /// then would bill the quantity as it was BEFORE the edit: the portal
  /// applies step/set/amount in place, so the line about to change is the
  /// line being charged, and the operator is left believing the difference
  /// is still owed.
  final bool blocked;

  /// The raw live_carts row as mirrored from the portal.
  final Map<String, dynamic> cartRow;

  /// Fired after the sale is recorded. [cartCleared] is false when the
  /// shared draft could not be cleared because the portal had changed it
  /// meanwhile — the caller must then leave its mirror alone and refetch,
  /// because whatever is still in that cart was NOT part of this sale.
  final void Function(String message, bool cartCleared) onSubmitted;

  /// Submittable only when every line names its variant: a line the portal
  /// published without a variantId (e.g. an unmatched scan) has no SKU or
  /// base unit to price, and the RPC would reject the whole sale anyway.
  bool get canSubmit {
    if (blocked) return false;
    final lines = _cartLines(cartRow);
    if (lines.isEmpty) return false;
    return lines.every((line) => '${line['variantId'] ?? ''}'.isNotEmpty);
  }

  @override
  State<CartSaleBar> createState() => _CartSaleBarState();
}

class _CartSaleBarState extends State<CartSaleBar> {
  bool _submitting = false;

  /// One idempotency key per CART CONTENT, not per attempt: an RPC that
  /// commits server-side but times out on this flaky-network device
  /// surfaces as an error, and the retry MUST replay the same key so the
  /// server's request-hash dedupe returns the already-created order
  /// instead of charging a second one. Cleared on success; re-minted only
  /// when the cart itself changes.
  String? _saleKey;
  String? _saleKeyFingerprint;

  Future<void> _completeSale() async {
    // Multi-touch can land two taps before the first setState paints.
    if (_submitting) return;
    /* Captured HERE, before the dialog, so the sale bills exactly the basket
       whose total the operator is about to read. Capturing after the confirm
       looked safer against a line arriving mid-dialog, but it meant the
       charge could differ from the figure on screen — the operator approves
       ৳450 for three items and is billed for four. A line that arrives
       during the dialog is simply not part of this sale: the content check
       below leaves it in the cart and says so. */
    final lines = _cartLines(widget.cartRow);
    final count = lines.length;
    if (count > _maxSaleLines) {
      // The RPC refuses more than 20 lines. Caught before the confirmation
      // rather than after it, so nobody approves a charge that cannot land.
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            '$count products — a sale takes at most $_maxSaleLines. '
            'Split the basket.',
          ),
        ),
      );
      return;
    }
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: const Color(0xFF1F1F1F),
        title: const Text(
          'Complete sale',
          style: TextStyle(color: Colors.white, fontSize: 16),
        ),
        content: Text(
          'Charge ${taka(widget.cartRow['total'])} for '
          '$count ${count == 1 ? 'item' : 'items'}? Cash sale.',
          style: const TextStyle(color: Colors.white70, fontSize: 13.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: adhelRed),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Confirm'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;

    final fingerprint = jsonEncode(lines);
    if (_saleKey == null || _saleKeyFingerprint != fingerprint) {
      _saleKey = _uuidV4();
      _saleKeyFingerprint = fingerprint;
    }
    setState(() => _submitting = true);
    try {
      final outcome = await _submitWalkInCashSale(
        Supabase.instance.client,
        lines,
        idempotencyKey: _saleKey!,
      );
      /* The key is retired only once the draft is gone. When the sale landed
         but the cart could not be cleared, the button stays armed over the
         very basket that was just charged — and clearing the key there would
         mint a fresh one, so an operator re-tapping to "make sure" would be
         billed a second time. Keeping it means an identical re-tap replays
         the same idempotency key and the RPC hands back the order it already
         created. A basket that really has changed produces a different
         fingerprint and correctly mints a new key. */
      if (outcome.cleared) {
        _saleKey = null;
        _saleKeyFingerprint = null;
      }
      if (!mounted) return;
      setState(() => _submitting = false);
      widget.onSubmitted(outcome.message, outcome.cleared);
    } catch (error) {
      if (!mounted) return;
      setState(() => _submitting = false);
      // The key survives into the retry: if this error was really a
      // timeout on a sale that landed, the replayed key makes the server
      // return the existing order instead of charging it again.
      final String message;
      if (error is _SaleException) {
        message = error.message;
      } else if (error is UnitMismatchException) {
        // Raised by convertQuantity in logic.dart, where the arithmetic
        // lives so it can be tested without a widget tree.
        message = error.message;
      } else if (error is PostgrestException) {
        message = 'The sale was not recorded: ${error.message}';
      } else {
        message =
            'The sale was not recorded — check the connection and try again.';
      }
      ScaffoldMessenger.of(
        context,
      ).showSnackBar(SnackBar(content: Text(message)));
    }
  }

  @override
  Widget build(BuildContext context) {
    final ready = widget.canSubmit && !_submitting;
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: SizedBox(
        width: double.infinity,
        height: 46,
        child: FilledButton(
          style: FilledButton.styleFrom(
            backgroundColor: adhelRed,
            foregroundColor: Colors.white,
            disabledBackgroundColor: adhelRed.withValues(alpha: 0.35),
            disabledForegroundColor: Colors.white70,
            shape: RoundedRectangleBorder(
              borderRadius: BorderRadius.circular(14),
            ),
          ),
          onPressed: ready ? () => unawaited(_completeSale()) : null,
          child: _submitting
              ? const SizedBox(
                  width: 18,
                  height: 18,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white,
                  ),
                )
              : Text(
                  'Complete sale · ${taka(widget.cartRow['total'])}',
                  style: const TextStyle(
                    fontSize: 14.5,
                    fontWeight: FontWeight.w700,
                  ),
                ),
        ),
      ),
    );
  }
}

/// Sale failure carrying a message already fit for the snackbar.
class _SaleException implements Exception {
  const _SaleException(this.message);

  final String message;

  @override
  String toString() => message;
}

/// The cart row's lines as string-keyed maps; anything malformed is dropped
/// rather than crashing the bar — the row comes off the wire as jsonb.
List<Map<String, dynamic>> _cartLines(Map<String, dynamic> cartRow) {
  final raw = cartRow['lines'];
  if (raw is! List) return const [];
  return [
    for (final line in raw)
      if (line is Map) Map<String, dynamic>.from(line),
  ];
}

/// Records the sale and clears the shared draft. Returns the success
/// message for the pill/snackbar. Ports the portal's sale submission
/// (app/staff-portal/page.tsx handleWorkflow "sale" case) down to its
/// walk-in cash defaults.
/// The RPC refuses a sale outside 1..20 lines
/// (private.create_staff_sale, migration 20260807000200).
const _maxSaleLines = 20;

/// What one cart line IS, for deciding whether the draft still holds the
/// basket that was just charged. Deliberately the fields a cart command can
/// change — never the timestamp, and never the raw jsonb text, whose key
/// order Postgres is free to normalise.
String _lineKey(Map<dynamic, dynamic> line) =>
    '${line['variantId']}|${line['rawQuantity']}|${line['unit']}|'
    '${line['customAmount']}';

List<String> _basketKeys(Iterable<Map<dynamic, dynamic>> lines) {
  final keys = [for (final line in lines) _lineKey(line)]..sort();
  return keys;
}

Future<({String message, bool cleared})> _submitWalkInCashSale(
  SupabaseClient client,
  List<Map<String, dynamic>> lines, {
  required String idempotencyKey,
}) async {
  final variantIds = <String>[
    for (final line in lines) '${line['variantId'] ?? ''}',
  ];
  if (variantIds.isEmpty || variantIds.any((id) => id.isEmpty)) {
    throw const _SaleException(
      'Every line needs a matched product before the sale can be completed.',
    );
  }

  // The cart lines carry rawQuantity in the line's ENTRY unit (a shopper
  // may have switched to grams while the variant's base unit is kg), but
  // the RPC prices `quantity` in the variant's BASE unit. One query fetches
  // every base unit — and the canonical SKU, so a stale mirrored line
  // without one still submits.
  final List<dynamic> variantRows = await client
      .from('product_variants')
      .select('id, sku, unit_name')
      .inFilter('id', variantIds.toSet().toList());
  final variants = <String, Map<String, dynamic>>{
    for (final row in variantRows)
      if (row is Map) '${row['id']}': Map<String, dynamic>.from(row),
  };

  // Merged by SKU exactly like the portal's handler merges duplicate picks:
  // quantities add up, the last typed price wins. live_carts lines are
  // keyed by variant so duplicates should not occur — this is a guard, not
  // a feature.
  final quantities = <String, double>{};
  final prices = <String, double>{};
  final skuByKey = <String, String>{};
  for (final line in lines) {
    final variant = variants['${line['variantId']}'];
    final label = '${line['label'] ?? line['sku'] ?? 'A line'}';
    if (variant == null) {
      throw _SaleException(
        '$label is no longer in the catalog — remove the line and retry.',
      );
    }
    final sku = '${line['sku'] ?? ''}'.trim().isNotEmpty
        ? '${line['sku']}'.trim()
        : '${variant['sku'] ?? ''}'.trim();
    if (sku.isEmpty) {
      throw _SaleException('$label has no SKU and cannot be sold.');
    }

    final baseUnit = '${variant['unit_name'] ?? ''}'.trim();
    final entryUnit = '${line['unit'] ?? ''}'.trim().isNotEmpty
        ? '${line['unit']}'.trim()
        : baseUnit;
    final rawQuantity = asNum(line['rawQuantity']);
    if (rawQuantity <= 0) {
      throw _SaleException('$label has no quantity — adjust it in the cart.');
    }
    final quantity = convertQuantity(rawQuantity, entryUnit, baseUnit);
    if (quantity <= 0) {
      throw _SaleException('$label has no quantity — adjust it in the cart.');
    }

    // A negotiated line total ("customer gave 45") travels to the RPC as a
    // per-BASE-unit price — customAmount / baseQuantity, rounded to 2 dp —
    // exactly what the portal's hidden salePrice input derives. An absent,
    // blank, or unparseable customAmount means the catalog price stands,
    // which the RPC applies when `price` is omitted.
    double? price;
    final rawCustom = line['customAmount'];
    if (rawCustom != null && '$rawCustom'.trim().isNotEmpty) {
      final custom = num.tryParse('$rawCustom');
      if (custom != null && custom.isFinite && custom >= 0) {
        price = ((custom / quantity) * 100).round() / 100;
      }
    }

    final key = sku.toLowerCase();
    quantities[key] = (quantities[key] ?? 0) + quantity;
    skuByKey[key] = sku;
    if (price != null) prices[key] = price;
  }

  final items = <Map<String, dynamic>>[
    for (final key in quantities.keys)
      {
        'sku': skuByKey[key],
        // Re-rounded to 3 dp after any merge: per-line values already are,
        // and every quantity column in the database is numeric(14,3) — a
        // float-dust sum would be stored rounded and then fail the
        // reservation comparison.
        'quantity': roundStored(quantities[key] ?? 0),
        if (prices.containsKey(key)) 'price': prices[key],
      },
  ];

  // The same public wrapper and argument names the portal submits through
  // (client.rpc("create_staff_sale", …) in lib/supabase/admin.ts). Cash
  // walk-in: the RPC resolves the empty details to the shared Walk-in
  // customer, and cash_on_delivery lands as processing/paid on the spot.
  final result = await client.rpc(
    'create_staff_sale',
    params: {
      'customer_name': 'Walk-in',
      'phone': '',
      'email': '',
      'shipping_address': {
        'address_line_1': 'In-store pickup',
        'city': 'Dhaka',
      },
      'payment_method': 'cash_on_delivery',
      'items': items,
      'notes':
          'Phone counter sale · ${items.length} '
          '${items.length == 1 ? 'product' : 'products'}',
      'idempotency_key': idempotencyKey,
    },
  );

  final map = result is Map ? result : const {};
  final orderNumber = '${map['order_number'] ?? ''}';
  final totalText = map.containsKey('total') ? ' · ${taka(map['total'])}' : '';
  final recorded = orderNumber.isEmpty
      ? 'Sale recorded$totalText'
      : 'Sale $orderNumber recorded$totalText';

  /* The sale is durable — now clear the shared draft, but only while it
     still holds the basket that was charged.

     It began as a blanket upsert of an empty cart, and that quietly threw
     away money: the portal keeps scanning while the RPC is in flight, a
     line it adds in that window is not in `lines` (so it is never charged)
     yet was erased by the wipe — and the portal reads an incoming
     `is_open: false` with no lines as "completed on the phone", drops its
     own draft and says so, leaving an operator who has just been told the
     sale is done holding an item that was never rung up.

     The first fix made the clear conditional on `updated_at`, which was
     wrong in the other direction: the portal restamps that column on an
     UNCHANGED cart (touchSaleCart, app/staff-portal/page.tsx), so an
     ordinary restamp would have made the clear a no-op and reported lines
     as uncharged when everything had in fact been billed. Compare the
     CONTENT instead. One extra read, and the race narrows from the whole
     RPC to a single round trip. */
  final uid = client.auth.currentUser?.id;
  var cleared = false;
  var leftover = 0;
  if (uid != null) {
    try {
      final current = await client
          .from('live_carts')
          .select('lines')
          .eq('staff_id', uid)
          .maybeSingle();
      final currentLines = <Map<dynamic, dynamic>>[
        for (final line in (current?['lines'] as List<dynamic>? ?? const []))
          if (line is Map) line,
      ];
      final charged = _basketKeys(lines);
      final present = _basketKeys(currentLines);
      if (present.length == charged.length &&
          List.generate(charged.length, (i) => charged[i] == present[i])
              .every((same) => same)) {
        await client
            .from('live_carts')
            .update({
              'lines': const <dynamic>[],
              'total': 0,
              'is_open': false,
              'updated_at': DateTime.now().toUtc().toIso8601String(),
            })
            .eq('staff_id', uid);
        cleared = true;
      } else {
        // Count only what this sale did not pay for, so the message can be
        // specific instead of ominous.
        final chargedCounts = <String, int>{};
        for (final key in charged) {
          chargedCounts[key] = (chargedCounts[key] ?? 0) + 1;
        }
        for (final key in present) {
          final remaining = chargedCounts[key] ?? 0;
          if (remaining > 0) {
            chargedCounts[key] = remaining - 1;
          } else {
            leftover += 1;
          }
        }
      }
    } catch (_) {
      // The money is in either way; the caller reports the cart it could
      // not tidy rather than pretending it did.
      cleared = false;
    }
  }

  return (
    message: cleared
        ? recorded
        : leftover > 0
        ? '$recorded — $leftover more '
              '${leftover == 1 ? 'line was' : 'lines were'} added to the cart '
              'while it went through, and ${leftover == 1 ? 'it is' : 'they are'} '
              'still there, not charged.'
        : '$recorded — the cart on the PC could not be cleared. Check it '
              'before charging anything still listed.',
    cleared: cleared,
  );
}

/// Random v4 UUID for the RPC's idempotency key — the portal uses
/// crypto.randomUUID(); Dart has no built-in, and pulling in package:uuid
/// for sixteen random bytes is not worth a dependency.
String _uuidV4() {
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
