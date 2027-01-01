#!/bin/bash
# Builds the version for the App Store and checks it (see README.md, "App Store").
#
#   ./release-ios.sh                   builds and checks, nothing is sent to the App Store
#   ./release-ios.sh --upload          the same, then sends it to App Store Connect, where it appears under TestFlight
#   TEAM=ABCDE12345 ./release-ios.sh   if there are certificates of several teams
#
# Xcode signs and uploads with the account it is signed in to, so there is no key and no password in here. The first
# time it registers the app, its extension and a certificate for the store in that account.
set -euo pipefail
cd "$(dirname "$0")"

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"
id=app.fulmio

stop() {
  printf '%s\n' "$@" >&2
  exit 1
}

upload=NO
case "${1:-}" in
  '') ;;
  --upload) upload=YES ;;
  *) stop "Unbekannt: $1. Es gibt nur --upload." ;;
esac
[ $# -le 1 ] || stop "Zu viele Angaben. Es gibt nur --upload."

[ -z "${FULMIO_API:-}" ] || stop "FULMIO_API ist nur zum Ausprobieren da. Was in den Store geht, nimmt die richtige Adresse."

# The team ID is in the certificate
subject=$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null || true)
team="${TEAM:-$(printf '%s' "$subject" | sed -nE 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/p')}"
[ -n "$team" ] || stop "Kein Apple-Development-Zertifikat gefunden. In Xcode unter Einstellungen > Apple Accounts anlegen."

missing=()
for name in VITE_LEGAL_NAME VITE_LEGAL_STREET VITE_LEGAL_CITY VITE_LEGAL_REGION VITE_LEGAL_DATABASE VITE_LEGAL_BACKUPS VITE_CARTO_KEY; do
  [ -n "${!name:-}" ] || grep -qE "^$name=.+" ../frontend/.env 2>/dev/null || missing+=("$name")
done
# Apple then only gives this build to testers from the own team, it can never end up in the store
internal=false
[ ${#missing[@]} -eq 0 ] || internal=true

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
archive=build/Fulmio.xcarchive
out=build/release-ios
rm -rf "$archive" "$out"

node scripts/build.mjs
version=$(node -p 'require("../frontend/package.json").version')

echo
echo "Fulmio $version wird für den App Store gebaut, das dauert etwas …"
xcodebuild archive -project ios/App/App.xcodeproj -scheme App -configuration Release -destination 'generic/platform=iOS' \
  -archivePath "$archive" -derivedDataPath build -allowProvisioningUpdates DEVELOPMENT_TEAM="$team" -quiet ||
  stop "" "Der Bau ist gescheitert, der Grund steht darüber." \
    "Geht es um „Accounts“, „profiles“ oder „signing“: Xcode öffnen, Einstellungen > Apple Accounts, dort muss das bezahlte Team angemeldet sein."

# What Xcode should do with the archive: export puts a file here, upload sends it to Apple
options() {
  cat >"$work/$1.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>method</key><string>app-store-connect</string>
	<key>destination</key><string>$1</string>
	<key>teamID</key><string>$team</string>
	<key>signingStyle</key><string>automatic</string>
	<key>manageAppVersionAndBuildNumber</key><false/>
	<key>testFlightInternalTestingOnly</key><$internal/>
</dict>
</plist>
PLIST
}

options export
xcodebuild -exportArchive -archivePath "$archive" -exportPath "$out" -exportOptionsPlist "$work/export.plist" -allowProvisioningUpdates -quiet ||
  stop "" "Das Signieren für den Store ist gescheitert, der Grund steht darüber." \
    "Oft wartet nur ein neuer Vertrag auf deine Zustimmung: https://developer.apple.com/account"

# Look at what would really go out, not at what was meant to
ipa=$(find "$out" -name '*.ipa' | head -1)
[ -n "$ipa" ] || stop "Xcode hat keine App-Datei geschrieben."
unzip -q "$ipa" -d "$work/ipa"
app="$work/ipa/Payload/App.app"
notify="$app/PlugIns/Notify.appex"
value() { plutil -extract "$1" raw -o - "$2" 2>/dev/null || true; }
rights() { codesign -d --entitlements - --xml "$1" 2>/dev/null >"$2" || true; }
rights "$app" "$work/app.rights"
rights "$notify" "$work/notify.rights"

wrong=()
codesign --verify --deep --strict "$app" 2>/dev/null || wrong+=("Die Signatur ist ungültig.")
[ "$(value CFBundleIdentifier "$app/Info.plist")" = $id ] || wrong+=("Die Kennung ist nicht $id.")
[ "$(value CFBundleShortVersionString "$app/Info.plist")" = "$version" ] || wrong+=("Die Version ist nicht $version.")
[ "$(value CFBundleVersion "$app/Info.plist")" = "$(value CFBundleVersion "$notify/Info.plist")" ] || wrong+=("App und Erweiterung haben verschiedene Nummern.")
[ "$(value FulmioPush "$app/Info.plist")" = YES ] && [ "$(value aps-environment "$work/app.rights")" = production ] || wrong+=("Meldungen würden nicht ankommen (aps-environment).")
# Without this the extension cannot open a single message
[ "$(value keychain-access-groups.0 "$work/notify.rights")" = "$team.$id" ] || wrong+=("Die Erweiterung Notify fehlt oder kommt nicht an die Schlüssel.")
[ "$(value get-task-allow "$work/app.rights")" != true ] || wrong+=("Es ist eine Fassung zum Entwickeln.")
[ -z "$(find "$app" -name probe.js)" ] || wrong+=("Die Messung der Test-App ist noch enthalten.")
[ ${#wrong[@]} -eq 0 ] || stop "" "So darf die App nicht hinaus:" "${wrong[@]}"

number=$(value CFBundleVersion "$app/Info.plist")
echo
echo "Fulmio $version ($number) ist gebaut und geprüft: $PWD/$ipa"

if [ $upload = YES ]; then
  echo "Wird zu App Store Connect hochgeladen …"
  options upload
  xcodebuild -exportArchive -archivePath "$archive" -exportPath "$work/upload" -exportOptionsPlist "$work/upload.plist" -allowProvisioningUpdates -quiet ||
    stop "" "Das Hochladen ist gescheitert, der Grund steht darüber. Die häufigsten:" \
      "- In App Store Connect gibt es noch keine App mit der Kennung $id." \
      "- Die Nummer $number war schon einmal dort. Apple nimmt jede nur einmal: version in frontend/package.json erhöhen."
  cat <<TEXT

Hochgeladen. Apple verarbeitet die Fassung jetzt, das dauert meist einige Minuten.
Danach steht sie unter https://appstoreconnect.apple.com bei Fulmio > TestFlight.
TEXT
else
  echo "Hochgeladen ist noch nichts. Das macht ./release-ios.sh --upload."
fi

if [ $internal = true ]; then
  echo
  echo "Nur für interne Tester: In frontend/.env fehlt ${missing[*]}."
  echo "Ohne die Angaben zu dir (VITE_LEGAL_…) sind Impressum und Datenschutz in der App nur ein Entwurf."
  echo "Für den Store die Angaben eintragen, die Version erhöhen und neu bauen."
fi
