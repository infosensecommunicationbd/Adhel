# Adhel Scanner

Adhel Mart's phone barcode scanner — the companion app for the staff
portal's sale workflow. Staff sign in with the portal account, point the
camera at a barcode, and the item rings up in the portal's open sale.
The cart tab mirrors that sale live and can edit it: quantity steps,
exact quantities, unit switches (kg↔gm, ltr↔ml, piece↔dozen), negotiated
line totals, and removals.

## How it talks to the portal

- **Phone → portal**: every scan and cart edit is one row in the
  `scan_events` queue table (`code` for scans, `payload` jsonb for edits).
  The portal claims each row by delete, applies it to its sale, and is the
  only writer of the sale — this app never touches the catalog or stock.
- **Portal → phone**: the portal publishes its open sale to `live_carts`
  (one row per staff account) and stamps scan verdicts onto
  `last_event`; the app subscribes and renders. The app never mutates its
  local cart copy, so the two screens cannot drift.
- **Presence**: the portal announces itself on the `portal-presence`
  realtime channel; the app shows a connected dot and warns when no
  portal is open to receive scans.

## Code layout

- `lib/main.dart` — entrypoint, app shell, auth gate. The gate checks the
  account is active staff before handing over the workspace, the same test
  the portal runs; a lookup that cannot reach the server lets the session
  through rather than stranding a staffer mid-shift.
- `lib/login_screen.dart` — staff sign-in.
- `lib/staff_profile.dart` — the `profiles` row and what it means.
- `lib/account_screen.dart` — who is signed in, connection, version,
  manual update check, change password, sign out.
- `lib/scanner_screen.dart` — camera, cart mirror + controls, history.
- `lib/products_screen.dart` — the catalog reference list.
- `lib/product_detail_screen.dart` — one variant in full.
- `lib/stock_adjust.dart` — counting a shelf and correcting the figure, the
  app's only write to inventory.
- `lib/edit_product_screen.dart` — correcting a product from the phone.
- `lib/vendor_link.dart` — which vendor supplies a variant. The link is per
  VARIANT (`supplier_products` is unique on supplier_id + variant_id), which
  is why the web offers a vendor on Add product and Edit variant but hides it
  on Edit product: a product's variants can come from different vendors.
- `lib/add_product_screen.dart` — fast product entry.
- `lib/cart_sale.dart` — completing a walk-in cash sale.
- `lib/catalog_row.dart` — the shared row shape.
- `lib/logic.dart` — pure rules (scan gating, cart ordering, event
  filtering, freshness wording, version compare). Unit-tested; keep it free
  of Flutter imports.
- `lib/update_check.dart` — release discovery against the storefront's
  public update manifest.

```sh
flutter test      # logic tests
flutter analyze
```

## Building and releasing

```sh
flutter build apk --release --split-per-abi
# → build/app/outputs/flutter-apk/app-arm64-v8a-release.apk
```

Releases ride the Adhel repo's normal deploy — no extra repo, no extra
service. The app checks
`https://adhel-one.vercel.app/app/version.json` at launch and shows an
update banner when the manifest names a newer version. To ship:

1. Bump `version:` in `pubspec.yaml` (e.g. `0.9.0+10`) and build.
2. Copy the arm64 APK to `Adhel/public/app/AdhelScanner.apk` and set the
   new version number in `Adhel/public/app/version.json`.
3. Push Adhel to main — the deploy publishes both, and phones on older
   versions start showing the banner.

The manifest version must match the pubspec version (before the `+`) —
the in-app banner compares the two. `tests/scanner-release.test.mjs` in the
Adhel repo asserts it, along with there being exactly one APK in
`public/app` and the manifest carrying release notes, so a half-finished
release fails `npm test` instead of shipping quietly.

**Always `--split-per-abi`.** Flutter offsets the versionCode per ABI
(arm64 = 2000 + the build number after `+`), so build 13 shipped as
versionCode 2013. A plain `flutter build apk --release` would emit a bare
versionCode and Android would refuse to install it over the copy already on
the phone. The build number must also rise every release.

Signing is what makes an update installable at all — see
`android/SIGNING.md`. The keystore is deliberately outside the repository.
