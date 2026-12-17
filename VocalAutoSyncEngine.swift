import Foundation
import CoreAudio
import Accelerate
import Darwin
import os.lock

struct VocalEnergySample {
    let mediaElapsed: TimeInterval
    let energy: Float
    let backingEnergy: Float
}

/// Real-time vocal detector & auto-aligner tapping CoreAudio output (macOS 14.2+)
/// with lock-free vDSP bandpass extraction and SPSC onset flux transfer.
final class VocalAutoSyncEngine {
    static let chunkFrames = 4096
    static let beatRingCapacity = 1024
    static let beatRingMask: Int32 = 1023

    var tapID: AudioObjectID = kAudioObjectUnknown
    var aggregateDeviceID: AudioObjectID = kAudioObjectUnknown
    var ioProcID: AudioDeviceIOProcID?
    var sampleRate: Double = 48000.0
    var isInterleaved: Bool = true
    var isFloat32: Bool = true
    var bitsPerChannel: Int = 32
    var numChannels: Int = 2

    // Dual vDSP biquad filters (300 Hz - 3400 Hz vocal band) for Mid (L+R) and Side (L-R)
    var b0: Float = 0, b1: Float = 0, b2: Float = 0, a1: Float = 0, a2: Float = 0
    var midBiquadSetup: vDSP_biquad_Setup?
    var sideBiquadSetup: vDSP_biquad_Setup?
    let midDelays = UnsafeMutablePointer<Float>.allocate(capacity: 4)
    let sideDelays = UnsafeMutablePointer<Float>.allocate(capacity: 4)

    // Pre-allocated 4096-frame DSP scratch buffers (zero heap allocation in IOProc)
    let scratchLeft = UnsafeMutablePointer<Float>.allocate(capacity: chunkFrames)
    let scratchRight = UnsafeMutablePointer<Float>.allocate(capacity: chunkFrames)
    let scratchMid = UnsafeMutablePointer<Float>.allocate(capacity: chunkFrames)
    let scratchSide = UnsafeMutablePointer<Float>.allocate(capacity: chunkFrames)
    let scratchFilteredMid = UnsafeMutablePointer<Float>.allocate(capacity: chunkFrames)
    let scratchFilteredSide = UnsafeMutablePointer<Float>.allocate(capacity: chunkFrames)

    // Non-RT state lock (never acquired inside CoreAudio IOProc)
    var lock = os_unfair_lock()

    // Lock-free IOProc -> Reader metrics published via SeqLock
    let metricsSeqPtr = UnsafeMutablePointer<Int32>.allocate(capacity: 1)
    var ioPublishedVocalProminence: Float = 0
    var ioPublishedBackingProminence: Float = 0
    var ioPublishedVocalIntonation: Float = 0.45
    var ioPublishedSyllableOnset: Float = 0

    // IOProc-exclusive filter & envelope smoothing state
    var ioVocalProminence: Float = 0
    var ioBackingProminence: Float = 0
    var ioVocalIntonation: Float = 0.45
    var ioSyllableOnset: Float = 0
    var ioPrevProminenceForOnset: Float = 0
    var ioPrevFullRMS: Float = 0
    var ioLastFilteredMid: Float = 0
    var ioLastSeenResetGen: Int32 = 0

    // Lock-free shared thresholds/reset signals (written on non-RT thread, read in IOProc)
    let ioAdaptiveFloorPtr = UnsafeMutablePointer<Float>.allocate(capacity: 1)
    let ioAdaptivePeakPtr = UnsafeMutablePointer<Float>.allocate(capacity: 1)
    let needsFilterResetPtr = UnsafeMutablePointer<Int32>.allocate(capacity: 1)
    let resetGenPtr = UnsafeMutablePointer<Int32>.allocate(capacity: 1)

    // Lock-free SPSC ring buffer for BPM onset flux (IOProc producer -> analysis consumer)
    let beatTimestamps = UnsafeMutablePointer<Double>.allocate(capacity: beatRingCapacity)
    let beatFluxValues = UnsafeMutablePointer<Float>.allocate(capacity: beatRingCapacity)
    let beatEpochs = UnsafeMutablePointer<Int32>.allocate(capacity: beatRingCapacity)
    let beatWriteSeqPtr = UnsafeMutablePointer<Int32>.allocate(capacity: 1)
    let beatReadSeqPtr = UnsafeMutablePointer<Int32>.allocate(capacity: 1)

