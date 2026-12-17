import Foundation

extension LyricsParserAndFetcher {
    // MARK: - Tier 1C: Kugou Music (Fast Synced LRC for Global / J-Pop / K-Pop / SEA)

    func fetchKugouCandidates(
        token: UUID,
        candidates: [(track: String, artist: String)],
        rawTitle: String,
        expectedTitle: String,
        expectedArtist: String,
        targetDuration: TimeInterval,
        onBatch: @escaping ([RankedCandidate]) -> Void,
        completion: @escaping () -> Void
    ) {
        guard let cand = candidates.first else {
            completion()
            return
        }
        let keyword = cand.artist.isEmpty ? cand.track : "\(cand.artist) - \(cand.track)"
        guard let kEnc = keyword.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let searchURL = URL(string: "https://lyrics.kugou.com/search?ver=1&man=yes&client=pc&keyword=\(kEnc)&duration=\(Int(max(0, targetDuration) * 1000))") else {
            completion()
            return
        }

        let kgGroup = DispatchGroup()
        kgGroup.enter()
        startManagedTask(url: searchURL, token: token, headers: ["User-Agent": "Mozilla/5.0"]) { [weak self] data, _, _ in
            guard let self = self,
                  let data = data,
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let list = root["candidates"] as? [[String: Any]], !list.isEmpty else {
                kgGroup.leave()
                return
            }

            let ranked = list.sorted { a, b in
                let dA = (a["duration"] as? Double ?? 0) / 1000.0
                let dB = (b["duration"] as? Double ?? 0) / 1000.0
                let sA = Self.scoreCandidate(
                    trackName: (a["song"] as? String) ?? "",
                    artistName: (a["singer"] as? String) ?? "",
                    rawInputTitle: rawTitle,
                    expectedTitle: expectedTitle,
                    expectedArtist: expectedArtist,
                    refDuration: dA,
                    targetDuration: targetDuration,
                    hasSynced: true,
                    hasWordTimings: false
                )
                let sB = Self.scoreCandidate(
                    trackName: (b["song"] as? String) ?? "",
                    artistName: (b["singer"] as? String) ?? "",
                    rawInputTitle: rawTitle,
                    expectedTitle: expectedTitle,
                    expectedArtist: expectedArtist,
                    refDuration: dB,
                    targetDuration: targetDuration,
                    hasSynced: true,
                    hasWordTimings: false
                )
                return sA > sB
            }.prefix(2)

            for item in ranked {
                guard let cid = item["id"] as? String,
                      let accessKey = item["accesskey"] as? String,
                      let dlURL = URL(string: "https://lyrics.kugou.com/download?ver=1&client=pc&id=\(cid)&accesskey=\(accessKey)&fmt=lrc&charset=utf8") else {
                    continue
                }
                let sName = (item["song"] as? String) ?? expectedTitle
                let sArtist = (item["singer"] as? String) ?? expectedArtist
                let refDur = ((item["duration"] as? Double) ?? 0) / 1000.0

                kgGroup.enter()
                self.startManagedTask(url: dlURL, token: token, headers: ["User-Agent": "Mozilla/5.0"]) { dData, _, _ in
                    defer { kgGroup.leave() }
                    guard let dData = dData,
                          let dJson = try? JSONSerialization.jsonObject(with: dData) as? [String: Any],
                          let b64 = dJson["content"] as? String,
                          let rawBytes = Data(base64Encoded: b64),
                          var lrc = String(data: rawBytes, encoding: .utf8) else {
                        return
                    }
                    lrc = lrc.replacingOccurrences(of: "\u{FEFF}", with: "")
                    let parsed = Self.parseLRCWithMeta(lrc)
                    guard !parsed.lines.isEmpty else { return }
                    let durVal = refDur > 10 ? refDur : targetDuration
                    let sc = Self.scoreCandidate(
                        trackName: sName,
                        artistName: sArtist,
                        rawInputTitle: rawTitle,
                        expectedTitle: expectedTitle,
                        expectedArtist: expectedArtist,
                        refDuration: durVal,
                        targetDuration: targetDuration,
                        hasSynced: true,
                        hasWordTimings: parsed.hasWordTimings,
                        parsedLines: parsed.lines
                    )
                    onBatch([RankedCandidate(
                        lines: parsed.lines,
                        sourceName: "Kugou LRC",
                        isEstimated: false,
                        hasWordTimings: parsed.hasWordTimings,
                        referenceDuration: durVal,
                        matchScore: sc
                    )])
                }
            }
            kgGroup.leave()
        }

        kgGroup.notify(queue: DispatchQueue.global(qos: .userInitiated)) {
            completion()
        }
    }

    // MARK: - Tier 1D: Kuwo Music (Synced LRC Fallback for Asian / Global Catalogs)

