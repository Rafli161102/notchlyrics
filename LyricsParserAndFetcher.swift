import Foundation

final class LyricsParserAndFetcher {
    var cache: [String: FetchedLyricsResult] = [:]
    let cacheLock = NSLock()
    var currentFetchToken = UUID()
    var activeTasks: [UUID: [UUID: URLSessionDataTask]] = [:]
    let taskLock = NSLock()
    let diskCache: DiskLyricsCache

    let fastSession: URLSession = {
        let cfg = URLSessionConfiguration.default
        cfg.timeoutIntervalForRequest = 2.6
        cfg.timeoutIntervalForResource = 4.2
        cfg.httpMaximumConnectionsPerHost = 8
        cfg.urlCache = URLCache(memoryCapacity: 8 * 1024 * 1024, diskCapacity: 32 * 1024 * 1024)
        return URLSession(configuration: cfg)
    }()

    func startManagedTask(url: URL, token: UUID, headers: [String: String] = [:], completion: @escaping (Data?, URLResponse?, Error?) -> Void) {
        var req = URLRequest(url: url, timeoutInterval: 2.6)
        for (k, v) in headers {
            req.setValue(v, forHTTPHeaderField: k)
        }
        let taskID = UUID()
        let task = fastSession.dataTask(with: req) { [weak self] data, resp, err in
            if let self = self {
                self.taskLock.lock()
                self.activeTasks[token]?.removeValue(forKey: taskID)
                self.taskLock.unlock()
            }
            completion(data, resp, err)
        }

        taskLock.lock()
        let isStillCurrent = (token == currentFetchToken)
        if isStillCurrent {
            var tokenMap = activeTasks[token] ?? [:]
            tokenMap[taskID] = task
            activeTasks[token] = tokenMap
        }
        taskLock.unlock()

        if isStillCurrent {
            task.resume()
        } else {
            completion(nil, nil, nil)
        }
    }

    func cancelStaleTasks(keeping activeToken: UUID) {
        taskLock.lock()
        currentFetchToken = activeToken
        var toCancel: [URLSessionDataTask] = []
        for (tok, map) in activeTasks where tok != activeToken {
            toCancel.append(contentsOf: map.values)
            activeTasks.removeValue(forKey: tok)
        }
        taskLock.unlock()
        for t in toCancel { t.cancel() }
    }

    func isTokenCurrent(_ token: UUID) -> Bool {
        taskLock.lock()
        defer { taskLock.unlock() }
        return token == currentFetchToken
    }

    init(diskCache: DiskLyricsCache = DiskLyricsCache()) {
        self.diskCache = diskCache
    }

    struct RankedCandidate {
        let lines: [LyricLine]
        let sourceName: String
        let isEstimated: Bool
        let hasWordTimings: Bool
        let referenceDuration: TimeInterval
        let matchScore: Double
    }

    func finalizeResult(
        lines: [LyricLine],
        sourceName: String,
        isEstimated: Bool,
        hasWordTimings: Bool,
        referenceDuration: TimeInterval,
        titleHint: String,
        artistHint: String
    ) -> FetchedLyricsResult {
        let hasNativeTiming = hasWordTimings
            && lines.contains { !$0.words.isEmpty || !$0.backingWords.isEmpty }
        let withWords = hasNativeTiming ? lines : Self.synthesizeWordTimings(for: lines)
        let hasAnyWordTiming = withWords.contains { !$0.words.isEmpty || !$0.backingWords.isEmpty }
        let hasEstimatedTiming = !hasNativeTiming && hasAnyWordTiming
        let rom = TextRomanizer.romanizeLines(withWords, titleHint: titleHint, artistHint: artistHint)
        return FetchedLyricsResult(
            lines: withWords,
            romanizedLines: rom,
            sourceName: sourceName,
            isEstimated: isEstimated,
            hasWordTimings: hasAnyWordTiming,
            hasNativeWordTimings: hasNativeTiming,
            hasEstimatedWordTimings: hasEstimatedTiming,
            referenceDuration: referenceDuration
        )
    }

    func cachedResult(forKey key: String) -> FetchedLyricsResult? {
        cacheLock.lock()
        defer { cacheLock.unlock() }
        return cache[key]
    }

