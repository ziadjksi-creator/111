# Release + keystore

الـ keystore بتاعك إنت بس. **ماتتحطش في الـ repo أبداً** (.gitignore بيمنعها). لو ضاعت مش هتقدر تحدّث نفس التطبيق.

## 1) إنشاء الـ keystore (مرة واحدة)
```
keytool -genkeypair -v -keystore safha-release.keystore -alias safha \
  -keyalg RSA -keysize 4096 -validity 10000
```
اختار باسورد قوي (storePassword وkeyPassword) واحفظهم في password manager.

## 2) النسخ الاحتياطي
- انسخ `safha-release.keystore` + الباسوردات على مكانين مختلفين على الأقل (USB مشفّر + password manager/تخزين مشفّر).
- اختبر إنك تقدر تفتح النسخة: `keytool -list -keystore safha-release.keystore`.

## 3) التوقيع محلياً
اعمل `android/keystore.properties` (متتجاهل في git):
```
storeFile=/absolute/path/safha-release.keystore
storePassword=...
keyAlias=safha
keyPassword=...
```
(ربط الـ signingConfig بالملف ده هيتضاف في batch الـ release؛ في Batch 0 الـ release بيطلع unsigned.)

## 4) GitHub Releases
ارفع الـ APK الموقّع يدوياً. مفيش secrets للـ keystore في GitHub Actions إلا لو قررت إنت.
