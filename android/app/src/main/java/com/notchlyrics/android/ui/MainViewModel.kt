package com.notchlyrics.android.ui

import android.app.Application
import android.os.SystemClock
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.notchlyrics.android.data.LyricsUiState
import com.notchlyrics.android.data.TrackInfo
import com.notchlyrics.android.lyrics.LrcParser
import com.notchlyrics.android.lyrics.LyricsRepository
import com.notchlyrics.android.media.MediaSessionEvents
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.launch

class MainViewModel(app: Application) : AndroidViewModel(app) {
    private val repo = LyricsRepository(app.applicationContext)

    private val _state = MutableStateFlow(LyricsUiState())
    val state: StateFlow<LyricsUiState> = _state.asStateFlow()

    private var lastTrackKey: String? = null
    private var fetchJob: Job? = null

    init {
        _state.value = _state.value.copy(
            communityBaseUrl = repo.getCommunityBaseUrl(),
            communityToken = repo.getCommunityToken()
        )
        viewModelScope.launch {
            MediaSessionEvents.events.collectLatest {
                refreshNowPlaying(forceLyrics = false)
            }
        }
        viewModelScope.launch {
            while (true) {
                val playing = _state.value.track.isPlaying
                val hasTrack = _state.value.track.hasTrack()
                tick()
                delay(if (playing && hasTrack) 500 else 2000)
            }
        }
    }

    fun refreshNowPlaying(forceLyrics: Boolean = false) {
        viewModelScope.launch { refreshNowPlayingInternal(forceLyrics) }
    }

    fun setPermissionState(notification: Boolean, overlay: Boolean) {
        _state.value = _state.value.copy(hasNotificationAccess = notification, hasOverlayAccess = overlay)
    }

    fun adjustOffset(deltaMs: Long) {
        val track = _state.value.track
        if (!track.hasTrack()) return
        val newOffset = (_state.value.offsetMs + deltaMs).coerceIn(-10_000L, 10_000L)
        repo.setOffsetMs(track, newOffset)
        val idx = LrcParser.activeIndex(_state.value.lines, track.positionMs - newOffset)
        _state.value = _state.value.copy(offsetMs = newOffset, activeIndex = idx)
    }

    fun resetOffset() {
        val track = _state.value.track
        if (!track.hasTrack()) return
        repo.setOffsetMs(track, 0L)
        val idx = LrcParser.activeIndex(_state.value.lines, track.positionMs)
        _state.value = _state.value.copy(offsetMs = 0L, activeIndex = idx)
    }

    fun importLocalLrc(rawLrc: String) {
        val track = _state.value.track
        if (!track.hasTrack()) {
            _state.value = _state.value.copy(error = "Putar lagu dulu sebelum impor lirik lokal.")
            return
        }
        viewModelScope.launch {
            _state.value = _state.value.copy(isLoading = true, error = null)
            val result = repo.importLocalLrc(track, rawLrc)
            if (result == null) {
                _state.value = _state.value.copy(isLoading = false, error = "File LRC tidak valid / kosong.")
            } else {
                val offset = repo.getOffsetMs(track)
                val idx = LrcParser.activeIndex(result.lines, track.positionMs - offset)
                _state.value = _state.value.copy(
                    lines = result.lines,
                    activeIndex = idx,
                    source = result.source,
                    status = "Lirik lokal aktif",
                    isLoading = false,
                    error = null,
                    offsetMs = offset
                )
            }
        }
    }

    fun updateCommunityConfig(baseUrl: String, token: String) {
        repo.setCommunityConfig(baseUrl, token)
        _state.value = _state.value.copy(communityBaseUrl = baseUrl.trim(), communityToken = token.trim(), message = "Konfigurasi komunitas disimpan.")
    }

