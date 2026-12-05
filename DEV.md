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
bash scripts/check-permissions.sh android/app/build/outputs/apk/debug/app-debug.apk   # allowlist: INTERNET + REQUEST_INSTALL_PACKAGES (self-updater) + CAMERA (optional hand control)
```
أو `npm run check:permissions -- <path-to-apk>`.

## تشغيل على تليفون
فعّل USB debugging، `adb install -r app-debug.apk`. للـ debugging: `chrome://inspect`.
رقم النسخة بيظهر تحت "Hello" في التطبيق (من `package.json`).

## اختبار القارئ في Chrome حقيقي (e2e)
محتاج Chrome + `pip install playwright reportlab`:
```
npm run e2e:build
npx vite preview -c vite.harness.config.ts --port 4173 &
npm run test:e2e
```
بيولّد PDFs (300 و1000 صفحة) ويفحص الـ virtualization والذاكرة والـ zoom والـ paged والـ CSP.
على التليفون: زرار 📊 في القارئ بيعرض fps والـ heap وعدد الـ canvases.
