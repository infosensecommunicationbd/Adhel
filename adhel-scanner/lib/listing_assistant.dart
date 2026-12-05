// The "Rewrite with AI" button's back end: the same listing assistant the
// staff portal uses, reached through the site's own API route with the
// signed-in staffer's session token. The model never runs on the phone and
// the phone never learns where it runs; the route decides both, exactly as
// it does for the portal, so a draft written here follows the same rules
// (facts only, the shop's own limits) as one written on the PC.
//
// A draft is a suggestion. Nothing is saved until the product form is
// saved, and the description field stays editable after the fill.

import 'dart:async';
import 'dart:convert';
import 'dart:io';

/// The site's route. The canonical host, not the Vercel one: the site
/// redirects every *.vercel.app page request to www, and the API is the
/// one place that host is not supposed to be handed out anyway.
const _listingUrl = 'https://www.adhelmart.com/api/listing-assistant';

/// The route allows a local model up to 90 seconds; the phone waits a
/// little longer than that so a slow answer is not thrown away at the
/// last moment, but not forever.
const _timeout = Duration(seconds: 100);

class ListingDraft {
  const ListingDraft({
    required this.description,
    required this.seoTitle,
    required this.seoDescription,
    required this.tags,
    required this.how,
  });

  final String description;
  final String seoTitle;
  final String seoDescription;
  final List<String> tags;

  /// What the draft was written from, in the portal's own words, so the
  /// snackbar can say "from your details only" rather than implying the
  /// internet was consulted when it was not.
  final String how;
}

/// Asks the site for a draft. Throws an Exception whose message is fit to
/// show: the route's own message where it gave one, otherwise a short
/// phrase for the failure the phone can see (offline, timed out).
Future<ListingDraft> draftListing({
  required String accessToken,
  required String name,
  String? brand,
  String? category,
  String? unit,
  List<String> variants = const [],
  String? existingDescription,
}) async {
  final body = <String, dynamic>{
    'name': name.trim(),
    if (brand != null && brand.trim().isNotEmpty) 'brand': brand.trim(),
    if (category != null && category.trim().isNotEmpty)
      'category': category.trim(),
    if (unit != null && unit.trim().isNotEmpty) 'unit': unit.trim(),
    if (variants.isNotEmpty)
      'variants': [
        for (final variant in variants)
          if (variant.trim().isNotEmpty) variant.trim(),
      ],
    if (existingDescription != null && existingDescription.trim().isNotEmpty)
      'existing_description': existingDescription.trim(),
  };

  HttpClient? client;
  try {
    client = HttpClient()..connectionTimeout = const Duration(seconds: 15);
    final request = await client
        .postUrl(Uri.parse(_listingUrl))
        .timeout(const Duration(seconds: 15));
    request.headers.contentType = ContentType.json;
    request.headers.set(HttpHeaders.authorizationHeader, 'Bearer $accessToken');
    request.headers.set(HttpHeaders.acceptHeader, 'application/json');
    request.write(jsonEncode(body));
    final response = await request.close().timeout(_timeout);
    final text = await response
        .transform(utf8.decoder)
        .join()
        .timeout(const Duration(seconds: 15));
    final json = text.isEmpty ? null : jsonDecode(text);
    final map = json is Map ? json : const <String, dynamic>{};
    if (response.statusCode != 200 || map['draft'] is! Map) {
      final message = '${map['message'] ?? ''}'.trim();
      throw Exception(
        message.isNotEmpty
            ? message
            : 'The draft could not be written just now.',
      );
    }
    final draft = map['draft'] as Map;
    final rawTags = draft['tags'];
    final tags = <String>[
      if (rawTags is List)
        for (final tag in rawTags)
          if ('$tag'.trim().isNotEmpty) '$tag'.trim().toLowerCase(),
    ];
    final sources = map['sources'];
    final how = map['searched'] == true
        ? 'a web search'
        : (sources is List && sources.isNotEmpty)
        ? 'the link given'
        : 'your details only';
    return ListingDraft(
      description: '${draft['description'] ?? ''}'.trim(),
      seoTitle: '${draft['seoTitle'] ?? ''}'.trim(),
      seoDescription: '${draft['seoDescription'] ?? ''}'.trim(),
      tags: tags.toSet().toList(),
      how: how,
    );
  } on TimeoutException {
    throw Exception('The assistant took too long. Try again in a moment.');
  } on SocketException {
    throw Exception('No connection to the shop site. Check the internet.');
  } finally {
    client?.close(force: true);
  }
}