    func updateCalibration(forKey key: String, rawTitle: String, rawArtist: String, leadOffset: TimeInterval, backingOffset: TimeInterval, bpm: Double) {
        let fuzzy = fuzzyCacheKey(rawTitle: rawTitle, rawArtist: rawArtist)
        cacheLock.lock()
        guard var current = cache[key] else {
            cacheLock.unlock()
            return
        }
        current.calibratedLeadOffset = leadOffset
        current.calibratedBackingOffset = backingOffset
        if bpm >= 55 { current.cachedBPM = bpm }
        cache[key] = current
        cacheLock.unlock()
        diskCache.save(current, cacheKey: key, fuzzyKey: fuzzy)
    }

    func clearCacheEntry(forKey key: String, rawTitle: String, rawArtist: String) {
        let fuzzy = fuzzyCacheKey(rawTitle: rawTitle, rawArtist: rawArtist)
        cacheLock.lock()
        cache.removeValue(forKey: key)
        cacheLock.unlock()
        diskCache.remove(cacheKey: key, fuzzyKey: fuzzy)
    }

    func fuzzyCacheKey(rawTitle: String, rawArtist: String) -> String {
        let t = cleanTitle(rawTitle).lowercased()
        let a = cleanArtist(rawArtist).lowercased()
        return t.isEmpty ? "" : "\(t)|\(a)"
    }

