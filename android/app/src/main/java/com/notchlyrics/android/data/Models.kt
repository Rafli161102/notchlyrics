package com.notchlyrics.android.data

data class LyricWord(
    val text: String,
    val startMs: Long,
    val endMs: Long
)

data class LyricLine(
    val startMs: Long,
    val endMs: Long,
    val text: String,
    val translation: String? = null,
    val romanized: String? = null,
    val words: List<LyricWord> = emptyList(),
    val isBacking: Boolean = false
)

data class TrackInfo(
    val title: String,
    val artist: String,
    val album: String = "",
    val durationMs: Long = 0L,
    val positionMs: Long = 0L,
    val isPlaying: Boolean = false,
    val packageName: String = ""
) {
    val key: String get() = "${title.trim().lowercase()}|${artist.trim().lowercase()}"
    fun hasTrack(): Boolean = title.isNotBlank()
}

data class LyricsResult(
    val track: TrackInfo,
    val lines: List<LyricLine>,
    val source: String,
    val instrumental: Boolean = false,
    val cached: Boolean = false
)

data class LyricsUiState(
    val track: TrackInfo = TrackInfo("", ""),
    val lines: List<LyricLine> = emptyList(),
    val activeIndex: Int = -1,
    val source: String = "",
    val status: String = "Idle",
    val isLoading: Boolean = false,
    val hasNotificationAccess: Boolean = false,
    val hasOverlayAccess: Boolean = false,
    val offsetMs: Long = 0L,
    val communityBaseUrl: String = "",
    val communityToken: String = "",
    val message: String? = null,
    val error: String? = null
) {
    val activeLine: LyricLine? get() = lines.getOrNull(activeIndex)
    val nextLine: LyricLine? get() = lines.getOrNull(activeIndex + 1)
}
