// Tests for describeLoadError: the Products tab must say what really failed
// instead of always blaming the internet connection.

import 'dart:async';
import 'dart:io';

import 'package:adhel_scanner/load_error.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

void main() {
  test('offline errors keep the friendly internet line', () {
    expect(describeLoadError(const SocketException('no route')),
        'Could not load products. Check the internet connection.');
    expect(describeLoadError(TimeoutException('slow')),
        contains('Check the internet connection'));
  });

  test('a permission error shows the code and the server message', () {
    final text = describeLoadError(const PostgrestException(
        message: 'permission denied for table product_variants',
        code: '42501'));
    expect(text, contains('42501'));
    expect(text, contains('permission denied for table product_variants'));
    expect(text, isNot(contains('Check the internet connection')));
  });

  test('a parse error is named, not blamed on the network', () {
    final text = describeLoadError(const FormatException('bad json'));
    expect(text, contains('FormatException'));
    expect(text, isNot(contains('internet')));
  });
}