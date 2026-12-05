// The Products tab: a compact read-only reference of every active variant
// with live stock and buy/sell rates, so staff can answer "do we have it,
// what does it cost" without walking to the PC. Read-only on purpose — the
// portal owns all catalog edits; this app never writes inventory tables.
//
// The row IS the answer, not a doorway to it. A staff member holding a
// phone one-handed with a customer waiting asks two questions — how many
// left, and what do we sell it for — so the row spends its width on a
// package photo big enough to recognise and one right-hand answer column
// where the price stacks over a filled stock pill at a fixed x. Scanning
// down the list, the answers line up in a column and one fixation reads
// them. The SKU and the chevron came out to pay for it; the SKU is still
// fully searchable, it just stopped being rendered at the size of the
// question nobody asks.
//
// Colour never carries a state on its own here: the pill has a hue, an icon
// and a word, because a screen under shop light loses the hue first.
//
// The tab lives inside an IndexedStack, so it is built once and never
// disposed on tab switches. That used to mean its numbers were frozen at
// whatever the catalog held when the app started — a price changed on the
// PC never reached the phone until someone thought to pull down. It now
// refetches on pull-down AND whenever the reader is about to look again:
// opening the tab, returning to the app, or finishing a sale, each guarded
// by an age check so a fresh list costs nothing. Still no realtime — a
// subscription per tab would fight the scanner's own channels for the
// socket, and the age of the figures is printed beside them either way.
//
// The catalog still arrives whole in one round trip — it is tens of rows,
// and a paged fetch would cost more latency than it saves — but it renders
// a page at a time: `catalogPageSize` rows to start, another page as the
// list nears its end. ListView.builder is lazy already; what the window
// adds is a hard ceiling on how far past the viewport it can build, which
// together with the tile-sized `cacheWidth` is what stopped the decoding
// from tracking the size of the catalog.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'add_product_screen.dart';
import 'brand.dart';
import 'catalog_row.dart';
import 'load_error.dart';
import 'logic.dart';
import 'product_detail_screen.dart';
import 'staff_profile.dart';
import 'stock_restock.dart';
import 'trash.dart';
import 'trash_screen.dart';

/// Chip filters. "Low" deliberately excludes "Out" so the two chips answer
/// different questions: what to reorder soon vs what is already gone.
enum _StockFilter { all, low, out, hidden }

/// Filtering walks the whole catalog, so it trails the keyboard by a beat
/// instead of running once per keystroke.
const _searchDebounce = Duration(milliseconds: 180);

/// How close to the end of the list counts as nearly there, in pixels.
const _loadMoreThreshold = 400.0;

/// The package photo. Big enough to recognise a jar from a sachet at arm
/// length; the row pitch follows from it.
const _thumbSize = 64.0;

/// Above this text scale the row reflows instead of shrinking the answers —
/// a staffer who set their phone to large text meant it.
const _compactTextScale = 1.31;

class ProductsScreen extends StatefulWidget {
  const ProductsScreen({super.key, this.staff});

  /// The signed-in account, for deciding whether a row may offer Restock.
  /// Null when the profile lookup could not run — see canRestock.
  final StaffProfile? staff;

  @override
  State<ProductsScreen> createState() => ProductsScreenState();
}

/// Public so the scanner workspace can reach it through a GlobalKey and ask
/// for a refresh. The tab lives inside an IndexedStack — built once, never
/// disposed — so without an outside nudge its numbers were frozen at
/// whatever the catalog looked like when the app started.
class ProductsScreenState extends State<ProductsScreen> {
  final TextEditingController _search = TextEditingController();
  final ScrollController _scroll = ScrollController();
  Timer? _searchTimer;

  /// The query the list is actually filtered by. It trails the text field
  /// by [_searchDebounce], so the field never stutters under a fast typist.
  String _query = '';
  _StockFilter _filter = _StockFilter.all;

  /// The owner's number. On by default: there is no persistence without a
  /// new package, so defaulting it off would cost a tap every cold start
  /// and say nothing about where the figure went.
  bool _showCosts = true;

  /// null until the first fetch answers — that is the full-screen spinner.
  List<VariantRow>? _rows;

  /// `_rows` narrowed by the chip and the query. Cached rather than
  /// recomputed in build.
  List<VariantRow> _filtered = const [];

  /// Buy-rate value of everything the filter matched, computed with the
  /// filter rather than per frame.
  num _stockValue = 0;

  /// How many of `_filtered` may render. Grows one page at a time.
  int _shown = catalogPageSize;

  String? _error;
  bool _busy = false;

