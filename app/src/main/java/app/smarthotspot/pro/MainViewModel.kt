package app.smarthotspot.pro

import android.app.Application
import android.content.Intent
import android.net.Uri
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import app.smarthotspot.pro.core.HotspotMonitor
import app.smarthotspot.pro.core.HotspotSnapshot
import app.smarthotspot.pro.core.LocalHotspotTester
import app.smarthotspot.pro.core.LohState
import app.smarthotspot.pro.core.NetworkInspector
import app.smarthotspot.pro.core.Probes
import app.smarthotspot.pro.core.SystemSettings
import app.smarthotspot.pro.core.UpdateChecker
import app.smarthotspot.pro.core.UpdateInfo
import app.smarthotspot.pro.data.AppDb
import app.smarthotspot.pro.data.EventEntity
import app.smarthotspot.pro.data.ScanEntity
import app.smarthotspot.pro.engine.CompatibilityEngine
import app.smarthotspot.pro.engine.FixAction
import app.smarthotspot.pro.engine.PathAnalyzer
import app.smarthotspot.pro.engine.PathResult
import app.smarthotspot.pro.engine.PathVerdict
import app.smarthotspot.pro.engine.PhoneFacts
import app.smarthotspot.pro.core.PathProbe
import app.smarthotspot.pro.core.PathProgress
import app.smarthotspot.pro.engine.Report
import app.smarthotspot.pro.engine.Severity
import app.smarthotspot.pro.engine.Symptom
import app.smarthotspot.pro.engine.Tri
import app.smarthotspot.pro.engine.UserAnswers
import app.smarthotspot.pro.engine.WindowsFacts
import app.smarthotspot.pro.engine.WindowsReportParser
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

enum class TestStatus { PENDING, RUNNING, PASS, WARN, FAIL }
data class TestRow(val id: String, val title: String, val status: TestStatus = TestStatus.PENDING, val detail: String = "")
data class PlanStep(val text: String, val auto: Boolean, val action: FixAction? = null)

data class UiState(
    val tab: Int = 0,
    val hotspot: HotspotSnapshot = HotspotSnapshot(),
    val phone: PhoneFacts = PhoneFacts(),
    val sessionStart: Long? = null,
    val rxBps: Long = 0,
    val txBps: Long = 0,
    val sessionRx: Long = 0,
    val sessionTx: Long = 0,
    val speed: List<Pair<Long, Long>> = emptyList(),
    val internetOk: Boolean? = null,
    val latencyMs: Long = -1,
    val devices: List<String>? = null,
    val scanning: Boolean = false,
    val scanProgress: Float = 0f,
    val answers: UserAnswers = UserAnswers(),
    val windowsText: String = "",
    val windows: WindowsFacts? = null,
    val report: Report? = null,
    val tests: List<TestRow> = MainViewModel.defaultTests(),
    val testing: Boolean = false,
    val plan: List<PlanStep> = emptyList(),
    val loh: LohState = LohState.Idle,
    val pathRunning: Boolean = false,
    val pathProgress: PathProgress? = null,
    val pathResult: PathResult? = null,
    val pathVerdict: PathVerdict? = null,
    val update: UpdateInfo? = null,
    val updateChecked: Boolean = false,
    val toast: String? = null,
)

class MainViewModel(app: Application) : AndroidViewModel(app) {
    private val ctx = app.applicationContext
    private val monitor = HotspotMonitor(ctx)
    private val inspector = NetworkInspector(ctx)
    private val loh = LocalHotspotTester(ctx)
    private val dao = AppDb.get(ctx).dao()

