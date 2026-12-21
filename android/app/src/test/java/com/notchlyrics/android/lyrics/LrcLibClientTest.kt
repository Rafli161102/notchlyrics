package com.notchlyrics.android.lyrics

import com.notchlyrics.android.data.TrackInfo
import com.sun.net.httpserver.HttpServer
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import java.net.InetSocketAddress

class LrcLibClientTest {
    @Test
    fun malformedExactResponseFallsBackToSearch() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/get") { exchange ->
            val body = "{malformed"
            val bytes = body.toByteArray()
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.createContext("/api/search") { exchange ->
            val body = """[{"trackName":"Song","artistName":"Artist","syncedLyrics":"[00:01.00]Hello","duration":180}]"""
            val bytes = body.toByteArray()
            exchange.sendResponseHeaders(200, bytes.size.toLong())
            exchange.responseBody.use { it.write(bytes) }
        }
        server.start()

        try {
            val track = TrackInfo(title = "Song", artist = "Artist", durationMs = 180_000L)
            val result = LrcLibClient("http://127.0.0.1:${server.address.port}").fetch(track)

            assertNotNull(result)
            assertEquals("Hello", result!!.lines.single().text)
        } finally {
            server.stop(0)
        }
    }

    @Test
    fun nonSuccessfulResponsesReturnNoLyrics() {
        val server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/api/get") { exchange ->
            exchange.sendResponseHeaders(503, -1)
            exchange.close()
        }
        server.createContext("/api/search") { exchange ->
            exchange.sendResponseHeaders(503, -1)
            exchange.close()
        }
        server.start()

        try {
            val result = LrcLibClient("http://127.0.0.1:${server.address.port}")
                .fetch(TrackInfo(title = "Song", artist = "Artist"))

            assertEquals(null, result)
        } finally {
            server.stop(0)
        }
    }
}
