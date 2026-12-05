import 'package:flutter/material.dart';

/// The storefront's brand red (--red in the portal's globals.css). It keeps
/// every FILL, ring and spinner, where a saturated hue is doing a shape's
/// job and contrast is not the question.
const adhelRed = Color(0xFFD41520);

/// The same hue lifted in lightness, for TEXT. adhelRed on black measures
/// about 4.0:1 — under AA at the sizes this app uses, and the first thing to
/// wash out under shop light. Same 357 degree hue, so it never reads as a
/// second accent colour.
const adhelRedText = Color(0xFFFF6B72);

/// Stock states. Everywhere these appear they are paired with an icon AND a
/// word: colour never carries the meaning by itself, because a glare-washed
/// screen and a colour-blind reader both lose it.
///
/// "In stock" is the boring answer — it is true of most of the catalog, most
/// of the time — so it must not shout. The old mint (#4ADE80) measured about
/// 12:1 on black, brighter than either alert state, and a scroll through the
/// list was a wall of green pulling the eye away from the two rows that
/// actually wanted attention. This sage sits at roughly 6.9:1: still well
/// clear of AA at these sizes, but quiet enough that Low and Out are what
/// stand out.
const stockOk = Color(0xFF6E9E7F);
const stockLow = Color(0xFFFFC107);

/// The text ramp. The white38 / white30 / white24 literals these replace sat
/// at 3.4:1 and below on black — fine at a desk, gone in a shop with the
/// door open.
const kPrimaryText = Colors.white;
const kLabelText = Color(0xB3FFFFFF);
const kMutedText = Color(0x8AFFFFFF);

/// Surfaces: the card fill and the hairline that separates rows inside one.
const kCardFill = Color(0x0FFFFFFF);
const kHairline = Color(0x1FFFFFFF);