  /// A refresh that arrived while one was already running.
  bool _reloadQueued = false;

  /// The time the freshness line is rendered against. Without a tick of its
  /// own the label only moved when something else happened to rebuild the
  /// screen, so a tab left open kept insisting the figures were "Updated
  /// just now" long after they were not — the exact reassurance the line
  /// exists to withhold.
  DateTime _now = DateTime.now();
  Timer? _clock;

  /// When the rows on screen were fetched. Drives both the staleness check
  /// and the "Updated N min ago" line — a stock figure with no age on it
  /// invites a staffer to trust an hour-old number.
  DateTime? _loadedAt;

  /// How long a catalog snapshot may be trusted before returning to the tab
  /// refetches it. The web self-refreshes every 60 seconds; two minutes is
  /// the phone's equivalent without a poll timer running all shift.
  static const _maxAge = Duration(minutes: 2);

  @override
  void initState() {
    super.initState();
    _scroll.addListener(_onScroll);
    // Half a minute is finer than the label's own resolution, so it never
    // shows a stale wording, and coarse enough to cost nothing.
    _clock = Timer.periodic(const Duration(seconds: 30), (_) {
      if (mounted) setState(() => _now = DateTime.now());
    });
    unawaited(_load());
  }

  @override
  void dispose() {
    _searchTimer?.cancel();
    _clock?.cancel();
    _scroll.removeListener(_onScroll);
    _scroll.dispose();
    _search.dispose();
    super.dispose();
  }

  /// How many rows are on screen: the window, capped by what is left.
  int get _renderCount => _shown < _filtered.length ? _shown : _filtered.length;

  bool get _hasMore => _renderCount < _filtered.length;

  void _onScroll() {
    if (!_hasMore || !_scroll.hasClients) return;
    final position = _scroll.position;
    if (position.pixels < position.maxScrollExtent - _loadMoreThreshold) {
      return;
    }
    setState(() => _shown = growWindow(_shown, _filtered.length));
  }

  /// Refetches when the rows on screen have aged past [_maxAge]. Called by
  /// the workspace whenever the reader is about to look at them again —
  /// opening the tab, coming back to the app — so a price changed on the PC
  /// shows up without anyone remembering to pull down.
  ///
  /// Cheap by design: a fresh list is a no-op, and the fetch itself is four
  /// selects over a catalog of tens of rows.
  void reloadIfStale() {
    final loadedAt = _loadedAt;
    if (loadedAt != null && DateTime.now().difference(loadedAt) < _maxAge) {
      return;
    }
    unawaited(_load(background: true));
  }

  /// Refetches now, whatever the age. For the moments the catalog is known
  /// to have changed — a sale just completed, so every stock figure on
  /// screen is one sale out of date.
  void reload() => unawaited(_load(background: true));

