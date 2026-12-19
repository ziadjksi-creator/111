package app.smarthotspot.pro.core

import app.smarthotspot.pro.engine.PathAnalyzer
import app.smarthotspot.pro.engine.PathResult
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.withContext
import java.io.File
import java.net.DatagramPacket
import java.net.DatagramSocket
import java.net.ServerSocket
import java.net.SocketTimeoutException
import java.util.Collections

data class PathProgress(val secondsLeft: Int, val rx: Long, val tx: Long, val remotes: List<String>)

/**
 * Finds out whether the laptop's packets actually reach the phone, with no internet involved:
 *  - opens a TCP + UDP listener on port 8088 and records who talks to it,
 *  - reads the hotspot interface's kernel packet counters (rx/tx) before and after.
 * Both are readable by a normal app, so no special permission is needed.
 */
object PathProbe {

    private class Counters(val rx: Long, val tx: Long, val rxDrop: Long, val txDrop: Long)

    private fun stat(iface: String, name: String): Long? = try {
        File("/sys/class/net/$iface/statistics/$name").readText().trim().toLong()
    } catch (_: Throwable) {
        null
    }

    private fun counters(iface: String?): Counters? {
        if (iface == null) return null
        val rx = stat(iface, "rx_packets") ?: return null
        val tx = stat(iface, "tx_packets") ?: return null
        return Counters(rx, tx, stat(iface, "rx_dropped") ?: 0, stat(iface, "tx_dropped") ?: 0)
    }

    suspend fun run(iface: String?, seconds: Int, onProgress: (PathProgress) -> Unit): PathResult =
        withContext(Dispatchers.IO) {
            val remotes = Collections.synchronizedList(mutableListOf<String>())
            val before = counters(iface)
            var tcp: ServerSocket? = null
            var udp: DatagramSocket? = null
            try {
                tcp = try { ServerSocket(PathAnalyzer.PORT).apply { soTimeout = 500; reuseAddress = true } } catch (_: Throwable) { null }
                udp = try { DatagramSocket(PathAnalyzer.PORT).apply { soTimeout = 500 } } catch (_: Throwable) { null }
                val deadline = System.currentTimeMillis() + seconds * 1000L

                coroutineScope {
                    val tcpJob = async {
                        while (isActive && System.currentTimeMillis() < deadline) {
                            val srv = tcp ?: break
                            try {
                                srv.accept().use { c ->
                                    remotes += c.inetAddress.hostAddress ?: "?"
                                    c.soTimeout = 500
                                    try { c.getInputStream().read(ByteArray(512)) } catch (_: Exception) {}
                                    val body = "OK from phone\n"
                                    c.getOutputStream().write(
                                        ("HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n$body").toByteArray()
                                    )
                                }
                            } catch (_: SocketTimeoutException) {
                            } catch (e: CancellationException) { throw e
                            } catch (_: Exception) {
                            }
                        }
                    }
                    val udpJob = async {
                        val buf = ByteArray(512)
                        while (isActive && System.currentTimeMillis() < deadline) {
                            val s = udp ?: break
                            try {
                                val p = DatagramPacket(buf, buf.size)
                                s.receive(p)
                                remotes += p.address.hostAddress ?: "?"
                                s.send(DatagramPacket(p.data, p.length, p.address, p.port))
                            } catch (_: SocketTimeoutException) {
                            } catch (e: CancellationException) { throw e
                            } catch (_: Exception) {
                            }
                        }
                    }
                    // progress ticker
                    var left = seconds
                    while (left > 0 && isActive) {
                        val now = counters(iface)
                        onProgress(
                            PathProgress(
                                left,
                                if (before != null && now != null) now.rx - before.rx else 0,
                                if (before != null && now != null) now.tx - before.tx else 0,
                                remotes.toList().distinct(),
                            )
                        )
                        delay(1000)
                        left--
                    }
                    tcpJob.await(); udpJob.await()
                }
            } finally {
                try { tcp?.close() } catch (_: Throwable) {}
                try { udp?.close() } catch (_: Throwable) {}
            }
            val after = counters(iface)
            PathResult(
                seconds = seconds,
                iface = iface,
                countersAvailable = before != null && after != null,
                rxPackets = if (before != null && after != null) after.rx - before.rx else 0,
                txPackets = if (before != null && after != null) after.tx - before.tx else 0,
                rxDropped = if (before != null && after != null) after.rxDrop - before.rxDrop else 0,
                txDropped = if (before != null && after != null) after.txDrop - before.txDrop else 0,
                remotes = remotes.toList().distinct(),
            )
        }
}
