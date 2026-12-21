package com.notchlyrics.android

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.core.content.ContextCompat
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.notchlyrics.android.data.LyricLine
import com.notchlyrics.android.ui.MainViewModel
import com.notchlyrics.android.ui.OverlayLyricsService

class MainActivity : ComponentActivity() {
    private val vm: MainViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent {
            MaterialTheme(colorScheme = darkColorScheme()) {
                Surface(modifier = Modifier.fillMaxSize(), color = Color.Black) {
                    val importLauncher = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri ->
                        if (uri != null) {
                            val text = readTextFromUri(uri)
                            if (!text.isNullOrBlank()) vm.importLocalLrc(text)
                        }
                    }
                    val notifPermissionLauncher = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { }
                    MainScreen(
                        vm = vm,
                        onOpenNotificationAccess = { openNotificationAccess() },
                        onOpenOverlayAccess = { openOverlayAccess() },
                        onStartOverlay = { startOverlay() },
                        onStopOverlay = { stopOverlay() },
                        onImportLrc = { importLauncher.launch(arrayOf("text/*", "application/octet-stream", "*/*")) },
                        onRequestPostNotifications = {
                            if (Build.VERSION.SDK_INT >= 33) {
                                notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                            }
                        }
                    )
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        val notif = isNotificationAccessGranted()
        val overlay = Settings.canDrawOverlays(this)
        vm.setPermissionState(notif, overlay)
        vm.refreshNowPlaying(false)
    }

    private fun isNotificationAccessGranted(): Boolean {
        val enabled = Settings.Secure.getString(contentResolver, "enabled_notification_listeners") ?: return false
        return enabled.contains(packageName)
    }

    private fun openNotificationAccess() {
        startActivity(Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS))
    }

    private fun openOverlayAccess() {
        val intent = Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:$packageName"))
        startActivity(intent)
    }

    private fun startOverlay() {
        if (!Settings.canDrawOverlays(this)) {
            openOverlayAccess()
            return
        }
        val intent = Intent(this, OverlayLyricsService::class.java).apply { action = OverlayLyricsService.ACTION_START }
        startForegroundService(intent)
    }

    private fun stopOverlay() {
        val intent = Intent(this, OverlayLyricsService::class.java).apply { action = OverlayLyricsService.ACTION_STOP }
        startService(intent)
    }

    private fun readTextFromUri(uri: Uri): String? {
        return try {
            contentResolver.openInputStream(uri)?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
        } catch (_: Exception) {
            null
        }
    }
}

