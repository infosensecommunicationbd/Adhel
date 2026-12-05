// Turns a failed load into a sentence a person can act on.
//
// The Products tab used to answer EVERY failure with "Check the internet
// connection", so a permission error from the server (HTTP 401/403, Postgres
// 42501) looked exactly like a dead signal and nobody could tell the phone
// was fine and the server was refusing. Genuine offline errors keep the
// friendly line; everything else says what actually happened.

import 'dart:async';
import 'dart:io';

import 'package:supabase_flutter/supabase_flutter.dart';

/// True when the failure is the phone not reaching the server at all.
bool isOfflineError(Object error) {
  if (error is SocketException || error is TimeoutException) return true;
  if (error is HandshakeException || error is TlsException) return true;
  // package:http wraps socket failures in its own ClientException; it is a
  // transitive dependency, so match on the name instead of importing it.
  final type = error.runtimeType.toString();
  if (type == 'ClientException' || type == '_ClientSocketException') {
    return true;
  }
  return false;
}

/// A short, honest reason for [error]. [what] is e.g. "products".
String describeLoadError(Object error, {String what = 'products'}) =>
    _describeFailure(error, verb: 'load', what: what);

/// The same honesty for a write that did not land — a stock receipt, an
/// adjustment. The sheets translate the refusals a counter will actually
/// meet into plain words first; everything else arrives here, so the
/// message a staffer reads is what the server said, never a generic
/// "something went wrong".
String describeSaveError(Object error, {required String what}) =>
    _describeFailure(error, verb: 'save', what: what);

String _describeFailure(
  Object error, {
  required String verb,
  required String what,
}) {
  if (isOfflineError(error)) {
    return 'Could not $verb $what. Check the internet connection.';
  }
  if (error is PostgrestException) {
    final code = (error.code ?? '').trim();
    var message = error.message.trim();
    if (message.length > 140) message = '${message.substring(0, 140)}…';
    final tag = code.isEmpty ? 'server error' : 'error $code';
    final denied = code == '42501' || code == '401' || code == '403';
    return 'Could not $verb $what ($tag): '
        '${message.isEmpty ? 'the server refused the request' : message}'
        '${denied ? '\nYour sign-in works, but the server refused access. Update the app or sign out and in again.' : ''}';
  }
  if (error is AuthException) {
    final status = error.statusCode == null ? '' : ' ${error.statusCode}';
    return 'Could not $verb $what (sign-in$status): ${error.message}\n'
        'Sign out and in again.';
  }
  if (error is FormatException || error is TypeError) {
    return 'Could not read the $what the server sent '
        '(${error.runtimeType}): ${_short('$error')}';
  }
  return 'Could not $verb $what (${error.runtimeType}): ${_short('$error')}';
}

String _short(String text) {
  final flat = text.replaceAll(RegExp(r'\s+'), ' ').trim();
  return flat.length > 160 ? '${flat.substring(0, 160)}…' : flat;
}