    // Non-RT analysis & offset smoothing state
    var samplesBuffer: [VocalEnergySample] = []
    var lastSampleElapsed: TimeInterval = -1
    var lastEvalTime: Date = .distantPast
    var lastStartAttemptTime: Date = .distantPast
    var candidateHistory: [Double] = []
    var backingCandidateHistory: [Double] = []
    var lastAutoOffset: TimeInterval = 0
    var lastBackingOffset: TimeInterval = 0
    var lastVocalClarity: Float = 0
    var adaptivePeak: Float = 0.01
    var adaptiveFloor: Float = 0.0005
    var backingPeak: Float = 0.006
    var backingFloor: Float = 0.0002

    var bpmPoints: [(t: Double, f: Float)] = []
    var bpmHistory: [Double] = []
    var detectedBPM: Double = 0

    var isTapActive: Bool = false
    var statusDescription: String = L10n.tr("sync.standby")
    var isWaitingForLock: Bool = true
    var syncMode: VocalSyncMode = .balanced
    var onAutoOffsetUpdated: ((TimeInterval, TimeInterval, String) -> Void)?

    init() {
        midDelays.initialize(repeating: 0, count: 4)
        sideDelays.initialize(repeating: 0, count: 4)
        scratchLeft.initialize(repeating: 0, count: Self.chunkFrames)
        scratchRight.initialize(repeating: 0, count: Self.chunkFrames)
        scratchMid.initialize(repeating: 0, count: Self.chunkFrames)
        scratchSide.initialize(repeating: 0, count: Self.chunkFrames)
        scratchFilteredMid.initialize(repeating: 0, count: Self.chunkFrames)
        scratchFilteredSide.initialize(repeating: 0, count: Self.chunkFrames)
        metricsSeqPtr.initialize(to: 0)
        ioAdaptiveFloorPtr.initialize(to: 0.0005)
        ioAdaptivePeakPtr.initialize(to: 0.01)
        needsFilterResetPtr.initialize(to: 0)
        resetGenPtr.initialize(to: 0)
        beatTimestamps.initialize(repeating: 0, count: Self.beatRingCapacity)
        beatFluxValues.initialize(repeating: 0, count: Self.beatRingCapacity)
        beatEpochs.initialize(repeating: 0, count: Self.beatRingCapacity)
        beatWriteSeqPtr.initialize(to: 0)
        beatReadSeqPtr.initialize(to: 0)
    }

    deinit {
        stop()
        destroyBiquadSetups()
        midDelays.deallocate()
        sideDelays.deallocate()
        scratchLeft.deallocate()
        scratchRight.deallocate()
        scratchMid.deallocate()
        scratchSide.deallocate()
        scratchFilteredMid.deallocate()
        scratchFilteredSide.deallocate()
        metricsSeqPtr.deallocate()
        ioAdaptiveFloorPtr.deallocate()
        ioAdaptivePeakPtr.deallocate()
        needsFilterResetPtr.deallocate()
        resetGenPtr.deallocate()
        beatTimestamps.deallocate()
        beatFluxValues.deallocate()
        beatEpochs.deallocate()
        beatWriteSeqPtr.deallocate()
        beatReadSeqPtr.deallocate()
    }

