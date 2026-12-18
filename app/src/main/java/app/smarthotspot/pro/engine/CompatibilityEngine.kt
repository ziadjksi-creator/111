package app.smarthotspot.pro.engine

/**
 * Smart Compatibility Engine.
 * Combines what the phone can measure, what the user observed on the laptop, and (optionally) the
 * laptop's own Windows report, then ranks the likely causes. Every rule says how sure it is.
 */
object CompatibilityEngine {

    const val CMD_FORGET = "netsh wlan delete profile name=\"اسم_الشبكة\""
    const val CMD_RENEW = "ipconfig /release && ipconfig /renew"
    const val CMD_FLUSH_DNS = "ipconfig /flushdns"
    const val CMD_RESET_STACK = "netsh winsock reset && netsh int ip reset"
    const val CMD_DRIVERS = "netsh wlan show drivers"
    const val CMD_INTERFACES = "netsh wlan show interfaces"
    const val CMD_IPCONFIG = "ipconfig /all"
    const val CMD_DNS_GOOGLE = "netsh interface ip set dns name=\"Wi-Fi\" static 8.8.8.8"
    const val CMD_DHCP_AUTO = "netsh interface ip set address name=\"Wi-Fi\" dhcp"
    const val CMD_IPV6_OFF_TEST = "Disable-NetAdapterBinding -Name \"Wi-Fi\" -ComponentID ms_tcpip6"

