import Foundation
import CoreAudio
import Accelerate
import Darwin
import os.lock

extension VocalAutoSyncEngine {
    // MARK: - CoreAudio DSP Internals

    func destroyBiquadSetups() {
        if let m = midBiquadSetup {
            vDSP_biquad_DestroySetup(m)
            midBiquadSetup = nil
        }
        if let s = sideBiquadSetup {
            vDSP_biquad_DestroySetup(s)
            sideBiquadSetup = nil
        }
    }

    func rebuildBiquadSetups() {
        destroyBiquadSetups()
        let coeffs: [Double] = [Double(b0), Double(b1), Double(b2), Double(a1), Double(a2)]
        midBiquadSetup = coeffs.withUnsafeBufferPointer { ptr in
            vDSP_biquad_CreateSetup(ptr.baseAddress!, 1)
        }
        sideBiquadSetup = coeffs.withUnsafeBufferPointer { ptr in
            vDSP_biquad_CreateSetup(ptr.baseAddress!, 1)
        }
        for i in 0..<4 {
            midDelays[i] = 0
            sideDelays[i] = 0
        }
    }

    func configureFilterAndFormat(for deviceID: AudioObjectID, tapID: AudioObjectID) {
        var addr = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyFormat,
            mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain
        )
        var asbd = AudioStreamBasicDescription()
        var sz = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        if AudioObjectGetPropertyData(tapID, &addr, 0, nil, &sz, &asbd) == noErr {
            if asbd.mSampleRate > 8000 { sampleRate = asbd.mSampleRate }
            numChannels = max(1, Int(asbd.mChannelsPerFrame))
            isInterleaved = (asbd.mFormatFlags & kAudioFormatFlagIsNonInterleaved) == 0
            bitsPerChannel = max(8, Int(asbd.mBitsPerChannel))
            isFloat32 = (asbd.mFormatFlags & kAudioFormatFlagIsFloat) != 0 && bitsPerChannel == 32
        } else {
            var srAddr = AudioObjectPropertyAddress(
                mSelector: kAudioDevicePropertyNominalSampleRate,
                mScope: kAudioObjectPropertyScopeGlobal,
                mElement: kAudioObjectPropertyElementMain
            )
            var sr: Float64 = 48000.0
            var srSize = UInt32(MemoryLayout<Float64>.size)
            if AudioObjectGetPropertyData(deviceID, &srAddr, 0, nil, &srSize, &sr) == noErr, sr > 8000 {
                sampleRate = sr
            }
        }

