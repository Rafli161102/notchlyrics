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
 * Version-2 ABI result. The caller sets `struct_size` to sizeof(TrackResultV2)
 * before calling fetch_lyrics_v2. `json` is an owned UTF-8 JSON string
 * containing the enriched version-2 track model; release it with
 * free_track_result_v2.
 */
typedef struct {
    uint32_t struct_size;
    uint32_t abi_version;
    const char *json;
    int32_t status;
} TrackResultV2;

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
 * Fetch enriched lyrics using the additive version-2 JSON contract.
 * The caller must initialize out->struct_size to sizeof(TrackResultV2).
 * Returns 0 on success, 1 when no lyrics are found, -1 for invalid arguments,
 * -2 when the caller's struct is too small, or -3 for serialization failure.
 */
int32_t fetch_lyrics_v2(const char *artist, const char *title, TrackResultV2 *out);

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

/** Numeric version for the FFI contract, currently 2. */
uint32_t notchlyrics_core_abi_version(void);

/** Free the payload allocated by fetch_lyrics_v2. */
void free_track_result_v2(TrackResultV2 *result);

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