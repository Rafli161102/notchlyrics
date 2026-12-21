package com.notchlyrics.android.lyrics

import com.notchlyrics.android.data.TrackInfo
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Test
import java.net.InetAddress
import java.net.ServerSocket
import java.net.SocketException

class LrcLibClientTest {
    @Test
    fun malformedExactResponseFallsBackToSearch() {
        withServer(
            handler = { path ->
                when (path) {
                    "/api/get" -> HttpResponse(200, "{malformed")
                    "/api/search" -> HttpResponse(
                        200,
                        """[{"trackName":"Song","artistName":"Artist","syncedLyrics":"[00:01.00]Hello","duration":180}]"""
                    )
                    else -> HttpResponse(404)
                }
            }
        ) { baseUrl ->
            val track = TrackInfo(title = "Song", artist = "Artist", durationMs = 180_000L)
            val result = LrcLibClient(baseUrl).fetch(track)

            assertNotNull(result)
            assertEquals("Hello", result!!.lines.single().text)
        }
    }

    @Test
    fun nonSuccessfulResponsesReturnNoLyrics() {
        withServer(handler = { HttpResponse(503) }) { baseUrl ->
            val result = LrcLibClient(baseUrl)
                .fetch(TrackInfo(title = "Song", artist = "Artist"))

            assertEquals(null, result)
        }
    }

    private fun withServer(handler: (String) -> HttpResponse, block: (String) -> Unit) {
        val server = ServerSocket(0, 0, InetAddress.getByName("127.0.0.1"))
        val worker = Thread {
            while (!server.isClosed) {
                val socket = try {
                    server.accept()
                } catch (_: SocketException) {
                    break
                }
                socket.use { client ->
                    val reader = client.getInputStream().bufferedReader(Charsets.US_ASCII)
                    val requestPath = reader.readLine()?.split(' ')?.getOrNull(1)?.substringBefore('?') ?: "/"
                    while (reader.readLine()?.isNotEmpty() == true) {
                    }

                    val response = handler(requestPath)
                    val body = response.body.toByteArray(Charsets.UTF_8)
                    val reason = if (response.status in 200..299) "OK" else "Service Unavailable"
                    val headers = "HTTP/1.1 ${response.status} $reason\r\n" +
                        "Content-Type: application/json\r\n" +
                        "Content-Length: ${body.size}\r\n" +
                        "Connection: close\r\n\r\n"
                    client.getOutputStream().apply {
                        write(headers.toByteArray(Charsets.US_ASCII))
                        write(body)
                        flush()
                    }
                }
            }
        }.apply {
            isDaemon = true
            start()
        }

        try {
            block("http://127.0.0.1:${server.localPort}")
        } finally {
            server.close()
            worker.join()
        }
    }

    private data class HttpResponse(val status: Int, val body: String = "")
}
