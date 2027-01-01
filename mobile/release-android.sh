#!/bin/bash
# Builds the version for Google Play, signed with the upload key (see README.md, "Google Play").
#
#   ./release-android.sh --new-key   once, makes the key
#   ./release-android.sh             builds the app bundle
set -euo pipefail
cd "$(dirname "$0")"

key_file=upload-key.p12 key_item="Fulmio upload key" key_alias=upload
source scripts/android.sh

if [ "${1:-}" = --new-key ]; then
  new_key
  echo "Danach baut ./release-android.sh die Fassung für Google Play."
  exit 0
fi
[ $# -eq 0 ] || stop "Unbekannt: $1. Es gibt nur --new-key."

open_key
ready
build_page
(cd android && ./gradlew bundlePlayRelease -q)

bundle=android/app/build/outputs/bundle/playRelease/app-play-release.aab
signed=$("$keytool" -printcert -jarfile "$bundle" | grep -m1 'SHA256:' | sed 's/.*SHA256: *//' | tr -d ' \t\r' || true)
[ -n "$signed" ] && [ "$signed" = "$(fingerprint)" ] || stop "Die Fassung ist nicht mit dem Schlüssel signiert, so nimmt Google Play sie nicht."

echo
echo "Fertig zum Hochladen: $PWD/$bundle"
if [ ${#missing[@]} -gt 0 ]; then
  echo
  echo "Noch nichts für alle: In frontend/.env fehlt ${missing[*]}."
  echo "Ohne die Angaben zu dir (VITE_LEGAL_…) sind Impressum und Datenschutz in der App nur ein Entwurf."
fi
