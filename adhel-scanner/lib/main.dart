// Adhel Scanner — the phone-as-barcode-scanner companion for the staff
// portal. It does exactly one job: staff sign in with the same portal
// account, point the camera at a barcode, and the code lands in the
// portal's live sale through the scan_events queue table. The portal side
// decides what a code means; this app never touches the catalog.
//
// The screens live in login_screen.dart and scanner_screen.dart; the
// testable rules (scan gating, cart mirror ordering, event filtering,
// version compare) live in logic.dart.

import 'package:flutter/material.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'brand.dart';
import 'login_screen.dart';
import 'scanner_screen.dart';
import 'staff_profile.dart';

// The same public client values the storefront ships in its bundle.
const _supabaseUrl = 'https://your-project-ref.supabase.co';
const _supabaseKey = 'sb_publishable_replace_me';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  // A cheap phone has far less headroom than Flutter's 100 MB default
  // assumes, and a catalog scroll is nothing but decoded photos. The
  // paged render window bounds how many decode at once; this bounds how
  // many stay resident afterwards.
  PaintingBinding.instance.imageCache.maximumSizeBytes = 60 << 20;
  await Supabase.initialize(url: _supabaseUrl, publishableKey: _supabaseKey);
  /* Signing out swaps the gate's child, but it does not touch routes pushed
     ON TOP of it — the Account page, a product, the Add product form. Those
     stayed on the navigator, so ending a shift from the Account page (or a
     session expiring while a product was open) left a staff screen sitting
     over the login form, still showing shop data and still taking taps that
     could only fail. Unwinding to the first route makes the gate's answer
     the only thing on screen. */
  Supabase.instance.client.auth.onAuthStateChange.listen(
    (state) {
      if (state.event == AuthChangeEvent.signedOut) {
        _navigatorKey.currentState?.popUntil((route) => route.isFirst);
      }
    },
    // The stream carries errors as well as events — a token refresh with no
    // signal is the ordinary one. Without a handler that error has nowhere
    // to go but the zone, where Flutter reports it as an unhandled
    // exception. There is nothing to do about it here: the session is still
    // whatever it was, and the gate re-reads it on the next event.
    onError: (Object _) {},
  );
  runApp(const AdhelScannerApp());
}

/// Reaches the navigator from outside the widget tree, so a sign-out can
/// unwind whatever was pushed over the gate.
final GlobalKey<NavigatorState> _navigatorKey = GlobalKey<NavigatorState>();

class AdhelScannerApp extends StatelessWidget {
  const AdhelScannerApp({super.key});

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: 'Adhel Scanner',
      navigatorKey: _navigatorKey,
      debugShowCheckedModeBanner: false,
      /* Dark, because the app IS dark: every screen past the login wall
         hardcodes a black Scaffold. Without a brightness the default light
         scheme applied, so the sign-in screen and the startup splash came
         up white and the app turned black the moment a session resolved.
         Setting it here also means a screen that forgets to say `black`
         still lands in the right place. */
      theme: ThemeData(
        colorScheme:
            ColorScheme.fromSeed(
              seedColor: adhelRed,
              brightness: Brightness.dark,
            ).copyWith(
              /* primary IS the brand red, and its label is white.
                 Nine buttons across the app say `backgroundColor: adhelRed`
                 and leave the label to the scheme; a seeded dark scheme
                 gives onPrimary a dark tone, which put dark-red text on a
                 red button — the Sign in button was unreadable. Fixing the
                 scheme fixes all of them, and the next one written the same
                 way. */
              primary: adhelRed,
              onPrimary: Colors.white,
            ),
        scaffoldBackgroundColor: Colors.black,
        useMaterial3: true,
      ),
      home: const AuthGate(),
    );
  }
}

