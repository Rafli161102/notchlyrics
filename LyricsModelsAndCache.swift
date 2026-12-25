import Foundation

struct LyricWord: Codable, Equatable {
    let time: TimeInterval
    let duration: TimeInterval
    let text: String
}

struct LyricLine: Codable, Equatable {
    let time: TimeInterval
    let endTime: TimeInterval?
    let backingTime: TimeInterval?
    let backingEndTime: TimeInterval?
    let mainText: String
    let backingText: String?
    let backingIsSuffix: Bool
    let words: [LyricWord]
    let backingWords: [LyricWord]

    init(
        time: TimeInterval,
        endTime: TimeInterval? = nil,
        backingTime: TimeInterval? = nil,
        backingEndTime: TimeInterval? = nil,
        mainText: String,
        backingText: String?,
        backingIsSuffix: Bool = false,
        words: [LyricWord] = [],
        backingWords: [LyricWord] = []
    ) {
        self.time = time
        self.endTime = endTime
        self.backingTime = backingTime
        self.backingEndTime = backingEndTime
        self.mainText = mainText
        self.backingText = backingText
        self.backingIsSuffix = backingIsSuffix
        self.words = words
        self.backingWords = backingWords
    }

    var hasAnyText: Bool {
        !mainText.isEmpty || !(backingText ?? "").isEmpty
    }

    /// Returns the greatest index in sorted `lines` with `line.time <= elapsed`, or nil.
    /// Uses O(1) hint-cursor verification before falling back to binary search.
    static func activeLineIndex(in lines: [LyricLine], at elapsed: TimeInterval, hintIndex: Int? = nil) -> Int? {
        guard !lines.isEmpty, elapsed >= lines[0].time else { return nil }

        if let hint = hintIndex, hint >= 0, hint < lines.count, lines[hint].time <= elapsed {
            if hint + 1 >= lines.count || lines[hint + 1].time > elapsed {
                return hint
            }
            if lines[hint + 1].time <= elapsed && (hint + 2 >= lines.count || lines[hint + 2].time > elapsed) {
                return hint + 1
            }
        }

        var low = 0
        var high = lines.count - 1
        var found: Int?
        while low <= high {
            let mid = (low + high) >> 1
            if lines[mid].time <= elapsed {
                found = mid
                low = mid + 1
            } else {
                high = mid - 1
            }
        }
        return found
    }

    /// Computes exact per-character sweep progress [0, 1] at `elapsed` for the main vocal,
    /// scaled smoothly by `wordSpeedScale` (0.50x .. 2.00x) for accurate karaoke pacing.
    func singingProgress(at elapsed: TimeInterval, nextLineTime: TimeInterval, wordSpeedScale: Double = 1.0) -> CGFloat {
        return Self.progressForWords(
            words,
            textLength: mainText.count,
            fallbackStart: time,
            fallbackEnd: endTime,
            defaultSpanCap: nextLineTime,
            elapsed: elapsed,
            speedScale: wordSpeedScale
        )
    }

    /// Computes independent per-character sweep progress [0, 1] for backing vocals.
    func backingProgress(at elapsed: TimeInterval, nextLineTime: TimeInterval, wordSpeedScale: Double = 1.0) -> CGFloat {
        let len = (backingText ?? "").count
        let start = backingTime ?? time
        return Self.progressForWords(
            backingWords,
            textLength: len,
            fallbackStart: start,
            fallbackEnd: backingEndTime,
            defaultSpanCap: nextLineTime,
            elapsed: elapsed,
            speedScale: wordSpeedScale
        )
    }

    private static func progressForWords(
        _ words: [LyricWord],
        textLength: Int,
        fallbackStart: TimeInterval,
        fallbackEnd: TimeInterval?,
        defaultSpanCap: TimeInterval,
        elapsed: TimeInterval,
        speedScale: Double = 1.0
    ) -> CGFloat {
        let scale = max(0.5, min(2.0, speedScale))

        if !words.isEmpty {
            let phraseStart = words.first!.time
            let rawSpan = max(0.35, (words.last!.time + words.last!.duration) - phraseStart)
            let scaledElapsed: TimeInterval
            if abs(scale - 1.0) < 0.01 {
                scaledElapsed = elapsed
            } else {
                // Scale sweep cadence cleanly around line onset while capping before next line
                let maxAllowedSpan = max(0.35, defaultSpanCap - phraseStart)
                let desiredSpan = min(maxAllowedSpan, rawSpan / scale)
                let factor = rawSpan / max(0.25, desiredSpan)
                scaledElapsed = phraseStart + (elapsed - phraseStart) * factor
            }

            let totalChars = max(1, words.reduce(0) { $0 + $1.text.count })
            var charsBefore = 0
            for (idx, w) in words.enumerated() {
                let len = w.text.count
                let wEnd = w.time + max(0.07, w.duration)
                if scaledElapsed < w.time {
                    return CGFloat(charsBefore) / CGFloat(totalChars)
                }
                if scaledElapsed <= wEnd {
                    let frac = (scaledElapsed - w.time) / max(0.07, w.duration)
                    let pos = Double(charsBefore) + min(1.0, max(0.0, frac)) * Double(len)
                    return CGFloat(min(1.0, max(0.0, pos / Double(totalChars))))
                }
                if idx + 1 < words.count && scaledElapsed < words[idx + 1].time {
                    return CGFloat(charsBefore + len) / CGFloat(totalChars)
                }
                charsBefore += len
            }
            return 1.0
        }

        let gap = max(0.5, defaultSpanCap - fallbackStart)
        let baseEnd = fallbackEnd ?? (fallbackStart + min(gap * 0.86, max(1.0, Double(textLength) * 0.085)))
        let baseSpan = max(0.4, baseEnd - fallbackStart)
        let scaledSpan = min(gap, max(0.3, baseSpan / scale))
        return CGFloat(min(1.0, max(0.0, (elapsed - fallbackStart) / scaledSpan)))
    }
}

