import Cocoa
import QuartzCore

final class TouchBarLyricsView: NSView {
    let bgLayer = CALayer()
    let progressTrackLayer = CALayer()
    let progressFillLayer = CALayer()
    let progressGlowBead = CALayer()
    let syncDotLayer = CALayer()
    var eqBars: [CALayer] = []

    let trackLabel = NSTextField(labelWithString: "")
    let lyricContainer = NSView()
    let outgoingMainLayer = CALayer()
    let outgoingBackingLayer = CALayer()
    let mainLyricLabel = NSTextField(labelWithString: "Putar lagu di Safari")
    let backingLyricLabel = NSTextField(labelWithString: "")
    var mainTransitionToken: Int = 0
    var backingTransitionToken: Int = 0
    let playPauseButton = NSButton()

    var theme: TouchBarTheme = ThemeStore.shared.activeTheme
    var currentMainSignature: String = ""
    var currentBackingSignature: String = ""
    var lineAppearDate: Date = .distantPast
    var backingAppearDate: Date = .distantPast
    var songProgress: CGFloat = 0
    var isPlayingState: Bool = false
    var onTogglePlayPause: (() -> Void)?

    var currentBgColor: NSColor = NSColor(hex: ThemeStore.shared.activeTheme.backgroundHex)
    var currentAccentColor: NSColor = NSColor(hex: ThemeStore.shared.activeTheme.accentHex)
    var currentBackingColor: NSColor = NSColor(hex: ThemeStore.shared.activeTheme.backingTextHex)
    var smoothedVocalEnergy: CGFloat = 0
    var smoothedBackingEnergy: CGFloat = 0
    var smoothedIntonation: CGFloat = 0.45
    var smoothedOnset: CGFloat = 0.0
    var animPhase: Double = 0

    var lastRenderedQuantizedStep: Int = -1
    var lastRenderedMain: String = ""
    var lastRenderedBacking: String = ""
    var lastRenderedAccentHex: String = ""

    var renderedBackgroundColor: NSColor? {
        bgLayer.backgroundColor.flatMap { NSColor(cgColor: $0) }
    }

    var renderedMainTextColor: NSColor? {
        guard mainLyricLabel.attributedStringValue.length > 0 else { return nil }
        return mainLyricLabel.attributedStringValue.attribute(.foregroundColor, at: 0, effectiveRange: nil) as? NSColor
    }

    var renderedMainAttributedString: NSAttributedString {
        mainLyricLabel.attributedStringValue
    }

    var lyricContainerFrameForTesting: NSRect { lyricContainer.frame }
    var mainLabelFrameForTesting: NSRect { mainLyricLabel.frame }
    var backingLabelFrameForTesting: NSRect { backingLyricLabel.frame }

    /// Optional accessibility override used by deterministic rendering tests.
    /// Production behavior falls back to the user's macOS Reduce Motion setting.
    var accessibilityReduceMotionOverrideForTesting: Bool?

    var characterAnimationEnabled: Bool = true {
        didSet {
            lastRenderedQuantizedStep = -1
        }
    }

    /// Enables multi-line word wrapping + dynamic font auto-fit (used in Notch so lyrics never truncate).
    var allowsMultiline: Bool = false {
        didSet {
            configureLineWrapping()
            lastRenderedQuantizedStep = -1
            needsLayout = true
        }
    }
    var activeSongPalette: SongColorPalette?

    func applyArtworkPalette(_ palette: SongColorPalette?) {
        activeSongPalette = palette
        lastRenderedQuantizedStep = -1
    }

    init(onTogglePlayPause: @escaping () -> Void) {
        self.onTogglePlayPause = onTogglePlayPause
        super.init(frame: NSRect(x: 0, y: 0, width: 640, height: 30))
        wantsLayer = true
        setupLayersAndSubviews()
        applyTheme(ThemeStore.shared.activeTheme)
    }

    required init?(coder: NSCoder) {
        fatalError("init(coder:) has not been implemented")
    }

