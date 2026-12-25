package com.notchlyrics.android.lyrics

import com.notchlyrics.android.data.TrackInfo
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test

class CommunityApiClientTest {
    @Test
    fun parseLyricsBundle_acceptsCanonicalLyricsDocumentV1() {
        val json = JSONObject(
            """
            {
              "match": {
                "source": "community",
                "track": {
                  "title": "Song",
                  "artist": "Artist",
                  "durationMs": 210000
                },
                "document": {
                  "schemaVersion": 1,
                  "language": "en",
                  "lines": [
                    {
                      "timeMs": 1000,
                      "endTimeMs": 2000,
                      "text": "Hello world",
                      "words": [
                        {"text":"Hello ","timeMs":1000,"durationMs":500},
                        {"text":"world","timeMs":1500,"durationMs":500}
                      ]
                    }
                  ]
                }
              },
              "candidates": []
            }
            """.trimIndent()
        )

        val client = CommunityApiClient(baseUrlProvider = { "https://example.test" }, tokenProvider = { "" })
        val result = client.parseLyricsBundle(json, TrackInfo(title = "Song", artist = "Artist"))

        assertNotNull(result)
        assertEquals("NotchLyrics Community", result!!.source)
        assertEquals(1, result.lines.size)
        assertEquals("Hello world", result.lines[0].text)
        assertEquals(2, result.lines[0].words.size)
        assertEquals(1500L, result.lines[0].words[0].endMs)
        assertEquals(2000L, result.lines[0].endMs)
        assertEquals(210000L, result.track.durationMs)
    }
}
