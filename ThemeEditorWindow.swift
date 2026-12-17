import Cocoa

final class ThemeEditorWindowController: NSWindowController, NSWindowDelegate {
    let themePopup = NSPopUpButton()
    let languagePopup = NSPopUpButton()
    let nameField = NSTextField()
    let deleteButton = NSButton(title: L10n.tr("studio.deleteBtn"), target: nil, action: nil)
    weak var mainTabView: NSTabView?

    // Layout & Typography Controls
    let layoutModePopup = NSPopUpButton()
    let trackPosPopup = NSPopUpButton()
    let controlsPosPopup = NSPopUpButton()
    let eqPosPopup = NSPopUpButton()
    let eqStylePopup = NSPopUpButton()
    let backingPlacementPopup = NSPopUpButton()
    let textAlignPopup = NSPopUpButton()
    let progressPosPopup = NSPopUpButton()
    let fontPopup = NSPopUpButton()
    let customFontPopup = NSPopUpButton()
    let mainSizePopup = NSPopUpButton()
    let backingSizePopup = NSPopUpButton()
    let backingSpacingSlider = NSSlider(value: 1.0, minValue: -4.0, maxValue: 12.0, target: nil, action: nil)
    let backingSpacingValueLabel = NSTextField(labelWithString: "1 px")
    let paddingPopup = NSPopUpButton()
    let radiusPopup = NSPopUpButton()
    let tagPopup = NSPopUpButton()
    let notchStylePopup = NSPopUpButton()
    let showBorderCheck = NSButton(checkboxWithTitle: L10n.tr("studio.label.showBorder"), target: nil, action: nil)

    // Color Pickers & Hex Inputs
    let bgWell = NSColorWell()
    let borderWell = NSColorWell()
    let mainWell = NSColorWell()
    let backingWell = NSColorWell()
    let upcomingWell = NSColorWell()
    let accentWell = NSColorWell()
    let trackWell = NSColorWell()
    let colorSyncPopup = NSPopUpButton()

    var onRecalibrateSync: (() -> Void)?

    // Animation & Karaoke Tempo Controls
    let lineTransPopup = NSPopUpButton()
    let wordAnimPopup = NSPopUpButton()
    let vocalSyncModePopup = NSPopUpButton()
    let wordSpeedSlider = NSSlider(value: 1.0, minValue: 0.40, maxValue: 2.20, target: nil, action: nil)
    let wordSpeedValueLabel = NSTextField(labelWithString: "1.00x")
    let karaokeOffsetSlider = NSSlider(value: 0.0, minValue: -2.50, maxValue: 2.50, target: nil, action: nil)
    let karaokeOffsetValueLabel = NSTextField(labelWithString: "0.00s")
    let backingOffsetSlider = NSSlider(value: 0.0, minValue: -1.50, maxValue: 1.50, target: nil, action: nil)
    let backingOffsetValueLabel = NSTextField(labelWithString: "0.00s")
    let animSpeedSlider = NSSlider(value: 1.0, minValue: 0.50, maxValue: 2.00, target: nil, action: nil)
    let animSpeedValueLabel = NSTextField(labelWithString: "1.00x")

    let contrastLabel = NSTextField(labelWithString: "")
    var previewView: TouchBarLyricsView!
    var previewTimer: Timer?
    var previewTick: Int = 0

    var editingTheme: TouchBarTheme = ThemeStore.shared.activeTheme

    let previewSamples: [(main: String, bg: String)] = [
        ("I just wanna be part of your symphony", "will you hold me tight"),
        ("When you hold me tight and never let go", "never let go, oh")
    ]

