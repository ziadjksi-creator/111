#!/usr/bin/env bash
# Usage: scripts/check-permissions.sh <apk>
# Fails if the APK requests android.permission.INTERNET.
set -euo pipefail
APK="${1:?apk path required}"
AAPT="$(command -v aapt || true)"
if [ -z "$AAPT" ] && [ -n "${ANDROID_HOME:-}" ]; then
  AAPT="$(ls "$ANDROID_HOME"/build-tools/*/aapt 2>/dev/null | sort -V | tail -1 || true)"
fi
[ -n "$AAPT" ] || { echo "aapt not found"; exit 2; }
OUT="$("$AAPT" dump permissions "$APK")"
echo "$OUT"
if echo "$OUT" | grep -q "android.permission.INTERNET"; then
  echo "FAIL: INTERNET permission found in $APK" >&2
  exit 1
fi
echo "OK: no INTERNET permission"
