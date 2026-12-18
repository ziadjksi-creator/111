package app.smarthotspot.pro.core

import android.content.Context
import android.content.Intent
import android.provider.Settings
import app.smarthotspot.pro.engine.FixAction

/**
 * Protected settings (band, security, SSID, tethering on/off) can't be changed by a normal app.
 * We open the closest system screen, trying the exact page first and falling back gracefully,
 * because OEM skins (Realme UI / ColorOS, One UI, MIUI) rename these activities.
 */
object SystemSettings {

    fun open(ctx: Context, action: FixAction): Boolean = tryAll(ctx, intentsFor(action))

    private fun cls(pkg: String, cls: String) = Intent().setClassName(pkg, cls)

    private fun intentsFor(a: FixAction): List<Intent> = when (a) {
        FixAction.OPEN_HOTSPOT -> listOf(
            cls("com.android.settings", "com.android.settings.Settings\$WifiTetherSettingsActivity"),
            cls("com.android.settings", "com.android.settings.TetherSettings"),
            cls("com.android.settings", "com.android.settings.Settings\$TetherSettingsActivity"),
            cls("com.oplus.wirelesssettings", "com.oplus.wirelesssettings.wifi.tether.WifiTetherSettingsActivity"),
            Intent("android.settings.TETHER_SETTINGS"),
            Intent(Settings.ACTION_WIRELESS_SETTINGS),
        )
        FixAction.OPEN_WIFI -> listOf(Intent(Settings.ACTION_WIFI_SETTINGS))
        FixAction.OPEN_MOBILE_NETWORK -> listOf(
            Intent(Settings.ACTION_DATA_ROAMING_SETTINGS),
            Intent(Settings.ACTION_NETWORK_OPERATOR_SETTINGS),
            Intent(Settings.ACTION_WIRELESS_SETTINGS),
        )
        FixAction.OPEN_APN -> listOf(Intent(Settings.ACTION_APN_SETTINGS), Intent(Settings.ACTION_DATA_ROAMING_SETTINGS))
        FixAction.OPEN_VPN -> listOf(Intent(Settings.ACTION_VPN_SETTINGS))
        FixAction.OPEN_PRIVATE_DNS -> listOf(
            Intent("android.settings.PRIVATE_DNS_SETTINGS"),
            cls("com.android.settings", "com.android.settings.Settings\$NetworkDashboardActivity"),
            Intent(Settings.ACTION_WIRELESS_SETTINGS),
        )
        FixAction.OPEN_BATTERY_SAVER -> listOf(Intent(Settings.ACTION_BATTERY_SAVER_SETTINGS))
        FixAction.RUN_LOCAL_TEST, FixAction.OPEN_LAPTOP_GUIDE -> emptyList<Intent>() // handled inside the app
    } + Intent(Settings.ACTION_SETTINGS)

    fun openLocation(ctx: Context) = tryAll(ctx, listOf(Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)))
    fun openDeveloper(ctx: Context) = tryAll(ctx, listOf(Intent(Settings.ACTION_APPLICATION_DEVELOPMENT_SETTINGS), Intent(Settings.ACTION_DEVICE_INFO_SETTINGS)))

    private fun tryAll(ctx: Context, intents: List<Intent>): Boolean {
        for (i in intents) {
            try {
                ctx.startActivity(Intent(i).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
                return true
            } catch (_: Throwable) {
            }
        }
        return false
    }
}