    private val _s = MutableStateFlow(UiState())
    val state: StateFlow<UiState> = _s.asStateFlow()
    val events = dao.events().stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())
    val scans = dao.scans().stateIn(viewModelScope, SharingStarted.Eagerly, emptyList())
    val capabilities = inspector.capabilities()

    private var lastAp: Tri = Tri.UNKNOWN
    private var testJob: Job? = null

    init {
        monitor.start()
        viewModelScope.launch { pollLoop() }
        viewModelScope.launch { internetLoop() }
        viewModelScope.launch {
            Probes.traffic().collect { t ->
                _s.update {
                    it.copy(
                        rxBps = t.rxBps, txBps = t.txBps, sessionRx = t.sessionRx, sessionTx = t.sessionTx,
                        speed = (it.speed + (t.rxBps to t.txBps)).takeLast(60),
                    )
                }
            }
        }
        viewModelScope.launch {
            val u = UpdateChecker.latest()
            _s.update { it.copy(update = u, updateChecked = true) }
        }
    }

    private suspend fun pollLoop() {
        while (true) {
            refreshNow()
            delay(2000)
        }
    }

    fun refreshNow() {
        val hs = monitor.snapshot()
        val pf = inspector.phoneFacts(hs)
        if (hs.apEnabled != lastAp) {
            if (lastAp != Tri.UNKNOWN || hs.apEnabled == Tri.YES) {
                log("hotspot", if (hs.apEnabled == Tri.YES) "الهوت سبوت اشتغل" else "الهوت سبوت اتقفل",
                    hs.gateway ?: "", hs.apEnabled == Tri.YES)
            }
            lastAp = hs.apEnabled
        }
        _s.update {
            it.copy(
                hotspot = hs, phone = pf,
                sessionStart = when {
                    hs.apEnabled == Tri.YES && it.sessionStart == null -> System.currentTimeMillis()
                    hs.apEnabled != Tri.YES -> null
                    else -> it.sessionStart
                },
            )
        }
    }

    private suspend fun internetLoop() {
        while (true) {
            val r = Probes.http204()
            _s.update { it.copy(internetOk = r.ok, latencyMs = if (r.ok) r.ms else -1) }
            delay(10_000)
        }
    }

    // ---------------- Navigation / misc ----------------
    fun setTab(t: Int) = _s.update { it.copy(tab = t.coerceIn(0, 4)) }
    fun consumeToast() = _s.update { it.copy(toast = null) }
    private fun toast(msg: String) = _s.update { it.copy(toast = msg) }

    fun openSettings(a: FixAction) {
        when (a) {
            FixAction.RUN_LOCAL_TEST, FixAction.OPEN_LAPTOP_GUIDE -> setTab(3)
            else -> {
                val ok = SystemSettings.open(ctx, a)
                if (!ok) toast("مقدرتش أفتح الشاشة دي على موبايلك، افتحها يدوي من الإعدادات.")
                log("action", a.label, if (ok) "اتفتحت" else "مش متاحة", ok)
            }
        }
    }

    fun openLocationSettings() { SystemSettings.openLocation(ctx) }
    fun openDeveloperSettings() { SystemSettings.openDeveloper(ctx) }

    fun openUpdate() {
        val url = _s.value.update?.apkUrl ?: UpdateChecker.APK_URL
        try {
            ctx.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
        } catch (_: Throwable) { toast("مفيش متصفح يفتح الرابط") }
    }

    fun checkUpdate() = viewModelScope.launch {
        val u = UpdateChecker.latest()
        _s.update { it.copy(update = u, updateChecked = true) }
        toast(
            when {
                u == null -> "مقدرتش أوصل لسيرفر التحديثات"
                u.versionCode > BuildConfig.VERSION_CODE -> "فيه تحديث جديد ${u.versionName}"
                else -> "انت على آخر إصدار"
            }
        )
    }

    // ---------------- Diagnosis ----------------
    fun setAnswers(a: UserAnswers) = _s.update { it.copy(answers = a) }

    fun setWindowsText(t: String) = _s.update { it.copy(windowsText = t, windows = WindowsReportParser.parse(t)) }

    fun runDiagnosis(): Report {
        refreshNow()
        val st = _s.value
        val r = CompatibilityEngine.analyze(st.phone, st.answers, st.windows)
        _s.update { it.copy(report = r) }
        viewModelScope.launch {
            dao.insertScan(
                ScanEntity(
                    time = System.currentTimeMillis(), score = r.score, verdict = r.verdict,
                    findings = r.findings.filter { it.severity != Severity.INFO }.joinToString(" • ") { it.title },
                )
            )
        }
        log("scan", "فحص ذكي: ${r.score}/100", r.verdict, r.score >= 70)
        return r
    }

    // ---------------- Repair center ----------------
    fun runTests(thenPlan: Boolean = false) {
        if (testJob?.isActive == true) return
        testJob = viewModelScope.launch {
            _s.update { it.copy(testing = true, tests = defaultTests(), plan = emptyList()) }
            refreshNow()
            val st0 = _s.value
            val hs = st0.hotspot
            val p = st0.phone

            set("hotspot", TestStatus.RUNNING)
            when (hs.apEnabled) {
                Tri.YES -> set("hotspot", TestStatus.PASS, "شغالة${hs.apIface?.let { " على ${it.name}" } ?: ""} (المصدر: ${hs.source})")
                Tri.NO -> set("hotspot", TestStatus.FAIL, "مقفولة")
                Tri.UNKNOWN -> set("hotspot", TestStatus.WARN, "النظام مش بيسمح بقراءة الحالة. لو شغالة كمّل عادي.")
            }

            val gw = hs.gateway
            set("gateway", if (gw != null) TestStatus.PASS else if (hs.apEnabled == Tri.YES) TestStatus.WARN else TestStatus.FAIL,
                gw?.let { "الأجهزة المتصلة هتستخدم $it كبوابة" } ?: "مفيش واجهة هوت سبوت ليها عنوان IP")

            set("dhcp", if (gw != null && HotspotMonitor.isPrivateGateway(gw)) TestStatus.PASS else TestStatus.WARN,
                gw?.let { "خادم DHCP جاهز يوزّع ${it.substringBeforeLast('.')}.2 لحد .254 (استنتاج من الواجهة)" }
                    ?: "مقدرتش أتأكد، لأن واجهة الهوت سبوت مش ظاهرة")

            set("upstream", when {
                p.upstreamValidated -> TestStatus.PASS
                p.upstreamAvailable -> TestStatus.FAIL
                else -> TestStatus.FAIL
            }, when {
                p.upstreamValidated -> if (p.upstreamCellular) "بيانات الموبايل شغالة ومتحقق منها" else "متصل ومتحقق منه"
                p.upstreamAvailable -> "متصل بس الإنترنت مش بيعدّي"
                else -> "مفيش مصدر إنترنت (بيانات الموبايل مقفولة؟)"
            })

            set("dns", TestStatus.RUNNING)
            val d = Probes.dns()
            set("dns", if (d.ok) TestStatus.PASS else TestStatus.FAIL, d.detail + if (d.ms >= 0) " • ${d.ms}ms" else "")

            set("internet", TestStatus.RUNNING)
            val h = Probes.http204()
            set("internet", if (h.ok) TestStatus.PASS else TestStatus.FAIL, h.detail)

            set("ipv4", if (!p.upstreamCellular) TestStatus.PASS else if (p.upstreamHasIpv4) TestStatus.PASS else TestStatus.WARN,
                if (p.upstreamCellular && !p.upstreamHasIpv4) "الشركة مدياك IPv6 بس، وده ساعات بيعمل مشاكل مع ويندوز" else "IPv4 متاح")
            set("vpn", if (p.vpnActive) TestStatus.WARN else TestStatus.PASS, if (p.vpnActive) "VPN شغال وممكن يمنع نت الأجهزة المتصلة" else "مفيش VPN")
            set("pdns", if (p.privateDnsActive && p.privateDnsHost != null) TestStatus.WARN else TestStatus.PASS,
                if (p.privateDnsActive && p.privateDnsHost != null) "DNS خاص: ${p.privateDnsHost}" else "تلقائي")
            set("power", if (p.powerSave) TestStatus.WARN else TestStatus.PASS, if (p.powerSave) "توفير الطاقة شغال" else "مقفول")
            val on5 = p.wifiClientConnected && p.wifiClientFreqMhz >= 4900
            val freqUnknown = p.wifiClientConnected && p.wifiClientFreqMhz <= 0
            set("concurrency", if ((on5 || freqUnknown) && p.staApConcurrency) TestStatus.WARN else TestStatus.PASS,
                when {
                    on5 && p.staApConcurrency -> "الموبايل على واي فاي ${p.wifiClientFreqMhz}MHz، والهوت سبوت هيتجرّ لنفس النطاق"
                    freqUnknown && p.staApConcurrency -> "الموبايل متصل بواي فاي (النظام مخبّي التردد). افصله عشان الهوت سبوت يختار قناته بحرية"
                    freqUnknown -> "الموبايل متصل بواي فاي (التردد مخفي)"
                    p.wifiClientConnected -> "الموبايل متصل بواي فاي ${p.wifiClientFreqMhz}MHz"
                    else -> "الموبايل مش متصل بواي فاي (أفضل حالة)"
                })

            val st = _s.value
            val w = st.windows
            val wip = w?.ipv4
            val laptopStatus = when {
                w?.apipa == true || st.answers.symptom == Symptom.NO_IP -> TestStatus.FAIL to "اللابتوب مأخدش IP (فشل DHCP من ناحيته)"
                st.answers.symptom == Symptom.AUTH_FAILS -> TestStatus.FAIL to "فشل المصادقة (الباسورد أو التشفير)"
                st.answers.symptom == Symptom.NOT_VISIBLE -> TestStatus.FAIL to "اللابتوب مش شايف الشبكة"
                st.answers.symptom == Symptom.WORKS -> TestStatus.PASS to "شغال"
                wip != null -> TestStatus.PASS to "اللابتوب واخد $wip"
                else -> TestStatus.WARN to "مش معروف، اختار العَرَض من تبويب التشخيص"
            }
            set("laptop", laptopStatus.first, laptopStatus.second)

            set("stability", TestStatus.RUNNING, "0/8")
            val sres = Probes.stability(8) { n -> set("stability", TestStatus.RUNNING, "$n/8") }
            set("stability", when {
                sres.lossPct == 0 && sres.jitterMs < 150 -> TestStatus.PASS
                sres.lossPct <= 25 -> TestStatus.WARN
                else -> TestStatus.FAIL
            }, "فقد ${sres.lossPct}% • متوسط ${sres.avgMs}ms • تذبذب ${sres.jitterMs}ms")

            val failed = _s.value.tests.count { it.status == TestStatus.FAIL }
            val warned = _s.value.tests.count { it.status == TestStatus.WARN }
            log("tests", "اختبارات الإصلاح", "$failed فشل • $warned تحذير", failed == 0)
            _s.update { it.copy(testing = false) }
            if (thenPlan) buildPlan()
        }
    }

    /** One-Click Repair: measure, diagnose, do what an app is allowed to do, list the rest. */
    private var stoppedLohForRepair = false

    fun oneClickRepair() {
        stoppedLohForRepair = _s.value.loh !is LohState.Idle
        if (stoppedLohForRepair) stopLocalTest()
        runTests(thenPlan = true)
    }

    private fun buildPlan() {
        val r = runDiagnosis()
        val st = _s.value
        val steps = mutableListOf(
            PlanStep("قِست حالة الهوت سبوت والبوابة وDHCP والإنترنت وDNS والاستقرار", auto = true),
            PlanStep("حلّلت ${r.findings.size} احتمال ورتبتهم حسب الخطورة والثقة", auto = true),
            PlanStep("سجّلت النتيجة في السجل عشان تقارن بعد الإصلاح", auto = true),
        )
        if (stoppedLohForRepair) steps += PlanStep("قفلت الشبكة التجريبية عشان متتعارضش مع الهوت سبوت", auto = true)
        r.findings.filter { it.severity != Severity.INFO }.take(5).forEach { f ->
            steps += PlanStep("${f.title}: ${f.fix.firstOrNull() ?: ""}", auto = false, action = f.actions.firstOrNull())
        }
        if (r.findings.none { it.severity != Severity.INFO }) {
            steps += PlanStep("مفيش حاجة محتاجة إصلاح من ناحية الموبايل. لو اللابتوب لسه مش بيتصل اختار العَرَض في التشخيص.", auto = false, action = null)
        }
        steps += PlanStep("بعد ما تطبّق الخطوات دوس \"أعد الاختبار\"", auto = false)
        _s.update { it.copy(plan = steps) }
    }

    private fun set(id: String, status: TestStatus, detail: String = "") =
        _s.update { s -> s.copy(tests = s.tests.map { if (it.id == id) it.copy(status = status, detail = detail) else it }) }

    // ---------------- Devices ----------------
    fun scanDevices() {
        val gw = _s.value.hotspot.gateway
        if (gw == null) { toast("شغّل الهوت سبوت الأول"); return }
        if (_s.value.scanning) return
        viewModelScope.launch {
            _s.update { it.copy(scanning = true, scanProgress = 0f) }
            val found = Probes.scanSubnet(gw) { p -> _s.update { it.copy(scanProgress = p) } }
            _s.update { it.copy(scanning = false, devices = found) }
            log("devices", "بحث عن الأجهزة", "${found.size} جهاز: ${found.joinToString()}", true)
        }
    }

    // ---------------- Path test (does the laptop's traffic reach the phone?) ----------------
    fun startPathTest(seconds: Int = 45) {
        if (_s.value.pathRunning) return
        val ap = _s.value.hotspot.apIface?.name
        if (_s.value.hotspot.gateway == null) { toast("شغّل الهوت سبوت الأول"); return }
        viewModelScope.launch {
            _s.update { it.copy(pathRunning = true, pathResult = null, pathVerdict = null, pathProgress = null) }
            val r = PathProbe.run(ap, seconds) { p -> _s.update { it.copy(pathProgress = p) } }
            val v = PathAnalyzer.analyze(r)
            _s.update { it.copy(pathRunning = false, pathResult = r, pathVerdict = v) }
            log("path", v.title, "rx=${r.rxPackets} tx=${r.txPackets} remotes=${r.remotes.joinToString()}", v.severity != Severity.HIGH)
        }
    }

    // ---------------- LocalOnlyHotspot A/B test ----------------
    fun startLocalTest() {
        loh.start { st ->
            _s.update { it.copy(loh = st) }
            when (st) {
                is LohState.Running -> log("loh", "الشبكة التجريبية اشتغلت", st.ssid, true)
                is LohState.Failed -> log("loh", "الشبكة التجريبية فشلت", st.message, false)
                else -> {}
            }
        }
    }

    fun stopLocalTest() {
        loh.stop()
        _s.update { it.copy(loh = LohState.Idle) }
    }

    fun recordLocalResult(worked: Boolean) {
        setAnswers(_s.value.answers.copy(localOnlyResult = if (worked) Tri.YES else Tri.NO))
        stopLocalTest()
        runDiagnosis()
        setTab(1)
    }

    // ---------------- History ----------------
    fun clearHistory() = viewModelScope.launch { dao.clearEvents(); dao.clearScans() }

    private fun log(kind: String, title: String, detail: String, ok: Boolean) {
        viewModelScope.launch {
            dao.insertEvent(EventEntity(time = System.currentTimeMillis(), kind = kind, title = title, detail = detail, ok = ok))
        }
    }

    override fun onCleared() {
        monitor.stop()
        loh.stop()
    }

    companion object {
        fun defaultTests() = listOf(
            TestRow("hotspot", "حالة نقطة الاتصال"),
            TestRow("gateway", "البوابة (Gateway)"),
            TestRow("dhcp", "جاهزية DHCP وتوزيع IP"),
            TestRow("upstream", "مصدر الإنترنت في الموبايل"),
            TestRow("dns", "اختبار DNS"),
            TestRow("internet", "الوصول للإنترنت"),
            TestRow("ipv4", "IPv4 / IPv6"),
            TestRow("vpn", "VPN"),
            TestRow("pdns", "DNS الخاص"),
            TestRow("power", "توفير الطاقة"),
            TestRow("concurrency", "تعارض الواي فاي مع الهوت سبوت"),
            TestRow("laptop", "حالة اللابتوب (مصادقة / IP)"),
            TestRow("stability", "استقرار الاتصال"),
        )
    }
}
