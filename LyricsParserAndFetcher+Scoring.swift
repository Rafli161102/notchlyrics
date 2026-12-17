import Foundation

extension LyricsParserAndFetcher {
    func buildQueryCandidates(rawTitle: String, rawArtist: String) -> [(track: String, artist: String)] {
        let baseTitle = cleanTitle(rawTitle)
        let baseArtist = cleanArtist(rawArtist)
        let fullCollabArtist = cleanArtistFull(rawArtist)
        var pairs: [(String, String)] = []

        func addPair(_ t: String, _ a: String) {
            let ct = t.trimmingCharacters(in: .whitespacesAndNewlines)
            let ca = a.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !ct.isEmpty else { return }
            if !pairs.contains(where: { $0.0.caseInsensitiveCompare(ct) == .orderedSame && $0.1.caseInsensitiveCompare(ca) == .orderedSame }) {
                pairs.append((ct, ca))
            }
        }

        if let jpMatch = rawTitle.range(of: #"^([^「『]+)[「『]([^」』]+)[」』]"#, options: .regularExpression) {
            let full = String(rawTitle[jpMatch])
            if let openIdx = full.firstIndex(where: { $0 == "「" || $0 == "『" }),
               let closeIdx = full.lastIndex(where: { $0 == "」" || $0 == "』" }) {
                let artPart = cleanArtist(String(full[..<openIdx]))
                let titPart = cleanTitle(String(full[full.index(after: openIdx)..<closeIdx]))
                if !titPart.isEmpty {
                    addPair(titPart, artPart.isEmpty ? baseArtist : artPart)
                    addPair(titPart, "")
                }
            }
        }

        if baseTitle.contains(" - ") {
            let parts = baseTitle.components(separatedBy: " - ")
            if parts.count >= 2 {
                let left = cleanArtist(parts[0])
                let right = cleanTitle(parts[1...].joined(separator: " - "))
                addPair(right, left)
                addPair(stripFeaturing(right), left)
                if !baseArtist.isEmpty && baseArtist.caseInsensitiveCompare(left) != .orderedSame {
                    addPair(right, baseArtist)
                }
                addPair(left, right)
                addPair(right, "")
            }
        }

        addPair(baseTitle, baseArtist)
        if !fullCollabArtist.isEmpty && fullCollabArtist != baseArtist {
            addPair(baseTitle, fullCollabArtist)
        }
        addPair(stripFeaturing(baseTitle), baseArtist)

        if TextRomanizer.needsRomanization(baseTitle) {
            let romT = TextRomanizer.romanize(baseTitle, preferJapanese: TextRomanizer.containsJapaneseKana(baseTitle))
            let romA = TextRomanizer.needsRomanization(baseArtist)
                ? TextRomanizer.romanize(baseArtist, preferJapanese: TextRomanizer.containsJapaneseKana(baseArtist))
                : baseArtist
            addPair(romT, romA)
        }

        if !baseArtist.isEmpty {
            addPair(baseTitle, "")
            addPair(stripFeaturing(baseTitle), "")
        }

        return pairs
    }

