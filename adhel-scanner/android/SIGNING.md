# Release signing

Android will only let a downloaded APK replace an installed app when both
are signed with the **same key**. That makes this key, not the source, the
thing that keeps the in-app update path alive: lose it and every future
release fails to install with "app not installed", and the shop's phone has
to uninstall Adhel Scanner — losing its signed-in session — before it can
take another version.

## Where the key is

    C:\Users\Administrator\Documents\AdhelBackups\adhel-scanner-signing.jks

    alias      androiddebugkey
    password   android            (both store and key)
    SHA-1      7C:DD:D5:11:CC:0C:73:CC:0D:55:4D:75:60:6F:67:3A:B5:D9:6A:A5
    valid to   2056-07-07

`android/key.properties` points the release build at it. Both files are
gitignored — a keystore in a public repository would let anyone build an
APK that Android accepts as an update to this app.

This is the same key that signed every release up to and including 1.1.0
(it began life as the machine's Android debug keystore, which is why the
alias reads `androiddebugkey`). Copying it out of `~/.android/` and naming
it explicitly is the whole point of the change: the build no longer depends
on a file that no backup covers and that a re-imaged machine regenerates.

## If key.properties is missing

The build falls back to `~/.android/debug.keystore` so a fresh clone can
still `flutter run --release`. On this machine that is the same key, so the
fallback happens to work — but do not publish a release built that way from
any other machine, because it would be signed with a different key.

## Restoring on a new machine

1. Copy `adhel-scanner-signing.jks` from the backup to the new machine.
2. Create `adhel-scanner/android/key.properties` with `storeFile` pointing
   at it, plus the alias and passwords above.
3. Build as usual; confirm the signature before publishing:

       keytool -printcert -jarfile build/app/outputs/flutter-apk/app-arm64-v8a-release.apk

   The SHA-1 must match the one listed above.
