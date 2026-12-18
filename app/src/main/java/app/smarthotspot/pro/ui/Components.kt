package app.smarthotspot.pro.ui

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.smarthotspot.pro.engine.Severity
import java.util.Locale

val Bg = Color(0xFF070B14)
val Card1 = Color(0xFF0F1729)
val Card2 = Color(0xFF16213A)
val Line = Color(0xFF223052)
val Accent = Color(0xFF3B82F6)
val Accent2 = Color(0xFF22D3EE)
val Good = Color(0xFF22C55E)
val Warn = Color(0xFFF59E0B)
val Bad = Color(0xFFEF4444)
val Dim = Color(0xFF94A3B8)
val Ink = Color(0xFFE2E8F0)

@Composable
fun AppTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = darkColorScheme(
            primary = Accent, onPrimary = Color.White, secondary = Accent2,
            background = Bg, surface = Card1, surfaceVariant = Card2, onBackground = Ink, onSurface = Ink,
            onSurfaceVariant = Dim, outline = Line, error = Bad,
            secondaryContainer = Card2, onSecondaryContainer = Ink,
        ),
        content = content,
    )
}

fun severityColor(s: Severity): Color = when (s) {
    Severity.CRITICAL -> Bad
    Severity.HIGH -> Color(0xFFF97316)
    Severity.MEDIUM -> Warn
    Severity.LOW -> Accent2
    Severity.INFO -> Accent
}

@Composable
fun GlassCard(modifier: Modifier = Modifier, accent: Color? = null, content: @Composable ColumnScope.() -> Unit) {
    Column(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(22.dp))
            .background(Brush.verticalGradient(listOf(Card2, Card1)))
            .border(1.dp, accent?.copy(alpha = 0.55f) ?: Line, RoundedCornerShape(22.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )
}

@Composable
fun SectionTitle(text: String, sub: String? = null) {
    Column {
        Text(text, color = Ink, fontWeight = FontWeight.Bold, fontSize = 17.sp)
        if (sub != null) Text(sub, color = Dim, fontSize = 12.sp)
    }
}

@Composable
fun StatTile(label: String, value: String, color: Color, modifier: Modifier = Modifier, sub: String? = null) {
    Column(
        modifier
            .clip(RoundedCornerShape(18.dp))
            .background(Card1)
            .border(1.dp, Line, RoundedCornerShape(18.dp))
            .padding(14.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.size(8.dp).clip(CircleShape).background(color))
            Spacer(Modifier.width(6.dp))
            Text(label, color = Dim, fontSize = 12.sp)
        }
        Spacer(Modifier.height(6.dp))
        Text(value, color = Ink, fontWeight = FontWeight.Bold, fontSize = 20.sp, maxLines = 1)
        if (sub != null) Text(sub, color = Dim, fontSize = 11.sp, maxLines = 1)
    }
}

@Composable
fun Pill(text: String, color: Color) {
    Text(
        text,
        color = color,
        fontSize = 11.sp,
        fontWeight = FontWeight.SemiBold,
        modifier = Modifier
            .clip(RoundedCornerShape(50))
            .background(color.copy(alpha = 0.15f))
            .padding(horizontal = 10.dp, vertical = 3.dp),
    )
}

@Composable
fun PulseDot(color: Color, active: Boolean, size: Int = 64) {
    val t = rememberInfiniteTransition(label = "pulse")
    val p by t.animateFloat(0f, 1f, infiniteRepeatable(tween(1600, easing = LinearEasing), RepeatMode.Restart), label = "p")
    Canvas(Modifier.size(size.dp)) {
        val r = this.size.minDimension / 2
        if (active) {
            drawCircle(color.copy(alpha = (1f - p) * 0.45f), radius = r * (0.45f + 0.55f * p))
        }
        drawCircle(color.copy(alpha = 0.25f), radius = r * 0.45f)
        drawCircle(color, radius = r * 0.28f)
    }
}

@Composable
fun SpeedChart(points: List<Pair<Long, Long>>, modifier: Modifier = Modifier) {
    Canvas(modifier.fillMaxWidth().height(130.dp)) {
        val w = size.width
        val h = size.height
        for (i in 1..3) {
            val y = h * i / 4f
            drawLine(Line, Offset(0f, y), Offset(w, y), strokeWidth = 1f)
        }
        if (points.size < 2) return@Canvas
        val max = points.maxOf { maxOf(it.first, it.second) }.coerceAtLeast(10_000L).toFloat()
        fun path(sel: (Pair<Long, Long>) -> Long): Path {
            val p = Path()
            points.forEachIndexed { i, v ->
                val x = w * i / (points.size - 1).toFloat()
                val y = h - (sel(v) / max) * (h * 0.92f)
                if (i == 0) p.moveTo(x, y) else p.lineTo(x, y)
            }
            return p
        }
        val down = path { it.first }
        val fill = Path().apply { addPath(down); lineTo(w, h); lineTo(0f, h); close() }
        drawPath(fill, Brush.verticalGradient(listOf(Accent2.copy(alpha = 0.35f), Color.Transparent)))
        drawPath(down, Accent2, style = Stroke(width = 4f))
        drawPath(path { it.second }, Accent, style = Stroke(width = 3f))
    }
}

@Composable
fun ProgressBar(fraction: Float, color: Color, modifier: Modifier = Modifier) {
    Box(modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(50)).background(Line)) {
        Box(Modifier.fillMaxWidth(fraction.coerceIn(0f, 1f)).height(6.dp).clip(RoundedCornerShape(50)).background(color))
    }
}

fun fmtBytes(b: Long): String {
    val v = b.toDouble()
    return when {
        v >= 1e9 -> String.format(Locale.US, "%.2f GB", v / 1e9)
        v >= 1e6 -> String.format(Locale.US, "%.1f MB", v / 1e6)
        v >= 1e3 -> String.format(Locale.US, "%.0f KB", v / 1e3)
        else -> "$b B"
    }
}

fun fmtSpeed(bps: Long): String = fmtBytes(bps) + "/s"

fun fmtDuration(ms: Long): String {
    val s = ms / 1000
    return String.format(Locale.US, "%02d:%02d:%02d", s / 3600, (s % 3600) / 60, s % 60)
}
