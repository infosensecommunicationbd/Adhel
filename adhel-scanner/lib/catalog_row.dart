// The catalog row shared by the Products tab and the product detail page:
// one variant joined to its product, its stock balance and its barcodes.
//
// Pure data with no Flutter import, so the list and the detail page agree
// on one shape and neither owns it. The detail page opens from whatever
// the list already holds and fetches only the slower half afterwards,
// which is what makes tapping a row feel instant.

import 'stock_rules.dart';

class VariantRow {
  const VariantRow({
    required this.productId,
    required this.variantId,
    required this.productName,
    required this.variantName,
    required this.sku,
    required this.unitName,
    required this.price,
    required this.unitCost,
    required this.reorderPoint,
    required this.available,
    required this.imageUrl,
    required this.hidden,
    required this.barcodes,
    required this.searchText,
  });

  final String productId;
  final String variantId;
  final String productName;
  final String variantName;
  final String sku;
  final String unitName;
  final num price;
  final num unitCost;
  final num reorderPoint;
  final num available;
  final String imageUrl;

  /// products.status != 'active' — the storefront does not show it.
  final bool hidden;

  /// Active barcodes for this variant. Already fetched to build the search
  /// haystack, so the detail page can show them without waiting.
  final List<String> barcodes;

  /// Lowercased "name variant sku barcodes" haystack for substring search.
  final String searchText;

  /// One classification shared with the detail page and the stock sheets,
  /// so a row the list paints amber cannot open onto a page that calls it
  /// fine.
  StockLevel get level => classifyStock(available, reorderPoint);
  bool get out => level == StockLevel.out;
  bool get low => level == StockLevel.low;

  /// "Rice · 5 kg" — the one-line name used wherever the row is listed.
  String get title =>
      variantName.isEmpty ? productName : '$productName · $variantName';

  /// The same row rebuilt from a fresh read of its own tables.
  ///
  /// The detail page opens on the list's snapshot and then refetches. It
  /// used to be able to correct only the stock figure, so a price, a name,
  /// a photo or a published status changed on the PC stayed wrong on both
  /// screens until the whole app was restarted — the page would print a
  /// live stock breakdown directly beneath a price from an hour ago.
  VariantRow refreshed({
    String? productId,
    String? productName,
    String? variantName,
    String? sku,
    String? unitName,
    num? price,
    num? unitCost,
    num? reorderPoint,
    num? available,
    String? imageUrl,
    bool? hidden,
    List<String>? barcodes,
  }) {
    final nextProductName = productName ?? this.productName;
    final nextVariantName = variantName ?? this.variantName;
    final nextSku = sku ?? this.sku;
    final nextBarcodes = barcodes ?? this.barcodes;
    return VariantRow(
      /* A variant can MOVE between products. Renaming one that has siblings
         splits it out onto a brand-new product row
         (20260806000900_split_variant_on_rename.sql), and a row still
         carrying the old id would send the detail page off to refetch the
         siblings — repainting their name over the rename, so the edit looks
         as though it failed — and would aim every later publish or hide at
         the wrong product. */
      productId: productId ?? this.productId,
      variantId: variantId,
      productName: nextProductName,
      variantName: nextVariantName,
      sku: nextSku,
      unitName: unitName ?? this.unitName,
      price: price ?? this.price,
      unitCost: unitCost ?? this.unitCost,
      reorderPoint: reorderPoint ?? this.reorderPoint,
      available: available ?? this.available,
      imageUrl: imageUrl ?? this.imageUrl,
      hidden: hidden ?? this.hidden,
      barcodes: nextBarcodes,
      // Derived, so it has to be rebuilt from the new values — otherwise
      // search would go on matching the name the product used to have.
      searchText:
          '$nextProductName $nextVariantName $nextSku ${nextBarcodes.join(' ')}'
              .toLowerCase(),
    );
  }

  /// The same row with a fresher stock figure — one product must not read
  /// two different quantities on two screens.
  VariantRow withAvailable(num fresh) => refreshed(available: fresh);

  /// A stable Hero tag shared by the list thumbnail and the full-screen
  /// photo viewer. It does NOT currently produce a flight: the detail
  /// page's own 190dp photo carries no Hero, so neither hop has a matching
  /// tag on both routes and the wrapper is inert. Kept because the tag is
  /// the hard part — whoever wires the flight needs it to be stable and
  /// unique. Empty when there is no id to key on, and the caller then skips
  /// the Hero rather than risk two rows sharing a tag, which crashes.
  String get photoTag => variantId.isEmpty ? '' : 'product-photo-$variantId';
}
