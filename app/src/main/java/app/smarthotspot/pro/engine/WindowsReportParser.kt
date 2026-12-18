package app.smarthotspot.pro.engine

/**
 * Reads the English output of these Windows commands (any of them, pasted together or alone):
 *   netsh wlan show drivers
 *   netsh wlan show interfaces
 *   ipconfig /all
 */
object WindowsReportParser {

    private val apipaRegex = Regex("""169\.254\.\d{1,3}\.\d{1,3}""")
    private val ipRegex = Regex("""(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})""")
    private val yearRegex = Regex("""(19|20)\d{2}""")

    fun parse(text: String): WindowsFacts? {
        if (text.isBlank()) return null
        val lines = text.lines().map { it.trim() }

        fun value(vararg keys: String): String? = lines.firstOrNull { line ->
            line.contains(':') && keys.any { k -> line.startsWith(k, ignoreCase = true) }
        }?.substringAfter(':')?.trim()?.takeIf { it.isNotEmpty() }

        val radioTypes = value("Radio types supported")
            ?.split(Regex("\\s+"))?.filter { it.startsWith("802.11") } ?: emptyList()

        val lower = text.lowercase()
        val supports5g: Boolean? = when {
            radioTypes.isEmpty() -> null
            radioTypes.any { it == "802.11a" || it == "802.11ac" || it == "802.11ax" || it == "802.11be" } -> true
            else -> false
        }
        val mentions6g = lower.contains("6 ghz") || lower.contains("6ghz")
        val supports6g: Boolean? = when {
            mentions6g -> true
            radioTypes.isEmpty() -> null
            radioTypes.none { it == "802.11ax" || it == "802.11be" } -> false
            else -> null // Wi-Fi 6 card: may or may not be 6E
        }
        val supportsWpa3: Boolean? = when {
            lower.contains("wpa3") -> true
            lower.contains("authentication and cipher supported") -> false
            else -> null
        }
        val driverYear = value("Date")?.let { yearRegex.find(it)?.value?.toIntOrNull() }

        val apipa = apipaRegex.containsMatchIn(text) || lower.contains("autoconfiguration ipv4")
        val ipv4 = value("IPv4 Address", "IP Address")?.let { ipRegex.find(it)?.value }
        val dhcpEnabled = value("DHCP Enabled")?.let {
            when {
                it.startsWith("yes", true) -> true
                it.startsWith("no", true) -> false
                else -> null
            }
        }
        val channel = value("Channel")?.let { Regex("""\d+""").find(it)?.value?.toIntOrNull() }
        val signal = value("Signal")?.let { Regex("""\d+""").find(it)?.value?.toIntOrNull() }
        val randomMac = value("Random hardware addresses", "Random hardware address")?.let {
            when {
                it.startsWith("on", true) || it.startsWith("yes", true) -> true
                it.startsWith("off", true) || it.startsWith("no", true) -> false
                else -> null
            }
        }

        val facts = WindowsFacts(
            radioTypes = radioTypes,
            supports5g = supports5g,
            supports6g = supports6g,
            supportsWpa3 = supportsWpa3,
            driverYear = driverYear,
            apipa = apipa,
            ipv4 = ipv4,
            dhcpEnabled = dhcpEnabled,
            state = value("State"),
            ssid = value("SSID"),
            radioType = value("Radio type"),
            band = value("Band"),
            channel = channel,
            signalPct = signal,
            randomMac = randomMac,
        )
        return if (facts.isEmpty) null else facts
    }
}
