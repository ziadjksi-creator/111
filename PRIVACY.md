# الخصوصية / Privacy

- **مفيش تتبع.** مفيش analytics ولا crash reporting ولا حساب ولا server.
- **النت بيُستخدم لحاجة واحدة بس: تحديث التطبيق.** من v0.7.0 التطبيق بيفتح اتصال لموقع واحد ثابت (`raw.githubusercontent.com`، فرع `safha-apk` في الـ repo بتاعك) عشان يقرا `version.json` وينزّل `safha.apk` لو فيه نسخة أحدث. الطلبات GET عادية: مفيهاش اسم كتاب ولا ملف ولا أي معرّف ولا أي حاجة من الداتا بتاعتك. تقدر توقّفه من «تحديث تلقائي» في أول الشاشة.
- **كل الداتا على تليفونك.** ملفات الـ PDF بتتقرا بس ومابتتعدلش، والملاحظات والتقدم في قاعدة محلية.
- الويب-فيو نفسه (اللي بيعرض الواجهة والـ PDF) مقفول على الشبكة بالكامل (`connect-src 'self'`). الكود الوحيد اللي بيكلّم النت هو `SafhaUpdaterPlugin.java`.

- No tracking: no analytics, crash reporting, accounts or servers.
- The network is used for one thing only: self-update. Since v0.7.0 the app makes plain GET requests to one fixed host (`raw.githubusercontent.com`, the project's `safha-apk` branch) to read `version.json` and download `safha.apk` when a newer build exists. Nothing about you or your books is sent. The «تحديث تلقائي» switch turns the background check off.
- The WebView that renders the UI and PDFs stays blocked from the network (`connect-src 'self'`); only `SafhaUpdaterPlugin.java` may open a connection.
- CI enforces this: the permission list must stay within a small allowlist (`INTERNET` and `REQUEST_INSTALL_PACKAGES` for the updater, nothing else), only the updater may contain network code, and it may only reference that one host (`scripts/check-permissions.sh`, `scripts/check-network.sh`).
- The downloaded APK is verified against the SHA-256 in `version.json`, and Android itself refuses to install an update that isn't signed with the same key as the installed app.
