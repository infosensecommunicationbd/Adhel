// The tap-to-zoom view, pumped for real.
//
// It shipped once with the photo squeezed into a strip across the top of a
// black screen. Nothing static could see it: the analyzer was clean, every
// logic test passed, and the mistake was one missing argument — a Stack
// sizes itself to its largest NON-positioned child, and the only one there
// was the 64dp close-button row, so Positioned.fill filled 64dp.
//
// Only a rendered frame can catch that, so here is the frame.

import 'package:adhel_scanner/product_detail_screen.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';

Future<void> pumpViewer(WidgetTester tester, Size screen) async {
  tester.view.physicalSize = screen;
  tester.view.devicePixelRatio = 1.0;
  addTearDown(tester.view.reset);
  await tester.pumpWidget(
    const MaterialApp(
      // A URL that cannot resolve in a test: the errorBuilder path is the
      // one a shop phone hits on a dead connection, and it must lay out too.
      home: PhotoViewer(url: 'https://example.invalid/x.jpg', label: 'Rice'),
    ),
  );
  await tester.pump();
}

void main() {
  testWidgets('the zoom view fills the screen, not just its toolbar', (
    tester,
  ) async {
    const screen = Size(360, 720);
    await pumpViewer(tester, screen);

    final viewer = tester.getSize(find.byType(InteractiveViewer));
    expect(
      viewer.height,
      screen.height,
      reason:
          'the photo area must be the whole screen; a 64dp height means the '
          'Stack sized itself to the close-button row again',
    );
    expect(viewer.width, screen.width);
  });

  testWidgets('the close button stays pinned at the top', (tester) async {
    await pumpViewer(tester, const Size(360, 720));
    final close = tester.getTopLeft(find.byIcon(Icons.close));
    expect(
      close.dy,
      lessThan(120),
      reason: 'expanding the Stack must not stretch the toolbar down it',
    );
  });

  testWidgets('a photo that cannot load says so instead of throwing', (
    tester,
  ) async {
    await pumpViewer(tester, const Size(360, 720));
    await tester.pump(const Duration(seconds: 1));
    expect(tester.takeException(), isNull);
  });
}
