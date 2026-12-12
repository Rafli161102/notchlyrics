//
//  RustBridge.swift
//  NotchLyrics
//
//  Created by Rafli on 2026-12-13.
//  Porting to Rust: https://github.com/Rafli161102/notchlyrics
//

import Foundation

// MARK: - Rust Core Library Bridge
//
// This module provides FFI (Foreign Function Interface) bridges to the Rust core library
// (`libnotchlyrics-core.dylib` / `.so` / `.dll`). The Rust core handles:
// - Lyrics fetching from LRCLIB, NetEase, Kugou, Kuwo
// - LRC/YRC/Enhanced LRC parsing
// - Japanese/Korean/Romanized text romanization
// - Persistent cache management
//
// Build the Rust library first:
//   macOS:  cargo build --release --target arm64-apple-darwin (or x86_64-apple-darwin)
//   Linux:  cargo build --release --target x86_64-unknown-linux-gnu
//   Windows: cargo build --release --target x86_64-pc-windows-msvc
//
// Then copy the built library into the app bundle/Resources:
//   macOS:  cp target/release/libnotchlyrics-core.dylib ./TouchBarLyrics.app/Contents/Resources/
//   Linux:  cp target/release/libnotchlyrics-core.so .
//   Windows: copy target\release\libnotchlyrics-core.dll .\

// MARK: - C Struct Definitions (matching include/notchlyrics_core.h)

// A single line of lyrics with timestamps.
typealias RustLyricLine = (
    start_ms: Int64,
    end_ms: Int64,
    text: UnsafePointer<CChar>?,
    romaji: UnsafePointer<CChar>?
)

// Result of a lyrics search/fetch operation.
typealias RustTrackResult = (
    title: UnsafePointer<CChar>?,
    artist: UnsafePointer<CChar>?,
    lines: UnsafePointer<RustLyricLine>?,
    line_count: Int32
)

// MARK: - FFI Function Pointers
//
// These functions are loaded from the Rust .dylib/.so/.dll at runtime.
// The Rust library must be compiled with `crate-type = ["cdylib", "napi"]`
// and exported functions: `fetch_lyrics`, `free_track_result`,
// `romanize_japanese`, `romanize_korean`, `romanize_mandarin`,
// `cache_manager_new`, `cache_manager_free`, `cache_manager_save`,
// `cache_manager_get`, `cache_manager_free_lines`.

// Fetch lyrics for the given artist and title from the Rust core library.
// Returns 0 on success, non-zero on error.
// The caller must free the result using free_track_result().
func fetchLyrics(artist: String, title: String) -> RustTrackResult {
    // TODO: Load Rust library dynamically and call fetch_lyrics()
    // For now, return empty result
    return (title: nil, artist: nil, lines: nil, line_count: 0)
}

// Free a RustTrackResult previously allocated by fetchLyrics.
// Must be called to avoid memory leaks (Rust-allocated CStrings).
func freeTrackResult(_ result: RustTrackResult) {
    // TODO: Call Rust free_track_result() via FFI
}

// Romanize Japanese text: particle correction (は->wa, へ->e, を->o),
// sokuon gemination (っ->doubles consonant), chōonpu long vowel marker (ー).
// Returns romanized string, or nil on error.
func romanizeJapanese(_ input: String) -> String? {
    // TODO: Call Rust romanize_japanese() via FFI
    return nil
}

// Romanize Korean text: Hangul Revised Romanization.
// Returns romanized string, or nil on error.
func romanizeKorean(_ input: String) -> String? {
    // TODO: Call Rust romanize_korean() via FFI
    return nil
}

// Romanize Mandarin Chinese text: pinyin conversion.
// Returns romanized string, or nil on error.
func romanizeMandarin(_ input: String) -> String? {
    // TODO: Call Rust romanize_mandarin() via FFI
    return nil
}

// Cache manager operations

// Create/opens a cache file and returns an opaque pointer.
// Must be freed with cacheManagerFree() when done.
func cacheManagerNew(filename: String) -> OpaquePointer? {
    // TODO: Call Rust cache_manager_new() via FFI
    return nil
}

// Free a CacheManager instance previously allocated by cacheManagerFree().
func cacheManagerFree(_ ptr: OpaquePointer?) {
    // TODO: Call Rust cache_manager_free() via FFI
}

