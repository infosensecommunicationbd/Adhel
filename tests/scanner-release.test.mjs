/* The phone scanner's update feed is a hand-assembled release: someone bumps
   pubspec.yaml, builds, copies one APK into public/app/ and edits
   version.json. Every one of those steps has been forgotten at least once,
   and each failure is silent in a different way:

   - version.json naming an older version than the APK: no phone is ever
     offered the update, because the in-app banner compares the manifest
     against the running build and sees nothing newer.
   - version.json naming a version no APK matches: every phone is offered a
     download that installs the version it already has.
   - a stale APK left beside the current one: the wrong file gets published.

   None of that shows up in a build or a lint, so it is asserted here. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const manifest = JSON.parse(
  readFileSync(join(root, "public/app/version.json"), "utf8"),
);
const pubspec = readFileSync(
  join(root, "adhel-scanner/pubspec.yaml"),
  "utf8",
);

/* `version: 1.2.0+14` — the part before the `+` is what the app reports as
   its version and what the manifest has to match. */
const pubspecVersion = /^version:\s*([0-9]+(?:\.[0-9]+)*)\+([0-9]+)\s*$/m.exec(
  pubspec,
);

test("pubspec carries a version and a build number", () => {
  assert.ok(
    pubspecVersion,
    "adhel-scanner/pubspec.yaml must declare `version: <x.y.z>+<build>`",
  );
});

test("the published manifest names the version that was built", () => {
  assert.equal(
    manifest.version,
    pubspecVersion[1],
    "public/app/version.json version must equal pubspec's version before the `+`",
  );
});

test("the manifest points at the APK this repo actually serves", () => {
  assert.equal(
    manifest.url,
    "https://adhel-one.vercel.app/app/AdhelScanner.apk",
    "the download URL must be the Vercel deployment's own copy",
  );
});

test("exactly one APK is published, and it is the one the manifest names", () => {
  const apks = readdirSync(join(root, "public/app")).filter((name) =>
    name.toLowerCase().endsWith(".apk"),
  );
  assert.deepEqual(
    apks,
    ["AdhelScanner.apk"],
    "public/app must hold exactly one APK — old builds are replaced, never kept alongside",
  );
});

test("the manifest says what changed", () => {
  /* Staff are asked to install this; a release with no notes gives them
     nothing to decide on, and the app now renders these words. */
  assert.equal(typeof manifest.notes, "string");
  assert.ok(
    manifest.notes.trim().length > 20,
    "version.json must carry release notes",
  );
});
