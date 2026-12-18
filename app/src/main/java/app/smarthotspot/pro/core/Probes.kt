package app.smarthotspot.pro.core

import android.net.TrafficStats
import android.os.SystemClock
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.flow.flowOn
import kotlinx.coroutines.sync.Semaphore
import kotlinx.coroutines.sync.withPermit
import kotlinx.coroutines.withContext
import java.net.ConnectException
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.concurrent.atomic.AtomicInteger
import kotlin.math.abs

data class ProbeResult(val ok: Boolean, val detail: String, val ms: Long = -1)
data class Stability(val sent: Int, val ok: Int, val avgMs: Long, val jitterMs: Long) {
    val lossPct: Int get() = if (sent == 0) 100 else (sent - ok) * 100 / sent
}
data class TrafficSample(val rxBps: Long, val txBps: Long, val sessionRx: Long, val sessionTx: Long)

object Probes {

    private fun since(t0: Long) = (System.nanoTime() - t0) / 1_000_000

    suspend fun dns(host: String = "www.google.com"): ProbeResult = withContext(Dispatchers.IO) {
        val t0 = System.nanoTime()
        try {
            val a = InetAddress.getAllByName(host)
            ProbeResult(true, "${a.size} عنوان، أولهم ${a.first().hostAddress}", since(t0))
        } catch (e: Exception) {
            ProbeResult(false, "فشل حل الاسم (${e.javaClass.simpleName})", since(t0))
        }
    }

    suspend fun http204(): ProbeResult = withContext(Dispatchers.IO) {
        val t0 = System.nanoTime()
        var c: HttpURLConnection? = null
        try {
            c = URL("https://www.google.com/generate_204").openConnection() as HttpURLConnection
            c.connectTimeout = 4000
            c.readTimeout = 4000
            c.useCaches = false
            c.instanceFollowRedirects = false
            val code = c.responseCode
            if (code == 204) ProbeResult(true, "رد 204 خلال ${since(t0)}ms", since(t0))
            else ProbeResult(false, "رد غير متوقع $code (ممكن صفحة تسجيل دخول للشبكة)", since(t0))
        } catch (e: Exception) {
            ProbeResult(false, "مفيش وصول (${e.javaClass.simpleName})", since(t0))
        } finally {
            c?.disconnect()
        }
    }

    suspend fun stability(count: Int = 8, onStep: (Int) -> Unit = {}): Stability {
        val times = mutableListOf<Long>()
        repeat(count) { i ->
            val r = http204()
            if (r.ok) times += r.ms
            onStep(i + 1)
            delay(600)
        }
        val avg = if (times.isEmpty()) 0 else times.average().toLong()
        val jitter = if (times.size < 2) 0 else times.zipWithNext { a, b -> abs(a - b) }.average().toLong()
        return Stability(count, times.size, avg, jitter)
    }

    /** true = a host answered (connected OR actively refused); false = silence. */
    private fun tcpAlive(ip: String, port: Int, timeout: Int): Boolean = try {
        Socket().use { it.connect(InetSocketAddress(ip, port), timeout) }
        true
    } catch (_: ConnectException) {
        true // RST: the host exists
    } catch (_: Exception) {
        false
    }

    /**
     * Best-effort discovery of devices on the hotspot subnet. Android 10+ hides the ARP table from apps,
     * so we knock on each address. Windows' firewall can hide a laptop on a "Public" network.
     */
    suspend fun scanSubnet(gateway: String, onProgress: (Float) -> Unit): List<String> = coroutineScope {
        val base = gateway.substringBeforeLast('.')
        val sem = Semaphore(48)
        val done = AtomicInteger(0)
        val jobs = (1..254).map { i ->
            async(Dispatchers.IO) {
                val ip = "$base.$i"
                val alive = if (ip == gateway) false else sem.withPermit {
                    val reach = try { InetAddress.getByName(ip).isReachable(300) } catch (_: Exception) { false }
                    reach || PORTS.any { p -> tcpAlive(ip, p, 250) }
                }
                onProgress(done.incrementAndGet() / 254f)
                if (alive) ip else null
            }
        }
        jobs.awaitAll().filterNotNull()
    }

    private val PORTS = intArrayOf(445, 135, 139, 62078, 80, 5353)

    fun traffic(): Flow<TrafficSample> = flow {
        fun rx() = TrafficStats.getTotalRxBytes().coerceAtLeast(0)
        fun tx() = TrafficStats.getTotalTxBytes().coerceAtLeast(0)
        val startRx = rx(); val startTx = tx()
        var lastRx = startRx; var lastTx = startTx
        var lastT = SystemClock.elapsedRealtime()
        while (true) {
            delay(1000)
            val r = rx(); val t = tx(); val now = SystemClock.elapsedRealtime()
            val dt = (now - lastT).coerceAtLeast(1) / 1000.0
            emit(
                TrafficSample(
                    ((r - lastRx) / dt).toLong().coerceAtLeast(0),
                    ((t - lastTx) / dt).toLong().coerceAtLeast(0),
                    (r - startRx).coerceAtLeast(0),
                    (t - startTx).coerceAtLeast(0),
                )
            )
            lastRx = r; lastTx = t; lastT = now
        }
    }.flowOn(Dispatchers.IO)
}
