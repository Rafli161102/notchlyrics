package com.notchlyrics.android.lyrics

import com.notchlyrics.android.data.LyricLine
import com.notchlyrics.android.data.LyricWord
import com.notchlyrics.android.data.LyricsResult
import com.notchlyrics.android.data.TrackInfo
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URLEncoder
import java.net.URL

/**
 * Android adapter for the canonical NotchLyrics Community API.
 * All document timestamps are integer milliseconds (LyricsDocument v1).
 */
class CommunityApiClient(
    private val baseUrlProvider: () -> String,
    private val tokenProvider: () -> String
) {
    fun resolve(track: TrackInfo): LyricsResult? {
        val base = normalizedBase() ?: return null
        val params = linkedMapOf(
            "title" to track.title,
            "artist" to track.artist,
            "album" to track.album,
            "durationMs" to track.durationMs.toString()
        )
        val url = "$base/api/v1/lyrics/lookup?" + params.entries.joinToString("&") { (k, v) ->
            "${enc(k)}=${enc(v)}"
        }
        val body = httpGet(url, timeoutMs = 1500) ?: return null
        return try {
            parseLyricsBundle(JSONObject(body), track)
        } catch (_: Exception) {
            null
        }
    }

    fun submit(
        track: TrackInfo,
        lines: List<LyricLine>,
        language: String = "en",
        changeSummary: String = "Submitted from NotchLyrics Android"
    ): Boolean {
        val base = normalizedBase() ?: return false
        val token = tokenProvider().trim()
        if (token.isBlank() || lines.isEmpty()) return false
        val documentLines = JSONArray()
        lines.filterNot { it.isBacking }.sortedBy { it.startMs }.forEach { line ->
            val row = JSONObject()
                .put("timeMs", line.startMs.coerceAtLeast(0L))
                .put("text", line.text)
            if (line.endMs > line.startMs) row.put("endTimeMs", line.endMs)
            if (!line.romanized.isNullOrBlank()) row.put("romaji", line.romanized)
            if (line.words.isNotEmpty()) {
                row.put("words", JSONArray().also { words ->
                    line.words.forEach { word ->
                        val duration = (word.endMs - word.startMs).coerceAtLeast(50L)
                        words.put(JSONObject()
                            .put("text", word.text)
                            .put("timeMs", word.startMs.coerceAtLeast(line.startMs))
                            .put("durationMs", duration))
                    }
                })
            }
            documentLines.put(row)
        }
        val payload = JSONObject()
            .put("track", JSONObject()
                .put("title", track.title.trim())
                .put("artist", track.artist.trim())
                .put("album", track.album)
                .put("durationMs", track.durationMs.coerceAtLeast(0L)))
            .put("language", language)
            .put("kind", "original")
            .put("changeSummary", changeSummary)
            .put("submit", true)
            .put("document", JSONObject()
                .put("schemaVersion", 1)
                .put("language", language)
                .put("lines", documentLines))
        return httpPost("$base/api/v1/lyrics", payload.toString()) in 200..299
    }

    fun report(track: TrackInfo, reason: String, details: String = ""): Boolean {
        val base = normalizedBase() ?: return false
        if (tokenProvider().trim().isBlank()) return false
        val payload = JSONObject()
            .put("track", JSONObject()
                .put("title", track.title.trim())
                .put("artist", track.artist.trim())
                .put("album", track.album)
                .put("durationMs", track.durationMs.coerceAtLeast(0L)))
            .put("reason", reason)
            .put("details", details.take(1000))
        return httpPost("$base/api/v1/reports", payload.toString()) in 200..299
    }

    internal fun parseLyricsBundle(obj: JSONObject, track: TrackInfo): LyricsResult? {
        val match = obj.optJSONObject("match") ?: return null
        val document = match.optJSONObject("document") ?: return null
        val linesArr = document.optJSONArray("lines") ?: return null
        val lines = mutableListOf<LyricLine>()
        for (i in 0 until linesArr.length()) {
            val line = linesArr.optJSONObject(i) ?: continue
            val text = line.optString("text", "")
            if (text.isBlank()) continue
            val wordsArr = line.optJSONArray("mainWords")
                ?: line.optJSONArray("words")
                ?: JSONArray()
            val words = mutableListOf<LyricWord>()
            for (j in 0 until wordsArr.length()) {
                val word = wordsArr.optJSONObject(j) ?: continue
                val wordText = word.optString("text", "")
                if (wordText.isBlank()) continue
                val start = word.optLong("timeMs", word.optLong("start_ms", 0L))
                val duration = word.optLong("durationMs", -1L)
                val end = if (duration >= 0L) start + duration
                    else word.optLong("end_ms", word.optLong("endMs", start))
                if (end > start) words += LyricWord(wordText, start, end)
            }
            lines += LyricLine(
                startMs = line.optLong("timeMs", line.optLong("start_ms", 0L)),
                endMs = line.optLong("endTimeMs", line.optLong("end_ms", 0L)),
                text = text,
                romanized = line.optString("romaji", "").ifBlank { null },
                words = words
            )
        }
        if (lines.isEmpty()) return null
        val trackData = match.optJSONObject("track")
        return LyricsResult(
            track = track.copy(
                title = trackData?.optString("title", track.title)?.ifBlank { track.title } ?: track.title,
                artist = trackData?.optString("artist", track.artist)?.ifBlank { track.artist } ?: track.artist,
                album = trackData?.optString("album", track.album)?.ifBlank { track.album } ?: track.album,
                durationMs = trackData?.optLong("durationMs", track.durationMs) ?: track.durationMs
            ),
            lines = lines,
            source = "NotchLyrics Community",
            instrumental = false,
            cached = false
        )
    }

    private fun normalizedBase(): String? {
        val raw = baseUrlProvider().trim().removeSuffix("/")
        if (raw.isBlank()) return null
        return if (raw.startsWith("http://") || raw.startsWith("https://")) raw else "https://$raw"
    }

    private fun httpGet(urlStr: String, timeoutMs: Int): String? {
        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = timeoutMs
                readTimeout = timeoutMs
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", "NotchLyrics-Android/0.4.0")
            }
            try {
                if (conn.responseCode !in 200..299) return null
                conn.inputStream.bufferedReader().use { it.readText() }
            } finally {
                conn.disconnect()
            }
        } catch (_: Exception) {
            null
        }
    }

    private fun httpPost(urlStr: String, jsonBody: String): Int {
        return try {
            val token = tokenProvider().trim()
            if (token.isBlank()) return -1
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "application/json")
                setRequestProperty("Authorization", "Bearer $token")
                setRequestProperty("User-Agent", "NotchLyrics-Android/0.4.0")
            }
            try {
                conn.outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
                conn.responseCode
            } finally {
                conn.errorStream?.close()
                conn.disconnect()
            }
        } catch (_: Exception) {
            -1
        }
    }

    private fun enc(value: String): String = URLEncoder.encode(value, Charsets.UTF_8.name())
}
