// Fast product entry from the phone: photo, barcode, name, prices, unit,
// opening stock, category — one screen, one submit. The save path mirrors
// the portal's "Add product" workflow exactly (create_catalog_item RPC,
// product-images bucket, set_variant_cost, adjust_inventory), so a product
// born here is indistinguishable from one created on the PC.
//
// The fast path stays fast: what the counter needs is above the fold, and
// the rest of the portal's field set — variant name, brand, compare-at
// price, reorder point, stock group — waits inside "More details", closed
// by default. Brand is a picker over brands already in use rather than a
// free text box, for the reason the portal gives: the storefront facet keys
// on the raw string, so one brand spelled three ways becomes three filters
// with split counts.

import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:image_picker/image_picker.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'brand.dart';
import 'listing_assistant.dart';
import 'logic.dart';
import 'vendor_link.dart';

/// The portal's productUnitOptions (app/staff-portal/admin-data.ts) —
/// kept as a literal list because the app has no shared source with the
/// web bundle. Sizes belong in the variant name; the unit is the thing.
const productUnitOptions = [
  'kg',
  'g',
  'ltr',
  'ml',
  'piece',
  'dozen',
  'pack',
  'bag',
  'bottle',
  'box',
  'carton',
  'sachet',
  'jar',
  'can',
];

/// products.product_group accepts A-E or nothing
/// (migration 20260806000100_product_group.sql).
const productGroupOptions = ['A', 'B', 'C', 'D', 'E'];

/// Menu value for "New brand", chosen so no real brand can collide.
const _newBrandSentinel = '\u0000new-brand';

/// One category row, parsed defensively out of PostgREST jsonb. Shared
/// with the Edit screen, which offers the same picker.
class CategoryOption {
  const CategoryOption(this.id, this.name);

  final String id;
  final String name;
}

/// Mirrors uploadProductImage (lib/supabase/storage.ts): the shared
/// product-images bucket, an immutable random key under products/, the
/// extension from the MIME type — never the user-supplied filename — and a
/// year-long cache header.
///
/// Top-level so the Edit screen uses this exact path rather than a second
/// copy that could drift from it.
Future<String> uploadProductImage(SupabaseClient client, XFile photo) async {
  const extensionByType = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  };
  // Camera captures on Android are JPEG; mimeType is only null for odd
  // gallery sources, where the filename extension is the best signal.
  var type = photo.mimeType ?? '';
  if (!extensionByType.containsKey(type)) {
    final lower = photo.name.toLowerCase();
    if (lower.endsWith('.png')) {
      type = 'image/png';
    } else if (lower.endsWith('.webp')) {
      type = 'image/webp';
    } else if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) {
      type = 'image/jpeg';
    } else {
      // Calling an unknown file JPEG walks it straight past the bucket
      // MIME allow-list that exists to stop exactly that, and leaves
      // image_url pointing at bytes no browser will render.
      throw Exception(
        'That picture is not a JPG, PNG or WebP. Take it with the '
        'camera instead.',
      );
    }
  }
  final bytes = await photo.readAsBytes();
  if (bytes.length > 5 * 1024 * 1024) {
    throw Exception('That photo is larger than 5 MB. Retake it.');
  }
  final path = 'products/${uuidV4()}.${extensionByType[type]}';
  await client.storage
      .from('product-images')
      .uploadBinary(
        path,
        bytes,
        fileOptions: FileOptions(
          cacheControl: '31536000',
          contentType: type,
          upsert: false,
        ),
      );
  return client.storage.from('product-images').getPublicUrl(path);
}

class AddProductScreen extends StatefulWidget {
  const AddProductScreen({super.key});

  @override
  State<AddProductScreen> createState() => _AddProductScreenState();
}

class _AddProductScreenState extends State<AddProductScreen> {
  final TextEditingController _name = TextEditingController();
  final TextEditingController _barcode = TextEditingController();
  final TextEditingController _sellPrice = TextEditingController();
  final TextEditingController _buyPrice = TextEditingController();
  final TextEditingController _stock = TextEditingController();
  final TextEditingController _variant = TextEditingController();
  final TextEditingController _compareAt = TextEditingController();
  final TextEditingController _reorder = TextEditingController();
  final TextEditingController _newBrand = TextEditingController();

  /// Shop copy for the product page. create_catalog_item predates the
  /// description column, so it is written separately after the create —
  /// the same second write the portal and the product editor make.
  final TextEditingController _description = TextEditingController();

  final ImagePicker _picker = ImagePicker();
  XFile? _photo;

  String _unit = 'piece';
  List<CategoryOption> _categories = const [];
  String? _categoryId;

  /// True when the category fetch FAILED, as opposed to the shop simply
  /// having no categories. Without the distinction an empty picker reads
  /// the same either way, and products quietly land uncategorised — which
  /// drops them out of storefront category browsing.
  bool _categoriesFailed = false;

  /// Brands already in use, offered as a picker for the reason the portal
  /// states: so one brand is not spelled three ways across products.
  List<String> _brands = const [];
  String? _brand;

  /// Set by choosing "New brand", which swaps the picker for a text field.
  /// The only route to a free-typed brand, exactly as on the portal.
  bool _newBrandMode = false;

  /// products.product_group: A-E, or null for ungrouped.
  String? _group;

  /// Who supplies this product. The link is per variant
  /// (supplier_products), so a product created here — one product, one
  /// variant — can carry it straight away. Without this the vendor had to
  /// be set on the PC afterwards, which in practice meant it was not.
  List<VendorOption> _vendors = const [];
  String? _vendorId;

  /// True when the vendor fetch FAILED, as opposed to the shop simply
  /// having no vendors yet. Without the distinction an empty picker reads
  /// the same either way, and a staffer concludes there are no vendors to
  /// choose — the same trap the category picker already guards against.
  bool _vendorsFailed = false;

  /// "More details" starts closed, so leaving it alone saves a product
  /// with exactly the values this screen has always sent.
  bool _showExtras = false;

  bool _saving = false;
  String? _error;

