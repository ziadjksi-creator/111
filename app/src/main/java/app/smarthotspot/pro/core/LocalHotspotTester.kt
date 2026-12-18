package app.smarthotspot.pro.core

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper

sealed interface LohState {
    data object Idle : LohState
    data object Starting : LohState
    data class Running(val ssid: String, val password: String) : LohState
    data class Failed(val message: String) : LohState
}

/**
 * LocalOnlyHotspot: a temporary network with the system's default (most compatible) settings.
 * It has NO internet - it is used as an A/B test: if the laptop joins this but not the normal hotspot,
 * the problem is the hotspot's settings, not the laptop's hardware.
 */
class LocalHotspotTester(context: Context) {
    private val wm = context.applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
    private var reservation: WifiManager.LocalOnlyHotspotReservation? = null

    fun start(onState: (LohState) -> Unit) {
        stop()
        onState(LohState.Starting)
        try {
            wm.startLocalOnlyHotspot(object : WifiManager.LocalOnlyHotspotCallback() {
                override fun onStarted(r: WifiManager.LocalOnlyHotspotReservation?) {
                    reservation = r
                    val (ssid, pass) = credentials(r)
                    onState(LohState.Running(ssid, pass))
                }

                override fun onStopped() {
                    reservation = null
                    onState(LohState.Idle)
                }

                override fun onFailed(reason: Int) {
                    reservation = null
                    onState(LohState.Failed(reasonText(reason)))
                }
            }, Handler(Looper.getMainLooper()))
        } catch (e: SecurityException) {
            onState(LohState.Failed("الصلاحية ناقصة: اسمح بالأجهزة القريبة/الموقع، واتأكد إن الموقع (GPS) شغال."))
        } catch (e: Exception) {
            onState(LohState.Failed("مقدرتش أبدأ: ${e.message ?: e.javaClass.simpleName}"))
        }
    }

    fun stop() {
        try { reservation?.close() } catch (_: Throwable) {}
        reservation = null
    }

    @Suppress("DEPRECATION")
    private fun credentials(r: WifiManager.LocalOnlyHotspotReservation?): Pair<String, String> {
        if (r == null) return "?" to "?"
        return try {
            if (Build.VERSION.SDK_INT >= 30) {
                val c = r.softApConfiguration
                (c.ssid ?: "?").trim('"') to (c.passphrase ?: "(بدون)")
            } else {
                val c = r.wifiConfiguration
                (c?.SSID ?: "?").trim('"') to (c?.preSharedKey?.trim('"') ?: "(بدون)")
            }
        } catch (_: Throwable) {
            "?" to "?"
        }
    }

    private fun reasonText(reason: Int): String = when (reason) {
        WifiManager.LocalOnlyHotspotCallback.ERROR_INCOMPATIBLE_MODE ->
            "اقفل الهوت سبوت العادي الأول، لأن الشبكة التجريبية مبتشتغلش معاه في نفس الوقت."
        WifiManager.LocalOnlyHotspotCallback.ERROR_NO_CHANNEL -> "مفيش قناة واي فاي متاحة دلوقتي."
        WifiManager.LocalOnlyHotspotCallback.ERROR_TETHERING_DISALLOWED -> "الجهاز أو الشركة مانعين إنشاء نقاط اتصال."
        else -> "فشل عام من النظام (كود $reason). جرّب تقفل الواي فاي وتفتحه."
    }
}
