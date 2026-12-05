// Everything the shop floor asks about one variant, on one screen.
//
// The page leads with the two answers a staff member actually opened it
// for — what it sells for, and how many are left — as a pair of 34px
// numbers with their labels ABOVE them, so both cells stay aligned on the
// label baseline however far the system font is scaled. The photo is 190dp
// rather than a 300dp hero: at 300 the answers started below the fold on a
// 640dp phone, and the full-bleed picture is still one tap away.
//
// It opens from the row the Products tab already holds, so it paints
// immediately, then fetches the slower half — description, brand, category,
// symbologies, the stock breakdown. A failed fetch leaves the page useful
// and offers a retry rather than sitting on placeholders forever.
//
// The six warehouse figures behind the available total collapse, because
// this app is read-only and cannot act on any of them; SKU, barcodes and
// the shop copy stay on the page, because "what is its barcode" must never
// cost two gestures at a counter.
//
// Almost entirely a reading, like the tab that opens it: the portal owns
// prices, names and photos, which are edits nobody makes standing in an
// aisle. The one exception is stock, because counting the shelf is the job
// that HAS to happen where the shelf is — see stock_adjust.dart. Before it
// existed, a miscount found at the shelf had to be carried back to the till
// and retyped from memory.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'brand.dart';
import 'catalog_row.dart';
import 'edit_product_screen.dart';
import 'logic.dart';
import 'staff_profile.dart';
import 'stock_adjust.dart';
import 'stock_restock.dart';
import 'stock_rules.dart';
import 'trash.dart';
import 'trash_screen.dart';

/// One active barcode with the detail the list row does not carry.
class _Barcode {
  const _Barcode({
    required this.code,
    required this.symbology,
    required this.isPrimary,
  });

  final String code;
  final String symbology;
  final bool isPrimary;
}

/// The half of a product story that needs its own round trip.
class _Details {
  const _Details({
    required this.description,
    required this.brand,
    required this.category,
    required this.packageQuantity,
    required this.compareAtPrice,
    required this.reorderQuantity,
    required this.onHand,
    required this.reserved,
    required this.damaged,
    required this.inTransit,
    required this.barcodes,
    required this.createdAt,
    required this.updatedAt,
  });

  final String description;
  final String brand;
  final String category;
  final num packageQuantity;

  /// The struck-through "was" price, when the portal set one above price.
  final num? compareAtPrice;
  final num reorderQuantity;
  final num onHand;
  final num reserved;
  final num damaged;
  final num inTransit;
  final List<_Barcode> barcodes;
  final DateTime? createdAt;
  final DateTime? updatedAt;

  /// The same arithmetic the generated `available` column does
  /// (on_hand - reserved - damaged), so the headline can show a figure as
  /// fresh as the breakdown printed under it.
  num get available => onHand - reserved - damaged;
}

class ProductDetailScreen extends StatefulWidget {
  const ProductDetailScreen({super.key, required this.row, this.staff});

  final VariantRow row;

  /// The signed-in account, for deciding which stock buttons to offer.
  /// Null when the profile lookup could not run — see canRestock.
  final StaffProfile? staff;

  @override
  State<ProductDetailScreen> createState() => _ProductDetailScreenState();
}

class _ProductDetailScreenState extends State<ProductDetailScreen> {
  _Details? _details;

  /// Set when the fetch failed, so the cards can offer a retry instead of
  /// sitting on placeholders. Previously six cells gated on "did it load"
  /// and a failure left them showing an ellipsis with no way back except
  /// leaving the page and coming in again.
  bool _failed = false;
  bool _loading = true;

  /// Whether `_current` has moved away from the row the list handed over —
  /// because the fetch answered, or because a stock adjustment landed.
  ///
  /// Gating the hand-back on the DETAILS fetch instead was wrong: a stock
  /// adjustment made while that fetch was failing corrected the figure
  /// here and then returned null, so the list went on showing the count the
  /// staffer had just proved wrong.
  bool _corrected = false;

  /// True once the warehouse breakdown is open. Closed by default: this app
  /// cannot act on any of those six figures.
  bool _showBreakdown = false;

  @override
  void initState() {
    super.initState();
    unawaited(_loadDetails());
  }

  /// The row as it stands NOW. It starts as the snapshot the list handed
  /// over, so the page paints instantly, and is replaced wholesale once the
  /// fetch answers — otherwise a price or a name changed on the PC would sit
  /// wrong on screen directly above a live stock breakdown.
  late VariantRow _current = widget.row;

  VariantRow get _row => _current;

  /// The freshest stock total the page has: the live breakdown once it has
  /// landed, otherwise the snapshot the list handed over.
  num get _available => _details?.available ?? _row.available;

  /// Classified the same way the list row and the sheets classify it.
  StockLevel get _level => classifyStock(_available, _row.reorderPoint);
  bool get _isOut => _level == StockLevel.out;
  bool get _isLow => _level == StockLevel.low;

  Color get _stockTone => _isOut ? adhelRedText : (_isLow ? stockLow : stockOk);

  IconData get _stockIcon => _isOut
      ? Icons.remove_circle_outline
      : (_isLow ? Icons.warning_amber_rounded : Icons.check_circle_outline);

  String get _stockWord => stockLevelLabel(_level);