    static func normalizedTokens(_ text: String) -> Set<String> {
        let lower = text.lowercased()
            .replacingOccurrences(of: #"[^\p{L}\p{N}\s]"#, with: " ", options: .regularExpression)
        let parts = lower.split(separator: " ").map { String($0) }.filter { !$0.isEmpty }
        var set = Set(parts)
        // Cross-script romanized expansion so "夜に駆ける" matches "Yoru ni Kakeru"
        if TextRomanizer.needsRomanization(text) {
            let rom = TextRomanizer.romanize(text, preferJapanese: TextRomanizer.containsJapaneseKana(text))
                .lowercased()
                .replacingOccurrences(of: #"[^\p{L}\p{N}\s]"#, with: " ", options: .regularExpression)
            for p in rom.split(separator: " ") where !p.isEmpty {
                set.insert(String(p))
            }
        }
        return set
    }

    static func lineCoveragePenalty(lines: [LyricLine], targetDuration: TimeInterval) -> Double {
        guard !lines.isEmpty else { return -100.0 }
        if lines.count < 4 && targetDuration > 35 {
            // Stub placeholder like "[00:00.00]Instrumental"
            return -85.0
        }
        if targetDuration > 40, let lastTime = lines.last?.time {
            if lastTime > targetDuration + 18.0 {
                return -48.0
            }
            if lastTime < targetDuration * 0.25 {
                return -42.0
            }
        }
        return 0.0
    }

    static func scriptConsistencyScore(
        lines: [LyricLine],
        trackName: String,
        artistName: String,
        rawInputTitle: String,
        expectedTitle: String,
        expectedArtist: String
    ) -> Double {
        let metaText = "\(rawInputTitle) \(expectedTitle) \(expectedArtist) \(trackName) \(artistName)"
        let expectsJapanese = TextRomanizer.containsJapaneseKana(metaText)
        let expectsKorean = TextRomanizer.containsHangul(metaText)
        let expectsCyrillic = TextRomanizer.containsCyrillic(metaText)
        let expectsArabic = TextRomanizer.isRTLScript(metaText)
        let expectsCJK = metaText.unicodeScalars.contains { (0x4E00...0x9FFF).contains($0.value) }

        let sample = lines.prefix(16).map { $0.mainText }.joined(separator: " ")
        guard !sample.isEmpty else { return 0.0 }

        let hasJP = TextRomanizer.containsJapaneseKana(sample)
        let hasKO = TextRomanizer.containsHangul(sample)
        let hasRU = TextRomanizer.containsCyrillic(sample)
        let hasAR = TextRomanizer.isRTLScript(sample)
        let sampleCJKCount = sample.unicodeScalars.filter { (0x4E00...0x9FFF).contains($0.value) }.count
        let nonLatinRatio = Double(sample.unicodeScalars.filter { $0.value > 0x024F && $0.properties.isAlphabetic }.count)
            / Double(max(1, sample.unicodeScalars.filter { $0.properties.isAlphabetic }.count))

        let lowerSample = " " + sample.lowercased() + " "
        let englishMarkers = [" the ", " and ", " you ", " my ", " your ", " into ", " night ", " love ", " with ", " that "]
        let englishHits = englishMarkers.reduce(0) { $0 + (lowerSample.contains($1) ? 1 : 0) }

        if expectsJapanese {
            if hasJP { return 36.0 }
            if englishHits >= 3 && !hasJP && sampleCJKCount == 0 { return -150.0 }
            if nonLatinRatio < 0.05 { return -65.0 }
        } else if expectsKorean {
            if hasKO { return 36.0 }
            if englishHits >= 3 && !hasKO { return -150.0 }
            if nonLatinRatio < 0.05 { return -65.0 }
        } else if expectsCJK {
            if sampleCJKCount >= 8 { return 30.0 }
            if englishHits >= 3 && sampleCJKCount == 0 { return -140.0 }
        } else if expectsCyrillic {
            if hasRU { return 30.0 }
            if englishHits >= 3 && !hasRU { return -135.0 }
        } else if expectsArabic {
            if hasAR { return 30.0 }
        } else {
            // Pure Latin/Indonesian/English song should not display unrelated CJK/Cyrillic/Arabic translations
            if nonLatinRatio >= 0.45 && (hasJP || hasKO || hasRU || hasAR || sampleCJKCount >= 8) {
                return -140.0
            }
        }
        return 0.0
    }

    static func scoreCandidate(
        trackName: String,
        artistName: String,
        rawInputTitle: String,
        expectedTitle: String,
        expectedArtist: String,
        refDuration: TimeInterval,
        targetDuration: TimeInterval,
        hasSynced: Bool,
        hasWordTimings: Bool,
        parsedLines: [LyricLine]? = nil
    ) -> Double {
        var score: Double = hasSynced ? 100.0 : 20.0
        if hasWordTimings {
            score += 26.0
        }

        // 1. Duration accuracy scoring
        if targetDuration > 20 && refDuration > 20 {
            let diff = abs(refDuration - targetDuration)
            if diff <= 1.5 {
                score += 34.0
            } else if diff <= 3.5 {
                score += 24.0 - (diff - 1.5) * 4.5
            } else if diff <= 8.0 {
                score += 8.0 - diff * 2.5
            } else {
                score -= min(95.0, diff * 3.8)
            }
        }

        // 2. Cross-script Title similarity (handles Latin <-> Japanese/Korean/Mandarin!)
        let normTrack = trackName.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let normExpTitle = expectedTitle.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let normRawAll = rawInputTitle.lowercased()
        let eTokCount = normalizedTokens(normExpTitle).count
        if !normExpTitle.isEmpty {
            let tTokens = normalizedTokens(normTrack)
            let eTokens = normalizedTokens(normExpTitle)
            let rawTokens = normalizedTokens(normRawAll)
            let overlap = max(tTokens.intersection(eTokens).count, tTokens.intersection(rawTokens).count)
            let unionCount = max(1, tTokens.union(eTokens).count)
            let jaccard = Double(overlap) / Double(unionCount)

            if normTrack == normExpTitle {
                score += 34.0
            } else if normTrack.contains(normExpTitle) || normExpTitle.contains(normTrack) || (!normTrack.isEmpty && normRawAll.contains(normTrack)) {
                score += 20.0
            } else if jaccard >= 0.42 {
                score += 18.0 * jaccard
            } else if overlap >= 2 && overlap >= min(tTokens.count, eTokens.count) {
                score += 12.0
            } else if overlap == 0 {
                // Zero title token match must never accept an unrelated track even if artist/duration aligns
                score -= 125.0
            } else {
                score -= 72.0
            }
        }

        // 3. Cross-script Artist matching (strictly rejects wrong artist on ambiguous short titles)
        let normArtist = artistName.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        let normExpArtist = expectedArtist.lowercased().trimmingCharacters(in: .whitespacesAndNewlines)
        if !normArtist.isEmpty {
            let aTokens = normalizedTokens(normArtist)
            let eTokens = normalizedTokens(normExpArtist)
            let rawTitleTokens = normalizedTokens(normRawAll)
            let aOverlap = !eTokens.isEmpty && !aTokens.intersection(eTokens).isEmpty
            let inRawTitle = !aTokens.isEmpty && aTokens.isSubset(of: rawTitleTokens)

            if !normExpArtist.isEmpty && (normArtist == normExpArtist || normArtist.contains(normExpArtist) || normExpArtist.contains(normArtist) || aOverlap) {
                score += 30.0
            } else if inRawTitle || normRawAll.contains(normArtist) {
                score += 26.0
            } else if !normExpArtist.isEmpty {
                score -= (eTokCount <= 2) ? 105.0 : 78.0
            }
        }

        // 4. Reject unwanted covers, English adaptations, instrumentals, or speed-altered edits unless requested
        let variantTags = [
            "remix", "live", "cover", "karaoke", "instrumental", "(inst", "inst)", "off vocal",
            "sped up", "spedup", "slowed", "nightcore", "acoustic", "8d", "lofi", "lo-fi",
            "tribute", "piano version", "guitar version", "english ver", "english version",
            "eng ver", "english cover", "indonesian ver", "tv size", "short ver", "music box", "8-bit"
        ]
        for tag in variantTags {
            let inCandidate = normTrack.contains(tag)
            let requested = normRawAll.contains(tag) || normExpArtist.contains(tag)
            if inCandidate && !requested {
                score -= 68.0
                break
            }
        }

        // 5. Lyric line count, timestamp coverage & script-language consistency check
        if let lines = parsedLines, hasSynced {
            score += lineCoveragePenalty(lines: lines, targetDuration: targetDuration)
            score += scriptConsistencyScore(
                lines: lines,
                trackName: trackName,
                artistName: artistName,
                rawInputTitle: rawInputTitle,
                expectedTitle: expectedTitle,
                expectedArtist: expectedArtist
            )
        }

        return score
    }
}