    fun analyze(p: PhoneFacts, a: UserAnswers, w: WindowsFacts?, nowYear: Int = 2026): Report {
        val out = mutableListOf<Finding>()

        val laptop5g = w?.supports5g
        val laptop6g = w?.supports6g
        val laptopWpa3 = w?.supportsWpa3
        val phoneOn5gWifi = p.wifiClientConnected && p.wifiClientFreqMhz in 4900..5900
        val phoneOn6gWifi = p.wifiClientConnected && p.wifiClientFreqMhz >= 5925
        val notVisible = a.symptom == Symptom.NOT_VISIBLE
        val authFails = a.symptom == Symptom.AUTH_FAILS

        // ---------- 0. Hotspot is simply off / USB tether confusion ----------
        if (p.apActive == Tri.NO) {
            out += Finding(
                "ap_off", "نقطة الاتصال (Wi-Fi Hotspot) مقفولة",
                "الموبايل مش باثّ شبكة دلوقتي، فاللابتوب مش هيلاقي حاجة يتصل بيها.",
                Severity.HIGH, 95,
                listOf("شغّل Personal hotspot من الإعدادات، وبعدين اعمل الفحص تاني."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
        }
        if (p.usbTetherActive) {
            out += Finding(
                "usb_tether", "مشاركة الإنترنت عبر USB (USB tethering) شغالة",
                "لما الكابل متوصل والوضع ده شغال، ويندوز بيشوف الموبايل كارت شبكة. لو تعريف RNDIS مش متسطب بيطلع " +
                    "\"USB device not recognized\". وده ملوش علاقة بالواي فاي.",
                Severity.LOW, 70,
                listOf(
                    "لو عايز تنقل ملفات بالكابل: خيارات المطور ← Default USB configuration ← File transfer.",
                    "لو عايز نت بالكابل: من Device Manager حدّث تعريف الجهاز واختار Remote NDIS Compatible Device.",
                ),
            )
        }

        // ---------- 1. Band mismatch ----------
        val bandIs5 = a.band == Band.B5
        val bandIs6 = a.band == Band.B6
        if (bandIs6 && laptop6g != true) {
            out += Finding(
                "band_6g", "الهوت سبوت على 6 GHz",
                "شبكات 6 GHz محتاجة كارت Wi-Fi 6E في اللابتوب + ويندوز 11. معظم اللابتوبات مش بتشوفها خالص.",
                Severity.CRITICAL, if (laptop6g == false) 97 else 85,
                listOf("غيّر نطاق الهوت سبوت (AP band) لـ 2.4 GHz.", "بعدين اقفل الهوت سبوت وافتحه."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
        }
        if (bandIs5 && laptop5g == false) {
            out += Finding(
                "band_5g_confirmed", "اللابتوب مبيدعمش 5 GHz والهوت سبوت عليها",
                "كارت الواي فاي في اللابتوب بيدعم بس ${w?.radioTypes?.joinToString(" ")}، يعني 2.4 GHz بس.",
                Severity.CRITICAL, 98,
                listOf("غيّر نطاق الهوت سبوت لـ 2.4 GHz (أو فعّل Maximize compatibility / أقصى توافق)."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
        } else if ((bandIs5 || (a.band == Band.UNKNOWN && p.supports5g)) && notVisible) {
            out += Finding(
                "band_5g_likely", "غالباً النطاق: الهوت سبوت على 5 GHz",
                "الشبكة مش ظاهرة أصلاً في اللابتوب، وده أشهر سبب: كروت كتير مبتشوفش 5 GHz، أو مبتشوفش قنوات 5 GHz معينة.",
                Severity.HIGH, if (bandIs5) 85 else 60,
                listOf(
                    "خلّي AP band على 2.4 GHz وجرّب.",
                    "لو اتحلت يبقى ده السبب، ولو عايز 5 GHz بعدين ابعتلي ناتج netsh wlan show drivers.",
                ),
                listOf(FixAction.OPEN_HOTSPOT),
                listOf(CMD_DRIVERS),
            )
        }

        // ---------- 2. Phone Wi-Fi drags the hotspot channel ----------
        if (p.staApConcurrency && (phoneOn5gWifi || phoneOn6gWifi)) {
            val sure = laptop5g == false || notVisible
            out += Finding(
                "concurrency_channel", "الموبايل متوصل بواي فاي ${if (phoneOn6gWifi) "6" else "5"} GHz وفي نفس الوقت عامل هوت سبوت",
                "الموبايلات اللي بتشغّل الاتنين مع بعض غالباً بتجبر الهوت سبوت يشتغل على نفس قناة الواي فاي " +
                    "(${p.wifiClientFreqMhz} MHz)، حتى لو انت مختار 2.4 GHz. فاللابتوب ممكن ميشوفش الشبكة أو تفصل منه.",
                if (sure) Severity.HIGH else Severity.MEDIUM, if (sure) 80 else 55,
                listOf("افصل واي فاي الموبايل (سيب بيانات الموبايل بس)، واقفل الهوت سبوت وافتحه تاني."),
                listOf(FixAction.OPEN_WIFI, FixAction.OPEN_HOTSPOT),
            )
        }

        // ---------- 3. Security mismatch ----------
        val secWpa3Only = a.security == Security.WPA3
        if (secWpa3Only && laptopWpa3 != true) {
            out += Finding(
                "wpa3_only", "التشفير WPA3 فقط",
                if (laptopWpa3 == false) "تقرير ويندوز بيقول إن كارت اللابتوب مبيدعمش WPA3، فهيرفض الاتصال."
                else "ويندوز 10 القديم ومعظم الكروت القديمة مش بتدعم WPA3، فبيطلع Can't connect أو بيرفض الباسورد.",
                Severity.CRITICAL, if (laptopWpa3 == false) 97 else 80,
                listOf("غيّر Security في الهوت سبوت لـ WPA2-Personal (أو WPA2/WPA3 Transition)."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
        } else if (authFails && a.security == Security.WPA2_WPA3) {
            out += Finding(
                "wpa_transition", "وضع WPA2/WPA3 المشترك",
                "بعض تعريفات Intel وRealtek القديمة بتفشل مع الوضع المختلط رغم إنه المفروض يشتغل.",
                Severity.MEDIUM, 55,
                listOf("جرّب WPA2-Personal بس.", "حدّث تعريف كارت الواي فاي من موقع الشركة."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
        } else if (authFails && a.security == Security.UNKNOWN && p.supportsWpa3) {
            out += Finding(
                "wpa3_maybe", "ممكن يكون التشفير WPA3",
                "الموبايل بيدعم WPA3، وفيه واجهات (منها Realme UI) بتخليه الافتراضي في بعض الإصدارات.",
                Severity.HIGH, 60,
                listOf("افتح إعدادات الهوت سبوت ← Security واختار WPA2-Personal."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
        }

        // ---------- 4. Saved profile / password ----------
        if (authFails) {
            out += Finding(
                "stale_profile", "بروفايل قديم محفوظ في ويندوز",
                "لو غيّرت الباسورد أو نوع التشفير قبل كده، ويندوز بيفضل يحاول بالإعدادات القديمة المحفوظة.",
                Severity.MEDIUM, 65,
                listOf(
                    "في اللابتوب: Settings ← Network ← Wi-Fi ← Manage known networks ← اختار الشبكة ← Forget.",
                    "أو استخدم الأمر تحت (حط اسم شبكتك مكان اسم_الشبكة)، وبعدين اتصل تاني واكتب الباسورد بالحروف الإنجليزي.",
                ),
                listOf(FixAction.OPEN_LAPTOP_GUIDE),
                listOf(CMD_FORGET),
            )
        }

        // ---------- 5. Hidden SSID / channel 12-13 ----------
        if (notVisible && a.hiddenSsid == Tri.YES) {
            out += Finding(
                "hidden_ssid", "الشبكة مخفية (Hidden network)",
                "ويندوز مش بيعرض الشبكات المخفية في القائمة.",
                Severity.HIGH, 85,
                listOf("الغِ خيار إخفاء الشبكة من إعدادات الهوت سبوت."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
        }
        if (notVisible && (a.band == Band.B24 || a.band == Band.AUTO) && a.otherHotspotsWork == Tri.YES) {
            out += Finding(
                "channel_12_13", "قناة 2.4 GHz رقم 12 أو 13",
                "في السعودية ومصر مسموح بالقنوات 12 و13، فالموبايل ممكن يختارها. بس تعريفات كتير في اللابتوب مضبوطة على " +
                    "منطقة أمريكا (القنوات من 1 لـ 11 بس)، فمبتشوفش الشبكة رغم إنها 2.4. وده بيفسّر ليه موبايلات تانية شغالة.",
                Severity.MEDIUM, 50,
                listOf(
                    "أسهل حل: اقفل الهوت سبوت وافتحه كذا مرة، لأنه بيختار قناة مختلفة.",
                    "الحل النهائي: Device Manager ← Network adapters ← كارت الواي فاي ← Properties ← Advanced ← " +
                        "Country Region (2.4GHz) واختار #5 (1-14) أو #1 (1-13).",
                ),
                listOf(FixAction.OPEN_HOTSPOT, FixAction.OPEN_LAPTOP_GUIDE),
            )
        }

        // ---------- 6. DHCP / IP ----------
        if (a.symptom == Symptom.NO_IP || w?.apipa == true) {
            val static = w?.dhcpEnabled == false
            out += Finding(
                "dhcp_fail", "اللابتوب مش واخد IP من الموبايل",
                when {
                    static -> "كارت الواي فاي في اللابتوب متظبط على IP ثابت (DHCP Enabled: No)، فمش بياخد عنوان من الهوت سبوت."
                    w?.apipa == true -> "اللابتوب أخد عنوان 169.254.x.x، ومعناه إن DHCP بتاع الموبايل مردّش عليه."
                    else -> "الاتصال بيقف عند Identifying، يعني خطوة توزيع العناوين (DHCP) بتفشل."
                },
                if (static) Severity.CRITICAL else Severity.HIGH, if (static) 95 else 75,
                listOfNotNull(
                    if (static) "رجّع IPv4 على Obtain an IP address automatically (الأمر تحت بيعمل كده)." else null,
                    "اقفل الهوت سبوت وافتحه، وبعدين اعمل Forget للشبكة في اللابتوب واتصل تاني.",
                    "في الموبايل: فعّل Wi-Fi hotspot ← Advanced ← (لو موجود) إلغاء تحديد عدد الأجهزة أو قائمة الحظر.",
                    "لو لسه: أعد تشغيل الموبايل، لأن خدمة DHCP بتاعته ساعات بتعلّق.",
                ),
                listOf(FixAction.OPEN_HOTSPOT),
                listOfNotNull(if (static) CMD_DHCP_AUTO else null, CMD_RENEW, CMD_FORGET),
            )
        }

        // ---------- 7. No internet over the hotspot ----------
        val noInternet = a.symptom == Symptom.NO_INTERNET
        if (!p.upstreamAvailable || (p.upstreamAvailable && !p.upstreamValidated)) {
            out += Finding(
                "phone_no_internet", "الموبايل نفسه مفيهوش إنترنت شغال",
                if (!p.upstreamAvailable) "مفيش بيانات موبايل شغالة دلوقتي." else "بيانات الموبايل متصلة بس الإنترنت مش بيعدّي (No validated internet).",
                if (noInternet) Severity.CRITICAL else Severity.MEDIUM, 90,
                listOf("شغّل بيانات الموبايل واتأكد إن الباقة شغالة، وجرّب تفتح موقع من الموبايل نفسه."),
                listOf(FixAction.OPEN_MOBILE_NETWORK),
            )
        }
        if (p.vpnActive) {
            out += Finding(
                "vpn", "فيه VPN شغال على الموبايل",
                "كتير من تطبيقات VPN بتعدّي نت الموبايل بس، وبتقطع أو تبوّظ الإنترنت على الأجهزة المتصلة بالهوت سبوت.",
                if (noInternet) Severity.HIGH else Severity.LOW, if (noInternet) 75 else 40,
                listOf("اقفل الـ VPN وجرّب."),
                listOf(FixAction.OPEN_VPN),
            )
        }
        if (p.privateDnsActive && !p.privateDnsHost.isNullOrBlank()) {
            out += Finding(
                "private_dns", "DNS خاص مضبوط على ${p.privateDnsHost}",
                "لو السيرفر ده بطيء أو محجوب، المواقع بتفتح على الموبايل بالكاش ومش بتفتح على اللابتوب.",
                if (noInternet) Severity.MEDIUM else Severity.LOW, if (noInternet) 55 else 30,
                listOf("خلّي Private DNS على Automatic مؤقتاً وجرّب."),
                listOf(FixAction.OPEN_PRIVATE_DNS),
                listOf(CMD_FLUSH_DNS),
            )
        }
        if (p.upstreamCellular && !p.upstreamHasIpv4) {
            out += Finding(
                "ipv6_only", "شبكة الموبايل IPv6 بس",
                "الشركة مدياك IPv6 من غير IPv4. الموبايل بيترجم بنفسه (464XLAT)، بس أجهزة ويندوز ساعات مبتعرفش تعدّي عليه.",
                if (noInternet) Severity.HIGH else Severity.LOW, if (noInternet) 65 else 30,
                listOf("من إعدادات APN خلّي APN protocol وAPN roaming protocol على IPv4/IPv6.", "لو مش متاح جرّب تقفل IPv6 في اللابتوب مؤقتاً للاختبار (الأمر تحت، من PowerShell كمسؤول)."),
                listOf(FixAction.OPEN_APN),
                listOf(CMD_IPV6_OFF_TEST),
            )
        }
        if (noInternet && p.upstreamValidated && !p.vpnActive) {
            out += Finding(
                "carrier_or_dns", "الإنترنت شغال على الموبايل بس مش بيعدّي للابتوب",
                "يا إما الباقة أو الشركة بتمنع مشاركة الإنترنت (Tethering)، يا إما DNS في اللابتوب عالق.",
                Severity.MEDIUM, 55,
                listOf(
                    "نظّف DNS في اللابتوب واعمل Renew (الأوامر تحت).",
                    "لو اتحل بعد ما ضبطت DNS على 8.8.8.8 يبقى المشكلة في DNS.",
                    "لو مش شغال خالص: اسأل شركة الاتصالات هل باقتك بتسمح بالهوت سبوت.",
                ),
                listOf(FixAction.OPEN_LAPTOP_GUIDE),
                listOf(CMD_FLUSH_DNS, CMD_RENEW, CMD_DNS_GOOGLE),
            )
        }

        // ---------- 8. Drops ----------
        val sig = w?.signalPct
        if (a.symptom == Symptom.DROPS || (sig != null && sig < 40)) {
            out += Finding(
                "drops_power", "الاتصال بيفصل (توفير الطاقة)",
                buildString {
                    append("توفير الطاقة في الموبايل أو كارت اللابتوب بيقفل الراديو وقت الخمول.")
                    if (p.powerSave) append(" وتوفير الطاقة شغال دلوقتي على الموبايل.")
                    if (sig != null) append(" قوة الإشارة في اللابتوب $sig%.")
                },
                if (p.powerSave) Severity.HIGH else Severity.MEDIUM, if (p.powerSave) 70 else 50,
                listOf(
                    "اقفل توفير الطاقة في الموبايل، واقفل \"إيقاف الهوت سبوت تلقائياً\" من إعداداته.",
                    "في اللابتوب: Device Manager ← كارت الواي فاي ← Power Management ← شيل علامة Allow the computer to turn off this device.",
                    "قرّب الموبايل من اللابتوب، ولو الهوت سبوت على 5 GHz جرّب 2.4 لأنها بتوصل أبعد.",
                ),
                listOf(FixAction.OPEN_BATTERY_SAVER, FixAction.OPEN_HOTSPOT),
            )
        } else if (p.powerSave) {
            out += Finding(
                "power_save", "توفير الطاقة شغال",
                "ممكن يقفل الهوت سبوت أو يبطّأه لما الشاشة تتقفل.",
                Severity.LOW, 35,
                listOf("اقفله وقت استخدام الهوت سبوت."),
                listOf(FixAction.OPEN_BATTERY_SAVER),
            )
        }

        // ---------- 9. Laptop driver age / MAC randomization ----------
        val year = w?.driverYear
        if (year != null && nowYear - year >= 4) {
            out += Finding(
                "old_driver", "تعريف الواي فاي في اللابتوب قديم ($year)",
                "التعريفات القديمة بتعمل مشاكل مع WPA3 وقنوات 5 GHz الحديثة، ومع موبايلات بعينها.",
                if (authFails || notVisible) Severity.MEDIUM else Severity.LOW, 45,
                listOf("نزّل أحدث تعريف من موقع الشركة المصنّعة للابتوب أو للكارت (Intel/Realtek/MediaTek)."),
                listOf(FixAction.OPEN_LAPTOP_GUIDE),
            )
        }
        if (w?.randomMac == true && (a.symptom == Symptom.NO_IP || authFails)) {
            out += Finding(
                "random_mac", "عنوان MAC عشوائي مفعّل في ويندوز",
                "لو الموبايل عامل حظر أو حد أقصى للأجهزة، كل عنوان جديد بيتعامل كجهاز جديد.",
                Severity.LOW, 35,
                listOf("في اللابتوب: Wi-Fi ← Random hardware addresses ← Off، وفي الموبايل امسح قائمة الأجهزة المحظورة."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
        }

        // ---------- 10. A/B test result from LocalOnlyHotspot ----------
        when (a.localOnlyResult) {
            Tri.YES -> out += Finding(
                "ab_config", "الاختبار التجريبي نجح ← العيب في إعدادات الهوت سبوت",
                "اللابتوب اتصل بالشبكة التجريبية اللي التطبيق عملها بالإعدادات الافتراضية، يعني الكارت والتعريف تمام " +
                    "والمشكلة في نطاق أو تشفير أو اسم الهوت سبوت العادي.",
                Severity.CRITICAL, 90,
                listOf("خلّي الهوت سبوت: 2.4 GHz + WPA2-Personal + اسم إنجليزي بدون رموز + مش مخفي."),
                listOf(FixAction.OPEN_HOTSPOT),
            )
            Tri.NO -> out += Finding(
                "ab_device", "حتى الشبكة التجريبية فشلت ← العيب في اللابتوب أو في راديو الموبايل",
                "الشبكة التجريبية بتستخدم أبسط إعدادات ممكنة، ففشلها معناه إن المشكلة مش في الإعدادات.",
                Severity.HIGH, 70,
                listOf(
                    "في اللابتوب: حدّث تعريف الواي فاي، وغيّر Country Region (2.4GHz) لـ #5.",
                    "اعمل Network reset في ويندوز (Settings ← Network ← Advanced ← Network reset).",
                    "أعد تشغيل الموبايل، ولو لسه: من إعدادات الموبايل اعمل Reset Wi-Fi, mobile & Bluetooth.",
                ),
                listOf(FixAction.OPEN_LAPTOP_GUIDE),
                listOf(CMD_RESET_STACK, CMD_DRIVERS),
            )
            Tri.UNKNOWN -> if (notVisible || authFails) {
                out += Finding(
                    "suggest_ab", "اعمل الاختبار التجريبي عشان نحدد السبب بالظبط",
                    "التطبيق يقدر يعمل شبكة تجريبية بإعدادات افتراضية (من غير إنترنت). لو اللابتوب اتصل بيها يبقى العيب في " +
                        "إعدادات الهوت سبوت، ولو لأ يبقى العيب في اللابتوب.",
                    Severity.INFO, 100,
                    listOf("اقفل الهوت سبوت العادي الأول، وبعدين شغّل الاختبار من تبويب اللابتوب."),
                    listOf(FixAction.RUN_LOCAL_TEST),
                )
            }
        }

        // ---------- 11. Nothing specific ----------
        if (out.none { it.severity != Severity.INFO } && a.symptom == Symptom.UNKNOWN) {
            out += Finding(
                "need_symptom", "محتاج تقولّي اللابتوب بيعمل إيه بالظبط",
                "الموبايل شكله سليم من ناحيته. التشخيص الدقيق محتاج تختار العَرَض اللي بيحصل في اللابتوب.",
                Severity.INFO, 100,
                listOf("اختار العَرَض من الأسئلة فوق، والأفضل تلصق ناتج أوامر ويندوز."),
            )
        }

        val sorted = out.distinctBy { it.id }
            .sortedWith(compareByDescending<Finding> { it.severity.weight }.thenByDescending { it.confidence })
        val penalty = sorted.sumOf { it.severity.weight * it.confidence / 100 }
        val score = (100 - penalty).coerceIn(0, 100)
        val top = sorted.firstOrNull { it.severity != Severity.INFO }
        val verdict = when {
            top == null -> "مفيش مشاكل واضحة من ناحية الموبايل"
            top.severity == Severity.CRITICAL -> "السبب الأرجح: ${top.title}"
            else -> "أهم حاجة تجرّبها: ${top.title}"
        }
        return Report(sorted, score, verdict)
    }
}