    func setupLayersAndSubviews() {
        guard let root = layer else { return }

        root.addSublayer(bgLayer)

        progressTrackLayer.cornerRadius = 0.75
        bgLayer.addSublayer(progressTrackLayer)

        progressFillLayer.cornerRadius = 0.75
        progressTrackLayer.addSublayer(progressFillLayer)

        progressGlowBead.cornerRadius = 2.0
        progressTrackLayer.addSublayer(progressGlowBead)

        syncDotLayer.cornerRadius = 2.5
        bgLayer.addSublayer(syncDotLayer)

        for _ in 0..<4 {
            let bar = CALayer()
            bar.cornerRadius = 1.0
            bgLayer.addSublayer(bar)
            eqBars.append(bar)
        }

        trackLabel.wantsLayer = true
        trackLabel.lineBreakMode = .byTruncatingTail
        trackLabel.maximumNumberOfLines = 1
        addSubview(trackLabel)

        lyricContainer.wantsLayer = true
        lyricContainer.layer?.masksToBounds = true
        addSubview(lyricContainer)

        outgoingMainLayer.opacity = 0
        outgoingMainLayer.isHidden = true
        outgoingMainLayer.contentsScale = NSScreen.main?.backingScaleFactor ?? 2.0
        outgoingBackingLayer.opacity = 0
        outgoingBackingLayer.isHidden = true
        outgoingBackingLayer.contentsScale = NSScreen.main?.backingScaleFactor ?? 2.0
        lyricContainer.layer?.addSublayer(outgoingMainLayer)
        lyricContainer.layer?.addSublayer(outgoingBackingLayer)

        mainLyricLabel.wantsLayer = true
        mainLyricLabel.alignment = .center
        lyricContainer.addSubview(mainLyricLabel)

        backingLyricLabel.wantsLayer = true
        backingLyricLabel.alignment = .center
        backingLyricLabel.isHidden = true
        lyricContainer.addSubview(backingLyricLabel)

        configureLineWrapping()

        playPauseButton.bezelStyle = .rounded
        playPauseButton.isBordered = false
        playPauseButton.wantsLayer = true
        playPauseButton.layer?.cornerRadius = 5
        playPauseButton.target = self
        playPauseButton.action = #selector(handlePlayPauseTapped)
        if let img = NSImage(systemSymbolName: "pause.fill", accessibilityDescription: "Play or Pause") {
            playPauseButton.image = img
        }
        addSubview(playPauseButton)
    }

    func configureLineWrapping() {
        mainLyricLabel.usesSingleLineMode = !allowsMultiline
        mainLyricLabel.lineBreakMode = allowsMultiline ? .byWordWrapping : .byTruncatingTail
        mainLyricLabel.maximumNumberOfLines = allowsMultiline ? 3 : 1
        if let cell = mainLyricLabel.cell as? NSTextFieldCell {
            cell.wraps = allowsMultiline
            cell.isScrollable = false
        }

        backingLyricLabel.usesSingleLineMode = !allowsMultiline
        backingLyricLabel.lineBreakMode = allowsMultiline ? .byWordWrapping : .byTruncatingTail
        backingLyricLabel.maximumNumberOfLines = allowsMultiline ? 2 : 1
        if let cell = backingLyricLabel.cell as? NSTextFieldCell {
            cell.wraps = allowsMultiline
            cell.isScrollable = false
        }
    }

    func applyTheme(_ newTheme: TouchBarTheme) {
        theme = newTheme
        let bgColor = NSColor(hex: newTheme.backgroundHex)
        let borderColor = NSColor(hex: newTheme.borderHex)
        let mainColor = NSColor(hex: newTheme.mainTextHex)
        let backingColor = NSColor(hex: newTheme.backingTextHex)
        let accentColor = NSColor(hex: newTheme.accentHex)
        let trackColor = NSColor(hex: newTheme.trackTextHex)

        currentBgColor = bgColor
        currentAccentColor = accentColor
        currentBackingColor = backingColor
        lastRenderedQuantizedStep = -1

        let effectiveTrackPos = effectiveTrackPosition()
        let effectiveControlsPos = effectiveControlsPosition()
        let effectiveEQPos = effectiveEQPosition()
        let effectiveProgPos = effectiveProgressPosition()

        CATransaction.begin()
        CATransaction.setDisableActions(true)

        bgLayer.backgroundColor = bgColor.cgColor
        bgLayer.cornerRadius = newTheme.cornerRadius
        bgLayer.borderWidth = newTheme.showBorder ? 1.0 : 0.0
        bgLayer.borderColor = borderColor.cgColor

        progressTrackLayer.isHidden = (effectiveProgPos == .hidden)
        progressTrackLayer.backgroundColor = borderColor.withAlphaComponent(0.55).cgColor
        progressFillLayer.backgroundColor = accentColor.cgColor
        progressGlowBead.isHidden = (effectiveProgPos == .hidden)
        progressGlowBead.backgroundColor = accentColor.cgColor

        syncDotLayer.isHidden = (effectiveEQPos == .hidden || newTheme.eqStyle == .none)
        for bar in eqBars {
            bar.isHidden = (effectiveEQPos == .hidden || newTheme.eqStyle != .bars)
        }

        CATransaction.commit()

        trackLabel.isHidden = (effectiveTrackPos == .hidden)
        trackLabel.font = newTheme.resolvedFont(size: 10.5, weight: .medium)
        trackLabel.textColor = trackColor
        trackLabel.alignment = (effectiveTrackPos == .right) ? .right : .left

        playPauseButton.isHidden = (effectiveControlsPos == .hidden)
        playPauseButton.contentTintColor = mainColor
        playPauseButton.layer?.backgroundColor = borderColor.withAlphaComponent(0.55).cgColor

        mainLyricLabel.alignment = theme.textAlignment.nsAlignment
        backingLyricLabel.alignment = theme.textAlignment.nsAlignment

        needsLayout = true
    }

