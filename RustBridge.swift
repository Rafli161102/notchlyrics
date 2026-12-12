//
//  RustBridge.swift
//  NotchLyrics
//
//  Swift FFI bridge to the Rust core library (`libnotchlyrics_core.dylib`
//  on macOS, built by the optional Rust section in build.sh and bundled
//  into Contents/Resources). The library is loaded at runtime with
//  dlopen/dlsym; when it is missing every entry point falls back to the
//  previous stub behavior (empty/nil/-1), so the app works exactly as
//  before. Not yet wired into AppDelegate — call RustCoreLoader.shared
//  explicitly when integrating.
//
//  Build the Rust library first:
//    macOS:  cargo build --release --target aarch64-apple-darwin
//            (or x86_64-apple-darwin)
//    Linux:  cargo build --release --target x86_64-unknown-linux-gnu
//    Windows: cargo build --release --target x86_64-pc-windows-msvc
//

import Foundation
#if canImport(Darwin)
import Darwin
#endif

// MARK: - C Struct Layouts (matching include/notchlyrics_core.h)

// A single line of lyrics with timestamps.
// Plain structs (not tuple typealiases) so they are representable in
// @convention(c) function types and layout-compatible with the C header.
struct RustLyricLine {
    var start_ms: Int64
    var end_ms: Int64
    var text: UnsafePointer<CChar>?
    var romaji: UnsafePointer<CChar>?
}

// Result of a lyrics search/fetch operation.
struct RustTrackResult {
    var title: UnsafePointer<CChar>?
    var artist: UnsafePointer<CChar>?
    var lines: UnsafePointer<RustLyricLine>?
    var line_count: Int32
}

// MARK: - Loaded Core

final class RustCoreLoader {
    static let shared = RustCoreLoader()

