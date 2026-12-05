// Which vendor supplies a product.
//
// The link lives in `supplier_products`, keyed on (supplier_id, variant_id) —
// per VARIANT, not per product. That is worth stating plainly, because it is
// why the web portal offers a vendor on Add product and on Edit VARIANT but
// hides it on Edit product: a product's variants can come from different
// vendors, so "the product's vendor" is not a question with one answer. Both
// phone screens here work on a single variant, so both can ask it honestly.
//
// Every call mirrors linkVariantToSupplier / unlinkVariantSuppliers in the
// web's lib/supabase/admin.ts, including the part that is easy to miss:
// choosing a vendor also steps every OTHER vendor for that variant down from
// preferred, so purchasing never sees two preferred suppliers for one line.

import 'package:supabase_flutter/supabase_flutter.dart';

/// One vendor as the picker needs it.
class VendorOption {
  const VendorOption({
    required this.id,
    required this.name,
    required this.isActive,
  });

  final String id;
  final String name;
  final bool isActive;

  /// What the menu shows. An inactive vendor says so rather than looking
  /// like any other choice.
  String get label => isActive ? name : '$name (inactive)';
}

/// Every vendor, active or not.
///
/// Deliberately not filtered to active: a product already linked to a vendor
/// that was later switched off still has to be representable in the picker.
/// A dropdown whose value is missing from its items throws, and quietly
/// falling back to "No vendor" would drop the link on the next save — the
/// same trap the category picker fell into.
Future<List<VendorOption>> loadVendors(SupabaseClient client) async {
  final rows = await client
      .from('suppliers')
      .select('id, name, is_active')
      .order('name', ascending: true);
  final vendors = <VendorOption>[];
  for (final row in rows) {
    final id = '${row['id'] ?? ''}';
    final name = '${row['name'] ?? ''}'.trim();
    if (id.isEmpty || name.isEmpty) continue;
    vendors.add(
      VendorOption(id: id, name: name, isActive: row['is_active'] == true),
    );
  }
  return vendors;
}

/// The vendor currently supplying this variant, or null when none is linked.
///
/// Ordered, not scanned. A preferred link wins; ties break on id — the same
/// rule the portal applies when it builds its own vendor-per-variant index
/// (lib/supabase/admin.ts: rows loaded `.order("id")`, then a stable sort on
/// is_preferred descending, first one wins).
///
/// The two must agree, because a variant CAN hold several links with none of
/// them preferred: the purchase-order trigger inserts one row per ordered
/// line (20260803000210_supplier_catalog_sync.sql) and never sets the flag,
/// which defaults false. Reading such a variant without an ORDER BY takes
/// whatever row Postgres happened to return, so the phone could name one
/// vendor, the PC another, and the phone a third after the next write moved
/// a tuple.
Future<String?> loadVariantVendorId(
  SupabaseClient client,
  String variantId,
) async {
  final rows = await client
      .from('supplier_products')
      .select('supplier_id')
      .eq('variant_id', variantId)
      .order('is_preferred', ascending: false)
      .order('id', ascending: true)
      .limit(1);
  for (final row in rows) {
    final id = '${row['supplier_id'] ?? ''}';
    if (id.isNotEmpty) return id;
  }
  return null;
}

/// Records that [vendorId] supplies [variantId], and prefers them for it.
///
/// Upserted on the table's own unique key so saving the same product twice is
/// not an error, and every other vendor for the variant steps down from
/// preferred — exactly what admin.ts does.
Future<void> linkVariantToVendor(
  SupabaseClient client, {
  required String variantId,
  required String vendorId,
  num? unitCost,
}) async {
  await client.from('supplier_products').upsert({
    'supplier_id': vendorId,
    'variant_id': variantId,
    'last_cost': unitCost ?? 0,
    'is_preferred': true,
  }, onConflict: 'supplier_id,variant_id');
  await client
      .from('supplier_products')
      .update({'is_preferred': false})
      .eq('variant_id', variantId)
      .neq('supplier_id', vendorId);
}

/// Removes every vendor link for a variant — the "No vendor" choice.
Future<void> unlinkVariantVendors(
  SupabaseClient client,
  String variantId,
) async {
  await client.from('supplier_products').delete().eq('variant_id', variantId);
}

/// Turns a vendor-link refusal into words a counter can act on.
String describeVendorFailure(Object error) {
  if (error is PostgrestException) {
    if (error.code == '42501') {
      return 'A manager or administrator account is required to set the '
          'vendor.';
    }
    return error.message;
  }
  return 'The vendor was not saved — check the connection and try again.';
}