    func effectiveTrackPosition() -> ThemeSlotPosition {
        if theme.layoutMode == .lyricsOnly || !theme.showTrackTitle { return .hidden }
        return theme.trackTitlePosition
    }

    func effectiveControlsPosition() -> ThemeSlotPosition {
        if theme.layoutMode == .lyricsOnly { return .hidden }
        return theme.controlsPosition
    }

    func effectiveEQPosition() -> ThemeSlotPosition {
        if theme.layoutMode == .lyricsOnly { return .hidden }
        return theme.eqPosition
    }

    func effectiveProgressPosition() -> ThemeProgressPosition {
        if !theme.showProgressBar { return .hidden }
        return theme.progressPosition
    }

    override func layout() {
        super.layout()
        let w = bounds.width
        let h = bounds.height
        let pad = max(4.0, min(20.0, theme.horizontalPadding))

        let trackPos = effectiveTrackPosition()
        let ctrlPos = effectiveControlsPosition()
        let eqPos = effectiveEQPosition()
        let progPos = effectiveProgressPosition()

        CATransaction.begin()
        CATransaction.setDisableActions(true)

        bgLayer.frame = bounds

        // Progress hairline placement (Bottom or Top)
        let progY: CGFloat = (progPos == .top) ? (h - 2.5) : 1.0
        progressTrackLayer.frame = CGRect(x: pad, y: progY, width: max(0, w - pad * 2), height: 1.5)
        progressFillLayer.frame = CGRect(x: 0, y: 0, width: progressTrackLayer.bounds.width * songProgress, height: 1.5)

        var leftCursor = pad
        var rightCursor = w - pad

        // Controls (Play/Pause) slot on Left or Right edge
        let btnWidth: CGFloat = 28
        if ctrlPos == .left {
            playPauseButton.frame = NSRect(x: leftCursor, y: (h - 22) / 2.0, width: btnWidth, height: 22)
            leftCursor += btnWidth + 6
        } else if ctrlPos == .right {
            playPauseButton.frame = NSRect(x: rightCursor - btnWidth, y: (h - 22) / 2.0, width: btnWidth, height: 22)
            rightCursor -= (btnWidth + 6)
        }

        // EQ / Sync Dot slot
        if eqPos != .hidden && theme.eqStyle != .none {
            let eqBlockW: CGFloat = (theme.eqStyle == .bars) ? 24.0 : 8.0
            let eqStartX: CGFloat
            if eqPos == .left {
                eqStartX = leftCursor
                leftCursor += eqBlockW + 6
            } else {
                eqStartX = rightCursor - eqBlockW
                rightCursor -= (eqBlockW + 6)
            }
            syncDotLayer.frame = CGRect(x: eqStartX, y: (h - 5) / 2.0 + 0.5, width: 5, height: 5)
            if theme.eqStyle == .bars {
                for (i, bar) in eqBars.enumerated() {
                    let bx = eqStartX + 8.0 + CGFloat(i) * 3.5
                    bar.frame = CGRect(x: bx, y: (h - 4) / 2.0 + 0.5, width: 2.0, height: 4.0)
                }
            }
        }

        // Track Title slot
        if trackPos != .hidden {
            let trackWidth = min(108.0, max(52.0, w * 0.16))
            if trackPos == .left {
                trackLabel.frame = NSRect(x: leftCursor, y: (h - 16) / 2.0, width: trackWidth, height: 16)
                leftCursor += trackWidth + 8
            } else {
                trackLabel.frame = NSRect(x: rightCursor - trackWidth, y: (h - 16) / 2.0, width: trackWidth, height: 16)
                rightCursor -= (trackWidth + 8)
            }
        }

        let lyricW = max(120, rightCursor - leftCursor)
        let containerY: CGFloat
        let containerH: CGFloat
        if allowsMultiline {
            containerY = (progPos == .top) ? 2.0 : 3.0
            containerH = max(20.0, h - 5.0)
        } else {
            containerY = (progPos == .bottom) ? 2.5 : 0.5
            let topMargin: CGFloat = (progPos == .top) ? 3.0 : 0.5
            containerH = max(22.0, h - containerY - topMargin)
        }
        lyricContainer.frame = NSRect(x: leftCursor, y: containerY, width: lyricW, height: containerH)

        let hasMain = !mainLyricLabel.isHidden
        let hasBack = !backingLyricLabel.isHidden
        let gap = max(-4.0, min(12.0, theme.backingSpacing))

        if allowsMultiline {
            mainLyricLabel.preferredMaxLayoutWidth = lyricW
            backingLyricLabel.preferredMaxLayoutWidth = (hasMain && hasBack && theme.backingPlacement == .inlineBeside)
                ? max(40, lyricW * 0.36 - 6)
                : lyricW

            if hasMain && hasBack {
                switch theme.backingPlacement {
                case .below:
                    let maxBackH = min(containerH * 0.44, max(13, ceil(backingLyricLabel.sizeThatFits(NSSize(width: lyricW, height: containerH)).height) + 1.0))
                    let maxMainH = max(14, containerH - maxBackH - max(0, gap))
                    let usedMainH = min(maxMainH, max(14, ceil(mainLyricLabel.sizeThatFits(NSSize(width: lyricW, height: maxMainH)).height) + 1.0))
                    let effGap = gap >= 0 ? min(gap, max(0, containerH - usedMainH - maxBackH)) : gap
                    let totalH = usedMainH + effGap + maxBackH
                    let startY = max(0, (containerH - totalH) / 2.0)
                    let backY = max(0, startY)
                    let mainY = min(containerH - usedMainH, backY + maxBackH + effGap)
                    backingLyricLabel.frame = NSRect(x: 0, y: backY, width: lyricW, height: maxBackH)
                    mainLyricLabel.frame = NSRect(x: 0, y: mainY, width: lyricW, height: usedMainH)
                case .above:
                    let maxBackH = min(containerH * 0.44, max(13, ceil(backingLyricLabel.sizeThatFits(NSSize(width: lyricW, height: containerH)).height) + 1.0))
                    let maxMainH = max(14, containerH - maxBackH - max(0, gap))
                    let usedMainH = min(maxMainH, max(14, ceil(mainLyricLabel.sizeThatFits(NSSize(width: lyricW, height: maxMainH)).height) + 1.0))
                    let effGap = gap >= 0 ? min(gap, max(0, containerH - usedMainH - maxBackH)) : gap
                    let totalH = usedMainH + effGap + maxBackH
                    let startY = max(0, (containerH - totalH) / 2.0)
                    let mainY = max(0, startY)
                    let backY = min(containerH - maxBackH, mainY + usedMainH + effGap)
                    mainLyricLabel.frame = NSRect(x: 0, y: mainY, width: lyricW, height: usedMainH)
                    backingLyricLabel.frame = NSRect(x: 0, y: backY, width: lyricW, height: maxBackH)
                case .inlineBeside:
                    let mainW = lyricW * 0.64
                    let backW = max(40, lyricW - mainW - 6)
                    let mH = min(containerH, max(16, mainLyricLabel.sizeThatFits(NSSize(width: mainW, height: containerH)).height))
                    let bH = min(containerH, max(14, backingLyricLabel.sizeThatFits(NSSize(width: backW, height: containerH)).height))
                    mainLyricLabel.frame = NSRect(x: 0, y: max(0, (containerH - mH) / 2.0), width: mainW, height: mH)
                    backingLyricLabel.frame = NSRect(x: mainW + 6, y: max(0, (containerH - bH) / 2.0), width: backW, height: bH)
                }
            } else if hasBack {
                let bH = min(containerH, max(14, backingLyricLabel.sizeThatFits(NSSize(width: lyricW, height: containerH)).height))
                backingLyricLabel.frame = NSRect(x: 0, y: max(0, (containerH - bH) / 2.0), width: lyricW, height: bH)
            } else {
                let mH = min(containerH, max(16, mainLyricLabel.sizeThatFits(NSSize(width: lyricW, height: containerH)).height))
                mainLyricLabel.frame = NSRect(x: 0, y: max(0, (containerH - mH) / 2.0), width: lyricW, height: mH)
            }
        } else if hasMain && hasBack {
            switch theme.backingPlacement {
            case .below, .above:
                let topLabel = (theme.backingPlacement == .above) ? backingLyricLabel : mainLyricLabel
                let bottomLabel = (theme.backingPlacement == .above) ? mainLyricLabel : backingLyricLabel
                let topH = max(11.0, min(containerH, ceil(topLabel.sizeThatFits(NSSize(width: lyricW, height: 100)).height)))
                let bottomH = max(11.0, min(containerH, ceil(bottomLabel.sizeThatFits(NSSize(width: lyricW, height: 100)).height)))
                let maxPosGap = max(0.0, containerH - topH - bottomH)
                let effGap = gap >= 0 ? min(gap, maxPosGap) : gap
                let totalSpan = topH + bottomH + effGap
                let startY = max(0.0, ((containerH - totalSpan) * 0.5).rounded(.down))
                let bottomY = max(0.0, startY)
                let topY = min(containerH - topH, bottomY + bottomH + effGap)
                bottomLabel.frame = NSRect(x: 0, y: bottomY, width: lyricW, height: bottomH)
                topLabel.frame = NSRect(x: 0, y: topY, width: lyricW, height: topH)
            case .inlineBeside:
                let mainW = lyricW * 0.64
                let backW = max(40, lyricW - mainW - 6)
                let mH = min(containerH, max(14.0, ceil(mainLyricLabel.sizeThatFits(NSSize(width: mainW, height: 100)).height)))
                let bH = min(containerH, max(12.0, ceil(backingLyricLabel.sizeThatFits(NSSize(width: backW, height: 100)).height)))
                mainLyricLabel.frame = NSRect(x: 0, y: max(0.0, (containerH - mH) / 2.0), width: mainW, height: mH)
                backingLyricLabel.frame = NSRect(x: mainW + 6, y: max(0.0, (containerH - bH) / 2.0), width: backW, height: bH)
            }
        } else if hasBack {
            let bH = min(containerH, max(13.0, ceil(backingLyricLabel.sizeThatFits(NSSize(width: lyricW, height: 100)).height)))
            backingLyricLabel.frame = NSRect(x: 0, y: max(0.0, (containerH - bH) / 2.0), width: lyricW, height: bH)
        } else {
            let mH = min(containerH, max(15.0, ceil(mainLyricLabel.sizeThatFits(NSSize(width: lyricW, height: 100)).height)))
            mainLyricLabel.frame = NSRect(x: 0, y: max(0.0, (containerH - mH) / 2.0), width: lyricW, height: mH)
        }

        CATransaction.commit()
    }

