package app.smarthotspot.pro.engine

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class EngineTest {

    private val healthyPhone = PhoneFacts(
        sdk = 34, manufacturer = "realme", supports5g = true, supportsWpa3 = true,
        apActive = Tri.YES, apIfaceIpv4 = "192.168.43.1",
        upstreamAvailable = true, upstreamValidated = true, upstreamCellular = true,
    )

    private val oldLaptopDrivers = """
        Interface name: Wi-Fi
            Driver                    : Realtek RTL8723DE 802.11b/g/n PCIe Adapter
            Vendor                    : Realtek Semiconductor Corp.
            Date                      : 3/12/2019
            Radio types supported     : 802.11b 802.11g 802.11n
            Authentication and cipher supported in infrastructure mode:
                                        Open            None
                                        WPA2-Personal   CCMP
    """.trimIndent()

    private val ids = { r: Report -> r.findings.map { it.id } }

    @Test fun parser_reads_old_2_4_only_card() {
        val w = WindowsReportParser.parse(oldLaptopDrivers)
        assertNotNull(w)
        assertEquals(false, w!!.supports5g)
        assertEquals(false, w.supportsWpa3)
        assertEquals(2019, w.driverYear)
        assertEquals(listOf("802.11b", "802.11g", "802.11n"), w.radioTypes)
    }

    @Test fun parser_reads_modern_card_and_interface() {
        val txt = """
            Radio types supported     : 802.11b 802.11g 802.11n 802.11a 802.11ac 802.11ax
                                        WPA3-Personal   GCMP-256
            Date                      : 5/2/2024
            State                  : connected
            SSID                   : realme 11
            Radio type             : 802.11ac
            Band                   : 5 GHz
            Channel                : 149
            Signal                 : 38%
        """.trimIndent()
        val w = WindowsReportParser.parse(txt)!!
        assertEquals(true, w.supports5g)
        assertEquals(true, w.supportsWpa3)
        assertEquals(149, w.channel)
        assertEquals(38, w.signalPct)
        assertEquals("realme 11", w.ssid)
        assertEquals("connected", w.state)
    }

    @Test fun parser_detects_apipa_and_static_ip() {
        val txt = """
            DHCP Enabled. . . . . . . . . . . : No
            Autoconfiguration IPv4 Address. . : 169.254.12.7(Preferred)
        """.trimIndent()
        val w = WindowsReportParser.parse(txt)!!
        assertTrue(w.apipa)
        assertEquals(false, w.dhcpEnabled)
    }

    @Test fun parser_returns_null_for_garbage() {
        assertNull(WindowsReportParser.parse(""))
        assertNull(WindowsReportParser.parse("hello world"))
    }

    @Test fun band_5g_with_2_4_only_laptop_is_critical_top() {
        val w = WindowsReportParser.parse(oldLaptopDrivers)
        val r = CompatibilityEngine.analyze(healthyPhone, UserAnswers(band = Band.B5, symptom = Symptom.NOT_VISIBLE), w)
        assertEquals("band_5g_confirmed", r.findings.first().id)
        assertEquals(Severity.CRITICAL, r.findings.first().severity)
        assertTrue(r.score < 60)
    }

    @Test fun wpa3_only_with_old_laptop_is_critical() {
        val w = WindowsReportParser.parse(oldLaptopDrivers)
        val r = CompatibilityEngine.analyze(healthyPhone, UserAnswers(band = Band.B24, security = Security.WPA3, symptom = Symptom.AUTH_FAILS), w)
        assertTrue("wpa3_only" in ids(r))
        assertTrue("stale_profile" in ids(r))
        assertTrue("old_driver" in ids(r))
        assertEquals(Severity.CRITICAL, r.findings.first().severity)
    }

    @Test fun phone_on_5ghz_wifi_drags_hotspot() {
        val p = healthyPhone.copy(staApConcurrency = true, wifiClientConnected = true, wifiClientFreqMhz = 5180)
        val r = CompatibilityEngine.analyze(p, UserAnswers(band = Band.B24, symptom = Symptom.NOT_VISIBLE), null)
        val f = r.findings.first { it.id == "concurrency_channel" }
        assertEquals(Severity.HIGH, f.severity)
    }

    @Test fun static_ip_on_laptop_is_critical_dhcp() {
        val w = WindowsReportParser.parse("DHCP Enabled. . . : No\nIPv4 Address. . . : 10.0.0.5(Preferred)")
        val r = CompatibilityEngine.analyze(healthyPhone, UserAnswers(symptom = Symptom.NO_IP), w)
        val f = r.findings.first()
        assertEquals("dhcp_fail", f.id)
        assertEquals(Severity.CRITICAL, f.severity)
        assertTrue(CompatibilityEngine.CMD_DHCP_AUTO in f.windowsCommands)
    }

    @Test fun no_internet_with_vpn_and_ipv6_only() {
        val p = healthyPhone.copy(vpnActive = true, upstreamHasIpv4 = false)
        val r = CompatibilityEngine.analyze(p, UserAnswers(symptom = Symptom.NO_INTERNET), null)
        assertTrue("vpn" in ids(r))
        assertTrue("ipv6_only" in ids(r))
        assertFalse("carrier_or_dns" in ids(r)) // VPN explains it better
    }

    @Test fun phone_without_internet_is_critical_when_laptop_says_no_internet() {
        val p = healthyPhone.copy(upstreamValidated = false)
        val r = CompatibilityEngine.analyze(p, UserAnswers(symptom = Symptom.NO_INTERNET), null)
        assertEquals("phone_no_internet", r.findings.first().id)
    }

    @Test fun ab_test_success_points_to_config() {
        val r = CompatibilityEngine.analyze(healthyPhone, UserAnswers(symptom = Symptom.NOT_VISIBLE, localOnlyResult = Tri.YES), null)
        assertEquals("ab_config", r.findings.first().id)
    }

    @Test fun channel_12_13_when_other_phones_work_on_2_4() {
        val r = CompatibilityEngine.analyze(healthyPhone, UserAnswers(band = Band.B24, symptom = Symptom.NOT_VISIBLE, otherHotspotsWork = Tri.YES), null)
        assertTrue("channel_12_13" in ids(r))
        assertTrue("suggest_ab" in ids(r))
        assertFalse("band_5g_likely" in ids(r))
    }

    @Test fun healthy_and_working_has_high_score() {
        val r = CompatibilityEngine.analyze(healthyPhone, UserAnswers(symptom = Symptom.WORKS), null)
        assertTrue(r.score >= 90)
    }

    @Test fun usb_tether_is_reported() {
        val r = CompatibilityEngine.analyze(healthyPhone.copy(usbTetherActive = true), UserAnswers(), null)
        assertTrue("usb_tether" in ids(r))
    }

    @Test fun findings_are_sorted_by_severity() {
        val p = healthyPhone.copy(powerSave = true, vpnActive = true)
        val r = CompatibilityEngine.analyze(p, UserAnswers(band = Band.B6, symptom = Symptom.DROPS), null)
        val weights = r.findings.map { it.severity.weight }
        assertEquals(weights.sortedDescending(), weights)
    }
}