    func normalizeDashSeparators(_ text: String) -> String {
        text.replacingOccurrences(of: #"\s+[\u2013\u2014\u2015~]\s+"#, with: " - ", options: .regularExpression)
    }

    func cleanTitle(_ raw: String) -> String {
        var s = raw
        // Extract inner title from Japanese quotes e.g. YOASOBI「夜に駆ける」
        if let jpQuoteRegex = try? NSRegularExpression(pattern: #"[「『]([^」』]+)[」』]"#),
           let m = jpQuoteRegex.firstMatch(in: s, range: NSRange(location: 0, length: (s as NSString).length)) {
            let inner = (s as NSString).substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
            if inner.count >= 2 { s = inner }
        }
        let bracketNoise = #"\s*[\(\[]\s*(Official\s*(Music\s*)?Video|Official\s*Audio|Official\s*MV|Official\s*Lyric\s*Video|Lyric\s*Video|Lyrics?\s*Video|Lyrics?|Lirik(\s*Terjemahan)?|Sub\s*(Indo|Eng|Indonesia|English)|Audio(\s*Only)?|Visualizer|M/?V|HD|4K|Live(\s*Performance)?|Explicit|Clean(\s*Version)?|Single\s*Version|Radio\s*Edit|Album\s*Version|Remaster(ed)?(\s*\d+)?|Slowed(\s*\+\s*Reverb)?|Sped\s*Up|Speed\s*Up|Karaoke|Color\s*Coded|Prod\.?\s*by\s+[^\)\]]+|From\s+["“][^"”]+["”])\s*[\)\]]"#
        s = s.replacingOccurrences(of: bracketNoise, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"^\s*\[(MV|M/V|Lyrics?|Audio|Official)\]\s*"#, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"\s*[-\u2013\u2014]\s*(Official\s*(Music\s*)?Video|Official\s*Audio|Official\s*MV|Lyric\s*Video|Lyrics?|Lirik(\s*Terjemahan)?|Audio(\s*Only)?|Remaster(ed)?(\s*\d+)?|Single\s*Version|Radio\s*Edit|YouTube)\s*$"#, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"\s*\|\s*.*$"#, with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: #"\s*//\s*.*$"#, with: "", options: .regularExpression)
        s = normalizeDashSeparators(s)
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func cleanArtist(_ raw: String) -> String {
        var s = raw.replacingOccurrences(of: #"\s*[-\u2013\u2014]\s*Topic$"#, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"\s*VEVO$"#, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"\s*(Official|Channel)$"#, with: "", options: [.regularExpression, .caseInsensitive])
        if let first = s.components(separatedBy: ",").first {
            s = first
        }
        s = s.replacingOccurrences(of: #"\s+(feat\.?|ft\.?|featuring|x|&)\s+.*$"#, with: "", options: [.regularExpression, .caseInsensitive])
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func cleanArtistFull(_ raw: String) -> String {
        var s = raw.replacingOccurrences(of: #"\s*[-\u2013\u2014]\s*Topic$"#, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"\s*VEVO$"#, with: "", options: [.regularExpression, .caseInsensitive])
        s = s.replacingOccurrences(of: #"\s*(Official|Channel)$"#, with: "", options: [.regularExpression, .caseInsensitive])
        return s.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    func resolveExpectedTitleArtist(rawTitle: String, rawArtist: String) -> (title: String, artist: String) {
        let baseTitle = cleanTitle(rawTitle)
        let baseArtist = cleanArtist(rawArtist)
        if baseTitle.contains(" - ") {
            let parts = baseTitle.components(separatedBy: " - ")
            if parts.count >= 2 {
                let left = cleanArtist(parts[0])
                let right = cleanTitle(parts[1...].joined(separator: " - "))
                if !left.isEmpty && !right.isEmpty {
                    let normRawArt = baseArtist.lowercased()
                    if normRawArt == right.lowercased() || (!normRawArt.isEmpty && right.lowercased().contains(normRawArt)) {
                        return (cleanTitle(parts[0]), right)
                    }
                    return (right, left)
                }
            }
        }
        if let jpMatch = rawTitle.range(of: #"^([^「『]+)[「『]([^」』]+)[」』]"#, options: .regularExpression) {
            let full = String(rawTitle[jpMatch])
            if let openIdx = full.firstIndex(where: { $0 == "「" || $0 == "『" }),
               let closeIdx = full.lastIndex(where: { $0 == "」" || $0 == "』" }) {
                let artPart = cleanArtist(String(full[..<openIdx]))
                let titPart = cleanTitle(String(full[full.index(after: openIdx)..<closeIdx]))
                if !titPart.isEmpty {
                    return (titPart, artPart.isEmpty ? baseArtist : artPart)
                }
            }
        }
        return (baseTitle, baseArtist)
    }

    func stripFeaturing(_ text: String) -> String {
        let noFeat = text.replacingOccurrences(
            of: #"\s*[\(\[]?\s*(feat\.?|ft\.?|featuring|with|prod\.?\s*by)\s+[^\)\]]+[\)\]]?"#,
            with: "",
            options: [.regularExpression, .caseInsensitive]
        )
        return noFeat.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    /// Checks instant memory & persistent disk cache (< 1ms) first; on miss, cancels stale tasks,
    /// concurrently races LRCLIB + NetEase YRC with progressive early emission, and normalizes messy
    /// metadata via iTunes Search fallback when needed.
    func fetchLyrics(
        cacheKey: String,
        rawTitle: String,
        rawArtist: String,
        album: String = "",
        duration: TimeInterval,
        forceRefresh: Bool = false,
        completion: @escaping (FetchedLyricsResult) -> Void
    ) {
        let token = UUID()
        cancelStaleTasks(keeping: token)

        let fuzzyKey = fuzzyCacheKey(rawTitle: rawTitle, rawArtist: rawArtist)
        if !forceRefresh {
            cacheLock.lock()
            let memHit = cache[cacheKey]
            cacheLock.unlock()
            if let hit = memHit {
                completion(hit)
                return
            }

            if let diskHit = diskCache.load(cacheKey: cacheKey, fuzzyKey: fuzzyKey, targetDuration: duration) {
                cacheLock.lock()
                cache[cacheKey] = diskHit
                cacheLock.unlock()
                completion(diskHit)
                return
            }
        }

        let resolvedHints = resolveExpectedTitleArtist(rawTitle: rawTitle, rawArtist: rawArtist)
        let titleHint = resolvedHints.title
        let artistHint = resolvedHints.artist
        let candidates = buildQueryCandidates(rawTitle: rawTitle, rawArtist: rawArtist)

        let stateLock = NSLock()
        let coordGroup = DispatchGroup()
        var pool: [RankedCandidate] = []
        var emittedScore: Double = -999
        var emittedHasWordTimings = false
        var finalizedBest = false
        let searchStart = Date()
        var firstSyncedHitAt: Date?

        func commitToCacheAndEmit(_ cand: RankedCandidate) {
            guard isTokenCurrent(token) else { return }
            let result = self.finalizeResult(
                lines: cand.lines,
                sourceName: cand.sourceName,
                isEstimated: cand.isEstimated,
                hasWordTimings: cand.hasWordTimings,
                referenceDuration: cand.referenceDuration,
                titleHint: titleHint,
                artistHint: artistHint
            )
            self.cacheLock.lock()
            self.cache[cacheKey] = result
            self.cacheLock.unlock()
            if !cand.isEstimated || cand.matchScore >= 15.0 {
                self.diskCache.save(result, cacheKey: cacheKey, fuzzyKey: fuzzyKey)
            }
            completion(result)
        }

        func ingest(_ items: [RankedCandidate]) {
            guard !items.isEmpty, isTokenCurrent(token) else { return }
            var immediateEmit: RankedCandidate?

            stateLock.lock()
            pool.append(contentsOf: items)
            let validSynced = pool.filter { !$0.isEstimated && $0.matchScore >= 65.0 }
            if !validSynced.isEmpty && firstSyncedHitAt == nil {
                firstSyncedHitAt = Date()
            }
            if let best = validSynced.max(by: { $0.matchScore < $1.matchScore }) {
                if !finalizedBest {
                    let isInstantExact = (best.matchScore >= 145.0 && (best.hasWordTimings || Date().timeIntervalSince(searchStart) >= 0.45))
                    if isInstantExact {
                        emittedScore = best.matchScore
                        emittedHasWordTimings = best.hasWordTimings
                        immediateEmit = best
                    }
                } else if best.hasWordTimings && !emittedHasWordTimings && best.matchScore >= emittedScore - 8.0 {
                    // Seamless upgrade from fast LRC to per-word YRC once it lands for the same track
                    emittedScore = best.matchScore
                    emittedHasWordTimings = true
                    immediateEmit = best
                } else if best.matchScore > emittedScore + 20.0 {
                    emittedScore = best.matchScore
                    emittedHasWordTimings = best.hasWordTimings
                    immediateEmit = best
                }
            }
            stateLock.unlock()

            if let hit = immediateEmit {
                commitToCacheAndEmit(hit)
            }
        }

        coordGroup.enter()
        fetchLRCLIBCandidates(
            token: token,
            candidates: candidates,
            album: album,
            rawTitle: rawTitle,
            expectedTitle: titleHint,
            expectedArtist: artistHint,
            targetDuration: duration,
            onBatch: { batch in ingest(batch) },
            completion: { coordGroup.leave() }
        )

        coordGroup.enter()
        fetchNetEaseCandidates(
            token: token,
            candidates: candidates,
            rawTitle: rawTitle,
            expectedTitle: titleHint,
            expectedArtist: artistHint,
            targetDuration: duration,
            onBatch: { batch in ingest(batch) },
            completion: { coordGroup.leave() }
        )

        coordGroup.enter()
        fetchKugouCandidates(
            token: token,
            candidates: candidates,
            rawTitle: rawTitle,
            expectedTitle: titleHint,
            expectedArtist: artistHint,
            targetDuration: duration,
            onBatch: { batch in ingest(batch) },
            completion: { coordGroup.leave() }
        )

        coordGroup.enter()
        fetchKuwoCandidates(
            token: token,
            candidates: candidates,
            rawTitle: rawTitle,
            expectedTitle: titleHint,
            expectedArtist: artistHint,
            targetDuration: duration,
            onBatch: { batch in ingest(batch) },
            completion: { coordGroup.leave() }
        )

        coordGroup.enter()
        fetchRustCoreCandidate(
            token: token,
            track: titleHint,
            artist: artistHint,
            expectedTitle: titleHint,
            expectedArtist: artistHint,
            targetDuration: duration,
            onBatch: { batch in ingest(batch) },
            completion: { coordGroup.leave() }
        )

        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            // Smart responsive wait: emit in <= 0.45s after first confident synced hit instead of blocking 3.8s
            let hardDeadline = Date().addingTimeInterval(2.5)
            while Date() < hardDeadline && self?.isTokenCurrent(token) == true {
                if coordGroup.wait(timeout: .now() + 0.08) == .success {
                    break
                }
                stateLock.lock()
                let earlyHitTime = firstSyncedHitAt
                let alreadyEmitted = (emittedScore >= 65.0)
                stateLock.unlock()
                if alreadyEmitted { break }
                if let hitTime = earlyHitTime, Date().timeIntervalSince(hitTime) >= 0.45 {
                    break
                }
            }

            guard let self = self, self.isTokenCurrent(token) else { return }

            stateLock.lock()
            finalizedBest = true
            let validSynced = pool.filter { !$0.isEstimated && $0.matchScore >= 65.0 }
            let pickedSynced = validSynced.max(by: { $0.matchScore < $1.matchScore })
            let pickedEstimated = pool.filter { $0.matchScore >= 15.0 }.max(by: { $0.matchScore < $1.matchScore })
            let alreadySentScore = emittedScore
            stateLock.unlock()

            if let best = pickedSynced {
                if best.matchScore > alreadySentScore + 0.5 {
                    commitToCacheAndEmit(best)
                }
                return
            }

            // Tier 2B: Canonical iTunes Search metadata repair + second rapid LRCLIB lookup + Lyrics.ovh
            self.recoverViaCanonicalMetadataAndPlainFallback(
                token: token,
                candidates: candidates,
                rawTitle: rawTitle,
                expectedTitle: titleHint,
                expectedArtist: artistHint,
                targetDuration: duration,
                existingEstimated: pickedEstimated
            ) { recovered in
                guard self.isTokenCurrent(token) else { return }
                if let finalCand = recovered {
                    commitToCacheAndEmit(finalCand)
                } else {
                    let empty = FetchedLyricsResult(
                        lines: [],
                        romanizedLines: [],
                        sourceName: "None",
                        isEstimated: false,
                        hasWordTimings: false,
                        referenceDuration: duration
                    )
                    self.cacheLock.lock()
                    self.cache[cacheKey] = empty
                    self.cacheLock.unlock()
                    completion(empty)
                }
            }
        }
    }

    /// Optional Rust-core source: use enriched ABI v2 when available and
    /// retain a line-level fallback for older bundled dylibs.
    func fetchRustCoreCandidate(
        token: UUID,
        track: String,
        artist: String,
        expectedTitle: String,
        expectedArtist: String,
        targetDuration: TimeInterval,
        onBatch: @escaping ([RankedCandidate]) -> Void,
        completion: @escaping () -> Void
    ) {
        DispatchQueue.global(qos: .userInitiated).async { [weak self] in
            defer { completion() }
            guard let self = self, self.isTokenCurrent(token), !track.isEmpty else { return }
            guard let loaded = RustCoreLoader.shared.fetchTrackV2(artist: artist, title: track), !loaded.lines.isEmpty else { return }
            let lines: [LyricLine] = loaded.lines.map { line in
                LyricLine(
                    time: Double(line.startMs) / 1000.0,
                    endTime: Double(line.endMs) / 1000.0,
                    backingTime: line.backingStartMs.map { Double($0) / 1000.0 },
                    backingEndTime: line.backingEndMs.map { Double($0) / 1000.0 },
                    mainText: line.text,
                    backingText: line.backingText,
                    backingIsSuffix: line.backingIsSuffix,
                    words: (line.mainWords.isEmpty ? line.words : line.mainWords).map {
                        LyricWord(
                            time: Double($0.startMs) / 1000.0,
                            duration: Double($0.durationMs) / 1000.0,
                            text: $0.text
                        )
                    },
                    backingWords: line.backingWords.map {
                        LyricWord(
                            time: Double($0.startMs) / 1000.0,
                            duration: Double($0.durationMs) / 1000.0,
                            text: $0.text
                        )
                    }
                )
            }
            let hasWordTimings = lines.contains { !$0.words.isEmpty }
            var score = 40.0
            if loaded.title.caseInsensitiveCompare(expectedTitle) == .orderedSame { score += 20.0 }
            if loaded.artist.caseInsensitiveCompare(expectedArtist) == .orderedSame { score += 15.0 }
            let cand = RankedCandidate(
                lines: lines,
                sourceName: "RustCore",
                isEstimated: false,
                hasWordTimings: hasWordTimings,
                referenceDuration: targetDuration,
                matchScore: score
            )
            guard self.isTokenCurrent(token) else { return }
            onBatch([cand])
        }
    }
}