    func fetchKuwoCandidates(
        token: UUID,
        candidates: [(track: String, artist: String)],
        rawTitle: String,
        expectedTitle: String,
        expectedArtist: String,
        targetDuration: TimeInterval,
        onBatch: @escaping ([RankedCandidate]) -> Void,
        completion: @escaping () -> Void
    ) {
        guard let cand = candidates.first else {
            completion()
            return
        }
        let keyword = cand.artist.isEmpty ? cand.track : "\(cand.track) \(cand.artist)"
        guard let kEnc = keyword.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let searchURL = URL(string: "https://search.kuwo.cn/r.s?all=\(kEnc)&ft=music&pn=0&rn=4&rformat=json&encoding=utf8") else {
            completion()
            return
        }

        let kwGroup = DispatchGroup()
        kwGroup.enter()
        startManagedTask(url: searchURL, token: token, headers: ["User-Agent": "Mozilla/5.0"]) { [weak self] data, _, _ in
            guard let self = self,
                  let data = data,
                  let body = String(data: data, encoding: .utf8),
                  !body.isEmpty else {
                kwGroup.leave()
                return
            }

            func firstCapture(_ pattern: String, in text: String) -> String? {
                guard let rx = try? NSRegularExpression(pattern: pattern),
                      let match = rx.firstMatch(in: text, range: NSRange(text.startIndex..., in: text)),
                      let range = Range(match.range(at: 1), in: text) else { return nil }
                return String(text[range])
            }

            let chunks = body.components(separatedBy: "{'")
            var parsedItems: [(rid: String, song: String, artist: String, dur: TimeInterval, preScore: Double)] = []
            for chunk in chunks where chunk.contains("MUSIC_") {
                guard let rid = firstCapture("MUSIC_(\\d+)", in: chunk) else { continue }
                let sName = firstCapture("'SONGNAME':'([^']*)'", in: chunk) ?? expectedTitle
                let sArtist = (firstCapture("'ARTIST':'([^']*)'", in: chunk) ?? expectedArtist)
                    .replacingOccurrences(of: "&", with: ", ")
                let dur = Double(firstCapture("'DURATION':'(\\d+)'", in: chunk) ?? "") ?? 0
                let pre = Self.scoreCandidate(
                    trackName: sName,
                    artistName: sArtist,
                    rawInputTitle: rawTitle,
                    expectedTitle: expectedTitle,
                    expectedArtist: expectedArtist,
                    refDuration: dur,
                    targetDuration: targetDuration,
                    hasSynced: true,
                    hasWordTimings: false
                )
                parsedItems.append((rid, sName, sArtist, dur, pre))
            }

            let topHits = parsedItems.sorted { $0.preScore > $1.preScore }.prefix(2)
            for item in topHits {
                guard let lrcURL = URL(string: "https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=\(item.rid)") else {
                    continue
                }
                kwGroup.enter()
                self.startManagedTask(url: lrcURL, token: token, headers: ["User-Agent": "Mozilla/5.0"]) { lData, _, _ in
                    defer { kwGroup.leave() }
                    guard let lData = lData,
                          let root = try? JSONSerialization.jsonObject(with: lData) as? [String: Any],
                          let dataObj = root["data"] as? [String: Any],
                          let lrcList = dataObj["lrclist"] as? [[String: Any]], !lrcList.isEmpty else {
                        return
                    }

                    var lrcLinesText: [String] = []
                    for (idx, row) in lrcList.enumerated() {
                        let txt = ((row["lineLyric"] as? String) ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                        let timeStr = (row["time"] as? String) ?? ""
                        guard !txt.isEmpty, let tVal = Double(timeStr), tVal >= 0 else { continue }
                        if idx == 0 && (txt.contains("词：") || txt.contains("曲：") || txt.contains(" - ")) {
                            continue
                        }
                        let mins = Int(tVal) / 60
                        let secs = tVal - Double(mins * 60)
                        lrcLinesText.append(String(format: "[%02d:%06.3f]%@", mins, secs, txt))
                    }
                    guard !lrcLinesText.isEmpty else { return }

                    let parsed = Self.parseLRCWithMeta(lrcLinesText.joined(separator: "\n"))
                    guard !parsed.lines.isEmpty else { return }
                    let durVal = item.dur > 10 ? item.dur : targetDuration
                    let sc = Self.scoreCandidate(
                        trackName: item.song,
                        artistName: item.artist,
                        rawInputTitle: rawTitle,
                        expectedTitle: expectedTitle,
                        expectedArtist: expectedArtist,
                        refDuration: durVal,
                        targetDuration: targetDuration,
                        hasSynced: true,
                        hasWordTimings: parsed.hasWordTimings,
                        parsedLines: parsed.lines
                    )
                    onBatch([RankedCandidate(
                        lines: parsed.lines,
                        sourceName: "Kuwo LRC",
                        isEstimated: false,
                        hasWordTimings: parsed.hasWordTimings,
                        referenceDuration: durVal,
                        matchScore: sc
                    )])
                }
            }
            kwGroup.leave()
        }

        kwGroup.notify(queue: DispatchQueue.global(qos: .userInitiated)) {
            completion()
        }
    }
}