// Save a cache entry to disk.
// Returns 0 on success, non-zero on error.
func cacheManagerSave(_ ptr: OpaquePointer?, artist: String, title: String) -> Int32 {
    // TODO: Call Rust cache_manager_save() via FFI
    return -1
}

// Get cached lyrics data.
// Output parameters: out_lines will be allocated by this function;
// must be freed via cacheManagerFreeLines().
// out_line_count: number of lines returned.
// Returns 0 on success, -1 on error (no cache).
func cacheManagerGet(_ ptr: OpaquePointer?, artist: String, title: String,
                     out_lines: UnsafeMutablePointer<UnsafePointer<RustLyricLine>?>?,
                     out_line_count: UnsafeMutablePointer<Int32>?) -> Int32 {
    // TODO: Call Rust cache_manager_get() via FFI
    return -1
}

// Free lyric lines array allocated by cacheManagerGet().
func cacheManagerFreeLines(_ lines: UnsafePointer<RustLyricLine>?, _ count: Int32) {
    // TODO: Call Rust cache_manager_free_lines() via FFI
    // Free each line's text and romaji CStrings
}

// MARK: - Library Loading

// Load the Rust core library from the app bundle/resources.
// Returns true on success, false on failure.
// Should be called once at app launch.
func loadRustCoreLibrary() -> Bool {
    // TODO: Implement dynamic library loading using DLFCore
    // On macOS: dlopen("libnotchlyrics-core.dylib", RTLD_NOW)
    // On Linux: dlopen("libnotchlyrics-core.so", RTLD_NOW)
    // On Windows: LoadLibrary("notchlyrics-core.dll")
    return false
}

// Unload the Rust core library.
// Should be called at app termination.
func unloadRustCoreLibrary() {
    // TODO: Implement dlclose() or FreeLibrary()
}

// MARK: - Platform-Specific Library Paths

// Returns the path where the Rust .dylib/.so/.dll should be located.
// On macOS: inside the app bundle Resources folder.
// On Linux: alongside the executable.
// On Windows: alongside the executable or in the app directory.
func rustCoreLibraryPath() -> String {
    // On macOS (sandboxed app):
    // "\(NSHomeDirectory())/Applications/TouchBarLyrics.app/Contents/Resources/libnotchlyrics-core.dylib"
    // Or bundled inside the app:
    // Bundle.main.resourcePath?.appending("/libnotchlyrics-core.dylib")
    
    // For now, return empty string - caller must set up proper path
    return ""
}

// MARK: - Example Usage (Commented)
// 
// In AppDelegate.swift or a dedicated service class:
// 
// ```swift
// // At app launch:
// let success = loadRustCoreLibrary()
// assert(success, "Failed to load Rust core library")
// 
// // Fetch lyrics:
// let result = fetchLyrics(artist: "Yoasobi", title: "Yoru ni Kakeru")
// if result.line_count > 0 {
//     let line = result.lines!.pointee
//     print("LRC: \(String(cString: line.text!))")
//     print("Romaji: \(String(cString: line.romaji!))")
// }
// 
// // Don't forget to free:
// freeTrackResult(result)
// 
// // Romanize Japanese:
// if let romaji = romanizeJapanese("こんにちは") {
//     print("Romanized: \(romaji)")
// }
// 
// // Cache operations:
// let cachePtr = cacheManagerNew(filename: "notchlyrics-cache.json")
// let _ = cacheManagerSave(cachePtr, artist: "Yoasobi", title: "Yoru ni Kakeru")
// let _ = cacheManagerGet(cachePtr, artist: "Yoasobi", title: "Yoru ni Kakeru",
//                         out_lines: nil, out_line_count: nil)
// cacheManagerFree(cachePtr)
// 
// // At app termination:
// unloadRustCoreLibrary()
// ```
//
// MARK: - Notes
// 
// 1. The Rust library must be built and placed in the correct location
//    before this bridge can function.
// 2. All memory ownership follows Rust conventions:
//    - Strings allocated by Rust must be freed by the corresponding `free_*` function.
//    - Swift/Obj-C code must not directly free Rust-allocated memory.
// 3. Error handling: all FFI functions return error codes;
//    check return values before using output parameters.
// 4. Thread safety: the Rust core is thread-safe for concurrent fetching,
//    but UI updates should happen on the main queue.
// 5. Fallback: if the Rust library fails to load or returns an error,
//    the Swift/JS implementations remain active as fallback.