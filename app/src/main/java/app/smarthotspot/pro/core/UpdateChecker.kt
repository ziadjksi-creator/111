package app.smarthotspot.pro.core

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

data class UpdateInfo(val versionCode: Int, val versionName: String, val apkUrl: String)

/** Each CI build publishes version.json + the APK to the hotspot-apk branch of the repo. */
object UpdateChecker {
    private const val BASE = "https://raw.githubusercontent.com/ziadjksi-creator/111/hotspot-apk"
    const val APK_URL = "$BASE/smart-hotspot-pro.apk"

    suspend fun latest(): UpdateInfo? = withContext(Dispatchers.IO) {
        var c: HttpURLConnection? = null
        try {
            c = URL("$BASE/version.json?t=${System.currentTimeMillis()}").openConnection() as HttpURLConnection
            c.connectTimeout = 6000
            c.readTimeout = 6000
            c.useCaches = false
            val o = JSONObject(c.inputStream.bufferedReader().use { it.readText() })
            UpdateInfo(o.getInt("versionCode"), o.optString("versionName"), o.optString("apk", APK_URL))
        } catch (_: Exception) {
            null
        } finally {
            c?.disconnect()
        }
    }
}
