package app.smarthotspot.pro.core

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.net.wifi.WifiInfo
import android.net.wifi.WifiManager
import android.os.Build
import android.os.PowerManager
import app.smarthotspot.pro.engine.PhoneFacts
import java.net.Inet4Address

/** Builds the phone-side facts for the engine using public Android APIs only. */
class NetworkInspector(context: Context) {
    private val ctx = context.applicationContext
    private val cm = ctx.getSystemService(Context.CONNECTIVITY_SERVICE) as ConnectivityManager
    private val wm = ctx.getSystemService(Context.WIFI_SERVICE) as WifiManager
    private val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager

    data class Capabilities(
        val supports5g: Boolean,
        val supports6g: Boolean,
        val supportsWpa3: Boolean,
        val staApConcurrency: Boolean,
        val bridgedAp: Boolean,
    )

    fun capabilities(): Capabilities = Capabilities(
        supports5g = safe { wm.is5GHzBandSupported } ?: false,
        supports6g = if (Build.VERSION.SDK_INT >= 30) safe { wm.is6GHzBandSupported } ?: false else false,
        supportsWpa3 = safe { wm.isWpa3SaeSupported } ?: false,
        staApConcurrency = if (Build.VERSION.SDK_INT >= 30) safe { wm.isStaApConcurrencySupported } ?: false else false,
        bridgedAp = if (Build.VERSION.SDK_INT >= 31) safe { wm.isBridgedApConcurrencySupported } ?: false else false,
    )

    @Suppress("DEPRECATION")
    fun phoneFacts(hs: HotspotSnapshot): PhoneFacts {
        val caps = capabilities()
        var wifiConnected = false
        var wifiFreq = 0
        var vpn = false
        var upstream = false
        var validated = false
        var cellular = false
        var hasV4 = true
        var pdnsActive = false
        var pdnsHost: String? = null

        val networks = safe { cm.allNetworks.toList() } ?: emptyList()
        for (n in networks) {
            val c = safe { cm.getNetworkCapabilities(n) } ?: continue
            if (c.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) { vpn = true; continue }
            if (c.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) {
                wifiConnected = true
                wifiFreq = wifiFrequency(c)
            }
            if (c.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                upstream = true
                if (c.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) validated = true
                val lp = safe { cm.getLinkProperties(n) }
                if (c.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) {
                    cellular = true
                    if (lp != null) hasV4 = lp.linkAddresses.any { it.address is Inet4Address }
                }
                if (lp != null && lp.isPrivateDnsActive) {
                    pdnsActive = true
                    pdnsHost = lp.privateDnsServerName ?: pdnsHost
                }
            }
        }

        return PhoneFacts(
            sdk = Build.VERSION.SDK_INT,
            manufacturer = Build.MANUFACTURER ?: "",
            supports5g = caps.supports5g,
            supports6g = caps.supports6g,
            supportsWpa3 = caps.supportsWpa3,
            staApConcurrency = caps.staApConcurrency,
            wifiClientConnected = wifiConnected,
            wifiClientFreqMhz = wifiFreq,
            apActive = hs.apEnabled,
            apIfaceIpv4 = hs.gateway,
            usbTetherActive = hs.usbIface != null,
            upstreamAvailable = upstream,
            upstreamValidated = validated,
            upstreamCellular = cellular,
            upstreamHasIpv4 = hasV4,
            vpnActive = vpn,
            privateDnsActive = pdnsActive,
            privateDnsHost = pdnsHost,
            powerSave = safe { pm.isPowerSaveMode } ?: false,
        )
    }

    @Suppress("DEPRECATION")
    private fun wifiFrequency(c: NetworkCapabilities): Int {
        if (Build.VERSION.SDK_INT >= 31) {
            val f = (c.transportInfo as? WifiInfo)?.frequency ?: 0
            if (f > 0) return f
        }
        val legacy = safe { wm.connectionInfo?.frequency } ?: 0
        return if (legacy > 0) legacy else 0 // -1 = hidden by the system
    }

    private inline fun <T> safe(block: () -> T): T? = try { block() } catch (_: Throwable) { null }
}