  /// Set once the create RPC succeeds: a retry after a follow-up failure
  /// (buy price, opening stock) must finish setting up the existing
  /// product, never create a second one.
  String? _createdVariantId;
  String? _createdName;

  /// The product half of the create answer, needed for the description
  /// write; set alongside _createdVariantId so a retry reaches the same row.
  String? _createdProductId;

  /// Set once the description has landed, so a retry after a later
  /// follow-up failure does not re-send copy that is already there.
  bool _descriptionSaved = false;

  /// The assistant's last draft. Its search title, search description and
  /// tags ride along when the product is saved, as they do from the portal,
  /// so a product drafted on the phone is as findable as one drafted on the
  /// PC. The description itself is whatever the field holds at save time —
  /// staff may edit the draft after the fill.
  ListingDraft? _draft;
  bool _drafting = false;

  /// The SKU the in-flight create attempt reserved. If that create commits
  /// server-side but the response is lost, the retry probes for this SKU
  /// and adopts the existing product instead of minting a twin (whose
  /// "-2"-suffixed SKU would sail past the unique constraint).
  String? _attemptSku;

  /// Reused across retries so a resent opening-stock adjustment can never
  /// double-count — the same protection the portal gets from sending each
  /// adjustment exactly once.
  final String _stockIdempotencyKey = uuidV4();

  /// The uploaded photo's public URL, cached so a retry does not write a
  /// second orphan object into the bucket.
  String? _uploadedImageUrl;

  @override
  void initState() {
    super.initState();
    unawaited(_loadPickers());
  }

  @override
  void dispose() {
    _name.dispose();
    _barcode.dispose();
    _sellPrice.dispose();
    _buyPrice.dispose();
    _stock.dispose();
    _variant.dispose();
    _compareAt.dispose();
    _reorder.dispose();
    _newBrand.dispose();
    _description.dispose();
    super.dispose();
  }

  /// True once the create RPC has committed. From that moment the product
  /// EXISTS, and retrying only finishes the follow-up steps — so the fields
  /// that fed the create freeze. Without this a staffer could correct a price,
  /// tap retry, be told it succeeded, and have the correction go nowhere: the
  /// create is skipped, and the opening-stock call reuses one idempotency key,
  /// so a changed quantity is discarded server-side.
  bool get _locked => _createdVariantId != null;