    fun submitCurrentLyrics() {
        val s = _state.value
        if (!s.track.hasTrack() || s.lines.isEmpty()) {
            _state.value = s.copy(error = "Tidak ada lirik untuk dikirim.")
            return
        }
        viewModelScope.launch {
            _state.value = _state.value.copy(isLoading = true, error = null, message = null)
            val ok = repo.submitCurrent(s.track, s.lines)
            _state.value = _state.value.copy(
                isLoading = false,
                message = if (ok) "Submit terkirim ke server komunitas." else "Submit gagal (cek URL server/token/API).",
                error = if (ok) null else "Submit gagal."
            )
        }
    }

    fun reportCurrentLyrics(reason: String) {
        val s = _state.value
        if (!s.track.hasTrack()) {
            _state.value = s.copy(error = "Tidak ada track aktif untuk dilaporkan.")
            return
        }
        viewModelScope.launch {
            _state.value = _state.value.copy(isLoading = true, error = null, message = null)
            val ok = repo.reportCurrent(s.track, reason, details = "reported_from=android_a3")
            _state.value = _state.value.copy(
                isLoading = false,
                message = if (ok) "Laporan terkirim." else "Laporan gagal (cek URL server/API).",
                error = if (ok) null else "Laporan gagal."
            )
        }
    }

    private suspend fun refreshNowPlayingInternal(forceLyrics: Boolean) {
        val hasAccess = repo.hasNotificationAccess()
        val now = repo.readNowPlaying()
        val current = _state.value

        if (now == null || !now.hasTrack()) {
            _state.value = current.copy(
                hasNotificationAccess = hasAccess,
                status = if (hasAccess) "Menunggu pemutaran media..." else "Izin akses notifikasi/media belum aktif",
                isLoading = false
            )
            return
        }

        val trackChanged = now.key != lastTrackKey
        val shouldFetch = forceLyrics || trackChanged || current.lines.isEmpty()

        _state.value = current.copy(
            track = now,
            hasNotificationAccess = hasAccess,
            status = if (shouldFetch) "Mencari lirik..." else current.status,
            error = null
        )

        if (shouldFetch) {
            lastTrackKey = now.key
            val offset = repo.getOffsetMs(now)
            fetchJob?.cancel()
            fetchJob = viewModelScope.launch {
                _state.value = _state.value.copy(isLoading = true, offsetMs = offset)
                val result = repo.getLyrics(now, forceRefresh = forceLyrics)
                val latest = _state.value
                // Only apply if same track
                if (latest.track.key != now.key && lastTrackKey != now.key) return@launch
                if (result == null) {
                    _state.value = latest.copy(
                        lines = emptyList(),
                        activeIndex = -1,
                        source = "",
                        status = "Lirik tidak ditemukan (LRCLIB)",
                        isLoading = false,
                        offsetMs = offset
                    )
                } else {
                    val idx = LrcParser.activeIndex(result.lines, now.positionMs - offset)
                    _state.value = latest.copy(
                        track = latest.track.copy(title = result.track.title, artist = result.track.artist, album = result.track.album),
                        lines = result.lines,
                        activeIndex = idx,
                        source = if (result.cached) "${result.source}${if (result.source.contains("cache")) "" else " (cache)"}" else result.source,
                        status = if (result.instrumental) "Instrumental" else "Sinkron aktif",
                        isLoading = false,
                        offsetMs = offset
                    )
                }
            }
        } else {
            // just update position/playing
            val idx = LrcParser.activeIndex(current.lines, now.positionMs - current.offsetMs)
            _state.value = current.copy(track = now, activeIndex = idx, hasNotificationAccess = hasAccess)
        }
    }

    private suspend fun tick() {
        val hasAccess = repo.hasNotificationAccess()
        val now = repo.readNowPlaying()
        val current = _state.value
        if (now == null || !now.hasTrack()) {
            if (current.hasNotificationAccess != hasAccess) {
                _state.value = current.copy(hasNotificationAccess = hasAccess)
            }
            return
        }
        if (now.key != lastTrackKey) {
            refreshNowPlayingInternal(forceLyrics = false)
            return
        }
        val idx = LrcParser.activeIndex(current.lines, now.positionMs - current.offsetMs)
        _state.value = current.copy(
            track = now,
            activeIndex = idx,
            hasNotificationAccess = hasAccess
        )
    }
}
