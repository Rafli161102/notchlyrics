import Cocoa

extension ThemeEditorWindowController {
    func setupUI() {
        guard let content = window?.contentView else { return }
        content.subviews.forEach { $0.removeFromSuperview() }
        window?.title = L10n.tr("studio.windowTitle")
        deleteButton.title = L10n.tr("studio.deleteBtn")
        showBorderCheck.title = L10n.tr("studio.label.showBorder")

        let root = NSStackView()
        root.orientation = .vertical
        root.alignment = .leading
        root.spacing = 10
        root.edgeInsets = NSEdgeInsets(top: 14, left: 18, bottom: 14, right: 18)
        root.translatesAutoresizingMaskIntoConstraints = false
        content.addSubview(root)

        NSLayoutConstraint.activate([
            root.topAnchor.constraint(equalTo: content.topAnchor),
            root.leadingAnchor.constraint(equalTo: content.leadingAnchor),
            root.trailingAnchor.constraint(equalTo: content.trailingAnchor),
            root.bottomAnchor.constraint(equalTo: content.bottomAnchor)
        ])

        // 1. Live Touch Bar Preview Strip (Animated)
        previewView = TouchBarLyricsView {}
        previewView.translatesAutoresizingMaskIntoConstraints = false
        root.addArrangedSubview(previewView)
        NSLayoutConstraint.activate([
            previewView.widthAnchor.constraint(equalToConstant: 524),
            previewView.heightAnchor.constraint(equalToConstant: 32)
        ])
        stepPreview()

        // 2. Language Bar + Preset & Name Bar
        languagePopup.removeAllItems()
        for lang in AppLanguage.allCases {
            languagePopup.addItem(withTitle: lang.displayName)
        }
        if let lIdx = AppLanguage.allCases.firstIndex(of: L10n.currentLanguage) {
            languagePopup.selectItem(at: lIdx)
        }
        languagePopup.target = self
        languagePopup.action = #selector(onSelectLanguage)

        let langRow = NSStackView()
        langRow.orientation = .horizontal
        langRow.spacing = 8
        langRow.addArrangedSubview(NSTextField(labelWithString: L10n.tr("studio.languageLabel")))
        langRow.addArrangedSubview(languagePopup)
        root.addArrangedSubview(langRow)

        let topBar = NSStackView()
        topBar.orientation = .horizontal
        topBar.spacing = 8
        themePopup.target = self
        themePopup.action = #selector(onSelectTheme)
        nameField.placeholderString = L10n.tr("studio.themeNamePlaceholder")
        nameField.target = self
        nameField.action = #selector(onFieldEdited)
        let dupBtn = NSButton(title: L10n.tr("studio.duplicateBtn"), target: self, action: #selector(onDuplicateTheme))
        deleteButton.target = self
        deleteButton.action = #selector(onDeleteTheme)

        topBar.addArrangedSubview(NSTextField(labelWithString: L10n.tr("studio.themeLabel")))
        topBar.addArrangedSubview(themePopup)
        topBar.addArrangedSubview(nameField)
        nameField.widthAnchor.constraint(equalToConstant: 120).isActive = true
        topBar.addArrangedSubview(dupBtn)
        topBar.addArrangedSubview(deleteButton)
        root.addArrangedSubview(topBar)

        // 3. Clean 3-Tab Studio (Layout | Colors | Animation)
        let tabs = NSTabView()
        tabs.translatesAutoresizingMaskIntoConstraints = false
        self.mainTabView = tabs

        let layoutTab = NSTabViewItem(identifier: "layout")
        layoutTab.label = L10n.tr("studio.tab.layout")
        layoutTab.view = buildLayoutTab()

        let colorTab = NSTabViewItem(identifier: "colors")
        colorTab.label = L10n.tr("studio.tab.colors")
        colorTab.view = buildColorTab()

        let animTab = NSTabViewItem(identifier: "anim")
        animTab.label = L10n.tr("studio.tab.animation")
        animTab.view = buildAnimationTab()

        tabs.addTabViewItem(layoutTab)
        tabs.addTabViewItem(colorTab)
        tabs.addTabViewItem(animTab)
        root.addArrangedSubview(tabs)
        NSLayoutConstraint.activate([
            tabs.widthAnchor.constraint(equalToConstant: 540),
            tabs.heightAnchor.constraint(equalToConstant: 356)
        ])

        contrastLabel.font = NSFont.systemFont(ofSize: 11)
        contrastLabel.textColor = .secondaryLabelColor
        root.addArrangedSubview(contrastLabel)

        // Footer buttons
        let footer = NSStackView()
        footer.orientation = .horizontal
        footer.spacing = 10
        let openJsonBtn = NSButton(title: L10n.tr("studio.btn.openJson"), target: self, action: #selector(onOpenJSON))
        let resetBuiltInBtn = NSButton(title: L10n.tr("studio.btn.resetPresets"), target: self, action: #selector(onResetPresets))
        let saveBtn = NSButton(title: L10n.tr("studio.btn.saveApply"), target: self, action: #selector(onSave))
        saveBtn.keyEquivalent = "\r"
        footer.addArrangedSubview(openJsonBtn)
        footer.addArrangedSubview(resetBuiltInBtn)
        footer.addArrangedSubview(saveBtn)
        root.addArrangedSubview(footer)
    }

    func configurePopup(_ popup: NSPopUpButton, titles: [String]) {
        popup.removeAllItems()
        for t in titles { popup.addItem(withTitle: t) }
        popup.target = self
        popup.action = #selector(onFieldEdited)
    }

    func buildLayoutTab() -> NSView {
        configurePopup(layoutModePopup, titles: ThemeLayoutMode.allCases.map { $0.displayName })
        configurePopup(trackPosPopup, titles: ThemeSlotPosition.allCases.map { $0.displayName })
        configurePopup(controlsPosPopup, titles: ThemeSlotPosition.allCases.map { $0.displayName })
        configurePopup(eqPosPopup, titles: ThemeSlotPosition.allCases.map { $0.displayName })
        configurePopup(eqStylePopup, titles: ThemeEQStyle.allCases.map { $0.displayName })
        configurePopup(backingPlacementPopup, titles: ThemeBackingPlacement.allCases.map { $0.displayName })
        configurePopup(textAlignPopup, titles: ThemeTextAlign.allCases.map { $0.displayName })
        configurePopup(progressPosPopup, titles: ThemeProgressPosition.allCases.map { $0.displayName })
        configurePopup(fontPopup, titles: ThemeFontStyle.allCases.map { $0.displayName })
        var systemFontTitles = [L10n.tr("studio.font.presetDefault")]
        systemFontTitles.append(contentsOf: NSFontManager.shared.availableFontFamilies.sorted())
        configurePopup(customFontPopup, titles: systemFontTitles)
        customFontPopup.widthAnchor.constraint(lessThanOrEqualToConstant: 155).isActive = true

        configurePopup(mainSizePopup, titles: ["11.5 pt", "13.0 pt", "14.5 pt"])
        configurePopup(backingSizePopup, titles: ["8.0 pt", "9.0 pt", "10.0 pt", "11.5 pt"])

        backingSpacingSlider.isContinuous = true
        backingSpacingSlider.target = self
        backingSpacingSlider.action = #selector(onSliderChanged(_:))
        backingSpacingSlider.widthAnchor.constraint(equalToConstant: 78).isActive = true
        backingSpacingValueLabel.font = NSFont.monospacedDigitSystemFont(ofSize: 11, weight: .medium)
        backingSpacingValueLabel.widthAnchor.constraint(equalToConstant: 38).isActive = true

        let decGapBtn = NSButton(title: "-", target: self, action: #selector(onBackingSpacingStep(_:)))
        decGapBtn.tag = -1
        decGapBtn.controlSize = .mini
        let incGapBtn = NSButton(title: "+", target: self, action: #selector(onBackingSpacingStep(_:)))
        incGapBtn.tag = 1
        incGapBtn.controlSize = .mini
        let spacingControlRow = NSStackView(views: [backingSpacingSlider, backingSpacingValueLabel, decGapBtn, incGapBtn])
        spacingControlRow.orientation = .horizontal
        spacingControlRow.spacing = 4

        configurePopup(paddingPopup, titles: [L10n.tr("studio.pad.tight"), L10n.tr("studio.pad.standard"), L10n.tr("studio.pad.wide")])
        configurePopup(radiusPopup, titles: [L10n.tr("studio.radius.sharp"), L10n.tr("studio.radius.tactile"), L10n.tr("studio.radius.rounded")])
        configurePopup(tagPopup, titles: ["BG ·", "[BG]", "↳"])
        configurePopup(notchStylePopup, titles: ThemeNotchStyle.allCases.map { $0.displayName })

        showBorderCheck.target = self
        showBorderCheck.action = #selector(onFieldEdited)

        let rows: [(String, NSView, String, NSView)] = [
            (L10n.tr("studio.label.layoutMode"), layoutModePopup, L10n.tr("studio.label.textAlign"), textAlignPopup),
            (L10n.tr("studio.label.trackPos"), trackPosPopup, L10n.tr("studio.label.controlsPos"), controlsPosPopup),
            (L10n.tr("studio.label.eqPos"), eqPosPopup, L10n.tr("studio.label.eqStyle"), eqStylePopup),
            (L10n.tr("studio.label.backingPlacement"), backingPlacementPopup, L10n.tr("studio.label.progressPos"), progressPosPopup),
            (L10n.tr("studio.label.font"), fontPopup, L10n.tr("studio.label.customFont"), customFontPopup),
            (L10n.tr("studio.label.mainSize"), mainSizePopup, L10n.tr("studio.label.backingSize"), backingSizePopup),
            (L10n.tr("studio.label.backingSpacing"), spacingControlRow, L10n.tr("studio.label.backingTag"), tagPopup),
            (L10n.tr("studio.label.padding"), paddingPopup, L10n.tr("studio.label.radius"), radiusPopup),
            (L10n.tr("studio.label.notchStyle"), notchStylePopup, L10n.tr("studio.label.showBorder"), showBorderCheck)
        ]

        let grid = NSGridView(numberOfColumns: 4, rows: rows.count)
        grid.rowSpacing = 6
        grid.columnSpacing = 10
        for (r, row) in rows.enumerated() {
            grid.cell(atColumnIndex: 0, rowIndex: r).contentView = NSTextField(labelWithString: row.0)
            grid.cell(atColumnIndex: 1, rowIndex: r).contentView = row.1
            grid.cell(atColumnIndex: 2, rowIndex: r).contentView = NSTextField(labelWithString: row.2)
            grid.cell(atColumnIndex: 3, rowIndex: r).contentView = row.3
        }

        let box = NSStackView(views: [grid])
        box.orientation = .vertical
        box.alignment = .leading
        box.spacing = 10
        box.edgeInsets = NSEdgeInsets(top: 10, left: 12, bottom: 8, right: 12)
        return box
    }

    func buildColorTab() -> NSView {
        configurePopup(colorSyncPopup, titles: ThemeColorSyncMode.allCases.map { $0.displayName })

        let grid = NSGridView(numberOfColumns: 4, rows: 4)
        grid.rowSpacing = 12
        grid.columnSpacing = 12

        let pairs: [(Int, Int, String, NSControl)] = [
            (0, 0, L10n.tr("studio.color.bg"), bgWell), (0, 2, L10n.tr("studio.color.border"), borderWell),
            (1, 0, L10n.tr("studio.color.main"), mainWell), (1, 2, L10n.tr("studio.color.backing"), backingWell),
            (2, 0, L10n.tr("studio.color.upcoming"), upcomingWell), (2, 2, L10n.tr("studio.color.accent"), accentWell),
            (3, 0, L10n.tr("studio.color.track"), trackWell), (3, 2, L10n.tr("studio.color.syncMode"), colorSyncPopup)
        ]

        for p in pairs {
            grid.cell(atColumnIndex: p.1, rowIndex: p.0).contentView = NSTextField(labelWithString: p.2)
            grid.cell(atColumnIndex: p.1 + 1, rowIndex: p.0).contentView = p.3
            if let well = p.3 as? NSColorWell {
                well.target = self
                well.action = #selector(onFieldEdited)
                well.widthAnchor.constraint(equalToConstant: 56).isActive = true
                well.heightAnchor.constraint(equalToConstant: 24).isActive = true
            }
        }

        let tip = NSTextField(wrappingLabelWithString: L10n.tr("studio.color.tip"))
        tip.font = NSFont.systemFont(ofSize: 11)
        tip.textColor = .secondaryLabelColor

        let box = NSStackView(views: [grid, tip])
        box.orientation = .vertical
        box.alignment = .leading
        box.spacing = 14
        box.edgeInsets = NSEdgeInsets(top: 16, left: 14, bottom: 12, right: 14)
        return box
    }

    func buildAnimationTab() -> NSView {
        configurePopup(lineTransPopup, titles: ThemeLineTransition.allCases.map { $0.displayName })
        configurePopup(wordAnimPopup, titles: ThemeWordAnimation.allCases.map { $0.displayName })
        configurePopup(vocalSyncModePopup, titles: VocalSyncMode.allCases.map { $0.displayName })

        for sl in [wordSpeedSlider, karaokeOffsetSlider, backingOffsetSlider, animSpeedSlider] {
            sl.isContinuous = true
            sl.target = self
            sl.action = #selector(onSliderChanged(_:))
            sl.widthAnchor.constraint(equalToConstant: 195).isActive = true
        }
        for lbl in [wordSpeedValueLabel, karaokeOffsetValueLabel, backingOffsetValueLabel, animSpeedValueLabel] {
            lbl.font = NSFont.monospacedDigitSystemFont(ofSize: 11.5, weight: .medium)
            lbl.widthAnchor.constraint(equalToConstant: 54).isActive = true
        }

        func sliderRow(_ slider: NSSlider, _ valLabel: NSTextField) -> NSStackView {
            let s = NSStackView(views: [slider, valLabel])
            s.orientation = .horizontal
            s.spacing = 8
            return s
        }

        let grid = NSGridView(numberOfColumns: 2, rows: 7)
        grid.rowSpacing = 10
        grid.columnSpacing = 14

        let items: [(String, NSView)] = [
            (L10n.tr("studio.anim.lineTrans"), lineTransPopup),
            (L10n.tr("studio.anim.wordAnim"), wordAnimPopup),
            (L10n.tr("studio.anim.syncMode"), vocalSyncModePopup),
            (L10n.tr("studio.anim.wordSpeed"), sliderRow(wordSpeedSlider, wordSpeedValueLabel)),
            (L10n.tr("studio.anim.karaokeOffset"), sliderRow(karaokeOffsetSlider, karaokeOffsetValueLabel)),
            (L10n.tr("studio.anim.backingOffset"), sliderRow(backingOffsetSlider, backingOffsetValueLabel)),
            (L10n.tr("studio.anim.animSpeed"), sliderRow(animSpeedSlider, animSpeedValueLabel))
        ]
        for (r, item) in items.enumerated() {
            grid.cell(atColumnIndex: 0, rowIndex: r).contentView = NSTextField(labelWithString: item.0)
            grid.cell(atColumnIndex: 1, rowIndex: r).contentView = item.1
        }

        // Fine millisecond offset nudges & speed presets
        let stepRow = NSStackView()
        stepRow.orientation = .horizontal
        stepRow.spacing = 6
        stepRow.addArrangedSubview(NSTextField(labelWithString: L10n.tr("studio.anim.quickLabel")))
        for (title, hundredths) in [("-0.25s", -25), ("-0.05s", -5), ("+0.05s", 5), ("+0.25s", 25)] {
            let b = NSButton(title: title, target: self, action: #selector(onOffsetStepButton(_:)))
            b.tag = hundredths
            b.controlSize = .small
            stepRow.addArrangedSubview(b)
        }
        stepRow.addArrangedSubview(NSTextField(labelWithString: L10n.tr("studio.anim.tempoLabel")))
        for (title, pct) in [("0.75x", 75), ("1.00x", 100), ("1.25x", 125)] {
            let b = NSButton(title: title, target: self, action: #selector(onSpeedPresetButton(_:)))
            b.tag = pct
            b.controlSize = .small
            stepRow.addArrangedSubview(b)
        }

        let resetTempoBtn = NSButton(title: L10n.tr("studio.anim.resetTempo"), target: self, action: #selector(onResetTempo))
        let recalibrateBtn = NSButton(title: L10n.tr("studio.anim.recalibrateSync"), target: self, action: #selector(onRecalibrateSyncTapped))
        let actionRow = NSStackView(views: [resetTempoBtn, recalibrateBtn])
        actionRow.orientation = .horizontal
        actionRow.spacing = 10

        let note = NSTextField(wrappingLabelWithString: L10n.tr("studio.anim.note"))
        note.font = NSFont.systemFont(ofSize: 11)
        note.textColor = .secondaryLabelColor

        let box = NSStackView(views: [grid, stepRow, actionRow, note])
        box.orientation = .vertical
        box.alignment = .leading
        box.spacing = 11
        box.edgeInsets = NSEdgeInsets(top: 12, left: 14, bottom: 10, right: 14)
        return box
    }
}
