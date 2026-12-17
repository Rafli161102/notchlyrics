import Cocoa

extension AppDelegate {
    // MARK: - Menu Bar

    func menuWillOpen(_ menu: NSMenu) {
        mainMenu.removeAllItems()

        let trackInfo = currentState.title.isEmpty
            ? L10n.tr("status.noActiveTrack")
            : "\(fetcher.cleanTitle(currentState.title)) - \(fetcher.cleanArtist(currentState.artist))"
        let infoItem = NSMenuItem(title: trackInfo, action: nil, keyEquivalent: "")
        infoItem.isEnabled = false
        mainMenu.addItem(infoItem)

        let srcStr = lyricsSourceName.isEmpty
            ? L10n.tr("status.lyricsSource", "-")
            : L10n.tr("status.lyricsSource", lyricsSourceName)
        let srcItem = NSMenuItem(title: srcStr, action: nil, keyEquivalent: "")
        srcItem.isEnabled = false
        mainMenu.addItem(srcItem)

        let durMins = Int(currentState.duration) / 60
        let durSecs = Int(currentState.duration) % 60
        let bpmVal = Int(vocalSync.currentBPM().rounded())
        let bpmLabel = bpmVal >= 55 ? L10n.tr("status.bpmValue", bpmVal) : L10n.tr("status.readingBpm")
        let tempoStr = L10n.tr("status.tempoLine", bpmLabel, durMins, durSecs, Double(ThemeStore.shared.activeTheme.wordSpeedScale))
        let tempoItem = NSMenuItem(title: tempoStr, action: nil, keyEquivalent: "")
        tempoItem.isEnabled = false
        mainMenu.addItem(tempoItem)

        let syncLabel = autoVocalSyncEnabled ? vocalSync.statusDescription : L10n.tr("status.autoSyncOff")
        let syncInfo = NSMenuItem(title: syncLabel, action: nil, keyEquivalent: "")
        syncInfo.isEnabled = false
        mainMenu.addItem(syncInfo)

        mainMenu.addItem(NSMenuItem.separator())

        let showTitle = isModalPresented ? L10n.tr("menu.hideTouchBar") : L10n.tr("menu.showTouchBar")
        let showItem = NSMenuItem(title: showTitle, action: #selector(toggleTouchBarModal), keyEquivalent: "t")
        showItem.target = self
        mainMenu.addItem(showItem)

        let displayMenu = NSMenu()
        for mode in DisplayMode.allCases {
            let item = NSMenuItem(title: mode.displayName, action: #selector(selectDisplayMode(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = mode.rawValue
            item.state = displayMode == mode ? .on : .off
            displayMenu.addItem(item)
        }
        let displayParent = NSMenuItem(title: L10n.tr("menu.displayOn", displayMode.displayName), action: nil, keyEquivalent: "")
        displayParent.submenu = displayMenu
        mainMenu.addItem(displayParent)

        let notchStyleMenu = NSMenu()
        for ns in ThemeNotchStyle.allCases {
            let item = NSMenuItem(title: ns.displayName, action: #selector(selectNotchStyle(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = ns.rawValue
            item.state = (ThemeStore.shared.activeTheme.notchStyle == ns) ? .on : .off
            notchStyleMenu.addItem(item)
        }
        let notchParent = NSMenuItem(title: L10n.tr("menu.notchStyle", ThemeStore.shared.activeTheme.notchStyle.displayName), action: nil, keyEquivalent: "")
        notchParent.submenu = notchStyleMenu
        mainMenu.addItem(notchParent)

        let autoItem = NSMenuItem(title: L10n.tr("menu.autoShow"), action: #selector(toggleAutoShow), keyEquivalent: "a")
        autoItem.target = self
        autoItem.state = autoShowEnabled ? .on : .off
        mainMenu.addItem(autoItem)

        let safariItem = NSMenuItem(title: L10n.tr("menu.safariOnly"), action: #selector(toggleSafariOnly), keyEquivalent: "s")
        safariItem.target = self
        safariItem.state = safariOnlyEnabled ? .on : .off
        mainMenu.addItem(safariItem)

        let vocalItem = NSMenuItem(title: L10n.tr("menu.autoVocalSync"), action: #selector(toggleAutoVocalSync), keyEquivalent: "v")
        vocalItem.target = self
        vocalItem.state = autoVocalSyncEnabled ? .on : .off
        mainMenu.addItem(vocalItem)

        let syncModeMenu = NSMenu()
        for m in VocalSyncMode.allCases {
            let item = NSMenuItem(title: m.displayName, action: #selector(selectVocalSyncMode(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = m.rawValue
            item.state = (m == ThemeStore.shared.activeTheme.vocalSyncMode) ? .on : .off
            syncModeMenu.addItem(item)
        }
        let syncModeParent = NSMenuItem(title: L10n.tr("menu.syncMode", ThemeStore.shared.activeTheme.vocalSyncMode.displayName), action: nil, keyEquivalent: "")
        syncModeParent.submenu = syncModeMenu
        mainMenu.addItem(syncModeParent)

        let recalibrateItem = NSMenuItem(title: L10n.tr("menu.recalibrateSync"), action: #selector(recalibrateAutoSyncNow), keyEquivalent: "")
        recalibrateItem.target = self
        mainMenu.addItem(recalibrateItem)

        let resetSyncItem = NSMenuItem(title: L10n.tr("menu.resetSyncOffset"), action: #selector(resetAutoSyncOffset), keyEquivalent: "")
        resetSyncItem.target = self
        mainMenu.addItem(resetSyncItem)

        let refreshLyricsItem = NSMenuItem(title: L10n.tr("menu.refreshLyrics"), action: #selector(forceRefreshLyrics), keyEquivalent: "r")
        refreshLyricsItem.target = self
        refreshLyricsItem.isEnabled = !currentState.title.isEmpty
        mainMenu.addItem(refreshLyricsItem)

        let curOffset = ThemeStore.shared.activeTheme.karaokeOffsetSeconds
        let curOffsetLabel = String(format: "%+.2fs", curOffset)
        let offsetMenu = NSMenu()
        for (keyId, hundredths, key) in [
            ("menu.nudgeAhead50", 50, ""),
            ("menu.nudgeAhead25", 25, "]"),
            ("menu.nudgeAhead10", 10, ""),
            ("menu.nudgeAhead05", 5, ""),
            ("menu.nudgeBack05", -5, ""),
            ("menu.nudgeBack10", -10, ""),
            ("menu.nudgeBack25", -25, "["),
            ("menu.nudgeBack50", -50, "")
        ] {
            let item = NSMenuItem(title: L10n.tr(keyId), action: #selector(nudgeLyricsStep(_:)), keyEquivalent: key)
            item.target = self
            item.tag = hundredths
            offsetMenu.addItem(item)
        }
        offsetMenu.addItem(NSMenuItem.separator())
        let resetManualItem = NSMenuItem(title: L10n.tr("menu.resetManualOffset"), action: #selector(resetManualKaraokeOffset), keyEquivalent: "")
        resetManualItem.target = self
        offsetMenu.addItem(resetManualItem)

        let offsetParent = NSMenuItem(title: L10n.tr("menu.manualOffset", curOffsetLabel), action: nil, keyEquivalent: "")
        offsetParent.submenu = offsetMenu
        mainMenu.addItem(offsetParent)

        let romanizeItem = NSMenuItem(title: L10n.tr("menu.romanize"), action: #selector(toggleRomanizeLyrics), keyEquivalent: "l")
        romanizeItem.target = self
        romanizeItem.state = romanizeEnabled ? .on : .off
        mainMenu.addItem(romanizeItem)

        let charAnimItem = NSMenuItem(title: L10n.tr("menu.charAnim"), action: #selector(toggleCharacterAnimation), keyEquivalent: "h")
        charAnimItem.target = self
        charAnimItem.state = characterAnimationEnabled ? .on : .off
        mainMenu.addItem(charAnimItem)

        let artworkColorItem = NSMenuItem(title: L10n.tr("menu.artworkColors"), action: #selector(toggleArtworkColors), keyEquivalent: "w")
        artworkColorItem.target = self
        artworkColorItem.state = artworkColorsEnabled ? .on : .off
        mainMenu.addItem(artworkColorItem)

        mainMenu.addItem(NSMenuItem.separator())

        // Quick Theme Switcher submenu
        let themeMenu = NSMenu()
        for t in ThemeStore.shared.themes {
            let item = NSMenuItem(title: t.name, action: #selector(selectQuickTheme(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = t.id
            item.state = (t.id == ThemeStore.shared.activeTheme.id) ? .on : .off
            themeMenu.addItem(item)
        }
        themeMenu.addItem(NSMenuItem.separator())
        let customizeItem = NSMenuItem(title: L10n.tr("menu.customizeStudio"), action: #selector(openThemeEditor), keyEquivalent: ",")
        customizeItem.target = self
        themeMenu.addItem(customizeItem)

        let themeParent = NSMenuItem(title: L10n.tr("menu.theme", ThemeStore.shared.activeTheme.name), action: nil, keyEquivalent: "")
        themeParent.submenu = themeMenu
        mainMenu.addItem(themeParent)

        // Language Switcher submenu
        let langMenu = NSMenu()
        for lang in AppLanguage.allCases {
            let item = NSMenuItem(title: lang.displayName, action: #selector(selectAppLanguage(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = lang.rawValue
            item.state = (lang == L10n.currentLanguage) ? .on : .off
            langMenu.addItem(item)
        }
        let langParent = NSMenuItem(title: L10n.tr("menu.language", L10n.currentLanguage.displayName), action: nil, keyEquivalent: "")
        langParent.submenu = langMenu
        mainMenu.addItem(langParent)

        mainMenu.addItem(NSMenuItem.separator())

        let appVer = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "2.3.0"
        let aboutItem = NSMenuItem(title: L10n.tr("menu.about", appVer), action: #selector(showAboutDialog), keyEquivalent: "")
        aboutItem.target = self
        mainMenu.addItem(aboutItem)

        let quitItem = NSMenuItem(title: L10n.tr("menu.quit"), action: #selector(quitApp), keyEquivalent: "q")
        quitItem.target = self
        mainMenu.addItem(quitItem)
    }

    @objc func toggleAutoShow() {
        autoShowEnabled.toggle()
    }

    @objc func toggleSafariOnly() {
        safariOnlyEnabled.toggle()
    }

    @objc func toggleAutoVocalSync() {
        autoVocalSyncEnabled.toggle()
        if autoVocalSyncEnabled && currentState.playing {
            vocalSync.startIfNeeded()
        } else {
            vocalSync.stop()
            autoVocalOffset = 0
            autoBackingOffset = 0
        }
        refreshDisplay()
    }

    @objc func toggleRomanizeLyrics() {
        romanizeEnabled.toggle()
        applyLyricsPreference()
        refreshDisplay()
    }

    @objc func toggleCharacterAnimation() {
        characterAnimationEnabled.toggle()
        lyricsView.characterAnimationEnabled = characterAnimationEnabled
        notchWindowController?.setCharacterAnimationEnabled(characterAnimationEnabled)
        if currentState.playing {
            startRenderTimer()
        }
        refreshDisplay()
    }

    @objc func toggleArtworkColors() {
        artworkColorsEnabled.toggle()
        if artworkColorsEnabled {
            artworkIdentity = ""
            updateArtworkPaletteIfNeeded(from: currentState, force: true)
        } else {
            resetArtworkPalette()
        }
        refreshDisplay()
    }

    @objc func resetAutoSyncOffset() {
        vocalSync.resetOffsetManual()
        autoVocalOffset = 0
        autoBackingOffset = 0
        var t = ThemeStore.shared.activeTheme
        if t.karaokeOffsetSeconds != 0 {
            if t.isBuiltIn {
                t = ThemeStore.shared.duplicateTheme(t, newName: "\(t.name) Custom")
            }
            t.karaokeOffsetSeconds = 0
            ThemeStore.shared.upsertTheme(t, makeActive: true)
        }
        refreshDisplay()
    }

    @objc func forceRefreshLyrics() {
        guard !currentState.title.isEmpty else { return }
        fetcher.clearCacheEntry(forKey: currentTrackKey, rawTitle: currentState.title, rawArtist: currentState.artist)
        isFetchingLyrics = true
        lyricsSourceName = L10n.tr("status.searchingOnline")
        refreshDisplay()
        loadLyrics(for: currentState, forceRefresh: true)
    }

    @objc func selectAppLanguage(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let lang = AppLanguage(rawValue: raw) else { return }
        L10n.currentLanguage = lang
    }

    @objc func showAboutDialog() {
        let ver = (Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String) ?? "2.3.0"
        let build = (Bundle.main.object(forInfoDictionaryKey: "CFBundleVersion") as? String) ?? "3"
        let alert = NSAlert()
        alert.alertStyle = .informational
        alert.messageText = L10n.tr("about.title", ver, build)
        alert.informativeText = L10n.tr("about.body")
        alert.addButton(withTitle: L10n.tr("about.close"))
        alert.addButton(withTitle: L10n.tr("about.openReleases"))
        NSApp.activate(ignoringOtherApps: true)
        if alert.runModal() == .alertSecondButtonReturn,
           let url = URL(string: "https://github.com/Rafli161102/notchlyrics/releases") {
            NSWorkspace.shared.open(url)
        }
    }

    @objc func nudgeLyricsStep(_ sender: NSMenuItem) {
        adjustUserKaraokeOffset(by: Double(sender.tag) / 100.0)
    }

    @objc func resetManualKaraokeOffset() {
        var t = ThemeStore.shared.activeTheme
        if t.karaokeOffsetSeconds != 0 {
            if t.isBuiltIn {
                t = ThemeStore.shared.duplicateTheme(t, newName: "\(t.name) Custom")
            }
            t.karaokeOffsetSeconds = 0
            ThemeStore.shared.upsertTheme(t, makeActive: true)
        }
        cachedActiveLineIndex = nil
        refreshDisplay()
    }

    @objc func selectVocalSyncMode(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let mode = VocalSyncMode(rawValue: raw) else { return }
        var t = ThemeStore.shared.activeTheme
        if t.isBuiltIn {
            t = ThemeStore.shared.duplicateTheme(t, newName: "\(t.name) Custom")
        }
        t.vocalSyncMode = mode
        ThemeStore.shared.upsertTheme(t, makeActive: true)
    }

    @objc func recalibrateAutoSyncNow() {
        vocalSync.resetOffsetManual()
        autoVocalOffset = 0
        autoBackingOffset = 0
        if autoVocalSyncEnabled && currentState.playing && ThemeStore.shared.activeTheme.vocalSyncMode != .manual {
            vocalSync.startIfNeeded()
        }
        if !currentTrackKey.isEmpty && !activeLyrics.isEmpty && !isEstimatedLyrics {
            fetcher.updateCalibration(
                forKey: currentTrackKey,
                rawTitle: currentState.title,
                rawArtist: currentState.artist,
                leadOffset: 0,
                backingOffset: 0,
                bpm: vocalSync.currentBPM()
            )
        }
        refreshDisplay()
    }

    func adjustUserKaraokeOffset(by delta: TimeInterval) {
        var t = ThemeStore.shared.activeTheme
        if t.isBuiltIn {
            t = ThemeStore.shared.duplicateTheme(t, newName: "\(t.name) Custom")
        }
        let next = ((t.karaokeOffsetSeconds + delta) * 20.0).rounded() / 20.0
        t.karaokeOffsetSeconds = max(-2.5, min(2.5, next))
        ThemeStore.shared.upsertTheme(t, makeActive: true)
        cachedActiveLineIndex = nil
        refreshDisplay()
    }

    @objc func selectQuickTheme(_ sender: NSMenuItem) {
        guard let id = sender.representedObject as? String else { return }
        ThemeStore.shared.selectTheme(id: id)
    }

    @objc func selectNotchStyle(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let ns = ThemeNotchStyle(rawValue: raw) else { return }
        var t = ThemeStore.shared.activeTheme
        if t.isBuiltIn {
            t = ThemeStore.shared.duplicateTheme(t, newName: "\(t.name) Custom")
        }
        t.notchStyle = ns
        ThemeStore.shared.upsertTheme(t, makeActive: true)
    }

    @objc func openThemeEditor() {
        if themeWindowController == nil {
            themeWindowController = ThemeEditorWindowController()
            themeWindowController?.onRecalibrateSync = { [weak self] in
                self?.recalibrateAutoSyncNow()
            }
        }
        themeWindowController?.reloadFromStore()
        NSApp.activate(ignoringOtherApps: true)
        themeWindowController?.showWindow(nil)
        themeWindowController?.window?.makeKeyAndOrderFront(nil)
    }

    @objc func quitApp() {
        NSApp.terminate(nil)
    }
}
