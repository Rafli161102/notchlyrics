import Cocoa

extension AppDelegate {
    // MARK: - MediaRemote Stream & Zero-Dependency Native macOS Fallback

    func startMediaStream() {
        guard let paths = resolvedAdapterPaths else {
            isUsingNativePoller = true
            startNativeAppleScriptPoller()
            return
        }

        let proc = Process()
        proc.executableURL = URL(fileURLWithPath: "/usr/bin/perl")
        proc.arguments = [paths.script, paths.framework, "stream", "--debounce=10"]

        let pipe = Pipe()
        proc.standardOutput = pipe
        proc.standardError = FileHandle.nullDevice

        pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
            let data = handle.availableData
            if data.isEmpty {
                handle.readabilityHandler = nil
                return
            }
            self?.streamQueue.async {
                self?.processIncomingData(data)
            }
        }

        do {
            try proc.run()
            adapterProcess = proc
            adapterPipe = pipe
        } catch {
            isUsingNativePoller = true
            startNativeAppleScriptPoller()
        }
    }

    func stopMediaStream() {
        appleEventsPollTimer?.invalidate()
        appleEventsPollTimer = nil
        adapterPipe?.fileHandleForReading.readabilityHandler = nil
        if let proc = adapterProcess, proc.isRunning {
            let pid = proc.processIdentifier
            proc.terminate()
            for _ in 0..<5 {
                if !proc.isRunning { break }
                usleep(40_000)
            }
            if proc.isRunning {
                kill(pid, SIGKILL)
            }
        }
        adapterProcess = nil
        adapterPipe = nil
    }

    func startNativeAppleScriptPoller() {
        lyricsStatusText = L10n.tr("status.waitingMedia")
        appleEventsPollTimer?.invalidate()
        let t = Timer.scheduledTimer(withTimeInterval: 0.45, repeats: true) { [weak self] _ in
            self?.pollNativePlayersOnce()
        }
        RunLoop.main.add(t, forMode: .common)
        appleEventsPollTimer = t
        pollNativePlayersOnce()
    }

    func pollNativePlayersOnce() {
        let safariOnly = safariOnlyEnabled
        streamQueue.async { [weak self] in
            let script = """
            on run
              set sep to "|||"
              if not \(safariOnly ? "true" : "false") then
                if application "Spotify" is running then
                  tell application "Spotify"
                    set ps to player state as string
                    if ps is "playing" then
                      return "com.spotify.client" & sep & "playing" & sep & (name of current track) & sep & (artist of current track) & sep & (album of current track) & sep & ((duration of current track) / 1000.0) & sep & (player position)
                    end if
                  end tell
                end if
                if application "Music" is running then
                  tell application "Music"
                    set ps to player state as string
                    if ps is "playing" then
                      return "com.apple.Music" & sep & "playing" & sep & (name of current track) & sep & (artist of current track) & sep & (album of current track) & sep & (duration of current track) & sep & (player position)
                    end if
                  end tell
                end if
              end if
              if application "Safari" is running then
                tell application "Safari"
                  if (count of windows) > 0 then
                    try
                      set t to current tab of front window
                      set jsRes to do JavaScript "(function(){var m=Array.from(document.querySelectorAll('video,audio')).find(function(x){return !x.paused && x.duration>0;})||document.querySelector('video,audio');var md=(navigator.mediaSession&&navigator.mediaSession.metadata)||{};if(!m)return '';return [m.paused?'paused':'playing', md.title||document.title||'', md.artist||'', md.album||'', m.duration||0, m.currentTime||0].join('|||');})()" in t
                      if jsRes is not "" then return "com.apple.Safari" & sep & jsRes
                    end try
                  end if
                end tell
              end if
              return ""
            end run
            """
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            proc.arguments = ["-e", script]
            let outPipe = Pipe()
            proc.standardOutput = outPipe
            proc.standardError = FileHandle.nullDevice
            do {
                try proc.run()
                let data = outPipe.fileHandleForReading.readDataToEndOfFile()
                proc.waitUntilExit()
                guard let raw = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines),
                      !raw.isEmpty else {
                    return
                }
                let parts = raw.components(separatedBy: "|||")
                guard parts.count >= 7 else { return }
                let payload: [String: Any] = [
                    "bundleIdentifier": parts[0],
                    "parentApplicationBundleIdentifier": parts[0],
                    "playing": parts[1] == "playing",
                    "title": parts[2],
                    "artist": parts[3],
                    "album": parts[4],
                    "duration": Double(parts[5]) ?? 0,
                    "elapsedTime": Double(parts[6]) ?? 0,
                    "playbackRate": 1.0
                ]
                DispatchQueue.main.async {
                    self?.applyPayload(payload, isDiff: false)
                }
            } catch {
                return
            }
        }
    }

    func sendPlayPauseCommand() {
        sendMediaRemoteCommand(2)
    }

    func sendMediaRemoteCommand(_ command: Int) {
        if let paths = resolvedAdapterPaths {
            DispatchQueue.global(qos: .userInitiated).async {
                let proc = Process()
                proc.executableURL = URL(fileURLWithPath: "/usr/bin/perl")
                proc.arguments = [paths.script, paths.framework, "send", "\(command)"]
                proc.standardOutput = FileHandle.nullDevice
                proc.standardError = FileHandle.nullDevice
                try? proc.run()
                proc.waitUntilExit()
            }
            return
        }

        let bundle = currentState.parentBundleID.isEmpty ? currentState.bundleID : currentState.parentBundleID
        DispatchQueue.global(qos: .userInitiated).async {
            let script: String
            if bundle == "com.spotify.client" {
                let verb = (command == 4) ? "next track" : (command == 5 ? "previous track" : "playpause")
                script = "tell application \"Spotify\" to \(verb)"
            } else if bundle == "com.apple.Music" {
                let verb = (command == 4) ? "next track" : (command == 5 ? "previous track" : "playpause")
                script = "tell application \"Music\" to \(verb)"
            } else {
                let jsCmd = (command == 2) ? "(function(){var m=document.querySelector('video,audio');if(m){if(m.paused)m.play();else m.pause();}})()" : ""
                guard !jsCmd.isEmpty else { return }
                script = "tell application \"Safari\" to do JavaScript \"\(jsCmd)\" in current tab of front window"
            }
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
            proc.arguments = ["-e", script]
            proc.standardOutput = FileHandle.nullDevice
            proc.standardError = FileHandle.nullDevice
            try? proc.run()
            proc.waitUntilExit()
        }
    }

    func processIncomingData(_ chunk: Data) {
        var searchStart = lineBuffer.count
        lineBuffer.append(chunk)
        while searchStart < lineBuffer.count,
              let newlineIndex = lineBuffer[searchStart...].firstIndex(of: 0x0A) {
            let lineData = lineBuffer.subdata(in: 0..<newlineIndex)
            lineBuffer.removeSubrange(0...newlineIndex)
            searchStart = 0
            if !lineData.isEmpty {
                handleJSONLine(lineData)
            }
        }
    }

    func handleJSONLine(_ data: Data) {
        guard let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let payload = obj["payload"] as? [String: Any] else {
            return
        }
        let isDiff = (obj["diff"] as? Bool) ?? false

        DispatchQueue.main.async { [weak self] in
            self?.applyPayload(payload, isDiff: isDiff)
        }
    }

    func applyPayload(_ payload: [String: Any], isDiff: Bool) {
        if !isDiff && payload.isEmpty {
            currentState = NowPlayingState()
            activeLyrics = []
            activeRawLyrics = []
            activeRomanizedLyrics = []
            currentTrackKey = ""
            autoVocalOffset = 0
            autoBackingOffset = 0
            resetArtworkPalette()
            lyricsStatusText = L10n.tr("status.playInSafari")
            stopRenderTimer()
            vocalSync.stop()
            refreshDisplay()
            return
        }

        let wasPlaying = currentState.playing
        var next = isDiff ? currentState : NowPlayingState()
        if let v = payload["title"] as? String { next.title = v }
        if let v = payload["artist"] as? String { next.artist = v }
        if let v = payload["album"] as? String { next.album = v }
        if let v = payload["duration"] as? Double { next.duration = v }
        if let v = payload["elapsedTime"] as? Double { next.baseElapsed = v }
        if let v = payload["playbackRate"] as? Double { next.playbackRate = v }
        if let v = payload["playing"] as? Bool { next.playing = v }
        if let v = payload["parentApplicationBundleIdentifier"] as? String { next.parentBundleID = v }
        if let v = payload["bundleIdentifier"] as? String { next.bundleID = v }
        if let v = payload["artworkData"] as? String { next.artworkData = v }

        if !wasPlaying && next.playing && payload["elapsedTime"] == nil {
            next.timestamp = Date()
        } else if let tsStr = payload["timestamp"] as? String, let parsed = parseISO8601(tsStr) {
            next.timestamp = parsed
        } else if !isDiff || payload["elapsedTime"] != nil {
            next.timestamp = Date()
        }

        if safariOnlyEnabled && !next.isSafari {
            currentState = next
            currentState.playing = false
            currentTrackKey = ""
            activeLyrics = []
            activeRawLyrics = []
            activeRomanizedLyrics = []
            autoVocalOffset = 0
            autoBackingOffset = 0
            isFetchingLyrics = false
            resetArtworkPalette()
            stopRenderTimer()
            vocalSync.stop()
            lyricsStatusText = L10n.tr("status.waitingSafariAudio")
            refreshDisplay()
            return
        }

        let trackChanged = (next.trackKey != currentTrackKey && !next.title.isEmpty)
        if trackChanged && isDiff && payload["elapsedTime"] == nil {
            next.baseElapsed = 0
            next.timestamp = Date()
        }
        currentState = next

        if trackChanged {
            currentTrackKey = next.trackKey
            activeLyrics = []
            activeRawLyrics = []
            activeRomanizedLyrics = []
            autoVocalOffset = 0
            autoBackingOffset = 0
            lyricsSourceName = ""
            isEstimatedLyrics = false
            isFetchingLyrics = true
            lyricsStatusText = L10n.tr("status.searchingLyrics", fetcher.cleanTitle(next.title))
            resetArtworkPalette()
            vocalSync.resetForNewTrack()
            loadLyrics(for: next)
        }

        updateArtworkPaletteIfNeeded(from: next, force: trackChanged)

        if next.playing {
            if autoVocalSyncEnabled {
                vocalSync.startIfNeeded()
            }
            startRenderTimer()
            if autoShowEnabled && !isModalPresented && !next.title.isEmpty {
                presentModal()
            }
        } else {
            stopRenderTimer()
            vocalSync.stop()
        }

        refreshDisplay()
    }

    func loadLyrics(for state: NowPlayingState, forceRefresh: Bool = false) {
        let key = state.trackKey
        fetcher.fetchLyrics(
            cacheKey: key,
            rawTitle: state.title,
            rawArtist: state.artist,
            album: state.album,
            duration: state.duration,
            forceRefresh: forceRefresh
        ) { [weak self] result in
            DispatchQueue.main.async {
                guard let self = self, self.currentTrackKey == key else { return }
                let isUpgradeForSameTrack = !self.activeRawLyrics.isEmpty
                self.isFetchingLyrics = false
                self.activeRawLyrics = result.lines
                self.activeRomanizedLyrics = result.romanizedLines
                self.applyLyricsPreference()
                self.lyricsSourceName = result.sourceName
                self.isEstimatedLyrics = result.isEstimated
                self.hasExactWordTimings = result.hasNativeWordTimings
                // Immediately restore persisted audio sync calibration for previously played songs (< 1ms!)
                if !isUpgradeForSameTrack && !forceRefresh && (result.calibratedLeadOffset != 0 || result.calibratedBackingOffset != 0) {
                    self.autoVocalOffset = result.calibratedLeadOffset
                    self.autoBackingOffset = result.calibratedBackingOffset
                }
                if result.lines.isEmpty && !self.currentState.title.isEmpty {
                    let cleanT = self.fetcher.cleanTitle(self.currentState.title)
                    let cleanA = self.fetcher.cleanArtist(self.currentState.artist)
                    self.lyricsStatusText = cleanA.isEmpty ? cleanT : "\(cleanT) - \(cleanA)"
                }
                self.refreshDisplay()
            }
        }
    }

    func applyLyricsPreference() {
        activeLyrics = romanizeEnabled ? activeRomanizedLyrics : activeRawLyrics
        cachedActiveLineIndex = nil
    }

    // MARK: - Artwork Color Palette

    func resetArtworkPalette() {
        artworkIdentity = ""
        guard artworkPalette != nil else { return }
        artworkPalette = nil
        lyricsView.applyArtworkPalette(nil)
        notchWindowController?.applyArtworkPalette(nil)
    }

    func updateArtworkPaletteIfNeeded(from state: NowPlayingState, force: Bool) {
        guard artworkColorsEnabled else { return }
        let encoded = state.artworkData
        guard !encoded.isEmpty else { return }

        // Artwork payloads are megabytes; a cheap identity check avoids
        // re-decoding the same cover on every MediaRemote diff tick.
        // NSString.length and substringing are O(1)-ish, unlike String.count
        // which walks the whole base64 blob.
        let ns = encoded as NSString
        let head = ns.substring(to: min(24, ns.length))
        let tail = ns.substring(from: max(0, ns.length - 24))
        let identity = "\(ns.length)|\(head)|\(tail)"
        guard force || identity != artworkIdentity else { return }
        artworkIdentity = identity

        DispatchQueue.global(qos: .utility).async { [weak self] in
            guard let bytes = Data(base64Encoded: encoded) else { return }
            let palette = ArtworkPaletteExtractor.extract(from: bytes)
            DispatchQueue.main.async {
                guard let self = self,
                      self.artworkIdentity == identity,
                      self.artworkColorsEnabled else { return }
                self.artworkPalette = palette
                self.lyricsView.applyArtworkPalette(palette)
                self.notchWindowController?.applyArtworkPalette(palette)
            }
        }
    }

    func parseISO8601(_ str: String) -> Date? {
        let fmt1 = ISO8601DateFormatter()
        fmt1.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        if let d = fmt1.date(from: str) { return d }
        let fmt2 = ISO8601DateFormatter()
        fmt2.formatOptions = [.withInternetDateTime]
        return fmt2.date(from: str)
    }
}
