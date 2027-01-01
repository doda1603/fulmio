# For the release scripts of Android: tools, the key and what has to be there before building. Not to be run by itself.
#
# A key lies outside of the project and its password in the keychain of the Mac. Somewhere else, FULMIO_KEYSTORE names
# the file and FULMIO_KEYSTORE_PASSWORD the password. Before sourcing: key_file, key_item and key_alias.

export JAVA_HOME="${JAVA_HOME:-/Applications/Android Studio.app/Contents/jbr/Contents/Home}"
export ANDROID_HOME="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
export FULMIO_KEYSTORE="${FULMIO_KEYSTORE:-$HOME/.fulmio/$key_file}" FULMIO_KEY_ALIAS="$key_alias"
keytool="$JAVA_HOME/bin/keytool"
# Written ${key_item} in texts: the Bash of macOS takes a „ or “ right behind a name for a part of it

stop() {
  printf '%s\n' "$@" >&2
  exit 1
}

new_key() {
  [ ! -e "$FULMIO_KEYSTORE" ] || stop "Es gibt schon einen Schlüssel: $FULMIO_KEYSTORE" "Updates gehen nur mit dem, der schon in Gebrauch ist. Deshalb bleibt er, wie er ist."
  local keep=NO
  if [ -z "${FULMIO_KEYSTORE_PASSWORD:-}" ]; then
    ! security find-generic-password -s "$key_item" >/dev/null 2>&1 || stop "Im Schlüsselbund steht schon ein Passwort („${key_item}“), aber die Datei dazu fehlt: $FULMIO_KEYSTORE" "Hol sie aus einer Sicherung. Gibt es keine, lösch den Eintrag im Schlüsselbund und fang neu an."
    FULMIO_KEYSTORE_PASSWORD=$(openssl rand -hex 24)
    keep=YES
  fi
  export FULMIO_KEYSTORE_PASSWORD
  (umask 077 && mkdir -p "$(dirname "$FULMIO_KEYSTORE")")
  (umask 077 && "$keytool" -genkeypair -keystore "$FULMIO_KEYSTORE" -storetype PKCS12 -storepass:env FULMIO_KEYSTORE_PASSWORD \
    -alias "$key_alias" -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Fulmio")
  if [ $keep = YES ]; then
    # Through stdin, so that it does not show up in the list of processes
    printf 'add-generic-password -a %s -s "%s" -w "%s"\n' "$key_alias" "$key_item" "$FULMIO_KEYSTORE_PASSWORD" | security -i || true
    if [ "$(security find-generic-password -s "$key_item" -w 2>/dev/null)" != "$FULMIO_KEYSTORE_PASSWORD" ]; then
      rm "$FULMIO_KEYSTORE" # nobody could ever open it
      stop "Das Passwort ließ sich nicht im Schlüsselbund ablegen, es gibt deshalb auch keinen Schlüssel."
    fi
  fi
  printf '\n%s\n%s\n' "Der Schlüssel liegt in $FULMIO_KEYSTORE, sein Passwort im Schlüsselbund unter „${key_item}“." \
    "Sichere beides außerhalb dieses Macs, aber nie im Projekt: Das ist öffentlich."
}

# Now rather than after minutes of building
open_key() {
  [ -e "$FULMIO_KEYSTORE" ] || stop "Kein Schlüssel unter $FULMIO_KEYSTORE." "Beim allerersten Mal: $0 --new-key" "Gibt es schon einen, etwa auf einem anderen Mac, kopier ihn dorthin."
  export FULMIO_KEYSTORE_PASSWORD="${FULMIO_KEYSTORE_PASSWORD:-$(security find-generic-password -s "$key_item" -w 2>/dev/null || true)}"
  [ -n "$FULMIO_KEYSTORE_PASSWORD" ] || stop "Kein Passwort für den Schlüssel im Schlüsselbund („${key_item}“)."
  "$keytool" -list -keystore "$FULMIO_KEYSTORE" -storepass:env FULMIO_KEYSTORE_PASSWORD -alias "$key_alias" >/dev/null 2>&1 || stop "Das Passwort passt nicht zum Schlüssel $FULMIO_KEYSTORE."
}

# SHA-256 of the certificate, as keytool and Google write it: AB:CD:…
fingerprint() {
  "$keytool" -list -v -keystore "$FULMIO_KEYSTORE" -storepass:env FULMIO_KEYSTORE_PASSWORD -alias "$key_alias" | grep -m1 'SHA256:' | sed 's/.*SHA256: *//' | tr -d ' \t\r'
}

# Fills `missing` with what an app for everybody needs. Stops if it would be a broken one.
ready() {
  [ -z "${FULMIO_API:-}" ] || stop "FULMIO_API ist nur zum Ausprobieren da. Was hinausgeht, nimmt die richtige Adresse."
  [ -e android/app/google-services.json ] || stop "android/app/google-services.json fehlt, die App hätte keine Meldungen. Siehe README.md."
  missing=()
  local name
  for name in VITE_LEGAL_NAME VITE_LEGAL_STREET VITE_LEGAL_CITY VITE_LEGAL_REGION VITE_LEGAL_DATABASE VITE_LEGAL_BACKUPS VITE_CARTO_KEY; do
    [ -n "${!name:-}" ] || grep -qE "^$name=.+" ../frontend/.env 2>/dev/null || missing+=("$name")
  done
}

# The page with the list of licenses, which has to be written first. It stops at one nobody has looked at yet.
build_page() {
  [ -d node_modules ] || npm ci --no-audit --no-fund
  (cd android && ./gradlew -q :app:licenses)
  node scripts/build.mjs
}
