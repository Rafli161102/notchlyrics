import Cocoa

extension AppDelegate {
    // MARK: - Render Loop

    var renderTimerInterval: TimeInterval = 0

    func startRenderTimer() {
        let desiredInterval: TimeInterval = (displayMode == .hidden) ? 0.12 : 0.0167
        if renderTimer != nil && abs(renderTimerInterval - desiredInterval) < 0.005 {
            return
        }
        stopRenderTimer()
        renderTimerInterval = desiredInterval
        let t = Timer.scheduledTimer(withTimeInterval: desiredInterval, repeats: true) { [weak self] _ in
            self?.tick()
        }
        RunLoop.main.add(t, forMode: .common)
        renderTimer = t
    }

    func stopRenderTimer() {
        renderTimer?.invalidate()
        renderTimer = nil
        renderTimerInterval = 0
    }

    func tick() {
        if autoVocalSyncEnabled && currentState.playing && !activeLyrics.isEmpty {
            vocalSync.recordAndAlign(
                mediaElapsed: currentState.currentElapsed(),
                lyrics: activeLyrics,
                isEstimated: isEstimatedLyrics
            )
        }
        refreshDisplay()
    }

    func refreshDisplay() {
        let activeTheme = ThemeStore.shared.activeTheme
        let rawElapsed = currentState.currentElapsed()
        // Subtle 25ms VSync compensation avoids early line jumps while preserving instant response
        let displayLead: TimeInterval = currentState.playing ? 0.025 : 0.0
        let elapsed = rawElapsed + autoVocalOffset + activeTheme.karaokeOffsetSeconds + displayLead
        // Keep karaoke pace steady using track line/word intervals + user speed multiplier (avoids BPM jitter)
        let wordScale = Double(activeTheme.wordSpeedScale)
        let songProg: CGFloat = currentState.duration > 0
            ? CGFloat(min(max(0, rawElapsed / currentState.duration), 1))
            : 0

        var mainText = lyricsStatusText
        var backingText: String? = nil
        var lineProg: CGFloat = 1.0
        var backProg: CGFloat = 1.0

        if !activeLyrics.isEmpty {
            let foundIdx = LyricLine.activeLineIndex(in: activeLyrics, at: elapsed, hintIndex: cachedActiveLineIndex)
            cachedActiveLineIndex = foundIdx
            if let idx = foundIdx {
                let cur = activeLyrics[idx]
                mainText = cur.mainText
                if isEstimatedLyrics && !mainText.isEmpty {
                    mainText = "~ \(mainText)"
                }
                let nextT = (idx + 1 < activeLyrics.count)
                    ? activeLyrics[idx + 1].time
                    : (currentState.duration > cur.time ? currentState.duration : cur.time + 5.0)
                lineProg = cur.singingProgress(at: elapsed, nextLineTime: nextT, wordSpeedScale: wordScale)

                if let rawBg = cur.backingText, !rawBg.isEmpty {
                    let backingDelta = autoBackingOffset + activeTheme.backingOffsetSeconds
                    let effBackStart = (cur.backingTime ?? cur.time) + backingDelta + activeTheme.karaokeOffsetSeconds
                    if elapsed >= effBackStart - 0.06 || cur.mainText.isEmpty {
                        backingText = rawBg
                        backProg = cur.backingProgress(at: elapsed - backingDelta, nextLineTime: nextT, wordSpeedScale: wordScale)
                    }
                }
            } else {
                mainText = fetcher.cleanTitle(currentState.title)
                backingText = nil
                lineProg = 0.0
                backProg = 0.0
            }
        } else if !currentState.title.isEmpty {
            let cleanT = fetcher.cleanTitle(currentState.title)
            mainText = isFetchingLyrics ? L10n.tr("status.searchingLyrics", cleanT) : cleanT
            let cleanA = fetcher.cleanArtist(currentState.artist)
            backingText = cleanA.isEmpty ? nil : cleanA
        }

        let liveVocalEnergy: CGFloat = (currentState.playing && autoVocalSyncEnabled && vocalSync.isTapActive)
            ? CGFloat(vocalSync.currentNormalizedEnergy())
            : (currentState.playing ? 0.35 : 0.0)
        let liveBackingEnergy: CGFloat = (currentState.playing && autoVocalSyncEnabled && vocalSync.isTapActive)
            ? CGFloat(vocalSync.currentNormalizedBackingEnergy())
            : liveVocalEnergy
        let liveVocalIntonation: CGFloat = (currentState.playing && autoVocalSyncEnabled && vocalSync.isTapActive)
            ? CGFloat(vocalSync.currentVocalIntonation())
            : 0.45
        let liveVocalOnset: CGFloat = (currentState.playing && autoVocalSyncEnabled && vocalSync.isTapActive)
            ? CGFloat(vocalSync.currentSyllableOnset())
            : 0.0

        let songPalette = artworkColorsEnabled ? artworkPalette : nil

        lyricsView.update(
            trackTitle: fetcher.cleanTitle(currentState.title),
            mainText: mainText,
            backingText: backingText,
            songProgress: songProg,
            lineProgress: lineProg,
            backingLineProgress: backProg,
            vocalEnergy: liveVocalEnergy,
            backingVocalEnergy: liveBackingEnergy,
            vocalIntonation: liveVocalIntonation,
            vocalOnset: liveVocalOnset,
            isPlaying: currentState.playing,
            isVocalSynced: autoVocalSyncEnabled && vocalSync.isTapActive,
            songPalette: songPalette
        )

        if displayMode.showsNotch {
            notchWindowController?.update(
                trackTitle: fetcher.cleanTitle(currentState.title),
                mainText: mainText,
                backingText: backingText,
                songProgress: songProg,
                lineProgress: lineProg,
                backingLineProgress: backProg,
                vocalEnergy: liveVocalEnergy,
                backingVocalEnergy: liveBackingEnergy,
                vocalIntonation: liveVocalIntonation,
                vocalOnset: liveVocalOnset,
                isPlaying: currentState.playing,
                isVocalSynced: autoVocalSyncEnabled && vocalSync.isTapActive,
                songPalette: songPalette,
                artist: fetcher.cleanArtist(currentState.artist),
                album: currentState.album,
                artworkData: currentState.artworkData.isEmpty ? nil : currentState.artworkData,
                elapsedTime: rawElapsed,
                duration: currentState.duration
            )
        }
    }
}
