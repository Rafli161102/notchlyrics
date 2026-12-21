package com.notchlyrics.android.data

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest

class LyricsCache(context: Context) {
    private val dir = File(context.filesDir, "lyrics-cache").apply { mkdirs() }
    private val localDir = File(context.filesDir, "lyrics-local").apply { mkdirs() }

    fun get(track: TrackInfo): LyricsResult? {
        // Local override takes precedence (A2 "Lirik Saya")
        getLocal(track)?.let { return it }
        val file = fileFor(track) ?: return null
        if (!file.exists()) return null
        return try {
            parse(JSONObject(file.readText()), track)
        } catch (_: Exception) {
            null
        }
    }

    fun getLocal(track: TrackInfo): LyricsResult? {
        val file = localFileFor(track) ?: return null
        if (!file.exists()) return null
        return try {
            parse(JSONObject(file.readText()), track).copy(source = "Lirik Saya (local)")
        } catch (_: Exception) {
            null
        }
    }

    fun putLocal(result: LyricsResult) {
        val file = localFileFor(result.track) ?: return
        write(file, result.copy(source = "Lirik Saya (local)"))
    }

    fun put(result: LyricsResult) {
        val file = fileFor(result.track) ?: return
        write(file, result)
    }

    private fun write(file: File, result: LyricsResult) {
        try {
            val obj = JSONObject()
                .put("source", result.source)
                .put("instrumental", result.instrumental)
                .put("title", result.track.title)
                .put("artist", result.track.artist)
                .put("album", result.track.album)
                .put("durationMs", result.track.durationMs)
                .put("lines", JSONArray().also { arr ->
                    result.lines.forEach { line ->
                        arr.put(JSONObject()
                            .put("startMs", line.startMs)
                            .put("endMs", line.endMs)
                            .put("text", line.text)
                            .put("translation", line.translation)
                            .put("romanized", line.romanized)
                            .put("isBacking", line.isBacking)
                            .put("words", JSONArray().also { wa ->
                                line.words.forEach { w ->
                                    wa.put(JSONObject().put("text", w.text).put("startMs", w.startMs).put("endMs", w.endMs))
                                }
                            })
                        )
                    }
                })
            file.writeText(obj.toString())
        } catch (_: Exception) {
            // ignore cache write errors
        }
    }

    private fun parse(obj: JSONObject, track: TrackInfo): LyricsResult {
        val linesArr = obj.optJSONArray("lines") ?: JSONArray()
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
                words += LyricWord(
                    text = wt,
                    startMs = w.optLong("startMs", 0L),
                    endMs = w.optLong("endMs", 0L)
                )
            }
            lines += LyricLine(
                startMs = l.optLong("startMs", 0L),
                endMs = l.optLong("endMs", 0L),
                text = text,
                translation = l.optString("translation", "").ifBlank { null },
                romanized = l.optString("romanized", "").ifBlank { null },
                isBacking = l.optBoolean("isBacking", false),
                words = words
            )
        }
        return LyricsResult(
            track = track.copy(
                title = obj.optString("title", track.title),
                artist = obj.optString("artist", track.artist),
                album = obj.optString("album", track.album),
                durationMs = obj.optLong("durationMs", track.durationMs)
            ),
            lines = lines,
            source = obj.optString("source", "cache"),
            instrumental = obj.optBoolean("instrumental", false),
            cached = true
        )
    }

    private fun fileFor(track: TrackInfo): File? {
        val key = track.key
        if (key == "|") return null
        val hash = sha1(key)
        return File(dir, "$hash.json")
    }

    private fun localFileFor(track: TrackInfo): File? {
        val key = track.key
        if (key == "|") return null
        val hash = sha1(key)
        return File(localDir, "$hash.json")
    }

    private fun sha1(s: String): String {
        val bytes = MessageDigest.getInstance("SHA-1").digest(s.toByteArray(Charsets.UTF_8))
        return bytes.joinToString("") { "%02x".format(it) }
    }
}