  /// Fetches the four tables and joins them here. The catalog is tens of
  /// rows, so client-side joining beats teaching PostgREST the embed paths,
  /// and .range(0, 9999) comfortably clears the default page cap.
  /// [background] marks a refresh nobody asked for out loud — the one on
  /// resume, on opening the tab, or after a sale. Those must fail quietly:
  /// the tab lives in an IndexedStack, so a snackbar from here lands over
  /// whichever tab the staffer is actually looking at, and "Could not
  /// refresh products" arriving over the camera mid-checkout reads as the
  /// scanner breaking.
  Future<void> _load({bool background = false}) async {
    if (_busy) {
      /* A refresh asked for while one is already running used to be thrown
         away. That silently lost exactly the refreshes that matter: the
         one fired after a sale, and a pull-to-refresh during the slow
         first load — leaving stock figures a sale out of date with no sign
         anything had been skipped. Remember it and run it once the
         in-flight fetch lands. */
      _reloadQueued = true;
      return;
    }
    setState(() {
      _busy = true;
      if (_rows == null) _error = null;
    });
    try {
      final client = Supabase.instance.client;
      final results = await Future.wait<List<Map<String, dynamic>>>([
        client
            .from('products')
            .select('id, name, image_url, status')
            .range(0, 9999),
        // Only active variants: archived ones keep history rows but must
        // not clutter a shop-floor reference list.
        // product_variants is column-gated: since 20260921000100 the buy
        // cost and reorder point are NOT selectable on the table by any
        // client (HTTP 401 / 42501 "permission denied"). Staff read whole
        // rows through this role-guarded function instead. It returns every
        // variant, so the active filter is applied here.
        client
            .rpc('get_staff_variants')
            .then(
              (rows) => [
                for (final row in (rows as List))
                  if (row is Map && '${row['status']}' == 'active')
                    Map<String, dynamic>.from(row),
              ],
            ),
        // `available` is the generated column the portal displays
        // (on_hand - reserved - damaged); on_hand/reserved are kept as a
        // fallback in case a row predates the generated column.
        client
            .from('inventory_balances')
            .select('variant_id, on_hand, reserved, available')
            .range(0, 9999),
        client
            .from('product_barcodes')
            .select('variant_id, barcode')
            .eq('is_active', true)
            .range(0, 9999),
      ]);
      if (!mounted) return;
      setState(() {
        _rows = _join(results[0], results[1], results[2], results[3]);
        _error = null;
        _loadedAt = DateTime.now();
        _now = _loadedAt!;
        // A refresh leaves the window and the scroll where they were:
        // yanking a reader back to the top mid-scroll would be its own bug.
        _refilter(resetWindow: false);
      });
    } catch (error) {
      if (!mounted) return;
      setState(() {
        // Keep stale rows if we have them — an old list beats an error
        // wall mid-shift; the message only takes over when there is nothing.
        if (_rows == null) _error = describeLoadError(error);
      });
      // The full-screen error already covers a failed FIRST load; the
      // snackbar is only for a refresh a person actually asked for and
      // that left stale rows on screen.
      if (_rows != null && !background) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not refresh products.')),
        );
      }
    } finally {
      if (mounted) setState(() => _busy = false);
      if (_reloadQueued && mounted) {
        _reloadQueued = false;
        // A queued refresh is by definition one nobody is watching for.
        unawaited(_load(background: true));
      }
    }
  }

  List<VariantRow> _join(
    List<Map<String, dynamic>> products,
    List<Map<String, dynamic>> variants,
    List<Map<String, dynamic>> balances,
    List<Map<String, dynamic>> barcodes,
  ) {
    final productsById = <String, Map<String, dynamic>>{
      for (final row in products) '${row['id'] ?? ''}': row,
    };
    // Balances are per (variant, location); summing across locations keeps
    // the figure honest if a second location ever appears (today only MAIN
    // exists, so this matches the portal's single-location number).
    final availableByVariant = <String, num>{};
    for (final row in balances) {
      final id = '${row['variant_id'] ?? ''}';
      if (id.isEmpty) continue;
      final available =
          num.tryParse('${row['available']}') ??
          (asNum(row['on_hand']) - asNum(row['reserved']));
      availableByVariant[id] = (availableByVariant[id] ?? 0) + available;
    }
    final barcodesByVariant = <String, List<String>>{};
    for (final row in barcodes) {
      final id = '${row['variant_id'] ?? ''}';
      final code = '${row['barcode'] ?? ''}';
      if (id.isEmpty || code.isEmpty) continue;
      (barcodesByVariant[id] ??= []).add(code);
    }

    final rows = <VariantRow>[];
    for (final variant in variants) {
      final product = productsById['${variant['product_id'] ?? ''}'];
      // A variant whose product is unreadable (RLS edge, mid-delete) is
      // dropped rather than shown half-labeled.
      if (product == null) continue;
      final productName = '${product['name'] ?? ''}';
      final variantName = '${variant['name'] ?? ''}';
      final sku = '${variant['sku'] ?? ''}';
      final variantId = '${variant['id'] ?? ''}';
      final codes = barcodesByVariant[variantId] ?? const <String>[];
      rows.add(
        VariantRow(
          productId: '${product['id'] ?? ''}',
          variantId: variantId,
          productName: productName,
          variantName: variantName,
          sku: sku,
          unitName: '${variant['unit_name'] ?? ''}',
          price: asNum(variant['price']),
          // The schema has no unit_cost column; buy rate is the weighted
          // average cost, exactly what the portal maps to unitCost.
          unitCost: asNum(variant['weighted_average_cost']),
          reorderPoint: asNum(variant['reorder_point']),
          available: availableByVariant[variantId] ?? 0,
          imageUrl: '${product['image_url'] ?? ''}',
          hidden: '${product['status'] ?? ''}' != 'active',
          barcodes: codes,
          searchText: '$productName $variantName $sku ${codes.join(' ')}'
              .toLowerCase(),
        ),
      );
    }
    rows.sort((a, b) {
      final byProduct = a.productName.toLowerCase().compareTo(
        b.productName.toLowerCase(),
      );
      if (byProduct != 0) return byProduct;
      return a.variantName.toLowerCase().compareTo(b.variantName.toLowerCase());
    });
    return rows;
  }

  /// Recomputes the visible list and its stock value. [resetWindow] belongs
  /// to anything that changes WHICH rows qualify — after that the reader is
  /// looking at a different list and should start at the top of it, so the
  /// scroll offset goes back to zero with the window. Without that the
  /// shortened list keeps the old offset, lands at its bottom, and
  /// [_onScroll] immediately grows the window straight back.
  void _refilter({required bool resetWindow}) {
    final all = _rows ?? const <VariantRow>[];
    final kept = <VariantRow>[];
    num value = 0;
    for (final row in all) {
      if (!_passes(row)) continue;
      kept.add(row);
      // Stock value uses the buy rate — what the shelf ties up in cash, the
      // number the owner actually asks for. It covers everything the filter
      // matched, not just the rows rendered so far.
      if (row.available > 0) value += row.available * row.unitCost;
    }
    _filtered = kept;
    _stockValue = value;
    if (resetWindow) {
      _shown = catalogPageSize;
      if (_scroll.hasClients) _scroll.jumpTo(0);
    }
  }

  bool _passes(VariantRow row) {
    switch (_filter) {
      case _StockFilter.low:
        if (!row.low) return false;
      case _StockFilter.out:
        if (!row.out) return false;
      case _StockFilter.hidden:
        if (!row.hidden) return false;
      case _StockFilter.all:
        break;
    }
    return matchesSearch(row.searchText, _query);
  }

  void _setFilter(_StockFilter filter) {
    if (filter == _filter) return;
    setState(() {
      _filter = filter;
      _refilter(resetWindow: true);
    });
  }

  void _onSearchChanged(String value) {
    _searchTimer?.cancel();
    _searchTimer = Timer(_searchDebounce, () {
      if (!mounted) return;
      final query = value.trim().toLowerCase();
      if (query == _query) return;
      setState(() {
        _query = query;
        _refilter(resetWindow: true);
      });
    });
  }

  /// Clearing is deliberate, so it applies at once rather than after the
  /// debounce: the whole list should be back the instant the X is tapped.
  void _clearSearch() {
    _searchTimer?.cancel();
    _search.clear();
    setState(() {
      _query = '';
      _refilter(resetWindow: true);
    });
  }

  /// How many rows match each chip, so "Low" can say how much work is
  /// waiting without the staffer tapping it to find out.
  int _countFor(_StockFilter filter) {
    final all = _rows ?? const <VariantRow>[];
    var total = 0;
    for (final row in all) {
      final passes = switch (filter) {
        _StockFilter.all => true,
        _StockFilter.low => row.low,
        _StockFilter.out => row.out,
        _StockFilter.hidden => row.hidden,
      };
      if (passes && matchesSearch(row.searchText, _query)) total++;
    }
    return total;
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      body: SafeArea(
        child: Column(
          children: [
            _searchBar(),
            _chipStrip(),
            Expanded(child: _body()),
          ],
        ),
      ),
    );
  }

  /// The fast add-product flow: photo, barcode scan, prices — the same
  /// create path the portal uses, so the web sees it instantly, portal
  /// open or not. On return the list refetches so the new product appears
  /// at once.
  Future<void> _openAddProduct() async {
    final messenger = ScaffoldMessenger.of(context);
    final created = await Navigator.push<String?>(
      context,
      MaterialPageRoute(builder: (_) => const AddProductScreen()),
    );
    if (created == null || !mounted) return;
    await _load();
    if (!mounted) return;
    messenger.showSnackBar(
      SnackBar(content: Text('$created added to the catalog.')),
    );
  }

  /// The detail page opens on the row the list already holds, so it paints
  /// before its own fetch answers. It fetches a fresh balance while it is
  /// open and hands back the live figure, so the two screens never end up
  /// telling a staffer two different stock numbers for one product.
  Future<void> _openDetail(VariantRow row) async {
    final result = await Navigator.push<Object?>(
      context,
      MaterialPageRoute(
        builder: (_) => ProductDetailScreen(row: row, staff: widget.staff),
      ),
    );
    if (!mounted) return;
    // The page moved its product to the trash: the whole product is gone,
    // siblings included, so refetch rather than drop one row.
    if (result == productMovedToTrash) {
      await _load();
      return;
    }
    if (result is! VariantRow) return;
    final fresh = result;
    // The page hands back the WHOLE row it refetched, not just a stock
    // figure: it may also have found a new price, name, photo or published
    // status, and the list must not go on showing what the page just
    // contradicted.
    _replaceRow(fresh);
  }

  /// The trash: what was deleted in the last 30 days, with Restore. A
  /// restore brings a product back, so the list refetches on return.
  Future<void> _openTrash() async {
    final restored = await Navigator.push<bool>(
      context,
      MaterialPageRoute(builder: (_) => TrashScreen(staff: widget.staff)),
    );
    if (restored == true && mounted) await _load();
  }

  /// Books a delivery straight from an amber or red row, without opening
  /// the product first. The sheet returns the available figure it read
  /// after posting; the row adopts it at once so the pill stops shouting,
  /// and a background refetch then brings the rest of the list up to date.
  Future<void> _quickRestock(VariantRow row) async {
    final messenger = ScaffoldMessenger.of(context);
    final available = await showStockRestockSheet(context, row);
    if (available == null || !mounted) return;
    _replaceRow(row.withAvailable(available));
    messenger.showSnackBar(
      SnackBar(
        content: Text(
          '${row.title}: delivery booked, stock is now '
          '${qtyLabel(available)} ${unitLabel(row.unitName)}.',
        ),
      ),
    );
    reload();
  }

  /// Swaps one row for a fresher copy of itself, keeping the filter honest.
  /// A row that has disappeared meanwhile — a refresh dropped it — is left
  /// alone rather than re-inserted.
  void _replaceRow(VariantRow fresh) {
    final rows = _rows;
    if (rows == null) return;
    final index = rows.indexWhere(
      (entry) => entry.variantId == fresh.variantId,
    );
    if (index < 0) return;
    setState(() {
      rows[index] = fresh;
      _refilter(resetWindow: false);
    });
  }

  Widget _searchBar() {
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 10, 12, 0),
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _search,
                  onChanged: _onSearchChanged,
                  textInputAction: TextInputAction.search,
                  style: const TextStyle(color: kPrimaryText, fontSize: 15),
                  decoration: InputDecoration(
                    isDense: true,
                    hintText: 'Search name, SKU or barcode',
                    hintStyle: const TextStyle(color: kMutedText, fontSize: 15),
                    prefixIcon: const Icon(
                      Icons.search,
                      color: kMutedText,
                      size: 20,
                    ),
                    // Only the X rebuilds as the field fills and empties; the
                    // list itself waits for the debounce.
                    suffixIcon: ValueListenableBuilder<TextEditingValue>(
                      valueListenable: _search,
                      builder: (context, value, child) {
                        if (value.text.isEmpty) return const SizedBox.shrink();
                        return IconButton(
                          onPressed: _clearSearch,
                          icon: const Icon(Icons.close, size: 20),
                          color: kLabelText,
                          tooltip: 'Clear search',
                        );
                      },
                    ),
                    filled: true,
                    fillColor: kCardFill,
                    contentPadding: const EdgeInsets.symmetric(vertical: 12),
                    enabledBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(10),
                      borderSide: const BorderSide(color: Colors.white38),
                    ),
                    focusedBorder: OutlineInputBorder(
                      borderRadius: BorderRadius.circular(10),
                      borderSide: const BorderSide(color: adhelRed),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 10),
              IconButton(
                onPressed: () => unawaited(_openAddProduct()),
                style: IconButton.styleFrom(
                  // Demoted from a solid red button: adding a product is not
                  // the loudest thing on a screen for looking things up.
                  backgroundColor: Colors.white.withValues(alpha: 0.10),
                  foregroundColor: kLabelText,
                  minimumSize: const Size(48, 48),
                ),
                icon: const Icon(Icons.add),
                tooltip: 'Add product',
              ),
              if (canAdjustStock(widget.staff)) ...[
                const SizedBox(width: 6),
                IconButton(
                  onPressed: () => unawaited(_openTrash()),
                  style: IconButton.styleFrom(
                    backgroundColor: Colors.white.withValues(alpha: 0.10),
                    foregroundColor: kLabelText,
                    minimumSize: const Size(48, 48),
                  ),
                  icon: const Icon(Icons.delete_outline),
                  tooltip: 'Trash',
                ),
              ],
            ],
          ),
          // A fixed-height slot, so starting a refresh never shifts the
          // list. It replaced a refresh button that pull-to-refresh already
          // duplicated, and which cost a 48dp target at the top of the
          // screen — the hardest place on a phone for a thumb to reach.
          // The age of the figures lives here too: a stock number with no
          // age on it invites a staffer to trust a reading from an hour ago.
          SizedBox(
            height: 17,
            child: Stack(
              children: [
                if (_busy && _rows != null)
                  const LinearProgressIndicator(
                    minHeight: 2,
                    color: adhelRed,
                    backgroundColor: Colors.transparent,
                  ),
                Align(
                  alignment: Alignment.bottomLeft,
                  child: Text(
                    _busy && _rows != null
                        ? 'Refreshing…'
                        : freshnessLabel(_loadedAt, _now),
                    style: const TextStyle(color: kMutedText, fontSize: 11),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }

  Widget _chipStrip() {
    const labels = {
      _StockFilter.all: 'All',
      _StockFilter.low: 'Low',
      _StockFilter.out: 'Out',
      _StockFilter.hidden: 'Hidden',
    };
    return SizedBox(
      height: 52,
      child: ListView(
        // Scrolls rather than wraps: a Wrap would push the list down a whole
        // extra line on a narrow phone at large text.
        scrollDirection: Axis.horizontal,
        padding: const EdgeInsets.symmetric(horizontal: 12),
        children: [
          for (final filter in _StockFilter.values) ...[
            _chip(labels[filter] ?? '', filter),
            const SizedBox(width: 8),
          ],
          _costToggle(),
        ],
      ),
    );
  }

  Widget _chip(String label, _StockFilter filter) {
    final selected = _filter == filter;
    final count = _rows == null ? null : _countFor(filter);
    return Center(
      child: Material(
        color: selected ? adhelRed.withValues(alpha: 0.28) : kCardFill,
        borderRadius: BorderRadius.circular(999),
        child: InkWell(
          borderRadius: BorderRadius.circular(999),
          onTap: () => _setFilter(filter),
          child: Container(
            height: 44,
            constraints: const BoxConstraints(minWidth: 56),
            alignment: Alignment.center,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: selected ? adhelRed : Colors.white38),
            ),
            child: Text(
              // The count rides on the chip so "Low" says how much work is
              // waiting without costing a tap to find out.
              count == null ? label : '$label $count',
              style: TextStyle(
                color: selected ? kPrimaryText : kLabelText,
                fontSize: 13.5,
                fontWeight: FontWeight.w600,
              ),
            ),
          ),
        ),
      ),
    );
  }

  /// The stock value the old summary line carried, pinned where it cannot
  /// scroll away, and doubling as the switch for the buy rates on each row.
  Widget _costToggle() {
    return Center(
      child: Material(
        color: _showCosts ? kCardFill : Colors.transparent,
        borderRadius: BorderRadius.circular(999),
        child: InkWell(
          borderRadius: BorderRadius.circular(999),
          onTap: () => setState(() => _showCosts = !_showCosts),
          child: Container(
            height: 44,
            alignment: Alignment.center,
            padding: const EdgeInsets.symmetric(horizontal: 14),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(999),
              border: Border.all(color: Colors.white38),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Icon(
                  _showCosts ? Icons.visibility : Icons.visibility_off,
                  size: 17,
                  color: kMutedText,
                ),
                const SizedBox(width: 7),
                Text(
                  _showCosts ? 'Cost ${taka(_stockValue)}' : 'Costs off',
                  style: const TextStyle(
                    color: kLabelText,
                    fontSize: 13.5,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }

  Widget _body() {
    if (_rows == null && _error == null) {
      return const Center(child: CircularProgressIndicator(color: adhelRed));
    }
    if (_rows == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                _error ?? '',
                textAlign: TextAlign.center,
                style: const TextStyle(color: kLabelText, fontSize: 15),
              ),
              const SizedBox(height: 16),
              OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: kPrimaryText,
                  side: const BorderSide(color: Colors.white38),
                  minimumSize: const Size(120, 48),
                ),
                onPressed: _busy ? null : () => unawaited(_load()),
                child: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    }
    final count = _renderCount;
    final compact =
        MediaQuery.textScalerOf(context).scale(14) / 14 > _compactTextScale;
    return RefreshIndicator(
      color: adhelRed,
      onRefresh: _load,
      child: ListView.builder(
        controller: _scroll,
        // Always scrollable so pull-to-refresh works on a short/empty list.
        physics: const AlwaysScrollableScrollPhysics(),
        padding: const EdgeInsets.only(top: 4, bottom: 20),
        // The empty state lives inside the builder rather than replacing it,
        // so pull-to-refresh provably survives having nothing to show.
        itemCount: count == 0 ? 1 : count + (_hasMore ? 1 : 0),
        itemBuilder: (context, index) {
          if (count == 0) return _emptyState();
          if (index < count) return _rowTile(_filtered[index], compact);
          return _loadMore();
        },
      ),
    );
  }

  Widget _emptyState() {
    final searching = _query.isNotEmpty;
    return Padding(
      padding: const EdgeInsets.fromLTRB(32, 72, 32, 32),
      child: Column(
        children: [
          Icon(
            searching ? Icons.search_off : Icons.inventory_2_outlined,
            size: 40,
            color: kMutedText,
          ),
          const SizedBox(height: 14),
          Text(
            searching
                ? 'Nothing matches "${_search.text.trim()}"'
                : 'Nothing in this filter',
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: kPrimaryText,
              fontSize: 16,
              fontWeight: FontWeight.w600,
            ),
          ),
          const SizedBox(height: 8),
          Text(
            searching
                ? 'Try part of the name, the SKU, or scan the barcode.'
                : 'Pull down to refresh.',
            textAlign: TextAlign.center,
            style: const TextStyle(color: kLabelText, fontSize: 14),
          ),
          if (searching) ...[
            const SizedBox(height: 16),
            OutlinedButton(
              style: OutlinedButton.styleFrom(
                foregroundColor: kPrimaryText,
                side: const BorderSide(color: Colors.white38),
                minimumSize: const Size(120, 48),
              ),
              onPressed: _clearSearch,
              child: const Text('Clear search'),
            ),
          ],
        ],
      ),
    );
  }

  /// The scroll listener normally grows the window before this scrolls into
  /// view. It stays tappable as the fallback for a list too short to
  /// scroll, or a flick that outruns the listener.
  Widget _loadMore() {
    final remaining = _filtered.length - _renderCount;
    return Padding(
      padding: const EdgeInsets.fromLTRB(12, 8, 12, 4),
      child: Center(
        child: TextButton(
          onPressed: () =>
              setState(() => _shown = growWindow(_shown, _filtered.length)),
          style: TextButton.styleFrom(
            foregroundColor: kLabelText,
            minimumSize: const Size(160, 48),
          ),
          child: Text('Show $remaining more'),
        ),
      ),
    );
  }

  Widget _rowTile(VariantRow row, bool compact) {
    final answers = _answerColumn(row, compact);
    return Padding(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
      child: Material(
        color: kCardFill,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: () => unawaited(_openDetail(row)),
          child: Padding(
            padding: const EdgeInsets.all(10),
            child: compact
                // At large text the row reflows rather than shrinking the
                // answers: the staffer who set that font size meant it.
                ? Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Row(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          _thumb(row),
                          const SizedBox(width: 12),
                          Expanded(child: _identity(row)),
                        ],
                      ),
                      const SizedBox(height: 10),
                      answers,
                    ],
                  )
                : Row(
                    crossAxisAlignment: CrossAxisAlignment.center,
                    children: [
                      _thumb(row),
                      const SizedBox(width: 12),
                      Expanded(child: _identity(row)),
                      const SizedBox(width: 10),
                      answers,
                    ],
                  ),
          ),
        ),
      ),
    );
  }

  /// Name over variant. Two lines for the name, because a product like
  /// "Fresh Chicken Breast Boneless" truncated at one line is unreadable,
  /// and the variant — the size, the thing that distinguishes two otherwise
  /// identical rows — gets its own line so a long name can never eat it.
  Widget _identity(VariantRow row) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: [
        Text(
          row.productName,
          maxLines: 2,
          overflow: TextOverflow.ellipsis,
          style: const TextStyle(
            color: kPrimaryText,
            fontSize: 15.5,
            fontWeight: FontWeight.w600,
            height: 1.2,
          ),
        ),
        if (row.variantName.isNotEmpty || row.hidden) ...[
          const SizedBox(height: 3),
          Row(
            children: [
              if (row.variantName.isNotEmpty)
                Flexible(
                  child: Text(
                    row.variantName,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(color: kLabelText, fontSize: 13.5),
                  ),
                ),
              if (row.hidden) ...[
                if (row.variantName.isNotEmpty) const SizedBox(width: 6),
                Container(
                  padding: const EdgeInsets.symmetric(
                    horizontal: 6,
                    vertical: 2,
                  ),
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.12),
                    borderRadius: BorderRadius.circular(6),
                  ),
                  child: const Text(
                    'hidden',
                    style: TextStyle(color: kLabelText, fontSize: 11),
                  ),
                ),
              ],
            ],
          ),
        ],
      ],
    );
  }

  /// The two answers at one x-position, so they line up down the list and a
  /// single fixation reads them.
  Widget _answerColumn(VariantRow row, bool compact) {
    final children = [
      // A number never ellipsises into a lie — it scales down.
      FittedBox(
        fit: BoxFit.scaleDown,
        alignment: compact ? Alignment.centerLeft : Alignment.centerRight,
        child: Text(
          taka(row.price),
          style: const TextStyle(
            color: kPrimaryText,
            fontSize: 18,
            fontWeight: FontWeight.w700,
            height: 1.1,
          ),
        ),
      ),
      if (_showCosts) ...[
        const SizedBox(height: 2),
        FittedBox(
          fit: BoxFit.scaleDown,
          alignment: compact ? Alignment.centerLeft : Alignment.centerRight,
          child: Text(
            'buy ${taka(row.unitCost)}',
            style: const TextStyle(color: kMutedText, fontSize: 12),
          ),
        ),
      ],
      const SizedBox(height: 6),
      _stockPill(row),
      // The quick action rides under the pill it answers, only on the rows
      // that need it: a healthy row has nothing to restock, and a button on
      // every row would be the thing the eye learns to skip.
      if ((row.low || row.out) && canRestock(widget.staff)) ...[
        const SizedBox(height: 6),
        _restockAction(row),
      ],
    ];
    if (compact) {
      return Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: children,
      );
    }
    return ConstrainedBox(
      constraints: const BoxConstraints(maxWidth: 132),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.end,
        mainAxisSize: MainAxisSize.min,
        children: children,
      ),
    );
  }

  /// A small tonal pill, sized to the answer column it lives in (132dp at
  /// normal text) so it cannot push the row wider on a narrow phone. The
  /// label scales down before it wraps, for the same reason the numbers do.
  Widget _restockAction(VariantRow row) {
    return SizedBox(
      height: 34,
      child: FilledButton.tonalIcon(
        style: FilledButton.styleFrom(
          backgroundColor: adhelRed.withValues(alpha: 0.18),
          foregroundColor: kPrimaryText,
          padding: const EdgeInsets.symmetric(horizontal: 12),
          minimumSize: const Size(0, 34),
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
          visualDensity: VisualDensity.compact,
        ),
        onPressed: () => unawaited(_quickRestock(row)),
        icon: const Icon(Icons.add_box_outlined, size: 16),
        label: const FittedBox(
          fit: BoxFit.scaleDown,
          child: Text(
            'Restock',
            style: TextStyle(fontSize: 13, fontWeight: FontWeight.w600),
          ),
        ),
      ),
    );
  }

  /// Hue, icon and word together. Out of stock reads red, low reads amber —
  /// the same at-a-glance meaning the portal's inventory table uses — but
  /// the word is what survives glare and colour blindness.
  Widget _stockPill(VariantRow row) {
    final (tone, icon, label) = row.out
        ? (adhelRedText, Icons.remove_circle_outline, 'Out')
        : row.low
        ? (
            stockLow,
            Icons.warning_amber_rounded,
            '${qtyLabel(row.available)} ${unitLabel(row.unitName)}',
          )
        : (
            stockOk,
            Icons.check_circle_outline,
            '${qtyLabel(row.available)} ${unitLabel(row.unitName)}',
          );
    // The healthy state is also given a fainter fill and edge than the two
    // alert states. Same shape, same information, less ink: a screen of
    // in-stock rows should read as calm, and Low or Out should be the thing
    // that catches the eye on the way past.
    final healthy = !row.out && !row.low;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 5),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: healthy ? 0.10 : 0.14),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: tone.withValues(alpha: healthy ? 0.32 : 0.5)),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: tone),
          const SizedBox(width: 5),
          Flexible(
            child: FittedBox(
              fit: BoxFit.scaleDown,
              child: Text(
                label,
                style: TextStyle(
                  color: tone,
                  fontSize: 13,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _thumb(VariantRow row) {
    // A first-letter tile stands in when there is no photo or it fails to
    // load — never a broken-image glyph on the shop floor.
    final letter = Container(
      width: _thumbSize,
      height: _thumbSize,
      decoration: BoxDecoration(
        color: adhelRed.withValues(alpha: 0.22),
        borderRadius: BorderRadius.circular(10),
      ),
      alignment: Alignment.center,
      child: Text(
        initialOf(row.productName),
        style: const TextStyle(
          color: kPrimaryText,
          fontSize: 24,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
    if (row.imageUrl.isEmpty) return letter;
    final image = ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: Image.network(
        row.imageUrl,
        width: _thumbSize,
        height: _thumbSize,
        fit: BoxFit.cover,
        // Decode at tile size. A catalog photo is a couple of megapixels,
        // and decoding one at full size for a thumbnail is what made
        // scrolling stutter and the image cache thrash. 192 covers this
        // tile at 3x density.
        cacheWidth: 192,
        errorBuilder: (context, error, stackTrace) => letter,
      ),
    );
    // The thumbnail flies into the detail page photo. Skipped when there is
    // no id to key on: two rows sharing a Hero tag crashes the flight.
    if (row.photoTag.isEmpty) return image;
    return Hero(tag: row.photoTag, child: image);
  }
}
