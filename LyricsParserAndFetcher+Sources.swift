import Foundation

extension LyricsParserAndFetcher {
    // MARK: - Tier 1: LRCLIB (Exact /get + Field /search + Full-Text ?q=)

    func decodeLRCLIBItem(
        _ item: [String: Any],
        fallbackTrack: String,
        fallbackArtist: String,
        rawTitle: String,
        expectedTitle: String,
        expectedArtist: String,
        targetDuration: TimeInterval
    ) -> RankedCandidate? {
        let refDur = (item["duration"] as? Double) ?? targetDuration
        let trName = (item["trackName"] as? String) ?? fallbackTrack
        let arName = (item["artistName"] as? String) ?? fallbackArtist
        if let synced = item["syncedLyrics"] as? String, !synced.isEmpty {
            let parsed = Self.parseLRCWithMeta(synced)
            guard !parsed.lines.isEmpty else { return nil }
            let sc = Self.scoreCandidate(
                trackName: trName, artistName: arName,
                rawInputTitle: rawTitle,
                expectedTitle: expectedTitle, expectedArtist: expectedArtist,
                refDuration: refDur, targetDuration: targetDuration,
                hasSynced: true, hasWordTimings: parsed.hasWordTimings,
                parsedLines: parsed.lines
            )
            return RankedCandidate(
                lines: parsed.lines,
                sourceName: parsed.hasWordTimings ? "LRCLIB (Kata)" : "LRCLIB",
                isEstimated: false,
                hasWordTimings: parsed.hasWordTimings,
                referenceDuration: refDur,
                matchScore: sc
            )
        } else if let plain = item["plainLyrics"] as? String, !plain.isEmpty {
            let est = Self.distributePlainLyrics(plain, duration: max(60, refDur))
            let sc = Self.scoreCandidate(
                trackName: trName, artistName: arName,
                rawInputTitle: rawTitle,
                expectedTitle: expectedTitle, expectedArtist: expectedArtist,
                refDuration: refDur, targetDuration: targetDuration,
                hasSynced: false, hasWordTimings: false
            )
            return RankedCandidate(
                lines: est,
                sourceName: "LRCLIB (Estimasi)",
                isEstimated: true,
                hasWordTimings: false,
                referenceDuration: refDur,
                matchScore: sc
            )
        }
        return nil
    }