        // Constant-skirt-gain biquad bandpass centered at ~1150 Hz (Q=0.65 -> ~300-3400 Hz human voice band)
        let f0 = 1150.0
        let q = 0.65
        let w0 = 2.0 * Double.pi * f0 / sampleRate
        let alpha = sin(w0) / (2.0 * q)
        let a0 = 1.0 + alpha
        b0 = Float(alpha / a0)
        b1 = 0
        b2 = Float(-alpha / a0)
        a1 = Float((-2.0 * cos(w0)) / a0)
        a2 = Float((1.0 - alpha) / a0)
        rebuildBiquadSetups()
        ioLastFilteredMid = 0
    }

    func fillMidSideChunk(
        rawL: UnsafeMutableRawPointer,
        rawR: UnsafeMutableRawPointer?,
        planarStereo: Bool,
        frameOffset: Int,
        count: Int,
        channels: Int
    ) -> Bool {
        let n = vDSP_Length(count)
        var half: Float = 0.5

        if isFloat32 {
            let ptrL = rawL.assumingMemoryBound(to: Float.self)
            let ptrR = rawR?.assumingMemoryBound(to: Float.self)
            if planarStereo, let pR = ptrR {
                vDSP_vadd(ptrL + frameOffset, 1, pR + frameOffset, 1, scratchMid, 1, n)
                vDSP_vsub(pR + frameOffset, 1, ptrL + frameOffset, 1, scratchSide, 1, n)
                vDSP_vsmul(scratchMid, 1, &half, scratchMid, 1, n)
                vDSP_vsmul(scratchSide, 1, &half, scratchSide, 1, n)
            } else if channels >= 2 {
                let base = ptrL + (frameOffset * channels)
                let stride = vDSP_Stride(channels)
                vDSP_vadd(base, stride, base + 1, stride, scratchMid, 1, n)
                vDSP_vsub(base + 1, stride, base, stride, scratchSide, 1, n)
                vDSP_vsmul(scratchMid, 1, &half, scratchMid, 1, n)
                vDSP_vsmul(scratchSide, 1, &half, scratchSide, 1, n)
            } else {
                memcpy(scratchMid, ptrL + frameOffset, count * MemoryLayout<Float>.size)
                vDSP_vclr(scratchSide, 1, n)
            }
            return true
        }

        if bitsPerChannel == 16 {
            let ptrL = rawL.assumingMemoryBound(to: Int16.self)
            let ptrR = rawR?.assumingMemoryBound(to: Int16.self)
            var scale: Float = 1.0 / 32768.0
            if planarStereo, let pR = ptrR {
                vDSP_vflt16(ptrL + frameOffset, 1, scratchLeft, 1, n)
                vDSP_vflt16(pR + frameOffset, 1, scratchRight, 1, n)
            } else if channels >= 2 {
                let base = ptrL + (frameOffset * channels)
                let stride = vDSP_Stride(channels)
                vDSP_vflt16(base, stride, scratchLeft, 1, n)
                vDSP_vflt16(base + 1, stride, scratchRight, 1, n)
            } else {
                vDSP_vflt16(ptrL + frameOffset, 1, scratchMid, 1, n)
                vDSP_vsmul(scratchMid, 1, &scale, scratchMid, 1, n)
                vDSP_vclr(scratchSide, 1, n)
                return true
            }
            vDSP_vsmul(scratchLeft, 1, &scale, scratchLeft, 1, n)
            vDSP_vsmul(scratchRight, 1, &scale, scratchRight, 1, n)
            vDSP_vadd(scratchLeft, 1, scratchRight, 1, scratchMid, 1, n)
            vDSP_vsub(scratchRight, 1, scratchLeft, 1, scratchSide, 1, n)
            vDSP_vsmul(scratchMid, 1, &half, scratchMid, 1, n)
            vDSP_vsmul(scratchSide, 1, &half, scratchSide, 1, n)
            return true
        }

        if bitsPerChannel == 32 {
            let ptrL = rawL.assumingMemoryBound(to: Int32.self)
            let ptrR = rawR?.assumingMemoryBound(to: Int32.self)
            var scale: Float = 1.0 / 2147483648.0
            if planarStereo, let pR = ptrR {
                vDSP_vflt32(ptrL + frameOffset, 1, scratchLeft, 1, n)
                vDSP_vflt32(pR + frameOffset, 1, scratchRight, 1, n)
            } else if channels >= 2 {
                let base = ptrL + (frameOffset * channels)
                let stride = vDSP_Stride(channels)
                vDSP_vflt32(base, stride, scratchLeft, 1, n)
                vDSP_vflt32(base + 1, stride, scratchRight, 1, n)
            } else {
                vDSP_vflt32(ptrL + frameOffset, 1, scratchMid, 1, n)
                vDSP_vsmul(scratchMid, 1, &scale, scratchMid, 1, n)
                vDSP_vclr(scratchSide, 1, n)
                return true
            }
            vDSP_vsmul(scratchLeft, 1, &scale, scratchLeft, 1, n)
            vDSP_vsmul(scratchRight, 1, &scale, scratchRight, 1, n)
            vDSP_vadd(scratchLeft, 1, scratchRight, 1, scratchMid, 1, n)
            vDSP_vsub(scratchRight, 1, scratchLeft, 1, scratchSide, 1, n)
            vDSP_vsmul(scratchMid, 1, &half, scratchMid, 1, n)
            vDSP_vsmul(scratchSide, 1, &half, scratchSide, 1, n)
            return true
        }

        return false
    }

    func processAudioBufferList(_ bufferListPtr: UnsafePointer<AudioBufferList>) {
        // Real-time CoreAudio IO thread: strictly zero allocations and zero mutex locks
        let abl = UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: bufferListPtr))
        guard let firstBuf = abl.first,
              let rawL = firstBuf.mData,
              let midSetup = midBiquadSetup,
              let sideSetup = sideBiquadSetup else { return }

        let bytesPerSample = isFloat32 ? MemoryLayout<Float>.size : max(1, bitsPerChannel / 8)
        let planarStereo = (abl.count >= 2 && firstBuf.mNumberChannels == 1)
        let rawR = planarStereo ? abl[1].mData : nil
        let channels = planarStereo ? 2 : max(1, Int(firstBuf.mNumberChannels))
        let frames: Int = planarStereo
            ? Int(firstBuf.mDataByteSize) / bytesPerSample
            : (Int(firstBuf.mDataByteSize) / bytesPerSample) / channels
        guard frames > 0 else { return }

        if needsFilterResetPtr.pointee != 0 {
            OSMemoryBarrier()
            needsFilterResetPtr.pointee = 0
            for i in 0..<4 {
                midDelays[i] = 0
                sideDelays[i] = 0
            }
            ioLastFilteredMid = 0
            ioPrevFullRMS = 0
            ioPrevProminenceForOnset = 0
            ioVocalProminence = 0
            ioBackingProminence = 0
            ioVocalIntonation = 0.45
            ioSyllableOnset = 0
            ioLastSeenResetGen = resetGenPtr.pointee
        }

        var midSq: Float = 0
        var sideSq: Float = 0
        var totalSq: Float = 0
        var zcrCount: Int = 0
        var prevYm: Float = ioLastFilteredMid

        var offset = 0
        while offset < frames {
            let chunkCount = min(Self.chunkFrames, frames - offset)
            guard fillMidSideChunk(
                rawL: rawL,
                rawR: rawR,
                planarStereo: planarStereo,
                frameOffset: offset,
                count: chunkCount,
                channels: channels
            ) else { return }

            let n = vDSP_Length(chunkCount)
            var chunkTotalSq: Float = 0
            vDSP_svesq(scratchMid, 1, &chunkTotalSq, n)
            totalSq += chunkTotalSq

            vDSP_biquad(midSetup, midDelays, scratchMid, 1, scratchFilteredMid, 1, n)
            vDSP_biquad(sideSetup, sideDelays, scratchSide, 1, scratchFilteredSide, 1, n)

            var chunkMidSq: Float = 0
            var chunkSideSq: Float = 0
            vDSP_svesq(scratchFilteredMid, 1, &chunkMidSq, n)
            vDSP_svesq(scratchFilteredSide, 1, &chunkSideSq, n)
            midSq += chunkMidSq
            sideSq += chunkSideSq

            for i in 0..<chunkCount {
                let ym = scratchFilteredMid[i]
                if prevYm <= 0 && ym > 0 { zcrCount += 1 }
                prevYm = ym
            }

            offset += chunkCount
        }
        ioLastFilteredMid = prevYm

        let invN = 1.0 / Float(frames)
        let midVocalRMS = sqrtf(midSq * invN)
        let sideVocalRMS = sqrtf(sideSq * invN)
        let totalRMS = sqrtf(totalSq * invN)

        let centerRatio = min(1.0, max(0.18, midVocalRMS / (midVocalRMS + 0.65 * sideVocalRMS + 1e-6)))
        let bandRatio = min(1.0, max(0.18, midVocalRMS / (totalRMS + 1e-6)))
        let prominence = midVocalRMS * centerRatio * bandRatio

        let sideBandRatio = min(1.0, max(0.15, sideVocalRMS / (totalRMS + 1e-6)))
        let sideProminence = sideVocalRMS * sideBandRatio

        let zcrHz = (Float(zcrCount) * Float(sampleRate)) / max(1.0, Float(frames))
        let rawIntonation = min(1.0, max(0.0, (zcrHz - 240.0) / 1400.0))
        let nowTS = CFAbsoluteTimeGetCurrent()

        OSMemoryBarrier()
        let curFloor = ioAdaptiveFloorPtr.pointee
        let curPeak = ioAdaptivePeakPtr.pointee

        let prevProm = ioPrevProminenceForOnset
        let onsetImpulse: Float = prominence > max(curFloor * 1.15, prevProm * 1.16)
            ? min(1.0, (prominence - prevProm) / max(1e-4, curPeak * 0.65))
            : 0.0
        ioPrevProminenceForOnset = prominence * 0.60 + prevProm * 0.40
        ioVocalProminence = ioVocalProminence * 0.62 + prominence * 0.38
        ioBackingProminence = ioBackingProminence * 0.60 + sideProminence * 0.40
        if prominence > curFloor * 1.1 {
            ioVocalIntonation = ioVocalIntonation * 0.72 + rawIntonation * 0.28
        }
        ioSyllableOnset = max(onsetImpulse, ioSyllableOnset * 0.84)

        // Lock-free SeqLock metrics publish
        let seq = metricsSeqPtr.pointee
        metricsSeqPtr.pointee = seq &+ 1
        OSMemoryBarrier()
        ioPublishedVocalProminence = ioVocalProminence
        ioPublishedBackingProminence = ioBackingProminence
        ioPublishedVocalIntonation = ioVocalIntonation
        ioPublishedSyllableOnset = ioSyllableOnset
        OSMemoryBarrier()
        metricsSeqPtr.pointee = seq &+ 2

        // Lock-free SPSC ring push for BPM onset flux
        let flux = max(0, totalRMS - ioPrevFullRMS)
        ioPrevFullRMS = ioPrevFullRMS * 0.45 + totalRMS * 0.55

        let w = beatWriteSeqPtr.pointee
        let r = beatReadSeqPtr.pointee
        OSMemoryBarrier()
        if (w &- r) < Int32(Self.beatRingCapacity) {
            let slot = Int(w & Self.beatRingMask)
            beatTimestamps[slot] = nowTS
            beatFluxValues[slot] = flux
            beatEpochs[slot] = ioLastSeenResetGen
            OSMemoryBarrier()
            beatWriteSeqPtr.pointee = w &+ 1
        }
    }
}