/// Shows the scanner once a session exists, the login screen otherwise.
/// The saved session is restored asynchronously at startup, so until the
/// first auth event arrives the gate shows a splash — flashing the login
/// form there made it look like the app forgot the account every launch.
class AuthGate extends StatelessWidget {
  const AuthGate({super.key});

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<AuthState>(
      stream: Supabase.instance.client.auth.onAuthStateChange,
      builder: (context, snapshot) {
        final session = Supabase.instance.client.auth.currentSession;
        if (session != null) {
          // Keyed to the account, so a token refresh — which fires this
          // stream — does not throw the gate's answer away and re-query
          // the profile, while a genuine account switch does.
          return _StaffGate(key: ValueKey(session.user.id));
        }
        if (!snapshot.hasData) {
          return const Scaffold(
            body: Center(child: CircularProgressIndicator(color: adhelRed)),
          );
        }
        return const LoginScreen();
      },
    );
  }
}

/// Checks that the signed-in account is actually staff before handing it
/// the workspace.
///
/// The portal has always done this (requireActiveStaffProfile in
/// app/staff-portal/page.tsx); the phone never did, so any Supabase
/// account — a shopper's included — got the full staff UI and then a wall
/// of permission errors from RLS with nothing to explain them.
///
/// A lookup that cannot run is NOT a refusal: a phone that loses signal
/// mid-shift must not be thrown back to the login screen. Every write the
/// app makes is guarded by RLS anyway, so letting an unverified session
/// through costs nothing but a later, clearer error.
class _StaffGate extends StatefulWidget {
  const _StaffGate({super.key});

  @override
  State<_StaffGate> createState() => _StaffGateState();
}

class _StaffGateState extends State<_StaffGate> {
  StaffProfileResult? _result;

  @override
  void initState() {
    super.initState();
    _check();
  }

  Future<void> _check() async {
    final result = await loadStaffProfile(Supabase.instance.client);
    if (mounted) setState(() => _result = result);
  }

  @override
  Widget build(BuildContext context) {
    final result = _result;
    if (result == null) {
      return const Scaffold(
        backgroundColor: Colors.black,
        body: Center(child: CircularProgressIndicator(color: adhelRed)),
      );
    }
    if (result.access == StaffAccess.denied) {
      return _NotStaffScreen(profile: result.profile);
    }
    // The profile travels with the workspace so the stock buttons can be
    // offered to the roles the RPCs will actually accept. Null here means
    // the lookup was unreachable, and the screens treat that optimistically
    // for the same reason this gate does.
    return ScannerScreen(staff: result.profile);
  }
}

/// The one screen a non-staff account may see. It names the account and
/// says what is wrong, rather than dropping a shopper into a workspace
/// where every button fails.
class _NotStaffScreen extends StatelessWidget {
  const _NotStaffScreen({required this.profile});

  final StaffProfile? profile;

  @override
  Widget build(BuildContext context) {
    final email = Supabase.instance.client.auth.currentUser?.email ?? '';
    final reason = profile == null
        ? 'This account has no staff profile in the shop database.'
        : (profile!.isActive
              ? 'This account is registered as ${profile!.roleLabel}, which '
                    'cannot use the staff scanner.'
              : 'This account has been disabled.');
    return Scaffold(
      backgroundColor: Colors.black,
      body: Center(
        child: SingleChildScrollView(
          padding: const EdgeInsets.all(28),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(Icons.lock_outline, size: 48, color: adhelRedText),
              const SizedBox(height: 14),
              const Text(
                'Not a staff account',
                textAlign: TextAlign.center,
                style: TextStyle(
                  color: kPrimaryText,
                  fontSize: 19,
                  fontWeight: FontWeight.w700,
                ),
              ),
              const SizedBox(height: 8),
              if (email.isNotEmpty)
                Text(
                  email,
                  textAlign: TextAlign.center,
                  style: const TextStyle(color: kLabelText, fontSize: 13),
                ),
              const SizedBox(height: 10),
              Text(
                reason,
                textAlign: TextAlign.center,
                style: const TextStyle(
                  color: kLabelText,
                  fontSize: 13.5,
                  height: 1.4,
                ),
              ),
              const SizedBox(height: 22),
              FilledButton(
                style: FilledButton.styleFrom(
                  backgroundColor: adhelRed,
                  padding: const EdgeInsets.symmetric(
                    horizontal: 26,
                    vertical: 13,
                  ),
                ),
                onPressed: () => Supabase.instance.client.auth.signOut(),
                child: const Text('Use a different account'),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
