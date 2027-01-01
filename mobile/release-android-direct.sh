#!/bin/bash
# The app for Android without a store: people get it from our own page, and it updates itself (see README.md,
# "Android without a store").
#
#   ./release-android-direct.sh --new-key   once, makes the key
#   ./release-android-direct.sh             builds and checks, nothing leaves the Mac
#   ./release-android-direct.sh --publish   the same, then publishes it on GitHub. From there the server takes it over
#                                           within ten minutes and offers it to all phones
#   ./release-android-direct.sh --scanned   once Google knows this version: from then on phones install it by themselves
set -euo pipefail
cd "$(dirname "$0")"

key_file=app-key.p12 key_item="Fulmio app key" key_alias=fulmio
source scripts/android.sh

publish=NO
case "${1:-}" in
  '') ;;
  --new-key)
    new_key
    cat <<TEXT

WICHTIG: Ohne diesen Schlüssel bekommt niemand, der die App schon hat, je wieder ein Update. Niemand kann ihn ersetzen,
auch Google nicht. Leg Datei und Passwort deshalb gleich an einen zweiten Ort, etwa in deinen Passwortmanager.

Den Fingerabdruck will die Android Developer Console von Google wissen (SHA-256):
$(fingerprint)
TEXT
    exit 0
    ;;
  --publish) publish=YES ;;
  --scanned) publish=SCANNED ;;
  *) stop "Unbekannt: $1. Es gibt nur --new-key, --publish und --scanned." ;;
esac

version=$(node -p 'require("../frontend/package.json").version')
out=build/android-direct

# Which repository, and as whom
github() {
  command -v gh >/dev/null || stop "Das Programm gh von GitHub fehlt: brew install gh, danach gh auth login."
  repository=$(git remote get-url origin | sed -nE 's#^.*github\.com[:/]([^/]+/[^/]+)$#\1#p' | sed 's/\.git$//')
  [ -n "$repository" ] || stop "Das Projekt liegt nicht bei GitHub (git remote get-url origin)."
  # Somebody may be signed in with several accounts, this is the one the project belongs to
  GH_TOKEN=$(gh auth token --user "${repository%%/*}" 2>/dev/null) || stop "gh ist nicht als ${repository%%/*} angemeldet: gh auth login"
  export GH_TOKEN
}

if [ $publish = SCANNED ]; then
  github
  work=$(mktemp -d)
  trap 'rm -rf "$work"' EXIT
  gh release download "v$version" --repo "$repository" --pattern fulmio-android.json --dir "$work" || stop "Version $version ist noch nicht veröffentlicht."
  node -e 'const fs = require("fs"), file = process.argv[1]; fs.writeFileSync(file, JSON.stringify({ ...JSON.parse(fs.readFileSync(file, "utf8")), scanned: true }) + "\n")' "$work/fulmio-android.json"
  gh release upload "v$version" "$work/fulmio-android.json" --repo "$repository" --clobber
  echo "Freigegeben: Handys mit Android 12 und neuer holen sich Fulmio $version jetzt von selbst."
  exit 0
fi

open_key
ready

if [ $publish = YES ]; then
  [ ${#missing[@]} -eq 0 ] || stop "Noch nichts für alle: In frontend/.env fehlt ${missing[*]}."
  github
  commit=$(git rev-parse HEAD)
  # The license promises the source of exactly this version
  [ -z "$(git status --porcelain -- .. ':!ios/App/App.xcodeproj/project.pbxproj')" ] || stop "Es gibt Änderungen, die noch nicht committet sind. Erst committen und pushen, dann veröffentlichen."
  gh api "repos/$repository/commits/$commit" --silent 2>/dev/null || stop "Der letzte Commit ist noch nicht bei GitHub. Erst pushen, dann veröffentlichen."
  ! gh release view "v$version" --repo "$repository" >/dev/null 2>&1 || stop "Version $version ist schon veröffentlicht. Erst version in frontend/package.json erhöhen."
fi

build_page
echo "Fulmio $version wird gebaut, das dauert etwas …"
(cd android && ./gradlew assembleDirectRelease -q)

# Look at what would really go out, not at what was meant to
built=android/app/build/outputs/apk/direct/release/app-direct-release.apk
tools=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
print=$(fingerprint)
facts=$("$tools/aapt2" dump badging "$built")
signed=$("$tools/apksigner" verify --print-certs "$built" | sed -nE 's/.*certificate SHA-256 digest: //p' | head -1)
wrong=()
[ "$signed" = "$(printf '%s' "$print" | tr -d ':' | tr 'A-F' 'a-f')" ] || wrong+=("Sie ist nicht mit dem Schlüssel signiert, kein Handy nähme sie als Update.")
grep -q "^package: name='app.fulmio' .*versionName='$version'" <<<"$facts" || wrong+=("Kennung oder Version stimmen nicht.")
! grep -q "^application-debuggable" <<<"$facts" || wrong+=("Es ist eine Fassung zum Entwickeln.")
for right in REQUEST_INSTALL_PACKAGES UPDATE_PACKAGES_WITHOUT_USER_ACTION; do
  grep -q "android.permission.$right'" <<<"$facts" || wrong+=("Sie könnte sich nicht selbst aktualisieren ($right).")
done
[ ${#wrong[@]} -eq 0 ] || stop "" "So darf die App nicht hinaus:" "${wrong[@]}"

rm -rf "$out"
mkdir -p "$out"
cp "$built" "$out/fulmio.apk"
# What the server checks the file against, and the phones as well
printf '{"version":"%s","size":%s,"sha256":"%s"}\n' "$version" "$(stat -f %z "$out/fulmio.apk")" "$(shasum -a 256 "$out/fulmio.apk" | cut -d' ' -f1)" >"$out/fulmio-android.json"

echo
echo "Fulmio $version ist gebaut und geprüft: $PWD/$out/fulmio.apk"
if [ $publish = NO ]; then
  echo "Veröffentlicht ist noch nichts. Das macht ./release-android-direct.sh --publish."
  [ ${#missing[@]} -eq 0 ] || echo "Dafür fehlt in frontend/.env noch ${missing[*]}."
  exit 0
fi

gh release create "v$version" "$out/fulmio.apk" "$out/fulmio-android.json" --repo "$repository" --target "$commit" --latest --title "Fulmio $version" \
  --notes "The app for Android, without a store. Get it at https://www.fulmio.de/android, the page explains each step. Whoever has it already gets this version by itself."
cat <<TEXT

Veröffentlicht. In spätestens zehn Minuten gibt es Fulmio $version unter https://www.fulmio.de/android, und wer die App
schon hat, bekommt sie angeboten.

Damit sie sich auch von selbst installiert, muss Google sie einmal gesehen haben:
1. Auf einem Android-Gerät installieren und bei der Frage von Google Play Protect „App scannen“ antippen.
2. ./release-android-direct.sh --scanned
TEXT
