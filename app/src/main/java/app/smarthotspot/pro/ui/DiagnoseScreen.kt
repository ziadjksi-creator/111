@file:OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)

package app.smarthotspot.pro.ui

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.smarthotspot.pro.MainViewModel
import app.smarthotspot.pro.UiState
import app.smarthotspot.pro.engine.Band
import app.smarthotspot.pro.engine.Finding
import app.smarthotspot.pro.engine.Security
import app.smarthotspot.pro.engine.Symptom
import app.smarthotspot.pro.engine.Tri

@Composable
fun DiagnoseScreen(s: UiState, vm: MainViewModel) {
    val a = s.answers
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        item {
            GlassCard(accent = Accent) {
                SectionTitle("المحرك الذكي للتوافق", "جاوب على اللي تعرفه، وسيب الباقي \"مش عارف\"")
                Question("اللابتوب بيعمل إيه؟", Symptom.entries, a.symptom, { it.label }) { vm.setAnswers(a.copy(symptom = it)) }
                Question("نطاق الهوت سبوت (AP band)", Band.entries, a.band, { it.label }) { vm.setAnswers(a.copy(band = it)) }
                Question("نوع التشفير (Security)", Security.entries, a.security, { it.label }) { vm.setAnswers(a.copy(security = it)) }
                Question("اللابتوب بيتصل بهوت سبوت موبايلات تانية؟", Tri.entries, a.otherHotspotsWork, { it.label }) { vm.setAnswers(a.copy(otherHotspotsWork = it)) }
                Question("الشبكة مخفية؟", Tri.entries, a.hiddenSsid, { it.label }) { vm.setAnswers(a.copy(hiddenSsid = it)) }
                Question("نتيجة الاختبار التجريبي (من تبويب اللابتوب)", Tri.entries, a.localOnlyResult, {
                    when (it) { Tri.YES -> "اتصل"; Tri.NO -> "فشل"; Tri.UNKNOWN -> "لسه" }
                }) { vm.setAnswers(a.copy(localOnlyResult = it)) }
            }
        }
        item {
            GlassCard {
                SectionTitle("تقرير ويندوز (اختياري ويزوّد الدقة)", "شغّل الأوامر دي في CMD على اللابتوب والصق الناتج هنا")
                CommandBox("netsh wlan show drivers")
                CommandBox("netsh wlan show interfaces")
                CommandBox("ipconfig /all")
                OutlinedTextField(
                    value = s.windowsText,
                    onValueChange = vm::setWindowsText,
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 3,
                    maxLines = 8,
                    textStyle = TextStyle(fontFamily = FontFamily.Monospace, fontSize = 11.sp, textDirection = TextDirection.Ltr, color = Ink),
                    placeholder = { Text("الصق الناتج هنا…", color = Dim) },
                )
                s.windows?.let { w ->
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        w.supports5g?.let { Pill(if (it) "اللابتوب يدعم 5GHz" else "اللابتوب 2.4GHz فقط", if (it) Good else Bad) }
                        w.supportsWpa3?.let { Pill(if (it) "يدعم WPA3" else "مش بيدعم WPA3", if (it) Good else Warn) }
                        w.driverYear?.let { Pill("تعريف $it", if (2026 - it >= 4) Warn else Good) }
                        if (w.apipa) Pill("IP 169.254 (فشل DHCP)", Bad)
                        w.ipv4?.let { Pill("IP $it", Accent2) }
                        w.channel?.let { Pill("قناة $it", Accent2) }
                        w.signalPct?.let { Pill("إشارة $it%", if (it < 40) Warn else Good) }
                    }
                }
                if (s.windowsText.isNotBlank() && s.windows == null) Text("مقدرتش أقرأ الناتج. اتأكد إنه من ويندوز بالإنجليزي.", color = Warn, fontSize = 12.sp)
            }
        }
        item {
            Button(onClick = { vm.runDiagnosis() }, modifier = Modifier.fillMaxWidth()) { Text("ابدأ الفحص الذكي", fontSize = 16.sp) }
        }
        s.report?.let { r ->
            item {
                GlassCard(accent = if (r.score >= 70) Good else if (r.score >= 40) Warn else Bad) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text("درجة التوافق", color = Dim, fontSize = 12.sp)
                            Text(r.verdict, color = Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp)
                        }
                        Text("${r.score}", color = if (r.score >= 70) Good else if (r.score >= 40) Warn else Bad, fontWeight = FontWeight.Black, fontSize = 40.sp)
                    }
                    ProgressBar(r.score / 100f, if (r.score >= 70) Good else if (r.score >= 40) Warn else Bad)
                }
            }
            items(r.findings, key = { it.id }) { FindingCard(it, vm) }
        }
    }
}

@Composable
private fun <T> Question(title: String, options: List<T>, selected: T, label: (T) -> String, onPick: (T) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Text(title, color = Ink, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            options.forEach { o ->
                FilterChip(selected = o == selected, onClick = { onPick(o) }, label = { Text(label(o), fontSize = 12.sp) })
            }
        }
    }
}

@Composable
fun CommandBox(cmd: String, note: String? = null) {
    val clip = LocalClipboardManager.current
    Column {
        if (note != null) Text(note, color = Dim, fontSize = 12.sp)
        Row(
            Modifier.fillMaxWidth().clip(RoundedCornerShape(12.dp)).background(Bg).padding(horizontal = 10.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(cmd, color = Accent2, fontFamily = FontFamily.Monospace, fontSize = 12.sp, modifier = Modifier.weight(1f),
                style = TextStyle(textDirection = TextDirection.Ltr))
            TextButton(onClick = { clip.setText(AnnotatedString(cmd)) }) { Text("نسخ", fontSize = 12.sp) }
        }
    }
}

@Composable
fun FindingCard(f: Finding, vm: MainViewModel) {
    val c = severityColor(f.severity)
    GlassCard(accent = c) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Pill(f.severity.label, c)
            Spacer(Modifier.width(8.dp))
            Text(f.title, color = Ink, fontWeight = FontWeight.Bold, fontSize = 15.sp, modifier = Modifier.weight(1f))
        }
        Text("السبب المحتمل", color = Dim, fontSize = 11.sp)
        Text(f.cause, color = Ink, fontSize = 13.sp)
        Text("الحل", color = Dim, fontSize = 11.sp)
        f.fix.forEachIndexed { i, step -> Text("${i + 1}. $step", color = Ink, fontSize = 13.sp) }
        f.windowsCommands.forEach { CommandBox(it) }
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("الثقة ${f.confidence}%", color = Dim, fontSize = 11.sp)
            Spacer(Modifier.width(8.dp))
            ProgressBar(f.confidence / 100f, c, Modifier.weight(1f))
        }
        if (f.actions.isNotEmpty()) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                f.actions.forEach { act -> OutlinedButton(onClick = { vm.openSettings(act) }) { Text(act.label, fontSize = 12.sp) } }
            }
        }
    }
}
