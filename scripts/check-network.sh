#!/usr/bin/env bash
# Network-code gate: the web layer must make no requests at all and only SafhaUpdaterPlugin may use the network natively.
set -euo pipefail
cd "$(dirname "$0")/.."
fail=0
WEB="$(grep -rnE "(^|[^a-zA-Z])fetch\(|XMLHttpRequest|WebSocket|sendBeacon|EventSource|navigator\.sendBeacon" src --include=*.ts | grep -v '\.test\.ts' || true)"
if [ -n "$WEB" ]; then echo "FAIL: network call in web code:"; echo "$WEB"; fail=1; fi
NATIVE="$(grep -rlE "HttpURLConnection|openConnection|java\.net\.URL|okhttp|Socket" android/app/src/main/java | grep -v SafhaUpdaterPlugin.java || true)"
if [ -n "$NATIVE" ]; then echo "FAIL: network code outside SafhaUpdaterPlugin:"; echo "$NATIVE"; fail=1; fi
HOSTS="$(grep -ohE "https?://[a-zA-Z0-9./_-]+" android/app/src/main/java/app/safha/reader/SafhaUpdaterPlugin.java | sed -E 's|(https?://[^/]+).*|\1|' | sort -u)"
if [ "$HOSTS" != "https://raw.githubusercontent.com" ]; then echo "FAIL: updater talks to unexpected hosts: $HOSTS"; fail=1; fi
grep -q "connect-src 'self'" index.html || { echo "FAIL: CSP must keep connect-src 'self'"; fail=1; }
[ "$fail" = 0 ] && echo "OK: network confined to the self-updater (one fixed host), web layer silent"
exit "$fail"
