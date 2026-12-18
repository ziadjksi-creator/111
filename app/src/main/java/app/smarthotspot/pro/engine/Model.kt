package app.smarthotspot.pro.engine

/** Pure data model for the compatibility engine. No Android imports, so it is unit-tested on the JVM. */

enum class Band(val label: String) { UNKNOWN("مش عارف"), B24("2.4 GHz"), B5("5 GHz"), B6("6 GHz"), AUTO("تلقائي / ثنائي") }

enum class Security(val label: String) {
    UNKNOWN("مش عارف"), WPA2("WPA2"), WPA3("WPA3 فقط"), WPA2_WPA3("WPA2/WPA3"), OPEN("بدون باسورد")
}

enum class Symptom(val label: String) {
    UNKNOWN("مش محدد"),
    NOT_VISIBLE("الشبكة مش ظاهرة في اللابتوب"),
    AUTH_FAILS("بيرفض الباسورد / Can't connect"),
    NO_IP("واقف على Identifying أو مفيش IP"),
    NO_INTERNET("متصل بس No internet"),
    DROPS("بيتصل ويفصل كتير"),
    WORKS("شغال تمام"),
}

enum class Tri(val label: String) { UNKNOWN("مش عارف"), YES("أيوه"), NO("لأ") }

enum class Severity(val weight: Int, val label: String) {
    CRITICAL(40, "حرجة"), HIGH(25, "عالية"), MEDIUM(12, "متوسطة"), LOW(5, "منخفضة"), INFO(0, "معلومة")
}

/** Things the app can do itself, or a system screen it can open for the user. */
enum class FixAction(val label: String) {
    OPEN_HOTSPOT("افتح إعدادات الهوت سبوت"),
    OPEN_WIFI("افتح إعدادات الواي فاي"),
    OPEN_MOBILE_NETWORK("افتح إعدادات شبكة الموبايل"),
    OPEN_APN("افتح إعدادات APN"),
    OPEN_VPN("افتح إعدادات VPN"),
    OPEN_PRIVATE_DNS("افتح إعدادات DNS الخاص"),
    OPEN_BATTERY_SAVER("افتح توفير الطاقة"),
    RUN_LOCAL_TEST("شغّل اختبار الشبكة التجريبية"),
    OPEN_LAPTOP_GUIDE("افتح دليل اللابتوب"),
}

data class PhoneFacts(
    val sdk: Int = 0,
    val manufacturer: String = "",
    val supports5g: Boolean = false,
    val supports6g: Boolean = false,
    val supportsWpa3: Boolean = false,
    val staApConcurrency: Boolean = false,
    val wifiClientConnected: Boolean = false,
    val wifiClientFreqMhz: Int = 0,
    val apActive: Tri = Tri.UNKNOWN,
    val apIfaceIpv4: String? = null,
    val usbTetherActive: Boolean = false,
    val upstreamAvailable: Boolean = false,
    val upstreamValidated: Boolean = false,
    val upstreamCellular: Boolean = false,
    val upstreamHasIpv4: Boolean = true,
    val vpnActive: Boolean = false,
    val privateDnsActive: Boolean = false,
    val privateDnsHost: String? = null,
    val powerSave: Boolean = false,
)

data class UserAnswers(
    val band: Band = Band.UNKNOWN,
    val security: Security = Security.UNKNOWN,
    val symptom: Symptom = Symptom.UNKNOWN,
    val otherHotspotsWork: Tri = Tri.UNKNOWN,
    val localOnlyResult: Tri = Tri.UNKNOWN,
    val hiddenSsid: Tri = Tri.UNKNOWN,
)

/** What we could read from pasted `netsh wlan show drivers` / `netsh wlan show interfaces` / `ipconfig /all`. */
data class WindowsFacts(
    val radioTypes: List<String> = emptyList(),
    val supports5g: Boolean? = null,
    val supports6g: Boolean? = null,
    val supportsWpa3: Boolean? = null,
    val driverYear: Int? = null,
    val apipa: Boolean = false,
    val ipv4: String? = null,
    val dhcpEnabled: Boolean? = null,
    val state: String? = null,
    val ssid: String? = null,
    val radioType: String? = null,
    val band: String? = null,
    val channel: Int? = null,
    val signalPct: Int? = null,
    val randomMac: Boolean? = null,
) {
    val isEmpty: Boolean
        get() = radioTypes.isEmpty() && supportsWpa3 == null && driverYear == null && !apipa &&
            ipv4 == null && state == null && channel == null && dhcpEnabled == null
}

data class Finding(
    val id: String,
    val title: String,
    val cause: String,
    val severity: Severity,
    val confidence: Int,
    val fix: List<String>,
    val actions: List<FixAction> = emptyList(),
    val windowsCommands: List<String> = emptyList(),
)

data class Report(val findings: List<Finding>, val score: Int, val verdict: String)
