#!/bin/bash
# Builds the version for Google Play, signed with the upload key (see README.md, "Google Play").
#
#   ./release-android.sh --new-key   once, makes the key
#   ./release-android.sh             builds the app bundle
#
# The key lies outside of the project and its password in the keychain of the Mac. Somewhere else, FULMIO_KEYSTORE
# names the file and FULMIO_KEYSTORE_PASSWORD the password.
set -euo pipefail
cd "$(dirname "$0")"

export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export FULMIO_KEYSTORE="${FULMIO_KEYSTORE:-$HOME/.fulmio/upload-key.p12}"
keytool="$JAVA_HOME/bin/keytool"
# Written ${item} in texts: the Bash of macOS takes a „ or “ right behind a name for a part of it
item="Fulmio upload key"

stop() {
  printf '%s\n' "$@" >&2
  exit 1
}

if [ "${1:-}" = --new-key ]; then
  [ ! -e "$FULMIO_KEYSTORE" ] || stop "Es gibt schon einen Schlüssel: $FULMIO_KEYSTORE" "Google Play nimmt nur den, der dort bekannt ist. Deshalb bleibt er, wie er ist."
  keep=NO
  if [ -z "${FULMIO_KEYSTORE_PASSWORD:-}" ]; then
    ! security find-generic-password -s "$item" >/dev/null 2>&1 || stop "Im Schlüsselbund steht schon ein Passwort („${item}“), aber die Datei dazu fehlt: $FULMIO_KEYSTORE" "Hol sie aus einer Sicherung. Gibt es keine, lösch den Eintrag im Schlüsselbund und fang neu an."
    FULMIO_KEYSTORE_PASSWORD=$(openssl rand -hex 24)
    keep=YES
  fi
  export FULMIO_KEYSTORE_PASSWORD
  (umask 077 && mkdir -p "$(dirname "$FULMIO_KEYSTORE")")
  (umask 077 && "$keytool" -genkeypair -keystore "$FULMIO_KEYSTORE" -storetype PKCS12 -storepass:env FULMIO_KEYSTORE_PASSWORD \
    -alias upload -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Fulmio")
  if [ $keep = YES ]; then
    # Through stdin, so that it does not show up in the list of processes
    printf 'add-generic-password -a upload -s "%s" -w "%s"\n' "$item" "$FULMIO_KEYSTORE_PASSWORD" | security -i || true
    if [ "$(security find-generic-password -s "$item" -w 2>/dev/null)" != "$FULMIO_KEYSTORE_PASSWORD" ]; then
      rm "$FULMIO_KEYSTORE" # nobody could ever open it
      stop "Das Passwort ließ sich nicht im Schlüsselbund ablegen, es gibt deshalb auch keinen Schlüssel."
    fi
  fi
  cat <<TEXT

Der Schlüssel liegt in $FULMIO_KEYSTORE, sein Passwort im Schlüsselbund unter „${item}“.
Sichere beides außerhalb dieses Macs, aber nie im Projekt: Das ist öffentlich.
Danach baut ./release-android.sh die Fassung für Google Play.
TEXT
  exit 0
fi
[ $# -eq 0 ] || stop "Unbekannt: $1. Es gibt nur --new-key."

[ -e "$FULMIO_KEYSTORE" ] || stop "Kein Schlüssel unter $FULMIO_KEYSTORE." "Beim allerersten Mal: ./release-android.sh --new-key" "Gibt es schon einen, etwa auf einem anderen Mac, kopier ihn dorthin."
export FULMIO_KEYSTORE_PASSWORD="${FULMIO_KEYSTORE_PASSWORD:-$(security find-generic-password -s "$item" -w 2>/dev/null || true)}"
[ -n "$FULMIO_KEYSTORE_PASSWORD" ] || stop "Kein Passwort für den Schlüssel im Schlüsselbund („${item}“)."
# Now rather than after minutes of building
"$keytool" -list -keystore "$FULMIO_KEYSTORE" -storepass:env FULMIO_KEYSTORE_PASSWORD -alias upload >/dev/null 2>&1 || stop "Das Passwort passt nicht zum Schlüssel $FULMIO_KEYSTORE."

[ -z "${FULMIO_API:-}" ] || stop "FULMIO_API ist nur zum Ausprobieren da. Was in den Store geht, nimmt die richtige Adresse."
[ -e android/app/google-services.json ] || stop "android/app/google-services.json fehlt, die App hätte keine Meldungen. Siehe README.md."

missing=()
for name in VITE_LEGAL_NAME VITE_LEGAL_STREET VITE_LEGAL_CITY VITE_LEGAL_REGION VITE_LEGAL_DATABASE VITE_LEGAL_BACKUPS VITE_CARTO_KEY; do
  [ -n "${!name:-}" ] || grep -qE "^$name=.+" ../frontend/.env 2>/dev/null || missing+=("$name")
done

[ -d node_modules ] || npm ci --no-audit --no-fund
# Before the page is built, it carries the list. Stops at a license nobody has looked at yet
(cd android && ./gradlew -q :app:licenses)
node scripts/build.mjs
(cd android && ./gradlew bundleRelease -q)

bundle=android/app/build/outputs/bundle/release/app-release.aab
print() { grep -m1 'SHA256:' | tr -d ' \t'; }
signed=$("$keytool" -printcert -jarfile "$bundle" | print || true)
own=$("$keytool" -list -v -keystore "$FULMIO_KEYSTORE" -storepass:env FULMIO_KEYSTORE_PASSWORD -alias upload | print)
[ -n "$signed" ] && [ "$signed" = "$own" ] || stop "Die Fassung ist nicht mit dem Schlüssel signiert, so nimmt Google Play sie nicht."

echo
echo "Fertig zum Hochladen: $PWD/$bundle"
if [ ${#missing[@]} -gt 0 ]; then
  echo
  echo "Noch nichts für alle: In frontend/.env fehlt ${missing[*]}."
  echo "Ohne die Angaben zu dir (VITE_LEGAL_…) sind Impressum und Datenschutz in der App nur ein Entwurf."
fi
