import Cocoa

final class AppDelegate: NSObject, NSApplicationDelegate, NSTouchBarDelegate, NSMenuDelegate {
    var statusItem: NSStatusItem!
    var mainMenu = NSMenu()
    var sigSources: [DispatchSourceSignal] = []

    let trayID = "com.user.TouchBarLyrics.tray"
    let lyricsItemID = NSTouchBarItem.Identifier("com.user.TouchBarLyrics.lyrics")
    var trayItem: NSCustomTouchBarItem!
    var lyricsTouchBar: NSTouchBar!
    var lyricsView: TouchBarLyricsView!
    var notchWindowController: NotchLyricsWindowController?
    var themeWindowController: ThemeEditorWindowController?

    var adapterProcess: Process?
    var adapterPipe: Pipe?
    var appleEventsPollTimer: Timer?
    var isUsingNativePoller = false
    let streamQueue = DispatchQueue(label: "com.user.TouchBarLyrics.stream", qos: .utility)
    var lineBuffer = Data()

    let fetcher = LyricsParserAndFetcher()
    let vocalSync = VocalAutoSyncEngine()

    var currentState = NowPlayingState()
    var currentTrackKey = ""
    var activeRawLyrics: [LyricLine] = []
    var activeRomanizedLyrics: [LyricLine] = []
    var activeLyrics: [LyricLine] = []
    var cachedActiveLineIndex: Int? = nil
    var lyricsSourceName = ""
    var isEstimatedLyrics = false
    var hasExactWordTimings = false
    var isFetchingLyrics = false
    var lyricsStatusText = L10n.tr("status.playInSafari")
    var autoVocalOffset: TimeInterval = 0
    var autoBackingOffset: TimeInterval = 0
    var artworkPalette: SongColorPalette?
    var artworkIdentity = ""

    var renderTimer: Timer?
    var renderTimerInterval: TimeInterval = 0
    var isModalPresented = false

    let defaults = UserDefaults.standard
    let keyAutoShow = "autoShowTouchBar"
    let keySafariOnly = "safariOnly"
    let keyAutoVocalSync = "autoVocalSyncEnabled"
    let keyRomanizeLyrics = "romanizeLyrics"
    let keyArtworkColors = "artworkColorsEnabled"
    let keyCharacterAnimation = "characterAnimationEnabled"
    let keyDisplayMode = "displayMode"

    var autoShowEnabled: Bool {
        get { defaults.object(forKey: keyAutoShow) == nil ? true : defaults.bool(forKey: keyAutoShow) }
        set { defaults.set(newValue, forKey: keyAutoShow) }
    }

    var safariOnlyEnabled: Bool {
        get { defaults.object(forKey: keySafariOnly) == nil ? true : defaults.bool(forKey: keySafariOnly) }
        set { defaults.set(newValue, forKey: keySafariOnly) }
    }

    var autoVocalSyncEnabled: Bool {
        get { defaults.object(forKey: keyAutoVocalSync) == nil ? true : defaults.bool(forKey: keyAutoVocalSync) }
        set { defaults.set(newValue, forKey: keyAutoVocalSync) }
    }

    var romanizeEnabled: Bool {
        get { defaults.object(forKey: keyRomanizeLyrics) == nil ? true : defaults.bool(forKey: keyRomanizeLyrics) }
        set { defaults.set(newValue, forKey: keyRomanizeLyrics) }
    }

    var artworkColorsEnabled: Bool {
        get { defaults.object(forKey: keyArtworkColors) == nil ? true : defaults.bool(forKey: keyArtworkColors) }
        set { defaults.set(newValue, forKey: keyArtworkColors) }
    }

    var characterAnimationEnabled: Bool {
        get { defaults.object(forKey: keyCharacterAnimation) == nil ? true : defaults.bool(forKey: keyCharacterAnimation) }
        set { defaults.set(newValue, forKey: keyCharacterAnimation) }
    }

    var displayMode: DisplayMode {
        get {
            if let raw = defaults.string(forKey: keyDisplayMode),
               let mode = DisplayMode(rawValue: raw) {
                return mode
            }
            // Auto-select Notch on MacBooks with a physical camera housing (no Touch Bar)
            if let screen = NSScreen.main ?? NSScreen.screens.first, screen.safeAreaInsets.top > 0 {
                return .notch
            }
            return .defaultMode
        }
        set { defaults.set(newValue.rawValue, forKey: keyDisplayMode) }
    }

