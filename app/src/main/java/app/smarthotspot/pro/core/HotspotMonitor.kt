package app.smarthotspot.pro.core

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.net.wifi.WifiManager
import androidx.core.content.ContextCompat
import app.smarthotspot.pro.engine.Tri
import java.net.Inet4Address
import java.net.Inet6Address
import java.net.NetworkInterface
import java.util.Collections

data class IfaceInfo(val name: String, val ipv4: List<String>, val ipv6Count: Int)

data class HotspotSnapshot(
    val apEnabled: Tri = Tri.UNKNOWN,
    val source: String = "",
    val tethered: List<String> = emptyList(),
    val apIface: IfaceInfo? = null,
    val usbIface: IfaceInfo? = null,
    val interfaces: List<IfaceInfo> = emptyList(),
) {
    val gateway: String? get() = apIface?.ipv4?.firstOrNull()
}

/**
 * Reads hotspot state without any privileged permission:
 *  1. the system's sticky WIFI_AP_STATE_CHANGED / TETHER_STATE_CHANGED broadcasts,
 *  2. the legacy WifiManager.isWifiApEnabled() (works on many builds, read-only),
 *  3. the kernel's network interfaces (ap0 / swlan0 / wlan1 with a 192.168.x.1 address).
 */
class HotspotMonitor(context: Context) {
    private val ctx = context.applicationContext
    private val wm = ctx.getSystemService(Context.WIFI_SERVICE) as WifiManager

    @Volatile private var apState: Int = -1
    @Volatile private var tethered: List<String> = emptyList()
    private var registered = false

    private val receiver = object : BroadcastReceiver() {
        override fun onReceive(c: Context?, i: Intent?) {
            when (i?.action) {
                ACTION_AP -> apState = i.getIntExtra("wifi_state", -1)
                ACTION_TETHER -> tethered = i.getStringArrayListExtra("tetherArray")
                    ?: i.getStringArrayListExtra("activeArray") ?: emptyList()
            }
        }
    }

    fun start() {
        if (registered) return
        try {
            val f = IntentFilter().apply { addAction(ACTION_AP); addAction(ACTION_TETHER) }
            ContextCompat.registerReceiver(ctx, receiver, f, ContextCompat.RECEIVER_EXPORTED)
            registered = true
        } catch (_: Throwable) {
        }
    }

    fun stop() {
        if (!registered) return
        try { ctx.unregisterReceiver(receiver) } catch (_: Throwable) {}
        registered = false
    }

    private fun reflectApEnabled(): Boolean? = try {
        wm.javaClass.getMethod("isWifiApEnabled").invoke(wm) as? Boolean
    } catch (_: Throwable) {
        null
    }

    fun interfaces(): List<IfaceInfo> = try {
        val all = NetworkInterface.getNetworkInterfaces() ?: return emptyList()
        Collections.list(all).filter { it.isUp && !it.isLoopback }.map { ni ->
            val addrs = Collections.list(ni.inetAddresses)
            IfaceInfo(
                ni.name,
                addrs.filterIsInstance<Inet4Address>().mapNotNull { it.hostAddress },
                addrs.count { it is Inet6Address },
            )
        }
    } catch (_: Throwable) {
        emptyList()
    }

    fun snapshot(): HotspotSnapshot {
        val ifaces = interfaces()
        val teth = tethered
        val ap = ifaces.firstOrNull { it.name in teth && AP_NAME.matches(it.name) && it.ipv4.isNotEmpty() }
            ?: ifaces.firstOrNull { AP_NAME.matches(it.name) && it.ipv4.any { ip -> isPrivateGateway(ip) } }
        val usb = ifaces.firstOrNull { USB_NAME.matches(it.name) && it.ipv4.isNotEmpty() }
            ?: ifaces.firstOrNull { it.name in teth && USB_NAME.matches(it.name) }

        val reflect = reflectApEnabled()
        val (enabled, source) = when {
            reflect != null -> (if (reflect) Tri.YES else Tri.NO) to "WifiManager"
            apState == 13 || apState == 12 -> Tri.YES to "broadcast"
            apState == 11 || apState == 10 || apState == 14 -> Tri.NO to "broadcast"
            ap != null -> Tri.YES to "interface"
            else -> Tri.UNKNOWN to "—"
        }
        return HotspotSnapshot(enabled, source, teth, ap, usb, ifaces)
    }

    companion object {
        const val ACTION_AP = "android.net.wifi.WIFI_AP_STATE_CHANGED"
        const val ACTION_TETHER = "android.net.conn.TETHER_STATE_CHANGED"
        private val AP_NAME = Regex("^(ap\\d*|swlan\\d*|wlan[1-9]|softap\\d*|wifi_ap\\d*|wigig\\d*)$")
        private val USB_NAME = Regex("^(rndis\\d*|usb\\d*|ncm\\d*)$")

        fun isPrivateGateway(ip: String): Boolean =
            ip.startsWith("192.168.") || ip.startsWith("172.") || ip.startsWith("10.")
    }
}
