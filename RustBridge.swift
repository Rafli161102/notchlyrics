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

// Swift value types returned by the loader (Rust allocations are
// converted and freed internally before these are handed out).
struct LoadedLyricLine {
    let startMs: Int64
    let endMs: Int64
    let text: String
    let romaji: String
}

struct LoadedTrack {
    let title: String
    let artist: String
    let lines: [LoadedLyricLine]
}

// MARK: - Loaded Core

final class RustCoreLoader {
    static let shared = RustCoreLoader()

    // Signatures use raw pointers for the result structs: @convention(c)
    // function types cannot reference Swift structs through pointers in
    // argument position, so C structs are accessed via
    // bindMemory/assumingMemoryBound locally instead.
    typealias FetchFn = @convention(c) (UnsafePointer<CChar>, UnsafePointer<CChar>, UnsafeMutableRawPointer) -> Int32
    typealias FreeTrackFn = @convention(c) (UnsafeMutableRawPointer) -> Void
    typealias RomanizeFn = @convention(c) (UnsafePointer<CChar>) -> UnsafePointer<CChar>?
    typealias FreeStringFn = @convention(c) (UnsafeMutablePointer<CChar>) -> Void
    typealias CacheNewFn = @convention(c) (UnsafePointer<CChar>) -> UnsafeMutableRawPointer?
    typealias CacheFreeFn = @convention(c) (UnsafeMutableRawPointer?) -> Void
    typealias CacheSaveFn = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>, UnsafePointer<CChar>) -> Int32
    typealias CacheSaveLinesFn = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>, UnsafePointer<CChar>, UnsafeMutableRawPointer?, Int32, Double, Double) -> Int32
    typealias CacheGetFn = @convention(c) (UnsafeMutableRawPointer?, UnsafePointer<CChar>, UnsafePointer<CChar>, UnsafeMutableRawPointer?, UnsafeMutableRawPointer?) -> Int32
    typealias CacheFreeLinesFn = @convention(c) (UnsafeMutableRawPointer?, Int32) -> Void
    typealias VersionFn = @convention(c) () -> UnsafePointer<CChar>?

    private var handle: UnsafeMutableRawPointer?
    private(set) var isLoaded = false
    private let loadLock = NSLock()
    private(set) var coreVersion: String?
    private(set) var lastError: String?
    private var versionFn: VersionFn?

    private var fetchFn: FetchFn?
    private var freeTrackFn: FreeTrackFn?
    private var romanizeJpFn: RomanizeFn?
    private var romanizeKrFn: RomanizeFn?
    private var romanizeZhFn: RomanizeFn?
    private var freeStringFn: FreeStringFn?
    private var cacheNewFn: CacheNewFn?
    private var cacheFreeFn: CacheFreeFn?
    private var cacheSaveFn: CacheSaveFn?
    private var cacheSaveLinesFn: CacheSaveLinesFn?
    private var cacheGetFn: CacheGetFn?
    private var cacheFreeLinesFn: CacheFreeLinesFn?

    @discardableResult
    func load() -> Bool {
        loadLock.lock()
        defer { loadLock.unlock() }
        if isLoaded { return true }
        lastError = nil

        // ABI layout contract with include/notchlyrics_core.h (64-bit):
        // both C structs are 32 bytes. Refuse to load on mismatch rather
        // than interpreting fields at wrong offsets.
        guard MemoryLayout<RustTrackResult>.size == 32, MemoryLayout<RustLyricLine>.size == 32 else {
            lastError = "ABI size mismatch for Rust core structs"
            return false
        }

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
        guard let h = handle else {
            lastError = "libnotchlyrics_core.dylib not found (tried bundle Resources and library search path)"
            return false
        }

        // Validate the ABI before resolving or calling any other exported symbol.
        guard let versionSymbol = dlsym(h, "notchlyrics_core_version") else {
            dlclose(h)
            handle = nil
            lastError = "Rust core is missing the required ABI version symbol"
            return false
        }
        let loadedVersionFn = unsafeBitCast(versionSymbol, to: VersionFn.self)
        guard let rawVersion = loadedVersionFn() else {
            dlclose(h)
            handle = nil
            lastError = "Rust core returned an empty ABI version"
            return false
        }
        let loadedVersion = String(cString: rawVersion)
        let expectedVersion = "0.1.0"
        guard loadedVersion == expectedVersion else {
            dlclose(h)
            handle = nil
            lastError = "Rust core ABI mismatch (expected \(expectedVersion), found \(loadedVersion))"
            return false
        }
        versionFn = loadedVersionFn
        coreVersion = loadedVersion

        if let sym = dlsym(h, "fetch_lyrics") { fetchFn = unsafeBitCast(sym, to: FetchFn.self) }
        if let sym = dlsym(h, "free_track_result") { freeTrackFn = unsafeBitCast(sym, to: FreeTrackFn.self) }
        if let sym = dlsym(h, "romanize_japanese") { romanizeJpFn = unsafeBitCast(sym, to: RomanizeFn.self) }
        if let sym = dlsym(h, "romanize_korean") { romanizeKrFn = unsafeBitCast(sym, to: RomanizeFn.self) }
        if let sym = dlsym(h, "romanize_mandarin") { romanizeZhFn = unsafeBitCast(sym, to: RomanizeFn.self) }
        if let sym = dlsym(h, "notchlyrics_free_string") { freeStringFn = unsafeBitCast(sym, to: FreeStringFn.self) }
        if let sym = dlsym(h, "cache_manager_new") { cacheNewFn = unsafeBitCast(sym, to: CacheNewFn.self) }
        if let sym = dlsym(h, "cache_manager_free") { cacheFreeFn = unsafeBitCast(sym, to: CacheFreeFn.self) }
        if let sym = dlsym(h, "cache_manager_save") { cacheSaveFn = unsafeBitCast(sym, to: CacheSaveFn.self) }
        if let sym = dlsym(h, "cache_manager_save_lines") { cacheSaveLinesFn = unsafeBitCast(sym, to: CacheSaveLinesFn.self) }
        if let sym = dlsym(h, "cache_manager_get") { cacheGetFn = unsafeBitCast(sym, to: CacheGetFn.self) }
        if let sym = dlsym(h, "cache_manager_free_lines") { cacheFreeLinesFn = unsafeBitCast(sym, to: CacheFreeLinesFn.self) }
        isLoaded = fetchFn != nil && freeTrackFn != nil
        if !isLoaded {
            lastError = "Rust core missing required symbols (fetch_lyrics/free_track_result)"
            fetchFn = nil
            freeTrackFn = nil
            romanizeJpFn = nil
            romanizeKrFn = nil
            romanizeZhFn = nil
            freeStringFn = nil
            cacheNewFn = nil
            cacheFreeFn = nil
            cacheSaveFn = nil
            cacheSaveLinesFn = nil
            cacheGetFn = nil
            cacheFreeLinesFn = nil
            versionFn = nil
            coreVersion = nil
            dlclose(h)
            handle = nil
        }
        return isLoaded
    }

    /// Unload the library and clear cached symbols.
    /// Must not be called concurrently with in-flight fetch/cache calls.
    @discardableResult
    func unload() -> Bool {
        loadLock.lock()
        defer { loadLock.unlock() }
        guard isLoaded, let h = handle else { return false }
        fetchFn = nil
        freeTrackFn = nil
        romanizeJpFn = nil
        romanizeKrFn = nil
        romanizeZhFn = nil
        freeStringFn = nil
        cacheNewFn = nil
        cacheFreeFn = nil
        cacheSaveFn = nil
        cacheSaveLinesFn = nil
        cacheGetFn = nil
        cacheFreeLinesFn = nil
        versionFn = nil
        coreVersion = nil
        isLoaded = false
        dlclose(h)
        handle = nil
        return true
    }

    // Fetch lyrics from the Rust core and convert the result into Swift
    // value types, freeing the Rust allocations before returning.
    func fetchTrack(artist: String, title: String) -> LoadedTrack? {
        guard load(), let fetchFn = fetchFn else { return nil }
        let byteCount = MemoryLayout<RustTrackResult>.size
        let raw = UnsafeMutableRawPointer.allocate(byteCount: byteCount, alignment: MemoryLayout<RustTrackResult>.alignment)
        _ = memset(raw, 0, byteCount)
        let status = artist.withCString { aPtr in
            title.withCString { tPtr in
                fetchFn(aPtr, tPtr, raw)
            }
        }
        guard status == 0 else {
            lastError = status == 1 ? "Lyrics not found on any source" : "Rust fetch failed with status \(status)"
            raw.deallocate()
            return nil
        }
        let result = raw.assumingMemoryBound(to: RustTrackResult.self).pointee
        let loaded = LoadedTrack(
            title: result.title.map { String(cString: $0) } ?? title,
            artist: result.artist.map { String(cString: $0) } ?? artist,
            lines: convertLines(result.lines, count: result.line_count)
        )
        if let freeTrackFn = freeTrackFn {
            freeTrackFn(raw)
        }
        raw.deallocate()
        return loaded
    }

    private func convertLines(_ lines: UnsafePointer<RustLyricLine>?, count: Int32) -> [LoadedLyricLine] {
        guard let lines = lines, count > 0 else { return [] }
        var out: [LoadedLyricLine] = []
        out.reserveCapacity(Int(count))
        for i in 0..<Int(count) {
            let line = lines.advanced(by: i).pointee
            out.append(LoadedLyricLine(
                startMs: line.start_ms,
                endMs: line.end_ms,
                text: line.text.map { String(cString: $0) } ?? "",
                romaji: line.romaji.map { String(cString: $0) } ?? ""
            ))
        }
        return out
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

    @discardableResult
    func cacheSaveLines(_ ptr: OpaquePointer?, artist: String, title: String, lines: [LoadedLyricLine], bpm: Double, vocalOffset: Double) -> Int32 {
        guard load(), let cacheSaveLinesFn = cacheSaveLinesFn else { return -1 }
        let rawPtr = ptr.map { UnsafeMutableRawPointer($0) }
        var cLines: [RustLyricLine] = []
        cLines.reserveCapacity(lines.count)
        for line in lines {
            cLines.append(RustLyricLine(
                start_ms: line.startMs,
                end_ms: line.endMs,
                text: strdup(line.text),
                romaji: strdup(line.romaji)
            ))
        }
        defer {
            for line in cLines {
                if let t = line.text { free(UnsafeMutableRawPointer(mutating: t)) }
                if let r = line.romaji { free(UnsafeMutableRawPointer(mutating: r)) }
            }
        }
        return artist.withCString { aPtr in
            title.withCString { tPtr in
                cLines.withUnsafeBufferPointer { buf in
                    cacheSaveLinesFn(rawPtr, aPtr, tPtr, buf.baseAddress.map { UnsafeMutableRawPointer(mutating: $0) }, Int32(cLines.count), bpm, vocalOffset)
                }
            }
        }
    }

    func cacheGet(_ ptr: OpaquePointer?, artist: String, title: String) -> (lines: [LoadedLyricLine], status: Int32) {
        guard load(), let cacheGetFn = cacheGetFn else { return ([], -1) }
        let rawPtr = ptr.map { UnsafeMutableRawPointer($0) }
        var outLines: UnsafePointer<RustLyricLine>? = nil
        var outCount: Int32 = 0
        let status = artist.withCString { aPtr in
            title.withCString { tPtr in
                withUnsafeMutablePointer(to: &outLines) { linesPtr in
                    withUnsafeMutablePointer(to: &outCount) { countPtr in
                        cacheGetFn(rawPtr, aPtr, tPtr, UnsafeMutableRawPointer(linesPtr), UnsafeMutableRawPointer(countPtr))
                    }
                }
            }
        }
        guard status == 0 else { return ([], status) }
        let lines = convertLines(outLines, count: outCount)
        if let cacheFreeLinesFn = cacheFreeLinesFn {
            cacheFreeLinesFn(outLines.map { UnsafeMutableRawPointer(mutating: $0) }, outCount)
        }
        return (lines, status)
    }
}

// MARK: - Top-Level Romanize Wrappers
//
// Fetch/cache entry points live on RustCoreLoader (fetchTrack/cacheGet
// return Swift value types and free Rust allocations internally), so
// there are intentionally no free-function wrappers for them here.

func romanizeJapanese(_ input: String) -> String? {
    RustCoreLoader.shared.romanizeJapanese(input)
}

func romanizeKorean(_ input: String) -> String? {
    RustCoreLoader.shared.romanizeKorean(input)
}

func romanizeMandarin(_ input: String) -> String? {
    RustCoreLoader.shared.romanizeMandarin(input)
}

// MARK: - Library Loading

@discardableResult
func loadRustCoreLibrary() -> Bool {
    RustCoreLoader.shared.load()
}

// Unloads the library and clears cached symbols. Do not call while
// fetch/cache operations are in flight.
func unloadRustCoreLibrary() {
    RustCoreLoader.shared.unload()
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
