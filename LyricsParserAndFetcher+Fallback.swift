import Foundation

extension LyricsParserAndFetcher {
    // MARK: - Tier 2B & 3: iTunes + Deezer Canonical Track Resolver + Lyrics.ovh Fallback

    func recoverViaCanonicalMetadataAndPlainFallback(
        token: UUID,
        candidates: [(track: String, artist: String)],
        rawTitle: String,
        expectedTitle: String,
        expectedArtist: String,
        targetDuration: TimeInterval,
        existingEstimated: RankedCandidate?,
        completion: @escaping (RankedCandidate?) -> Void
    ) {
        let searchTerm = [expectedTitle, expectedArtist].filter { !$0.isEmpty }.joined(separator: " ")
        guard !searchTerm.isEmpty,
              let termEnc = searchTerm.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed),
              let itunesURL = URL(string: "https://itunes.apple.com/search?term=\(termEnc)&media=music&entity=song&limit=4") else {
            tryLyricsOVH(token: token, candidates: candidates, targetDuration: targetDuration) { ovh in
                completion(existingEstimated ?? ovh)
            }
            return
        }
        let deezerURL = URL(string: "https://api.deezer.com/search?q=\(termEnc)&limit=4")

        let metaGroup = DispatchGroup()
        let mLock = NSLock()
        var metaHits: [(track: String, artist: String, score: Double)] = []

        metaGroup.enter()
        startManagedTask(url: itunesURL, token: token) { [weak self] data, _, _ in
            defer { metaGroup.leave() }
            guard let self = self,
                  let data = data,
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let results = root["results"] as? [[String: Any]] else { return }
            var local: [(track: String, artist: String, score: Double)] = []
            for item in results {
                let tn = self.cleanTitle((item["trackName"] as? String) ?? "")
                let an = self.cleanArtist((item["artistName"] as? String) ?? "")
                guard !tn.isEmpty, !an.isEmpty else { continue }
                let dur = (item["trackTimeMillis"] as? Double ?? 0) / 1000.0
                let sc = Self.scoreCandidate(
                    trackName: tn, artistName: an,
                    rawInputTitle: rawTitle, expectedTitle: expectedTitle, expectedArtist: expectedArtist,
                    refDuration: dur, targetDuration: targetDuration, hasSynced: true, hasWordTimings: false
                )
                local.append((tn, an, sc))
            }
            mLock.lock()
            metaHits.append(contentsOf: local)
            mLock.unlock()
        }

        if let deezerURL = deezerURL {
            metaGroup.enter()
            startManagedTask(url: deezerURL, token: token) { [weak self] data, _, _ in
                defer { metaGroup.leave() }
                guard let self = self,
                      let data = data,
                      let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                      let results = root["data"] as? [[String: Any]] else { return }
                var local: [(track: String, artist: String, score: Double)] = []
                for item in results {
                    let tn = self.cleanTitle((item["title"] as? String) ?? "")
                    let an = self.cleanArtist(((item["artist"] as? [String: Any])?["name"] as? String) ?? "")
                    guard !tn.isEmpty, !an.isEmpty else { continue }
                    let dur = item["duration"] as? Double ?? 0
                    let sc = Self.scoreCandidate(
                        trackName: tn, artistName: an,
                        rawInputTitle: rawTitle, expectedTitle: expectedTitle, expectedArtist: expectedArtist,
                        refDuration: dur, targetDuration: targetDuration, hasSynced: true, hasWordTimings: false
                    )
                    local.append((tn, an, sc))
                }
                mLock.lock()
                metaHits.append(contentsOf: local)
                mLock.unlock()
            }
        }

        metaGroup.notify(queue: DispatchQueue.global(qos: .userInitiated)) { [weak self] in
            guard let self = self, self.isTokenCurrent(token) else { return }
            mLock.lock()
            let sortedHits = metaHits.sorted { $0.score > $1.score }
            mLock.unlock()

            var seen = Set<String>()
            var repairedPairs: [(track: String, artist: String)] = []
            for h in sortedHits {
                let k = "\(h.track.lowercased())|\(h.artist.lowercased())"
                if seen.insert(k).inserted {
                    repairedPairs.append((h.track, h.artist))
                    if repairedPairs.count >= 3 { break }
                }
            }

            guard let canonical = repairedPairs.first else {
                self.tryLyricsOVH(token: token, candidates: candidates, targetDuration: targetDuration) { ovh in
                    completion(existingEstimated ?? ovh)
                }
                return
            }

            let secondGroup = DispatchGroup()
            let rLock = NSLock()
            var recoveredPool: [RankedCandidate] = []
            let ingestRecovered: ([RankedCandidate]) -> Void = { batch in
                rLock.lock()
                recoveredPool.append(contentsOf: batch)
                rLock.unlock()
            }

            secondGroup.enter()
            self.fetchLRCLIBCandidates(
                token: token,
                candidates: repairedPairs,
                album: "",
                rawTitle: rawTitle,
                expectedTitle: canonical.track,
                expectedArtist: canonical.artist,
                targetDuration: targetDuration,
                onBatch: ingestRecovered,
                completion: { secondGroup.leave() }
            )

            secondGroup.enter()
            self.fetchKugouCandidates(
                token: token,
                candidates: repairedPairs,
                rawTitle: rawTitle,
                expectedTitle: canonical.track,
                expectedArtist: canonical.artist,
                targetDuration: targetDuration,
                onBatch: ingestRecovered,
                completion: { secondGroup.leave() }
            )

            secondGroup.enter()
            self.fetchKuwoCandidates(
                token: token,
                candidates: repairedPairs,
                rawTitle: rawTitle,
                expectedTitle: canonical.track,
                expectedArtist: canonical.artist,
                targetDuration: targetDuration,
                onBatch: ingestRecovered,
                completion: { secondGroup.leave() }
            )

            secondGroup.notify(queue: DispatchQueue.global(qos: .userInitiated)) {
                guard self.isTokenCurrent(token) else { return }
                rLock.lock()
                let syncedHit = recoveredPool.filter { !$0.isEstimated && $0.matchScore >= 65.0 }.max(by: { $0.matchScore < $1.matchScore })
                let estHit = recoveredPool.filter { $0.matchScore >= 15.0 }.max(by: { $0.matchScore < $1.matchScore })
                rLock.unlock()

                if let best = syncedHit {
                    completion(best)
                    return
                }
                self.tryLyricsOVH(token: token, candidates: repairedPairs + candidates, targetDuration: targetDuration) { ovh in
                    completion(estHit ?? existingEstimated ?? ovh)
                }
            }
        }
    }

    func tryLyricsOVH(
        token: UUID,
        candidates: [(track: String, artist: String)],
        targetDuration: TimeInterval,
        completion: @escaping (RankedCandidate?) -> Void
    ) {
        guard let cand = candidates.first(where: { !$0.artist.isEmpty }),
              let aEnc = cand.artist.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let tEnc = cand.track.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
              let url = URL(string: "https://api.lyrics.ovh/v1/\(aEnc)/\(tEnc)") else {
            completion(nil)
            return
        }

        startManagedTask(url: url, token: token) { data, _, _ in
            guard let data = data,
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let plain = root["lyrics"] as? String, !plain.isEmpty else {
                completion(nil)
                return
            }
            let est = Self.distributePlainLyrics(plain, duration: max(60, targetDuration))
            completion(RankedCandidate(
                lines: est,
                sourceName: "Lyrics.ovh (Estimasi)",
                isEstimated: true,
                hasWordTimings: false,
                referenceDuration: targetDuration,
                matchScore: 20.0
            ))
        }
    }
}