  Future<void> _loadDetails() async {
    final client = Supabase.instance.client;
    setState(() {
      _loading = true;
      _failed = false;
    });
    try {
      final results = await Future.wait<dynamic>([
        client
            .from('products')
            // name, image_url and status ride along so the page can correct
            // the row it opened on, not just add to it.
            .select(
              'name, image_url, status, description, brand, '
              'category_id, created_at, updated_at',
            )
            .eq('id', _row.productId)
            .maybeSingle(),
        // Cost and reorder columns are gated on the table itself
        // (20260921000100); staff read the row through this function.
        client.rpc('get_staff_variants').eq('id', _row.variantId).maybeSingle(),
        // Summed across locations, matching the list available figure.
        client
            .from('inventory_balances')
            .select('on_hand, reserved, damaged, in_transit')
            .eq('variant_id', _row.variantId),
        client
            .from('product_barcodes')
            .select('barcode, symbology, is_primary')
            .eq('variant_id', _row.variantId)
            .eq('is_active', true),
      ]);
      final product = results[0] as Map<String, dynamic>?;
      final variant = results[1] as Map<String, dynamic>?;
      final balances = (results[2] as List).cast<Map<String, dynamic>>();
      final codes = (results[3] as List).cast<Map<String, dynamic>>();

      num onHand = 0;
      num reserved = 0;
      num damaged = 0;
      num inTransit = 0;
      for (final balance in balances) {
        onHand += asNum(balance['on_hand']);
        reserved += asNum(balance['reserved']);
        damaged += asNum(balance['damaged']);
        inTransit += asNum(balance['in_transit']);
      }

      final barcodes = <_Barcode>[
        for (final code in codes)
          if ('${code['barcode'] ?? ''}'.isNotEmpty)
            _Barcode(
              code: '${code['barcode']}',
              symbology: '${code['symbology'] ?? ''}',
              isPrimary: code['is_primary'] == true,
            ),
      ];
      // The primary code is the one staff are asked to read out, so it
      // leads regardless of insertion order.
      barcodes.sort((a, b) {
        if (a.isPrimary != b.isPrimary) return a.isPrimary ? -1 : 1;
        return a.code.compareTo(b.code);
      });

      // The category is a second hop rather than an embed: a broken embed
      // path would cost the whole page, while a missing category name
      // costs one line. Looked up only when the product has one.
      var category = '';
      final categoryId = '${product?['category_id'] ?? ''}';
      if (categoryId.isNotEmpty && categoryId != 'null') {
        try {
          final row = await client
              .from('categories')
              .select('name')
              .eq('id', categoryId)
              .maybeSingle();
          category = '${row?['name'] ?? ''}';
        } catch (_) {
          category = '';
        }
      }

      if (!mounted) return;
      final compareAt = variant?['compare_at_price'];
      setState(() {
        // Correct the opening snapshot from what the database just said.
        // Absent fields fall back to what the row already held, so a
        // partial answer never blanks a name or zeroes a price.
        if (product != null || variant != null) {
          _corrected = true;
          _current = _current.refreshed(
            productName: product?['name'] == null
                ? null
                : '${product!['name']}',
            // Sent unconditionally once the product row is in hand, so a
            // NULL image_url arrives as '' and actually clears the photo.
            // Mapping null to null meant "leave it alone", and a picture
            // deleted on the PC went on showing here and in the list.
            imageUrl: product == null ? null : '${product['image_url'] ?? ''}',
            hidden: product?['status'] == null
                ? null
                : '${product!['status']}' != 'active',
            variantName: variant?['name'] == null
                ? null
                : '${variant!['name']}',
            sku: variant?['sku'] == null ? null : '${variant!['sku']}',
            unitName: variant?['unit_name'] == null
                ? null
                : '${variant!['unit_name']}',
            price: variant?['price'] == null ? null : asNum(variant!['price']),
            unitCost: variant?['weighted_average_cost'] == null
                ? null
                : asNum(variant!['weighted_average_cost']),
            reorderPoint: variant?['reorder_point'] == null
                ? null
                : asNum(variant!['reorder_point']),
            available: onHand - reserved - damaged,
            barcodes: [for (final code in barcodes) code.code],
          );
        }
        _details = _Details(
          description: '${product?['description'] ?? ''}'.trim(),
          brand: '${product?['brand'] ?? ''}'.trim(),
          category: category.trim(),
          packageQuantity: asNum(variant?['package_quantity']),
          compareAtPrice: compareAt == null ? null : asNum(compareAt),
          reorderQuantity: asNum(variant?['reorder_quantity']),
          onHand: onHand,
          reserved: reserved,
          damaged: damaged,
          inTransit: inTransit,
          barcodes: barcodes,
          createdAt: DateTime.tryParse('${product?['created_at']}')?.toLocal(),
          updatedAt: DateTime.tryParse('${product?['updated_at']}')?.toLocal(),
        );
        _loading = false;
        _failed = false;
      });
    } catch (_) {
      // The page already shows price, stock and SKU from the list row.
      // Losing the extras is a quieter failure than an error wall — but it
      // must be recoverable without leaving the page.
      if (!mounted) return;
      setState(() {
        _loading = false;
        _failed = true;
      });
    }
  }

  /// Counting the shelf and correcting the figure — the one job that has to
  /// happen where the stock is, and the only thing this page could not do.
  /// Everything else it offers is a reading; the portal still owns prices,
  /// names and photos, which are edits nobody makes standing in an aisle.
  Future<void> _openStockAdjust() async {
    final available = await showStockAdjustSheet(
      context,
      _row,
      onHand: _details?.onHand,
    );
    _adoptStock(available, verb: 'Stock is now');
  }

