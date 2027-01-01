#!/bin/bash
# Builds Fulmio as a test app and installs it on the Android device connected to the Mac by cable, or in the running emulator.
set -euo pipefail
cd "$(dirname "$0")"

# Android Studio comes with Java and the Android tools
export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
adb="$ANDROID_HOME/platform-tools/adb"

if ! "$adb" get-state >/dev/null 2>&1; then
  cat >&2 <<'TEXT'
Kein Android-Gerät gefunden, oder es sind mehrere.
1. Auf dem Handy unter Einstellungen > Über das Telefon siebenmal auf die Build-Nummer tippen.
2. Unter Einstellungen > System > Entwickleroptionen „USB-Debugging“ einschalten.
3. Kabel anschließen, entsperren und dem Computer vertrauen. Dann dieses Skript noch einmal starten.
TEXT
  exit 1
fi

node scripts/build.mjs
(cd android && ./gradlew assemblePlayDebug -q)
"$adb" install -r android/app/build/outputs/apk/play/debug/app-play-debug.apk
"$adb" shell am start -n app.fulmio.test/app.fulmio.MainActivity >/dev/null
echo "Installiert als „Fulmio Test“."