    typealias FetchFn = @convention(c) (UnsafePointer<CChar>, UnsafePointer<CChar>, UnsafeMutablePointer<RustTrackResult>) -> Int32
    typealias FreeTrackFn = @convention(c) (UnsafeMutablePointer<RustTrackResult>) -> Void
    typealias RomanizeFn = @convention(c) (UnsafePointer<CChar>) -> UnsafePointer<CChar>?
    typealias FreeStringFn = @convention(c) (UnsafeMutablePointer<CChar>) -> Void
    typealias CacheNewFn = @convention(c) (UnsafePointer<CChar>) -> UnsafeMutableRawPointer?
    typealias CacheFreeFn = @convention(c) (UnsafeMutableRawPointer?) -> Void
    typealias CacheSaveFn = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>, UnsafePointer<CChar>) -> Int32
    typealias CacheGetFn = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>, UnsafePointer<CChar>, UnsafeMutablePointer<UnsafePointer<RustLyricLine>?>?, UnsafeMutablePointer<Int32>?) -> Int32
    typealias CacheFreeLinesFn = @convention(c) (UnsafePointer<RustLyricLine>?, Int32) -> Void

    private var handle: UnsafeMutableRawPointer?
    private(set) var isLoaded = false

    private var fetchFn: FetchFn?
    private var freeTrackFn: FreeTrackFn?
    private var romanizeJpFn: RomanizeFn?
    private var romanizeKrFn: RomanizeFn?
    private var romanizeZhFn: RomanizeFn?
    private var freeStringFn: FreeStringFn?
    private var cacheNewFn: CacheNewFn?
    private var cacheFreeFn: CacheFreeFn?
    private var cacheSaveFn: CacheSaveFn?
    private var cacheGetFn: CacheGetFn?
    private var cacheFreeLinesFn: CacheFreeLinesFn?

    @discardableResult
    func load() -> Bool {
        if isLoaded { return true }
        let candidates = [
            rustCoreLibraryPath(),
            "@executable_path/../Resources/libnotchlyrics_core.dylib",
            "libnotchlyrics_core.dylib",
        ]
        for path in candidates where !path.isEmpty {
            if let h = dlopen(path, RTLD_NOW) {
                handle = h
                break
            }
        }
        guard let h = handle else { return false }

        if let sym = dlsym(h, "fetch_lyrics") { fetchFn = unsafeBitCast(sym, to: FetchFn.self) }
        if let sym = dlsym(h, "free_track_result") { freeTrackFn = unsafeBitCast(sym, to: FreeTrackFn.self) }
        if let sym = dlsym(h, "romanize_japanese") { romanizeJpFn = unsafeBitCast(sym, to: RomanizeFn.self) }
        if let sym = dlsym(h, "romanize_korean") { romanizeKrFn = unsafeBitCast(sym, to: RomanizeFn.self) }
        if let sym = dlsym(h, "romanize_mandarin") { romanizeZhFn = unsafeBitCast(sym, to: RomanizeFn.self) }
        if let sym = dlsym(h, "notchlyrics_free_string") { freeStringFn = unsafeBitCast(sym, to: FreeStringFn.self) }
        if let sym = dlsym(h, "cache_manager_new") { cacheNewFn = unsafeBitCast(sym, to: CacheNewFn.self) }
        if let sym = dlsym(h, "cache_manager_free") { cacheFreeFn = unsafeBitCast(sym, to: CacheFreeFn.self) }
        if let sym = dlsym(h, "cache_manager_save") { cacheSaveFn = unsafeBitCast(sym, to: CacheSaveFn.self) }
        if let sym = dlsym(h, "cache_manager_get") { cacheGetFn = unsafeBitCast(sym, to: CacheGetFn.self) }
        if let sym = dlsym(h, "cache_manager_free_lines") { cacheFreeLinesFn = unsafeBitCast(sym, to: CacheFreeLinesFn.self) }
        isLoaded = fetchFn != nil && freeTrackFn != nil
        return isLoaded
    }

    // Fetch lyrics from the Rust core. On success the caller owns the
    // Rust-allocated strings/lines in the returned value and must pass
    // it to freeTrack(_:) exactly once.
    func fetch(artist: String, title: String) -> RustTrackResult {
        let empty = RustTrackResult(title: nil, artist: nil, lines: nil, line_count: 0)
        guard load(), let fetchFn = fetchFn else { return empty }
        var result = empty
        let status = artist.withCString { aPtr in
            title.withCString { tPtr in
                withUnsafeMutablePointer(to: &result) { fetchFn(aPtr, tPtr, $0) }
            }
        }
        guard status == 0 else { return empty }
        return result
    }

    func freeTrack(_ track: RustTrackResult) {
        guard let freeTrackFn = freeTrackFn else { return }
        var copy = track
        withUnsafeMutablePointer(to: &copy) { freeTrackFn($0) }
    }

    func romanize(_ input: String, using fn: RomanizeFn?) -> String? {
        guard load(), let fn = fn else { return nil }
        let raw: UnsafePointer<CChar>? = input.withCString { fn($0) }
        guard let raw = raw else { return nil }
        let value = String(cString: raw)
        if let freeStringFn = freeStringFn {
            freeStringFn(UnsafeMutablePointer(mutating: raw))
        }
        return value
    }

    func romanizeJapanese(_ input: String) -> String? {
        romanize(input, using: romanizeJpFn)
    }

    func romanizeKorean(_ input: String) -> String? {
        romanize(input, using: romanizeKrFn)
    }

    func romanizeMandarin(_ input: String) -> String? {
        romanize(input, using: romanizeZhFn)
    }

    func cacheNew(filename: String) -> OpaquePointer? {
        guard load(), let cacheNewFn = cacheNewFn else { return nil }
        let raw = filename.withCString { cacheNewFn($0) }
        return raw.map { OpaquePointer($0) }
    }

    func cacheFree(_ ptr: OpaquePointer?) {
        guard let cacheFreeFn = cacheFreeFn, let ptr = ptr else { return }
        cacheFreeFn(UnsafeMutableRawPointer(ptr))
    }

    @discardableResult
    func cacheSave(_ ptr: OpaquePointer?, artist: String, title: String) -> Int32 {
        guard load(), let cacheSaveFn = cacheSaveFn else { return -1 }
        let raw = ptr.map { UnsafeMutableRawPointer($0) }
        return artist.withCString { aPtr in
            title.withCString { tPtr in
                cacheSaveFn(raw, aPtr, tPtr)
            }
        }
    }

    func cacheGet(_ ptr: OpaquePointer?, artist: String, title: String)
        -> (lines: UnsafePointer<RustLyricLine>?, count: Int32, status: Int32)
    {
        guard load(), let cacheGetFn = cacheGetFn else { return (nil, 0, -1) }
        let raw = ptr.map { UnsafeMutableRawPointer($0) }
        var outLines: UnsafePointer<RustLyricLine>? = nil
        var outCount: Int32 = 0
        let status = artist.withCString { aPtr in
            title.withCString { tPtr in
                withUnsafeMutablePointer(to: &outLines) { linesPtr in
                    withUnsafeMutablePointer(to: &outCount) { countPtr in
                        cacheGetFn(raw, aPtr, tPtr, linesPtr, countPtr)
                    }
                }
            }
        }
        return (outLines, outCount, status)
    }

    func cacheFreeLines(_ lines: UnsafePointer<RustLyricLine>?, count: Int32) {
        guard let cacheFreeLinesFn = cacheFreeLinesFn else { return }
        cacheFreeLinesFn(lines, count)
    }
}

