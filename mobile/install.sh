#!/bin/bash
# Builds Fulmio as a test app and installs it on the iPhone connected to the Mac by cable.
#
#   ./install.sh                         with any Apple ID, without messages
#   ./install.sh --push                  with messages, Apple only allows that with a paid developer account
#   TEAM=ABCDE12345 ./install.sh --push  if there are certificates of several teams
set -euo pipefail
cd "$(dirname "$0")"

push=NO
[ "${1:-}" = --push ] && push=YES

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

# The team ID is in the certificate
subject=$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null || true)
team="${TEAM:-$(printf '%s' "$subject" | sed -nE 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/p')}"
if [ -z "$team" ]; then
  echo "Kein Apple-Development-Zertifikat gefunden. In Xcode unter Einstellungen > Apple Accounts anlegen." >&2
  exit 1
fi

list=$(mktemp)
trap 'rm -f "$list"' EXIT
xcrun devicectl list devices --json-output "$list" >/dev/null
iphone=$(python3 - "$list" <<'PY'
import json, sys
for device in json.load(open(sys.argv[1]))["result"]["devices"]:
    hardware = device["hardwareProperties"]
    if hardware.get("reality") == "physical" and hardware.get("platform") == "iOS" and device["connectionProperties"].get("pairingState") == "paired":
        print(hardware["udid"])
        break
PY
)
if [ -z "$iphone" ]; then
  cat >&2 <<'TEXT'
Kein iPhone gefunden.
1. iPhone per Kabel anschließen, entsperren und „Diesem Computer vertrauen“ bestätigen.
2. Auf dem iPhone unter Einstellungen > Datenschutz & Sicherheit den Entwicklermodus einschalten, es startet dann neu.
   Der Punkt erscheint erst, wenn es einmal mit Xcode verbunden war: dafür Xcode öffnen, Window > Devices and Simulators.
3. Dieses Skript noch einmal starten.
TEXT
  exit 1
fi

node scripts/build.mjs

xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -destination "id=$iphone" -derivedDataPath build \
  -allowProvisioningUpdates -allowProvisioningDeviceRegistration DEVELOPMENT_TEAM="$team" FULMIO_PUSH="$push" -quiet build
xcrun devicectl device install app --device "$iphone" build/Build/Products/Debug-iphoneos/App.app

cat <<'TEXT'

Installiert als „Fulmio Test“.
Startet sie nicht: Einstellungen > Allgemein > VPN & Geräteverwaltung, dort der eigenen Apple-ID vertrauen.
TEXT
