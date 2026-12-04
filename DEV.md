# DEV — إزاي تبني وتشغل

## المتطلبات
- Node 22+ (Capacitor مثبّت على 8.x عشان كده؛ Capacitor 9 محتاج Node 24)
- JDK 21، Android Studio (أو Android SDK + platform 36)

## أوامر
```
npm ci
npm run lint && npm run typecheck && npm test && npm run build   # الـ gate
npm run cap:sync                                                  # build + نسخ الـ web لـ android
cd android && ./gradlew assembleDebug                             # APK في android/app/build/outputs/apk/debug/
```
الـ release: `./gradlew assembleRelease` (محتاج signing، شوف docs/RELEASE.md).

## فحص الخصوصية (لازم يطلع فاضي)
```
aapt dump permissions android/app/build/outputs/apk/release/app-release-unsigned.apk | grep INTERNET
```
أو `npm run check:permissions -- <path-to-apk>`.

## تشغيل على تليفون
فعّل USB debugging، `adb install -r app-debug.apk`. للـ debugging: `chrome://inspect`.
رقم النسخة بيظهر تحت "Hello" في التطبيق (من `package.json`).
