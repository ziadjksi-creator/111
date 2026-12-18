#!/usr/bin/env bash
# Installs the APK on the running emulator, opens every tab, runs One-Click Repair,
# takes screenshots and fails if the app crashed.
API="$1"
PKG=app.smarthotspot.pro
OUT="shots/api$API"
mkdir -p "$OUT"

adb wait-for-device
adb shell settings put system screen_off_timeout 600000 || true
adb shell input keyevent 82 || true
adb install -r -g app-debug.apk 2>&1 | tee "$OUT/install.txt"
adb logcat -c || true

adb shell am start -W -n $PKG/.MainActivity | tee "$OUT/start.txt"
sleep 12
adb exec-out screencap -p > "$OUT/0_dashboard.png"

for t in 1 2 3 4; do
  adb shell am start -n $PKG/.MainActivity --ei tab $t > /dev/null
  sleep 5
  adb exec-out screencap -p > "$OUT/${t}_tab.png"
done

# One-click repair end to end (tests + diagnosis + plan), then show the repair tab
adb shell am start -n $PKG/.MainActivity --ei tab 2 --ez autorun true > /dev/null
sleep 30
adb exec-out screencap -p > "$OUT/5_repair_done.png"
adb shell am start -n $PKG/.MainActivity --ei tab 1 > /dev/null
sleep 4
adb exec-out screencap -p > "$OUT/6_diagnose_result.png"

adb logcat -d -b crash > "$OUT/crash.txt" || true
adb logcat -d | grep -iE "AndroidRuntime|$PKG" | tail -200 > "$OUT/logcat.txt" || true
PID=$(adb shell pidof $PKG | tr -d '\r')
echo "api=$API pid=$PID" | tee "$OUT/result.txt"

if grep -q "$PKG" "$OUT/crash.txt"; then
  echo "CRASH on API $API" | tee -a "$OUT/result.txt"
  cat "$OUT/crash.txt"
  exit 1
fi
if [ -z "$PID" ]; then
  echo "App not running on API $API" | tee -a "$OUT/result.txt"
  exit 1
fi
echo "OK on API $API" | tee -a "$OUT/result.txt"