// MARK: - Top-Level Wrappers (stable surface for future call sites)

func fetchLyrics(artist: String, title: String) -> RustTrackResult {
    RustCoreLoader.shared.fetch(artist: artist, title: title)
}

func freeTrackResult(_ result: RustTrackResult) {
    RustCoreLoader.shared.freeTrack(result)
}

func romanizeJapanese(_ input: String) -> String? {
    RustCoreLoader.shared.romanizeJapanese(input)
}

func romanizeKorean(_ input: String) -> String? {
    RustCoreLoader.shared.romanizeKorean(input)
}

func romanizeMandarin(_ input: String) -> String? {
    RustCoreLoader.shared.romanizeMandarin(input)
}

func cacheManagerNew(filename: String) -> OpaquePointer? {
    RustCoreLoader.shared.cacheNew(filename: filename)
}

func cacheManagerFree(_ ptr: OpaquePointer?) {
    RustCoreLoader.shared.cacheFree(ptr)
}

func cacheManagerSave(_ ptr: OpaquePointer?, artist: String, title: String) -> Int32 {
    RustCoreLoader.shared.cacheSave(ptr, artist: artist, title: title)
}

func cacheManagerGet(_ ptr: OpaquePointer?, artist: String, title: String,
                     out_lines: UnsafeMutablePointer<UnsafePointer<RustLyricLine>?>?,
                     out_line_count: UnsafeMutablePointer<Int32>?) -> Int32 {
    guard let outLinesPtr = out_lines, let outCountPtr = out_line_count else { return -1 }
    let result = RustCoreLoader.shared.cacheGet(ptr, artist: artist, title: title)
    outLinesPtr.pointee = result.lines
    outCountPtr.pointee = result.count
    return result.status
}

func cacheManagerFreeLines(_ lines: UnsafePointer<RustLyricLine>?, _ count: Int32) {
    RustCoreLoader.shared.cacheFreeLines(lines, count: count)
}

// MARK: - Library Loading

@discardableResult
func loadRustCoreLibrary() -> Bool {
    RustCoreLoader.shared.load()
}

// The handle is intentionally kept for the process lifetime; dlclose on
// termination is unnecessary for a11y of the exit path and risks
// unloading code that in-flight calls still reference.
func unloadRustCoreLibrary() {
}

// MARK: - Platform-Specific Library Paths

func rustCoreLibraryPath() -> String {
    if let resources = Bundle.main.resourcePath {
        return (resources as NSString).appendingPathComponent("libnotchlyrics_core.dylib")
    }
    return ""
}

// MARK: - Notes
//
// 1. The Rust library must be built and placed in the correct location
//    before this bridge can function (build.sh bundles it into
//    Contents/Resources when cargo is present).
// 2. All memory ownership follows Rust conventions:
//    - Strings/lines allocated by Rust must be freed by the
//      corresponding free_* function (freeTrackResult,
//      notchlyrics_free_string via the romanize wrappers,
//      cacheManagerFreeLines).
//    - Swift/Obj-C code must not directly free Rust-allocated memory.
// 3. Fallback: if the Rust library fails to load, every entry point
//    returns its previous stub result (empty/nil/-1) and the existing
//    Swift/JS implementations remain active.
