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
 * Client-side integration for planned NotchLyrics Community API (PRD v1.2, /api/v1/*).
 * Server may not exist yet; callers must handle null/failure gracefully.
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
            "duration_ms" to track.durationMs.toString()
        )
        val url = "$base/api/v1/lyrics/resolve?" + params.entries.joinToString("&") { (k, v) ->
            "${enc(k)}=${enc(v)}"
        }
        val body = httpGet(url, auth = false) ?: return null
        return parseLyricsBundle(JSONObject(body), track)
    }

    fun submit(track: TrackInfo, lines: List<LyricLine>, sourceNote: String = "android-a3"): Boolean {
        val base = normalizedBase() ?: return false
        val token = tokenProvider().trim()
        if (token.isBlank()) return false
        val payload = JSONObject()
            .put("track", JSONObject()
                .put("title", track.title)
                .put("artist", track.artist)
                .put("album", track.album)
                .put("duration_ms", track.durationMs))
            .put("source_note", sourceNote)
            .put("lines", JSONArray().also { arr ->
                lines.forEach { line ->
                    arr.put(JSONObject()
                        .put("start_ms", line.startMs)
                        .put("end_ms", line.endMs)
                        .put("text", line.text)
                        .put("translation", line.translation)
                        .put("romanized", line.romanized)
                        .put("is_backing", line.isBacking)
                        .put("words", JSONArray().also { wa ->
                            line.words.forEach { w ->
                                wa.put(JSONObject().put("text", w.text).put("start_ms", w.startMs).put("end_ms", w.endMs))
                            }
                        })
                    )
                }
            })
        val code = httpPost("$base/api/v1/submissions", payload.toString(), auth = true)
        return code in 200..299
    }

    fun report(track: TrackInfo, reason: String, details: String = ""): Boolean {
        val base = normalizedBase() ?: return false
        val payload = JSONObject()
            .put("track", JSONObject()
                .put("title", track.title)
                .put("artist", track.artist)
                .put("album", track.album)
                .put("duration_ms", track.durationMs))
            .put("reason", reason)
            .put("details", details)
        val code = httpPost("$base/api/v1/reports", payload.toString(), auth = tokenProvider().isNotBlank())
        return code in 200..299
    }

    internal fun parseLyricsBundle(obj: JSONObject, track: TrackInfo): LyricsResult? {
        // Accept either {data:{...}} or direct bundle.
        val data = obj.optJSONObject("data") ?: obj
        val linesArr = data.optJSONArray("lines") ?: return null
        val lines = mutableListOf<LyricLine>()
        for (i in 0 until linesArr.length()) {
            val l = linesArr.optJSONObject(i) ?: continue
            val text = l.optString("text", "")
            if (text.isBlank()) continue
            val wordsArr = l.optJSONArray("words") ?: JSONArray()
            val words = mutableListOf<LyricWord>()
            for (j in 0 until wordsArr.length()) {
                val w = wordsArr.optJSONObject(j) ?: continue
                val wt = w.optString("text", "")
                if (wt.isEmpty()) continue
                words += LyricWord(wt, w.optLong("start_ms", w.optLong("startMs", 0L)), w.optLong("end_ms", w.optLong("endMs", 0L)))
            }
            lines += LyricLine(
                startMs = l.optLong("start_ms", l.optLong("startMs", 0L)),
                endMs = l.optLong("end_ms", l.optLong("endMs", 0L)),
                text = text,
                translation = l.optString("translation", "").ifBlank { null },
                romanized = l.optString("romanized", "").ifBlank { null },
                words = words,
                isBacking = l.optBoolean("is_backing", l.optBoolean("isBacking", false))
            )
        }
        if (lines.isEmpty()) return null
        val source = data.optString("source", "community").ifBlank { "community" }
        return LyricsResult(
            track = track.copy(
                title = data.optString("title", track.title).ifBlank { track.title },
                artist = data.optString("artist", track.artist).ifBlank { track.artist },
                album = data.optString("album", track.album).ifBlank { track.album }
            ),
            lines = lines,
            source = "Community:$source",
            instrumental = data.optBoolean("instrumental", false),
            cached = false
        )
    }

    private fun normalizedBase(): String? {
        val raw = baseUrlProvider().trim().removeSuffix("/")
        if (raw.isBlank()) return null
        return if (raw.startsWith("http://") || raw.startsWith("https://")) raw else "https://$raw"
    }

    private fun httpGet(urlStr: String, auth: Boolean): String? {
        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 8000
                readTimeout = 8000
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", "NotchLyrics-Android/0.3.0-a3")
                val token = tokenProvider().trim()
                if (auth && token.isNotBlank()) setRequestProperty("Authorization", "Bearer $token")
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val body = stream?.bufferedReader()?.use { it.readText() }
            conn.disconnect()
            if (code in 200..299) body else null
        } catch (_: Exception) {
            null
        }
    }

    private fun httpPost(urlStr: String, jsonBody: String, auth: Boolean): Int {
        return try {
            val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                requestMethod = "POST"
                connectTimeout = 8000
                readTimeout = 8000
                doOutput = true
                setRequestProperty("Content-Type", "application/json; charset=utf-8")
                setRequestProperty("Accept", "application/json")
                setRequestProperty("User-Agent", "NotchLyrics-Android/0.3.0-a3")
                val token = tokenProvider().trim()
                if (auth && token.isNotBlank()) setRequestProperty("Authorization", "Bearer $token")
            }
            conn.outputStream.use { it.write(jsonBody.toByteArray(Charsets.UTF_8)) }
            val code = conn.responseCode
            conn.errorStream?.close()
            conn.disconnect()
            code
        } catch (_: Exception) {
            -1
        }
    }

    private fun enc(v: String): String = URLEncoder.encode(v, Charsets.UTF_8.name())
}
