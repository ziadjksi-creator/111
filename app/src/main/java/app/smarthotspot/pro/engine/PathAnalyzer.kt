package app.smarthotspot.pro.engine

/** What the phone saw on the hotspot interface while the laptop was trying to talk to it. */
data class PathResult(
    val seconds: Int,
    val iface: String?,
    /** false when the kernel counters under /sys/class/net are not readable by this app. */
    val countersAvailable: Boolean,
    val rxPackets: Long = 0,
    val txPackets: Long = 0,
    val rxDropped: Long = 0,
    val txDropped: Long = 0,
    /** Remote addresses that reached our TCP/UDP listener (laptop IPs). */
    val remotes: List<String> = emptyList(),
)

data class PathVerdict(
    val code: String,
    val title: String,
    val cause: String,
    val fix: List<String>,
    val severity: Severity,
)

/** Pure logic, unit-tested: turns the packet counters + listener hits into a plain-language verdict. */
object PathAnalyzer {

    fun analyze(r: PathResult): PathVerdict {
        if (r.remotes.isNotEmpty()) {
            return PathVerdict(
                "PATH_OK",
                "الرسايل بتوصل من اللابتوب للموبايل وبيرد",
                "اللابتوب (${r.remotes.distinct().joinToString()}) وصل للموبايل فعلاً، يعني الواي فاي والـ DHCP والمسار المحلي سليمين. " +
                    "العطل بعد كده: الموبايل مش بيمرّر الحركة للإنترنت (NAT / مصدر الإنترنت).",
                listOf(
                    "اتأكد إن بيانات الموبايل شغالة وفيها نت فعلاً",
                    "اقفل توفير الطاقة والـ VPN والـ DNS الخاص",
                    "اقفل الهوت سبوت وافتحه تاني، وبعدها ريستارت للموبايل",
                    "جرّب تغيّر الـ APN أو نوع الشبكة (4G بدل 5G) لو الموبايل بيدعم",
                ),
                Severity.MEDIUM,
            )
        }
        if (!r.countersAvailable) {
            return PathVerdict(
                "PATH_NO_COUNTERS",
                "ماوصلش أي اتصال من اللابتوب، والعدّادات مش متاحة",
                "اللابتوب ماقدرش يوصل للمنفذ ${PORT} على الموبايل. أندرويد في الجهاز ده بيمنع قراءة عدّادات الحزم، فمقدرش أحدد هل الرسايل واصلة ولا لأ.",
                listOf("اتأكد إنك فتحت من اللابتوب http://عنوان-البوابة:$PORT وجرّب ping للبوابة", "اعمل ريستارت للموبايل وكرر الاختبار"),
                Severity.MEDIUM,
            )
        }
        val rx = r.rxPackets
        val tx = r.txPackets
        return when {
            rx < 3 -> PathVerdict(
                "PATH_RX_ZERO",
                "الموبايل مابيستلمش أي حاجة من اللابتوب",
                "طول فترة الاختبار ($rx حزمة وصلت) مافيش حركة جاية من اللابتوب. يعني الحزم ماوصلتش للموبايل أصلاً: غالباً مشكلة في طبقة الواي فاي " +
                    "(مفتاح التشفير بعد الاتصال، النطاق 5 GHz، أو الراديو بتاع الموبايل في وضع توفير)، أو اللابتوب مابعتش حاجة (تأكد إنك شغّلت ping).",
                listOf(
                    "غيّر نطاق الهوت سبوت إلى 2.4 GHz (أو فعّل أقصى توافق)",
                    "اقفل واي فاي الموبايل نفسه وتوفير الطاقة",
                    "اعمل ريستارت للموبايل",
                    "من اللابتوب شغّل: ping عنوان-البوابة -t أثناء الاختبار",
                ),
                Severity.HIGH,
            )
            tx * 4 < rx -> PathVerdict(
                "PATH_NO_REPLY",
                "الموبايل بيستلم من اللابتوب بس مابيردش",
                "وصل للموبايل $rx حزمة والموبايل بعت $tx بس. يعني اللابتوب بيوصل والموبايل مابيردش عليه حتى على ARP/ping. " +
                    "ده بيحصل لما فيه عزل للأجهزة (client isolation) أو خلل في برنامج الهوت سبوت عند الشركة المصنّعة" +
                    (if (r.txDropped > 0) "، وفيه ${r.txDropped} حزمة اتسقطت عند الإرسال" else "") + ".",
                listOf(
                    "اعمل ريستارت للموبايل، وبعدها شغّل الهوت سبوت أول حاجة قبل أي تطبيق",
                    "ادور في إعدادات الهوت سبوت على: عزل الأجهزة / Client isolation / AP isolation واقفله",
                    "اقفل واي فاي الموبايل وتوفير الطاقة، وخلّي الهوت سبوت على 2.4 GHz",
                    "لو فضل كده: حدّث النظام أو اعمل Reset لإعدادات الشبكة (Reset Wi-Fi, mobile networks and Bluetooth)",
                ),
                Severity.HIGH,
            )
            else -> PathVerdict(
                "PATH_L2_OK",
                "الموبايل بيستلم ويبعت مع اللابتوب، بس مافيش اتصال بالمنفذ",
                "الحزم رايحة جاية ($rx داخلة و$tx خارجة)، بس الاتصال بالمنفذ $PORT مااتسجلش. غالباً اللابتوب ماجرّبش يفتح الصفحة، أو الجدار الناري عنده بيمنع.",
                listOf("افتح من اللابتوب http://عنوان-البوابة:$PORT وكرر الاختبار", "لو ping شغال بس النت لأ، العطل في تمرير الحركة للإنترنت"),
                Severity.MEDIUM,
            )
        }
    }

    const val PORT = 8088
}
