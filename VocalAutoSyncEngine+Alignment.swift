import Foundation
import CoreAudio
import Accelerate
import Darwin
import os.lock

extension VocalAutoSyncEngine {
    func recordAndAlign(mediaElapsed: TimeInterval, lyrics: [LyricLine], isEstimated: Bool) {
        if !isTapActive {
            startIfNeeded()
        }
        guard isTapActive, !isEstimated, !lyrics.isEmpty else { return }

        // Guarantee monotonic ascending order for binary-search helpers
        let sortedLyrics = zip(lyrics, lyrics.dropFirst()).allSatisfy({ $0.0.time <= $0.1.time })
            ? lyrics
            : lyrics.sorted { $0.time < $1.time }

        let metrics = readLatestMetricsLockFree()
        let energy = metrics.vocal
        let bgEnergy = metrics.backing
        let now = Date()

        os_unfair_lock_lock(&lock)
        // Detect manual seek / scrub / chapter jump and flush stale audio history
        if lastSampleElapsed >= 0 && (mediaElapsed < lastSampleElapsed - 0.35 || mediaElapsed - lastSampleElapsed > 1.8) {
            samplesBuffer.removeAll(keepingCapacity: true)
            candidateHistory.removeAll()
            backingCandidateHistory.removeAll()
            isWaitingForLock = true
            statusDescription = L10n.tr("sync.realigning")
        }
        lastSampleElapsed = mediaElapsed

        if let prev = samplesBuffer.last, abs(mediaElapsed - prev.mediaElapsed) < 0.08 {
            if energy > prev.energy || bgEnergy > prev.backingEnergy {
                samplesBuffer[samplesBuffer.count - 1] = VocalEnergySample(
                    mediaElapsed: mediaElapsed,
                    energy: max(prev.energy, energy),
                    backingEnergy: max(prev.backingEnergy, bgEnergy)
                )
            }
        } else {
            samplesBuffer.append(VocalEnergySample(mediaElapsed: mediaElapsed, energy: energy, backingEnergy: bgEnergy))
            if samplesBuffer.count > 320 {
                samplesBuffer.removeFirst(samplesBuffer.count - 320)
            }
        }
        let snapshot = samplesBuffer
        let evalElapsed = now.timeIntervalSince(lastEvalTime)
        if evalElapsed < 0.35 {
            os_unfair_lock_unlock(&lock)
            return
        }
        lastEvalTime = now
        os_unfair_lock_unlock(&lock)

        estimateRealtimeBPM(nowSec: CFAbsoluteTimeGetCurrent())

        if syncMode == .manual {
            statusDescription = L10n.tr("sync.manualFixed")
            return
        }

        guard snapshot.count >= 18 else {
            let pct = Int((Double(snapshot.count) / 18.0) * 100.0)
            isWaitingForLock = true
            statusDescription = L10n.tr("sync.calibrating", pct)
            return
        }

        let sortedEnergies = snapshot.map { $0.energy }.sorted()
        let p20 = sortedEnergies[(sortedEnergies.count * 20) / 100]
        let p85 = sortedEnergies[(sortedEnergies.count * 85) / 100]
        let peakVal = max(p85, p20 + 1e-5)

        os_unfair_lock_lock(&lock)
        adaptiveFloor = p20
        adaptivePeak = peakVal
        os_unfair_lock_unlock(&lock)
        ioAdaptiveFloorPtr.pointee = p20
        ioAdaptivePeakPtr.pointee = peakVal
        OSMemoryBarrier()

        guard p85 > 1e-6, p85 > p20 * 1.45 else {
            statusDescription = L10n.tr("sync.waitingVocal")
            return
        }

        let minWindowT = snapshot.first?.mediaElapsed ?? 0
        let maxWindowT = snapshot.last?.mediaElapsed ?? 0
        let hasActiveLyricRegion = sortedLyrics.contains { $0.time >= (minWindowT - 6.0) && $0.time <= (maxWindowT + 6.0) }
        guard hasActiveLyricRegion else {
            statusDescription = L10n.tr("sync.waitingLyrics")
            return
        }

        let range = max(1e-6, p85 - p20)
        let normEnergy: [Double] = snapshot.map {
            let v = ($0.energy - p20) / range
            return min(1.0, max(0.0, Double(v)))
        }

        var risingOnsets: [(idx: Int, strength: Double)] = []
        for i in 2..<normEnergy.count {
            let rise = normEnergy[i] - min(normEnergy[i - 1], normEnergy[i - 2])
            if rise >= 0.24 && normEnergy[i] >= 0.35 {
                risingOnsets.append((i, min(1.0, rise)))
            }
        }

        let sampleStride = max(1, snapshot.count / 160)
        var sampled: [VocalEnergySample] = []
        var sampledNorm: [Double] = []
        sampled.reserveCapacity(snapshot.count / sampleStride + 1)
        sampledNorm.reserveCapacity(snapshot.count / sampleStride + 1)
        for i in stride(from: 0, to: snapshot.count, by: sampleStride) {
            sampled.append(snapshot[i])
            sampledNorm.append(normEnergy[i])
        }

        func lineIndex(atOrBefore t: TimeInterval) -> Int? {
            var low = 0
            var high = sortedLyrics.count - 1
            var found: Int?
            while low <= high {
                let mid = (low + high) / 2
                if sortedLyrics[mid].time <= t {
                    found = mid
                    low = mid + 1
                } else {
                    high = mid - 1
                }
            }
            return found
        }

        func distanceToNearestLine(_ t: TimeInterval) -> TimeInterval {
            var low = 0
            var high = sortedLyrics.count
            while low < high {
                let mid = (low + high) / 2
                if sortedLyrics[mid].time < t {
                    low = mid + 1
                } else {
                    high = mid
                }
            }
            var best = TimeInterval.greatestFiniteMagnitude
            if low < sortedLyrics.count { best = abs(sortedLyrics[low].time - t) }
            if low > 0 { best = min(best, abs(sortedLyrics[low - 1].time - t)) }
            return best
        }

        func expectedVocalScore(at t: TimeInterval) -> Double {
            guard let idx = lineIndex(atOrBefore: t) else {
                if let first = sortedLyrics.first, t < first.time - 0.5 { return -0.35 }
                return 0.0
            }
            let cur = sortedLyrics[idx]
            let nextT = (idx + 1 < sortedLyrics.count) ? sortedLyrics[idx + 1].time : (cur.time + 5.0)
            let gap = nextT - cur.time
            let pos = t - cur.time

            if gap > 5.0 && pos > 3.5 {
                return -0.45
            }
            let knownPhraseEnd = cur.endTime ?? (cur.time + min(2.4, max(0.9, gap * 0.72)))
            if t <= knownPhraseEnd {
                return 1.0
            }
            return 0.20
        }

        func scoreOffset(_ delta: TimeInterval) -> Double {
            var corr = 0.0
            for (i, sample) in sampled.enumerated() {
                let exp = expectedVocalScore(at: sample.mediaElapsed + delta)
                corr += (sampledNorm[i] - 0.40) * exp
            }
            let normalizedCorr = (corr / Double(sampled.count)) * 12.0

            var onsetMatch = 0.0
            for onset in risingOnsets {
                let t = snapshot[onset.idx].mediaElapsed + delta
                let bestDist = distanceToNearestLine(t)
                if bestDist <= 0.45 {
                    let weight = 1.0 - (bestDist / 0.45)
                    onsetMatch += weight * onset.strength * 2.2
                }
            }
            let normalizedOnset = risingOnsets.isEmpty ? 0.0 : (onsetMatch / Double(max(4, risingOnsets.count))) * 6.0

            let regZero = abs(delta) * 0.025
            let regPrev = abs(delta - lastAutoOffset) * 0.020
            return normalizedCorr + normalizedOnset - regZero - regPrev
        }

        let currentOffsetScore = scoreOffset(lastAutoOffset)
        let zeroScore = scoreOffset(0.0)
        var bestDelta = lastAutoOffset
        var bestScore = currentOffsetScore

        for step in -80...80 {
            let candidate = Double(step) * 0.15
            let s = scoreOffset(candidate)
            if s > bestScore {
                bestScore = s
                bestDelta = candidate
            }
        }

        let quantized = (bestDelta * 10.0).rounded() / 10.0
        let baseline = max(zeroScore, currentOffsetScore)
        let clarityRatio = Double((p85 - p20) / max(1e-5, p85))
        let isDenseChorus = clarityRatio < 0.36 || risingOnsets.count > 12

        let minImprovement: Double
        let maxStepCap: Double
        let requiredConsensus: Int
        switch syncMode {
        case .strictCrowded:
            minImprovement = 0.85
            maxStepCap = 0.25
            requiredConsensus = 3
        case .balanced:
            minImprovement = isDenseChorus ? 0.78 : 0.45
            maxStepCap = isDenseChorus ? 0.30 : 0.70
            requiredConsensus = isDenseChorus ? 3 : 2
        case .fastLock:
            minImprovement = 0.30
            maxStepCap = 1.20
            requiredConsensus = 2
        case .manual:
            minImprovement = 999.0
            maxStepCap = 0.0
            requiredConsensus = 99
        }

        os_unfair_lock_lock(&lock)
        if bestScore - baseline >= minImprovement {
            candidateHistory.append(quantized)
        } else {
            candidateHistory.append(lastAutoOffset)
        }
        if candidateHistory.count > 4 {
            candidateHistory.removeFirst(candidateHistory.count - 4)
        }
        let recent = candidateHistory
        os_unfair_lock_unlock(&lock)

        let targetDelta: Double
        if recent.count >= requiredConsensus {
            let close = recent.filter { abs($0 - quantized) <= 0.40 }
            if close.count >= requiredConsensus && bestScore - zeroScore >= minImprovement {
                targetDelta = close.reduce(0, +) / Double(close.count)
            } else {
                targetDelta = lastAutoOffset
            }
        } else {
            targetDelta = lastAutoOffset
        }

        let diff = targetDelta - lastAutoOffset
        var steppedDelta: Double
        if abs(diff) <= 0.04 {
            steppedDelta = lastAutoOffset
        } else if abs(diff) > 2.0 && recent.count >= requiredConsensus && !isDenseChorus && syncMode != .strictCrowded {
            steppedDelta = (targetDelta * 25.0).rounded() / 25.0
        } else {
            let clampStep = max(-maxStepCap, min(maxStepCap, diff))
            steppedDelta = ((lastAutoOffset + clampStep) * 25.0).rounded() / 25.0
        }

        // High-precision 40ms sub-second micro-phase refinement around settled offset
        if !risingOnsets.isEmpty {
            var bestFineDelta = steppedDelta
            var bestFineScore = -Double.greatestFiniteMagnitude
            for fineStep in -14...14 {
                let fine = steppedDelta + Double(fineStep) * 0.04
                let s = scoreOffset(fine) - abs(fine - steppedDelta) * 0.04
                if s > bestFineScore {
                    bestFineScore = s
                    bestFineDelta = fine
                }
            }
            let baseFineScore = scoreOffset(steppedDelta)
            if bestFineScore - baseFineScore >= 0.12 {
                let pull = max(-0.12, min(0.12, bestFineDelta - steppedDelta))
                steppedDelta = ((steppedDelta + pull) * 25.0).rounded() / 25.0
            }
        }

        let clarityPct = Int(min(100, max(10, ((p85 - p20) / max(1e-5, p85)) * 100)))

        // Secondary alignment pass: stereo Side-channel (L-R) backing vocal offset per song
        var steppedBackingDelta = lastBackingOffset
        let backingSorted = snapshot.map { $0.backingEnergy }.sorted()
        let bgP20 = backingSorted[(backingSorted.count * 20) / 100]
        let bgP85 = backingSorted[(backingSorted.count * 85) / 100]
        os_unfair_lock_lock(&lock)
        backingFloor = bgP20
        backingPeak = max(bgP85, bgP20 + 1e-5)
        os_unfair_lock_unlock(&lock)

        let minT = snapshot.first?.mediaElapsed ?? 0
        let maxT = snapshot.last?.mediaElapsed ?? 0
        let activeBackingLines = sortedLyrics.filter {
            !($0.backingText ?? "").isEmpty
                && $0.time >= (minT - 4.0)
                && $0.time <= (maxT + 4.0)
        }

        let bgClarity = Double((bgP85 - bgP20) / max(1e-5, bgP85))
        if bgP85 > 1e-6, bgP85 > bgP20 * 1.45, activeBackingLines.count >= 2, (bgClarity >= 0.30 || !isDenseChorus) {
            let bgRange = max(1e-6, bgP85 - bgP20)
            let normBG: [Double] = sampled.map {
                min(1.0, max(0.0, Double(($0.backingEnergy - bgP20) / bgRange)))
            }

            func scoreBackingDelta(_ bgShift: TimeInterval) -> Double {
                var corr = 0.0
                for (i, sample) in sampled.enumerated() {
                    let t = sample.mediaElapsed + steppedDelta - bgShift
                    var expectedBG = -0.25
                    for line in activeBackingLines {
                        let start = line.backingTime ?? line.time
                        let end = line.backingEndTime ?? (start + 1.8)
                        if t >= start && t <= end {
                            expectedBG = 1.0
                            break
                        }
                    }
                    corr += (normBG[i] - 0.42) * expectedBG
                }
                return (corr / Double(max(1, sampled.count))) * 10.0 - abs(bgShift) * 0.10
            }

            let bgZero = scoreBackingDelta(0.0)
            let bgCur = scoreBackingDelta(lastBackingOffset)
            var bestBGDelta = lastBackingOffset
            var bestBGScore = bgCur

            for bgStep in -11...11 {
                let cand = Double(bgStep) * 0.15
                let s = scoreBackingDelta(cand)
                if s > bestBGScore {
                    bestBGScore = s
                    bestBGDelta = cand
                }
            }

            let qBG = (bestBGDelta * 10.0).rounded() / 10.0
            os_unfair_lock_lock(&lock)
            if bestBGScore - max(bgZero, bgCur) >= 0.40 {
                backingCandidateHistory.append(qBG)
            } else {
                backingCandidateHistory.append(lastBackingOffset)
            }
            if backingCandidateHistory.count > 4 {
                backingCandidateHistory.removeFirst(backingCandidateHistory.count - 4)
            }
            let recentBG = backingCandidateHistory
            os_unfair_lock_unlock(&lock)

            if recentBG.count >= 2 {
                let close = recentBG.filter { abs($0 - qBG) <= 0.45 }
                if close.count >= 2 && bestBGScore - bgZero >= 0.45 {
                    let targetBG = close.reduce(0, +) / Double(close.count)
                    let diffBG = targetBG - lastBackingOffset
                    if abs(diffBG) > 0.10 {
                        let stepBG = max(-0.6, min(0.6, diffBG))
                        steppedBackingDelta = ((lastBackingOffset + stepBG) * 10.0).rounded() / 10.0
                    }
                }
            }
        }

        let leadChanged = abs(steppedDelta - lastAutoOffset) >= 0.05
        let bgChanged = abs(steppedBackingDelta - lastBackingOffset) >= 0.10
        if leadChanged || bgChanged || isWaitingForLock {
            isWaitingForLock = false
            lastAutoOffset = steppedDelta
            lastBackingOffset = steppedBackingDelta
            let bpmNow = Int(currentBPM().rounded())
            let bpmTag = bpmNow >= 55 ? "BPM \(bpmNow) | " : ""
            let msg = (abs(steppedDelta) < 0.05 && abs(steppedBackingDelta) < 0.10)
                ? L10n.tr("sync.balancedZero", bpmTag, clarityPct)
                : String(format: "%@Sync: Lead %+.2fs | BG %+.2fs (%d%%)", bpmTag, steppedDelta, steppedBackingDelta, clarityPct)
            statusDescription = msg
            onAutoOffsetUpdated?(steppedDelta, steppedBackingDelta, msg)
        }
    }