struct FetchedLyricsResult: Codable {
    let lines: [LyricLine]
    let romanizedLines: [LyricLine]
    let sourceName: String
    let isEstimated: Bool
    /// True when at least one line contains word-level timing after normalization.
    let hasWordTimings: Bool
    /// True only when word timing came from the lyric provider rather than synthesis.
    let hasNativeWordTimings: Bool
    /// True when word timing was generated locally because the provider had none.
    let hasEstimatedWordTimings: Bool
    let referenceDuration: TimeInterval
    var calibratedLeadOffset: TimeInterval
    var calibratedBackingOffset: TimeInterval
    var cachedBPM: Double

    enum CodingKeys: String, CodingKey {
        case lines, romanizedLines, sourceName, isEstimated, hasWordTimings
        case hasNativeWordTimings, hasEstimatedWordTimings, referenceDuration
        case calibratedLeadOffset, calibratedBackingOffset, cachedBPM
    }

    init(
        lines: [LyricLine],
        romanizedLines: [LyricLine]? = nil,
        sourceName: String,
        isEstimated: Bool,
        hasWordTimings: Bool = false,
        hasNativeWordTimings: Bool? = nil,
        hasEstimatedWordTimings: Bool? = nil,
        referenceDuration: TimeInterval,
        calibratedLeadOffset: TimeInterval = 0,
        calibratedBackingOffset: TimeInterval = 0,
        cachedBPM: Double = 0
    ) {
        self.lines = lines
        self.romanizedLines = romanizedLines ?? lines
        self.sourceName = sourceName
        self.isEstimated = isEstimated
        let containsWordTimings = lines.contains { !$0.words.isEmpty || !$0.backingWords.isEmpty }
        self.hasWordTimings = containsWordTimings
        self.hasNativeWordTimings = hasNativeWordTimings ?? (hasWordTimings && containsWordTimings)
        self.hasEstimatedWordTimings = hasEstimatedWordTimings ?? (!self.hasNativeWordTimings && containsWordTimings)
        self.referenceDuration = referenceDuration
        self.calibratedLeadOffset = calibratedLeadOffset
        self.calibratedBackingOffset = calibratedBackingOffset
        self.cachedBPM = cachedBPM
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        lines = try c.decode([LyricLine].self, forKey: .lines)
        romanizedLines = try c.decodeIfPresent([LyricLine].self, forKey: .romanizedLines) ?? lines
        sourceName = try c.decode(String.self, forKey: .sourceName)
        isEstimated = try c.decode(Bool.self, forKey: .isEstimated)
        let legacyHasWordTimings = try c.decodeIfPresent(Bool.self, forKey: .hasWordTimings) ?? false
        let containsWordTimings = lines.contains { !$0.words.isEmpty || !$0.backingWords.isEmpty }
        // The serialized flag in older caches described provider timing, not
        // necessarily the final lines after local timing synthesis.
        hasWordTimings = containsWordTimings
        hasNativeWordTimings = try c.decodeIfPresent(Bool.self, forKey: .hasNativeWordTimings)
            ?? (legacyHasWordTimings && containsWordTimings)
        hasEstimatedWordTimings = try c.decodeIfPresent(Bool.self, forKey: .hasEstimatedWordTimings)
            ?? (!legacyHasWordTimings && containsWordTimings)
        referenceDuration = try c.decode(TimeInterval.self, forKey: .referenceDuration)
        calibratedLeadOffset = try c.decodeIfPresent(TimeInterval.self, forKey: .calibratedLeadOffset) ?? 0
        calibratedBackingOffset = try c.decodeIfPresent(TimeInterval.self, forKey: .calibratedBackingOffset) ?? 0
        cachedBPM = try c.decodeIfPresent(Double.self, forKey: .cachedBPM) ?? 0
    }

    func activeLines(romanize: Bool) -> [LyricLine] {
        return romanize ? romanizedLines : lines
    }

    var hasNonLatinScript: Bool {
        lines.contains {
            TextRomanizer.needsRomanization($0.mainText)
                || TextRomanizer.needsRomanization($0.backingText ?? "")
        }
    }
}

final class DiskLyricsCache {
    let cacheDir: String
    private let ioQueue = DispatchQueue(label: "com.user.TouchBarLyrics.diskcache", qos: .utility)
    private let maxFiles = 400

