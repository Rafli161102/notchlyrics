package com.notchlyrics.android.ui

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.PixelFormat
import android.graphics.Typeface
import android.os.IBinder
import android.view.Gravity
import android.view.WindowManager
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import com.notchlyrics.android.R
import com.notchlyrics.android.data.LocalSettings
import com.notchlyrics.android.lyrics.LrcParser
import com.notchlyrics.android.lyrics.LyricsRepository
import kotlinx.coroutines.*

class OverlayLyricsService : Service() {
    companion object {
        const val ACTION_START = "com.notchlyrics.android.action.START_OVERLAY"
        const val ACTION_STOP = "com.notchlyrics.android.action.STOP_OVERLAY"
        private const val CHANNEL_ID = "notchlyrics_overlay"
        private const val NOTIF_ID = 1001
    }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private var wm: WindowManager? = null
    private var container: LinearLayout? = null
    private var titleView: TextView? = null
    private var lyricView: TextView? = null
    private var repo: LyricsRepository? = null
    private var settings: LocalSettings? = null
    private var loopJob: Job? = null
    private var lastTrackKey: String? = null
    private var lines: List<com.notchlyrics.android.data.LyricLine> = emptyList()

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        repo = LyricsRepository(applicationContext)
        settings = LocalSettings(applicationContext)
        wm = getSystemService(Context.WINDOW_SERVICE) as WindowManager
        createChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_STOP -> {
                stopSelf()
                return START_NOT_STICKY
            }
            else -> {
                startForeground(NOTIF_ID, buildNotification("Overlay aktif"))
                ensureView()
                startLoop()
                return START_STICKY
            }
        }
    }

    private fun ensureView() {
        if (container != null) return
        val ctx = this
        val density = resources.displayMetrics.density
        val padH = (14 * density).toInt()
        val padV = (10 * density).toInt()

        val title = TextView(ctx).apply {
            text = "NotchLyrics"
            setTextColor(0xFFF4D06F.toInt())
            textSize = 11f
            typeface = Typeface.DEFAULT_BOLD
        }
        val lyric = TextView(ctx).apply {
            text = "Menunggu lagu..."
            setTextColor(0xFFFFFFFF.toInt())
            textSize = 15f
            typeface = Typeface.create(Typeface.DEFAULT, Typeface.BOLD)
        }
        val root = LinearLayout(ctx).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(padH, padV, padH, padV)
            setBackgroundColor(0xCC000000.toInt())
            addView(title)
            addView(lyric)
        }

        val params = WindowManager.LayoutParams(
            WindowManager.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
                WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
            PixelFormat.TRANSLUCENT
        ).apply {
            gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
            y = (48 * density).toInt()
        }

        try {
            wm?.addView(root, params)
            container = root
            titleView = title
            lyricView = lyric
        } catch (_: Exception) {
            // Missing overlay permission: keep service as notification-only fallback.
            container = null
            titleView = null
            lyricView = null
        }
    }

    private fun startLoop() {
        if (loopJob != null) return
        loopJob = scope.launch {
            while (isActive) {
                val nextDelay = tick()
                delay(nextDelay)
            }
        }
    }

    private suspend fun tick(): Long {
        val r = repo ?: return 2000L
        val track = r.readNowPlaying()
        if (track == null || !track.hasTrack()) {
            titleView?.text = "NotchLyrics"
            lyricView?.text = "Menunggu lagu..."
            updateNotification("Menunggu lagu...")
            return 2000L
        }
        if (track.key != lastTrackKey) {
            lastTrackKey = track.key
            titleView?.text = "${track.title} — ${track.artist}"
            lyricView?.text = "Mencari lirik..."
            updateNotification("Mencari lirik: ${track.title}")
            val result = withContext(Dispatchers.IO) { r.getLyrics(track) }
            lines = result?.lines ?: emptyList()
            if (lines.isEmpty()) {
                lyricView?.text = "Lirik tidak ditemukan"
                updateNotification("Lirik tidak ditemukan")
                return if (track.isPlaying) 1000L else 2000L
            }
        }
        val offset = settings?.getOffsetMs(track.key) ?: 0L
        val idx = LrcParser.activeIndex(lines, track.positionMs - offset)
        val line = lines.getOrNull(idx)?.text ?: "♪"
        lyricView?.text = line
        updateNotification(line)
        return if (track.isPlaying) 500L else 2000L
    }

    private fun updateNotification(text: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(NOTIF_ID, buildNotification(text))
    }

    private fun buildNotification(text: String): Notification {
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_launcher_foreground)
            .setContentTitle("NotchLyrics Overlay")
            .setContentText(text)
            .setOngoing(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .build()
    }

    private fun createChannel() {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        val channel = NotificationChannel(CHANNEL_ID, "NotchLyrics Overlay", NotificationManager.IMPORTANCE_LOW)
        nm.createNotificationChannel(channel)
    }

    override fun onDestroy() {
        loopJob?.cancel()
        scope.cancel()
        try { container?.let { wm?.removeView(it) } } catch (_: Exception) {}
        container = null
        super.onDestroy()
    }
}
