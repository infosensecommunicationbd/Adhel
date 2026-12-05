// Correcting a product from the phone.
//
// Adding a product at a counter is done fast and one-handed, so something is
// always missed — the brand, the category, a price typed a digit short.
// Until now the only cure was to walk to the PC, which in practice meant the
// mistake stayed. This is the same set of fields the Add screen collects,
// opened on what the product currently holds.
//
// Every field the form shows is SENT on every save, because
// private.update_catalog_item assigns its arguments rather than merging
// them: a null brand, category or image_url clears that column. That is why
// the screen refuses to open on a failed load — a form that never read the
// current values would blank them on save.
//
// It writes through exactly the calls the portal's own edit uses, in the
// portal's order (lib/supabase/admin.ts): update_catalog_item for the
// catalog row, set_variant_cost for the buy rate, a direct products.update
// for the description — which update_catalog_item predates and does not
// carry — and set_product_status for whether shoppers can see it. Each is
// sent only when its value actually changed, so editing one field cannot
// quietly rewrite another, and each is flagged once it lands so a retry
// after a partial failure finishes the rest instead of repeating it.
//
// Stock is deliberately absent: it has its own screen, its own reasons and
// its own audit trail (stock_adjust.dart), and a shelf count is not a
// catalog edit.

import 'dart:async';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:image_picker/image_picker.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'add_product_screen.dart'
    show
        CategoryOption,
        productGroupOptions,
        productUnitOptions,
        uploadProductImage;
import 'brand.dart';
import 'catalog_row.dart';
import 'listing_assistant.dart';
import 'logic.dart';
import 'vendor_link.dart';

/// Menu value for "New brand", chosen so no real brand can collide.
const _newBrandSentinel = '\u0000new-brand';

/// Opens the editor for [row]. Returns the corrected row when something was
/// saved, so the caller shows what the database now holds rather than what
/// it held when the page opened. Null when nothing changed.
Future<VariantRow?> showEditProduct(BuildContext context, VariantRow row) {
  return Navigator.of(context).push<VariantRow>(
    MaterialPageRoute(builder: (_) => EditProductScreen(row: row)),
  );
}

class EditProductScreen extends StatefulWidget {
  const EditProductScreen({super.key, required this.row});

  final VariantRow row;

  @override
  State<EditProductScreen> createState() => _EditProductScreenState();
}

class _EditProductScreenState extends State<EditProductScreen> {
  late final TextEditingController _name = TextEditingController(
    text: widget.row.productName,
  );
  late final TextEditingController _variant = TextEditingController(
    text: widget.row.variantName,
  );
  late final TextEditingController _sellPrice = TextEditingController(
    text: _plain(widget.row.price),
  );
  late final TextEditingController _buyPrice = TextEditingController(
    text: widget.row.unitCost > 0 ? _plain(widget.row.unitCost) : '',
  );
  late final TextEditingController _reorder = TextEditingController(
    text: _plain(widget.row.reorderPoint),
  );
  final TextEditingController _compareAt = TextEditingController();
  final TextEditingController _description = TextEditingController();
  final TextEditingController _newBrand = TextEditingController();

  final ImagePicker _picker = ImagePicker();
  XFile? _photo;

  /// The uploaded photo's public URL, cached so a retry after a failed save
  /// does not write a second orphan object into the bucket.
  String? _uploadedImageUrl;

  late String _unit = widget.row.unitName;
  List<CategoryOption> _categories = const [];
  String? _categoryId;

  /// True when the product sits in a category that has since been switched
  /// off. The picker lists only ACTIVE categories, so such an id had no item
  /// to select and the dropdown fell back to "No category" — saving then
  /// sent null, which update_catalog_item ASSIGNS, quietly dropping the
  /// product out of storefront category browsing. It is now shown as itself
  /// and the save refuses until a live category is chosen, because the RPC
  /// rejects an inactive one outright.
  String? _retiredCategoryId;
  String _retiredCategoryName = '';

  /// The block applies only while the retired category is the one selected.
  bool get _categoryRetired =>
      _retiredCategoryId != null && _categoryId == _retiredCategoryId;
  List<String> _brands = const [];
  String? _brand;
  bool _newBrandMode = false;
  String? _group;

  /// Who supplies this variant. Loaded from supplier_products, which keys
  /// the link per variant — so this screen, which edits exactly one, can
  /// both show and change it.
  List<VendorOption> _vendors = const [];
  String? _vendorId;
  String? _originalVendorId;