  /// Booking a delivery. Same hand-back as an adjustment: the sheet returns
  /// the figure it read after posting, and the page shows that.
  Future<void> _openRestock() async {
    final available = await showStockRestockSheet(
      context,
      _row,
      onHand: _details?.onHand,
    );
    _adoptStock(available, verb: 'Delivery booked — stock is now');
  }

  /// Takes a sheet's returned available total onto the page, or does nothing
  /// when the sheet was cancelled.
  void _adoptStock(num? available, {required String verb}) {
    if (available == null || !mounted) return;
    final messenger = ScaffoldMessenger.of(context);
    setState(() {
      _corrected = true;
      _current = _current.refreshed(available: available);
      /* The headline reads `_details?.available ?? _row.available`, and
         `_details` still holds the count from before the adjustment — so
         correcting only the row left the big number on screen showing the
         figure the staffer had just proved wrong, until the refetch below
         happened to land. Dropping the stale breakdown makes the headline
         fall through to the value that was actually just read back, and if
         the refetch fails it stays right rather than reverting. */
      _details = null;
      _loading = true;
    });
    messenger.showSnackBar(
      SnackBar(
        content: Text(
          '$verb ${qtyLabel(available)} ${unitLabel(_row.unitName)}.',
        ),
      ),
    );
    // The breakdown behind the headline is now one movement out of date.
    unawaited(_loadDetails());
  }

