package app.smarthotspot.pro.ui

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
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
import app.smarthotspot.pro.BuildConfig
import app.smarthotspot.pro.MainViewModel
import app.smarthotspot.pro.UiState
import app.smarthotspot.pro.data.EventEntity
import app.smarthotspot.pro.data.ScanEntity
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

private val fmt = SimpleDateFormat("dd/MM/yyyy HH:mm", Locale.US)

@Composable
fun HistoryScreen(s: UiState, scans: List<ScanEntity>, events: List<EventEntity>, vm: MainViewModel) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            GlassCard(accent = Accent) {
                SectionTitle("الإصدار ${BuildConfig.VERSION_NAME}", "رقم البناء ${BuildConfig.VERSION_CODE}")
                val u = s.update
                when {
                    u != null && u.versionCode > BuildConfig.VERSION_CODE -> {
                        Text("فيه تحديث جديد: ${u.versionName}", color = Good, fontWeight = FontWeight.Bold)
                        Button(onClick = { vm.openUpdate() }, modifier = Modifier.fillMaxWidth()) { Text("نزّل التحديث") }
                    }
                    s.updateChecked && u != null -> Text("انت على آخر إصدار", color = Dim, fontSize = 13.sp)
                    s.updateChecked -> Text("مقدرتش أتأكد من التحديثات (مفيش نت؟)", color = Dim, fontSize = 13.sp)
                }
                OutlinedButton(onClick = { vm.checkUpdate() }, modifier = Modifier.fillMaxWidth()) { Text("دوّر على تحديث") }
            }
        }
        item {
            Row(verticalAlignment = Alignment.CenterVertically) {
                SectionTitle("سجل الفحوصات", "${scans.size} فحص")
            }
        }
        if (scans.isEmpty()) item { Text("لسه معملتش فحص ذكي", color = Dim, fontSize = 13.sp) }
        items(scans, key = { "s" + it.id }) { sc ->
            GlassCard(accent = if (sc.score >= 70) Good else if (sc.score >= 40) Warn else Bad) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(sc.verdict, color = Ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                        Text(fmt.format(Date(sc.time)), color = Dim, fontSize = 11.sp)
                    }
                    Text("${sc.score}", color = if (sc.score >= 70) Good else if (sc.score >= 40) Warn else Bad, fontWeight = FontWeight.Black, fontSize = 26.sp)
                }
                if (sc.findings.isNotBlank()) Text(sc.findings, color = Dim, fontSize = 12.sp)
            }
        }
        item { SectionTitle("سجل المشكلات والإصلاحات", "${events.size} حدث") }
        items(events, key = { "e" + it.id }) { EventRow(it) }
        item {
            OutlinedButton(onClick = { vm.clearHistory() }, modifier = Modifier.fillMaxWidth()) { Text("امسح السجل") }
        }
    }
}
