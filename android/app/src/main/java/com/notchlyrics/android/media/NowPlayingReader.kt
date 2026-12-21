package com.notchlyrics.android.media

import android.content.ComponentName
import android.content.Context
import android.media.MediaMetadata
import android.media.session.MediaController
import android.media.session.MediaSessionManager
import android.media.session.PlaybackState
import android.os.SystemClock
import com.notchlyrics.android.data.TrackInfo

class NowPlayingReader(private val context: Context) {

    fun readBest(): TrackInfo? {
        val manager = context.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
            ?: return null
        val component = ComponentName(context, NotchLyricsNotificationListener::class.java)
        val controllers = try {
            manager.getActiveSessions(component)
        } catch (_: SecurityException) {
            return null
        } catch (_: Exception) {
            return null
        }

        val mapped = controllers.mapNotNull { c -> toTrackInfo(c) }
        if (mapped.isEmpty()) return null
        // Prefer playing, then one with title
        return mapped.firstOrNull { it.isPlaying && it.hasTrack() }
            ?: mapped.firstOrNull { it.hasTrack() }
    }

    fun hasNotificationAccess(): Boolean {
        val manager = context.getSystemService(Context.MEDIA_SESSION_SERVICE) as? MediaSessionManager
            ?: return false
        val component = ComponentName(context, NotchLyricsNotificationListener::class.java)
        return try {
            manager.getActiveSessions(component)
            true
        } catch (_: SecurityException) {
            false
        } catch (_: Exception) {
            // On some devices this may throw unexpectedly; treat as unknown/no
            false
        }
    }

    private fun toTrackInfo(controller: MediaController): TrackInfo? {
        val meta = controller.metadata
        val state = controller.playbackState
        val title = meta?.getString(MediaMetadata.METADATA_KEY_TITLE)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_TITLE)
            ?: ""
        val artist = meta?.getString(MediaMetadata.METADATA_KEY_ARTIST)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_ALBUM_ARTIST)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE)
            ?: ""
        val album = meta?.getString(MediaMetadata.METADATA_KEY_ALBUM)
            ?: meta?.getString(MediaMetadata.METADATA_KEY_DISPLAY_DESCRIPTION)
            ?: ""
        val duration = meta?.getLong(MediaMetadata.METADATA_KEY_DURATION)?.coerceAtLeast(0L) ?: 0L
        val isPlaying = state?.state == PlaybackState.STATE_PLAYING
        val position = computePosition(state)
        if (title.isBlank() && artist.isBlank()) return null
        return TrackInfo(
            title = title,
            artist = artist,
            album = album,
            durationMs = duration,
            positionMs = position,
            isPlaying = isPlaying,
            packageName = controller.packageName ?: ""
        )
    }

    private fun computePosition(state: PlaybackState?): Long {
        if (state == null) return 0L
        val base = state.position.coerceAtLeast(0L)
        val speed = state.playbackSpeed
        val updateTime = state.lastPositionUpdateTime
        if (state.state != PlaybackState.STATE_PLAYING || speed <= 0f || updateTime <= 0L) return base
        val elapsed = (SystemClock.elapsedRealtime() - updateTime).coerceAtLeast(0L)
        return base + (elapsed * speed).toLong()
    }
}
