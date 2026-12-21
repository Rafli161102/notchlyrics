package com.notchlyrics.android.lyrics

import com.notchlyrics.android.data.LyricLine
import com.notchlyrics.android.data.LyricWord

object LrcParser {
    private val timeTag = Regex("""\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?]""")
    private val wordTag = Regex("""<(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?>""")
    private val metaTag = Regex("""^\[(ar|ti|al|by|offset|re|ve|length):.*]$""", RegexOption.IGNORE_CASE)

    fun parse(raw: String?): List<LyricLine> {
        if (raw.isNullOrBlank()) return emptyList()
        val out = mutableListOf<LyricLine>()

        raw.lineSequence().forEach { lineRaw ->
            val line = lineRaw.trim().removePrefix("\uFEFF")
            if (line.isEmpty()) return@forEach
            if (metaTag.matches(line)) return@forEach

            val matches = timeTag.findAll(line).toList()
            if (matches.isEmpty()) return@forEach
            val body = line.replace(timeTag, "").trim()
            if (body.isEmpty()) return@forEach

            val words = parseWordTags(body)
            val plainText = if (words.isNotEmpty()) words.joinToString("") { it.text }.trim() else body.replace(wordTag, "").trim()
            if (plainText.isEmpty()) return@forEach

            for (m in matches) {
                val startMs = parseTimeMs(m.groupValues[1], m.groupValues[2], m.groupValues[3]) ?: continue
                val lineWords = if (words.isNotEmpty()) {
                    // Normalize word times relative to line start when tags are absolute.
                    words.map { w -> w.copy() }
                } else emptyList()
                out += LyricLine(startMs = startMs, endMs = startMs, text = plainText, words = lineWords)
            }
        }

        val sorted = out.sortedBy { it.startMs }
        return sorted.mapIndexed { i, line ->
            val nextStart = sorted.getOrNull(i + 1)?.startMs
            val endMs = when {
                nextStart != null && nextStart > line.startMs -> nextStart
                line.words.isNotEmpty() -> (line.words.maxOfOrNull { it.endMs }?.takeIf { it > line.startMs } ?: (line.startMs + 5_000L))
                else -> line.startMs + 5_000L
            }
            val fixedWords = line.words.mapIndexed { wi, w ->
                val wEnd = when {
                    w.endMs > w.startMs -> minOf(w.endMs, endMs)
                    wi < line.words.lastIndex -> minOf(line.words[wi + 1].startMs, endMs)
                    else -> endMs
                }
                w.copy(endMs = maxOf(wEnd, w.startMs + 80L))
            }
            line.copy(endMs = endMs, words = fixedWords)
        }
    }

    private fun parseWordTags(body: String): List<LyricWord> {
        val matches = wordTag.findAll(body).toList()
        if (matches.isEmpty()) return emptyList()
        val out = mutableListOf<LyricWord>()
        for (i in matches.indices) {
            val m = matches[i]
            val start = parseTimeMs(m.groupValues[1], m.groupValues[2], m.groupValues[3]) ?: continue
            val textStart = m.range.last + 1
            val textEnd = if (i < matches.lastIndex) matches[i + 1].range.first else body.length
            val token = body.substring(textStart, textEnd)
            if (token.isEmpty()) continue
            val nextStart = if (i < matches.lastIndex) {
                val n = matches[i + 1]
                parseTimeMs(n.groupValues[1], n.groupValues[2], n.groupValues[3])
            } else null
            val end = nextStart ?: (start + 400L)
            out += LyricWord(text = token, startMs = start, endMs = maxOf(end, start + 80L))
        }
        return out
    }

    private fun parseTimeMs(minS: String, secS: String, fracRaw: String): Long? {
        val min = minS.toLongOrNull() ?: return null
        val sec = secS.toLongOrNull() ?: return null
        val ms = when (fracRaw.length) {
            0 -> 0L
            1 -> (fracRaw.toLongOrNull() ?: 0L) * 100L
            2 -> (fracRaw.toLongOrNull() ?: 0L) * 10L
            else -> (fracRaw.take(3).toLongOrNull() ?: 0L)
        }
        return min * 60_000L + sec * 1_000L + ms
    }

    fun activeIndex(lines: List<LyricLine>, positionMs: Long): Int {
        if (lines.isEmpty()) return -1
        // Binary search: last line whose startMs <= positionMs
        var lo = 0
        var hi = lines.lastIndex
        var ans = -1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            val v = lines[mid].startMs
            if (v <= positionMs) {
                ans = mid
                lo = mid + 1
            } else {
                hi = mid - 1
            }
        }
        return ans
    }
}

