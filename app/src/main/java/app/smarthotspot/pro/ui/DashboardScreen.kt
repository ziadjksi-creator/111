package app.smarthotspot.pro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material3.Button
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.smarthotspot.pro.MainViewModel
import app.smarthotspot.pro.UiState
import app.smarthotspot.pro.data.EventEntity
import app.smarthotspot.pro.engine.FixAction
import app.smarthotspot.pro.engine.Tri
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

@Composable
fun DashboardScreen(s: UiState, events: List<EventEntity>, vm: MainViewModel) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item { HeroCard(s, vm) }
        item {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StatTile("التنزيل", fmtSpeed(s.rxBps), Accent2, Modifier.weight(1f))
                StatTile("الرفع", fmtSpeed(s.txBps), Accent, Modifier.weight(1f))
            }
        }
        item {
            val dur = s.sessionStart?.let { fmtDuration(System.currentTimeMillis() - it) } ?: "--:--:--"
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StatTile("بيانات الجلسة", fmtBytes(s.sessionRx + s.sessionTx), Warn, Modifier.weight(1f),
                    sub = "↓ ${fmtBytes(s.sessionRx)}  ↑ ${fmtBytes(s.sessionTx)}")
                StatTile("مدة الجلسة", dur, Good, Modifier.weight(1f), sub = "من وقت تشغيل الهوت سبوت")
            }
        }
        item {
            val (netText, netColor) = when (s.internetOk) {
                true -> "متصل" to Good
                false -> "مفيش إنترنت" to Bad
                null -> "بفحص…" to Dim
            }
            val (q, qc) = when {
                s.internetOk != true -> "—" to Dim
                s.latencyMs < 120 -> "ممتازة" to Good
                s.latencyMs < 300 -> "جيدة" to Accent2
                else -> "ضعيفة" to Warn
            }
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                StatTile("الإنترنت", netText, netColor, Modifier.weight(1f), sub = if (s.latencyMs > 0) "${s.latencyMs} ms" else null)
                StatTile("جودة الاتصال", q, qc, Modifier.weight(1f), sub = "بيانات: ${if (s.phone.upstreamCellular) "موبايل" else if (s.phone.upstreamAvailable) "واي فاي" else "—"}")
            }
        }
        item {
            GlassCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SectionTitle("السرعة اللحظية", "آخر 60 ثانية")
                    Spacer(Modifier.weight(1f))
                    Pill("↓ تنزيل", Accent2)
                    Spacer(Modifier.width(6.dp))
                    Pill("↑ رفع", Accent)
                }
                SpeedChart(s.speed)
            }
        }
        item { DevicesCard(s, vm) }
        item {
            GlassCard {
                SectionTitle("آخر الأحداث")
                if (events.isEmpty()) Text("لسه مفيش أحداث", color = Dim, fontSize = 13.sp)
            }
        }
        items(events.take(6), key = { it.id }) { EventRow(it) }
    }
}

@Composable
private fun HeroCard(s: UiState, vm: MainViewModel) {
    val hs = s.hotspot
    val (title, color) = when (hs.apEnabled) {
        Tri.YES -> "نقطة الاتصال شغالة" to Good
        Tri.NO -> "نقطة الاتصال مقفولة" to Bad
        Tri.UNKNOWN -> "حالة نقطة الاتصال غير معروفة" to Warn
    }
    GlassCard(accent = color) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            PulseDot(color, hs.apEnabled == Tri.YES)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(title, color = Ink, fontWeight = FontWeight.Bold, fontSize = 19.sp)
                Text(
                    hs.apIface?.let { "الواجهة ${it.name} • البوابة ${hs.gateway}" }
                        ?: if (hs.usbIface != null) "مشاركة USB شغالة على ${hs.usbIface.name}" else "مفيش واجهة هوت سبوت ظاهرة",
                    color = Dim, fontSize = 12.sp,
                )
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Pill(if (s.phone.supports5g) "يدعم 5GHz" else "2.4GHz فقط", Accent2)
            if (s.phone.supports6g) Pill("يدعم 6GHz", Accent2)
            if (s.phone.supportsWpa3) Pill("يدعم WPA3", Accent)
            if (s.phone.vpnActive) Pill("VPN شغال", Warn)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Button(onClick = { vm.openSettings(FixAction.OPEN_HOTSPOT) }, modifier = Modifier.weight(1f)) {
                Text(if (hs.apEnabled == Tri.YES) "إعدادات الهوت سبوت" else "شغّل الهوت سبوت")
            }
            OutlinedButton(onClick = { vm.setTab(2); vm.oneClickRepair() }, modifier = Modifier.weight(1f)) {
                Text("إصلاح بضغطة")
            }
        }
        Text(
            "أندرويد مش بيسمح لأي تطبيق عادي يشغّل مشاركة النت أو يغيّر النطاق والتشفير بنفسه، فالزرار بيفتح لك الشاشة الصح.",
            color = Dim, fontSize = 11.sp,
        )
    }
}

@Composable
private fun DevicesCard(s: UiState, vm: MainViewModel) {
    GlassCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            SectionTitle("الأجهزة المتصلة", "بحث تقريبي، لأن أندرويد 10+ بيخفي جدول الأجهزة")
            Spacer(Modifier.weight(1f))
            Text(s.devices?.size?.toString() ?: "؟", color = Accent2, fontWeight = FontWeight.Bold, fontSize = 26.sp)
        }
        if (s.scanning) ProgressBar(s.scanProgress, Accent2)
        s.devices?.let { list ->
            if (list.isEmpty()) Text("ملقتش أجهزة بترد. جدار حماية ويندوز بيخفي اللابتوب لما الشبكة تكون Public.", color = Dim, fontSize = 12.sp)
            list.forEach { Text("• $it", color = Ink, fontSize = 13.sp) }
        }
        OutlinedButton(onClick = { vm.scanDevices() }, enabled = !s.scanning, modifier = Modifier.fillMaxWidth()) {
            Text(if (s.scanning) "بدوّر… ${(s.scanProgress * 100).toInt()}%" else "دوّر على الأجهزة")
        }
    }
}

private val timeFmt = SimpleDateFormat("dd/MM HH:mm", Locale.US)

@Composable
fun EventRow(e: EventEntity) {
    GlassCard(accent = if (e.ok) null else Bad.copy(alpha = 0.6f)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Pill(if (e.ok) "✓" else "!", if (e.ok) Good else Bad)
            Spacer(Modifier.width(8.dp))
            Column(Modifier.weight(1f)) {
                Text(e.title, color = Ink, fontSize = 14.sp, fontWeight = FontWeight.SemiBold)
                if (e.detail.isNotBlank()) Text(e.detail, color = Dim, fontSize = 12.sp, maxLines = 2)
            }
            Text(timeFmt.format(Date(e.time)), color = Dim, fontSize = 11.sp)
        }
    }
}
