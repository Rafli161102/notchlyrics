import Cocoa
import QuartzCore

extension TouchBarLyricsView {
    static func smoothstep(_ edge0: CGFloat, _ edge1: CGFloat, _ x: CGFloat) -> CGFloat {
        let denom = max(0.0001, edge1 - edge0)
        let t = min(1.0, max(0.0, (x - edge0) / denom))
        return t * t * (3.0 - 2.0 * t)
    }

    static func splitClusterSafeTokens(_ text: String) -> [String] {
        var tokens: [String] = []
        var buf = ""
        for ch in text {
            buf.append(ch)
            if ch == " " {
                tokens.append(buf)
                buf = ""
            }
        }
        if !buf.isEmpty { tokens.append(buf) }
        return tokens
    }

    func buildPerCharacterAttributedString(
        text: String,
        fontSize: CGFloat,
        baseWeight: NSFont.Weight,
        highlightWeight: NSFont.Weight,
        progress: CGFloat,
        introReveal: CGFloat,
        vocalBoost: CGFloat,
        intonation: CGFloat,
        onset: CGFloat,
        sungColor: NSColor,
        activeColor: NSColor,
        upcomingColor: NSColor,
        alignment: NSTextAlignment,
        compactBounce: Bool = false
    ) -> NSAttributedString {
        let bounceScale: CGFloat = compactBounce ? 0.55 : 1.0
        let result = NSMutableAttributedString()
        let baseFont = theme.resolvedFont(size: fontSize, weight: baseWeight)
        let emphFont = theme.resolvedFont(size: fontSize, weight: highlightWeight)
        let scaledUpFont = theme.resolvedFont(size: fontSize + (compactBounce ? 0.6 : 1.5), weight: highlightWeight)
        let paragraph = NSMutableParagraphStyle()
        paragraph.alignment = alignment
        paragraph.lineBreakMode = allowsMultiline ? .byWordWrapping : .byTruncatingTail
        if allowsMultiline {
            paragraph.lineSpacing = 1.0
        }
        if TextRomanizer.isRTLScript(text) {
            paragraph.baseWritingDirection = .rightToLeft
        }

        let wordMode = characterAnimationEnabled ? theme.wordAnimation : .solid

        // Complex scripts (Arabic, Hebrew, Hindi/Indic, Thai) require intact ligature runs:
        // animate smoothly at word-cluster boundaries with uniform font & zero baseline breaks.
        if TextRomanizer.requiresClusterGrouping(text) {
            let tokens = Self.splitClusterSafeTokens(text)
            let totalChars = max(1, text.count)
            let cursor = progress * CGFloat(totalChars)
            var charOffset = 0
            for tok in tokens {
                let len = max(1, tok.count)
                let mid = CGFloat(charOffset) + CGFloat(len) * 0.5
                let dist = mid - cursor
                let revealAlpha = wordMode == .solid ? 1.0 : min(1.0, max(0.65, introReveal))
                let color: NSColor
                if wordMode == .solid || (!isPlayingState && progress >= 0.99) {
                    color = sungColor
                } else if dist < -1.5 {
                    let decay = Self.smoothstep(-5.0, -1.5, dist)
                    let frac = (0.16 + vocalBoost * 0.14 + intonation * 0.12) * (0.4 + decay * 0.6)
                    color = sungColor.blended(with: activeColor, fraction: frac).withAlphaComponent(revealAlpha)
                } else if dist <= 0.8 {
                    let focus = 1.0 - Self.smoothstep(0.0, 2.2, abs(dist))
                    let frac = min(1.0, 0.52 + focus * 0.48 + onset * 0.15)
                    color = sungColor.blended(with: activeColor, fraction: frac).withAlphaComponent(revealAlpha)
                } else {
                    let edge = 1.0 - Self.smoothstep(0.8, 5.5, dist)
                    color = upcomingColor.blended(with: activeColor, fraction: edge * 0.68).withAlphaComponent(max(upcomingColor.alphaComponent, edge) * revealAlpha)
                }
                result.append(NSAttributedString(string: tok, attributes: [
                    .font: baseFont,
                    .foregroundColor: color,
                    .paragraphStyle: paragraph
                ]))
                charOffset += tok.count
            }
            return result
        }

        let chars = Array(text)
        let total = max(1, chars.count)
        let cursor = progress * CGFloat(total)

        for (i, ch) in chars.enumerated() {
            let idx = CGFloat(i)
            let dist = idx - cursor

            let charDelay = (idx / CGFloat(total)) * 0.22
            let revealT = Self.smoothstep(charDelay, charDelay + 0.55, introReveal)
            let charAlphaFactor = 0.62 + revealT * 0.38

            let color: NSColor
            var baselineOffset: CGFloat = 0
            var charFont: NSFont = baseFont

            switch wordMode {
            case .solid:
                color = sungColor

            case .typewriter:
                let revealLimit = min(1.0, max(0.12, introReveal * 1.15)) * CGFloat(total)
                let vis = idx <= revealLimit ? 1.0 : max(0.14, 1.0 - (idx - revealLimit) * 0.38)
                if dist <= 0.8 {
                    let intensity = 1.0 - Self.smoothstep(0.0, 2.2, abs(dist))
                    let pulse = min(1.0, 0.24 + intensity * (0.46 + intonation * 0.22 + onset * 0.15))
                    color = sungColor.blended(with: activeColor, fraction: pulse).withAlphaComponent(vis)
                    baselineOffset = intensity * (0.30 + onset * 0.35)
                } else {
                    color = upcomingColor.withAlphaComponent(upcomingColor.alphaComponent * vis)
                }

            case .smoothWipe:
                if dist < -1.0 {
                    let tailGlow = Self.smoothstep(-4.0, -1.0, dist) * (0.20 + intonation * 0.18)
                    color = sungColor.blended(with: activeColor, fraction: tailGlow).withAlphaComponent(charAlphaFactor)
                } else if dist <= 1.2 {
                    let frac = 1.0 - Self.smoothstep(0.0, 1.4, abs(dist))
                    let mix = min(1.0, frac * (0.85 + vocalBoost * 0.15 + onset * 0.15))
                    color = upcomingColor.blended(with: activeColor, fraction: mix).withAlphaComponent(max(0.78, charAlphaFactor))
                } else {
                    let pre = (1.0 - Self.smoothstep(1.2, 3.2, dist)) * 0.38
                    color = upcomingColor.blended(with: activeColor, fraction: pre).withAlphaComponent(upcomingColor.alphaComponent * charAlphaFactor)
                }

            case .glowPulse:
                if dist < -1.2 {
                    let decay = Self.smoothstep(-4.2, -1.2, dist)
                    let tint = (0.24 + vocalBoost * 0.16 + intonation * 0.18) * (0.45 + 0.55 * decay)
                    color = sungColor.blended(with: activeColor, fraction: tint)
                } else if dist <= 1.6 {
                    let intensity = 1.0 - Self.smoothstep(0.0, 1.7, abs(dist))
                    let strength = min(1.0, 0.52 + intensity * (0.42 + onset * 0.20 + intonation * 0.14))
                    color = sungColor.blended(with: activeColor, fraction: strength)
                    baselineOffset = intensity * (0.40 + intonation * 0.45)
                    if intensity > 0.35 { charFont = emphFont }
                } else {
                    let anticipate = (1.0 - Self.smoothstep(1.6, 3.5, dist)) * 0.36
                    color = upcomingColor.blended(with: activeColor, fraction: anticipate)
                }

            case .karaokeLift:
                if !isPlayingState && progress >= 0.99 {
                    color = sungColor
                } else if dist < -1.2 {
                    // Warm chromatic memory tail tapering gently back to sungColor
                    let tailFade = Self.smoothstep(-4.4, -1.2, dist)
                    let frac = (0.16 + vocalBoost * 0.12) + tailFade * (0.22 + intonation * 0.16)
                    color = sungColor.blended(with: activeColor, fraction: min(0.75, frac)).withAlphaComponent(charAlphaFactor)
                    baselineOffset = tailFade * (0.25 + intonation * 0.22)
                } else if dist <= 1.1 {
                    // Intonation-coupled syllable focal lift + onset impulse
                    let intensity = 1.0 - Self.smoothstep(0.0, 1.45, abs(dist + 0.05))
                    let c = sungColor.blended(with: activeColor, fraction: min(1.0, 0.42 + intensity * (0.50 + onset * 0.15)))
                    color = c.withAlphaComponent(max(0.86, charAlphaFactor))
                    baselineOffset = intensity * (0.70 + vocalBoost * 0.55 + intonation * 1.10 + onset * 0.65) * bounceScale
                    if intensity > 0.45 { charFont = emphFont }
                } else {
                    // Anticipatory chromatic pre-glow for upcoming syllable readability
                    let edgeBlend = 1.0 - Self.smoothstep(1.1, 3.5, dist)
                    let c = upcomingColor.blended(with: activeColor, fraction: edgeBlend * (0.48 + intonation * 0.16))
                    color = c.withAlphaComponent(c.alphaComponent * charAlphaFactor)
                    baselineOffset = edgeBlend * (0.22 + intonation * 0.24) * bounceScale
                }

            case .waveRipple:
                let wave = CGFloat(sin(Double(i) * 0.65 - animPhase * 1.45))
                if dist <= 1.6 {
                    let proximity = 1.0 - Self.smoothstep(0.0, 3.8, abs(dist))
                    let waveAmp = (0.45 + vocalBoost * 0.65 + onset * 0.45) * bounceScale
                    baselineOffset = max(0, wave) * (0.35 + proximity * 0.85) * waveAmp
                    let mix = min(1.0, 0.26 + proximity * 0.68 + max(0, wave) * 0.18)
                    color = sungColor.blended(with: activeColor, fraction: mix).withAlphaComponent(max(0.84, charAlphaFactor))
                    if proximity > 0.55 { charFont = emphFont }
                } else {
                    let tailWave = (1.0 - Self.smoothstep(1.6, 5.0, dist))
                    baselineOffset = max(0, wave) * tailWave * 0.35 * bounceScale
                    color = upcomingColor.blended(with: activeColor, fraction: tailWave * 0.42).withAlphaComponent(upcomingColor.alphaComponent * charAlphaFactor)
                }

            case .springPop:
                if dist < -1.0 {
                    let springTail = Self.smoothstep(-3.8, -1.0, dist)
                    color = sungColor.blended(with: activeColor, fraction: springTail * 0.32).withAlphaComponent(charAlphaFactor)
                    baselineOffset = springTail * 0.25 * bounceScale
                } else if dist <= 1.5 {
                    let hit = 1.0 - Self.smoothstep(0.0, 1.6, abs(dist))
                    let overshoot = sin(Double(hit) * Double.pi * 0.85)
                    baselineOffset = CGFloat(overshoot) * (1.15 + onset * 0.90 + vocalBoost * 0.60) * bounceScale
                    color = sungColor.blended(with: activeColor, fraction: min(1.0, 0.55 + hit * 0.45))
                    if hit > 0.30 { charFont = scaledUpFont }
                } else {
                    color = upcomingColor.withAlphaComponent(upcomingColor.alphaComponent * charAlphaFactor)
                }

            case .spotlightGlow:
                let spotlight = 1.0 - Self.smoothstep(0.0, 2.6, abs(dist))
                if dist <= 2.2 {
                    let bright = min(1.0, 0.20 + spotlight * (0.78 + onset * 0.18))
                    color = (dist <= 0.4 ? sungColor : upcomingColor).blended(with: activeColor, fraction: bright)
                    baselineOffset = spotlight * (0.35 + intonation * 0.40) * bounceScale
                    if spotlight > 0.45 { charFont = scaledUpFont }
                } else {
                    color = upcomingColor.withAlphaComponent(upcomingColor.alphaComponent * 0.72 * charAlphaFactor)
                }

            case .neonBounce:
                let pulse = 0.5 + 0.5 * CGFloat(sin(animPhase * 1.6 - Double(i) * 0.35))
                if dist <= 1.4 {
                    let core = 1.0 - Self.smoothstep(0.0, 2.0, abs(dist))
                    let mix = min(1.0, 0.35 + core * 0.55 + pulse * 0.20)
                    color = sungColor.blended(with: activeColor, fraction: mix)
                    baselineOffset = (core * (0.85 + vocalBoost * 0.75) + pulse * 0.35) * bounceScale
                    if core > 0.38 { charFont = emphFont }
                } else {
                    let rim = (1.0 - Self.smoothstep(1.4, 4.2, dist)) * (0.35 + pulse * 0.20)
                    color = upcomingColor.blended(with: activeColor, fraction: rim).withAlphaComponent(upcomingColor.alphaComponent * charAlphaFactor)
                }

            case .elasticScale:
                if dist < -1.0 {
                    color = sungColor.blended(with: activeColor, fraction: 0.18).withAlphaComponent(charAlphaFactor)
                } else if dist <= 1.5 {
                    let peak = 1.0 - Self.smoothstep(0.0, 1.5, abs(dist))
                    color = sungColor.blended(with: activeColor, fraction: min(1.0, 0.45 + peak * 0.55))
                    if peak > 0.35 { charFont = scaledUpFont }
                    baselineOffset = peak * (0.35 + onset * 0.45) * bounceScale
                } else {
                    let lead = 1.0 - Self.smoothstep(1.5, 3.2, dist)
                    color = upcomingColor.blended(with: activeColor, fraction: lead * 0.32).withAlphaComponent(upcomingColor.alphaComponent * charAlphaFactor)
                }

            case .letterDrop:
                let dropY = (1.0 - revealT) * 2.2 * bounceScale
                if dist <= 1.0 {
                    let focus = 1.0 - Self.smoothstep(0.0, 1.8, abs(dist))
                    color = sungColor.blended(with: activeColor, fraction: min(1.0, 0.30 + focus * 0.65)).withAlphaComponent(max(0.75, revealT))
                    baselineOffset = dropY + focus * 0.45 * bounceScale
                    if focus > 0.45 { charFont = emphFont }
                } else {
                    color = upcomingColor.withAlphaComponent(upcomingColor.alphaComponent * max(0.28, revealT))
                    baselineOffset = dropY
                }
            }

            let attrs: [NSAttributedString.Key: Any] = [
                .font: charFont,
                .foregroundColor: color,
                .baselineOffset: baselineOffset,
                .paragraphStyle: paragraph
            ]
            result.append(NSAttributedString(string: String(ch), attributes: attrs))
        }

        return result
    }

