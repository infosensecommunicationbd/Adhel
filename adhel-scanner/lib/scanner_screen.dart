// The scanner workspace: camera + live cart mirror + history, and the
// cart controls that edit the portal's open sale through the scan_events
// command queue. Pure rules (scan gating, cart ordering, event
// filtering) live in logic.dart where tests can reach them.

import 'dart:async';

import 'package:audioplayers/audioplayers.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile_scanner/mobile_scanner.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:supabase_flutter/supabase_flutter.dart';
import 'package:url_launcher/url_launcher.dart';
import 'package:wakelock_plus/wakelock_plus.dart';

import 'account_screen.dart';
import 'brand.dart';
import 'cart_sale.dart';
import 'logic.dart';
import 'products_screen.dart';
import 'staff_profile.dart';
import 'update_check.dart';

/// One scan and what happened to it, kept for the History tab.
class _ScanEntry {
  _ScanEntry(this.code, {this.register = false}) : at = DateTime.now();

  final String code;
  final DateTime at;

  /// True when the scan was made in "Add product" mode — it went to the
  /// product form's barcode field, not the sale.
  final bool register;

  String status = 'sending';
}

/// The accent for "Add product" scanning — same blue as the update strip,
/// unmistakably not the sell-mode red.
const _registerBlue = Color(0xFF1D4ED8);

class ScannerScreen extends StatefulWidget {
  const ScannerScreen({super.key, this.staff});

  /// The signed-in account as the gate resolved it, handed on to the
  /// Products tab so it can decide which stock buttons to offer. Null when
  /// the lookup could not run (offline), never when it was refused.
  final StaffProfile? staff;

  @override
  State<ScannerScreen> createState() => _ScannerScreenState();
}

class _ScannerScreenState extends State<ScannerScreen> {
  /* Normal speed reports continuously; the gating in _onDetect decides
     what counts. noDuplicates would swallow a deliberate second scan of
     the same item, and "same item again = quantity 2" needs that scan.
     autoStart is off because the widget's attach-time start would race
     the serialized driver below — only _setCameraActive touches the
     camera, so a stop can never slip past an in-flight start. */
  final MobileScannerController _controller = MobileScannerController(
    detectionSpeed: DetectionSpeed.normal,
    autoStart: false,
    /* The plugin analyses at 1920x1080 unless told otherwise
       (MobileScanner.kt: `cameraResolutionWanted ?: Size(1920, 1080)`), so
       every tick hands ML Kit a 2.07 MP frame. A retail barcode inside a
       260x150 guide box needs nothing like that: 720p halves the pixels the
       detector walks and the preview never changes, which is most of what
       made the Scan tab warm the phone up. */
    cameraResolution: const Size(1280, 720),
  );

  /// Whether the camera should be on right now (Scan tab, app foreground).
  bool _cameraWanted = false;

  /// Bumped on every desire change so a superseded retry loop stops early.
  int _cameraEpoch = 0;

  /// All start/stop calls run through this chain, one at a time. Without
  /// it, stop() during an in-flight start() no-ops (isRunning is still
  /// false), the start then lands, and the camera stays held while other
  /// screens — the add-product barcode sheet — get "already running"
  /// parked over their preview.
  Future<void> _cameraOps = Future<void>.value();

  /// Soft confirmation tone; the source is set once so replays are instant.
  final AudioPlayer _beep = AudioPlayer();

  int _tab = 0;
  final List<_ScanEntry> _history = [];
  int _addedCount = 0;

  /// Scan destination: false = ring items into the sale (the default),
  /// true = "Add product" — codes fill the barcode field of the product
  /// form open on the PC. Resets to selling on every app start.
  bool _registerMode = false;

  /// Feedback pill floating over every tab: "Sent · <code>" on dispatch,
  /// then the portal's real verdict ("Added Alu · 1 kg", "No product
  /// matches…") once it echoes back through live_carts.
  String? _pillText;
  bool _pillOk = true;
  Timer? _pillTimer;

  /// Whether any portal tab is open to receive scans — null until the
  /// presence channel's first sync.
  bool? _portalOnline;
  RealtimeChannel? _presenceChannel;

  /// Filters portal verdicts down to the fresh, unseen ones (logic.dart).
  final CartEventFilter _eventFilter = CartEventFilter();

  /// Camera zoom, 0..1, for small or curved barcodes. A notifier rather
  /// than plain state: setState here rebuilt the whole workspace — every
  /// cart line and every catalog row inside the IndexedStack — on each
  /// frame of the drag, which is what made the slider feel gritty.
  final ValueNotifier<double> _zoom = ValueNotifier<double>(0);

  /// The leave-and-return scan gating (logic.dart, unit-tested).
  final ScanGate _scanGate = ScanGate();

  /// The portal's published cart row with its ordering rules
  /// (logic.dart, unit-tested).
  final CartMirror _mirror = CartMirror();
  RealtimeChannel? _cartChannel;

  /// When this device last applied ANY cart snapshot. A command whose line
  /// happens to land on the value it already had changes no signature, so
  /// the spinner it left behind can only be judged by whether the portal
  /// was heard from at all since the command went out.
  DateTime? _lastSnapshotAt;

  /// One pending rejoin at a time — channelError can fire repeatedly and
  /// stacked timers would stack subscriptions.
  bool _cartRejoinScheduled = false;
  bool _presenceRejoinScheduled = false;

  /// Android suspends the websocket with the app; a refetch on resume
  /// closes whatever gap the dead socket left.
  AppLifecycleListener? _lifecycle;

  /// A newer release published for download, once discovered.
  UpdateInfo? _update;

  /// The version whose banner was dismissed. Keyed to the version rather
  /// than a bare flag: dismissing 1.2.0 must not also hide 1.3.0 for the
  /// rest of the session.
  String? _dismissedVersion;

  /// When the release manifest was last fetched. The check used to run once
  /// in initState and never again, so a phone that stays open on the
  /// counter — which is every phone here — never heard about a release.
  DateTime _lastUpdateCheckAt = DateTime.fromMillisecondsSinceEpoch(0);

  /// Reaches the Products tab so it can be told to refresh. The tab lives
  /// in an IndexedStack — built once, never disposed — so nothing but an
  /// outside nudge ever moved its numbers off the ones it fetched at
  /// startup.
  final GlobalKey<ProductsScreenState> _products =
      GlobalKey<ProductsScreenState>();

  /// Lines with a cart command in flight, keyed to the send's sequence
  /// number so a timeout can tell "my command is still pending" apart from
  /// "a newer command took over". The line's amount shows a spinner until
  /// the portal's updated snapshot echoes back.
  final Map<String, int> _pendingEdits = {};
  int _pendingSeq = 0;