    init(directory: String? = nil) {
        self.cacheDir = directory ?? ((NSHomeDirectory() as NSString)
            .appendingPathComponent("Library/Application Support/TouchBarLyrics/LyricsCache"))
        try? FileManager.default.createDirectory(atPath: self.cacheDir, withIntermediateDirectories: true)
    }

    private static func fnv1aHex(_ key: String) -> String {
        var hash: UInt64 = 14695981039346656037
        for byte in key.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 1099511628211
        }
        return String(format: "%016llx", hash)
    }

    private func fileURL(forKey key: String) -> URL {
        URL(fileURLWithPath: (cacheDir as NSString).appendingPathComponent("\(Self.fnv1aHex(key)).json"))
    }

    func load(cacheKey: String, fuzzyKey: String, targetDuration: TimeInterval) -> FetchedLyricsResult? {
        for candidateKey in [cacheKey, fuzzyKey] where !candidateKey.isEmpty {
            let url = fileURL(forKey: candidateKey)
            guard let data = try? Data(contentsOf: url),
                  var decoded = try? JSONDecoder().decode(FetchedLyricsResult.self, from: data),
                  !decoded.lines.isEmpty else {
                continue
            }
            let rawMetadata = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            let needsTimingMetadataMigration =
                (rawMetadata?["hasWordTimings"] as? Bool) != decoded.hasWordTimings
                || rawMetadata?["hasNativeWordTimings"] == nil
                || rawMetadata?["hasEstimatedWordTimings"] == nil
            if targetDuration > 20 && decoded.referenceDuration > 20 && abs(decoded.referenceDuration - targetDuration) > 8.0 && candidateKey != cacheKey {
                continue
            }
            if !decoded.sourceName.contains("Cache") {
                decoded = FetchedLyricsResult(
                    lines: decoded.lines,
                    romanizedLines: decoded.romanizedLines,
                    sourceName: "\(decoded.sourceName) • Cache",
                    isEstimated: decoded.isEstimated,
                    hasWordTimings: decoded.hasWordTimings,
                    hasNativeWordTimings: decoded.hasNativeWordTimings,
                    hasEstimatedWordTimings: decoded.hasEstimatedWordTimings,
                    referenceDuration: decoded.referenceDuration,
                    calibratedLeadOffset: decoded.calibratedLeadOffset,
                    calibratedBackingOffset: decoded.calibratedBackingOffset,
                    cachedBPM: decoded.cachedBPM
                )
            }
            if needsTimingMetadataMigration {
                save(decoded, cacheKey: cacheKey, fuzzyKey: fuzzyKey)
            }
            return decoded
        }
        return nil
    }

    func save(_ result: FetchedLyricsResult, cacheKey: String, fuzzyKey: String) {
        guard !result.lines.isEmpty, result.sourceName != "None" else { return }
        // Normalize source name before writing so repeat loads don't stack "• Cache"
        var clean = result
        if clean.sourceName.hasSuffix(" • Cache") {
            clean = FetchedLyricsResult(
                lines: result.lines,
                romanizedLines: result.romanizedLines,
                sourceName: String(result.sourceName.dropLast(" • Cache".count)),
                isEstimated: result.isEstimated,
                hasWordTimings: result.hasWordTimings,
                hasNativeWordTimings: result.hasNativeWordTimings,
                hasEstimatedWordTimings: result.hasEstimatedWordTimings,
                referenceDuration: result.referenceDuration,
                calibratedLeadOffset: result.calibratedLeadOffset,
                calibratedBackingOffset: result.calibratedBackingOffset,
                cachedBPM: result.cachedBPM
            )
        }
        ioQueue.async { [weak self] in
            guard let self = self else { return }
            let fm = FileManager.default
            try? fm.createDirectory(atPath: self.cacheDir, withIntermediateDirectories: true)
            let encoder = JSONEncoder()
            guard let data = try? encoder.encode(clean) else { return }
            try? data.write(to: self.fileURL(forKey: cacheKey), options: .atomic)
            if !fuzzyKey.isEmpty && fuzzyKey != cacheKey {
                try? data.write(to: self.fileURL(forKey: fuzzyKey), options: .atomic)
            }
            self.pruneIfNeeded()
        }
    }

    func remove(cacheKey: String, fuzzyKey: String) {
        ioQueue.sync {
            try? FileManager.default.removeItem(at: self.fileURL(forKey: cacheKey))
            if !fuzzyKey.isEmpty {
                try? FileManager.default.removeItem(at: self.fileURL(forKey: fuzzyKey))
            }
        }
    }

    private func pruneIfNeeded() {
        let dirURL = URL(fileURLWithPath: cacheDir)
        guard let urls = try? FileManager.default.contentsOfDirectory(
            at: dirURL,
            includingPropertiesForKeys: [.contentModificationDateKey],
            options: .skipsHiddenFiles
        ), urls.count > maxFiles else { return }

        let sorted = urls.sorted { a, b in
            let da = (try? a.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            let db = (try? b.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            return da < db
        }
        for oldURL in sorted.prefix(urls.count - maxFiles) {
            try? FileManager.default.removeItem(at: oldURL)
        }
    }
}