    init() {
        let win = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 576, height: 636),
            styleMask: [.titled, .closable],
            backing: .buffered,
            defer: false
        )
        win.title = L10n.tr("studio.windowTitle")
        win.center()
        win.isReleasedWhenClosed = false
        super.init(window: win)
        win.delegate = self
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(onLanguageDidChange),
            name: L10n.didChangeNotification,
            object: nil
        )
        setupUI()
        reloadFromStore()
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    override func cancelOperation(_ sender: Any?) {
        window?.close()
    }

    override func showWindow(_ sender: Any?) {
        super.showWindow(sender)
        startPreviewAnimation()
    }

    func windowWillClose(_ notification: Notification) {
        stopPreviewAnimation()
    }

    func startPreviewAnimation() {
        guard previewTimer == nil else { return }
        let t = Timer.scheduledTimer(withTimeInterval: 0.05, repeats: true) { [weak self] _ in
            self?.stepPreview()
        }
        RunLoop.main.add(t, forMode: .common)
        previewTimer = t
    }

    func stopPreviewAnimation() {
        previewTimer?.invalidate()
        previewTimer = nil
    }

    func stepPreview() {
        previewTick = (previewTick + 1) % 160
        let sampleIdx = (previewTick < 80) ? 0 : 1
        let localTick = previewTick % 80
        let rawLineProg = Double(localTick) / 62.0
        let lineProg = CGFloat(min(1.0, rawLineProg * Double(editingTheme.wordSpeedScale)))
        let songProg = CGFloat(previewTick) / 160.0
        let vEnergy = CGFloat(0.45 + 0.40 * sin(Double(previewTick) * 0.25))

        let showBG = (lineProg >= 0.30)
        let bgProg = showBG ? CGFloat(min(1.0, (lineProg - 0.30) / 0.70)) : 0.0
        previewView.update(
            trackTitle: "Symphony",
            mainText: previewSamples[sampleIdx].main,
            backingText: showBG ? previewSamples[sampleIdx].bg : nil,
            songProgress: songProg,
            lineProgress: lineProg,
            backingLineProgress: bgProg,
            vocalEnergy: vEnergy,
            backingVocalEnergy: vEnergy * 0.9,
            isPlaying: true,
            isVocalSynced: true,
            songPalette: nil
        )
    }

    func reloadFromStore() {
        themePopup.removeAllItems()
        for t in ThemeStore.shared.themes {
            themePopup.addItem(withTitle: t.name)
        }
        editingTheme = ThemeStore.shared.activeTheme
        if let idx = ThemeStore.shared.themes.firstIndex(where: { $0.id == editingTheme.id }) {
            themePopup.selectItem(at: idx)
        }
        populateFields(from: editingTheme)
    }

    func populateFields(from t: TouchBarTheme) {
        nameField.stringValue = t.name
        nameField.isEnabled = !t.isBuiltIn
        deleteButton.isEnabled = !t.isBuiltIn

        bgWell.color = NSColor(hex: t.backgroundHex)
        borderWell.color = NSColor(hex: t.borderHex)
        mainWell.color = NSColor(hex: t.mainTextHex)
        backingWell.color = NSColor(hex: t.backingTextHex)
        upcomingWell.color = t.upcomingTextHex.isEmpty
            ? NSColor(hex: t.mainTextHex).withAlphaComponent(0.50)
            : NSColor(hex: t.upcomingTextHex)
        accentWell.color = NSColor(hex: t.accentHex)
        trackWell.color = NSColor(hex: t.trackTextHex)

        if let idx = ThemeLayoutMode.allCases.firstIndex(of: t.layoutMode) { layoutModePopup.selectItem(at: idx) }
        if let idx = ThemeSlotPosition.allCases.firstIndex(of: t.trackTitlePosition) { trackPosPopup.selectItem(at: idx) }
        if let idx = ThemeSlotPosition.allCases.firstIndex(of: t.controlsPosition) { controlsPosPopup.selectItem(at: idx) }
        if let idx = ThemeSlotPosition.allCases.firstIndex(of: t.eqPosition) { eqPosPopup.selectItem(at: idx) }
        if let idx = ThemeEQStyle.allCases.firstIndex(of: t.eqStyle) { eqStylePopup.selectItem(at: idx) }
        if let idx = ThemeBackingPlacement.allCases.firstIndex(of: t.backingPlacement) { backingPlacementPopup.selectItem(at: idx) }
        if let idx = ThemeTextAlign.allCases.firstIndex(of: t.textAlignment) { textAlignPopup.selectItem(at: idx) }
        if let idx = ThemeProgressPosition.allCases.firstIndex(of: t.progressPosition) { progressPosPopup.selectItem(at: idx) }
        if let idx = ThemeFontStyle.allCases.firstIndex(of: t.fontStyle) { fontPopup.selectItem(at: idx) }
        if !t.customFontName.isEmpty, let cIdx = customFontPopup.itemTitles.firstIndex(of: t.customFontName) {
            customFontPopup.selectItem(at: cIdx)
        } else {
            customFontPopup.selectItem(at: 0)
        }
        if let idx = ThemeColorSyncMode.allCases.firstIndex(of: t.colorSyncMode) { colorSyncPopup.selectItem(at: idx) }
        if let idx = ThemeLineTransition.allCases.firstIndex(of: t.lineTransition) { lineTransPopup.selectItem(at: idx) }
        if let idx = ThemeWordAnimation.allCases.firstIndex(of: t.wordAnimation) { wordAnimPopup.selectItem(at: idx) }
        if let idx = ThemeNotchStyle.allCases.firstIndex(of: t.notchStyle) { notchStylePopup.selectItem(at: idx) }

        mainSizePopup.selectItem(at: t.mainFontSize <= 12.0 ? 0 : (t.mainFontSize <= 13.8 ? 1 : 2))
        backingSizePopup.selectItem(at: t.backingFontSize <= 8.5 ? 0 : (t.backingFontSize <= 9.5 ? 1 : (t.backingFontSize <= 10.8 ? 2 : 3)))
        backingSpacingSlider.doubleValue = Double(t.backingSpacing)
        backingSpacingValueLabel.stringValue = Self.formatSpacing(t.backingSpacing)
        paddingPopup.selectItem(at: t.horizontalPadding <= 5.5 ? 0 : (t.horizontalPadding <= 11.0 ? 1 : 2))
        radiusPopup.selectItem(at: t.cornerRadius <= 1 ? 0 : (t.cornerRadius <= 4 ? 1 : 2))
        if let tIdx = tagPopup.itemTitles.firstIndex(of: t.backingTag) { tagPopup.selectItem(at: tIdx) }

        if let idx = VocalSyncMode.allCases.firstIndex(of: t.vocalSyncMode) { vocalSyncModePopup.selectItem(at: idx) }
        wordSpeedSlider.doubleValue = Double(t.wordSpeedScale)
        wordSpeedValueLabel.stringValue = String(format: "%.2fx", t.wordSpeedScale)
        karaokeOffsetSlider.doubleValue = t.karaokeOffsetSeconds
        karaokeOffsetValueLabel.stringValue = String(format: "%+.2fs", t.karaokeOffsetSeconds)
        backingOffsetSlider.doubleValue = t.backingOffsetSeconds
        backingOffsetValueLabel.stringValue = String(format: "%+.2fs", t.backingOffsetSeconds)
        animSpeedSlider.doubleValue = Double(t.animationSpeed)
        animSpeedValueLabel.stringValue = String(format: "%.2fx", t.animationSpeed)

        showBorderCheck.state = t.showBorder ? .on : .off

        updateContrastInfo(for: t)
        previewView.applyTheme(t)
    }

    func collectEditedTheme() -> TouchBarTheme {
        var t = editingTheme
        if !t.isBuiltIn {
            let trimmed = nameField.stringValue.trimmingCharacters(in: .whitespacesAndNewlines)
            if !trimmed.isEmpty { t.name = trimmed }
        }
        t.backgroundHex = bgWell.color.hexString
        t.borderHex = borderWell.color.hexString
        t.mainTextHex = mainWell.color.hexString
        t.backingTextHex = backingWell.color.hexString
        t.upcomingTextHex = upcomingWell.color.hexString
        t.accentHex = accentWell.color.hexString
        t.trackTextHex = trackWell.color.hexString

        let prevMode = t.layoutMode
        let selectedMode = ThemeLayoutMode.allCases[max(0, layoutModePopup.indexOfSelectedItem)]
        if selectedMode != prevMode {
            // Apply preset slot ergonomics when user picks a layout preset, while staying overridable afterward
            t.layoutMode = selectedMode
            switch selectedMode {
            case .standard:
                t.trackTitlePosition = .left
                t.controlsPosition = .right
                t.eqPosition = .left
                t.textAlignment = .center
            case .centeredMinimal:
                t.trackTitlePosition = .hidden
                t.controlsPosition = .right
                t.eqPosition = .left
                t.textAlignment = .center
            case .rightFlow:
                t.trackTitlePosition = .right
                t.controlsPosition = .right
                t.eqPosition = .left
                t.textAlignment = .left
            case .lyricsOnly:
                t.trackTitlePosition = .hidden
                t.controlsPosition = .hidden
                t.eqPosition = .hidden
                t.textAlignment = .center
            }
        } else {
            t.layoutMode = selectedMode
            t.trackTitlePosition = ThemeSlotPosition.allCases[max(0, trackPosPopup.indexOfSelectedItem)]
            t.controlsPosition = ThemeSlotPosition.allCases[max(0, controlsPosPopup.indexOfSelectedItem)]
            t.eqPosition = ThemeSlotPosition.allCases[max(0, eqPosPopup.indexOfSelectedItem)]
            t.textAlignment = ThemeTextAlign.allCases[max(0, textAlignPopup.indexOfSelectedItem)]
        }

        t.showTrackTitle = (t.trackTitlePosition != .hidden)
        t.eqStyle = ThemeEQStyle.allCases[max(0, eqStylePopup.indexOfSelectedItem)]
        t.backingPlacement = ThemeBackingPlacement.allCases[max(0, backingPlacementPopup.indexOfSelectedItem)]
        t.progressPosition = ThemeProgressPosition.allCases[max(0, progressPosPopup.indexOfSelectedItem)]
        t.showProgressBar = (t.progressPosition != .hidden)

        let chosenFontStyle = ThemeFontStyle.allCases[max(0, fontPopup.indexOfSelectedItem)]
        if chosenFontStyle != t.fontStyle {
            t.fontStyle = chosenFontStyle
            t.customFontName = ""
            customFontPopup.selectItem(at: 0)
        } else {
            t.fontStyle = chosenFontStyle
            let customIdx = customFontPopup.indexOfSelectedItem
            t.customFontName = (customIdx > 0) ? (customFontPopup.titleOfSelectedItem ?? "") : ""
        }
        t.mainFontSize = [11.5, 13.0, 14.5][max(0, min(2, mainSizePopup.indexOfSelectedItem))]
        t.backingFontSize = [8.0, 9.0, 10.0, 11.5][max(0, min(3, backingSizePopup.indexOfSelectedItem))]
        t.backingSpacing = CGFloat((backingSpacingSlider.doubleValue * 2.0).rounded() / 2.0)
        t.horizontalPadding = [4.0, 8.0, 16.0][max(0, min(2, paddingPopup.indexOfSelectedItem))]
        t.cornerRadius = [0.0, 4.0, 6.0][max(0, min(2, radiusPopup.indexOfSelectedItem))]
        t.backingTag = tagPopup.titleOfSelectedItem ?? "BG ·"
        t.showBorder = (showBorderCheck.state == .on)

        t.colorSyncMode = ThemeColorSyncMode.allCases[max(0, colorSyncPopup.indexOfSelectedItem)]
        t.notchStyle = ThemeNotchStyle.allCases[max(0, notchStylePopup.indexOfSelectedItem)]
        t.lineTransition = ThemeLineTransition.allCases[max(0, lineTransPopup.indexOfSelectedItem)]
        t.wordAnimation = ThemeWordAnimation.allCases[max(0, wordAnimPopup.indexOfSelectedItem)]
        t.vocalSyncMode = VocalSyncMode.allCases[max(0, vocalSyncModePopup.indexOfSelectedItem)]
        t.wordSpeedScale = CGFloat((wordSpeedSlider.doubleValue * 20.0).rounded() / 20.0)
        t.karaokeOffsetSeconds = (karaokeOffsetSlider.doubleValue * 20.0).rounded() / 20.0
        t.backingOffsetSeconds = (backingOffsetSlider.doubleValue * 20.0).rounded() / 20.0
        t.animationSpeed = CGFloat((animSpeedSlider.doubleValue * 20.0).rounded() / 20.0)
        return t
    }

    static func formatSpacing(_ px: CGFloat) -> String {
        let rounded = (px * 2.0).rounded() / 2.0
        if abs(rounded - rounded.rounded()) < 0.01 {
            return String(format: "%.0f px", rounded)
        }
        return String(format: "%.1f px", rounded)
    }

    @objc func onSliderChanged(_ sender: NSSlider) {
        let ws = (wordSpeedSlider.doubleValue * 20.0).rounded() / 20.0
        let off = (karaokeOffsetSlider.doubleValue * 20.0).rounded() / 20.0
        let bgOff = (backingOffsetSlider.doubleValue * 20.0).rounded() / 20.0
        let ans = (animSpeedSlider.doubleValue * 20.0).rounded() / 20.0
        let gap = CGFloat((backingSpacingSlider.doubleValue * 2.0).rounded() / 2.0)
        wordSpeedValueLabel.stringValue = String(format: "%.2fx", ws)
        karaokeOffsetValueLabel.stringValue = String(format: "%+.2fs", off)
        backingOffsetValueLabel.stringValue = String(format: "%+.2fs", bgOff)
        animSpeedValueLabel.stringValue = String(format: "%.2fx", ans)
        backingSpacingValueLabel.stringValue = Self.formatSpacing(gap)
        onFieldEdited()
    }

    @objc func onBackingSpacingStep(_ sender: NSButton) {
        let next = (backingSpacingSlider.doubleValue + Double(sender.tag)).rounded()
        backingSpacingSlider.doubleValue = max(-4.0, min(12.0, next))
        onSliderChanged(backingSpacingSlider)
    }

    @objc func onOffsetStepButton(_ sender: NSButton) {
        let next = karaokeOffsetSlider.doubleValue + Double(sender.tag) / 100.0
        karaokeOffsetSlider.doubleValue = max(-2.50, min(2.50, next))
        onSliderChanged(karaokeOffsetSlider)
    }

    @objc func onSpeedPresetButton(_ sender: NSButton) {
        wordSpeedSlider.doubleValue = Double(sender.tag) / 100.0
        onSliderChanged(wordSpeedSlider)
    }

    @objc func onResetTempo() {
        wordSpeedSlider.doubleValue = 1.0
        karaokeOffsetSlider.doubleValue = 0.0
        backingOffsetSlider.doubleValue = 0.0
        animSpeedSlider.doubleValue = 1.0
        onSliderChanged(wordSpeedSlider)
    }

    @objc func onRecalibrateSyncTapped() {
        onRecalibrateSync?()
    }

    func updateContrastInfo(for t: TouchBarTheme) {
        let bg = NSColor(hex: t.backgroundHex)
        let mainRatio = NSColor(hex: t.mainTextHex).contrastRatio(with: bg)
        let bgRatio = NSColor(hex: t.backingTextHex).contrastRatio(with: bg)
        let status = (mainRatio >= 4.5 && bgRatio >= 4.5) ? L10n.tr("studio.contrast.pass") : L10n.tr("studio.contrast.fail")
        contrastLabel.stringValue = L10n.tr("studio.contrast.summary", mainRatio, bgRatio, status)
        contrastLabel.textColor = (mainRatio >= 4.5 && bgRatio >= 4.5) ? .secondaryLabelColor : .systemOrange
    }

    @objc func onSelectLanguage() {
        let idx = languagePopup.indexOfSelectedItem
        guard idx >= 0, idx < AppLanguage.allCases.count else { return }
        L10n.currentLanguage = AppLanguage.allCases[idx]
    }

    @objc func onLanguageDidChange() {
        let selectedTabID = mainTabView?.selectedTabViewItem?.identifier as? String
        setupUI()
        reloadFromStore()
        if let id = selectedTabID, let tv = mainTabView {
            tv.selectTabViewItem(withIdentifier: id)
        }
        if window?.isVisible == true {
            startPreviewAnimation()
        }
    }

    @objc func onSelectTheme() {
        let idx = themePopup.indexOfSelectedItem
        guard idx >= 0, idx < ThemeStore.shared.themes.count else { return }
        let selected = ThemeStore.shared.themes[idx]
        ThemeStore.shared.selectTheme(id: selected.id)
        editingTheme = selected
        populateFields(from: selected)
    }

    @objc func onFieldEdited() {
        var updated = collectEditedTheme()
        if updated.isBuiltIn {
            let customName = "\(updated.name) Custom"
            updated = ThemeStore.shared.duplicateTheme(updated, newName: customName)
            editingTheme = updated
            reloadFromStore()
            return
        }
        editingTheme = updated
        populateFields(from: updated)
        ThemeStore.shared.upsertTheme(updated, makeActive: true)
    }

    @objc func onDuplicateTheme() {
        let count = ThemeStore.shared.themes.filter { !$0.isBuiltIn }.count + 1
        let created = ThemeStore.shared.duplicateTheme(editingTheme, newName: "Custom \(count)")
        editingTheme = created
        reloadFromStore()
    }

    @objc func onDeleteTheme() {
        guard !editingTheme.isBuiltIn else { return }
        ThemeStore.shared.deleteTheme(id: editingTheme.id)
        reloadFromStore()
    }

    @objc func onResetPresets() {
        ThemeStore.shared.resetBuiltIns()
        reloadFromStore()
    }

    @objc func onOpenJSON() {
        ThemeStore.shared.save()
        NSWorkspace.shared.open(URL(fileURLWithPath: ThemeStore.shared.themesFilePath))
    }

    @objc func onSave() {
        let updated = collectEditedTheme()
        ThemeStore.shared.upsertTheme(updated, makeActive: true)
        window?.close()
    }
}
