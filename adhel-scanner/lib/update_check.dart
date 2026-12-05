// Update discovery. Releases ride the same pipeline as everything else:
// the APK and a small version manifest live in the Adhel repo's public/
// folder, so pushing the site to main also publishes the update. The
// manifest is plain JSON:
// {"version": "0.8.1", "url": "https://…apk", "notes": "what changed"}.
// Any failure — offline, file missing, bad JSON — just means "no update
// banner today"; a manual check from the Account screen tells the reader
// that much apart, because there `null` has to be reported rather than
// silently swallowed.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

const _manifestUrl = 'https://adhel-one.vercel.app/app/version.json';

class UpdateInfo {
  const UpdateInfo({
    required this.version,
    required this.downloadUrl,
    required this.notes,
  });

  /// The published version, e.g. "0.8.1".
  final String version;

  /// Direct APK download.
  final String downloadUrl;

  /// What changed, as written in the manifest. The feed has always carried
  /// this and the app has always thrown it away, so staff were asked to
  /// install an update that would not say what it did. Empty when the
  /// manifest omits it — never invented.
  final String notes;
}

Future<UpdateInfo?> fetchLatestRelease() async {
  HttpClient? client;
  try {
    client = HttpClient()..connectionTimeout = const Duration(seconds: 8);
    /* connectionTimeout only bounds getting the socket open. A captive
       portal or a stalled response can hold the body open indefinitely, and
       the Account page's manual check awaits this: its spinner would run
       forever and its own button stay disabled, with no way back but
       leaving the page. The whole exchange gets a ceiling. */
    final request = await client
        .getUrl(Uri.parse(_manifestUrl))
        .timeout(const Duration(seconds: 10));
    final response = await request.close().timeout(
      const Duration(seconds: 10),
    );
    if (response.statusCode != 200) return null;
    final body = await response
        .transform(utf8.decoder)
        .join()
        .timeout(const Duration(seconds: 10));
    final json = jsonDecode(body);
    if (json is! Map) return null;
    final version = '${json['version'] ?? ''}'.trim();
    final url = '${json['url'] ?? ''}'.trim();
    if (version.isEmpty || url.isEmpty) return null;
    return UpdateInfo(
      version: version,
      downloadUrl: url,
      notes: '${json['notes'] ?? ''}'.trim(),
    );
  } catch (_) {
    return null;
  } finally {
    client?.close(force: true);
  }
}
