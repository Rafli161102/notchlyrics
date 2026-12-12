#ifndef NOTCHLYRICS_CORE_H
#define NOTCHLYRICS_CORE_H

#include <stdint.h>

/// A single line of lyrics with timestamps.
typedef struct {
    int64_t start_ms;   ///< Start time in milliseconds.
    int64_t end_ms;     ///< End time in milliseconds.
    const char *text;   ///< Original lyric text (LRC).
    const char *romaji; ///< Romanized text (e.g., Japanese Romaji).
} LyricLine;

/// Result of a lyrics search/fetch operation.
typedef struct {
    const char *title;  ///< Track title.
    const char *artist; ///< Artist name.
    const LyricLine *lines; ///< Pointer to array of lyric lines.
    int32_t line_count; ///< Number of lines in the array.
} TrackResult;

/**
 * Fetch lyrics for the given artist and title.
 *
 * This function calls external lyrics APIs (LRCLIB, NetEase, Kugou, Kuwo)
 * and returns a TrackResult containing the lyrics and metadata.
 *
 * @param artist UTF-8 encoded artist name (must remain valid for caller).
 * @param title UTF-8 encoded track title (must remain valid for caller).
 * @param[out] out Pointer to a TrackResult struct that will be filled in.
 *                 Caller must free this struct using free_track_result().
 * @return 0 on success, non-zero error code on failure.
 *
 * @note The caller is responsible for calling free_track_result() after use
 *       to avoid memory leaks. All strings in the returned struct are
 *       allocated via CString and must be freed accordingly.
 */
int32_t fetch_lyrics(const char *artist, const char *title, TrackResult *out);

/**
 * Free a TrackResult previously allocated by fetch_lyrics.
 *
 * @param result Pointer to a TrackResult struct allocated by fetch_lyrics.
 *               Must not be NULL (no-op if NULL).
 */
void free_track_result(TrackResult *result);

/**
 * ABI version of the Rust core library (`MAJOR.MINOR.PATCH`).
 * The returned pointer refers to static storage and must NOT be freed.
 */
const char *notchlyrics_core_version(void);

/**
 * Free a string allocated by a romanizer FFI function
 * (romanize_japanese / romanize_korean / romanize_mandarin).
 * Null pointers are ignored.
 */
void notchlyrics_free_string(char *ptr);

/**
 * Save a full cache entry (with lyric lines) via FFI.
 * `lines` may be NULL only when `line_count` is 0. Strings inside the
 * lines remain owned by the caller.
 * @return 0 on success, -1 on error.
 */
int32_t cache_manager_save_lines(void *ptr, const char *artist, const char *title,
                                 const LyricLine *lines, int32_t line_count,
                                 double bpm, double vocal_offset);

#endif /* NOTCHLYRICS_CORE_H */