package com.notchlyrics.android.lyrics

import com.notchlyrics.android.data.TrackInfo
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test

class CommunityApiClientTest {
    @Test
    fun parseLyricsBundle_acceptsCommunityShape() {
        val json = JSONObject(
            """
            {
              "data": {
                "title": "Song",
                "artist": "Artist",
                "source": "community",
                "lines": [
                  {
                    "start_ms": 1000,
                    "end_ms": 2000,
                    "text": "Hello world",
                    "words": [
                      {"text":"Hello ","start_ms":1000,"end_ms":1500},
                      {"text":"world","start_ms":1500,"end_ms":2000}
                    ]
                  }
                ]
              }
            }
            """.trimIndent()
        )

        val client = CommunityApiClient(baseUrlProvider = { "https://example.test" }, tokenProvider = { "" })
        val result = client.parseLyricsBundle(json, TrackInfo(title = "Song", artist = "Artist"))

        assertNotNull(result)
        assertEquals("Community:community", result!!.source)
        assertEquals(1, result.lines.size)
        assertEquals("Hello world", result.lines[0].text)
        assertEquals(2, result.lines[0].words.size)
        assertEquals(1500L, result.lines[0].words[0].endMs)
    }
}