  @override
  void initState() {
    super.initState();
    _beep.setReleaseMode(ReleaseMode.stop);
    unawaited(_beep.setSource(AssetSource('sounds/scan.wav')));
    _loadCart();
    _watchCart();
    _watchPresence();
    // Backgrounding releases the camera (Android may have taken it anyway,
    // and holding the session starves the add-product barcode sheet);
    // resuming refetches the cart and relights the camera on the Scan tab.
    _lifecycle = AppLifecycleListener(
      onResume: () {
        _loadCart();
        unawaited(_checkForUpdate());
        // A phone that has been in a pocket for an hour is showing an
        // hour-old catalog; the age check makes a quick glance away free.
        _products.currentState?.reloadIfStale();
        /* The websocket is suspended with the app, so the roster this phone
           holds may describe a portal that closed an hour ago. Re-reading
           it would re-assert that stale roster as live truth, which is the
           dangerous direction: scans would look fine while nothing rang
           them up. Declare it unknown and rejoin instead — the fresh sync
           answers within seconds. */
        if (_portalOnline != null) setState(() => _portalOnline = null);
        _schedulePresenceRejoin();
        if (_tab == 0) _setCameraActive(true);
      },
      onInactive: () => _setCameraActive(false),
    );
    unawaited(_checkForUpdate());
    // The scan tab is up first; the screen must not dim mid-checkout.
    unawaited(WakelockPlus.enable());
    _setCameraActive(true);
  }

  /// Declares whether the camera should be running; the serialized queue
  /// makes it so. Safe to call from anywhere, any number of times —
  /// re-tapping the Scan tab just becomes a self-heal gesture.
  void _setCameraActive(bool active) {
    _cameraWanted = active;
    final epoch = ++_cameraEpoch;
    _cameraOps = _cameraOps.then((_) => _applyCameraState(epoch));
  }