  /// Same queries the portal's workspace loader runs (lib/supabase/admin.ts):
  /// active categories in sort order, plus the brands already in use.
  Future<void> _loadPickers() async {
    final client = Supabase.instance.client;
    try {
      final rows = await client
          .from('categories')
          .select('id, name')
          .eq('is_active', true)
          .order('sort_order', ascending: true)
          .order('id', ascending: true);
      if (!mounted) return;
      final options = <CategoryOption>[];
      for (final row in rows) {
        final id = '${row['id'] ?? ''}';
        final name = '${row['name'] ?? ''}'.trim();
        if (id.isNotEmpty && name.isNotEmpty) {
          options.add(CategoryOption(id, name));
        }
      }
      setState(() {
        _categories = options;
        _categoriesFailed = false;
      });
    } catch (_) {
      if (mounted) setState(() => _categoriesFailed = true);
    }
    try {
      final vendors = await loadVendors(client);
      if (!mounted) return;
      setState(() {
        _vendors = vendors;
        _vendorsFailed = false;
        // A reload can drop the chosen vendor (deleted on the PC meanwhile).
        // The picker already falls back to showing nothing; the SELECTION
        // has to go too, or the save would send an id no longer on screen.
        if (!vendors.any((vendor) => vendor.id == _vendorId)) _vendorId = null;
      });
    } catch (_) {
      if (mounted) setState(() => _vendorsFailed = true);
    }
    try {
      final rows = await client
          .from('products')
          .select('brand')
          .not('brand', 'is', null)
          .range(0, 9999);
      if (!mounted) return;
      final names = <String>{};
      for (final row in rows) {
        final brand = '${row['brand'] ?? ''}'.trim();
        if (brand.isNotEmpty) names.add(brand);
      }
      final sorted = names.toList()
        ..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));
      setState(() => _brands = sorted);
    } catch (_) {
      // Brand is optional; losing the list only costs the shortcut, and the
      // "New brand" escape still works.
    }
  }

  Future<void> _pickPhoto(ImageSource source) async {
    try {
      final image = await _picker.pickImage(
        source: source,
        maxWidth: 1280,
        imageQuality: 82,
      );
      if (image == null || !mounted) return;
      setState(() {
        _photo = image;
        // A different photo must not reuse the old upload.
        _uploadedImageUrl = null;
      });
    } catch (_) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text('Could not open the camera — check app permissions.'),
          ),
        );
      }
    }
  }

  /// "Rewrite with AI": the portal's listing assistant, fed the facts this
  /// form already holds. It fills the description field only; the form is
  /// still the thing that saves.
  Future<void> _rewriteWithAi() async {
    final name = _name.text.trim();
    if (name.isEmpty) {
      setState(() => _error = 'Give the product a name first.');
      return;
    }
    final token = Supabase.instance.client.auth.currentSession?.accessToken;
    if (token == null || token.isEmpty) {
      setState(() => _error = 'Sign in again to use the assistant.');
      return;
    }
    setState(() {
      _drafting = true;
      _error = null;
    });
    try {
      final categoryName = _categories
          .where((option) => option.id == _categoryId)
          .map((option) => option.name)
          .firstOrNull;
      final brandText =
          (_newBrandMode ? _newBrand.text.trim() : (_brand ?? '')).trim();
      final variant = _variant.text.trim();
      final draft = await draftListing(
        accessToken: token,
        name: name,
        brand: brandText,
        category: categoryName,
        unit: _unit,
        variants: [if (variant.isNotEmpty) variant],
        existingDescription: _description.text,
      );
      if (!mounted) return;
      setState(() {
        _draft = draft;
        _description.text = draft.description;
      });
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Draft written from ${draft.how}. Read it over before saving.')),
      );
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = '$error'.replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _drafting = false);
    }
  }

  /// Where the photo comes from. Tap used to open the camera outright and
  /// the gallery hid behind a long-press nobody discovered; both routes are
  /// now named on a small sheet. Long-press still jumps straight to the
  /// gallery for anyone who learned it.
  Future<void> _choosePhotoSource() async {
    final source = await showModalBottomSheet<ImageSource>(
      context: context,
      backgroundColor: const Color(0xFF141414),
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Padding(
              padding: EdgeInsets.fromLTRB(20, 16, 20, 6),
              child: Align(
                alignment: Alignment.centerLeft,
                child: Text(
                  'Product photo',
                  style: TextStyle(
                    color: Colors.white70,
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                  ),
                ),
              ),
            ),
            ListTile(
              leading: const Icon(
                Icons.photo_camera_outlined,
                color: Colors.white,
              ),
              title: const Text(
                'Take a photo',
                style: TextStyle(color: Colors.white),
              ),
              onTap: () => Navigator.of(sheetContext).pop(ImageSource.camera),
            ),
            ListTile(
              leading: const Icon(
                Icons.photo_library_outlined,
                color: Colors.white,
              ),
              title: const Text(
                'Choose from gallery',
                style: TextStyle(color: Colors.white),
              ),
              onTap: () => Navigator.of(sheetContext).pop(ImageSource.gallery),
            ),
            const SizedBox(height: 8),
          ],
        ),
      ),
    );
    if (source == null || !mounted) return;
    await _pickPhoto(source);
  }

  /// Full-screen scan, laid out like the main Scan tab — camera up top with
  /// the red guide frame, torch and zoom — rather than a strip at the
  /// bottom of a sheet. Pops with the first decoded code, which fills the
  /// barcode field.
  Future<void> _scanBarcode() async {
    final code = await Navigator.of(context).push<String>(
      MaterialPageRoute(
        fullscreenDialog: true,
        builder: (_) => const _BarcodeScanPage(),
      ),
    );
    if (code == null || !mounted) return;
    HapticFeedback.lightImpact();
    setState(() => _barcode.text = code);
  }

  /// House-style SKU, made unique against what the database already holds.
  Future<String> _buildSku(
    SupabaseClient client,
    String productName,
    String variantName,
  ) async {
    final base = generateSku(productName, variantName);
    if (base.isEmpty) throw Exception('Product name is required.');
    try {
      final rows = await client
          .from('product_variants')
          .select('sku')
          .ilike('sku', '$base%');
      return pickUnusedSku(base, [
        for (final row in rows) '${row['sku'] ?? ''}',
      ]);
    } catch (_) {
      // If the lookup fails the insert would likely fail too; let the
      // unique constraint produce the readable error instead of blocking.
      return base;
    }
  }

  /// The few database refusals this form can actually provoke, in words a
  /// counter can act on. Everything else keeps the server's own message —
  /// inventing friendlier text for an unknown failure would only hide it.
  String _readablePostgrest(PostgrestException error) {
    final detail = '${error.message} ${error.details ?? ''}'.toLowerCase();
    // Unique violation. The barcode index is the one a staffer trips: the
    // code is already registered, and the raw string names an index rather
    // than saying so.
    if (error.code == '23505') {
      if (detail.contains('barcode')) {
        return 'That barcode already belongs to another product. Scan a '
            'different code, or leave it blank.';
      }
      if (detail.contains('sku')) {
        return 'That SKU is already taken. Change the variant name and try '
            'again.';
      }
      return 'Something with those details already exists.';
    }
    if (error.code == '42501') {
      return 'A manager or administrator account is required to add products.';
    }
    return error.message;
  }

  /// Who supplies it. Existing vendors only — creating one wants an
  /// address, terms and a contact, which is a PC job; this is the counter
  /// saying "the usual supplier" while the box is still in its hand.
  Widget _vendorField() {
    return InputDecorator(
      decoration: _decoration('Vendor (optional)'),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: _vendors.any((vendor) => vendor.id == _vendorId)
              ? _vendorId
              : null,
          isExpanded: true,
          // Null, so a long vendor name sizes to its content instead of
          // being clipped to the 48dp minimum interactive height.
          itemHeight: null,
          dropdownColor: const Color(0xFF1F1F1F),
          style: const TextStyle(color: kPrimaryText, fontSize: 15),
          onChanged: (_saving || _locked)
              ? null
              : (next) => setState(() => _vendorId = next),
          items: [
            const DropdownMenuItem(value: null, child: Text('No vendor')),
            for (final vendor in _vendors)
              DropdownMenuItem(value: vendor.id, child: Text(vendor.label)),
          ],
        ),
      ),
    );
  }

  /// Says so when the list is empty because the fetch failed, rather than
  /// letting an empty menu imply the shop has no vendors.
  Widget _vendorNotice() {
    if (!_vendorsFailed) return const SizedBox.shrink();
    return Padding(
      padding: const EdgeInsets.only(top: 8),
      child: Row(
        children: [
          const Expanded(
            child: Text(
              'The vendor list did not load. Saving now leaves this product '
              'with no vendor.',
              style: TextStyle(color: Colors.amber, fontSize: 11.5),
            ),
          ),
          TextButton(
            onPressed: _saving ? null : () => unawaited(_loadPickers()),
            child: const Text('Retry'),
          ),
        ],
      ),
    );
  }

  Future<void> _save() async {
    final name = _name.text.trim();
    final barcode = _barcode.text.trim();
    final price = num.tryParse(_sellPrice.text.trim());
    final buyText = _buyPrice.text.trim();
    final buy = buyText.isEmpty ? 0 : (num.tryParse(buyText) ?? -1);
    final stockText = _stock.text.trim();
    final stock = stockText.isEmpty ? 0 : (num.tryParse(stockText) ?? -1);
    final variantText = _variant.text.trim();
    final variant = variantText.isEmpty ? 'Default' : variantText;
    final compareText = _compareAt.text.trim();
    final compareAt = compareText.isEmpty ? null : num.tryParse(compareText);
    final reorderText = _reorder.text.trim();
    final reorder = reorderText.isEmpty
        ? 10
        : (num.tryParse(reorderText) ?? -1);
    final brandText = (_newBrandMode ? _newBrand.text.trim() : (_brand ?? ''))
        .trim();

    // Same rules the portal's buildVariantDrafts enforces, phrased the
    // same way so staff hear one voice from both devices.
    String? problem;
    if (name.isEmpty) {
      problem = 'Product name is required.';
    } else if (price == null || price < 0) {
      problem = 'Enter a valid price.';
    } else if (buy < 0) {
      problem = 'Buy price cannot be negative.';
    } else if (stock < 0) {
      problem = 'Stock cannot be negative.';
    } else if (barcode.length > 128) {
      problem = 'That barcode is too long.';
    } else if (compareText.isNotEmpty && compareAt == null) {
      problem = 'Enter a valid was-price.';
    } else if (compareAt != null && compareAt < price) {
      // The same rule as the compare_at_price check constraint, caught
      // here so the shop floor never meets the raw database error.
      problem = 'The was-price cannot be below the sell price.';
    } else if (reorder < 0) {
      problem = 'Reorder point cannot be negative.';
    }
    if (problem != null) {
      setState(() => _error = problem);
      return;
    }

    setState(() {
      _saving = true;
      _error = null;
    });
    final client = Supabase.instance.client;
    try {
      var variantId = _createdVariantId;
      if (variantId == null && _attemptSku != null) {
        // A previous attempt may have landed without us hearing back.
        // Deliberately not caught: if this probe cannot run, neither can
        // a safe create — surface the connection error instead.
        final ghost = await client
            .from('product_variants')
            .select('id, product_id')
            .ilike('sku', _attemptSku!)
            .maybeSingle();
        final ghostId = '${ghost?['id'] ?? ''}';
        final ghostProductId = '${ghost?['product_id'] ?? ''}';
        /* Adopting on the SKU alone was not safe. The SKU is generated from
           the product name, so two phones adding the same product at the
           same moment mint the SAME draft SKU; one create wins, the other
           fails on the unique index, and its retry would find the winner's
           variant and adopt it — stamping this phone's buy rate onto
           someone else's product and posting this phone's opening stock to
           it. Confirm the row really is the product THIS form is creating
           before touching it. */
        if (ghostId.isNotEmpty && ghostProductId.isNotEmpty) {
          final owner = await client
              .from('products')
              .select('name')
              .eq('id', ghostProductId)
              .maybeSingle();
          final ownerName = '${owner?['name'] ?? ''}'.trim();
          if (ownerName.toLowerCase() == name.toLowerCase()) {
            variantId = ghostId;
            _createdVariantId = ghostId;
            _createdProductId = ghostProductId;
            _createdName = name;
          } else {
            // Somebody else holds that SKU. Drop the claim so the create
            // below mints a fresh one rather than adopting their product.
            _attemptSku = null;
          }
        }
      }
      if (variantId == null) {
        final photo = _photo;
        if (photo != null) {
          _uploadedImageUrl ??= await uploadProductImage(client, photo);
        }
        final sku = await _buildSku(client, name, variant);
        _attemptSku = sku;
        // The exact call the portal's createCatalogItem makes
        // (lib/supabase/admin.ts): one product, one "Default" variant,
        // active and published — the portal's defaults.
        final result = await client.rpc<dynamic>(
          'create_catalog_item',
          params: {
            'product_name': name,
            'variant_name': variant,
            'sku': sku,
            'barcode': barcode,
            'symbology': barcode.isEmpty
                ? 'MANUAL'
                : inferBarcodeSymbology(barcode),
            'price': price,
            // Defaults to the portal's Add-product default of 10; 0 would
            // mean the product never trips low-stock anywhere.
            'reorder_point': reorder,
            'unit_name': _unit,
            'brand': brandText.isEmpty ? null : brandText,
            'category_id': _categoryId,
            'image_url': _uploadedImageUrl,
            'compare_at_price': compareAt,
            'product_group': _group,
          },
        );
        final row = result is Map ? result : const {};
        variantId = '${row['variant_id'] ?? ''}';
        if (variantId.isEmpty) {
          throw Exception('The product was not created — try again.');
        }
        _createdVariantId = variantId;
        _createdProductId = '${row['product_id'] ?? ''}';
        _createdName = name;
      }

      // Shop copy first: it is the one follow-up the product page shows to
      // every shopper, and the cheapest to land. Skipped when blank — the
      // page falls back to copy assembled from the row — and never re-sent.
      final description = _description.text.trim();
      final productId = _createdProductId ?? '';
      if (description.isNotEmpty && !_descriptionSaved) {
        if (productId.isEmpty) {
          throw Exception(
            'The product was created, but its description could not be '
            'saved because the create returned no product id. Add it from '
            'the product page.',
          );
        }
        final draft = _draft;
        await client
            .from('products')
            .update({
              'description': description,
              // The assistant's search fields travel with its description,
              // as the portal's setProductListing sends them together.
              if (draft != null) ...{
                'seo_title': draft.seoTitle.isEmpty ? null : draft.seoTitle,
                'seo_description': draft.seoDescription.isEmpty
                    ? null
                    : draft.seoDescription,
                'tags': draft.tags.take(20).toList(),
              },
            })
            .eq('id', productId);
        _descriptionSaved = true;
      }

      // Then the portal's order: buy rate first, then opening stock as an
      // adjustment against the seeded balance row, and the vendor link last.
      if (buy > 0) {
        await client.rpc<dynamic>(
          'set_variant_cost',
          params: {'variant_id': variantId, 'unit_cost': buy},
        );
      }
      if (stock > 0) {
        // create_catalog_item seeded a balance for every active location;
        // the portal's fallback path reads the seeded row back to learn
        // which location holds the shelf count.
        final balanceRows = await client
            .from('inventory_balances')
            .select('location_id')
            .eq('variant_id', variantId);
        final locationIds = [
          for (final row in balanceRows) '${row['location_id'] ?? ''}',
        ].where((id) => id.isNotEmpty).toList();
        var locationId = locationIds.isEmpty ? '' : locationIds.first;
        if (locationIds.length > 1) {
          // Several locations are seeded. The shelf count belongs to the
          // fulfillment location, MAIN; taking whichever row PostgREST
          // happened to return first would post the opening stock to a
          // warehouse the shop floor never sees.
          try {
            final locations = await client
                .from('inventory_locations')
                .select('id, code')
                .inFilter('id', locationIds);
            for (final row in locations) {
              if ('${row['code'] ?? ''}'.toUpperCase() == 'MAIN') {
                locationId = '${row['id'] ?? ''}';
                break;
              }
            }
          } catch (_) {
            // Keep the first seeded location rather than refusing the
            // opening stock over a naming lookup.
          }
        }
        if (locationId.isEmpty) {
          throw Exception(
            'No inventory location is available for the opening stock.',
          );
        }
        await client.rpc<dynamic>(
          'adjust_inventory',
          params: {
            'variant_id': variantId,
            'location_id': locationId,
            'quantity_delta': stock,
            'reference_id': null,
            'reason': 'Opening stock',
            'idempotency_key': _stockIdempotencyKey,
            'allow_negative_available': false,
          },
        );
      }

      /* The vendor link goes LAST, after the shelf count is in. It is the
         least consequential of the three follow-ups — a product with the
         right stock and no vendor is workable, a product with a vendor and
         no stock is not — and putting it ahead of the opening stock meant a
         permission error on supplier_products could cost the count. */
      final vendorId = _vendorId;
      if (vendorId != null) {
        try {
          // The buy rate travels with the link as the negotiated cost, as
          // the portal sends it too: purchasing reads last_cost when it
          // drafts an order, so leaving it at zero prices the reorder at
          // nothing.
          await linkVariantToVendor(
            client,
            variantId: variantId,
            vendorId: vendorId,
            unitCost: buy > 0 ? buy : null,
          );
        } catch (error) {
          // The product exists and its stock is right; only the vendor did
          // not stick. Say exactly that, because the remedy is different —
          // the product page's pencil can set it later.
          throw Exception(
            '${describeVendorFailure(error)} The product was created; set its '
            'vendor from the product page.',
          );
        }
      }

      if (mounted) Navigator.of(context).pop(_createdName ?? name);
    } catch (error) {
      if (!mounted) return;
      if (error is PostgrestException && _createdVariantId == null) {
        /* A SQLSTATE means create_catalog_item actually ran and rolled back
           — it is one plpgsql body, so nothing of ours survives. The SKU we
           reserved therefore belongs to nobody, or to somebody else; either
           way the ghost probe must not go looking for it on the next tap. */
        _attemptSku = null;
      }
      final message = error is PostgrestException
          ? _readablePostgrest(error)
          : error is StorageException
          ? error.message
          : '$error'.replaceFirst('Exception: ', '');
      setState(() {
        // After a successful create, a retry only finishes the follow-up
        // steps — say so, or staff would fear a duplicate product.
        _error = _createdVariantId == null
            ? message
            : 'Product created, but finishing failed: $message '
                  'The details are locked now — tap Finish setup to complete '
                  'the last step, or change the product in the portal.';
      });
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  InputDecoration _decoration(
    String label, {
    Widget? suffixIcon,
    String? prefixText,
    String? suffixText,
  }) {
    return InputDecoration(
      labelText: label,
      labelStyle: const TextStyle(color: Colors.white54, fontSize: 13.5),
      prefixText: prefixText,
      prefixStyle: const TextStyle(color: Colors.white54),
      suffixText: suffixText,
      suffixStyle: const TextStyle(color: Colors.white54, fontSize: 13),
      suffixIcon: suffixIcon,
      counterText: '',
      enabledBorder: const UnderlineInputBorder(
        borderSide: BorderSide(color: Colors.white24),
      ),
      focusedBorder: const UnderlineInputBorder(
        borderSide: BorderSide(color: adhelRed),
      ),
    );
  }

  /// The tappable 96px photo square: tap asks camera or gallery, long-press
  /// goes straight to the gallery.
  Widget _photoTile() {
    final photo = _photo;
    return GestureDetector(
      onTap: _saving || _locked ? null : () => unawaited(_choosePhotoSource()),
      onLongPress: _saving || _locked
          ? null
          : () => unawaited(_pickPhoto(ImageSource.gallery)),
      child: Container(
        width: 96,
        height: 96,
        decoration: BoxDecoration(
          color: Colors.white.withValues(alpha: 0.06),
          borderRadius: BorderRadius.circular(14),
          border: Border.all(color: Colors.white12),
        ),
        clipBehavior: Clip.antiAlias,
        child: photo == null
            ? const Column(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Icon(
                    Icons.photo_camera_outlined,
                    color: Colors.white54,
                    size: 26,
                  ),
                  SizedBox(height: 6),
                  Text(
                    'Photo',
                    style: TextStyle(color: Colors.white54, fontSize: 11.5),
                  ),
                ],
              )
            : Stack(
                fit: StackFit.expand,
                children: [
                  // Captures come back at 1280 px; the tile is 96. Decoding
                  // at capture size just to shrink it is a needless several
                  // megabytes on a phone that has to keep a camera alive.
                  Image.file(
                    File(photo.path),
                    fit: BoxFit.cover,
                    cacheWidth: (96 * MediaQuery.devicePixelRatioOf(context))
                        .round(),
                  ),
                  // Retake affordance — the tile stays tappable, the badge
                  // just says so.
                  Positioned(
                    right: 4,
                    top: 4,
                    child: Container(
                      padding: const EdgeInsets.all(4),
                      decoration: const BoxDecoration(
                        color: Colors.black54,
                        shape: BoxShape.circle,
                      ),
                      child: const Icon(
                        Icons.refresh,
                        size: 14,
                        color: Colors.white,
                      ),
                    ),
                  ),
                ],
              ),
      ),
    );
  }

  /// Pill-shaped picker in the cart tab's unit-switcher style; a plain
  /// dropdown form field looks foreign on this black UI.
  Widget _menuTile<T>({
    required String label,
    required String valueLabel,
    required List<PopupMenuEntry<T>> items,
    required ValueChanged<T> onSelected,
  }) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(color: Colors.white54, fontSize: 12),
        ),
        const SizedBox(height: 5),
        PopupMenuButton<T>(
          enabled: !_saving && !_locked,
          color: const Color(0xFF262626),
          onSelected: onSelected,
          itemBuilder: (context) => items,
          child: Container(
            height: 40,
            padding: const EdgeInsets.only(left: 12, right: 6),
            decoration: BoxDecoration(
              color: Colors.white.withValues(alpha: 0.09),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Row(
              mainAxisSize: MainAxisSize.min,
              children: [
                Flexible(
                  child: Text(
                    valueLabel,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      color: Colors.white,
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
                const Icon(
                  Icons.arrow_drop_down,
                  size: 20,
                  color: Colors.white54,
                ),
              ],
            ),
          ),
        ),
      ],
    );
  }

  /// Brand as a picker over what is already in use, with an explicit
  /// "New brand" escape — the portal's own arrangement. A plain text box here
  /// would let one brand be spelled three ways, and the storefront facet keys
  /// on the raw string, so each spelling becomes its own filter with its own
  /// split count.
  Widget _brandField(TextStyle fieldStyle) {
    if (_newBrandMode) {
      return TextField(
        controller: _newBrand,
        enabled: !_saving && !_locked,
        style: fieldStyle,
        textCapitalization: TextCapitalization.words,
        decoration: _decoration(
          'New brand',
          suffixIcon: IconButton(
            icon: const Icon(Icons.close, size: 18, color: Colors.white54),
            tooltip: 'Pick an existing brand instead',
            onPressed: _saving || _locked
                ? null
                : () => setState(() {
                    _newBrandMode = false;
                    _newBrand.clear();
                  }),
          ),
        ),
      );
    }
    return _menuTile<String?>(
      label: 'Brand (optional)',
      valueLabel: _brand ?? 'No brand',
      items: [
        const PopupMenuItem<String?>(
          value: null,
          child: Text('No brand', style: TextStyle(color: Colors.white)),
        ),
        for (final brand in _brands)
          PopupMenuItem<String?>(
            value: brand,
            child: Text(brand, style: const TextStyle(color: Colors.white)),
          ),
        const PopupMenuItem<String?>(
          value: _newBrandSentinel,
          child: Text('New brand', style: TextStyle(color: adhelRed)),
        ),
      ],
      onSelected: (value) => setState(() {
        if (value == _newBrandSentinel) {
          _newBrandMode = true;
          _brand = null;
        } else {
          _brand = value;
        }
      }),
    );
  }

  /// The portal fields the counter rarely needs, closed by default. Opening it
  /// is one tap; leaving it closed sends exactly what this screen always sent,
  /// so the fast path is unchanged.
  Widget _extrasSection(TextStyle fieldStyle) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        InkWell(
          onTap: () => setState(() => _showExtras = !_showExtras),
          borderRadius: BorderRadius.circular(10),
          child: Padding(
            padding: const EdgeInsets.symmetric(vertical: 12),
            child: Row(
              children: [
                Icon(
                  _showExtras ? Icons.expand_less : Icons.expand_more,
                  size: 22,
                  color: Colors.white54,
                ),
                const SizedBox(width: 8),
                const Text(
                  'More details',
                  style: TextStyle(
                    color: Colors.white70,
                    fontSize: 14,
                    fontWeight: FontWeight.w600,
                  ),
                ),
                const SizedBox(width: 10),
                const Expanded(
                  child: Text(
                    'variant, brand, was-price, reorder, group, description',
                    overflow: TextOverflow.ellipsis,
                    style: TextStyle(color: Colors.white30, fontSize: 11.5),
                  ),
                ),
              ],
            ),
          ),
        ),
        if (_showExtras) ...[
          TextField(
            controller: _variant,
            enabled: !_saving && !_locked,
            style: fieldStyle,
            textCapitalization: TextCapitalization.words,
            decoration: _decoration('Variant name (blank means Default)'),
          ),
          const SizedBox(height: 14),
          _brandField(fieldStyle),
          const SizedBox(height: 14),
          _vendorField(),
          _vendorNotice(),
          const SizedBox(height: 14),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: _compareAt,
                  enabled: !_saving && !_locked,
                  style: fieldStyle,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  decoration: _decoration(
                    'Was price (optional)',
                    prefixText: '৳ ',
                  ),
                ),
              ),
              const SizedBox(width: 14),
              Expanded(
                child: TextField(
                  controller: _reorder,
                  enabled: !_saving && !_locked,
                  style: fieldStyle,
                  keyboardType: const TextInputType.numberWithOptions(
                    decimal: true,
                  ),
                  decoration: _decoration(
                    'Reorder at',
                    suffixText: unitLabel(_unit),
                  ),
                ),
              ),
            ],
          ),
          const SizedBox(height: 6),
          const Text(
            'Low stock warns at 10 unless you set it.',
            style: TextStyle(color: Colors.white30, fontSize: 11.5),
          ),
          const SizedBox(height: 16),
          _menuTile<String?>(
            label: 'Stock group (optional)',
            valueLabel: _group ?? 'No group',
            items: [
              const PopupMenuItem<String?>(
                value: null,
                child: Text('No group', style: TextStyle(color: Colors.white)),
              ),
              for (final group in productGroupOptions)
                PopupMenuItem<String?>(
                  value: group,
                  child: Text(
                    group,
                    style: const TextStyle(color: Colors.white),
                  ),
                ),
            ],
            onSelected: (group) => setState(() => _group = group),
          ),
          const SizedBox(height: 16),
          TextField(
            controller: _description,
            enabled: !_saving && !_descriptionSaved,
            style: fieldStyle,
            minLines: 2,
            maxLines: 5,
            maxLength: 2000,
            textCapitalization: TextCapitalization.sentences,
            decoration: _decoration('Description (optional)'),
          ),
          const SizedBox(height: 6),
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Shown on the product page in the shop. A sentence or two: '
                  'what it is, the pack size, how it is used.',
                  style: TextStyle(color: Colors.white30, fontSize: 11.5),
                ),
              ),
              const SizedBox(width: 10),
              OutlinedButton.icon(
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  side: const BorderSide(color: Colors.white38),
                  visualDensity: VisualDensity.compact,
                ),
                onPressed: (_saving || _drafting || _descriptionSaved)
                    ? null
                    : () => unawaited(_rewriteWithAi()),
                icon: _drafting
                    ? const SizedBox(
                        width: 14,
                        height: 14,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.auto_awesome, size: 16),
                label: Text(_drafting ? 'Writing…' : 'Rewrite with AI'),
              ),
            ],
          ),
        ],
      ],
    );
  }

  @override
  Widget build(BuildContext context) {
    const fieldStyle = TextStyle(color: Colors.white, fontSize: 14.5);
    final selectedCategory = _categories
        .where((category) => category.id == _categoryId)
        .toList();
    /* Leaving after the create has landed must still tell the list what
       happened. Backing out of a half-finished product used to pop with no
       value, so the catalog never refreshed, the product was nowhere on the
       phone — and the obvious next move was to add it again, which really
       did make a second product, because a fresh form mints a fresh SKU
       with a "-2" on the end and sails past the unique index. */
    return PopScope(
      canPop: _createdVariantId == null,
      onPopInvokedWithResult: (didPop, result) {
        if (didPop || !mounted) return;
        Navigator.of(context).pop(_createdName);
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: Colors.white,
          title: const Text('Add product'),
        ),
        body: SafeArea(
          child: SingleChildScrollView(
            // Keyboard-aware: the inset padding keeps the focused field above
            // the keyboard instead of hidden behind it.
            padding: EdgeInsets.fromLTRB(
              16,
              12,
              16,
              16 + MediaQuery.of(context).viewInsets.bottom,
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    _photoTile(),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(
                        children: [
                          TextField(
                            controller: _name,
                            enabled: !_saving && !_locked,
                            style: fieldStyle,
                            textCapitalization: TextCapitalization.words,
                            decoration: _decoration('Product name'),
                          ),
                          TextField(
                            controller: _barcode,
                            enabled: !_saving && !_locked,
                            style: fieldStyle,
                            maxLength: 128,
                            decoration: _decoration(
                              'Barcode',
                              suffixIcon: IconButton(
                                icon: const Icon(
                                  Icons.qr_code_scanner,
                                  size: 20,
                                  color: Colors.white70,
                                ),
                                tooltip: 'Scan barcode',
                                onPressed: _saving || _locked
                                    ? null
                                    : () => unawaited(_scanBarcode()),
                              ),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _sellPrice,
                        enabled: !_saving && !_locked,
                        style: fieldStyle,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: _decoration('Sell price', prefixText: '৳ '),
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: TextField(
                        controller: _buyPrice,
                        enabled: !_saving && !_locked,
                        style: fieldStyle,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: _decoration(
                          'Buy price (optional)',
                          prefixText: '৳ ',
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Expanded(
                      child: _menuTile<String>(
                        label: 'Unit',
                        valueLabel: unitLabel(_unit),
                        items: [
                          for (final unit in productUnitOptions)
                            PopupMenuItem(
                              value: unit,
                              child: Text(
                                unitLabel(unit),
                                style: const TextStyle(color: Colors.white),
                              ),
                            ),
                        ],
                        onSelected: (unit) => setState(() => _unit = unit),
                      ),
                    ),
                    const SizedBox(width: 14),
                    Expanded(
                      child: TextField(
                        controller: _stock,
                        enabled: !_saving && !_locked,
                        style: fieldStyle,
                        keyboardType: const TextInputType.numberWithOptions(
                          decimal: true,
                        ),
                        decoration: _decoration(
                          'Stock (optional)',
                          // Without the unit, 500 typed against a kg product
                          // posts 500 kg and the storefront advertises stock
                          // the shop does not have.
                          suffixText: unitLabel(_unit),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                _menuTile<String?>(
                  label: 'Category (optional)',
                  valueLabel: selectedCategory.isEmpty
                      ? 'No category'
                      : selectedCategory.first.name,
                  items: [
                    const PopupMenuItem<String?>(
                      value: null,
                      child: Text(
                        'No category',
                        style: TextStyle(color: Colors.white),
                      ),
                    ),
                    for (final category in _categories)
                      PopupMenuItem<String?>(
                        value: category.id,
                        child: Text(
                          category.name,
                          style: const TextStyle(color: Colors.white),
                        ),
                      ),
                  ],
                  onSelected: (id) => setState(() => _categoryId = id),
                ),
                if (_categoriesFailed) ...[
                  const SizedBox(height: 8),
                  Row(
                    children: [
                      const Expanded(
                        child: Text(
                          'The category list did not load. Saving now files '
                          'this product under no category.',
                          style: TextStyle(color: Colors.amber, fontSize: 11.5),
                        ),
                      ),
                      TextButton(
                        onPressed: _saving
                            ? null
                            : () => unawaited(_loadPickers()),
                        style: TextButton.styleFrom(
                          foregroundColor: Colors.white,
                          minimumSize: const Size(64, 40),
                        ),
                        child: const Text('Retry'),
                      ),
                    ],
                  ),
                ],
                const SizedBox(height: 4),
                _extrasSection(fieldStyle),
                if (_error != null) ...[
                  const SizedBox(height: 14),
                  Text(
                    _error!,
                    style: const TextStyle(color: adhelRed, fontSize: 12.5),
                  ),
                ],
              ],
            ),
          ),
        ),
        // Pinned outside the scroll view so the button never drifts away
        // mid-entry; resizeToAvoidBottomInset lifts it above the keyboard.
        bottomNavigationBar: SafeArea(
          child: Padding(
            padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
            child: FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: adhelRed,
                minimumSize: const Size.fromHeight(48),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(14),
                ),
              ),
              onPressed: _saving ? null : () => unawaited(_save()),
              child: _saving
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(
                        strokeWidth: 2.4,
                        color: Colors.white,
                      ),
                    )
                  : Text(
                      _locked ? 'Finish setup' : 'Add product',
                      style: const TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
            ),
          ),
        ),
      ),
    );
  }
}

/// The barcode scan page for the product form: the main Scan tab's camera
/// stage — full height, red guide frame, torch, zoom — minus the sell/add
/// modes, because here a code has exactly one job. Pops with the first
/// decoded code.
class _BarcodeScanPage extends StatefulWidget {
  const _BarcodeScanPage();

  @override
  State<_BarcodeScanPage> createState() => _BarcodeScanPageState();
}

class _BarcodeScanPageState extends State<_BarcodeScanPage> {
  /// Zoom for small or curved barcodes, as on the Scan tab.
  final ValueNotifier<double> _zoom = ValueNotifier<double>(0);

  /// autoStart is off: the attach-time start would race the Scan tab's
  /// camera teardown, and the loser's "already running" error would park
  /// itself over this preview. _start below owns the camera instead.
  final MobileScannerController _controller = MobileScannerController(
    detectionSpeed: DetectionSpeed.normal,
    autoStart: false,
    // Same reason as the Scan tab: the plugin analyses at 1080p unless told
    // otherwise, and a barcode does not need 2 megapixels.
    cameraResolution: const Size(1280, 720),
  );

  /// Detection keeps firing after the winning frame; only the first code
  /// may pop the sheet, or the navigator would pop the screen below too.
  bool _done = false;

  @override
  void initState() {
    super.initState();
    unawaited(_start());
  }

  /// The main Scan tab releases the camera when staff leave it, but the
  /// native handoff takes a moment — a few paced attempts ride that out,
  /// and the first success wipes any error the earlier losses left.
  Future<void> _start() async {
    for (var attempt = 0; attempt < 5; attempt++) {
      if (!mounted || _done || _controller.value.isRunning) return;
      try {
        await _controller.start();
        return;
      } on MobileScannerException {
        await Future<void>.delayed(const Duration(milliseconds: 350));
      } catch (_) {
        return;
      }
    }
  }

  @override
  void dispose() {
    _zoom.dispose();
    _controller.dispose();
    super.dispose();
  }

  void _onDetect(BarcodeCapture capture) {
    if (_done) return;
    for (final barcode in capture.barcodes) {
      final value = barcode.rawValue?.trim();
      if (value != null && value.isNotEmpty && value.length <= 128) {
        _done = true;
        Navigator.of(context).pop(value);
        return;
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: const Text('Scan barcode'),
        actions: [
          IconButton(
            icon: const Icon(Icons.flashlight_on_outlined),
            tooltip: 'Torch',
            onPressed: () =>
                unawaited(_controller.toggleTorch().catchError((_) {})),
          ),
        ],
      ),
      body: Column(
        children: [
          Expanded(
            child: Stack(
              alignment: Alignment.center,
              children: [
                /* Only what sits inside the red frame scans, exactly as on
                   the Scan tab: the scanWindow matches the guide box, so
                   the shelf behind the pack cannot fill the field. */
                LayoutBuilder(
                  builder: (context, constraints) {
                    return MobileScanner(
                      controller: _controller,
                      scanWindow: Rect.fromCenter(
                        center: Offset(
                          constraints.maxWidth / 2,
                          constraints.maxHeight / 2,
                        ),
                        width: 260,
                        height: 150,
                      ),
                      onDetect: _onDetect,
                      errorBuilder: (context, error) => Center(
                        child: Column(
                          mainAxisSize: MainAxisSize.min,
                          children: [
                            Text(
                              error.errorCode ==
                                      MobileScannerErrorCode.permissionDenied
                                  ? 'Camera permission is off — allow it in '
                                        'the phone settings.'
                                  : 'The camera could not start.',
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                color: Colors.white70,
                                fontSize: 12.5,
                              ),
                            ),
                            const SizedBox(height: 10),
                            OutlinedButton(
                              style: OutlinedButton.styleFrom(
                                foregroundColor: Colors.white,
                                side: const BorderSide(color: Colors.white38),
                              ),
                              onPressed: () => unawaited(_start()),
                              child: const Text('Try again'),
                            ),
                          ],
                        ),
                      ),
                    );
                  },
                ),
                IgnorePointer(
                  child: Container(
                    width: 260,
                    height: 150,
                    decoration: BoxDecoration(
                      border: Border.all(color: adhelRed, width: 2),
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                ),
                Positioned(
                  top: 12,
                  child: Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 12,
                      vertical: 6,
                    ),
                    decoration: BoxDecoration(
                      color: Colors.black54,
                      borderRadius: BorderRadius.circular(999),
                    ),
                    child: const Text(
                      'Point at the barcode — it fills the form',
                      style: TextStyle(color: Colors.white70, fontSize: 13),
                    ),
                  ),
                ),
                Positioned(
                  bottom: 4,
                  child: SizedBox(
                    width: 230,
                    child: Row(
                      children: [
                        const Icon(
                          Icons.zoom_out,
                          size: 16,
                          color: Colors.white54,
                        ),
                        Expanded(
                          child: ValueListenableBuilder<double>(
                            valueListenable: _zoom,
                            builder: (context, zoom, child) => Slider(
                              value: zoom,
                              activeColor: adhelRed,
                              inactiveColor: Colors.white24,
                              onChanged: (value) {
                                _zoom.value = value;
                                unawaited(
                                  _controller
                                      .setZoomScale(value)
                                      .catchError((_) {}),
                                );
                              },
                            ),
                          ),
                        ),
                        const Icon(
                          Icons.zoom_in,
                          size: 16,
                          color: Colors.white54,
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            ),
          ),
        ],
      ),
    );
  }
}