    lazy var resolvedAdapterPaths: (script: String, framework: String)? = {
        let fm = FileManager.default
        var candidates: [(String, String)] = []
        if let resPath = Bundle.main.resourcePath {
            candidates.append((
                (resPath as NSString).appendingPathComponent("mediaremote-adapter.pl"),
                (resPath as NSString).appendingPathComponent("MediaRemoteAdapter.framework")
            ))
        }
        let appSup = (NSHomeDirectory() as NSString).appendingPathComponent("Library/Application Support/TouchBarLyrics/MediaRemoteAdapter")
        candidates.append((
            (appSup as NSString).appendingPathComponent("mediaremote-adapter.pl"),
            (appSup as NSString).appendingPathComponent("MediaRemoteAdapter.framework")
        ))
        candidates.append((
            "/Applications/Atoll.app/Contents/Resources/mediaremote-adapter.pl",
            "/Applications/Atoll.app/Contents/Resources/MediaRemoteAdapter.framework"
        ))
        return candidates.first { fm.isExecutableFile(atPath: $0.0) && fm.fileExists(atPath: $0.1) }
    }()

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let bundleID = Bundle.main.bundleIdentifier {
            let others = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
                .filter { $0.processIdentifier != ProcessInfo.processInfo.processIdentifier }
            if !others.isEmpty {
                NSApp.terminate(nil)
                return
            }
        }

        setupTerminationHandlers()
        setupStatusBar()
        setupTouchBar()

        vocalSync.syncMode = ThemeStore.shared.activeTheme.vocalSyncMode

        NotificationCenter.default.addObserver(
            forName: L10n.didChangeNotification,
            object: nil,
            queue: .main
        ) { [weak self] _ in
            guard let self = self else { return }
            if self.currentState.title.isEmpty {
                self.lyricsStatusText = L10n.tr(self.isUsingNativePoller ? "status.waitingMedia" : "status.playInSafari")
            }
            self.notchWindowController?.applyTheme(ThemeStore.shared.activeTheme)
            self.refreshDisplay()
        }

        ThemeStore.shared.onThemeChanged = { [weak self] theme in
            self?.vocalSync.syncMode = theme.vocalSyncMode
            if theme.vocalSyncMode == .manual {
                self?.autoVocalOffset = 0
                self?.autoBackingOffset = 0
            }
            self?.lyricsView.applyTheme(theme)
            self?.notchWindowController?.applyTheme(theme)
            self?.refreshDisplay()
        }

        vocalSync.onAutoOffsetUpdated = { [weak self] leadOffset, backingOffset, message in
            guard let self = self else { return }
            self.autoVocalOffset = leadOffset
            self.autoBackingOffset = backingOffset
            if !self.currentTrackKey.isEmpty && !self.activeLyrics.isEmpty && !self.isEstimatedLyrics {
                self.fetcher.updateCalibration(
                    forKey: self.currentTrackKey,
                    rawTitle: self.currentState.title,
                    rawArtist: self.currentState.artist,
                    leadOffset: leadOffset,
                    backingOffset: backingOffset,
                    bpm: self.vocalSync.currentBPM()
                )
            }
            NSLog("[TouchBarLyrics] vocal lead=%.2f backing=%.2f status=%@", leadOffset, backingOffset, message)
            self.refreshDisplay()
        }

