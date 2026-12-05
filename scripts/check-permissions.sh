#!/usr/bin/env bash
# Usage: scripts/check-permissions.sh <apk>
# Privacy gate. The only network use allowed is the self-updater, so the permission list must be exactly
# a small allowlist (INTERNET + REQUEST_INSTALL_PACKAGES for the updater, CAMERA for the optional hand-gesture control,
# biometric ones come from the DB library). Anything else (location, contacts, mic, storage, network-state, ...) fails the build.
set -euo pipefail
APK="${1:?apk path required}"
AAPT="$(command -v aapt || true)"
if [ -z "$AAPT" ] && [ -n "${ANDROID_HOME:-}" ]; then
  AAPT="$(ls "$ANDROID_HOME"/build-tools/*/aapt 2>/dev/null | sort -V | tail -1 || true)"
fi
[ -n "$AAPT" ] || { echo "aapt not found"; exit 2; }
OUT="$("$AAPT" dump permissions "$APK")"
echo "$OUT"
ALLOWED='^(android.permission.INTERNET|android.permission.REQUEST_INSTALL_PACKAGES|android.permission.CAMERA|android.permission.USE_BIOMETRIC|android.permission.USE_FINGERPRINT|app.safha.reader.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION)$'
BAD="$(echo "$OUT" | sed -n "s/^uses-permission[^:]*: name='\([^']*\)'.*/\1/p" | grep -Ev "$ALLOWED" || true)"
if [ -n "$BAD" ]; then
  echo "FAIL: unexpected permissions in $APK:" >&2
  echo "$BAD" >&2
  exit 1
fi
echo "OK: permissions are within the allowlist"
