package app.smarthotspot.pro.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.location.LocationManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.ContextCompat
import app.smarthotspot.pro.MainViewModel
import app.smarthotspot.pro.UiState
import app.smarthotspot.pro.core.LohState
import app.smarthotspot.pro.engine.CompatibilityEngine
import app.smarthotspot.pro.engine.FixAction

@Composable
fun LaptopScreen(s: UiState, vm: MainViewModel) {
    val ctx = LocalContext.current
    val perms = if (Build.VERSION.SDK_INT >= 33) arrayOf(Manifest.permission.NEARBY_WIFI_DEVICES)
    else arrayOf(Manifest.permission.ACCESS_FINE_LOCATION)
    val launcher = rememberLauncherForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { res ->
        if (res.values.all { it }) startWithChecks(ctx, vm)
    }

    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            GlassCard(accent = Accent2) {
                SectionTitle("وضع التوافق مع اللابتوب", "الإعدادات اللي بتشتغل مع أي لابتوب تقريباً")
                listOf(
                    "النطاق (AP band): 2.4 GHz، أو فعّل Maximize compatibility / أقصى توافق" to true,
                    "التشفير: WPA2-Personal (مش WPA3 فقط)" to true,
                    "الاسم: حروف وأرقام إنجليزي بدون إيموجي أو رموز" to true,
                    "الشبكة مش مخفية" to true,
                    "افصل واي فاي الموبايل نفسه وسيب بيانات الموبايل بس" to s.phone.wifiClientConnected.not(),
                    "توفير الطاقة مقفول" to s.phone.powerSave.not(),
                    "مفيش VPN شغال" to s.phone.vpnActive.not(),
                ).forEach { (txt, ok) ->
                    Row { Text(if (ok) "✓  " else "✗  ", color = if (ok) Good else Bad, fontWeight = FontWeight.Bold); Text(txt, color = Ink, fontSize = 13.sp) }
                }
                Text(
                    "البنود الـ4 الأولى من إعدادات الهوت سبوت نفسها، وأندرويد مش بيسمح لتطبيق يغيّرها. التطبيق بيكشف الباقي من الموبايل.",
                    color = Dim, fontSize = 11.sp,
                )
                Button(onClick = { vm.openSettings(FixAction.OPEN_HOTSPOT) }, modifier = Modifier.fillMaxWidth()) { Text("افتح إعدادات الهوت سبوت") }
                if (s.phone.wifiClientConnected) OutlinedButton(onClick = { vm.openSettings(FixAction.OPEN_WIFI) }, modifier = Modifier.fillMaxWidth()) { Text("افصل واي فاي الموبايل") }
            }
        }
        item {
            GlassCard(accent = Accent2) {
                SectionTitle("اختبار مسار الهوت سبوت", "بيحدد الرسايل بتوصل من اللابتوب للموبايل ولا لأ، من غير نت")
                val gw = s.hotspot.gateway
                Text(
                    "شغّل الاختبار، وبعدها من اللابتوب افتح المتصفح على " + (if (gw != null) "http://$gw:8088" else "http://عنوان-البوابة:8088") +
                        " وشغّل ping للبوابة. التطبيق هيقولك الحزم وصلت ولا لأ، وهل الموبايل بيرد.",
                    color = Ink, fontSize = 13.sp,
                )
                Button(onClick = { vm.startPathTest() }, enabled = !s.pathRunning, modifier = Modifier.fillMaxWidth()) {
                    Text(if (s.pathRunning) "الاختبار شغال…" else "ابدأ اختبار المسار (45 ثانية)")
                }
                s.pathProgress?.let { p ->
                    if (s.pathRunning) Text("باقي ${p.secondsLeft} ث  |  داخل ${p.rx}  خارج ${p.tx}  |  وصل: ${p.remotes.ifEmpty { listOf("—") }.joinToString()}", color = Accent2, fontSize = 12.sp, fontFamily = FontFamily.Monospace)
                }
                s.pathVerdict?.let { v ->
                    val col = when (v.severity) { app.smarthotspot.pro.engine.Severity.HIGH -> Bad; app.smarthotspot.pro.engine.Severity.MEDIUM -> Warn; else -> Good }
                    Text(v.title, color = col, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                    Text(v.cause, color = Ink, fontSize = 13.sp)
                    v.fix.forEach { Text("•  $it", color = Ink, fontSize = 12.sp) }
                    s.pathResult?.let { r -> Text("الواجهة ${r.iface ?: "؟"}  |  داخل ${r.rxPackets}  خارج ${r.txPackets}  إسقاط ${r.rxDropped}/${r.txDropped}", color = Dim, fontSize = 11.sp, fontFamily = FontFamily.Monospace) }
                }
            }
        }
        item {
            GlassCard(accent = Accent) {
                SectionTitle("الاختبار التجريبي (A/B)", "شبكة مؤقتة بإعدادات أندرويد الافتراضية ومن غير إنترنت")
                Text(
                    "اقفل الهوت سبوت العادي، وشغّل الاختبار، وحاول توصّل اللابتوب بالشبكة اللي هتظهر. لو اتصل يبقى العيب في إعدادات " +
                        "الهوت سبوت، ولو مااتصلش يبقى العيب في اللابتوب أو تعريفه.",
                    color = Ink, fontSize = 13.sp,
                )
                when (val l = s.loh) {
                    LohState.Idle -> Button(onClick = {
                        val missing = perms.any { ContextCompat.checkSelfPermission(ctx, it) != PackageManager.PERMISSION_GRANTED }
                        if (missing) launcher.launch(perms) else startWithChecks(ctx, vm)
                    }, modifier = Modifier.fillMaxWidth()) { Text("شغّل الشبكة التجريبية") }
                    LohState.Starting -> Text("بشغّل…", color = Accent2)
                    is LohState.Running -> {
                        Text("اسم الشبكة", color = Dim, fontSize = 12.sp)
                        Text(l.ssid, color = Accent2, fontSize = 22.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace)
                        Text("الباسورد", color = Dim, fontSize = 12.sp)
                        Text(l.password, color = Ink, fontSize = 22.sp, fontWeight = FontWeight.Bold, fontFamily = FontFamily.Monospace)
                        Text("اللابتوب هيقول No internet وده طبيعي. المهم إنه يتصل.", color = Dim, fontSize = 12.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { vm.recordLocalResult(true) }, modifier = Modifier.weight(1f)) { Text("اللابتوب اتصل") }
                            OutlinedButton(onClick = { vm.recordLocalResult(false) }, modifier = Modifier.weight(1f)) { Text("مااتصلش") }
                        }
                        OutlinedButton(onClick = { vm.stopLocalTest() }, modifier = Modifier.fillMaxWidth()) { Text("إيقاف") }
                    }
                    is LohState.Failed -> {
                        Text(l.message, color = Warn, fontSize = 13.sp)
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Button(onClick = { vm.stopLocalTest() }, modifier = Modifier.weight(1f)) { Text("حاول تاني") }
                            OutlinedButton(onClick = { vm.openSettings(FixAction.OPEN_HOTSPOT) }, modifier = Modifier.weight(1f)) { Text("اقفل الهوت سبوت") }
                        }
                    }
                }
            }
        }
        item {
            GlassCard {
                SectionTitle("إصلاح ويندوز", "افتح CMD كمسؤول (Run as administrator) ونفّذ بالترتيب")
                CommandBox("netsh wlan show profiles", "1) شوف الشبكات المحفوظة:")
                CommandBox(CompatibilityEngine.CMD_FORGET, "2) امسح بروفايل الموبايل (غيّر اسم_الشبكة):")
                CommandBox(CompatibilityEngine.CMD_RENEW, "3) اطلب IP جديد:")
                CommandBox(CompatibilityEngine.CMD_FLUSH_DNS, "4) نظّف كاش DNS:")
                CommandBox(CompatibilityEngine.CMD_RESET_STACK, "5) لو لسه: صفّر شبكة ويندوز وأعد التشغيل:")
                CommandBox(CompatibilityEngine.CMD_DRIVERS, "اعرف كارتك بيدعم إيه (الصق الناتج في التشخيص):")
            }
        }
        item {
            GlassCard {
                SectionTitle("لو اللابتوب مش شايف الشبكة وهي 2.4 GHz")
                Text(
                    "الموبايل ممكن يختار القناة 12 أو 13، وتعريفات كتير مضبوطة على 1-11 بس. الحل: Device Manager ← Network adapters ← " +
                        "كارت الواي فاي ← Properties ← Advanced ← Country Region (2.4GHz) ← ‎#5 (1-14).",
                    color = Ink, fontSize = 13.sp,
                )
                Text("وفي نفس الشاشة: Power Management ← شيل علامة السماح بإيقاف الجهاز لتوفير الطاقة (ده بيمنع الفصل).", color = Dim, fontSize = 12.sp)
            }
        }
        item {
            GlassCard {
                SectionTitle("لو عايز نت عن طريق الكابل")
                Text(
                    "USB tethering بيظهر في ويندوز كـ Remote NDIS. لو ظهرت رسالة USB device not recognized: جرّب كابل بيانات أصلي ومنفذ تاني. " +
                        "لو ظهر جهاز بعلامة صفراء: Update driver ← Browse ← Let me pick ← Network adapters ← Microsoft ← Remote NDIS Compatible Device.",
                    color = Ink, fontSize = 13.sp,
                )
                OutlinedButton(onClick = { vm.openDeveloperSettings() }, modifier = Modifier.fillMaxWidth()) { Text("افتح خيارات المطور (Default USB configuration)") }
            }
        }
    }
}

private fun startWithChecks(ctx: Context, vm: MainViewModel) {
    if (Build.VERSION.SDK_INT < 33) {
        val lm = ctx.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        if (!lm.isLocationEnabled) {
            vm.openLocationSettings()
            return
        }
    }
    vm.startLocalTest()
}
