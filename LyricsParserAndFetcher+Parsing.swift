import Foundation

// Static LRC / enhanced-LRC / YRC parsing and word-timing helpers.
extension LyricsParserAndFetcher {
    static func parseYRC(_ yrc: String) -> [LyricLine] {
        guard let headerRegex = try? NSRegularExpression(pattern: #"^\[(\d+),(\d+)\]"#),
              let wordRegex = try? NSRegularExpression(pattern: #"\((\d+),(\d+),\d+\)(.*?)(?=\(\d+,\d+,\d+\)|$)"#) else {
            return []
        }

        var result: [LyricLine] = []
        let creditPrefixes = ["作词", "作曲", "编曲", "制作人", "混音", "母带", "和声", "吉他", "贝斯", "鼓", "录音"]

        for rawLine in yrc.components(separatedBy: .newlines) {
            let trimmed = rawLine.trimmingCharacters(in: .whitespacesAndNewlines)
            if trimmed.isEmpty || trimmed.hasPrefix("{") { continue }

            let nsLine = trimmed as NSString
            guard let hMatch = headerRegex.firstMatch(in: trimmed, range: NSRange(location: 0, length: nsLine.length)) else {
                continue
            }
            let lineStartMs = Double(nsLine.substring(with: hMatch.range(at: 1))) ?? 0
            let lineDurMs = Double(nsLine.substring(with: hMatch.range(at: 2))) ?? 0
            let bodyStart = hMatch.range.location + hMatch.range.length
            let bodyRange = NSRange(location: bodyStart, length: nsLine.length - bodyStart)

            let matches = wordRegex.matches(in: trimmed, range: bodyRange)
            var rawWords: [LyricWord] = []
            for m in matches {
                let wStart = (Double(nsLine.substring(with: m.range(at: 1))) ?? lineStartMs) / 1000.0
                let wDur = max(0.05, (Double(nsLine.substring(with: m.range(at: 2))) ?? 200.0) / 1000.0)
                let txt = nsLine.substring(with: m.range(at: 3))
                if !txt.isEmpty {
                    rawWords.append(LyricWord(time: wStart, duration: wDur, text: txt))
                }
            }
            guard !rawWords.isEmpty else { continue }

            let joinedText = rawWords.map { $0.text }.joined().trimmingCharacters(in: .whitespacesAndNewlines)
            if joinedText.isEmpty { continue }
            if creditPrefixes.contains(where: { joinedText.hasPrefix($0) }) { continue }
            if joinedText.lowercased().contains("instrumental music") { continue }

            // Split oversized YRC sentences into Touch Bar-friendly clauses while keeping parenthetical backing attached
            var chunks: [[LyricWord]] = []
            var currentChunk: [LyricWord] = []
            var currentLen = 0
            var parenDepth = 0
            for (idx, w) in rawWords.enumerated() {
                currentChunk.append(w)
                currentLen += w.text.count
                for ch in w.text {
                    if ch == "(" { parenDepth += 1 }
                    else if ch == ")" && parenDepth > 0 { parenDepth -= 1 }
                }
                let endedClause = w.text.contains(",") || w.text.contains(";") || w.text.contains("?") || w.text.contains("!")
                let nextExists = idx + 1 < rawWords.count
                let nextStartsParen = nextExists && rawWords[idx + 1].text.trimmingCharacters(in: .whitespaces).hasPrefix("(")
                let timeGapAfter = nextExists ? (rawWords[idx + 1].time - (w.time + w.duration)) : 0
                if nextExists && parenDepth == 0 && !nextStartsParen && ((endedClause && currentLen >= 18) || currentLen >= 42 || timeGapAfter >= 0.85) {
                    chunks.append(currentChunk)
                    currentChunk = []
                    currentLen = 0
                }
            }
            if !currentChunk.isEmpty {
                chunks.append(currentChunk)
            }

            for chunk in chunks {
                let chunkRaw = chunk.map { $0.text }.joined()
                let split = splitMainAndBackingWithMeta(chunkRaw)
                if split.main.isEmpty && (split.backing ?? "").isEmpty { continue }

                let chunkStart = chunk.first?.time ?? (lineStartMs / 1000.0)
                let lastW = chunk.last
                let chunkEnd = lastW.map { $0.time + $0.duration } ?? ((lineStartMs + lineDurMs) / 1000.0)

                let splitWords = Self.splitWordsMainAndBacking(words: chunk, hasBacking: !(split.backing ?? "").isEmpty)
                let mainStart = splitWords.main.first?.time ?? chunkStart
                let mainEnd = splitWords.main.last.map { $0.time + $0.duration } ?? chunkEnd
                let bgStart = splitWords.backing.first?.time
                let bgEnd = splitWords.backing.last.map { $0.time + $0.duration }

                result.append(LyricLine(
                    time: mainStart,
                    endTime: max(mainStart + 0.3, mainEnd),
                    backingTime: bgStart,
                    backingEndTime: bgEnd,
                    mainText: split.main,
                    backingText: split.backing,
                    backingIsSuffix: split.backingAtEnd,
                    words: splitWords.main,
                    backingWords: splitWords.backing
                ))
            }
        }

        return result.sorted { $0.time < $1.time }
    }

    private static func splitWordsMainAndBacking(words: [LyricWord], hasBacking: Bool) -> (main: [LyricWord], backing: [LyricWord]) {
        guard hasBacking else { return (words, []) }
        var insideParen = false
        var mainList: [LyricWord] = []
        var backList: [LyricWord] = []
        for w in words {
            var mainBuf = ""
            var backBuf = ""
            for ch in w.text {
                if ch == "(" {
                    insideParen = true
                } else if ch == ")" {
                    insideParen = false
                } else if insideParen {
                    backBuf.append(ch)
                } else {
                    mainBuf.append(ch)
                }
            }
            if !mainBuf.trimmingCharacters(in: .whitespaces).isEmpty || (mainBuf == " " && !mainList.isEmpty) {
                mainList.append(LyricWord(time: w.time, duration: w.duration, text: mainBuf))
            }
            if !backBuf.trimmingCharacters(in: .whitespaces).isEmpty || (backBuf == " " && !backList.isEmpty) {
                backList.append(LyricWord(time: w.time, duration: w.duration, text: backBuf))
            }
        }
        return (mainList.isEmpty ? words : mainList, backList)
    }

    // MARK: - LRC & Enhanced LRC Parsing

    static func parseLRC(_ lrc: String) -> [LyricLine] {
        return parseLRCWithMeta(lrc).lines
    }

    static func parseLRCWithMeta(_ lrc: String) -> (lines: [LyricLine], hasWordTimings: Bool) {
        var rawEntries: [(TimeInterval, String)] = []
        var pauseBoundaries: [TimeInterval] = []
        let regex = try? NSRegularExpression(pattern: #"\[(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?\]"#)
        var detectedEnhanced = false

        for rawLine in lrc.components(separatedBy: .newlines) {
            let nsLine = rawLine as NSString
            let range = NSRange(location: 0, length: nsLine.length)
            guard let matches = regex?.matches(in: rawLine, range: range), !matches.isEmpty,
                  let lastMatch = matches.last else { continue }

            let textStart = lastMatch.range.location + lastMatch.range.length
            let text = nsLine.substring(from: textStart).trimmingCharacters(in: .whitespacesAndNewlines)

            for m in matches {
                let minStr = nsLine.substring(with: m.range(at: 1))
                let secStr = nsLine.substring(with: m.range(at: 2))
                let fracRange = m.range(at: 3)
                var frac = 0.0
                if fracRange.location != NSNotFound {
                    let fracStr = nsLine.substring(with: fracRange)
                    let div = fracStr.count == 3 ? 1000.0 : (fracStr.count == 2 ? 100.0 : 10.0)
                    frac = (Double(fracStr) ?? 0) / div
                }
                let time = (Double(minStr) ?? 0) * 60.0 + (Double(secStr) ?? 0) + frac
                if text.isEmpty {
                    // Preserve empty LRC timestamps as explicit instrumental/breath end markers
                    pauseBoundaries.append(time)
                } else if !text.hasPrefix("作词") && !text.hasPrefix("作曲") && !text.hasPrefix("编曲") && !text.hasPrefix("制作人") {
                    rawEntries.append((time, text))
                }
            }
        }

        rawEntries.sort { $0.0 < $1.0 }
        pauseBoundaries.sort()

        func clampedEnd(from start: TimeInterval, fallbackNext: TimeInterval?) -> TimeInterval? {
            guard let p = pauseBoundaries.first(where: { $0 > start + 0.35 }) else { return nil }
            if let nxt = fallbackNext, p >= nxt { return nil }
            return p
        }

        var parsed: [LyricLine] = []
        var i = 0
        while i < rawEntries.count {
            let (t1, text1) = rawEntries[i]

            if i + 1 < rawEntries.count {
                let (t2, text2) = rawEntries[i + 1]
                let gap = t2 - t1
                let s1 = splitEnhancedAndBacking(lineTime: t1, raw: text1)
                let s2 = splitEnhancedAndBacking(lineTime: t2, raw: text2)
                if !s1.words.isEmpty || !s2.words.isEmpty { detectedEnhanced = true }

                // Simultaneous OR call-and-response backing line arriving up to 3.2s after main phrase
                if !s1.main.isEmpty && s2.main.isEmpty, let bg2 = s2.backing, gap >= 0, gap <= 3.2 {
                    let endBoundary = clampedEnd(from: t1, fallbackNext: (i + 2 < rawEntries.count) ? rawEntries[i + 2].0 : nil)
                    parsed.append(LyricLine(
                        time: t1,
                        endTime: endBoundary,
                        backingTime: t2,
                        mainText: s1.main,
                        backingText: mergeBacking(s1.backing, bg2),
                        backingIsSuffix: gap > 0.35 || s1.backingAtEnd,
                        words: s1.words,
                        backingWords: s2.backingWords
                    ))
                    i += 2
                    continue
                } else if s1.main.isEmpty, let bg1 = s1.backing, !s2.main.isEmpty, gap <= 0.40 {
                    let endBoundary = clampedEnd(from: t2, fallbackNext: (i + 2 < rawEntries.count) ? rawEntries[i + 2].0 : nil)
                    parsed.append(LyricLine(
                        time: t2,
                        endTime: endBoundary,
                        backingTime: t1,
                        mainText: s2.main,
                        backingText: mergeBacking(bg1, s2.backing),
                        backingIsSuffix: s2.backingAtEnd,
                        words: s2.words,
                        backingWords: s1.backingWords
                    ))
                    i += 2
                    continue
                } else if !s1.main.isEmpty && !s2.main.isEmpty && gap <= 0.14 && s2.main.count < s1.main.count {
                    // Only collapse unparenthesized simultaneous harmony pairs (<140ms) so fast chorus lines stay distinct
                    let endBoundary = clampedEnd(from: t1, fallbackNext: (i + 2 < rawEntries.count) ? rawEntries[i + 2].0 : nil)
                    parsed.append(LyricLine(
                        time: t1,
                        endTime: endBoundary,
                        backingTime: t2,
                        mainText: s1.main,
                        backingText: s2.main,
                        backingIsSuffix: false,
                        words: s1.words,
                        backingWords: s2.words
                    ))
                    i += 2
                    continue
                }
            }

            let split = splitEnhancedAndBacking(lineTime: t1, raw: text1)
            if !split.words.isEmpty { detectedEnhanced = true }
            if !split.main.isEmpty || !(split.backing ?? "").isEmpty {
                let nxtTime = (i + 1 < rawEntries.count) ? rawEntries[i + 1].0 : nil
                let endBoundary = clampedEnd(from: t1, fallbackNext: nxtTime)
                parsed.append(LyricLine(
                    time: t1,
                    endTime: endBoundary,
                    backingTime: split.backingWords.first?.time,
                    backingEndTime: split.backingWords.last.map { $0.time + $0.duration },
                    mainText: split.main,
                    backingText: split.backing,
                    backingIsSuffix: split.backingAtEnd,
                    words: split.words,
                    backingWords: split.backingWords
                ))
            }
            i += 1
        }
        return (parsed, detectedEnhanced)
    }

    private static func splitEnhancedAndBacking(lineTime: TimeInterval, raw: String) -> (main: String, backing: String?, backingAtEnd: Bool, words: [LyricWord], backingWords: [LyricWord]) {
        if let enhRegex = try? NSRegularExpression(pattern: #"<(\d{1,2}):(\d{2})(?:[\.:](\d{1,3}))?>"#) {
            let ns = raw as NSString
            let matches = enhRegex.matches(in: raw, range: NSRange(location: 0, length: ns.length))
            if !matches.isEmpty {
                var parsedWords: [(TimeInterval, String)] = []
                for (idx, m) in matches.enumerated() {
                    let minV = Double(ns.substring(with: m.range(at: 1))) ?? 0
                    let secV = Double(ns.substring(with: m.range(at: 2))) ?? 0
                    var fracV = 0.0
                    let fr = m.range(at: 3)
                    if fr.location != NSNotFound {
                        let fs = ns.substring(with: fr)
                        fracV = (Double(fs) ?? 0) / (fs.count == 3 ? 1000.0 : (fs.count == 2 ? 100.0 : 10.0))
                    }
                    let t = minV * 60.0 + secV + fracV
                    let startLoc = m.range.location + m.range.length
                    let endLoc = (idx + 1 < matches.count) ? matches[idx + 1].range.location : ns.length
                    let txt = ns.substring(with: NSRange(location: startLoc, length: max(0, endLoc - startLoc)))
                    if !txt.isEmpty {
                        parsedWords.append((t, txt))
                    }
                }

                let strippedRaw = enhRegex.stringByReplacingMatches(in: raw, range: NSRange(location: 0, length: ns.length), withTemplate: "")
                let split = splitMainAndBackingWithMeta(strippedRaw)
                var wordList: [LyricWord] = []
                for idx in 0..<parsedWords.count {
                    let cur = parsedWords[idx]
                    let dur = (idx + 1 < parsedWords.count)
                        ? max(0.08, min(3.0, parsedWords[idx + 1].0 - cur.0))
                        : 0.45
                    wordList.append(LyricWord(time: cur.0, duration: dur, text: cur.1))
                }
                let splitW = splitWordsMainAndBacking(words: wordList, hasBacking: !(split.backing ?? "").isEmpty)
                return (split.main, split.backing, split.backingAtEnd, splitW.main, splitW.backing)
            }
        }

        let split = splitMainAndBackingWithMeta(raw)
        return (split.main, split.backing, split.backingAtEnd, [], [])
    }

    private static func mergeBacking(_ a: String?, _ b: String?) -> String? {
        let parts = [a, b].compactMap { $0?.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }

    static func splitMainAndBacking(_ raw: String) -> (main: String, backing: String?) {
        let res = splitMainAndBackingWithMeta(raw)
        return (res.main, res.backing)
    }

    private static func splitMainAndBackingWithMeta(_ raw: String) -> (main: String, backing: String?, backingAtEnd: Bool) {
        var working = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        var backingParts: [String] = []
        var lastExtractEndRatio = 0.0
        let totalLen = max(1, (working as NSString).length)

        if let bgRegex = try? NSRegularExpression(pattern: #"(?:\[bg:\s*([^\]]+)\]|<bg>([^<]+)</bg>)"#, options: .caseInsensitive) {
            let ns = working as NSString
            let matches = bgRegex.matches(in: working, range: NSRange(location: 0, length: ns.length))
            if !matches.isEmpty {
                for m in matches.reversed() {
                    lastExtractEndRatio = max(lastExtractEndRatio, Double(m.range.location) / Double(totalLen))
                    let g1 = m.range(at: 1)
                    let g2 = m.range(at: 2)
                    let extracted = g1.location != NSNotFound ? ns.substring(with: g1) : ns.substring(with: g2)
                    let cleaned = extracted.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !cleaned.isEmpty { backingParts.insert(cleaned, at: 0) }
                    working = (working as NSString).replacingCharacters(in: m.range, with: "")
                }
            }
        }

        let nonBackingMarkers: Set<String> = ["x2", "x3", "x4", "2x", "3x", "4x", "instrumental", "intro", "outro", "verse", "chorus", "bridge", "solo"]
        if let parenRegex = try? NSRegularExpression(pattern: #"\(([^()]{1,60})\)"#) {
            let ns = working as NSString
            let matches = parenRegex.matches(in: working, range: NSRange(location: 0, length: ns.length))
            var rangesToRemove: [NSRange] = []
            for m in matches {
                let inner = ns.substring(with: m.range(at: 1)).trimmingCharacters(in: .whitespacesAndNewlines)
                let lower = inner.lowercased()
                if inner.isEmpty || nonBackingMarkers.contains(lower) || lower.hasPrefix("verse ") || lower.hasPrefix("chorus ") {
                    continue
                }
                lastExtractEndRatio = max(lastExtractEndRatio, Double(m.range.location) / Double(max(1, ns.length)))
                backingParts.append(inner)
                rangesToRemove.append(m.range)
            }
            for r in rangesToRemove.reversed() {
                working = (working as NSString).replacingCharacters(in: r, with: "")
            }
        }

        let mainCleaned = working
            .replacingOccurrences(of: #"\s{2,}"#, with: " ", options: .regularExpression)
            .trimmingCharacters(in: .whitespacesAndNewlines)
        let backingJoined = backingParts.isEmpty ? nil : backingParts.joined(separator: " · ")
        let isSuffix = !mainCleaned.isEmpty && lastExtractEndRatio >= 0.42
        return (mainCleaned, backingJoined, isSuffix)
    }

    /// Synthesizes proportional syllable-weighted word timings calibrated by song-wide singing cadence
    /// so short lines before long instrumental breaks don't drag while dense choruses track vocal speed.
    static func synthesizeWordTimings(for lines: [LyricLine]) -> [LyricLine] {
        guard !lines.isEmpty else { return lines }

        func weightedUnits(_ text: String) -> (units: Double, count: Int) {
            let cjkCount = text.unicodeScalars.filter { Self.isCJKCodePoint($0.value) }.count
            let latinCount = max(0, text.count - cjkCount)
            return (Double(cjkCount) * 1.9 + Double(latinCount), text.count)
        }

        // Compute median vocal unit duration across normal-paced lines in this song
        var unitRates: [Double] = []
        for idx in 0..<lines.count where idx + 1 < lines.count {
            let gap = lines[idx + 1].time - lines[idx].time
            guard gap >= 0.8, gap <= 4.5 else { continue }
            let wu = weightedUnits(lines[idx].mainText)
            guard wu.units >= 4.0 else { continue }
            let rate = min(0.145, max(0.042, (gap * 0.82) / wu.units))
            unitRates.append(rate)
        }
        let sortedRates = unitRates.sorted()
        let rawMedianRate = sortedRates.isEmpty ? 0.078 : sortedRates[sortedRates.count / 2]
        let trackSecPerUnit = min(0.130, max(0.048, rawMedianRate))

        var out: [LyricLine] = []
        out.reserveCapacity(lines.count)

        for idx in 0..<lines.count {
            let line = lines[idx]
            let nextTime = (idx + 1 < lines.count) ? lines[idx + 1].time : (line.time + 4.5)
            let gap = max(0.6, nextTime - line.time)

            // Main phrase window & natural breath gap before next line
            let wu = weightedUnits(line.mainText)
            let speechEst = line.mainText.isEmpty ? 0.0 : max(0.65, wu.units * trackSecPerUnit)
            let breathMargin = gap >= 4.0 ? min(1.25, gap * 0.28) : min(0.38, max(0.14, gap * 0.12))
            let maxWindow = max(0.50, gap - breathMargin)
            let targetSpan = gap > 3.6
                ? min(maxWindow, max(speechEst, 1.40))
                : min(maxWindow, max(speechEst * 0.96, gap * 0.64))
            let computedMainEnd = line.endTime.map { min(maxWindow + line.time, max(line.time + 0.5, $0)) } ?? (line.time + targetSpan)
            let finalMainWords = !line.words.isEmpty
                ? line.words
                : buildWeightedWords(text: line.mainText, start: line.time, duration: max(0.5, computedMainEnd - line.time))

            // Independent Backing Vocal window & word timings
            var finalBackStart = line.backingTime
            var finalBackEnd = line.backingEndTime
            var finalBackWords = line.backingWords

            if let bg = line.backingText, !bg.isEmpty {
                let bgUnits = weightedUnits(bg).units
                let unitRate = min(0.115, max(0.055, trackSecPerUnit * 1.05))
                let estBackDur = max(0.60, min(gap * 0.78, bgUnits * unitRate))
                if finalBackStart == nil {
                    if line.backingIsSuffix && !line.mainText.isEmpty {
                        // Call-and-response / echo: enter after lead peaks while leaving room to finish
                        let anchor = line.time + min(gap * 0.50, max(0.55, (computedMainEnd - line.time) * 0.58))
                        finalBackStart = min(anchor, max(line.time + 0.35, nextTime - estBackDur - 0.08))
                    } else {
                        // Unison / chorus backing: lock directly to lead vocal onset
                        finalBackStart = line.time
                    }
                }
                let bs = finalBackStart ?? line.time
                if finalBackEnd == nil {
                    finalBackEnd = min(nextTime - 0.05, bs + estBackDur)
                }
                if finalBackWords.isEmpty {
                    let be = max(bs + 0.35, finalBackEnd ?? (bs + estBackDur))
                    finalBackWords = buildWeightedWords(text: bg, start: bs, duration: be - bs)
                }
            }

            out.append(LyricLine(
                time: line.time,
                endTime: computedMainEnd,
                backingTime: finalBackStart,
                backingEndTime: finalBackEnd,
                mainText: line.mainText,
                backingText: line.backingText,
                backingIsSuffix: line.backingIsSuffix,
                words: finalMainWords,
                backingWords: finalBackWords
            ))
        }
        return out
    }

    private static func buildWeightedWords(text: String, start: TimeInterval, duration: TimeInterval) -> [LyricWord] {
        guard !text.isEmpty else { return [] }
        let tokens = tokenizeWordTimingText(text)
        guard !tokens.isEmpty else { return [] }

        let weights: [Double] = tokens.enumerated().map { idx, tok in
            let lower = tok.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
            let alpha = tok.unicodeScalars.filter { $0.properties.isAlphabetic || ($0.isASCII && $0.value >= 48) }.count
            let vowelCount = tok.unicodeScalars.filter { "aeiouyAEIOUY".unicodeScalars.contains($0) }.count
            let isFunctionWord = ["the", "a", "an", "to", "in", "on", "of", "and", "di", "ke", "yang", "dan", "ni", "no", "wa", "ga", "o", "e"].contains(lower)
            let paceMult = isFunctionWord ? 0.74 : (idx + 1 == tokens.count ? 1.25 : 1.0)
            let base = Double(alpha) + Double(vowelCount) * 0.22
            return max(1.0, base * paceMult)
        }
        // Reserve real inter-clause breath pauses after commas/semicolons so karaoke rests gently during singer breaths
        let pauseSlots = tokens.enumerated().map { idx, tok -> Double in
            guard idx + 1 < tokens.count else { return 0.0 }
            if tok.contains(",") || tok.contains(";") || tok.contains("、") || tok.contains("...") {
                return min(0.24, duration * 0.12)
            }
            return 0.0
        }
        let totalPauses = pauseSlots.reduce(0, +)
        let activeSingDuration = max(0.35, duration - totalPauses)
        let totalWeight = max(1.0, weights.reduce(0, +))

        var cursor = start
        var wordTimings: [LyricWord] = []
        for (wIdx, tok) in tokens.enumerated() {
            let dur = max(0.08, (weights[wIdx] / totalWeight) * activeSingDuration)
            wordTimings.append(LyricWord(time: cursor, duration: dur, text: tok))
            cursor += dur + pauseSlots[wIdx]
        }
        return wordTimings
    }

    private static func isCJKCodePoint(_ value: UInt32) -> Bool {
        (0x3040...0x30FF).contains(value) ||
            (0x3400...0x4DBF).contains(value) ||
            (0x4E00...0x9FFF).contains(value) ||
            (0xF900...0xFAFF).contains(value) ||
            (0xAC00...0xD7A3).contains(value) ||
            (0x1100...0x11FF).contains(value) ||
            (0x20000...0x323AF).contains(value)
    }

    private static func tokenizeWordTimingText(_ text: String) -> [String] {
        let whitespace = CharacterSet.whitespacesAndNewlines
        let punctuationAndSymbols = CharacterSet.punctuationCharacters.union(.symbols)
        var tokens: [String] = []
        var current = ""

        func flushCurrent() {
            guard !current.isEmpty else { return }
            tokens.append(current)
            current = ""
        }

        for character in text {
            let scalars = character.unicodeScalars
            if scalars.allSatisfy({ whitespace.contains($0) }) {
                flushCurrent()
                if !tokens.isEmpty { tokens[tokens.count - 1].append(character) }
                continue
            }
            if let first = scalars.first, Self.isCJKCodePoint(first.value) {
                flushCurrent()
                tokens.append(String(character))
                continue
            }
            if current.isEmpty,
               !tokens.isEmpty,
               scalars.allSatisfy({ punctuationAndSymbols.contains($0) }),
               tokens[tokens.count - 1].unicodeScalars.contains(where: { Self.isCJKCodePoint($0.value) }) {
                tokens[tokens.count - 1].append(character)
                continue
            }
            current.append(character)
        }
        flushCurrent()
        return tokens
    }

    static func distributePlainLyrics(_ plain: String, duration: TimeInterval) -> [LyricLine] {
        let lines = plain.components(separatedBy: .newlines)
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.isEmpty }
        guard !lines.isEmpty else { return [] }
        let step = duration / Double(lines.count)
        return lines.enumerated().map { idx, text in
            let split = splitMainAndBacking(text)
            return LyricLine(time: Double(idx) * step, mainText: split.main, backingText: split.backing)
        }
    }
}
