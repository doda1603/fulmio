#!/bin/bash
# Builds SuperWetter with the Apple Development certificate from Xcode and installs it to ~/Applications.
set -euo pipefail
cd "$(dirname "$0")"

export DEVELOPER_DIR="${DEVELOPER_DIR:-/Applications/Xcode.app/Contents/Developer}"

# The team ID is in the certificate. The widget does not need a provisioning profile.
subject=$(security find-certificate -c "Apple Development" -p 2>/dev/null | openssl x509 -noout -subject 2>/dev/null || true)
team=$(printf '%s' "$subject" | sed -nE 's/.*OU ?= ?([A-Z0-9]{10}).*/\1/p')
if [ -z "$team" ]; then
  echo "Kein Apple-Development-Zertifikat gefunden. In Xcode unter Einstellungen > Apple Accounts anlegen." >&2
  exit 1
fi

xcodebuild -project SuperWetter.xcodeproj -scheme SuperWetter -configuration Release -derivedDataPath build \
  DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Manual CODE_SIGN_IDENTITY="Apple Development" -quiet build

lsregister=/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister
built=build/Build/Products/Release/SuperWetter.app
app="$HOME/Applications/SuperWetter.app"

mkdir -p "$HOME/Applications"
pkill -x SuperWetter || true
rm -rf "$app"
ditto "$built" "$app"
# Xcode registers its build output too. A second copy with the same identifier confuses the widget service.
"$lsregister" -u "$built"
rm -rf "$built"
"$lsregister" -f -R -trusted "$app"
open "$app"
echo "Installiert: $app"