  /// The stock card: the three figures a reorder decision needs, the alert
  /// when they say to make one, and the two things staff can do about it.
  ///
  /// It sits directly under the headline answers rather than behind the
  /// collapsed breakdown, because a staffer who opened a red row came here
  /// to act, and "Restock" buried under a chevron was the complaint.
  Widget _stockCard() {
    final details = _details;
    final unit = unitLabel(_row.unitName);
    final level = _level;
    final offerRestock = canRestock(widget.staff);
    final offerAdjust = canAdjustStock(widget.staff);
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 14, 16, 0),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      decoration: BoxDecoration(
        color: kCardFill,
        borderRadius: BorderRadius.circular(16),
        // The alert states also tint the card's edge, so the card itself
        // reads as the thing that wants attention before the words do.
        border: level == StockLevel.ok
            ? null
            : Border.all(color: _stockTone.withValues(alpha: 0.55)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Text(
            'STOCK',
            style: TextStyle(
              color: kMutedText,
              fontSize: 11,
              fontWeight: FontWeight.w700,
              letterSpacing: 0.9,
            ),
          ),
          if (level != StockLevel.ok) ...[
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 9),
              decoration: BoxDecoration(
                color: _stockTone.withValues(alpha: 0.16),
                borderRadius: BorderRadius.circular(10),
              ),
              child: Row(
                children: [
                  Icon(_stockIcon, size: 18, color: _stockTone),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      _isOut
                          ? 'Out of stock — nothing left to sell.'
                          : 'Low stock — at or below the reorder point of '
                                '${qtyLabel(_row.reorderPoint)} $unit.',
                      style: TextStyle(
                        color: _stockTone,
                        fontSize: 13.5,
                        fontWeight: FontWeight.w600,
                        height: 1.3,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ],
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(
                child: _stat(
                  'On hand',
                  details == null
                      ? (_loading ? '…' : '—')
                      : qtyLabel(details.onHand),
                  size: 20,
                ),
              ),
              Expanded(
                child: _stat(
                  'Available',
                  qtyLabel(_isOut ? 0 : _available),
                  size: 20,
                  tone: _stockTone,
                ),
              ),
              Expanded(
                child: _stat(
                  'Reorder at',
                  qtyLabel(_row.reorderPoint),
                  size: 20,
                ),
              ),
            ],
          ),
          if (_failed && details == null) ...[
            const SizedBox(height: 8),
            _retryLine('The on-hand figure did not load.'),
          ],
          if (offerRestock || offerAdjust) ...[
            const SizedBox(height: 14),
            Row(
              children: [
                if (offerRestock)
                  Expanded(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 46),
                      child: FilledButton.icon(
                        style: FilledButton.styleFrom(
                          backgroundColor: adhelRed,
                          foregroundColor: Colors.white,
                        ),
                        onPressed: () => unawaited(_openRestock()),
                        icon: const Icon(Icons.add_box_outlined, size: 18),
                        label: const Text('Restock'),
                      ),
                    ),
                  ),
                if (offerRestock && offerAdjust) const SizedBox(width: 10),
                if (offerAdjust)
                  Expanded(
                    child: ConstrainedBox(
                      constraints: const BoxConstraints(minHeight: 46),
                      child: OutlinedButton.icon(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: kPrimaryText,
                          side: const BorderSide(color: Colors.white38),
                        ),
                        onPressed: () => unawaited(_openStockAdjust()),
                        icon: const Icon(Icons.tune, size: 18),
                        label: const Text('Adjust stock'),
                      ),
                    ),
                  ),
              ],
            ),
          ],
        ],
      ),
    );
  }

  /// Opens the editor and adopts whatever it saved, so the page never goes
  /// on showing a price the staffer has just corrected.
  Future<void> _openEdit() async {
    final messenger = ScaffoldMessenger.of(context);
    final saved = await showEditProduct(context, _row);
    if (saved == null || !mounted) return;
    setState(() {
      _corrected = true;
      _current = saved;
    });
    messenger.showSnackBar(SnackBar(content: Text('${saved.title} updated.')));
    // Brand, category and description live in the slower half of the page.
    unawaited(_loadDetails());
  }

  /// Moves the product to the trash through the portal's own function and
  /// hands the list a marker so it drops the row. Admin and manager only,
  /// which is what delete_catalog_item accepts; null (profile unreachable)
  /// is treated optimistically, as the stock buttons are.
  Future<void> _moveToTrash() async {
    final messenger = ScaffoldMessenger.of(context);
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: const Color(0xFF1F1F1F),
        title: const Text(
          'Move to trash?',
          style: TextStyle(color: kPrimaryText, fontSize: 16),
        ),
        content: Text(
          '${_row.productName} and all its variants, stock and history go to '
          'the trash. Past orders keep their lines. It can be restored for '
          '$trashRetentionDays days, then it is gone for good.',
          style: const TextStyle(color: kLabelText, fontSize: 13.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Keep it'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: adhelRed),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Move to trash'),
          ),
        ],
      ),
    );
    if (confirmed != true || !mounted) return;
    try {
      final filed = await moveProductToTrash(
        Supabase.instance.client,
        _row.productId,
      );
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            filed
                ? '${_row.productName} moved to the trash.'
                : '${_row.productName} deleted. This database has no trash '
                      'yet, so it cannot be restored.',
          ),
        ),
      );
      Navigator.of(context).pop<Object?>(productMovedToTrash);
    } catch (error) {
      if (!mounted) return;
      messenger.showSnackBar(
        SnackBar(content: Text(describeTrashError(error, what: 'the product'))),
      );
    }
  }

  Future<void> _copy(String label, String value) async {
    final messenger = ScaffoldMessenger.of(context);
    await Clipboard.setData(ClipboardData(text: value));
    messenger.showSnackBar(SnackBar(content: Text('$label $value copied.')));
  }

  /// Hands the corrected row back to the list, so the two screens cannot
  /// disagree about a price, a name or a stock figure. Null while the fetch
  /// has not answered — the list then keeps what it already had rather than
  /// overwriting it with the snapshot it just handed out.
  void _pop() => Navigator.of(context).pop<Object?>(_corrected ? _row : null);

  @override
  Widget build(BuildContext context) {
    // PopScope so the system back gesture returns the fresh figure too, not
    // just the toolbar arrow.
    return PopScope(
      canPop: false,
      onPopInvokedWithResult: (didPop, result) {
        if (!didPop) _pop();
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        body: RefreshIndicator(
          color: adhelRed,
          onRefresh: _loadDetails,
          child: CustomScrollView(
            physics: const AlwaysScrollableScrollPhysics(),
            slivers: [
              _photoBar(),
              SliverToBoxAdapter(child: _nameBlock()),
              SliverToBoxAdapter(child: _answersBand()),
              SliverToBoxAdapter(child: _stockCard()),
              SliverToBoxAdapter(child: _ratesCard()),
              SliverToBoxAdapter(child: _breakdownCard()),
              SliverToBoxAdapter(child: _identityCard()),
              SliverToBoxAdapter(child: _aboutCard()),
              SliverToBoxAdapter(child: _footer()),
              const SliverToBoxAdapter(child: SizedBox(height: 28)),
            ],
          ),
        ),
      ),
    );
  }

  /// The photo, collapsing to a toolbar that keeps the name AND both
  /// answers on screen once the picture has scrolled away.
  Widget _photoBar() {
    return SliverAppBar(
      pinned: true,
      expandedHeight: 190,
      backgroundColor: Colors.black,
      surfaceTintColor: Colors.transparent,
      foregroundColor: kPrimaryText,
      leading: IconButton(
        icon: const Icon(Icons.arrow_back),
        tooltip: 'Back',
        onPressed: _pop,
      ),
      actions: [
        // Small on purpose: this page is for looking things up, and the
        // pencil is only for the counter's own slips — a brand left blank,
        // a price a digit short — which until now could only be corrected
        // by walking to the PC, and so mostly were not.
        IconButton(
          icon: const Icon(Icons.edit_outlined, size: 20),
          tooltip: 'Edit product',
          style: IconButton.styleFrom(backgroundColor: Colors.black38),
          onPressed: () => unawaited(_openEdit()),
        ),
        // The one destructive action, behind a menu so a thumb reaching
        // for the pencil cannot land on it.
        if (canAdjustStock(widget.staff))
          PopupMenuButton<String>(
            tooltip: 'More',
            color: const Color(0xFF1F1F1F),
            style: IconButton.styleFrom(backgroundColor: Colors.black38),
            icon: const Icon(Icons.more_vert, size: 20),
            onSelected: (choice) {
              if (choice == 'trash') unawaited(_moveToTrash());
            },
            itemBuilder: (_) => const [
              PopupMenuItem(
                value: 'trash',
                child: Row(
                  children: [
                    Icon(Icons.delete_outline, size: 18, color: adhelRedText),
                    SizedBox(width: 10),
                    Text(
                      'Move to trash',
                      style: TextStyle(color: adhelRedText),
                    ),
                  ],
                ),
              ),
            ],
          ),
        const SizedBox(width: 4),
      ],
      flexibleSpace: FlexibleSpaceBar(
        titlePadding: const EdgeInsetsDirectional.only(
          start: 56,
          end: 16,
          bottom: 14,
        ),
        title: LayoutBuilder(
          builder: (context, constraints) {
            // Only label the bar once it has collapsed onto the title —
            // over the full photo the name below already says it.
            final collapsed = constraints.maxHeight < 92;
            return AnimatedOpacity(
              opacity: collapsed ? 1 : 0,
              duration: const Duration(milliseconds: 150),
              child: Row(
                children: [
                  Flexible(
                    child: Text(
                      _row.title,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        fontSize: 14.5,
                        color: kPrimaryText,
                      ),
                    ),
                  ),
                  const SizedBox(width: 10),
                  Text(
                    taka(_row.price),
                    style: const TextStyle(
                      fontSize: 14.5,
                      color: kPrimaryText,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                ],
              ),
            );
          },
        ),
        background: GestureDetector(
          onTap: _row.imageUrl.isEmpty ? null : _openPhoto,
          child: Stack(
            fit: StackFit.expand,
            children: [
              _photo(),
              // A scrim under the back button and title: catalog photos are
              // often white, and white icons vanish on them.
              const DecoratedBox(
                decoration: BoxDecoration(
                  gradient: LinearGradient(
                    begin: Alignment.topCenter,
                    end: Alignment.bottomCenter,
                    colors: [
                      Colors.black87,
                      Colors.transparent,
                      Colors.black87,
                    ],
                    stops: [0, 0.35, 1],
                  ),
                ),
              ),
              if (_row.imageUrl.isNotEmpty)
                Positioned(
                  right: 12,
                  bottom: 12,
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 10,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.black.withValues(alpha: 0.55),
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: const Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(Icons.zoom_in, size: 16, color: kLabelText),
                        SizedBox(width: 5),
                        Text(
                          'Tap to zoom',
                          style: TextStyle(color: kLabelText, fontSize: 12),
                        ),
                      ],
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _photo() {
    if (_row.imageUrl.isEmpty) return _photoFallback();
    // The list decoded this same URL at cacheWidth 192, so that entry is
    // already warm. Painting it underneath means the Hero flight lands on
    // the picture scaling up rather than on a spinner: a different
    // cacheWidth is a different image-cache key, so the sharp copy is a
    // fresh decode no matter that the thumbnail was on screen a frame ago.
    return Stack(
      fit: StackFit.expand,
      children: [
        Image.network(
          _row.imageUrl,
          fit: BoxFit.cover,
          cacheWidth: 192,
          errorBuilder: (context, error, stackTrace) => _photoFallback(),
        ),
        Image.network(
          _row.imageUrl,
          fit: BoxFit.cover,
          // The header is at most a phone wide; decoding past that only
          // costs memory.
          cacheWidth: 1080,
          errorBuilder: (context, error, stackTrace) => const SizedBox.shrink(),
          frameBuilder: (context, child, frame, wasSynchronouslyLoaded) {
            if (wasSynchronouslyLoaded) return child;
            return AnimatedOpacity(
              opacity: frame == null ? 0 : 1,
              duration: const Duration(milliseconds: 180),
              child: child,
            );
          },
        ),
      ],
    );
  }

  /// A letter tile stands in when there is no photo or it fails to load —
  /// never a broken-image glyph on the shop floor.
  Widget _photoFallback() {
    return Container(
      color: adhelRed.withValues(alpha: 0.18),
      alignment: Alignment.center,
      child: Text(
        initialOf(_row.productName),
        style: const TextStyle(
          color: kPrimaryText,
          fontSize: 60,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
  }

  void _openPhoto() {
    /* A plain opaque route. It used to be `opaque: false`, which keeps every
       route beneath it mounted AND painting behind a picture that covers the
       screen anyway — all cost, no effect, and one more thing for the
       compositor to get wrong. */
    Navigator.of(context).push(
      MaterialPageRoute<void>(
        fullscreenDialog: true,
        builder: (context) =>
            PhotoViewer(url: _row.imageUrl, label: _row.title),
      ),
    );
  }

  Widget _nameBlock() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 0),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            _row.productName,
            style: const TextStyle(
              color: kPrimaryText,
              fontSize: 22,
              fontWeight: FontWeight.w700,
              height: 1.15,
            ),
          ),
          if (_row.variantName.isNotEmpty) ...[
            const SizedBox(height: 4),
            Text(
              _row.variantName,
              style: const TextStyle(color: kLabelText, fontSize: 15),
            ),
          ],
          if (_row.hidden) ...[
            const SizedBox(height: 10),
            Container(
              padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
              decoration: BoxDecoration(
                color: kCardFill,
                borderRadius: BorderRadius.circular(999),
                border: Border.all(color: Colors.white38),
              ),
              child: const Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    Icons.visibility_off_outlined,
                    size: 15,
                    color: kLabelText,
                  ),
                  SizedBox(width: 6),
                  Text(
                    'Hidden from the shop',
                    style: TextStyle(
                      color: kLabelText,
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),
          ],
        ],
      ),
    );
  }

  /// The two questions this page exists to answer, side by side. Labels sit
  /// ABOVE the values so both cells align on the label baseline no matter
  /// how far the system font is scaled — value-first would drift apart.
  Widget _answersBand() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 18, 16, 0),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: _answer(
              label: 'Sells for',
              value: taka(_row.price),
              tone: kPrimaryText,
              trailing: 'per ${unitLabel(_row.unitName)}',
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: _answer(
              label: 'In stock',
              value: _isOut ? '0' : qtyLabel(_available),
              tone: _stockTone,
              trailing: _stockWord,
              icon: _stockIcon,
            ),
          ),
        ],
      ),
    );
  }

  Widget _answer({
    required String label,
    required String value,
    required Color tone,
    required String trailing,
    IconData? icon,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label.toUpperCase(),
          style: const TextStyle(
            color: kMutedText,
            fontSize: 11,
            fontWeight: FontWeight.w700,
            letterSpacing: 0.9,
          ),
        ),
        const SizedBox(height: 4),
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text(
            value,
            style: TextStyle(
              color: tone,
              fontSize: 34,
              fontWeight: FontWeight.w700,
              height: 1,
            ),
          ),
        ),
        const SizedBox(height: 5),
        Row(
          children: [
            if (icon != null) ...[
              Icon(icon, size: 14, color: tone),
              const SizedBox(width: 4),
            ],
            Flexible(
              child: Text(
                trailing,
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  color: icon == null ? kLabelText : tone,
                  fontSize: 12.5,
                  fontWeight: icon == null ? FontWeight.w400 : FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      ],
    );
  }

  Widget _card({
    required String title,
    required List<Widget> children,
    Widget? action,
  }) {
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 14, 16, 0),
      padding: const EdgeInsets.fromLTRB(14, 12, 14, 14),
      decoration: BoxDecoration(
        color: kCardFill,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  title.toUpperCase(),
                  style: const TextStyle(
                    color: kMutedText,
                    fontSize: 11,
                    fontWeight: FontWeight.w700,
                    letterSpacing: 0.9,
                  ),
                ),
              ),
              ?action,
            ],
          ),
          const SizedBox(height: 10),
          ...children,
        ],
      ),
    );
  }

  /// The owner's economics, permanently on the page rather than behind a
  /// tap: "what did we pay, can I discount it" is the third question.
  Widget _ratesCard() {
    final details = _details;
    final compareAt = details?.compareAtPrice;
    final margin = marginPercent(_row.price, _row.unitCost);
    return _card(
      title: 'Rates',
      children: [
        Row(
          children: [
            Expanded(child: _stat('Buy rate', taka(_row.unitCost), size: 20)),
            Expanded(
              child: _stat(
                'Margin',
                margin == null ? '—' : '${margin.round()}%',
                size: 20,
                tone: margin != null && margin < 0
                    ? adhelRedText
                    : kPrimaryText,
              ),
            ),
            Expanded(
              child: _stat(
                'Was',
                compareAt != null && compareAt > _row.price
                    ? taka(compareAt)
                    : '—',
                size: 20,
                strike: compareAt != null && compareAt > _row.price,
              ),
            ),
          ],
        ),
        if (details != null && details.packageQuantity > 0) ...[
          const SizedBox(height: 12),
          Text(
            'One pack is ${qtyLabel(details.packageQuantity)} '
            '${unitLabel(_row.unitName)}.',
            style: const TextStyle(color: kLabelText, fontSize: 13),
          ),
        ],
      ],
    );
  }

  /// Only the six warehouse figures collapse — this app cannot act on any
  /// of them, and a reorder pass is the one job that wants them open.
  Widget _breakdownCard() {
    final details = _details;
    return Container(
      margin: const EdgeInsets.fromLTRB(16, 14, 16, 0),
      decoration: BoxDecoration(
        color: kCardFill,
        borderRadius: BorderRadius.circular(16),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          InkWell(
            borderRadius: BorderRadius.circular(16),
            onTap: () => setState(() => _showBreakdown = !_showBreakdown),
            child: Container(
              height: 52,
              padding: const EdgeInsets.symmetric(horizontal: 14),
              child: Row(
                children: [
                  const Expanded(
                    child: Text(
                      'STOCK BREAKDOWN',
                      style: TextStyle(
                        color: kMutedText,
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 0.9,
                      ),
                    ),
                  ),
                  if (_loading)
                    const SizedBox(
                      width: 14,
                      height: 14,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: adhelRed,
                      ),
                    )
                  else if (_failed)
                    const Icon(
                      Icons.error_outline,
                      size: 18,
                      color: adhelRedText,
                    ),
                  const SizedBox(width: 8),
                  Icon(
                    _showBreakdown ? Icons.expand_less : Icons.expand_more,
                    color: kLabelText,
                  ),
                ],
              ),
            ),
          ),
          if (_showBreakdown)
            Padding(
              padding: const EdgeInsets.fromLTRB(14, 0, 14, 14),
              child: details == null
                  ? _retryLine(
                      _loading
                          ? 'Loading the breakdown…'
                          : 'The breakdown did not load.',
                    )
                  : Column(
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: _stat('On hand', qtyLabel(details.onHand)),
                            ),
                            Expanded(
                              child: _stat(
                                'Reserved',
                                qtyLabel(details.reserved),
                              ),
                            ),
                            Expanded(
                              child: _stat(
                                'Damaged',
                                qtyLabel(details.damaged),
                                tone: details.damaged > 0
                                    ? adhelRedText
                                    : kPrimaryText,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 14),
                        Row(
                          children: [
                            Expanded(
                              child: _stat(
                                'Reorder at',
                                qtyLabel(_row.reorderPoint),
                              ),
                            ),
                            Expanded(
                              child: _stat(
                                'Reorder qty',
                                qtyLabel(details.reorderQuantity),
                              ),
                            ),
                            Expanded(
                              child: _stat(
                                'In transit',
                                qtyLabel(details.inTransit),
                              ),
                            ),
                          ],
                        ),
                      ],
                    ),
            ),
        ],
      ),
    );
  }

  /// The one place a failed fetch is recoverable without leaving the page.
  Widget _retryLine(String message) {
    return Row(
      children: [
        Expanded(
          child: Text(
            message,
            style: const TextStyle(color: kLabelText, fontSize: 13),
          ),
        ),
        if (!_loading)
          TextButton(
            onPressed: () => unawaited(_loadDetails()),
            style: TextButton.styleFrom(
              foregroundColor: kPrimaryText,
              minimumSize: const Size(72, 44),
            ),
            child: const Text('Retry'),
          ),
      ],
    );
  }

  Widget _stat(
    String label,
    String value, {
    double size = 16,
    Color tone = kPrimaryText,
    bool strike = false,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(label, style: const TextStyle(color: kMutedText, fontSize: 11.5)),
        const SizedBox(height: 3),
        // A number scales down rather than ellipsising: a truncated figure
        // is a wrong figure.
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: Alignment.centerLeft,
          child: Text(
            value,
            style: TextStyle(
              color: tone,
              fontSize: size,
              fontWeight: FontWeight.w600,
              decoration: strike ? TextDecoration.lineThrough : null,
              decorationColor: kMutedText,
            ),
          ),
        ),
      ],
    );
  }

  Widget _identityCard() {
    // Codes come from the list row first so they are on screen at once,
    // then gain their symbology once the second fetch lands.
    final loaded = _details?.barcodes;
    final codes =
        loaded ??
        [
          for (final code in _row.barcodes)
            _Barcode(code: code, symbology: '', isPrimary: false),
        ];
    return _card(
      title: 'Identity',
      children: [
        if (_row.sku.isNotEmpty)
          _copyRow(
            icon: Icons.tag,
            label: 'SKU',
            value: _row.sku,
            copyLabel: 'SKU',
            divided: codes.isNotEmpty,
          ),
        if (codes.isEmpty && !_loading)
          Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Text(
              _failed ? 'Barcodes did not load.' : 'No barcode registered yet.',
              style: const TextStyle(color: kLabelText, fontSize: 13),
            ),
          ),
        for (var i = 0; i < codes.length; i++)
          _copyRow(
            icon: Icons.qr_code_2,
            label: [
              if (codes[i].isPrimary) 'Primary',
              if (codes[i].symbology.isNotEmpty)
                codes[i].symbology.replaceAll('_', '-'),
              if (!codes[i].isPrimary && codes[i].symbology.isEmpty) 'Barcode',
            ].join(' · '),
            value: codes[i].code,
            copyLabel: 'Barcode',
            divided: i < codes.length - 1,
          ),
      ],
    );
  }

  Widget _copyRow({
    required IconData icon,
    required String label,
    required String value,
    required String copyLabel,
    required bool divided,
  }) {
    return Column(
      children: [
        InkWell(
          borderRadius: BorderRadius.circular(10),
          onTap: () => unawaited(_copy(copyLabel, value)),
          // A floor, not a ceiling. A fixed 54 was a hard cap on a column
          // whose label and value scale with the system text size, so above
          // about 1.35x the SKU and the barcode digits were painted outside
          // their own row. The parent Column bounds nothing, so the row can
          // simply grow, and the tap target grows with it.
          child: ConstrainedBox(
            constraints: const BoxConstraints(minHeight: 54),
            child: Row(
              children: [
                Icon(icon, size: 18, color: kMutedText),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    mainAxisAlignment: MainAxisAlignment.center,
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        label,
                        style: const TextStyle(
                          color: kMutedText,
                          fontSize: 11.5,
                        ),
                      ),
                      const SizedBox(height: 2),
                      Text(
                        value,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(
                          color: kPrimaryText,
                          fontSize: 16,
                          fontWeight: FontWeight.w600,
                          // Read aloud digit by digit at the counter, which
                          // is the only reason this card is ever opened.
                          letterSpacing: 0.8,
                        ),
                      ),
                    ],
                  ),
                ),
                const Icon(Icons.copy_rounded, size: 17, color: kLabelText),
              ],
            ),
          ),
        ),
        if (divided) const Divider(height: 1, color: kHairline),
      ],
    );
  }

  Widget _aboutCard() {
    final details = _details;
    if (_loading) {
      return _card(
        title: 'About',
        children: const [
          Text(
            'Loading details…',
            style: TextStyle(color: kLabelText, fontSize: 13),
          ),
        ],
      );
    }
    if (_failed) {
      return _card(
        title: 'About',
        children: [_retryLine('The shop copy did not load.')],
      );
    }
    final brand = details?.brand ?? '';
    final category = details?.category ?? '';
    final description = details?.description ?? '';
    // Nothing to say is better said by leaving the card out entirely.
    if (brand.isEmpty && category.isEmpty && description.isEmpty) {
      return const SizedBox.shrink();
    }
    return _card(
      title: 'About',
      children: [
        if (brand.isNotEmpty || category.isNotEmpty)
          Row(
            children: [
              if (brand.isNotEmpty) Expanded(child: _stat('Brand', brand)),
              if (category.isNotEmpty)
                Expanded(child: _stat('Category', category)),
            ],
          ),
        if (description.isNotEmpty) ...[
          if (brand.isNotEmpty || category.isNotEmpty)
            const SizedBox(height: 14),
          Text(
            description,
            style: const TextStyle(
              color: kLabelText,
              fontSize: 14,
              height: 1.45,
            ),
          ),
        ],
      ],
    );
  }

  Widget _footer() {
    final details = _details;
    final added = shortDate(details?.createdAt);
    final updated = shortDate(details?.updatedAt);
    if (added.isEmpty && updated.isEmpty) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.fromLTRB(18, 16, 18, 0),
      child: Text(
        [
          if (added.isNotEmpty) 'Added $added',
          if (updated.isNotEmpty) 'updated $updated',
        ].join(' · '),
        style: const TextStyle(color: kMutedText, fontSize: 12.5),
      ),
    );
  }
}