    func fetchLRCLIBCandidates(
        token: UUID,
        candidates: [(track: String, artist: String)],
        album: String,
        rawTitle: String,
        expectedTitle: String,
        expectedArtist: String,
        targetDuration: TimeInterval,
        onBatch: @escaping ([RankedCandidate]) -> Void,
        completion: @escaping () -> Void
    ) {
        let localGroup = DispatchGroup()

        if let first = candidates.first,
           !first.artist.isEmpty,
           let tEnc = first.track.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
           let aEnc = first.artist.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
            let durParam = targetDuration > 15 ? "&duration=\(Int(round(targetDuration)))" : ""
            let cleanAlb = album.trimmingCharacters(in: .whitespacesAndNewlines)
            let albParam = (!cleanAlb.isEmpty ? (cleanAlb.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed).map { "&album_name=\($0)" } ?? "") : "")
            if let url = URL(string: "https://lrclib.net/api/get?track_name=\(tEnc)&artist_name=\(aEnc)\(albParam)\(durParam)") {
                localGroup.enter()
                startManagedTask(url: url, token: token) { [weak self] data, _, _ in
                    defer { localGroup.leave() }
                    guard let self = self, let data = data,
                          let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                          let cand = self.decodeLRCLIBItem(json, fallbackTrack: first.track, fallbackArtist: first.artist, rawTitle: rawTitle, expectedTitle: expectedTitle, expectedArtist: expectedArtist, targetDuration: targetDuration) else { return }
                    onBatch([cand])
                }
            }
        }

        var builtURLs: [URL] = []
        func appendURL(_ url: URL?) {
            guard let url = url, !builtURLs.contains(url) else { return }
            builtURLs.append(url)
        }

        if let first = candidates.first {
            if !first.artist.isEmpty,
               let tEnc = first.track.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
               let aEnc = first.artist.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
                appendURL(URL(string: "https://lrclib.net/api/search?track_name=\(tEnc)&artist_name=\(aEnc)"))
            }
            let combined = first.artist.isEmpty ? first.track : "\(first.track) \(first.artist)"
            if let qEnc = combined.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
                appendURL(URL(string: "https://lrclib.net/api/search?q=\(qEnc)"))
            }
        }

        for cand in candidates.dropFirst().prefix(3) {
            let q = cand.artist.isEmpty ? cand.track : "\(cand.track) \(cand.artist)"
            if let qEnc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) {
                appendURL(URL(string: "https://lrclib.net/api/search?q=\(qEnc)"))
            }
        }

        for url in builtURLs.prefix(4) {
            localGroup.enter()
            startManagedTask(url: url, token: token) { [weak self] data, _, _ in
                defer { localGroup.leave() }
                guard let self = self, let data = data,
                      let arr = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] else { return }
                let items = arr.prefix(10).compactMap {
                    self.decodeLRCLIBItem($0, fallbackTrack: expectedTitle, fallbackArtist: expectedArtist, rawTitle: rawTitle, expectedTitle: expectedTitle, expectedArtist: expectedArtist, targetDuration: targetDuration)
                }
                if !items.isEmpty { onBatch(items) }
            }
        }

        localGroup.notify(queue: DispatchQueue.global(qos: .userInitiated)) {
            completion()
        }
    }

    // MARK: - Tier 2: NetEase Cloud Music (Multi-Candidate YRC Word-Timing + LRC)

    func fetchNetEaseCandidates(
        token: UUID,
        candidates: [(track: String, artist: String)],
        rawTitle: String,
        expectedTitle: String,
        expectedArtist: String,
        targetDuration: TimeInterval,
        onBatch: @escaping ([RankedCandidate]) -> Void,
        completion: @escaping () -> Void
    ) {
        let queries = Array(candidates.prefix(2))
        guard !queries.isEmpty else {
            completion()
            return
        }

        let outerGroup = DispatchGroup()
        let seenLock = NSLock()
        var seenSongIDs = Set<Int>()

        for cand in queries {
            let q = cand.artist.isEmpty ? cand.track : "\(cand.track) \(cand.artist)"
            guard let qEnc = q.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
                  let searchURL = URL(string: "https://music.163.com/api/search/get?s=\(qEnc)&type=1&limit=8") else {
                continue
            }

            outerGroup.enter()
            startManagedTask(url: searchURL, token: token, headers: ["User-Agent": "Mozilla/5.0"]) { [weak self] data, _, _ in
                guard let self = self,
                      let data = data,
                      let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let res = root["result"] as? [String: Any],
                      let songs = res["songs"] as? [[String: Any]], !songs.isEmpty else {
                    outerGroup.leave()
                    return
                }

                let topSongs = songs.sorted { a, b in
                    let durA = (a["duration"] as? Double ?? 0) / 1000.0
                    let durB = (b["duration"] as? Double ?? 0) / 1000.0
                    let nameA = (a["name"] as? String) ?? ""
                    let nameB = (b["name"] as? String) ?? ""
                    let artA = ((a["artists"] as? [[String: Any]])?.first?["name"] as? String) ?? ""
                    let artB = ((b["artists"] as? [[String: Any]])?.first?["name"] as? String) ?? ""
                    let sA = Self.scoreCandidate(trackName: nameA, artistName: artA, rawInputTitle: rawTitle, expectedTitle: expectedTitle, expectedArtist: expectedArtist, refDuration: durA, targetDuration: targetDuration, hasSynced: true, hasWordTimings: false)
                    let sB = Self.scoreCandidate(trackName: nameB, artistName: artB, rawInputTitle: rawTitle, expectedTitle: expectedTitle, expectedArtist: expectedArtist, refDuration: durB, targetDuration: targetDuration, hasSynced: true, hasWordTimings: false)
                    return sA > sB
                }.prefix(3)

                for song in topSongs {
                    guard let songID = song["id"] as? Int else { continue }
                    seenLock.lock()
                    let isNew = seenSongIDs.insert(songID).inserted
                    seenLock.unlock()
                    guard isNew else { continue }

                    let sName = (song["name"] as? String) ?? ""
                    let artistsArr = song["artists"] as? [[String: Any]]
                    let sArtist = (artistsArr?.first?["name"] as? String) ?? ""
                    let sDur = (song["duration"] as? Double ?? 0) / 1000.0
                    let refDur = sDur > 10 ? sDur : targetDuration

                    outerGroup.enter()
                    self.fetchNetEaseLyricPayload(songID: songID, token: token) { yrcStr, lrcStr in
                        defer { outerGroup.leave() }
                        var localItems: [RankedCandidate] = []

                        if let yrc = yrcStr, !yrc.isEmpty {
                            let yrcLines = Self.parseYRC(yrc)
                            if !yrcLines.isEmpty {
                                let sc = Self.scoreCandidate(
                                    trackName: sName, artistName: sArtist,
                                    rawInputTitle: rawTitle,
                                    expectedTitle: expectedTitle, expectedArtist: expectedArtist,
                                    refDuration: refDur, targetDuration: targetDuration,
                                    hasSynced: true, hasWordTimings: true,
                                    parsedLines: yrcLines
                                )
                                localItems.append(RankedCandidate(
                                    lines: yrcLines,
                                    sourceName: "NetEase YRC (Per Kata)",
                                    isEstimated: false,
                                    hasWordTimings: true,
                                    referenceDuration: refDur,
                                    matchScore: sc
                                ))
                            }
                        }

                        if let lrc = lrcStr, !lrc.isEmpty {
                            let parsed = Self.parseLRCWithMeta(lrc)
                            if !parsed.lines.isEmpty {
                                let sc = Self.scoreCandidate(
                                    trackName: sName, artistName: sArtist,
                                    rawInputTitle: rawTitle,
                                    expectedTitle: expectedTitle, expectedArtist: expectedArtist,
                                    refDuration: refDur, targetDuration: targetDuration,
                                    hasSynced: true, hasWordTimings: parsed.hasWordTimings,
                                    parsedLines: parsed.lines
                                )
                                localItems.append(RankedCandidate(
                                    lines: parsed.lines,
                                    sourceName: "NetEase LRC",
                                    isEstimated: false,
                                    hasWordTimings: parsed.hasWordTimings,
                                    referenceDuration: refDur,
                                    matchScore: sc
                                ))
                            }
                        }
                        if !localItems.isEmpty { onBatch(localItems) }
                    }
                }
                outerGroup.leave()
            }
        }

        outerGroup.notify(queue: DispatchQueue.global(qos: .userInitiated)) {
            completion()
        }
    }

    func fetchNetEaseLyricPayload(songID: Int, token: UUID, completion: @escaping (String?, String?) -> Void) {
        guard let url = URL(string: "https://music.163.com/api/song/lyric?os=pc&id=\(songID)&lv=-1&yv=-1") else {
            completion(nil, nil)
            return
        }
        startManagedTask(url: url, token: token, headers: ["User-Agent": "Mozilla/5.0"]) { data, _, _ in
            guard let data = data,
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else {
                completion(nil, nil)
                return
            }
            let yrcStr = (root["yrc"] as? [String: Any])?["lyric"] as? String
            let lrcStr = (root["lrc"] as? [String: Any])?["lyric"] as? String
            completion(yrcStr, lrcStr)
        }
    }
}