        startMediaStream()
    }

    func applicationWillTerminate(_ notification: Notification) {
        stopRenderTimer()
        vocalSync.stop()
        stopMediaStream()
        DFRBridge.dismissSystemModalTouchBar(lyricsTouchBar)
        DFRBridge.setControlStripPresence(trayID, visible: false)
    }

    func setupTerminationHandlers() {
        for sig in [SIGTERM, SIGINT, SIGHUP] {
            signal(sig, SIG_IGN)
            let src = DispatchSource.makeSignalSource(signal: sig, queue: .main)
            src.setEventHandler { [weak self] in
                self?.vocalSync.stop()
                self?.stopMediaStream()
                NSApp.terminate(nil)
            }
            src.resume()
            sigSources.append(src)
        }
        NSWorkspace.shared.notificationCenter.addObserver(
            self,
            selector: #selector(handlePowerOff),
            name: NSWorkspace.willPowerOffNotification,
            object: nil
        )
    }

    @objc func handlePowerOff() {
        vocalSync.stop()
        stopMediaStream()
        NSApp.terminate(nil)
    }

    static func makeMenuBarTemplateIcon() -> NSImage {
        let img = NSImage(size: NSSize(width: 18, height: 18), flipped: false) { _ in
            NSColor.black.setStroke()
            NSColor.black.setFill()

            // Mini Notch pill with karaoke bar inside
            let notchPath = NSBezierPath(roundedRect: NSRect(x: 1.5, y: 9.0, width: 15.0, height: 7.2), xRadius: 2.8, yRadius: 2.8)
            notchPath.lineWidth = 1.4
            notchPath.stroke()

            let lyricSweep = NSBezierPath(roundedRect: NSRect(x: 4.0, y: 11.7, width: 8.2, height: 1.8), xRadius: 0.9, yRadius: 0.9)
            lyricSweep.fill()

            // Mini 5-bar waveform matching NotchLyrics logo
            let heights: [CGFloat] = [2.6, 4.4, 5.8, 4.4, 2.6]
            for (idx, h) in heights.enumerated() {
                let x = 3.2 + CGFloat(idx) * 2.55
                let bar = NSBezierPath(roundedRect: NSRect(x: x, y: 1.8, width: 1.4, height: h), xRadius: 0.7, yRadius: 0.7)
                bar.fill()
            }
            return true
        }
        img.isTemplate = true
        return img
    }

    func setupStatusBar() {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        if let button = statusItem.button {
            button.image = Self.makeMenuBarTemplateIcon()
            button.image?.accessibilityDescription = "NotchLyrics"
            button.toolTip = "NotchLyrics"
        }
        mainMenu.delegate = self
        statusItem.menu = mainMenu
    }

    func setupTouchBar() {
        DFRBridge.setShowsCloseBoxWhenFrontMost(true)

        let id = NSTouchBarItem.Identifier(trayID)
        trayItem = NSCustomTouchBarItem(identifier: id)
        let trayBtn = NSButton(title: "♫", target: self, action: #selector(presentModal))
        if let img = NSImage(systemSymbolName: "music.quarternote.3", accessibilityDescription: "Lyrics") {
            img.isTemplate = true
            trayBtn.image = img
            trayBtn.title = ""
        }
        trayItem.view = trayBtn
        DFRBridge.addSystemTrayItem(trayItem)
        DFRBridge.setControlStripPresence(trayID, visible: true)

        lyricsView = TouchBarLyricsView { [weak self] in
            self?.sendPlayPauseCommand()
        }
        lyricsView.characterAnimationEnabled = characterAnimationEnabled

        lyricsTouchBar = NSTouchBar()
        lyricsTouchBar.delegate = self
        lyricsTouchBar.defaultItemIdentifiers = [lyricsItemID]

        setupNotch()
    }

    func touchBar(_ touchBar: NSTouchBar, makeItemForIdentifier identifier: NSTouchBarItem.Identifier) -> NSTouchBarItem? {
        guard identifier == lyricsItemID else { return nil }
        let item = NSCustomTouchBarItem(identifier: identifier)
        item.view = lyricsView
        return item
    }

    func setupNotch() {
        let controller = NotchLyricsWindowController(
            onTogglePlayPause: { [weak self] in self?.sendPlayPauseCommand() },
            onSendCommand: { [weak self] command in self?.sendMediaRemoteCommand(command) }
        )
        controller.setCharacterAnimationEnabled(characterAnimationEnabled)
        notchWindowController = controller
        applyDisplayMode()
    }

    @objc func toggleTouchBarModal() {
        if isModalPresented {
            dismissModal()
        } else {
            presentModal()
        }
    }

    @objc func presentModal() {
        guard displayMode.showsTouchBar else { return }
        DFRBridge.presentSystemModalTouchBar(lyricsTouchBar, trayID: trayID)
        isModalPresented = true
        if currentState.playing {
            startRenderTimer()
        }
        refreshDisplay()
    }

    func dismissModal() {
        DFRBridge.dismissSystemModalTouchBar(lyricsTouchBar)
        isModalPresented = false
        if currentState.playing {
            startRenderTimer()
        }
    }

    func applyDisplayMode() {
        notchWindowController?.setVisible(displayMode.showsNotch)
        if !displayMode.showsTouchBar {
            dismissModal()
        }
        if currentState.playing {
            startRenderTimer()
        }
        refreshDisplay()
    }

    @objc func selectDisplayMode(_ sender: NSMenuItem) {
        guard let raw = sender.representedObject as? String,
              let mode = DisplayMode(rawValue: raw) else { return }
        displayMode = mode
        applyDisplayMode()
    }
}
