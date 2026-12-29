#!/bin/bash
# Tests what the app and its extension do with a message, on the Mac itself. Takes a few seconds.
set -euo pipefail
cd "$(dirname "$0")"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
xcrun swiftc -parse-as-library App/Push/*.swift tests/PushTests.swift -o "$out/tests"
"$out/tests"
