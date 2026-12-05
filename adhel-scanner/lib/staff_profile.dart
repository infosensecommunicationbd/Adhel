// Who is signed in. The app went its whole life never reading `profiles`,
// which cost it two things: staff had no way to see (or prove) which
// account the phone was holding, and ANY Supabase account could sign in —
// a customer's included. The portal has always checked
// (requireActiveStaffProfile, app/staff-portal/page.tsx), the phone never
// did, so a shopper's account got the full staff UI and then a wall of
// permission errors from RLS with nothing explaining why.
//
// The row is read-only from a client: `profiles` grants SELECT only, and
// carries no update policy, so name and role are changed on the PC. This
// file reads it and says what it means; account_screen.dart shows it.

import 'package:supabase_flutter/supabase_flutter.dart';

/// The roles the staff portal admits (`staffRoles` in page.tsx). Kept in
/// step by hand — the app shares no bundle with the web.
const staffRoles = {'admin', 'manager', 'staff'};

/// Roles allowed to change stock and catalog rows. Mirrors the database's
/// own guard: every write RPC the phone can reach (`adjust_inventory`,
/// `create_catalog_item`, `set_variant_cost`) raises 42501 for anyone else,
/// so this only decides whether a button is offered, never whether the
/// write is safe — the database decides that.
const managerRoles = {'admin', 'manager'};

/// The signed-in staff account as the app needs it.
class StaffProfile {
  const StaffProfile({
    required this.id,
    required this.email,
    required this.fullName,
    required this.phone,
    required this.role,
    required this.isActive,
  });

  final String id;
  final String email;
  final String fullName;
  final String phone;
  final String role;
  final bool isActive;

  /// Whether this account may use the staff portal at all — the same test
  /// the web runs before it renders a single staff screen.
  bool get isStaff => isActive && staffRoles.contains(role);

  /// Whether to offer the catalog and stock controls.
  bool get canManage => isActive && managerRoles.contains(role);

  /// The name to greet, falling back to the email when the profile has no
  /// name yet — never a placeholder like "Staff".
  String get displayName => fullName.isNotEmpty ? fullName : email;

  /// Single letter for the avatar; '·' when there is nothing to take one
  /// from, because an empty circle reads as a failed image.
  String get initial {
    final source = displayName.trim();
    if (source.isEmpty) return '·';
    // By rune, not by code unit: a name starting outside the BMP would
    // otherwise render as half a character.
    return String.fromCharCode(source.runes.first).toUpperCase();
  }

  /// The portal's own wording (roleLabel in page.tsx), so one account does
  /// not read "admin" on the phone and "Administrator" on the PC.
  String get roleLabel => staffRoleLabel(role);
}

/// Display name for a role value. Unknown roles print as themselves rather
/// than as a guess — an account with a role this app has not heard of is
/// exactly when a staffer needs to see the raw word.
String staffRoleLabel(String role) {
  switch (role) {
    case 'admin':
      return 'Administrator';
    case 'manager':
      return 'Manager';
    case 'staff':
      return 'Staff';
    case 'customer':
      return 'Customer';
    default:
      return role.isEmpty ? 'No role' : role;
  }
}

/// Whether to offer the Restock button. `receive_stock` admits every staff
/// role (private.is_staff), so any active staff account qualifies.
///
/// A null profile means the lookup could not run — offline, or Supabase
/// down — never that the account was refused: a refused account never
/// reaches a screen with this button on it (see _StaffGate in main.dart).
/// The button is offered in that case for the same reason the gate lets
/// the session through: the RPC decides for real, and a clear refusal
/// later beats a shift spent unable to book a delivery over a dropped
/// connection.
bool canRestock(StaffProfile? profile) => profile == null || profile.isStaff;

/// Whether to offer the Adjust stock button. `adjust_inventory` requires an
/// admin or manager (private.has_any_role), one rung above Restock, so a
/// plain staff account sees Restock and not this. Null is handled as in
/// [canRestock].
bool canAdjustStock(StaffProfile? profile) =>
    profile == null || profile.canManage;

/// What a profile lookup concluded. [unreachable] is deliberately distinct
/// from [denied]: a phone that cannot reach Supabase must not be treated as
/// an intruder and thrown back to the login screen mid-shift.
enum StaffAccess { granted, denied, unreachable }

/// A profile lookup's outcome.
class StaffProfileResult {
  const StaffProfileResult(this.access, this.profile);

  final StaffAccess access;

  /// Null when the lookup could not run, or when the account has no row.
  final StaffProfile? profile;
}

/// Reads the signed-in account's profile row.
///
/// `profiles` is readable by its owner (profiles_read_self_or_staff), so
/// this works for a customer account too — which is the point: only by
/// reading the row can the app tell a customer they are not staff instead
/// of dropping them into a broken workspace.
Future<StaffProfileResult> loadStaffProfile(SupabaseClient client) async {
  final user = client.auth.currentUser;
  if (user == null) return const StaffProfileResult(StaffAccess.denied, null);
  try {
    final row = await client
        .from('profiles')
        .select('id, full_name, phone, role, is_active')
        .eq('id', user.id)
        .maybeSingle();
    if (row == null) {
      // Signed in, but no profile row — the account was never provisioned
      // for the shop. That is a definite "no", not a network problem.
      return const StaffProfileResult(StaffAccess.denied, null);
    }
    final profile = StaffProfile(
      id: '${row['id'] ?? user.id}',
      email: user.email ?? '',
      fullName: '${row['full_name'] ?? ''}'.trim(),
      phone: '${row['phone'] ?? ''}'.trim(),
      role: '${row['role'] ?? ''}'.trim(),
      isActive: row['is_active'] == true,
    );
    return StaffProfileResult(
      profile.isStaff ? StaffAccess.granted : StaffAccess.denied,
      profile,
    );
  } catch (_) {
    // Offline, or Supabase down. Saying "denied" here would sign a staffer
    // out of a working shift over a dropped connection; every write the
    // app makes is guarded by RLS anyway, so an optimistic pass costs
    // nothing but a clearer error later.
    return const StaffProfileResult(StaffAccess.unreachable, null);
  }
}