    static func fittedFontSize(
        text: String,
        targetSize: CGFloat,
        minSize: CGFloat,
        weight: NSFont.Weight,
        fontStyle: ThemeFontStyle,
        customFontName: String = "",
        maxWidth: CGFloat,
        maxHeight: CGFloat
    ) -> CGFloat {
        guard !text.isEmpty, maxWidth > 20, maxHeight > 12 else { return targetSize }
        var size = max(minSize, targetSize)
        let paragraph = NSMutableParagraphStyle()
        paragraph.lineBreakMode = .byWordWrapping
        paragraph.lineSpacing = 1.0
        let trimmedCustom = customFontName.trimmingCharacters(in: .whitespacesAndNewlines)

        while size > minSize {
            let font = (!trimmedCustom.isEmpty ? TouchBarTheme.resolveSystemFont(family: trimmedCustom, size: size, weight: weight) : nil)
                ?? fontStyle.font(size: size, weight: weight)
            let rect = (text as NSString).boundingRect(
                with: NSSize(width: maxWidth, height: 400),
                options: [.usesLineFragmentOrigin, .usesFontLeading],
                attributes: [.font: font, .paragraphStyle: paragraph]
            )
            if ceil(rect.height) <= maxHeight {
                return size
            }
            size -= 0.5
        }
        return minSize
    }
}