  /// Whether the vendor link has been read at all. Until it has, the save
  /// leaves supplier_products alone entirely — writing from a picker that
  /// never learned the current value would clear a vendor nobody touched.
  bool _vendorsLoaded = false;
  bool _vendorsFailed = false;

  late bool _published = !widget.row.hidden;

  /// What the slower half of the product held when this screen opened, so
  /// each write can be compared against it: saving a price must not also
  /// re-send a description nobody touched.
  String _originalDescription = '';

  bool _loading = true;
  bool _saving = false;
  String? _loadFailed;
  String? _error;

  /// Set as each write lands. These record what HAS happened, so leaving
  /// the screen can hand back an accurate row — they deliberately do not
  /// make a retry skip anything.
  ///
  /// Skipping was the first design and it was wrong: a staffer whose save
  /// failed part way would fix the offending field, tap Save again, and the
  /// catalog step would be skipped as "already done" — so the correction
  /// they had just made was never sent, while the screen reported success.
  /// Every call here is a plain assignment (update_catalog_item,
  /// set_variant_cost and set_product_status all just set columns), so
  /// re-sending is free of side effects and always sends what is on screen.
  /// The product this edit now belongs to. It starts as the row's own
  /// product, but update_catalog_item can MOVE the variant: renaming a
  /// variant that has siblings splits it out into a NEW product carrying the
  /// new name (20260806000900_split_variant_on_rename.sql), and the follow-up
  /// writes must land on that one, not on the siblings left behind.
  late String _productId = widget.row.productId;

  bool _catalogSaved = false;
  bool _costSaved = false;
  bool _descriptionSaved = false;

  /// The assistant's last draft; its search fields are saved with the
  /// description, as the portal's setProductListing sends them together.
  ListingDraft? _draft;
  bool _drafting = false;
  bool _statusSaved = false;
  bool _vendorSaved = false;

  /// Whole numbers read as integers: a reorder point of 10 must not open as
  /// "10.0", nor a price of 520 as "520.0".
  static String _plain(num value) =>
      value == value.roundToDouble() ? '${value.round()}' : '$value';

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  @override
  void dispose() {
    _name.dispose();
    _variant.dispose();
    _sellPrice.dispose();
    _buyPrice.dispose();
    _reorder.dispose();
    _compareAt.dispose();
    _description.dispose();
    _newBrand.dispose();
    super.dispose();
  }

