package com.notchlyrics.android.lyrics

import android.content.Context
import com.notchlyrics.android.data.LyricLine
import com.notchlyrics.android.data.LocalSettings
import com.notchlyrics.android.data.LyricsCache
import com.notchlyrics.android.data.LyricsResult
import com.notchlyrics.android.data.TrackInfo
import com.notchlyrics.android.media.NowPlayingReader
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

class LyricsRepository(context: Context) {
    private val appContext = context.applicationContext
    private val reader = NowPlayingReader(appContext)
    private val client = LrcLibClient()
    private val cache = LyricsCache(appContext)
    private val settings = LocalSettings(appContext)
    private val community = CommunityApiClient(
        baseUrlProvider = { settings.getCommunityBaseUrl() },
        tokenProvider = { settings.getCommunityToken() }
    )

    fun hasNotificationAccess(): Boolean = reader.hasNotificationAccess()

    fun readNowPlaying(): TrackInfo? = reader.readBest()

    fun getOffsetMs(track: TrackInfo): Long = settings.getOffsetMs(track.key)
    fun setOffsetMs(track: TrackInfo, offsetMs: Long) = settings.setOffsetMs(track.key, offsetMs)

    fun getCommunityBaseUrl(): String = settings.getCommunityBaseUrl()
    fun getCommunityToken(): String = settings.getCommunityToken()
    fun setCommunityConfig(baseUrl: String, token: String) {
        settings.setCommunityBaseUrl(baseUrl)
        settings.setCommunityToken(token)
    }

    suspend fun getLyrics(track: TrackInfo, forceRefresh: Boolean = false): LyricsResult? = withContext(Dispatchers.IO) {
        if (!track.hasTrack()) return@withContext null
        if (!forceRefresh) {
            val cached = cache.get(track)
            if (cached != null) return@withContext cached
        }
        // A3: try community resolve first when configured
        val communityResult = community.resolve(track)
        if (communityResult != null) {
            cache.put(communityResult.copy(cached = false))
            return@withContext communityResult
        }
        val fetched = client.fetch(track)
        if (fetched != null) {
            cache.put(fetched)
        }
        fetched
    }

    suspend fun importLocalLrc(track: TrackInfo, rawLrc: String): LyricsResult? = withContext(Dispatchers.IO) {
        val lines = LrcParser.parse(rawLrc)
        if (lines.isEmpty()) return@withContext null
        val result = LyricsResult(
            track = track,
            lines = lines,
            source = "Lirik Saya (local)",
            instrumental = false,
            cached = true
        )
        cache.putLocal(result)
        result
    }

    suspend fun submitCurrent(track: TrackInfo, lines: List<LyricLine>): Boolean = withContext(Dispatchers.IO) {
        community.submit(track, lines)
    }

    suspend fun reportCurrent(track: TrackInfo, reason: String, details: String): Boolean = withContext(Dispatchers.IO) {
        community.report(track, reason, details)
    }
}