    @objc func handlePlayPauseTapped() {
        onTogglePlayPause?()
    }

    func update(
        trackTitle: String,
        mainText: String,
        backingText: String?,
        songProgress: CGFloat,
        lineProgress: CGFloat = 1.0,
        backingLineProgress: CGFloat? = nil,
        vocalEnergy: CGFloat = 0.0,
        backingVocalEnergy: CGFloat? = nil,
        vocalIntonation: CGFloat = 0.45,
        vocalOnset: CGFloat = 0.0,
        isPlaying: Bool,
        isVocalSynced: Bool,
        songPalette: SongColorPalette? = nil
    ) {
        let displayTitle = trackTitle.isEmpty ? "Safari" : trackTitle
        if trackLabel.stringValue != displayTitle {
            let titleFade = CATransition()
            titleFade.type = .fade
            titleFade.duration = 0.25
            trackLabel.layer?.add(titleFade, forKey: "trackTitleFade")
            trackLabel.stringValue = displayTitle
        }

        if isPlaying != isPlayingState {
            isPlayingState = isPlaying
            let symbol = isPlaying ? "pause.fill" : "play.fill"
            if let img = NSImage(systemSymbolName: symbol, accessibilityDescription: symbol) {
                playPauseButton.image = img
            }
        }

        let speed = max(0.5, min(2.0, theme.animationSpeed))
        let targetEnergy: CGFloat = isPlaying ? max(0.08, min(1.0, vocalEnergy)) : 0.0
        let targetBgEnergy: CGFloat = isPlaying ? max(0.08, min(1.0, backingVocalEnergy ?? vocalEnergy)) : 0.0
        let targetIntonation: CGFloat = isPlaying ? min(1.0, max(0.0, vocalIntonation)) : 0.35
        let targetOnset: CGFloat = isPlaying ? min(1.0, max(0.0, vocalOnset)) : 0.0
        smoothedVocalEnergy = smoothedVocalEnergy * 0.70 + targetEnergy * 0.30
        smoothedBackingEnergy = smoothedBackingEnergy * 0.68 + targetBgEnergy * 0.32
        smoothedIntonation = smoothedIntonation * 0.72 + targetIntonation * 0.28
        smoothedOnset = max(targetOnset, smoothedOnset * 0.80)
        if isPlaying {
            animPhase += (0.22 + Double(smoothedIntonation) * 0.10) * Double(speed)
        }

        // 1. Dynamic Song-Matched Color Resolution obeying ColorSyncMode
        let baseBg = NSColor(hex: theme.backgroundHex)
        let themeAccent = NSColor(hex: theme.accentHex)
        let themeBacking = NSColor(hex: theme.backingTextHex)

        let effectivePalette: SongColorPalette? = (theme.colorSyncMode == .themeOnly) ? nil : (songPalette ?? activeSongPalette)
        let isDarkOledBg = baseBg.relativeLuminance < 0.08
        let targetBg: NSColor
        let targetAccent: NSColor
        let targetBacking: NSColor
        if let pal = effectivePalette {
            // Keep black / OLED dark backgrounds strictly pure without artwork surface tint;
            // apply adaptive artwork colors strictly to text, backing vocals, accent, and EQ.
            if isDarkOledBg {
                targetBg = baseBg
            } else {
                let tintStrength: CGFloat = (theme.colorSyncMode == .vividArtwork) ? 0.09 : 0.05
                let liveTint = tintStrength + smoothedVocalEnergy * (theme.colorSyncMode == .vividArtwork ? 0.09 : 0.05)
                targetBg = baseBg.blended(with: pal.surfaceTint, fraction: liveTint)
            }
            targetAccent = pal.accent.ensuringContrast(against: targetBg, minRatio: 4.5)
            targetBacking = pal.backingAccent.ensuringContrast(against: targetBg, minRatio: 4.5)
        } else {
            if isDarkOledBg {
                targetBg = baseBg
            } else {
                let liveTint = smoothedVocalEnergy * 0.025
                targetBg = baseBg.blended(with: themeAccent, fraction: liveTint)
            }
            targetAccent = themeAccent.ensuringContrast(against: targetBg, minRatio: 4.5)
            targetBacking = themeBacking.ensuringContrast(against: targetBg, minRatio: 4.5)
        }

        currentBgColor = isDarkOledBg ? baseBg : currentBgColor.blended(with: targetBg, fraction: 0.16)
        currentAccentColor = currentAccentColor.blended(with: targetAccent, fraction: 0.16)
        currentBackingColor = currentBackingColor.blended(with: targetBacking, fraction: 0.16)

        let rawMainColor = NSColor(hex: theme.mainTextHex)
        let mainTextMix: CGFloat = (theme.colorSyncMode == .vividArtwork) ? 0.65 : 0.38
        let tintedMainColor = (effectivePalette != nil)
            ? rawMainColor.blended(with: currentAccentColor, fraction: mainTextMix)
            : rawMainColor
        let effectiveMainColor = tintedMainColor.ensuringContrast(against: currentBgColor, minRatio: 4.5)
        let baseUpcoming = theme.upcomingTextHex.isEmpty
            ? effectiveMainColor.withAlphaComponent(0.50)
            : NSColor(hex: theme.upcomingTextHex).ensuringContrast(against: currentBgColor, minRatio: 3.0)
        let borderColor = NSColor(hex: theme.borderHex)
        let rawMutedColor = NSColor(hex: theme.trackTextHex)
        let tintedMutedColor = (effectivePalette != nil)
            ? rawMutedColor.blended(with: currentAccentColor, fraction: mainTextMix * 0.65)
            : rawMutedColor
        let mutedColor = tintedMutedColor.ensuringContrast(against: currentBgColor, minRatio: 4.5)

        // 2. Decoupled Entrance Choreography for Main Vocal vs Backing Vocal
        let cleanBacking = backingText?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let formattedBacking = cleanBacking.isEmpty ? "" : "\(theme.backingTag) \(cleanBacking)"
        let mainChanged = (mainText != currentMainSignature)
        let backingChanged = (formattedBacking != currentBackingSignature)

        let now = Date()
        let reduceMotion = accessibilityReduceMotionOverrideForTesting
            ?? NSWorkspace.shared.accessibilityDisplayShouldReduceMotion
        if mainChanged {
            let isRapidBurst = now.timeIntervalSince(lineAppearDate) < 0.70 || mainText.count >= 44
            let animDur = (isRapidBurst ? 0.11 : 0.19) / Double(speed)
            let hadVisibleOldMain = !mainLyricLabel.isHidden && !currentMainSignature.isEmpty && !mainText.isEmpty
            if hadVisibleOldMain && !reduceMotion && theme.lineTransition != .none {
                prepareOutgoingGhost(from: mainLyricLabel, onto: outgoingMainLayer, token: &mainTransitionToken, duration: animDur, style: theme.lineTransition)
            } else {
                hideGhostLayer(outgoingMainLayer)
            }

            currentMainSignature = mainText
            lineAppearDate = now

            mainLyricLabel.isHidden = mainText.isEmpty
            if !reduceMotion {
                applyLineTransition(duration: animDur)
            }
            needsLayout = true
            lastRenderedQuantizedStep = -1
        }

        if backingChanged {
            let isRapidBacking = now.timeIntervalSince(backingAppearDate) < 0.70
            let bgAnimDur = (isRapidBacking ? 0.11 : 0.18) / Double(speed)
            let hadVisibleOldBacking = !backingLyricLabel.isHidden && !currentBackingSignature.isEmpty
            if hadVisibleOldBacking && !reduceMotion && theme.lineTransition != .none {
                prepareOutgoingGhost(from: backingLyricLabel, onto: outgoingBackingLayer, token: &backingTransitionToken, duration: bgAnimDur, style: theme.lineTransition)
            } else {
                hideGhostLayer(outgoingBackingLayer)
            }

            currentBackingSignature = formattedBacking
            backingAppearDate = now

            if !formattedBacking.isEmpty {
                backingLyricLabel.isHidden = false
                if !reduceMotion && theme.lineTransition != .none {
                    animateBackingEntrance(duration: bgAnimDur)
                }
            } else {
                backingLyricLabel.isHidden = true
            }
            needsLayout = true
            lastRenderedQuantizedStep = -1
        }

        // 3. Per-Character & Per-Word Kinetic Highlight obeying independent Main & Backing progress
        let animActive = characterAnimationEnabled && !reduceMotion && theme.wordAnimation != .solid
        let clampedMainProg = animActive ? min(max(0, lineProgress), 1) : 1.0
        let clampedBackProg = animActive ? min(max(0, backingLineProgress ?? lineProgress), 1) : 1.0
        let revealSpan = 0.12 / Double(speed)
        let mainReveal: CGFloat = animActive ? min(1.0, CGFloat(max(0.0, now.timeIntervalSince(lineAppearDate) / revealSpan))) : 1.0
        let backReveal: CGFloat = animActive ? min(1.0, CGFloat(max(0.0, now.timeIntervalSince(backingAppearDate) / revealSpan))) : 1.0

        let qMain = Int((clampedMainProg * 360.0).rounded())
            + Int((mainReveal * 24.0).rounded()) * 1000
            + Int((smoothedIntonation * 12.0).rounded()) * 40_000
            + Int((smoothedOnset * 10.0).rounded()) * 600_000
        let qBack = Int((clampedBackProg * 220.0).rounded()) + Int((backReveal * 20.0).rounded()) * 100
        let quantized = qMain &+ qBack * 10_000_000
        let accentSignature = "\(currentAccentColor.hexString)|\(currentBackingColor.hexString)|\(theme.wordAnimation.rawValue)|\(theme.textAlignment.rawValue)|\(theme.fontStyle.rawValue)|\(theme.customFontName)|\(Int(theme.mainFontSize * 10))|\(Int(theme.backingFontSize * 10))|\(Int(theme.backingSpacing * 10))|\(Int(bounds.width.rounded()))|\(Int(bounds.height.rounded()))"

        if mainChanged || backingChanged || quantized != lastRenderedQuantizedStep || mainText != lastRenderedMain || formattedBacking != lastRenderedBacking || accentSignature != lastRenderedAccentHex {
            lastRenderedQuantizedStep = quantized
            lastRenderedMain = mainText
            lastRenderedBacking = formattedBacking
            lastRenderedAccentHex = accentSignature

            let hasBoth = !mainText.isEmpty && !formattedBacking.isEmpty && theme.backingPlacement != .inlineBeside
            var mainFontSize = hasBoth ? min(theme.mainFontSize, 12.0) : theme.mainFontSize
            var backFontSize = hasBoth ? theme.backingFontSize : max(theme.backingFontSize, 11.0)
            let availW = max(120, (lyricContainer.bounds.width > 20 ? lyricContainer.bounds.width : bounds.width - theme.horizontalPadding * 2))
            let availH = max(22, (lyricContainer.bounds.height > 16 ? lyricContainer.bounds.height : bounds.height - 3.0))

            if allowsMultiline {
                let maxMainH = hasBoth ? availH * 0.62 : availH
                let maxBackH = hasBoth ? availH * 0.36 : availH
                let mainBoxW = (!mainText.isEmpty && !formattedBacking.isEmpty && theme.backingPlacement == .inlineBeside) ? availW * 0.64 : availW
                let backBoxW = (!mainText.isEmpty && !formattedBacking.isEmpty && theme.backingPlacement == .inlineBeside) ? max(40, availW * 0.36 - 6) : availW
                mainFontSize = Self.fittedFontSize(
                    text: mainText,
                    targetSize: mainFontSize,
                    minSize: 9.5,
                    weight: .bold,
                    fontStyle: theme.fontStyle,
                    customFontName: theme.customFontName,
                    maxWidth: mainBoxW,
                    maxHeight: maxMainH
                )
                if !formattedBacking.isEmpty {
                    backFontSize = Self.fittedFontSize(
                        text: formattedBacking,
                        targetSize: backFontSize,
                        minSize: 8.5,
                        weight: .semibold,
                        fontStyle: theme.fontStyle,
                        customFontName: theme.customFontName,
                        maxWidth: backBoxW,
                        maxHeight: maxBackH
                    )
                }
            } else if hasBoth {
                // Ensure main + spacing + backing fits cleanly inside compact 30pt Touch Bar without descender clipping
                let gap = max(-4.0, min(12.0, theme.backingSpacing))
                let targetBudget = availH - max(0.0, gap)
                var guardSteps = 0
                while guardSteps < 14 {
                    let mFont = theme.resolvedFont(size: mainFontSize, weight: .bold)
                    let bFont = theme.resolvedFont(size: backFontSize, weight: .semibold)
                    let mLineH = ceil(("Hgpy" as NSString).boundingRect(with: NSSize(width: availW, height: 100), options: [.usesLineFragmentOrigin], attributes: [.font: mFont]).height)
                    let bLineH = ceil(("Hgpy" as NSString).boundingRect(with: NSSize(width: availW, height: 100), options: [.usesLineFragmentOrigin], attributes: [.font: bFont]).height)
                    if (mLineH + bLineH) <= targetBudget { break }
                    var shrunk = false
                    if mainFontSize > 8.5 {
                        mainFontSize -= 0.5
                        shrunk = true
                    }
                    if backFontSize > 7.0 && (mLineH + bLineH - 0.5) > targetBudget {
                        backFontSize -= 0.5
                        shrunk = true
                    }
                    if !shrunk { break }
                    guardSteps += 1
                }
            }
            let align = theme.textAlignment.nsAlignment

            mainLyricLabel.alignment = align
            backingLyricLabel.alignment = (theme.backingPlacement == .inlineBeside) ? .right : align

            if !mainText.isEmpty {
                mainLyricLabel.attributedStringValue = buildPerCharacterAttributedString(
                    text: mainText,
                    fontSize: mainFontSize,
                    baseWeight: .semibold,
                    highlightWeight: .bold,
                    progress: clampedMainProg,
                    introReveal: mainReveal,
                    vocalBoost: smoothedVocalEnergy,
                    intonation: smoothedIntonation,
                    onset: smoothedOnset,
                    sungColor: effectiveMainColor,
                    activeColor: currentAccentColor,
                    upcomingColor: baseUpcoming,
                    alignment: align,
                    compactBounce: hasBoth
                )
            } else {
                mainLyricLabel.stringValue = ""
            }

            if !formattedBacking.isEmpty {
                backingLyricLabel.attributedStringValue = buildPerCharacterAttributedString(
                    text: formattedBacking,
                    fontSize: backFontSize,
                    baseWeight: .medium,
                    highlightWeight: .semibold,
                    progress: clampedBackProg,
                    introReveal: backReveal,
                    vocalBoost: smoothedBackingEnergy,
                    intonation: smoothedIntonation * 0.7,
                    onset: smoothedOnset * 0.6,
                    sungColor: currentBackingColor,
                    activeColor: effectiveMainColor,
                    upcomingColor: currentBackingColor.withAlphaComponent(0.55),
                    alignment: backingLyricLabel.alignment,
                    compactBounce: true
                )
            } else {
                backingLyricLabel.stringValue = ""
            }
            if allowsMultiline {
                needsLayout = true
            }
        }

        // 4. Tactile Audio-Reactive EQ Bars & Progress Layer Sync
        self.songProgress = min(max(0, songProgress), 1)
        let h = bounds.height
        let pad = max(4.0, min(20.0, theme.horizontalPadding))
        let eqPos = effectiveEQPosition()
        let ctrlPos = effectiveControlsPosition()

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        bgLayer.backgroundColor = currentBgColor.cgColor
        bgLayer.borderColor = (effectivePalette != nil ? currentAccentColor.withAlphaComponent(0.36) : borderColor).cgColor
        trackLabel.textColor = mutedColor
        playPauseButton.contentTintColor = effectiveMainColor

        if eqPos != .hidden && theme.eqStyle != .none {
            let rightEdgeReserved = (ctrlPos == .right) ? 34.0 : 0.0
            let leftEdgeReserved = (ctrlPos == .left) ? 34.0 : 0.0
            let eqBlockW: CGFloat = (theme.eqStyle == .bars) ? 24.0 : 8.0
            let eqStartX: CGFloat = (eqPos == .left)
                ? (pad + leftEdgeReserved)
                : (bounds.width - pad - rightEdgeReserved - eqBlockW)

            let dotScale: CGFloat = isPlaying ? (1.0 + smoothedVocalEnergy * 0.35) : 1.0
            let dotSize = 5.0 * dotScale
            syncDotLayer.frame = CGRect(x: eqStartX + (5.0 - dotSize) * 0.5, y: (h - dotSize) / 2.0 + 0.5, width: dotSize, height: dotSize)
            syncDotLayer.cornerRadius = dotSize * 0.5
            syncDotLayer.backgroundColor = isVocalSynced
                ? currentAccentColor.cgColor
                : mutedColor.withAlphaComponent(0.55).cgColor

            if theme.eqStyle == .bars {
                let barMultipliers: [CGFloat] = [0.65, 1.0, 0.82, 0.52]
                let phaseOffsets: [Double] = [0.0, 1.3, 2.5, 3.8]
                for (i, bar) in eqBars.enumerated() {
                    let wave = isPlaying && !reduceMotion
                        ? CGFloat(0.65 + 0.35 * sin(animPhase + phaseOffsets[i]))
                        : 1.0
                    let amp = isPlaying ? max(0.18, smoothedVocalEnergy * barMultipliers[i] * wave) : 0.14
                    let barH = 3.0 + amp * 11.0
                    let bx = eqStartX + 8.0 + CGFloat(i) * 3.5
                    bar.frame = CGRect(x: bx, y: (h - barH) / 2.0 + 0.5, width: 2.0, height: barH)
                    bar.backgroundColor = (isVocalSynced ? currentAccentColor : mutedColor)
                        .withAlphaComponent(isPlaying ? (0.45 + amp * 0.55) : 0.30).cgColor
                }
            }
        }

        progressFillLayer.backgroundColor = currentAccentColor.cgColor
        let fillW = progressTrackLayer.bounds.width * self.songProgress
        progressFillLayer.frame = CGRect(
            x: 0,
            y: 0,
            width: fillW,
            height: 1.5
        )
        let beadSize: CGFloat = isPlaying ? (3.2 + smoothedVocalEnergy * 1.4 + smoothedOnset * 1.0) : 2.5
        progressGlowBead.frame = CGRect(
            x: max(0, fillW - beadSize * 0.5),
            y: (1.5 - beadSize) * 0.5,
            width: beadSize,
            height: beadSize
        )
        progressGlowBead.cornerRadius = beadSize * 0.5
        progressGlowBead.backgroundColor = effectiveMainColor.blended(with: currentAccentColor, fraction: 0.65).cgColor
        progressGlowBead.opacity = (self.songProgress > 0.002 && effectiveProgressPosition() != .hidden) ? 1.0 : 0.0
        CATransaction.commit()
    }
}