  /// The fields the list row does not carry, plus the pickers.
  ///
  /// A failure here is fatal to editing rather than cosmetic: update_catalog_item
  /// replaces every column it is given, so saving a form that never read the
  /// current brand or category would blank them. The screen offers a retry
  /// instead of a half-filled form.
  Future<void> _load() async {
    final client = Supabase.instance.client;
    setState(() {
      _loading = true;
      _loadFailed = null;
    });
    try {
      final results = await Future.wait<dynamic>([
        client
            .from('products')
            .select('brand, description, category_id, product_group')
            .eq('id', widget.row.productId)
            .maybeSingle(),
        client
            .from('product_variants')
            .select('compare_at_price')
            .eq('id', widget.row.variantId)
            .maybeSingle(),
        client
            .from('categories')
            .select('id, name, is_active')
            .order('sort_order', ascending: true)
            .order('id', ascending: true),
        client
            .from('products')
            .select('brand')
            .not('brand', 'is', null)
            .range(0, 9999),
      ]);
      if (!mounted) return;
      final product = results[0] as Map<String, dynamic>?;
      final variant = results[1] as Map<String, dynamic>?;
      final categoryRows = (results[2] as List).cast<Map<String, dynamic>>();
      final brandRows = (results[3] as List).cast<Map<String, dynamic>>();

      // Every category is fetched, active or not, so the one this product
      // already points at can always be represented; only the active ones
      // are offered as choices.
      final categories = <CategoryOption>[];
      final retiredNames = <String, String>{};
      for (final row in categoryRows) {
        final id = '${row['id'] ?? ''}';
        final name = '${row['name'] ?? ''}'.trim();
        if (id.isEmpty || name.isEmpty) continue;
        if (row['is_active'] == true) {
          categories.add(CategoryOption(id, name));
        } else {
          retiredNames[id] = name;
        }
      }
      final brandNames = <String>{};
      for (final row in brandRows) {
        final value = '${row['brand'] ?? ''}'.trim();
        if (value.isNotEmpty) brandNames.add(value);
      }
      final sortedBrands = brandNames.toList()
        ..sort((a, b) => a.toLowerCase().compareTo(b.toLowerCase()));

      final description = '${product?['description'] ?? ''}'.trim();
      final rawCompare = variant?['compare_at_price'];
      final compareAt = rawCompare == null ? null : asNum(rawCompare);
      final brandValue = '${product?['brand'] ?? ''}'.trim();
      final categoryId = '${product?['category_id'] ?? ''}';
      final group = '${product?['product_group'] ?? ''}'.trim();

      setState(() {
        _categories = categories;
        _brands = sortedBrands;
        _description.text = description;
        _originalDescription = description;
        _compareAt.text = compareAt == null ? '' : _plain(compareAt);
        _brand = brandValue.isEmpty ? null : brandValue;
        _categoryId = (categoryId.isEmpty || categoryId == 'null')
            ? null
            : categoryId;
        _retiredCategoryId = retiredNames.containsKey(_categoryId)
            ? _categoryId
            : null;
        _retiredCategoryName = retiredNames[_categoryId] ?? '';
        _group = productGroupOptions.contains(group) ? group : null;
        _loading = false;
      });
    } catch (_) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _loadFailed =
            'Could not load this product. Check the connection and try again.';
      });
      return;
    }
    unawaited(_loadVendors());
  }

  /// Vendors load on their own, and their failure is NOT fatal.
  ///
  /// The rest of the form must be read before it can be saved, because
  /// update_catalog_item assigns every column it is given. The vendor link
  /// is a separate row in a separate table: not knowing it costs nothing on
  /// save, so a supplier_products hiccup must not take the whole editor down
  /// with it. The picker says so and offers a retry instead.
  Future<void> _loadVendors() async {
    final client = Supabase.instance.client;
    try {
      final vendors = await loadVendors(client);
      final vendorId = await loadVariantVendorId(client, widget.row.variantId);
      if (!mounted) return;
      setState(() {
        _vendors = vendors;
        // The current link is kept even when that vendor has since been
        // switched off: loadVendors returns inactive ones too, precisely so
        // the selection stays representable instead of silently reading as
        // "No vendor" and being deleted on the next save.
        _vendorId = vendorId;
        _originalVendorId = vendorId;
        _vendorsFailed = false;
        _vendorsLoaded = true;
      });
    } catch (_) {
      if (mounted) setState(() => _vendorsFailed = true);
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
        // A different photo must not reuse the previous upload.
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

  Future<void> _save() async {
    final name = _name.text.trim();
    final variantName = _variant.text.trim();
    final price = num.tryParse(_sellPrice.text.trim());
    final buyText = _buyPrice.text.trim();
    final buy = buyText.isEmpty ? null : num.tryParse(buyText);

    /// Blank keeps the rate the product already carries, exactly as the
    /// portal's variant edit reads it.
    final effectiveBuy = buy ?? widget.row.unitCost;
    final reorderText = _reorder.text.trim();
    final reorder = reorderText.isEmpty ? null : num.tryParse(reorderText);
    final compareText = _compareAt.text.trim();
    final compareAt = compareText.isEmpty ? null : num.tryParse(compareText);
    final brandText = (_newBrandMode ? _newBrand.text.trim() : (_brand ?? ''))
        .trim();
    final description = _description.text.trim();

    // The same rules the Add screen enforces, phrased the same way, so the
    // two screens speak with one voice.
    String? problem;
    if (name.isEmpty) {
      problem = 'Product name is required.';
    } else if (variantName.isEmpty) {
      // The RPC refuses a blank variant name outright; caught here so the
      // shop floor never meets the raw database error.
      problem = 'Variant is required — use "Default" if there is only one.';
    } else if (price == null || price < 0) {
      problem = 'Enter a valid price.';
    } else if (buyText.isNotEmpty && (buy == null || buy < 0)) {
      problem = 'Buy price cannot be negative.';
    } else if (compareText.isNotEmpty && compareAt == null) {
      problem = 'Enter a valid was-price.';
    } else if (compareAt != null && compareAt < price) {
      problem = 'The was-price cannot be below the sell price.';
    } else if (reorderText.isNotEmpty && (reorder == null || reorder < 0)) {
      problem = 'Reorder point cannot be negative.';
    } else if (_categoryRetired) {
      // update_catalog_item raises 23503 for a category that is not active,
      // so this cannot be saved as it stands — and silently sending null
      // instead would drop the product out of category browsing without
      // anyone deciding to.
      problem =
          'The category "$_retiredCategoryName" is switched off. '
          'Choose a category that is still in use.';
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
      final photo = _photo;
      if (photo != null) {
        _uploadedImageUrl ??= await uploadProductImage(client, photo);
      }
      /* The current URL is re-sent when no new photo was chosen. This is
         NOT a no-op: private.update_catalog_item assigns
         `image_url = nullif(btrim(coalesce(p_image_url, '')), '')`, so a
         null CLEARS the column — editing a price without touching the
         picture would have deleted the picture, on the storefront as well
         as here. The same goes for brand and category_id, which the form
         loads precisely so it can send them back unchanged. */
      final imageUrl =
          _uploadedImageUrl ??
          (widget.row.imageUrl.isEmpty ? null : widget.row.imageUrl);

      {
        final result = await client.rpc<dynamic>(
          'update_catalog_item',
          params: {
            'variant_id': widget.row.variantId,
            'product_name': name,
            'variant_name': variantName,
            'unit_name': _unit,
            'price': price,
            'compare_at_price': compareAt,
            'brand': brandText.isEmpty ? null : brandText,
            'category_id': _categoryId,
            'image_url': imageUrl,
            'reorder_point': reorder,
            // Carried by the RPC since 20260806000100, and ASSIGNED like
            // every other argument: leaving it out set product_group to
            // null, so each save from the phone silently dropped the product
            // out of its stock group. This is why the group is no longer
            // written separately.
            'product_group': _group,
          },
        );
        // A rename can have MOVED the variant to a new product; everything
        // below has to follow it there.
        final resultRow = result is Map ? result : const {};
        final movedTo = '${resultRow['product_id'] ?? ''}';
        if (movedTo.isNotEmpty) _productId = movedTo;
        _catalogSaved = true;
      }

      // Only when it actually moved: set_variant_cost rewrites the weighted
      // average, and re-sending the figure already on screen would restate a
      // cost nobody changed.
      if (buy != null && buy > 0 && buy != widget.row.unitCost) {
        await client.rpc<dynamic>(
          'set_variant_cost',
          params: {'variant_id': widget.row.variantId, 'unit_cost': buy},
        );
        _costSaved = true;
      }

      final draft = _draft;
      if (description != _originalDescription || draft != null) {
        // update_catalog_item predates the description column and does not
        // carry it; the portal writes it separately for the same reason.
        // A draft's search fields go with it, as setProductListing sends
        // them together; without a draft only the description moves.
        await client
            .from('products')
            .update({
              'description': description.isEmpty ? null : description,
              if (draft != null) ...{
                'seo_title': draft.seoTitle.isEmpty ? null : draft.seoTitle,
                'seo_description': draft.seoDescription.isEmpty
                    ? null
                    : draft.seoDescription,
                'tags': draft.tags.take(20).toList(),
              },
            })
            .eq('id', _productId);
        _descriptionSaved = true;
      }

      /* The vendor link, mirroring the portal's variant edit: a chosen
         vendor is upserted and preferred, and clearing the picker deletes
         every link for the variant. Only when it actually moved — an
         unconditional re-link would rewrite last_cost on a product whose
         vendor nobody touched. */
      if (_vendorsLoaded) {
        try {
          await _saveVendor(client, effectiveBuy);
        } catch (error) {
          // Named for what it is: the catalog fields have already landed by
          // now, so a generic "could not change products" would send the
          // staffer looking in the wrong place.
          throw Exception(describeVendorFailure(error));
        }
      }

      // widget.row.hidden is the state on entry, so this fires only when the
      // switch was actually moved.

      if (_published == widget.row.hidden) {
        await client.rpc<dynamic>(
          'set_product_status',
          params: {
            'product_id': _productId,
            'status': _published ? 'active' : 'draft',
          },
        );
        _statusSaved = true;
      }

      if (!mounted) return;
      Navigator.of(context).pop(
        widget.row.refreshed(
          // May differ from the row we opened: a rename can have split this
          // variant onto a new product.
          productId: _productId,
          productName: name,
          variantName: variantName,
          unitName: _unit,
          price: price,
          // Only when it was actually written: set_variant_cost is skipped
          // for a zero or unchanged rate, and reporting the typed figure
          // back would put a cost on the list that the database never took.
          unitCost: _costSaved ? buy : widget.row.unitCost,
          reorderPoint: reorder ?? widget.row.reorderPoint,
          imageUrl: imageUrl,
          hidden: !_published,
        ),
      );
    } catch (error) {
      if (!mounted) return;
      setState(() {
        _saving = false;
        _error = _describe(error);
      });
    }
  }

  /// The vendor half of a save, mirroring the portal's variant edit.
  ///
  /// Linked whenever a vendor is chosen, not only when the vendor CHANGED:
  /// last_cost is what purchasing prices a reorder from, so a buy rate
  /// corrected without touching the vendor has to reach the link too. The
  /// cost passed is the effective one — a blank Buy rate means "leave it as
  /// it is", and passing null would write last_cost = 0 through
  /// vendor_link's `unitCost ?? 0` and price the next reorder at nothing.
  Future<void> _saveVendor(SupabaseClient client, num effectiveBuy) async {
    final vendorId = _vendorId;
    if (vendorId != null) {
      await linkVariantToVendor(
        client,
        variantId: widget.row.variantId,
        vendorId: vendorId,
        unitCost: effectiveBuy > 0 ? effectiveBuy : null,
      );
      _vendorSaved = true;
    } else if (_originalVendorId != null) {
      await unlinkVariantVendors(client, widget.row.variantId);
      _vendorSaved = true;
    }
    _originalVendorId = vendorId;
  }

  /// Database refusals this form can actually provoke, in words a counter
  /// can act on. Anything else keeps the server's own message — inventing
  /// friendlier text for an unknown failure would only hide it.
  String _describe(Object error) {
    if (error is PostgrestException) {
      if (error.code == '42501') {
        return 'A manager or administrator account is required to change '
            'products.';
      }
      final detail = '${error.message} ${error.details ?? ''}'.toLowerCase();
      if (detail.contains('unit')) {
        // 20260806001600 locks a variant's unit once it has been ordered.
        return 'This product has already been ordered in '
            '${unitLabel(widget.row.unitName)}, so its unit cannot change.';
      }
      return error.message;
    }
    if (error is StorageException) return error.message;
    return '$error'.replaceFirst('Exception: ', '');
  }

  bool get _anySaved =>
      _catalogSaved ||
      _costSaved ||
      _descriptionSaved ||
      _statusSaved ||
      _vendorSaved;

  /// The row as far as the writes that DID land have taken it, for the case
  /// where a save failed part way and the staffer backs out rather than
  /// retrying. Only the catalog fields are reflected: the rest live in the
  /// half of the page the caller refetches anyway.
  VariantRow? _partiallySaved() {
    if (!_anySaved) return null;
    if (!_catalogSaved) return widget.row;
    final price = num.tryParse(_sellPrice.text.trim());
    final reorder = num.tryParse(_reorder.text.trim());
    final buy = num.tryParse(_buyPrice.text.trim());
    return widget.row.refreshed(
      productId: _productId,
      productName: _name.text.trim(),
      variantName: _variant.text.trim(),
      unitName: _unit,
      price: price,
      unitCost: _costSaved ? buy : null,
      reorderPoint: reorder,
      imageUrl: _uploadedImageUrl,
      hidden: _statusSaved ? !_published : null,
    );
  }

  @override
  Widget build(BuildContext context) {
    /* Two reasons this cannot be a plain back. A write in flight must not be
       walked away from — the catalog row may have landed while the buy rate
       has not, and only this screen knows which steps are left. And once ANY
       step has landed, leaving has to hand the corrected row back, or the
       page behind would go on showing the price that was just changed and
       invite the same edit again. */
    return PopScope(
      canPop: !_saving && !_anySaved,
      onPopInvokedWithResult: (didPop, result) {
        if (didPop || !mounted) return;
        // A write in flight refuses the back outright — popping here would
        // defeat the guard AND, because this callback also runs for the
        // system gesture, could take the product page down with it. Only a
        // finished-but-unreported edit pops, and it pops with its result.
        if (_saving) return;
        Navigator.of(context).pop(_partiallySaved());
      },
      child: Scaffold(
        backgroundColor: Colors.black,
        appBar: AppBar(
          backgroundColor: Colors.black,
          foregroundColor: kPrimaryText,
          title: const Text('Edit product'),
        ),
        body: SafeArea(child: _body()),
      ),
    );
  }

  Widget _body() {
    if (_loading) {
      return const Center(child: CircularProgressIndicator(color: adhelRed));
    }
    final failed = _loadFailed;
    if (failed != null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 32),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                failed,
                textAlign: TextAlign.center,
                style: const TextStyle(color: kLabelText, fontSize: 15),
              ),
              const SizedBox(height: 16),
              OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: kPrimaryText,
                  side: const BorderSide(color: kHairline),
                  minimumSize: const Size(120, 48),
                ),
                onPressed: () => unawaited(_load()),
                child: const Text('Retry'),
              ),
            ],
          ),
        ),
      );
    }
    return SingleChildScrollView(
      padding: EdgeInsets.fromLTRB(
        16,
        14,
        16,
        24 + MediaQuery.viewInsetsOf(context).bottom,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          _photoRow(),
          const SizedBox(height: 16),
          _field(_name, 'Product name'),
          const SizedBox(height: 12),
          _field(_variant, 'Variant (size or pack)'),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(child: _field(_sellPrice, 'Sell price', number: true)),
              const SizedBox(width: 12),
              Expanded(child: _unitPicker()),
            ],
          ),
          const SizedBox(height: 12),
          Row(
            children: [
              Expanded(child: _field(_buyPrice, 'Buy rate', number: true)),
              const SizedBox(width: 12),
              Expanded(child: _field(_compareAt, 'Was price', number: true)),
            ],
          ),
          const SizedBox(height: 12),
          _field(_reorder, 'Reorder point', number: true),
          const SizedBox(height: 12),
          _brandPicker(),
          const SizedBox(height: 12),
          _vendorPicker(),
          const SizedBox(height: 12),
          _categoryPicker(),
          const SizedBox(height: 12),
          _groupPicker(),
          const SizedBox(height: 12),
          _descriptionField(),
          const SizedBox(height: 14),
          _publishedSwitch(),
          if (_error != null) ...[
            const SizedBox(height: 14),
            Text(
              _error!,
              style: const TextStyle(color: adhelRedText, fontSize: 13),
            ),
          ],
          const SizedBox(height: 18),
          SizedBox(
            height: 48,
            child: FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: adhelRed,
                foregroundColor: Colors.white,
                disabledBackgroundColor: adhelRed.withValues(alpha: 0.35),
              ),
              onPressed: _saving ? null : () => unawaited(_save()),
              child: _saving
                  ? const SizedBox(
                      width: 18,
                      height: 18,
                      child: CircularProgressIndicator(
                        strokeWidth: 2,
                        color: Colors.white,
                      ),
                    )
                  : const Text(
                      'Save changes',
                      style: TextStyle(
                        fontSize: 15,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
            ),
          ),
        ],
      ),
    );
  }

  Widget _photoRow() {
    final photo = _photo;
    final pixels = (84 * MediaQuery.devicePixelRatioOf(context)).round();
    return Row(
      children: [
        ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: SizedBox(
            width: 84,
            height: 84,
            child: photo != null
                ? Image.file(
                    File(photo.path),
                    fit: BoxFit.cover,
                    cacheWidth: pixels,
                  )
                : widget.row.imageUrl.isEmpty
                ? ColoredBox(
                    color: adhelRed.withValues(alpha: 0.18),
                    child: Center(
                      child: Text(
                        initialOf(widget.row.productName),
                        style: const TextStyle(
                          color: kPrimaryText,
                          fontSize: 24,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                  )
                : Image.network(
                    widget.row.imageUrl,
                    fit: BoxFit.cover,
                    cacheWidth: pixels,
                    errorBuilder: (context, error, stack) =>
                        ColoredBox(color: adhelRed.withValues(alpha: 0.18)),
                  ),
          ),
        ),
        const SizedBox(width: 12),
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Wrap(
                spacing: 8,
                children: [
                  OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: kPrimaryText,
                      side: const BorderSide(color: kHairline),
                    ),
                    onPressed: _saving
                        ? null
                        : () => unawaited(_pickPhoto(ImageSource.camera)),
                    icon: const Icon(Icons.photo_camera_outlined, size: 17),
                    label: const Text('Camera'),
                  ),
                  OutlinedButton.icon(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: kPrimaryText,
                      side: const BorderSide(color: kHairline),
                    ),
                    onPressed: _saving
                        ? null
                        : () => unawaited(_pickPhoto(ImageSource.gallery)),
                    icon: const Icon(Icons.photo_library_outlined, size: 17),
                    label: const Text('Gallery'),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                photo == null
                    ? 'Leave it to keep the current picture.'
                    : 'New picture ready to save.',
                style: const TextStyle(color: kMutedText, fontSize: 11.5),
              ),
            ],
          ),
        ),
      ],
    );
  }

  /// "Rewrite with AI": the portal's listing assistant, fed what the form
  /// holds. Fills the description field only; Save is still what saves.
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
        SnackBar(
          content: Text(
            'Draft written from ${draft.how}. Read it over before saving.',
          ),
        ),
      );
    } catch (error) {
      if (!mounted) return;
      setState(() => _error = '$error'.replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _drafting = false);
    }
  }

  /// The description field with the assistant's button beneath it.
  Widget _descriptionField() {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        _field(_description, 'Description', lines: 3),
        const SizedBox(height: 8),
        Align(
          alignment: Alignment.centerRight,
          child: OutlinedButton.icon(
            style: OutlinedButton.styleFrom(
              foregroundColor: kPrimaryText,
              side: const BorderSide(color: kHairline),
              visualDensity: VisualDensity.compact,
            ),
            onPressed: (_saving || _drafting)
                ? null
                : () => unawaited(_rewriteWithAi()),
            icon: _drafting
                ? const SizedBox(
                    width: 14,
                    height: 14,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: kPrimaryText,
                    ),
                  )
                : const Icon(Icons.auto_awesome, size: 16),
            label: Text(_drafting ? 'Writing…' : 'Rewrite with AI'),
          ),
        ),
      ],
    );
  }

  Widget _field(
    TextEditingController controller,
    String label, {
    bool number = false,
    int lines = 1,
  }) {
    return TextField(
      controller: controller,
      enabled: !_saving,
      maxLines: lines,
      keyboardType: number
          ? const TextInputType.numberWithOptions(decimal: true)
          : TextInputType.text,
      textCapitalization: number
          ? TextCapitalization.none
          : TextCapitalization.sentences,
      style: const TextStyle(color: kPrimaryText, fontSize: 15),
      decoration: InputDecoration(
        labelText: label,
        labelStyle: const TextStyle(color: kLabelText),
        enabledBorder: const OutlineInputBorder(
          borderSide: BorderSide(color: kHairline),
        ),
        focusedBorder: const OutlineInputBorder(
          borderSide: BorderSide(color: adhelRed),
        ),
      ),
    );
  }

  Widget _dropdown({
    required String label,
    required String? value,
    required List<DropdownMenuItem<String>> items,
    required ValueChanged<String?>? onChanged,
  }) {
    return InputDecorator(
      decoration: InputDecoration(
        labelText: label,
        labelStyle: const TextStyle(color: kLabelText),
        enabledBorder: const OutlineInputBorder(
          borderSide: BorderSide(color: kHairline),
        ),
        focusedBorder: const OutlineInputBorder(
          borderSide: BorderSide(color: adhelRed),
        ),
      ),
      child: DropdownButtonHideUnderline(
        child: DropdownButton<String>(
          value: value,
          isExpanded: true,
          // Without this the selected value is boxed at the 48dp minimum
          // interactive height, and a long category or brand name soft-wraps
          // and has its second line clipped. Null lets it size to content.
          itemHeight: null,
          dropdownColor: const Color(0xFF1F1F1F),
          style: const TextStyle(color: kPrimaryText, fontSize: 15),
          onChanged: _saving ? null : onChanged,
          items: items,
        ),
      ),
    );
  }

  Widget _unitPicker() => _dropdown(
    label: 'Unit',
    value: productUnitOptions.contains(_unit) ? _unit : null,
    items: [
      for (final unit in productUnitOptions)
        DropdownMenuItem(value: unit, child: Text(unitLabel(unit))),
    ],
    onChanged: (next) => setState(() => _unit = next ?? _unit),
  );

  Widget _brandPicker() {
    if (_newBrandMode) {
      return Row(
        children: [
          Expanded(child: _field(_newBrand, 'New brand')),
          IconButton(
            tooltip: 'Pick an existing brand',
            onPressed: _saving
                ? null
                : () => setState(() => _newBrandMode = false),
            icon: const Icon(Icons.close, color: kLabelText),
          ),
        ],
      );
    }
    return _dropdown(
      label: 'Brand',
      value: _brands.contains(_brand) ? _brand : null,
      items: [
        const DropdownMenuItem(value: null, child: Text('No brand')),
        for (final name in _brands)
          DropdownMenuItem(value: name, child: Text(name)),
        const DropdownMenuItem(
          value: _newBrandSentinel,
          child: Text('New brand…'),
        ),
      ],
      onChanged: (next) => setState(() {
        if (next == _newBrandSentinel) {
          _newBrandMode = true;
          _newBrand.text = _brand ?? '';
        } else {
          _brand = next;
        }
      }),
    );
  }

  /// Existing vendors only. Creating one wants an address, payment terms
  /// and a contact — a PC job — while this is the counter naming a supplier
  /// it already buys from.
  Widget _vendorPicker() {
    if (_vendorsFailed) {
      // Says why it is empty and offers a way back, rather than showing a
      // picker that would clear a vendor it never managed to read.
      return Row(
        children: [
          const Expanded(
            child: Text(
              'The vendor could not be loaded, so it is left untouched by '
              'this save.',
              style: TextStyle(color: Colors.amber, fontSize: 12),
            ),
          ),
          TextButton(
            onPressed: _saving ? null : () => unawaited(_loadVendors()),
            child: const Text('Retry'),
          ),
        ],
      );
    }
    return _dropdown(
      label: _vendorsLoaded ? 'Vendor' : 'Vendor (loading…)',
      value: _vendors.any((vendor) => vendor.id == _vendorId)
          ? _vendorId
          : null,
      items: [
        const DropdownMenuItem(value: null, child: Text('No vendor')),
        for (final vendor in _vendors)
          DropdownMenuItem(value: vendor.id, child: Text(vendor.label)),
      ],
      onChanged: _vendorsLoaded
          ? (next) => setState(() => _vendorId = next)
          : null,
    );
  }

  Widget _categoryPicker() => _dropdown(
    label: 'Category',
    value:
        _categories.any((option) => option.id == _categoryId) ||
            _categoryRetired
        ? _categoryId
        : null,
    items: [
      const DropdownMenuItem(value: null, child: Text('No category')),
      for (final option in _categories)
        DropdownMenuItem(value: option.id, child: Text(option.name)),
      // The retired one is listed so the dropdown has an item matching its
      // value — a DropdownButton whose value is absent from its items
      // asserts and red-screens — and so the reader can see what the
      // product is actually filed under.
      // Listed whenever one exists, not only while selected: a
      // DropdownButton whose value is absent from its items asserts and
      // red-screens, and leaving the entry in place also lets the reader
      // see what the product is currently filed under.
      if (_retiredCategoryId != null)
        DropdownMenuItem(
          value: _retiredCategoryId,
          child: Text('$_retiredCategoryName (switched off)'),
        ),
    ],
    onChanged: (next) => setState(() => _categoryId = next),
  );

  Widget _groupPicker() => _dropdown(
    label: 'Stock group',
    value: productGroupOptions.contains(_group) ? _group : null,
    items: [
      const DropdownMenuItem(value: null, child: Text('Ungrouped')),
      for (final group in productGroupOptions)
        DropdownMenuItem(value: group, child: Text(group)),
    ],
    onChanged: (next) => setState(() => _group = next),
  );

  Widget _publishedSwitch() {
    /* A Material, not a decorated Container. ListTile asserts that no opaque
       DecoratedBox sits between it and its Material — it has nowhere to paint
       its ink otherwise — and SwitchListTile always supplies an onTap, so
       this tripped that assert on every build of the screen in a debug
       build. Same fill, same radius, and the switch gets its ink surface. */
    return Material(
      color: kCardFill,
      borderRadius: BorderRadius.circular(12),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 4),
        child: SwitchListTile(
          contentPadding: EdgeInsets.zero,
          value: _published,
          activeThumbColor: adhelRed,
          onChanged: _saving
              ? null
              : (next) => setState(() => _published = next),
          title: const Text(
            'Show in the shop',
            style: TextStyle(color: kPrimaryText, fontSize: 14.5),
          ),
          subtitle: Text(
            _published
                ? 'Shoppers can find and buy it.'
                : 'Hidden from the storefront; still sellable at the counter.',
            style: const TextStyle(color: kMutedText, fontSize: 11.5),
          ),
        ),
      ),
    );
  }
}