    func startIfNeeded() {
        guard !isTapActive else { return }
        let now = Date()
        guard now.timeIntervalSince(lastStartAttemptTime) >= 4.0 else { return }
        lastStartAttemptTime = now

        let desc = CATapDescription(stereoGlobalTapButExcludeProcesses: [])
        desc.name = "TouchBarLyricsVocalTap"
        desc.muteBehavior = .unmuted

        var newTapID: AudioObjectID = kAudioObjectUnknown
        let tapStatus = AudioHardwareCreateProcessTap(desc, &newTapID)
        guard tapStatus == noErr, newTapID != kAudioObjectUnknown else {
            statusDescription = L10n.tr("sync.needPermission")
            NSLog("[TouchBarLyrics] process tap rejected status=%d", tapStatus)
            return
        }
        tapID = newTapID

        let aggDict: [String: Any] = [
            kAudioAggregateDeviceNameKey: "TouchBarLyricsAggregateTap",
            kAudioAggregateDeviceUIDKey: "com.user.TouchBarLyrics.agg.\(UUID().uuidString)",
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [
                [
                    kAudioSubTapUIDKey: desc.uuid.uuidString,
                    kAudioSubTapDriftCompensationKey: true
                ]
            ]
        ]

        var newAggID: AudioObjectID = kAudioObjectUnknown
        let aggStatus = AudioHardwareCreateAggregateDevice(aggDict as CFDictionary, &newAggID)
        guard aggStatus == noErr, newAggID != kAudioObjectUnknown else {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = kAudioObjectUnknown
            statusDescription = L10n.tr("sync.tapFailed")
            NSLog("[TouchBarLyrics] aggregate device failed status=%d", aggStatus)
            return
        }
        aggregateDeviceID = newAggID

        configureFilterAndFormat(for: aggregateDeviceID, tapID: tapID)

        var procID: AudioDeviceIOProcID?
        let ioStatus = AudioDeviceCreateIOProcIDWithBlock(&procID, aggregateDeviceID, nil) { [weak self] _, inInputData, _, _, _ in
            self?.processAudioBufferList(inInputData)
        }
        guard ioStatus == noErr, let validProcID = procID else {
            NSLog("[TouchBarLyrics] IO proc failed status=%d", ioStatus)
            stop()
            statusDescription = L10n.tr("sync.monitorFailed")
            return
        }
        ioProcID = validProcID

        let startStatus = AudioDeviceStart(aggregateDeviceID, validProcID)
        guard startStatus == noErr else {
            NSLog("[TouchBarLyrics] audio device start failed status=%d", startStatus)
            stop()
            statusDescription = L10n.tr("sync.tapDenied")
            return
        }

        isTapActive = true
        statusDescription = L10n.tr("sync.listening")
        NSLog("[TouchBarLyrics] audio tap active sampleRate=%.0f channels=%d float=%d bits=%d",
              self.sampleRate, self.numChannels, self.isFloat32 ? 1 : 0, self.bitsPerChannel)
    }

    func stop() {
        if aggregateDeviceID != kAudioObjectUnknown {
            if let proc = ioProcID {
                AudioDeviceStop(aggregateDeviceID, proc)
                AudioDeviceDestroyIOProcID(aggregateDeviceID, proc)
                ioProcID = nil
            }
            AudioHardwareDestroyAggregateDevice(aggregateDeviceID)
            aggregateDeviceID = kAudioObjectUnknown
        }
        if tapID != kAudioObjectUnknown {
            AudioHardwareDestroyProcessTap(tapID)
            tapID = kAudioObjectUnknown
        }
        isTapActive = false
        lastStartAttemptTime = .distantPast
        lastEvalTime = .distantPast
    }

    func resetForNewTrack() {
        os_unfair_lock_lock(&lock)
        samplesBuffer.removeAll(keepingCapacity: true)
        bpmPoints.removeAll(keepingCapacity: true)
        lastSampleElapsed = -1
        candidateHistory.removeAll()
        backingCandidateHistory.removeAll()
        lastAutoOffset = 0
        lastBackingOffset = 0
        lastVocalClarity = 0
        adaptivePeak = 0.01
        adaptiveFloor = 0.0005
        backingPeak = 0.006
        backingFloor = 0.0002
        bpmHistory.removeAll()
        detectedBPM = 0
        os_unfair_lock_unlock(&lock)

        ioAdaptivePeakPtr.pointee = 0.01
        ioAdaptiveFloorPtr.pointee = 0.0005
        OSMemoryBarrier()
        resetGenPtr.pointee = resetGenPtr.pointee &+ 1
        needsFilterResetPtr.pointee = 1
        OSMemoryBarrier()

        // Publish cleared metrics cleanly for UI readers until next IO buffer arrives
        let seq = metricsSeqPtr.pointee
        metricsSeqPtr.pointee = seq &+ 1
        OSMemoryBarrier()
        ioPublishedVocalProminence = 0
        ioPublishedBackingProminence = 0
        ioPublishedVocalIntonation = 0.45
        ioPublishedSyllableOnset = 0
        OSMemoryBarrier()
        metricsSeqPtr.pointee = seq &+ 2

        isWaitingForLock = true
        if isTapActive {
            statusDescription = L10n.tr("sync.analyzing")
        }
    }

