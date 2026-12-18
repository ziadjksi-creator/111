@file:OptIn(ExperimentalMaterial3Api::class)

package app.smarthotspot.pro

import android.content.Intent
import android.os.Bundle
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.viewModels
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Build
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.smarthotspot.pro.ui.Accent2
import app.smarthotspot.pro.ui.AppTheme
import app.smarthotspot.pro.ui.Bg
import app.smarthotspot.pro.ui.Card1
import app.smarthotspot.pro.ui.DashboardScreen
import app.smarthotspot.pro.ui.DiagnoseScreen
import app.smarthotspot.pro.ui.Dim
import app.smarthotspot.pro.ui.HistoryScreen
import app.smarthotspot.pro.ui.Ink
import app.smarthotspot.pro.ui.LaptopScreen
import app.smarthotspot.pro.ui.RepairScreen

class MainActivity : ComponentActivity() {
    private val vm: MainViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        handleIntent(intent)
        setContent { AppTheme { Root(vm) } }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        handleIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        vm.refreshNow()
    }

    /** Extras used by CI smoke tests: --ei tab N, --ez autorun true */
    private fun handleIntent(i: Intent?) {
        if (i == null) return
        if (i.hasExtra("tab")) vm.setTab(i.getIntExtra("tab", 0))
        if (i.getBooleanExtra("autorun", false)) vm.oneClickRepair()
    }
}

private val tabs = listOf(
    "الرئيسية" to Icons.Filled.Home,
    "التشخيص" to Icons.Filled.Search,
    "الإصلاح" to Icons.Filled.Build,
    "اللابتوب" to Icons.Filled.Settings,
    "السجل" to Icons.Filled.List,
)

@Composable
private fun Root(vm: MainViewModel) {
    val s by vm.state.collectAsStateWithLifecycle()
    val events by vm.events.collectAsStateWithLifecycle()
    val scans by vm.scans.collectAsStateWithLifecycle()
    val ctx = LocalContext.current

    LaunchedEffect(s.toast) {
        s.toast?.let { Toast.makeText(ctx, it, Toast.LENGTH_SHORT).show(); vm.consumeToast() }
    }

    CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
        Scaffold(
            containerColor = Bg,
            topBar = {
                TopAppBar(
                    title = {
                        Column {
                            Text("Smart Hotspot Pro", fontWeight = FontWeight.Bold, color = Ink, fontSize = 19.sp)
                            Text("الإصدار ${BuildConfig.VERSION_NAME}", color = Dim, fontSize = 11.sp)
                        }
                    },
                    colors = TopAppBarDefaults.topAppBarColors(containerColor = Bg),
                )
            },
            bottomBar = {
                NavigationBar(containerColor = Card1) {
                    tabs.forEachIndexed { i, (label, icon) ->
                        NavigationBarItem(
                            selected = s.tab == i,
                            onClick = { vm.setTab(i) },
                            icon = { Icon(icon, contentDescription = label) },
                            label = { Text(label, fontSize = 11.sp) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = Accent2, selectedTextColor = Accent2,
                                unselectedIconColor = Dim, unselectedTextColor = Dim, indicatorColor = Bg,
                            ),
                        )
                    }
                }
            },
        ) { pad ->
            Box(Modifier.padding(pad).fillMaxSize().background(Bg)) {
                when (s.tab) {
                    0 -> DashboardScreen(s, events, vm)
                    1 -> DiagnoseScreen(s, vm)
                    2 -> RepairScreen(s, vm)
                    3 -> LaptopScreen(s, vm)
                    else -> HistoryScreen(s, scans, events, vm)
                }
            }
        }
    }
}