/// The photo on its own black screen: pinch to zoom, double-tap to jump in
/// on the spot that was tapped, drag to pan, tap the X to leave.
/// The tap-to-zoom view. Public only so a test can pump it: the layout bug
/// it was reported for (a Stack that sized itself to its toolbar, leaving
/// the photo in a 64dp strip) is invisible to the analyzer and to every
/// pure-logic test, and only a rendered frame can prove it fixed.
class PhotoViewer extends StatefulWidget {
  const PhotoViewer({super.key, required this.url, required this.label});

  final String url;
  final String label;

  @override
  State<PhotoViewer> createState() => PhotoViewerState();
}

class PhotoViewerState extends State<PhotoViewer> {
  final TransformationController _transform = TransformationController();

  /// Where the last double-tap landed, so the zoom centres there rather
  /// than on the middle of a picture nobody was looking at.
  Offset _tappedAt = Offset.zero;

  @override
  void dispose() {
    _transform.dispose();
    super.dispose();
  }

  void _toggleZoom() {
    if (_transform.value.isIdentity()) {
      const scale = 2.6;
      // Built entry by entry rather than with translate(), whose signature
      // keeps shifting between Flutter versions.
      _transform.value = Matrix4.identity()
        ..setEntry(0, 0, scale)
        ..setEntry(1, 1, scale)
        ..setEntry(2, 2, scale)
        ..setEntry(0, 3, -_tappedAt.dx * (scale - 1))
        ..setEntry(1, 3, -_tappedAt.dy * (scale - 1));
    } else {
      _transform.value = Matrix4.identity();
    }
    setState(() {});
  }