    func readLatestMetricsLockFree() -> (vocal: Float, backing: Float, intonation: Float, onset: Float) {
        for _ in 0..<8 {
            let s1 = metricsSeqPtr.pointee
            OSMemoryBarrier()
            if (s1 & 1) != 0 { continue }
            let v = ioPublishedVocalProminence
            let b = ioPublishedBackingProminence
            let i = ioPublishedVocalIntonation
            let o = ioPublishedSyllableOnset
            OSMemoryBarrier()
            let s2 = metricsSeqPtr.pointee
            if s1 == s2 {
                return (v, b, i, o)
            }
        }
        return (ioPublishedVocalProminence, ioPublishedBackingProminence, ioPublishedVocalIntonation, ioPublishedSyllableOnset)
    }

    func autoTempoScale() -> Double {
        os_unfair_lock_lock(&lock)
        let bpm = detectedBPM
        os_unfair_lock_unlock(&lock)
        guard bpm >= 55 && bpm <= 190 else { return 1.0 }
        return min(1.45, max(0.72, bpm / 112.0))
    }

    /// Combines track BPM with real-time vocal phrasing dynamics: gently slows on sustained breath/vibrato
    /// and crisply locks onto rapid articulated syllable bursts.
    func realtimeDeliveryTempoScale() -> Double {
        let base = autoTempoScale()
        let e = Double(currentNormalizedEnergy())
        let m = readLatestMetricsLockFree()
        let deliveryMod = min(1.16, max(0.86, 0.88 + e * 0.14 + Double(m.onset) * 0.12 + Double(m.intonation) * 0.04))
        return min(1.55, max(0.70, base * deliveryMod))
    }

    func currentVocalIntonation() -> Float {
        readLatestMetricsLockFree().intonation
    }

    func currentSyllableOnset() -> Float {
        readLatestMetricsLockFree().onset
    }

    func currentBPM() -> Double {
        os_unfair_lock_lock(&lock)
        let bpm = detectedBPM
        os_unfair_lock_unlock(&lock)
        return bpm
    }

    func resetOffsetManual() {
        os_unfair_lock_lock(&lock)
        lastAutoOffset = 0
        lastBackingOffset = 0
        candidateHistory.removeAll()
        backingCandidateHistory.removeAll()
        os_unfair_lock_unlock(&lock)
        isWaitingForLock = true
        statusDescription = L10n.tr("sync.reset")
        onAutoOffsetUpdated?(0, 0, statusDescription)
    }

    func currentLiveEnergy() -> Float {
        readLatestMetricsLockFree().vocal
    }

    func currentLiveBackingEnergy() -> Float {
        readLatestMetricsLockFree().backing
    }

    /// Returns smooth normalized [0, 1] vocal activity relative to recent track dynamics.
    func currentNormalizedEnergy() -> Float {
        let e = readLatestMetricsLockFree().vocal
        os_unfair_lock_lock(&lock)
        let fl = adaptiveFloor
        let pk = max(fl + 1e-5, adaptivePeak)
        os_unfair_lock_unlock(&lock)
        let norm = (e - fl) / (pk - fl)
        return min(1.0, max(0.0, norm))
    }

    /// Returns normalized [0, 1] stereo-side backing vocal activity relative to track dynamics.
    func currentNormalizedBackingEnergy() -> Float {
        let e = readLatestMetricsLockFree().backing
        os_unfair_lock_lock(&lock)
        let fl = backingFloor
        let pk = max(fl + 1e-5, backingPeak)
        os_unfair_lock_unlock(&lock)
        let norm = (e - fl) / (pk - fl)
        return min(1.0, max(0.0, norm))
    }
}
