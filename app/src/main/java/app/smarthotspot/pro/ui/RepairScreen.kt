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
import app.smarthotspot.pro.TestRow
import app.smarthotspot.pro.TestStatus
import app.smarthotspot.pro.UiState

@Composable
fun RepairScreen(s: UiState, vm: MainViewModel) {
    LazyColumn(contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        item {
            GlassCard(accent = Accent) {
                SectionTitle("مركز الإصلاح المتقدم", "13 اختبار من ناحية الموبايل والإنترنت واللابتوب")
                val done = s.tests.count { it.status != TestStatus.PENDING && it.status != TestStatus.RUNNING }
                ProgressBar(done / s.tests.size.toFloat(), Accent2)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Button(onClick = { vm.oneClickRepair() }, enabled = !s.testing, modifier = Modifier.weight(1f)) {
                        Text(if (s.testing) "شغال…" else "إصلاح بضغطة")
                    }
                    OutlinedButton(onClick = { vm.runTests() }, enabled = !s.testing, modifier = Modifier.weight(1f)) {
                        Text("أعد الاختبار")
                    }
                }
                val pass = s.tests.count { it.status == TestStatus.PASS }
                val warn = s.tests.count { it.status == TestStatus.WARN }
                val fail = s.tests.count { it.status == TestStatus.FAIL }
                if (done > 0) Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    Pill("$pass نجح", Good); Pill("$warn تحذير", Warn); Pill("$fail فشل", Bad)
                }
            }
        }
        if (s.plan.isNotEmpty()) {
            item {
                GlassCard(accent = Good) {
                    SectionTitle("خطة الإصلاح")
                    s.plan.forEach { st ->
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Pill(if (st.auto) "تم تلقائياً" else "محتاج تدخلك", if (st.auto) Good else Warn)
                            Spacer(Modifier.width(8.dp))
                            Text(st.text, color = Ink, fontSize = 13.sp, modifier = Modifier.weight(1f))
                        }
                        st.action?.let { act ->
                            OutlinedButton(onClick = { vm.openSettings(act) }, modifier = Modifier.fillMaxWidth()) { Text(act.label, fontSize = 12.sp) }
                        }
                    }
                }
            }
        }
        items(s.tests, key = { it.id }) { TestCard(it) }
    }
}

@Composable
private fun TestCard(t: TestRow) {
    val (label, c) = when (t.status) {
        TestStatus.PENDING -> "لسه" to Dim
        TestStatus.RUNNING -> "شغال…" to Accent2
        TestStatus.PASS -> "سليم" to Good
        TestStatus.WARN -> "تحذير" to Warn
        TestStatus.FAIL -> "فشل" to Bad
    }
    GlassCard(accent = if (t.status == TestStatus.FAIL) Bad else null) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(t.title, color = Ink, fontWeight = FontWeight.SemiBold, fontSize = 14.sp)
                if (t.detail.isNotBlank()) Text(t.detail, color = Dim, fontSize = 12.sp)
            }
            Pill(label, c)
        }
    }
}
