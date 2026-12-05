// The Account page: who this phone is signed in as, what it can reach, what
// version it is running, and the two account actions a shop floor actually
// needs — change the password, sign out.
//
// It exists because none of that was answerable from the phone. The app
// never read `profiles`, so the only evidence of an identity was whatever
// the person remembered typing; the only version signal was the update
// banner, which says nothing when there is no update; and signing out was
// one unlabelled tap next to the torch, with no confirmation.
//
// Everything here is read from the database or the package, or it is not
// shown. The profile row is read-only from a client — `profiles` grants
// SELECT and carries no update policy — so name, phone and role are stated,
// not edited, and the page says where they are changed instead of offering
// a control that RLS would refuse.

import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';

import 'brand.dart';
import 'logic.dart';
import 'staff_profile.dart';
import 'update_check.dart';

class AccountScreen extends StatefulWidget {
  const AccountScreen({super.key, required this.portalOnline});

  /// The scanner screen's presence reading, passed in rather than joining a
  /// second presence channel just to draw one dot.
  final bool? portalOnline;

  @override
  State<AccountScreen> createState() => _AccountScreenState();
}

class _AccountScreenState extends State<AccountScreen> {
  StaffProfile? _profile;

  /// Distinguishes "this account is not staff" from "could not ask" — the
  /// page must never accuse an account because the wifi dropped. Null until
  /// the lookup answers: starting it at `unreachable` made the page open on
  /// a red "Shop database — Not reachable" before it had asked anything,
  /// and left that standing if the version lookup then threw.
  StaffAccess? _access;
  bool _loadingProfile = true;

  String _version = '';