    func estimateRealtimeBPM(nowSec: Double) {
        // Drain SPSC lock-free ring buffer without blocking CoreAudio IOProc
        let w = beatWriteSeqPtr.pointee
        var r = beatReadSeqPtr.pointee
        OSMemoryBarrier()
        let curResetGen = resetGenPtr.pointee

        var drained: [(t: Double, f: Float)] = []
        while r != w {
            let idx = Int(r & Self.beatRingMask)
            if beatEpochs[idx] == curResetGen {
                drained.append((beatTimestamps[idx], beatFluxValues[idx]))
            }
            r = r &+ 1
        }
        OSMemoryBarrier()
        beatReadSeqPtr.pointee = r

        os_unfair_lock_lock(&lock)
        if !drained.isEmpty {
            bpmPoints.append(contentsOf: drained)
        }
        bpmPoints.removeAll { nowSec - $0.t > 5.5 }
        let points = bpmPoints
        os_unfair_lock_unlock(&lock)

        guard points.count >= 80, let firstT = points.first?.t else { return }
        let span = nowSec - firstT
        guard span >= 2.8 else { return }

        let gridRate = 50.0
        let gridCount = Int(span * gridRate)
        guard gridCount >= 140 else { return }
        var grid = [Double](repeating: 0, count: gridCount)
        for p in points {
            let bin = Int((p.t - firstT) * gridRate)
            if bin >= 0 && bin < gridCount {
                grid[bin] = max(grid[bin], Double(p.f))
            }
        }

        let mean = grid.reduce(0, +) / Double(gridCount)
        let maxV = grid.max() ?? 0
        guard maxV > 1e-5 else { return }
        for i in 0..<gridCount { grid[i] -= mean }

        var bestLag = 26
        var bestScore = -Double.greatestFiniteMagnitude
        for lag in 17...48 {
            var corr = 0.0
            let limit = gridCount - lag
            if limit <= 10 { continue }
            for i in 0..<limit {
                corr += grid[i] * grid[i + lag]
            }
            let bpm = (60.0 * gridRate) / Double(lag)
            let prior = 1.0 - min(0.32, abs(bpm - 116.0) / 220.0)
            let score = (corr / Double(limit)) * prior
            if score > bestScore {
                bestScore = score
                bestLag = lag
            }
        }

        let candidateBPM = (60.0 * gridRate) / Double(bestLag)
        os_unfair_lock_lock(&lock)
        bpmHistory.append(candidateBPM)
        if bpmHistory.count > 6 { bpmHistory.removeFirst(bpmHistory.count - 6) }
        let sortedBPM = bpmHistory.sorted()
        let medianBPM = sortedBPM[sortedBPM.count / 2]
        detectedBPM = detectedBPM == 0 ? medianBPM : (detectedBPM * 0.72 + medianBPM * 0.28)
        os_unfair_lock_unlock(&lock)
    }
}
