package com.notchlyrics.android.lyrics

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class LrcParserTest {
    @Test
    fun parseBasicLrc() {
        val raw = """
            [ar:Artist]
            [ti:Title]
            [00:01.00]Hello world
            [00:03.50]Second line
        """.trimIndent()

        val lines = LrcParser.parse(raw)
        assertEquals(2, lines.size)
        assertEquals(1000L, lines[0].startMs)
        assertEquals("Hello world", lines[0].text)
        assertEquals(3500L, lines[1].startMs)
        assertTrue(lines[0].endMs == 3500L)
    }

    @Test
    fun activeIndexUsesBinarySearch() {
        val lines = LrcParser.parse("[00:01.00]A\n[00:02.00]B\n[00:03.00]C")
        assertEquals(-1, LrcParser.activeIndex(lines, 500))
        assertEquals(0, LrcParser.activeIndex(lines, 1000))
        assertEquals(1, LrcParser.activeIndex(lines, 2500))
        assertEquals(2, LrcParser.activeIndex(lines, 3999))
    }
}