@Composable
@OptIn(ExperimentalLayoutApi::class)
fun MainScreen(
    vm: MainViewModel,
    onOpenNotificationAccess: () -> Unit,
    onOpenOverlayAccess: () -> Unit,
    onStartOverlay: () -> Unit,
    onStopOverlay: () -> Unit,
    onImportLrc: () -> Unit,
    onRequestPostNotifications: () -> Unit
) {
    val state by vm.state.collectAsState()
    val listState = rememberLazyListState()
    var baseUrl by remember(state.communityBaseUrl) { mutableStateOf(state.communityBaseUrl) }
    var token by remember(state.communityToken) { mutableStateOf(state.communityToken) }
    var showCommunity by remember { mutableStateOf(false) }

    LaunchedEffect(state.activeIndex) {
        if (state.activeIndex >= 0) {
            val target = (state.activeIndex - 2).coerceAtLeast(0)
            listState.animateScrollToItem(target)
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .background(Color.Black)
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp)
    ) {
        Text("NotchLyrics Android", color = Color(0xFFF4D06F), fontSize = 24.sp, fontWeight = FontWeight.Bold)
        Text("Milestone A2 (Sync & UX)", color = Color(0xFFB0B0B0), fontSize = 13.sp)

        PermissionCard(
            title = "Akses Notifikasi / Media",
            ok = state.hasNotificationAccess,
            desc = if (state.hasNotificationAccess) "Aktif" else "Perlu izin untuk membaca lagu yang sedang diputar (MediaSession).",
            button = "Buka Akses Notifikasi",
            onClick = onOpenNotificationAccess
        )
        PermissionCard(
            title = "Izin Overlay",
            ok = state.hasOverlayAccess,
            desc = if (state.hasOverlayAccess) "Aktif" else "Opsional, untuk menampilkan lirik mengambang di atas aplikasi lain.",
            button = "Buka Izin Overlay",
            onClick = onOpenOverlayAccess
        )
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedButton(onClick = onRequestPostNotifications) { Text("Izin Notifikasi (Android 13+)") }
        }

        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Button(onClick = { vm.refreshNowPlaying(forceLyrics = true) }) { Text("Refresh") }
            OutlinedButton(onClick = onStartOverlay) { Text("Overlay") }
            OutlinedButton(onClick = onStopOverlay) { Text("Stop") }
            OutlinedButton(onClick = onImportLrc) { Text("Import LRC") }
        }
        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            OutlinedButton(onClick = { showCommunity = !showCommunity }) { Text(if (showCommunity) "Tutup Komunitas" else "Komunitas") }
            OutlinedButton(onClick = { vm.submitCurrentLyrics() }, enabled = state.lines.isNotEmpty()) { Text("Submit") }
            OutlinedButton(onClick = { vm.reportCurrentLyrics("wrong_timing") }, enabled = state.track.hasTrack()) { Text("Report") }
        }

        FlowRow(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Text("Offset: ${state.offsetMs} ms", color = Color(0xFFD0D0D0), fontSize = 12.sp)
            OutlinedButton(onClick = { vm.adjustOffset(-500) }) { Text("-0.5s") }
            OutlinedButton(onClick = { vm.adjustOffset(-100) }) { Text("-0.1s") }
            OutlinedButton(onClick = { vm.resetOffset() }) { Text("0") }
            OutlinedButton(onClick = { vm.adjustOffset(100) }) { Text("+0.1s") }
            OutlinedButton(onClick = { vm.adjustOffset(500) }) { Text("+0.5s") }
        }

        if (showCommunity) {
            Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF141414)), shape = RoundedCornerShape(14.dp)) {
                Column(modifier = Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text("Konfigurasi Komunitas (A3)", color = Color.White, fontWeight = FontWeight.SemiBold)
                    OutlinedTextField(
                        value = baseUrl,
                        onValueChange = { baseUrl = it },
                        label = { Text("Server base URL (contoh: https://api.notchlyrics.mrr.my.id)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    OutlinedTextField(
                        value = token,
                        onValueChange = { token = it },
                        label = { Text("Token (opsional, untuk submit)") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth()
                    )
                    FlowRow(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        Button(onClick = { vm.updateCommunityConfig(baseUrl, token) }) { Text("Simpan") }
                        Text("Resolve: /api/v1/lyrics/resolve", color = Color(0xFFB0B0B0), fontSize = 12.sp)
                    }
                }
            }
        }

        Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF141414)), shape = RoundedCornerShape(16.dp)) {
            Column(modifier = Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(state.track.title.ifBlank { "Belum ada lagu terdeteksi" }, color = Color.White, fontSize = 20.sp, fontWeight = FontWeight.SemiBold)
                Text(state.track.artist.ifBlank { "-" }, color = Color(0xFFD0D0D0), fontSize = 14.sp)
                Text("Status: ${state.status}", color = Color(0xFFB0B0B0), fontSize = 12.sp)
                if (state.source.isNotBlank()) Text("Sumber: ${state.source}", color = Color(0xFFF4D06F), fontSize = 12.sp)
                if (state.isLoading) LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
                state.message?.let { Text(it, color = Color(0xFF9CCC65), fontSize = 12.sp) }
                state.error?.let { Text(it, color = Color(0xFFFF8A80), fontSize = 12.sp) }
            }
        }

        Card(
            modifier = Modifier.fillMaxWidth().heightIn(min = 260.dp, max = 560.dp),
            colors = CardDefaults.cardColors(containerColor = Color(0xFF101010)),
            shape = RoundedCornerShape(16.dp)
        ) {
            Column(modifier = Modifier.fillMaxSize().padding(16.dp)) {
                Text("Lirik", color = Color(0xFFF4D06F), fontWeight = FontWeight.SemiBold)
                Spacer(Modifier.height(8.dp))
                if (state.lines.isEmpty()) {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Text("Lirik belum tersedia\n(putar lagu, lalu Refresh / Import LRC)", color = Color(0xFF888888), textAlign = TextAlign.Center)
                    }
                } else {
                    LazyColumn(modifier = Modifier.fillMaxSize(), state = listState) {
                        itemsIndexed(state.lines) { index, line ->
                            val active = index == state.activeIndex
                            val next = index == state.activeIndex + 1
                            val lineColor = when {
                                active -> Color(0xFFF4D06F)
                                index < state.activeIndex -> Color(0xFF888888)
                                next -> Color(0xFFE0E0E0)
                                else -> Color.White
                            }
                            if (active && line.words.isNotEmpty()) {
                                Text(
                                    text = buildKaraokeText(line, state.track.positionMs - state.offsetMs),
                                    fontSize = 20.sp,
                                    fontWeight = FontWeight.Bold,
                                    modifier = Modifier.padding(vertical = 6.dp)
                                )
                            } else {
                                Text(
                                    text = line.text,
                                    color = lineColor,
                                    fontSize = if (active) 20.sp else 16.sp,
                                    fontWeight = if (active) FontWeight.Bold else FontWeight.Normal,
                                    modifier = Modifier.padding(vertical = 6.dp)
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun buildKaraokeText(line: LyricLine, positionMs: Long) = buildAnnotatedString {
    line.words.forEach { w ->
        val color = when {
            positionMs >= w.endMs -> Color(0xFFF4D06F)
            positionMs >= w.startMs -> Color(0xFFFFE89A)
            else -> Color(0xFFB0B0B0)
        }
        withStyle(SpanStyle(color = color, fontWeight = FontWeight.Bold)) {
            append(w.text)
        }
    }
}

@Composable
private fun PermissionCard(title: String, ok: Boolean, desc: String, button: String, onClick: () -> Unit) {
    Card(colors = CardDefaults.cardColors(containerColor = Color(0xFF141414)), shape = RoundedCornerShape(14.dp)) {
        Column(
            modifier = Modifier.padding(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            Column {
                Text(title, color = Color.White, fontWeight = FontWeight.SemiBold)
                Text(desc, color = if (ok) Color(0xFF9CCC65) else Color(0xFFB0B0B0), fontSize = 12.sp)
            }
            OutlinedButton(
                onClick = onClick,
                modifier = Modifier.align(Alignment.End)
            ) {
                Text(button)
            }
        }
    }
}
