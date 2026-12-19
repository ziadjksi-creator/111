package app.smarthotspot.pro.engine

import org.junit.Assert.assertEquals
import org.junit.Test

class PathAnalyzerTest {
    private fun r(rx: Long, tx: Long, remotes: List<String> = emptyList(), counters: Boolean = true) =
        PathResult(45, "ap0", counters, rx, tx, 0, 0, remotes)

    @Test fun laptopReachedPhone() =
        assertEquals("PATH_OK", PathAnalyzer.analyze(r(40, 40, listOf("10.1.1.5"))).code)

    @Test fun nothingArrives() =
        assertEquals("PATH_RX_ZERO", PathAnalyzer.analyze(r(0, 2)).code)

    @Test fun phoneReceivesButDoesNotReply() {
        val v = PathAnalyzer.analyze(r(60, 5))
        assertEquals("PATH_NO_REPLY", v.code)
        assertEquals(Severity.HIGH, v.severity)
    }

    @Test fun bothDirectionsButNoConnection() =
        assertEquals("PATH_L2_OK", PathAnalyzer.analyze(r(50, 45)).code)

    @Test fun countersBlocked() =
        assertEquals("PATH_NO_COUNTERS", PathAnalyzer.analyze(r(0, 0, counters = false)).code)

    @Test fun connectionBeatsCounters() =
        assertEquals("PATH_OK", PathAnalyzer.analyze(r(0, 0, listOf("10.1.1.5"), counters = false)).code)
}