  @override
  Widget build(BuildContext context) {
    /* Bounded decode. Without a cacheWidth this asked for the original at
       full resolution — a different image-cache key from anything already
       warm, so a fresh decode of the whole file every time, and on a cheap
       phone a big enough upload simply fails and falls through to the error
       text. Screen width times the maximum zoom is all the detail any pinch
       can reveal. */
    final media = MediaQuery.of(context);
    final decodeWidth = (media.size.width * media.devicePixelRatio * 2)
        .round()
        .clamp(720, 2560);
    final image = Image.network(
      widget.url,
      fit: BoxFit.contain,
      cacheWidth: decodeWidth,
      errorBuilder: (context, error, stackTrace) => const Center(
        child: Text(
          'This photo could not be loaded.',
          style: TextStyle(color: kLabelText, fontSize: 14),
        ),
      ),
      loadingBuilder: (context, child, progress) {
        if (progress == null) return child;
        return const Center(child: CircularProgressIndicator(color: adhelRed));
      },
    );
    return Scaffold(
      backgroundColor: Colors.black,
      /* This Stack must be told to fill, and the toolbar must be
         positioned. A Stack sizes itself to its largest NON-positioned
         child, and the only one used to be the close-button row — 64dp
         tall. So the Stack was 64dp, Positioned.fill filled 64dp, and the
         photo was drawn into a thin strip across the top of a black screen.
         Measured: non-positioned toolbar + loose fit gives 360x64 on a
         360x720 screen; changing EITHER gives the full 360x720.

         Both are changed anyway. Keeping only one would leave the layout one
         careless edit from collapsing again, and the failure is silent —
         nothing throws, nothing warns, the picture is simply not there.
         test/photo_viewer_test.dart pumps a real frame and measures it. */
      body: Stack(
        fit: StackFit.expand,
        children: [
          Positioned.fill(
            child: GestureDetector(
              onDoubleTapDown: (details) => _tappedAt = details.localPosition,
              onDoubleTap: _toggleZoom,
              child: InteractiveViewer(
                transformationController: _transform,
                minScale: 1,
                maxScale: 5,
                /* No Hero here any more. Its tag matched the Products
                   LIST thumbnail, not the detail page's own photo, so the
                   two routes involved in this push never had a pair and no
                   flight could ever run — while the widget still handed its
                   child to the flight machinery, which is exactly how a
                   picture ends up not drawn. */
                child: Center(child: image),
              ),
            ),
          ),
          // Pinned to the top itself, now that expanding the Stack would
          // otherwise stretch this row down the whole screen.
          Positioned(
            top: 0,
            left: 0,
            right: 0,
            child: SafeArea(
              bottom: false,
              child: Padding(
                padding: const EdgeInsets.all(8),
                child: Row(
                  children: [
                    IconButton(
                      onPressed: () => Navigator.of(context).pop(),
                      icon: const Icon(Icons.close),
                      color: kPrimaryText,
                      style: IconButton.styleFrom(
                        backgroundColor: Colors.black54,
                        minimumSize: const Size(48, 48),
                      ),
                      tooltip: 'Close',
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: Text(
                        widget.label,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: const TextStyle(color: kLabelText, fontSize: 14),
                      ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
