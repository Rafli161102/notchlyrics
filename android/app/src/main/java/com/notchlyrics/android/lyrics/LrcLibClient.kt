package com.notchlyrics.android.lyrics

import com.notchlyrics.android.data.LyricsResult
import com.notchlyrics.android.data.TrackInfo
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URLEncoder
import java.net.URL

class LrcLibClient(
    private val baseUrl: String = "https://lrclib.net"
) {
    fun fetch(track: TrackInfo): LyricsResult? {
        if (!track.hasTrack()) return null
        // 1) Exact get
        getByTrack(track)?.let { return it }
        // 2) Search fallback
        return search(track)
    }

    private fun getByTrack(track: TrackInfo): LyricsResult? {
        val params = linkedMapOf(
            "artist_name" to track.artist,
            "track_name" to track.title,
            "album_name" to track.album,
            "duration" to ((track.durationMs / 1000L).coerceAtLeast(0L)).toString()
        )
        val url = "$baseUrl/api/get?" + params.entries.joinToString("&") { (k, v) ->
            "${enc(k)}=${enc(v)}"
        }
        val body = httpGet(url) ?: return null
        val obj = try {
            JSONObject(body)
        } catch (_: JSONException) {
            return null
        }
        return parseObject(obj, track)
    }

    private fun search(track: TrackInfo): LyricsResult? {
        val q = listOf(track.artist, track.title).filter { it.isNotBlank() }.joinToString(" ")
        if (q.isBlank()) return null
        val url = "$baseUrl/api/search?q=${enc(q)}"
        val body = httpGet(url) ?: return null
        val arr = try {
            JSONArray(body)
        } catch (_: JSONException) {
            return null
        }
        if (arr.length() == 0) return null

        var best: JSONObject? = null
        var bestScore = Int.MIN_VALUE
        for (i in 0 until arr.length()) {
            val obj = arr.optJSONObject(i) ?: continue
            val score = scoreCandidate(obj, track)
            if (score > bestScore) {
                bestScore = score
                best = obj
            }
        }
        val chosen = best ?: return null
        return parseObject(chosen, track)
    }

    private fun scoreCandidate(obj: JSONObject, track: TrackInfo): Int {
        var score = 0
        val name = obj.optString("trackName", "").trim()
        val artist = obj.optString("artistName", "").trim()
        val synced = obj.optString("syncedLyrics", "")
        val plain = obj.optString("plainLyrics", "")
        if (name.equals(track.title.trim(), ignoreCase = true)) score += 100
        if (artist.equals(track.artist.trim(), ignoreCase = true)) score += 80
        if (track.title.isNotBlank() && name.contains(track.title, ignoreCase = true)) score += 20
        if (track.artist.isNotBlank() && artist.contains(track.artist, ignoreCase = true)) score += 15
        if (synced.isNotBlank()) score += 50
        if (plain.isNotBlank()) score += 5
        val dur = obj.optLong("duration", 0L) * 1000L
        if (track.durationMs > 0 && dur > 0) {
            val diff = kotlin.math.abs(track.durationMs - dur)
            if (diff <= 2000) score += 40 else if (diff <= 5000) score += 20 else if (diff > 15000) score -= 20
        }
        return score
    }

    private fun parseObject(obj: JSONObject, track: TrackInfo): LyricsResult? {
        val synced = obj.optString("syncedLyrics", "").nullIfBlank()
        val plain = obj.optString("plainLyrics", "").nullIfBlank()
        val lines = when {
            !synced.isNullOrBlank() -> LrcParser.parse(synced)
            !plain.isNullOrBlank() -> plain.lines().map { it.trim() }.filter { it.isNotEmpty() }
                .mapIndexed { i, t -> com.notchlyrics.android.data.LyricLine(startMs = i * 3000L, endMs = (i + 1) * 3000L, text = t) }
            else -> emptyList()
        }
        if (lines.isEmpty() && !obj.optBoolean("instrumental", false)) return null
        return LyricsResult(
            track = track.copy(
                title = obj.optString("trackName", track.title).ifBlank { track.title },
                artist = obj.optString("artistName", track.artist).ifBlank { track.artist },
                album = obj.optString("albumName", track.album).ifBlank { track.album }
            ),
            lines = lines,
            source = "LRCLIB",
            instrumental = obj.optBoolean("instrumental", false)
        )
    }

    private fun httpGet(urlStr: String): String? {
        val conn = try {
            URL(urlStr).openConnection() as HttpURLConnection
        } catch (_: IOException) {
            return null
        }
        return try {
            conn.requestMethod = "GET"
            conn.connectTimeout = 8000
            conn.readTimeout = 8000
            conn.setRequestProperty("User-Agent", "NotchLyrics-Android/0.1.0 (https://github.com/Rafli161102/notchlyrics)")
            conn.setRequestProperty("Accept", "application/json")
            if (conn.responseCode !in 200..299) return null
            conn.inputStream.bufferedReader().use { it.readText() }
        } catch (_: IOException) {
            null
        } finally {
            conn.disconnect()
        }
    }

    private fun enc(v: String): String = URLEncoder.encode(v, Charsets.UTF_8.name())
    private fun String?.nullIfBlank(): String? = this?.takeIf { it.isNotBlank() }
}