  Future<void> _applyCameraState(int epoch) async {
    if (!mounted || epoch != _cameraEpoch) return;
    if (!_cameraWanted) {
      try {
        await _controller.stop();
      } catch (_) {
        // Stopping a camera that never started needs no report.
      }
      return;
    }
    // A start can lose to the native side still releasing the previous
    // session (the sheet's camera, or our own stop finishing) — the error
    // would otherwise stick over the preview, so pace a few retries; the
    // first success clears it.
    for (var attempt = 0; attempt < 4; attempt++) {
      if (!mounted || epoch != _cameraEpoch) return;
      if (_controller.value.isRunning) return;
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

  /// Is a newer APK published? Runs at launch and again when the app comes
  /// back to the foreground, at most once every six hours. Silent on any
  /// failure — the Account page's manual check is where an outcome, good or
  /// bad, actually gets reported.
  Future<void> _checkForUpdate() async {
    final now = DateTime.now();
    if (now.difference(_lastUpdateCheckAt) < const Duration(hours: 6)) return;
    _lastUpdateCheckAt = now;
    final info = await fetchLatestRelease();
    if (!mounted || info == null) return;
    final package = await PackageInfo.fromPlatform();
    if (!mounted) return;
    if (isNewerVersion(package.version, info.version)) {
      setState(() => _update = info);
    }
  }

  /// Joins the presence channel the portal announces itself on. Presence
  /// only — no cart data rides this channel.
  ///
  /// The subscribe status matters as much as the presence events. Without
  /// it a channel that failed to join, or died with the socket while the
  /// app was in a pocket, left `_portalOnline` frozen at whatever it last
  /// said. Frozen at `true` is the dangerous one: the banner stays away and
  /// every scan reports "Sent" while no portal is there to ring anything up.
  void _watchPresence() {
    final channel = Supabase.instance.client.channel('portal-presence');
    _presenceChannel = channel;
    channel
      ..onPresenceSync((_) => _syncPresence())
      ..onPresenceJoin((_) => _syncPresence())
      ..onPresenceLeave((_) => _syncPresence())
      ..subscribe((status, [_]) {
        // A superseded channel may still report while being torn down.
        if (!identical(channel, _presenceChannel) || !mounted) return;
        if (status == RealtimeSubscribeStatus.subscribed) {
          _syncPresence();
          return;
        }
        if (status == RealtimeSubscribeStatus.channelError ||
            status == RealtimeSubscribeStatus.timedOut) {
          // Back to "unknown" rather than to a guess: null hides the dot and
          // the banner, which claims nothing, while either boolean would
          // assert something this app can no longer see.
          setState(() => _portalOnline = null);
          _schedulePresenceRejoin();
        }
      });
  }

  /// One pending rejoin at a time — channelError can fire repeatedly, and
  /// stacked timers would stack subscriptions.
  void _schedulePresenceRejoin() {
    if (_presenceRejoinScheduled) return;
    _presenceRejoinScheduled = true;
    Timer(const Duration(seconds: 5), () {
      _presenceRejoinScheduled = false;
      if (!mounted) return;
      final stale = _presenceChannel;
      _presenceChannel = null;
      if (stale != null) {
        unawaited(
          Supabase.instance.client.removeChannel(stale).catchError((_) => 'ok'),
        );
      }
      _watchPresence();
    });
  }

  void _syncPresence() {
    final channel = _presenceChannel;
    if (!mounted || channel == null) return;
    setState(() => _portalOnline = channel.presenceState().isNotEmpty);
  }

  Future<void> _playBeep() async {
    try {
      await _beep.seek(Duration.zero);
      await _beep.resume();
    } catch (_) {
      // A phone with a broken audio session still scans fine.
    }
  }

  bool get _cartOpen => _mirror.isOpenAt(DateTime.now());

  List<dynamic> get _cartLines => _mirror.lines;

  void _applyCart(Map<String, dynamic>? row, {required bool fromRealtime}) {
    if (!mounted) return;
    // What each pending line looked like BEFORE this snapshot, so the
    // spinner can be cleared by evidence rather than by timing.
    final before = _lineSignatures();
    if (!_mirror.apply(row, fromRealtime: fromRealtime)) return;
    final after = _lineSignatures();
    _lastSnapshotAt = DateTime.now();
    setState(() {
      /* Clear only the spinners this snapshot actually accounts for. It
         used to clear every one of them, on the theory that any fresh
         snapshot meant the portal had spoken — but the portal publishes on
         its own schedule, and a snapshot triggered by something else (a
         different line, a price edit on the PC) stopped the spinner on a
         command it had never seen. The row then sat there looking settled
         at its old quantity, and the four-second warning never fired
         because the pending entry was already gone. A line whose values
         moved, or which left the cart, is proof the command landed. */
      _pendingEdits.removeWhere(
        (variantId, _) => before[variantId] != after[variantId],
      );
    });
    _handleCartEvent(row, fromRealtime: fromRealtime);
  }

  /// One string per cart line capturing everything a cart command can
  /// change. Comparing these across a snapshot says which lines moved; a
  /// variant missing from the map has no line, which is what a successful
  /// "remove" looks like.
  Map<String, String> _lineSignatures() {
    final signatures = <String, String>{};
    for (final raw in _mirror.lines) {
      if (raw is! Map) continue;
      final variantId = '${raw['variantId'] ?? ''}';
      if (variantId.isEmpty) continue;
      signatures[variantId] =
          '${raw['rawQuantity']}|${raw['unit']}|'
          '${raw['customAmount']}|${raw['amount']}';
    }
    return signatures;
  }

  /// Shows the portal's verdict on a scan or edit ("Added …", "No product
  /// matches…") and upgrades the matching History entry. The filter drops
  /// replays and stale events — a refetch after hours away must not flash
  /// an old verdict.
  void _handleCartEvent(
    Map<String, dynamic>? row, {
    required bool fromRealtime,
  }) {
    final event = _eventFilter.accept(
      row?['last_event'],
      DateTime.now(),
      fromRealtime: fromRealtime,
    );
    if (event == null) return;
    if (event.code.isNotEmpty) {
      setState(() {
        for (final entry in _history) {
          if (entry.code == event.code &&
              (entry.status == 'sent' || entry.status == 'queued')) {
            entry.status = event.ok ? 'added' : 'unknown';
            // Counted here, where the portal has actually said it rang up.
            if (event.ok && !entry.register) _addedCount += 1;
            break;
          }
        }
      });
    }
    if (event.message.isNotEmpty) _showPill(event.message, event.ok);
  }

  /// The floating feedback pill, shared by every tab.
  void _showPill(String text, bool ok) {
    if (!mounted) return;
    setState(() {
      _pillText = text;
      _pillOk = ok;
    });
    _pillTimer?.cancel();
    _pillTimer = Timer(const Duration(milliseconds: 2600), () {
      if (mounted) setState(() => _pillText = null);
    });
  }

  Future<void> _loadCart() async {
    final client = Supabase.instance.client;
    final uid = client.auth.currentUser?.id;
    if (uid == null) return;
    try {
      final row = await client
          .from('live_carts')
          .select()
          .eq('staff_id', uid)
          .maybeSingle();
      _applyCart(row, fromRealtime: false);
    } catch (_) {
      // The panel keeps showing "no open sale" until realtime delivers —
      // but the event filter must still be told this session has looked at
      // the cart. Without it the filter is still waiting for a first
      // sighting, and swallows the verdict on the first scan of the shift
      // as though it were a leftover from before the app opened.
      _eventFilter.prime();
    }
  }

  void _watchCart() {
    final client = Supabase.instance.client;
    final uid = client.auth.currentUser?.id;
    if (uid == null) return;
    // Captured so the status callback can tell whether it still speaks
    // for the CURRENT subscription — removeChannel on a replaced channel
    // fires its callback with `closed`, and reacting to that would spin
    // an endless rejoin loop. Registered as _cartChannel BEFORE subscribe
    // so a synchronously-fired status callback still recognizes itself.
    final channel = client
        .channel('live-cart')
        .onPostgresChanges(
          event: PostgresChangeEvent.all,
          schema: 'public',
          table: 'live_carts',
          filter: PostgresChangeFilter(
            type: PostgresChangeFilterType.eq,
            column: 'staff_id',
            value: uid,
          ),
          callback: (payload) {
            final record = payload.newRecord;
            if (record.isEmpty) {
              // Only a real DELETE clears the mirror. An empty record on
              // insert/update means the payload was truncated (oversize
              // row) — refetch rather than mistake it for a cleared cart.
              if (payload.eventType == PostgresChangeEvent.delete) {
                _applyCart(null, fromRealtime: true);
              } else {
                _loadCart();
              }
              return;
            }
            _applyCart(Map<String, dynamic>.from(record), fromRealtime: true);
          },
        );
    _cartChannel = channel;
    channel.subscribe((status, [_]) {
      // A superseded channel may still report while being torn down;
      // only the live subscription gets a say.
      if (!identical(channel, _cartChannel) || !mounted) return;
      // Rejoining after a network drop replays nothing that happened
      // while disconnected — refetch to close the gap. The monotonic
      // guard in _applyCart makes the extra fetch harmless.
      if (status == RealtimeSubscribeStatus.subscribed) _loadCart();
      // A dead channel would otherwise freeze the mirror forever —
      // scans keep landing on the web while the phone shows the past.
      // Only channelError qualifies: `closed` is what our own
      // removeChannel produces.
      if (status == RealtimeSubscribeStatus.channelError) {
        if (_cartRejoinScheduled) return;
        _cartRejoinScheduled = true;
        Timer(const Duration(seconds: 5), () {
          _cartRejoinScheduled = false;
          if (!mounted) return;
          final stale = _cartChannel;
          _cartChannel = null;
          if (stale != null) {
            unawaited(
              Supabase.instance.client
                  .removeChannel(stale)
                  .catchError((_) => 'ok'),
            );
          }
          _watchCart();
        });
      }
    });
  }

  Future<void> _onDetect(BarcodeCapture capture) async {
    // Only the Scan tab rings items up — with IndexedStack the camera stays
    // mounted on the other tabs, and a stray barcode in frame must not add
    // products while staff read the cart or history.
    if (_tab != 0) return;
    // A frame can carry an unreadable detection alongside a good one; take
    // the first barcode that actually decoded.
    String? code;
    for (final barcode in capture.barcodes) {
      final value = barcode.rawValue?.trim();
      if (value != null && value.isNotEmpty && value.length <= 128) {
        code = value;
        break;
      }
    }
    if (code == null) return;

    // Once per stay, supermarket pace — the gate's rules live in
    // logic.dart with the tests.
    if (!_scanGate.shouldCount(code, DateTime.now())) return;

    await _submitCode(code);
  }

  /// Sends a code to the portal: camera scans land here after gating, and
  /// the "+1" buttons call it directly — a deliberate tap needs no pacing.
  /// Sell mode rings the item into the sale; "Add product" mode wraps the
  /// code as a register payload so it lands in the product form instead.
  Future<void> _submitCode(String code) async {
    final register = _registerMode;
    HapticFeedback.mediumImpact();
    unawaited(_playBeep());
    final entry = _ScanEntry(code, register: register);
    setState(() {
      _history.insert(0, entry);
      if (_history.length > 100) _history.removeLast();
    });

    /* "Sent" means it reached the queue, and the portal's verdict
       ("Added …", "Barcode filled in…") replaces it when the feedback event
       echoes back. With no portal open there IS no verdict coming, and the
       row does not wait indefinitely either: the portal deletes anything
       older than 120 seconds unprocessed on its next join (sweepQueue in
       app/staff-portal/page.tsx). Saying "Sent" there read as "rung up", so
       an item could leave the shop against a total that never included it —
       and the two-minute window is the part staff have to know about, since
       it is the difference between opening the PC now and losing the scan. */
    final queued = !register && _portalOnline == false;
    _showPill(
      register
          ? 'To product form · $code'
          : queued
          ? 'Queued · $code — open the portal within 2 minutes'
          : 'Sent · $code',
      !queued,
    );
    /* Marked delivered BEFORE the await, not after. The portal defers its
       verdict about 350 ms and it then takes two realtime hops, so on a busy
       shop wifi the verdict routinely arrives while the insert's own HTTP
       response is still outstanding. The verdict handler only upgrades
       entries reading 'sent' or 'queued', so one landing during 'sending'
       was dropped: the row never turned green, the counter never moved, and
       a scan the portal HAD rung up could end up labelled Failed — which is
       exactly what prompts a rescan and a double charge. The catch below
       still downgrades it if the insert really did fail.

       The counter deliberately does not move here either: it used to count
       every scan that reached the queue, so "12 items added" included the
       ones the portal turned away. It moves when a verdict says so. */
    setState(() => entry.status = queued ? 'queued' : 'sent');
    try {
      await Supabase.instance.client
          .from('scan_events')
          .insert(
            register
                ? {
                    'payload': {'op': 'register', 'code': code},
                  }
                : {'code': code},
          );
    } catch (_) {
      if (mounted) {
        setState(() => entry.status = 'failed');
        _showPill('Failed · $code', false);
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(
            content: Text(
              'Scan did not reach the portal — check the connection and that this account has staff access.',
            ),
          ),
        );
      }
    }
  }

  /// Sends one cart edit to the portal through the scan_events queue. The
  /// mirrored cart updates when the portal's snapshot echoes back — the
  /// phone deliberately never edits its local copy, so it can never drift
  /// from what the sale actually contains. Deltas are relative, so tapping
  /// "+" three times fast lands as three steps, never a lost update.
  Future<void> _sendCartCommand(
    String variantId,
    Map<String, dynamic> command,
  ) async {
    HapticFeedback.selectionClick();
    final seq = ++_pendingSeq;
    final sentAt = DateTime.now();
    setState(() => _pendingEdits[variantId] = seq);
    Timer(const Duration(seconds: 4), () {
      // Only my own send may conclude "the portal never answered" — a newer
      // command owns the spinner by then. Clearing the spinner in silence
      // was wrong: the change looks applied because the row simply stops
      // spinning, while the command is sitting in a queue the portal will
      // DELETE unprocessed once it is 120 seconds old (sweepQueue in
      // app/staff-portal/page.tsx). Staff have to hear that the cart did
      // not move, and that there is a window in which it still could.
      if (!mounted || _pendingEdits[variantId] != seq) return;
      setState(() => _pendingEdits.remove(variantId));
      /* A snapshot arriving after the command went out proves the portal is
         awake and writing. The command may simply have landed on the value
         the line already held — setting a quantity to what it already was,
         or an amount the portal rounded to the same figure — which moves no
         signature and would otherwise be reported as "not applied" to
         someone whose cart is perfectly correct. Only genuine silence from
         the portal is worth a warning. */
      final heard = _lastSnapshotAt;
      if (heard != null && heard.isAfter(sentAt)) return;
      _showPill(
        'The portal has not applied that yet — open it within 2 minutes.',
        false,
      );
    });
    try {
      await Supabase.instance.client.from('scan_events').insert({
        'payload': command,
      });
    } catch (_) {
      if (!mounted) return;
      // Reported whatever the timer did first. A send that fails after the
      // four seconds are up would otherwise leave the timer's "the portal
      // has not applied that yet" standing as the last word, when the truth
      // is that the command never left the phone.
      if (_pendingEdits[variantId] == seq) {
        setState(() => _pendingEdits.remove(variantId));
      }
      _showPill(
        'Change did not reach the portal — check the connection.',
        false,
      );
    }
  }

  /// Number pad for an exact quantity ("2.5 kg") — sends an absolute set
  /// command in the line's current unit.
  Future<void> _promptSetQuantity(
    String variantId,
    String rawQuantity,
    String unit,
  ) async {
    final controller = TextEditingController(text: rawQuantity);
    final result = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: const Color(0xFF1F1F1F),
        title: Text(
          'Quantity in ${unitLabel(unit)}',
          style: const TextStyle(color: Colors.white, fontSize: 16),
        ),
        content: TextField(
          controller: controller,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          style: const TextStyle(color: Colors.white),
          decoration: InputDecoration(
            suffixText: unitLabel(unit),
            suffixStyle: const TextStyle(color: Colors.white54),
            enabledBorder: const UnderlineInputBorder(
              borderSide: BorderSide(color: Colors.white24),
            ),
            focusedBorder: const UnderlineInputBorder(
              borderSide: BorderSide(color: adhelRed),
            ),
          ),
          onSubmitted: (value) => Navigator.of(dialogContext).pop(value),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: adhelRed),
            onPressed: () => Navigator.of(dialogContext).pop(controller.text),
            child: const Text('Set'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (result == null) return;
    final value = double.tryParse(result.trim());
    if (value == null || value <= 0 || value > 1000000) {
      if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Enter a quantity above zero.')),
        );
      }
      return;
    }
    await _sendCartCommand(variantId, {
      'op': 'set',
      'variantId': variantId,
      'quantity': value,
    });
  }