  /// null while no manual check has run; the outcome line afterwards.
  String? _updateStatus;
  bool _checkingUpdate = false;
  UpdateInfo? _update;

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    final client = Supabase.instance.client;
    final result = await loadStaffProfile(client);
    if (!mounted) return;
    // Recorded before the version lookup, which is a separate concern: a
    // platform channel that throws must not cost the page its identity.
    setState(() {
      _profile = result.profile;
      _access = result.access;
      _loadingProfile = false;
    });
    String version;
    try {
      final package = await PackageInfo.fromPlatform();
      version = '${package.version} (${package.buildNumber})';
    } catch (_) {
      version = '';
    }
    if (!mounted) return;
    setState(() => _version = version);
  }

  /// The manual check the launch-time one could never be: it reports every
  /// outcome, including "you are on the newest version" and "could not
  /// reach the update server", which silence used to make identical.
  Future<void> _checkForUpdate() async {
    setState(() {
      _checkingUpdate = true;
      _updateStatus = null;
    });
    final info = await fetchLatestRelease();
    if (!mounted) return;
    final package = await PackageInfo.fromPlatform();
    if (!mounted) return;
    setState(() {
      _checkingUpdate = false;
      if (info == null) {
        _update = null;
        _updateStatus =
            'Could not reach the update server. Check the internet connection.';
        return;
      }
      if (isNewerVersion(package.version, info.version)) {
        _update = info;
        _updateStatus = 'Version ${info.version} is available.';
      } else {
        _update = null;
        _updateStatus = 'This is the newest version.';
      }
    });
  }

  Future<void> _download(UpdateInfo update) async {
    final messenger = ScaffoldMessenger.of(context);
    var opened = false;
    try {
      opened = await launchUrl(
        Uri.parse(update.downloadUrl),
        mode: LaunchMode.externalApplication,
      );
    } catch (_) {
      opened = false;
    }
    if (!mounted || opened) return;
    // A dead tap used to be the whole failure mode: launchUrl's result was
    // discarded, so a phone with no browser to hand the link to looked
    // exactly like a phone that was downloading.
    messenger.showSnackBar(
      SnackBar(
        content: Text(
          'Could not open the download. Visit ${update.downloadUrl}',
        ),
      ),
    );
  }

  Future<void> _changePassword() async {
    final controller = TextEditingController();
    final confirm = TextEditingController();
    String? error;
    final submitted = await showDialog<String>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (builderContext, setDialogState) => AlertDialog(
          backgroundColor: const Color(0xFF1F1F1F),
          title: const Text(
            'Change password',
            style: TextStyle(color: kPrimaryText, fontSize: 16),
          ),
          content: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              TextField(
                controller: controller,
                obscureText: true,
                autofocus: true,
                style: const TextStyle(color: kPrimaryText),
                decoration: const InputDecoration(
                  labelText: 'New password',
                  labelStyle: TextStyle(color: kLabelText),
                  enabledBorder: UnderlineInputBorder(
                    borderSide: BorderSide(color: kHairline),
                  ),
                  focusedBorder: UnderlineInputBorder(
                    borderSide: BorderSide(color: adhelRed),
                  ),
                ),
              ),
              const SizedBox(height: 8),
              TextField(
                controller: confirm,
                obscureText: true,
                style: const TextStyle(color: kPrimaryText),
                decoration: const InputDecoration(
                  labelText: 'Repeat it',
                  labelStyle: TextStyle(color: kLabelText),
                  enabledBorder: UnderlineInputBorder(
                    borderSide: BorderSide(color: kHairline),
                  ),
                  focusedBorder: UnderlineInputBorder(
                    borderSide: BorderSide(color: adhelRed),
                  ),
                ),
              ),
              if (error != null) ...[
                const SizedBox(height: 10),
                Text(
                  error!,
                  style: const TextStyle(color: adhelRedText, fontSize: 12.5),
                ),
              ],
            ],
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.of(dialogContext).pop(),
              child: const Text('Cancel'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(backgroundColor: adhelRed),
              onPressed: () {
                final next = controller.text;
                // Checked here so the common slip costs no round trip; the
                // server still has the last word on strength.
                if (next.length < 8) {
                  setDialogState(() => error = 'Use at least 8 characters.');
                  return;
                }
                if (next != confirm.text) {
                  setDialogState(() => error = 'The two entries differ.');
                  return;
                }
                Navigator.of(dialogContext).pop(next);
              },
              child: const Text('Change'),
            ),
          ],
        ),
      ),
    );
    controller.dispose();
    confirm.dispose();
    if (submitted == null || !mounted) return;

    final messenger = ScaffoldMessenger.of(context);
    try {
      await Supabase.instance.client.auth.updateUser(
        UserAttributes(password: submitted),
      );
      messenger.showSnackBar(const SnackBar(content: Text('Password changed.')));
    } on AuthException catch (failure) {
      messenger.showSnackBar(SnackBar(content: Text(failure.message)));
    } catch (_) {
      messenger.showSnackBar(
        const SnackBar(
          content: Text(
            'Could not change the password — check the connection.',
          ),
        ),
      );
    }
  }

  Future<void> _signOut() async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: const Color(0xFF1F1F1F),
        title: const Text(
          'Sign out?',
          style: TextStyle(color: kPrimaryText, fontSize: 16),
        ),
        content: const Text(
          'Scanning stops until someone signs in again with the staff '
          'password.',
          style: TextStyle(color: kLabelText, fontSize: 13.5),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(false),
            child: const Text('Stay signed in'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: adhelRed),
            onPressed: () => Navigator.of(dialogContext).pop(true),
            child: const Text('Sign out'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    // No manual pop: main.dart unwinds every pushed route when the session
    // goes, so this page and anything under it come off together. Popping
    // here as well would race that unwind.
    await Supabase.instance.client.auth.signOut();
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: kPrimaryText,
        title: const Text('Account'),
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(16, 12, 16, 28),
        children: [
          _identityCard(),
          const SizedBox(height: 14),
          _connectionCard(),
          const SizedBox(height: 14),
          _appCard(),
          const SizedBox(height: 20),
          OutlinedButton.icon(
            onPressed: () => unawaited(_changePassword()),
            style: OutlinedButton.styleFrom(
              foregroundColor: kPrimaryText,
              side: const BorderSide(color: kHairline),
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
            icon: const Icon(Icons.password, size: 18),
            label: const Text('Change password'),
          ),
          const SizedBox(height: 10),
          FilledButton.icon(
            onPressed: () => unawaited(_signOut()),
            style: FilledButton.styleFrom(
              backgroundColor: adhelRed,
              foregroundColor: Colors.white,
              padding: const EdgeInsets.symmetric(vertical: 14),
            ),
            icon: const Icon(Icons.logout, size: 18),
            label: const Text('Sign out'),
          ),
        ],
      ),
    );
  }

  Widget _card({required List<Widget> children}) {
    return Container(
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: kCardFill,
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: children,
      ),
    );
  }

  Widget _identityCard() {
    if (_loadingProfile) {
      return _card(
        children: const [
          SizedBox(
            height: 54,
            child: Center(
              child: SizedBox(
                width: 20,
                height: 20,
                child: CircularProgressIndicator(
                  strokeWidth: 2,
                  color: adhelRed,
                ),
              ),
            ),
          ),
        ],
      );
    }
    final profile = _profile;
    if (profile == null) {
      final email = Supabase.instance.client.auth.currentUser?.email ?? '';
      return _card(
        children: [
          Text(
            email.isEmpty ? 'Signed in' : email,
            style: const TextStyle(
              color: kPrimaryText,
              fontSize: 15,
              fontWeight: FontWeight.w700,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            _access == StaffAccess.unreachable
                ? 'Could not reach the shop database, so the staff details '
                      'are unknown right now.'
                : 'This account has no staff profile in the shop database.',
            style: const TextStyle(color: kLabelText, fontSize: 12.5),
          ),
        ],
      );
    }
    return _card(
      children: [
        Row(
          children: [
            Container(
              width: 46,
              height: 46,
              alignment: Alignment.center,
              decoration: BoxDecoration(
                color: adhelRed.withValues(alpha: 0.22),
                shape: BoxShape.circle,
              ),
              child: Text(
                profile.initial,
                style: const TextStyle(
                  color: kPrimaryText,
                  fontSize: 19,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            const SizedBox(width: 12),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    profile.displayName,
                    style: const TextStyle(
                      color: kPrimaryText,
                      fontSize: 16,
                      fontWeight: FontWeight.w700,
                    ),
                  ),
                  if (profile.email.isNotEmpty &&
                      profile.email != profile.displayName) ...[
                    const SizedBox(height: 2),
                    Text(
                      profile.email,
                      style: const TextStyle(color: kLabelText, fontSize: 12.5),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        Row(
          children: [
            _tag(profile.roleLabel, profile.canManage ? stockOk : kLabelText),
            const SizedBox(width: 8),
            _tag(
              profile.isActive ? 'Active' : 'Disabled',
              profile.isActive ? stockOk : adhelRedText,
            ),
          ],
        ),
        if (profile.phone.isNotEmpty) ...[
          const Divider(color: kHairline, height: 22),
          _detailRow('Phone', profile.phone),
        ],
        const SizedBox(height: 10),
        const Text(
          'Name, phone and role are set on the PC, in the staff portal under '
          'Settings.',
          style: TextStyle(color: kMutedText, fontSize: 11.5, height: 1.35),
        ),
      ],
    );
  }

  Widget _connectionCard() {
    final portal = widget.portalOnline;
    return _card(
      children: [
        const Text(
          'Connection',
          style: TextStyle(
            color: kPrimaryText,
            fontSize: 13.5,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 10),
        _statusRow(
          'Shop database',
          _access == null
              ? 'Checking…'
              : (_access == StaffAccess.unreachable
                    ? 'Not reachable'
                    : 'Connected'),
          _access == null
              ? kMutedText
              : (_access == StaffAccess.unreachable ? adhelRedText : stockOk),
        ),
        const SizedBox(height: 8),
        _statusRow(
          'Portal on the PC',
          portal == null ? 'Checking…' : (portal ? 'Open' : 'Not open'),
          portal == null ? kMutedText : (portal ? stockOk : stockLow),
        ),
        const SizedBox(height: 10),
        const Text(
          'Selling needs the portal open on the PC: the phone sends each '
          'scan there and the PC rings it up.',
          style: TextStyle(color: kMutedText, fontSize: 11.5, height: 1.35),
        ),
      ],
    );
  }

  Widget _appCard() {
    final update = _update;
    return _card(
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                'Adhel Scanner',
                style: TextStyle(
                  color: kPrimaryText,
                  fontSize: 13.5,
                  fontWeight: FontWeight.w700,
                ),
              ),
            ),
            SelectableText(
              _version.isEmpty ? '—' : _version,
              style: const TextStyle(
                color: kLabelText,
                fontSize: 12.5,
                fontFamily: 'monospace',
              ),
            ),
          ],
        ),
        const SizedBox(height: 12),
        SizedBox(
          width: double.infinity,
          child: OutlinedButton.icon(
            onPressed: _checkingUpdate
                ? null
                : () => unawaited(_checkForUpdate()),
            style: OutlinedButton.styleFrom(
              foregroundColor: kPrimaryText,
              side: const BorderSide(color: kHairline),
            ),
            icon: _checkingUpdate
                ? const SizedBox(
                    width: 15,
                    height: 15,
                    child: CircularProgressIndicator(
                      strokeWidth: 2,
                      color: kLabelText,
                    ),
                  )
                : const Icon(Icons.system_update, size: 17),
            label: Text(_checkingUpdate ? 'Checking…' : 'Check for updates'),
          ),
        ),
        if (_updateStatus != null) ...[
          const SizedBox(height: 10),
          Text(
            _updateStatus!,
            style: TextStyle(
              color: update == null ? kLabelText : kPrimaryText,
              fontSize: 12.5,
            ),
          ),
        ],
        if (update != null) ...[
          if (update.notes.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(
              update.notes,
              style: const TextStyle(
                color: kLabelText,
                fontSize: 12,
                height: 1.4,
              ),
            ),
          ],
          const SizedBox(height: 10),
          SizedBox(
            width: double.infinity,
            child: FilledButton.icon(
              style: FilledButton.styleFrom(
                backgroundColor: const Color(0xFF1D4ED8),
                foregroundColor: Colors.white,
              ),
              onPressed: () => unawaited(_download(update)),
              icon: const Icon(Icons.download, size: 17),
              label: Text('Download ${update.version}'),
            ),
          ),
        ],
      ],
    );
  }

  Widget _tag(String label, Color tone) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 9, vertical: 3),
      decoration: BoxDecoration(
        color: tone.withValues(alpha: 0.18),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(
          color: tone,
          fontSize: 11.5,
          fontWeight: FontWeight.w600,
        ),
      ),
    );
  }

  Widget _detailRow(String label, String value) {
    return Row(
      children: [
        Text(label, style: const TextStyle(color: kLabelText, fontSize: 12.5)),
        const Spacer(),
        InkWell(
          onLongPress: () {
            unawaited(Clipboard.setData(ClipboardData(text: value)));
            HapticFeedback.selectionClick();
            ScaffoldMessenger.of(
              context,
            ).showSnackBar(SnackBar(content: Text('Copied $value')));
          },
          child: Text(
            value,
            style: const TextStyle(color: kPrimaryText, fontSize: 12.5),
          ),
        ),
      ],
    );
  }

  Widget _statusRow(String label, String value, Color tone) {
    return Row(
      children: [
        Container(
          width: 8,
          height: 8,
          decoration: BoxDecoration(color: tone, shape: BoxShape.circle),
        ),
        const SizedBox(width: 9),
        Text(label, style: const TextStyle(color: kLabelText, fontSize: 12.5)),
        const Spacer(),
        Text(
          value,
          style: TextStyle(
            color: tone,
            fontSize: 12.5,
            fontWeight: FontWeight.w600,
          ),
        ),
      ],
    );
  }
}