  /// Negotiated line total ("customer gave 45") — blank restores the
  /// catalog price, mirroring the portal's amount field.
  Future<void> _promptSetAmount(String variantId, String customAmount) async {
    final controller = TextEditingController(text: customAmount);
    final result = await showDialog<String>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: const Color(0xFF1F1F1F),
        title: const Text(
          'Line total (৳)',
          style: TextStyle(color: Colors.white, fontSize: 16),
        ),
        content: TextField(
          controller: controller,
          autofocus: true,
          keyboardType: const TextInputType.numberWithOptions(decimal: true),
          style: const TextStyle(color: Colors.white),
          decoration: const InputDecoration(
            prefixText: '৳ ',
            prefixStyle: TextStyle(color: Colors.white54),
            helperText: 'Leave blank to charge the catalog price.',
            helperStyle: TextStyle(color: Colors.white38, fontSize: 11.5),
            enabledBorder: UnderlineInputBorder(
              borderSide: BorderSide(color: Colors.white24),
            ),
            focusedBorder: UnderlineInputBorder(
              borderSide: BorderSide(color: adhelRed),
            ),
          ),
          onSubmitted: (value) => Navigator.of(dialogContext).pop(value),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.of(dialogContext).pop(),
            child: const Text('Cancel'),
          ),
          FilledButton(
            style: FilledButton.styleFrom(backgroundColor: adhelRed),
            onPressed: () => Navigator.of(dialogContext).pop(controller.text),
            child: const Text('Set'),
          ),
        ],
      ),
    );
    controller.dispose();
    if (result == null) return;
    final trimmed = result.trim();
    if (trimmed.isEmpty) {
      await _sendCartCommand(variantId, {
        'op': 'amount',
        'variantId': variantId,
        'amount': null,
      });
      return;
    }
    final value = double.tryParse(trimmed);
    if (value == null || value < 0 || value > 100000000) {
      if (mounted) {
        ScaffoldMessenger.of(
          context,
        ).showSnackBar(const SnackBar(content: Text('Enter a valid amount.')));
      }
      return;
    }
    await _sendCartCommand(variantId, {
      'op': 'amount',
      'variantId': variantId,
      'amount': value,
    });
  }

  @override
  void dispose() {
    final channel = _cartChannel;
    if (channel != null) {
      Supabase.instance.client.removeChannel(channel);
    }
    final presence = _presenceChannel;
    if (presence != null) {
      Supabase.instance.client.removeChannel(presence);
    }
    _lifecycle?.dispose();
    _pillTimer?.cancel();
    _zoom.dispose();
    unawaited(WakelockPlus.disable());
    _beep.dispose();
    _controller.dispose();
    super.dispose();
  }

  /// Product photo, falling back to a brand-tinted initial when the
  /// catalog has none (or the URL is broken).
  Widget _lineImage(String url, String label) {
    final glyph = Container(
      width: 46,
      height: 46,
      alignment: Alignment.center,
      decoration: BoxDecoration(
        color: adhelRed.withValues(alpha: 0.22),
        borderRadius: BorderRadius.circular(10),
      ),
      child: Text(
        label.isEmpty ? '·' : initialOf(label),
        style: const TextStyle(
          color: Colors.white,
          fontSize: 17,
          fontWeight: FontWeight.w700,
        ),
      ),
    );
    if (url.isEmpty) return glyph;
    // Catalog photos are up to 1280 px wide. Decoded at full size into a
    // 46 px box each one holds megabytes of image cache; asking the decoder
    // for the size actually drawn is the difference between a ten-line cart
    // fitting in memory on a cheap phone and not.
    final pixels = (46 * MediaQuery.devicePixelRatioOf(context)).round();
    return ClipRRect(
      borderRadius: BorderRadius.circular(10),
      child: Image.network(
        url,
        width: 46,
        height: 46,
        fit: BoxFit.cover,
        cacheWidth: pixels,
        cacheHeight: pixels,
        errorBuilder: (context, error, stack) => glyph,
      ),
    );
  }

  Widget _stepButton({
    required IconData icon,
    required String tooltip,
    required VoidCallback onTap,
  }) {
    return Tooltip(
      message: tooltip,
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: SizedBox(
          width: 38,
          height: 34,
          child: Icon(icon, size: 19, color: Colors.white),
        ),
      ),
    );
  }

  /// One cart line: photo, name and amount on top; quantity stepper, unit
  /// switcher, and remove underneath. Every control just asks the portal —
  /// the row itself updates when the mirrored cart echoes back.
  Widget _cartLineCard(Map<dynamic, dynamic> line) {
    final variantId = '${line['variantId'] ?? ''}';
    final label = '${line['label'] ?? ''}';
    final image = '${line['image'] ?? ''}';
    final rawQuantity = '${line['rawQuantity'] ?? ''}';
    final unit = '${line['unit'] ?? ''}';
    final quantityText = rawQuantity.isEmpty
        ? '${line['quantity'] ?? ''}'
        : '$rawQuantity ${unitLabel(unit)}';
    final units = unitChoicesFor(unit);
    final canEdit = variantId.isNotEmpty;
    final pending = _pendingEdits.containsKey(variantId);
    final customAmount = '${line['customAmount'] ?? ''}';

    void send(Map<String, dynamic> command) =>
        unawaited(_sendCartCommand(variantId, command));

    return Container(
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: Colors.white.withValues(alpha: 0.06),
        borderRadius: BorderRadius.circular(14),
      ),
      child: Column(
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              _lineImage(image, label),
              const SizedBox(width: 10),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 13.5,
                        fontWeight: FontWeight.w600,
                        height: 1.25,
                      ),
                    ),
                    if (!canEdit) ...[
                      const SizedBox(height: 2),
                      Text(
                        quantityText,
                        style: const TextStyle(
                          color: Colors.white54,
                          fontSize: 12,
                        ),
                      ),
                    ],
                  ],
                ),
              ),
              const SizedBox(width: 8),
              if (pending)
                const SizedBox(
                  width: 15,
                  height: 15,
                  child: CircularProgressIndicator(
                    strokeWidth: 2,
                    color: Colors.white54,
                  ),
                )
              else
                InkWell(
                  // Tap the price to negotiate it — the dotted underline
                  // marks it editable, like the portal's amount field.
                  onTap: canEdit
                      ? () =>
                            unawaited(_promptSetAmount(variantId, customAmount))
                      : null,
                  borderRadius: BorderRadius.circular(6),
                  child: Padding(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 2,
                      vertical: 2,
                    ),
                    child: Text(
                      taka(line['amount']),
                      style: TextStyle(
                        color: Colors.white,
                        fontWeight: FontWeight.w700,
                        fontSize: 14,
                        decoration: canEdit
                            ? TextDecoration.underline
                            : TextDecoration.none,
                        decorationStyle: TextDecorationStyle.dotted,
                        decorationColor: Colors.white38,
                      ),
                    ),
                  ),
                ),
            ],
          ),
          if (canEdit) ...[
            const SizedBox(height: 8),
            Row(
              children: [
                Container(
                  decoration: BoxDecoration(
                    color: Colors.white.withValues(alpha: 0.09),
                    borderRadius: BorderRadius.circular(10),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _stepButton(
                        icon: Icons.remove,
                        tooltip: 'Less',
                        onTap: () => send({
                          'op': 'step',
                          'variantId': variantId,
                          'delta': -1,
                        }),
                      ),
                      InkWell(
                        // Tap the quantity to type an exact amount
                        // ("2.5 kg") instead of stepping to it.
                        onTap: rawQuantity.isEmpty
                            ? null
                            : () => unawaited(
                                _promptSetQuantity(
                                  variantId,
                                  rawQuantity,
                                  unit,
                                ),
                              ),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(
                            minWidth: 52,
                            minHeight: 34,
                          ),
                          child: Center(
                            child: Text(
                              quantityText,
                              textAlign: TextAlign.center,
                              style: const TextStyle(
                                color: Colors.white,
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                decoration: TextDecoration.underline,
                                decorationStyle: TextDecorationStyle.dotted,
                                decorationColor: Colors.white38,
                              ),
                            ),
                          ),
                        ),
                      ),
                      _stepButton(
                        icon: Icons.add,
                        tooltip: 'More',
                        onTap: () => send({
                          'op': 'step',
                          'variantId': variantId,
                          'delta': 1,
                        }),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 8),
                if (units.length > 1)
                  PopupMenuButton<String>(
                    initialValue: unit,
                    color: const Color(0xFF262626),
                    onSelected: (next) {
                      if (next != unit) {
                        send({
                          'op': 'unit',
                          'variantId': variantId,
                          'unit': next,
                        });
                      }
                    },
                    itemBuilder: (context) => [
                      for (final choice in units)
                        PopupMenuItem(
                          value: choice,
                          child: Text(
                            unitLabel(choice),
                            style: const TextStyle(color: Colors.white),
                          ),
                        ),
                    ],
                    child: Container(
                      height: 34,
                      padding: const EdgeInsets.only(left: 12, right: 6),
                      decoration: BoxDecoration(
                        color: Colors.white.withValues(alpha: 0.09),
                        borderRadius: BorderRadius.circular(10),
                      ),
                      child: Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          Text(
                            unitLabel(unit),
                            style: const TextStyle(
                              color: Colors.white,
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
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
                const Spacer(),
                Tooltip(
                  message: 'Remove from sale',
                  child: InkWell(
                    onTap: () => send({'op': 'remove', 'variantId': variantId}),
                    borderRadius: BorderRadius.circular(10),
                    child: const SizedBox(
                      width: 38,
                      height: 34,
                      child: Icon(
                        Icons.delete_outline,
                        size: 19,
                        color: Colors.white54,
                      ),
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

  Widget _cartView() {
    if (!_cartOpen) {
      return const Center(
        child: Padding(
          padding: EdgeInsets.all(24),
          child: Text(
            'No open sale on the portal yet — scanning starts a new cart.',
            textAlign: TextAlign.center,
            style: TextStyle(color: Colors.white70, fontSize: 14),
          ),
        ),
      );
    }
    final lines = _cartLines;
    return Padding(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 10),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 8,
                height: 8,
                decoration: const BoxDecoration(
                  color: Colors.greenAccent,
                  shape: BoxShape.circle,
                ),
              ),
              const SizedBox(width: 8),
              const Text(
                'Sale cart · live',
                style: TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w700,
                  fontSize: 14,
                ),
              ),
              const SizedBox(width: 8),
              // The open cart IS the saved draft: it survives the portal
              // closing and reopens with the next sale. Completed sales
              // never show here — submitting clears the row.
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                decoration: BoxDecoration(
                  color: Colors.white.withValues(alpha: 0.10),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: const Text(
                  'Draft',
                  style: TextStyle(color: Colors.white70, fontSize: 10.5),
                ),
              ),
              const Spacer(),
              Text(
                '${lines.length} ${lines.length == 1 ? 'item' : 'items'}',
                style: const TextStyle(color: Colors.white54, fontSize: 12),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Expanded(
            child: ListView.builder(
              itemCount: lines.length,
              itemBuilder: (context, index) {
                final raw = lines[index];
                final line = raw is Map ? raw : const {};
                return _cartLineCard(line);
              },
            ),
          ),
          const Divider(color: Colors.white24, height: 18),
          Row(
            children: [
              const Text(
                'Total',
                style: TextStyle(color: Colors.white70, fontSize: 14),
              ),
              const Spacer(),
              Text(
                taka(_mirror.cart?['total']),
                style: const TextStyle(
                  color: Colors.white,
                  fontWeight: FontWeight.w800,
                  fontSize: 18,
                ),
              ),
            ],
          ),
          const SizedBox(height: 10),
          // Completing here writes the same walk-in cash sale the portal
          // would, then clears the shared draft — both screens agree.
          CartSaleBar(
            cartRow: _mirror.cart ?? const {},
            // An edit still in flight means the line on screen is not yet
            // the line the portal holds; charging now would bill the old
            // quantity.
            blocked: _pendingEdits.isNotEmpty,
            onSubmitted: (message, cartCleared) {
              if (cartCleared) {
                // The order is recorded and the shared draft is gone, so
                // this phone must stop showing the cart at once. Waiting for
                // the live_carts echo would leave "Complete sale" armed over
                // a sale already rung up if that echo never came.
                setState(() => _mirror.apply(null, fromRealtime: true));
              } else {
                // The portal wrote to the cart while the sale was going
                // through, so the row still holds lines this sale did NOT
                // charge. Refetch instead of clearing — they have to stay
                // visible, and chargeable.
                unawaited(_loadCart());
              }
              _showPill(message, cartCleared);
              // Every stock figure on the Products tab is now one sale out
              // of date.
              _products.currentState?.reload();
            },
          ),
        ],
      ),
    );
  }

  Widget _scanView() {
    return Column(
      children: [
        Expanded(
          child: Stack(
            alignment: Alignment.center,
            children: [
              /* Only what sits inside the red frame scans: the scanWindow
                 matches the guide box exactly, so a shelf full of barcodes
                 behind the item cannot ring anything up. */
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
                    errorBuilder: (context, error) => _cameraError(error),
                  );
                },
              ),
              IgnorePointer(
                child: Container(
                  width: 260,
                  height: 150,
                  decoration: BoxDecoration(
                    border: Border.all(
                      color: _registerMode ? _registerBlue : adhelRed,
                      width: 2,
                    ),
                    borderRadius: BorderRadius.circular(12),
                  ),
                ),
              ),
              // What a scan does: sell into the cart, or fill the barcode
              // of the product form open on the PC.
              Positioned(
                top: 10,
                child: Container(
                  padding: const EdgeInsets.all(3),
                  decoration: BoxDecoration(
                    color: Colors.black54,
                    borderRadius: BorderRadius.circular(999),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      _modeChip(
                        label: 'Sell',
                        selected: !_registerMode,
                        color: adhelRed,
                        onTap: () => setState(() => _registerMode = false),
                      ),
                      _modeChip(
                        label: 'Add product',
                        selected: _registerMode,
                        color: _registerBlue,
                        onTap: () => setState(() => _registerMode = true),
                      ),
                    ],
                  ),
                ),
              ),
              // Zoom for small or curved barcodes.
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
        Container(
          width: double.infinity,
          color: Colors.black,
          padding: const EdgeInsets.fromLTRB(16, 10, 16, 10),
          child: Row(
            children: [
              Text(
                _registerMode
                    ? 'Scans fill the product form on the PC'
                    : '$_addedCount ${_addedCount == 1 ? 'item' : 'items'} added',
                style: const TextStyle(color: Colors.white70, fontSize: 13),
              ),
              if (!_registerMode && _history.isNotEmpty) ...[
                const SizedBox(width: 12),
                SizedBox(
                  height: 30,
                  child: OutlinedButton(
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.white,
                      side: const BorderSide(color: Colors.white38),
                      padding: const EdgeInsets.symmetric(horizontal: 12),
                      tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                    ),
                    onPressed: () =>
                        unawaited(_submitCode(_history.first.code)),
                    child: const Text('+1', style: TextStyle(fontSize: 13)),
                  ),
                ),
              ],
              const Spacer(),
              if (_cartOpen)
                Text(
                  'Cart ${_cartLines.length} · ${taka(_mirror.cart?['total'])}',
                  style: const TextStyle(color: Colors.white54, fontSize: 12),
                ),
            ],
          ),
        ),
      ],
    );
  }

  /// Replaces the plugin's raw exception dump when the camera cannot
  /// start. Transient handoff losses self-heal through the retry queue;
  /// the button covers what cannot (permission revoked, another app
  /// holding the camera).
  Widget _cameraError(MobileScannerException error) {
    final denied = error.errorCode == MobileScannerErrorCode.permissionDenied;
    return ColoredBox(
      color: Colors.black,
      child: Center(
        child: Padding(
          padding: const EdgeInsets.all(24),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Icon(
                Icons.videocam_off_outlined,
                color: Colors.white38,
                size: 30,
              ),
              const SizedBox(height: 10),
              Text(
                denied
                    ? 'Camera permission is off — allow the camera for '
                          'Adhel Scanner in the phone settings.'
                    : 'The camera could not start.',
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.white70, fontSize: 13),
              ),
              // The button is offered in BOTH cases. A denied screen with
              // no control on it was a dead end: allowing the camera in the
              // phone's settings does not restart a stopped scanner, so the
              // app looked broken until it was force-quit.
              const SizedBox(height: 12),
              OutlinedButton(
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.white,
                  side: const BorderSide(color: Colors.white38),
                ),
                onPressed: () => _setCameraActive(true),
                child: Text(denied ? 'I have allowed it' : 'Try again'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _modeChip({
    required String label,
    required bool selected,
    required Color color,
    required VoidCallback onTap,
  }) {
    return InkWell(
      onTap: onTap,
      borderRadius: BorderRadius.circular(999),
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 7),
        decoration: BoxDecoration(
          color: selected ? color : Colors.transparent,
          borderRadius: BorderRadius.circular(999),
        ),
        child: Text(
          label,
          style: TextStyle(
            color: selected ? Colors.white : Colors.white70,
            fontSize: 12.5,
            fontWeight: FontWeight.w600,
          ),
        ),
      ),
    );
  }

  static String _timeOf(DateTime at) =>
      '${at.hour.toString().padLeft(2, '0')}:${at.minute.toString().padLeft(2, '0')}:${at.second.toString().padLeft(2, '0')}';

  Widget _historyView() {
    if (_history.isEmpty) {
      return const Center(
        child: Text(
          'No scans yet this session.',
          style: TextStyle(color: Colors.white70, fontSize: 14),
        ),
      );
    }
    return Column(
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(16, 10, 8, 0),
          child: Row(
            children: [
              Text(
                '${_history.length} ${_history.length == 1 ? 'scan' : 'scans'} this session',
                style: const TextStyle(color: Colors.white54, fontSize: 12),
              ),
              const Spacer(),
              TextButton.icon(
                onPressed: () {
                  // Clears the on-phone log only; nothing already rung up
                  // in the portal's sale is touched.
                  setState(() => _history.clear());
                },
                style: TextButton.styleFrom(
                  foregroundColor: Colors.white70,
                  padding: const EdgeInsets.symmetric(horizontal: 10),
                  tapTargetSize: MaterialTapTargetSize.shrinkWrap,
                ),
                icon: const Icon(Icons.delete_sweep_outlined, size: 17),
                label: const Text('Clear', style: TextStyle(fontSize: 12.5)),
              ),
            ],
          ),
        ),
        Expanded(child: _historyList()),
      ],
    );
  }

  Widget _historyList() {
    return ListView.separated(
      padding: const EdgeInsets.fromLTRB(16, 12, 16, 12),
      itemCount: _history.length,
      separatorBuilder: (context, index) =>
          const Divider(color: Colors.white12, height: 12),
      itemBuilder: (context, index) {
        final entry = _history[index];
        return Row(
          children: [
            // sending → delivered ("sent") → the portal's verdict: rung up
            // ("added") or not matched/blocked ("unknown").
            Icon(
              entry.status == 'added'
                  ? Icons.check_circle
                  : entry.status == 'failed'
                  ? Icons.error
                  : entry.status == 'unknown'
                  ? Icons.help_outline
                  : entry.status == 'queued'
                  ? Icons.schedule
                  : entry.status == 'sent'
                  ? Icons.cloud_done_outlined
                  : Icons.hourglass_top,
              size: 16,
              color: entry.status == 'failed'
                  ? adhelRed
                  : entry.status == 'added'
                  ? Colors.greenAccent
                  : entry.status == 'unknown' || entry.status == 'queued'
                  ? const Color(0xFFF59E0B)
                  : Colors.white54,
            ),
            const SizedBox(width: 10),
            Expanded(
              child: Text(
                entry.code,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: Colors.white,
                  fontFamily: 'monospace',
                  fontSize: 13.5,
                ),
              ),
            ),
            if (entry.register) ...[
              const SizedBox(width: 8),
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 2),
                decoration: BoxDecoration(
                  color: _registerBlue.withValues(alpha: 0.25),
                  borderRadius: BorderRadius.circular(999),
                ),
                child: const Text(
                  'product',
                  style: TextStyle(color: Colors.white, fontSize: 10.5),
                ),
              ),
            ],
            const SizedBox(width: 10),
            Text(
              _timeOf(entry.at),
              style: const TextStyle(color: Colors.white54, fontSize: 12),
            ),
          ],
        );
      },
    );
  }

  /// Hands the APK link to the browser, which is what asks to install it.
  /// launchUrl's answer used to be thrown away, so a phone that could not
  /// open the link looked exactly like one that had started downloading.
  Future<void> _openDownload(UpdateInfo update) async {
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
    ScaffoldMessenger.of(context).showSnackBar(
      SnackBar(
        content: Text(
          'Could not open the download. Visit ${update.downloadUrl}',
        ),
      ),
    );
  }

  /// Tappable strip when a newer APK is published; X dismisses that version
  /// for the session.
  Widget _updateBanner() {
    final update = _update;
    if (update == null || _dismissedVersion == update.version) {
      return const SizedBox.shrink();
    }
    return Material(
      color: const Color(0xFF1D4ED8),
      child: InkWell(
        onTap: () => unawaited(_openDownload(update)),
        child: Padding(
          padding: const EdgeInsets.only(left: 14, top: 2, bottom: 2),
          child: Row(
            children: [
              const Icon(Icons.system_update, size: 15, color: Colors.white),
              const SizedBox(width: 8),
              Expanded(
                child: Text(
                  'Update ${update.version} available — tap to download.',
                  style: const TextStyle(color: Colors.white, fontSize: 12),
                ),
              ),
              IconButton(
                icon: const Icon(Icons.close, size: 16, color: Colors.white70),
                tooltip: 'Dismiss',
                onPressed: () =>
                    setState(() => _dismissedVersion = update.version),
              ),
            ],
          ),
        ),
      ),
    );
  }

  /// Thin warning strip when no portal tab is open to receive anything.
  /// Shown on the two tabs that write THROUGH the portal — Scan, where a
  /// code has to be rung up, and Cart, where every control is a command
  /// the portal has to apply. It used to be Scan only, which meant cart
  /// edits were dropped in silence: the command sits in scan_events, no
  /// portal ever claims it, and the line simply never changes. Products,
  /// History and Add product reach the database directly, so a banner over
  /// those would only read as "app broken".
  Widget _offlineBanner() {
    if (_tab != 0 && _tab != 2) return const SizedBox.shrink();
    if (_portalOnline != false) return const SizedBox.shrink();
    return Container(
      width: double.infinity,
      color: const Color(0xFF7C2D12),
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 8),
      child: Row(
        children: [
          const Icon(Icons.wifi_off, size: 15, color: Color(0xFFFED7AA)),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              _tab == 2
                  ? 'Portal is not open on the PC — cart changes will not apply.'
                  : 'Portal is not open on the PC — scans will not ring up.',
              style: const TextStyle(color: Color(0xFFFED7AA), fontSize: 12),
            ),
          ),
        ],
      ),
    );
  }

  /// The floating feedback pill, drawn over whichever tab is showing.
  Widget _pillOverlay() {
    return Positioned(
      left: 16,
      right: 16,
      bottom: 64,
      child: IgnorePointer(
        child: AnimatedOpacity(
          opacity: _pillText != null ? 1 : 0,
          duration: const Duration(milliseconds: 180),
          child: Center(
            child: Container(
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 6),
              decoration: BoxDecoration(
                color: _pillOk
                    ? const Color(0xFF16A34A)
                    : const Color(0xFFB45309),
                borderRadius: BorderRadius.circular(999),
              ),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Icon(
                    _pillOk ? Icons.check : Icons.info_outline,
                    size: 13,
                    color: Colors.white,
                  ),
                  const SizedBox(width: 5),
                  Flexible(
                    child: Text(
                      _pillText ?? '',
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 11.5,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: Colors.black,
      appBar: AppBar(
        backgroundColor: Colors.black,
        foregroundColor: Colors.white,
        title: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            const Text('Adhel Scanner'),
            const SizedBox(width: 10),
            if (_portalOnline != null)
              Tooltip(
                message: _portalOnline! ? 'Portal connected' : 'Portal offline',
                child: Container(
                  width: 9,
                  height: 9,
                  decoration: BoxDecoration(
                    shape: BoxShape.circle,
                    color: _portalOnline!
                        ? Colors.greenAccent
                        : const Color(0xFFF59E0B),
                  ),
                ),
              ),
          ],
        ),
        actions: [
          IconButton(
            icon: const Icon(Icons.flashlight_on_outlined),
            tooltip: 'Torch',
            // Only meaningful while the camera view is on screen; with the
            // camera stopped on other tabs the toggle would silently no-op
            // (or leave the light burning with no visual feedback).
            onPressed: _tab == 0
                ? () => unawaited(_controller.toggleTorch().catchError((_) {}))
                : null,
          ),
          IconButton(
            icon: const Icon(Icons.account_circle_outlined),
            tooltip: 'Account',
            // Signing out used to live here as a bare icon beside the
            // torch, one mis-tap from ending the shift's session with no
            // confirmation. It now sits behind the page that can also say
            // who is signed in, which role they hold, and what version the
            // phone is running.
            onPressed: () => Navigator.of(context).push(
              MaterialPageRoute(
                builder: (_) => AccountScreen(portalOnline: _portalOnline),
              ),
            ),
          ),
        ],
      ),
      /* IndexedStack keeps every tab alive, so flipping to the cart and
         back never restarts the camera or loses the session's history. */
      body: Column(
        children: [
          _updateBanner(),
          _offlineBanner(),
          Expanded(
            child: Stack(
              children: [
                IndexedStack(
                  index: _tab,
                  children: [
                    _scanView(),
                    ProductsScreen(key: _products, staff: widget.staff),
                    _cartView(),
                    _historyView(),
                  ],
                ),
                _pillOverlay(),
              ],
            ),
          ),
        ],
      ),
      bottomNavigationBar: NavigationBarTheme(
        data: NavigationBarThemeData(
          backgroundColor: Colors.black,
          indicatorColor: adhelRed.withValues(alpha: 0.28),
          labelTextStyle: const WidgetStatePropertyAll(
            TextStyle(color: Colors.white70, fontSize: 12),
          ),
          iconTheme: const WidgetStatePropertyAll(
            IconThemeData(color: Colors.white),
          ),
        ),
        child: NavigationBar(
          selectedIndex: _tab,
          onDestinationSelected: (index) {
            setState(() => _tab = index);
            // Opening the Products tab is the moment its numbers are about
            // to be trusted, so that is the moment to check their age.
            if (index == 1) _products.currentState?.reloadIfStale();
            // Camera off while reading the cart or history: no accidental
            // scans, no torch left burning, no battery drain. The screen
            // only stays forced awake while actually scanning.
            _setCameraActive(index == 0);
            if (index == 0) {
              unawaited(WakelockPlus.enable());
            } else {
              unawaited(WakelockPlus.disable());
            }
          },
          destinations: [
            const NavigationDestination(
              icon: Icon(Icons.qr_code_scanner),
              label: 'Scan',
            ),
            const NavigationDestination(
              icon: Icon(Icons.inventory_2_outlined),
              label: 'Products',
            ),
            NavigationDestination(
              icon: Badge(
                isLabelVisible: _cartOpen && _cartLines.isNotEmpty,
                backgroundColor: adhelRed,
                label: Text('${_cartLines.length}'),
                child: const Icon(Icons.shopping_cart_outlined),
              ),
              label: 'Cart',
            ),
            const NavigationDestination(
              icon: Icon(Icons.history),
              label: 'History',
            ),
          ],
        ),
      ),
    );
  }
}
