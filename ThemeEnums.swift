import Cocoa

enum ThemeFontStyle: String, Codable, CaseIterable {
    case sans = "sans"
    case rounded = "rounded"
    case serif = "serif"
    case mono = "mono"
    case avenir = "avenir"
    case futura = "futura"
    case gillSans = "gillSans"
    case georgia = "georgia"
    case helvetica = "helvetica"
    case hiragino = "hiragino"
    case markerFelt = "markerFelt"

    var displayName: String {
        switch self {
        case .sans: return L10n.tr("font.sans")
        case .rounded: return L10n.tr("font.rounded")
        case .serif: return L10n.tr("font.serif")
        case .mono: return L10n.tr("font.mono")
        case .avenir: return L10n.tr("font.avenir")
        case .futura: return L10n.tr("font.futura")
        case .gillSans: return L10n.tr("font.gillSans")
        case .georgia: return L10n.tr("font.georgia")
        case .helvetica: return L10n.tr("font.helvetica")
        case .hiragino: return L10n.tr("font.hiragino")
        case .markerFelt: return L10n.tr("font.markerFelt")
        }
    }

    func font(size: CGFloat, weight: NSFont.Weight) -> NSFont {
        switch self {
        case .sans:
            return NSFont.systemFont(ofSize: size, weight: weight)
        case .rounded:
            let base = NSFont.systemFont(ofSize: size, weight: weight)
            if let desc = base.fontDescriptor.withDesign(.rounded),
               let f = NSFont(descriptor: desc, size: size) {
                return f
            }
            return base
        case .serif:
            let base = NSFont.systemFont(ofSize: size, weight: weight)
            if let desc = base.fontDescriptor.withDesign(.serif),
               let f = NSFont(descriptor: desc, size: size) {
                return f
            }
            return base
        case .mono:
            return NSFont.monospacedSystemFont(ofSize: size, weight: weight)
        case .avenir:
            return TouchBarTheme.resolveSystemFont(family: "Avenir Next", size: size, weight: weight)
                ?? NSFont.systemFont(ofSize: size, weight: weight)
        case .futura:
            return TouchBarTheme.resolveSystemFont(family: "Futura", size: size, weight: weight)
                ?? NSFont.systemFont(ofSize: size, weight: weight)
        case .gillSans:
            return TouchBarTheme.resolveSystemFont(family: "Gill Sans", size: size, weight: weight)
                ?? NSFont.systemFont(ofSize: size, weight: weight)
        case .georgia:
            return TouchBarTheme.resolveSystemFont(family: "Georgia", size: size, weight: weight)
                ?? NSFont.systemFont(ofSize: size, weight: weight)
        case .helvetica:
            return TouchBarTheme.resolveSystemFont(family: "Helvetica Neue", size: size, weight: weight)
                ?? NSFont.systemFont(ofSize: size, weight: weight)
        case .hiragino:
            return TouchBarTheme.resolveSystemFont(family: "Hiragino Sans", size: size, weight: weight)
                ?? NSFont.systemFont(ofSize: size, weight: weight)
        case .markerFelt:
            return TouchBarTheme.resolveSystemFont(family: "Marker Felt", size: size, weight: weight)
                ?? NSFont.systemFont(ofSize: size, weight: weight)
        }
    }
}

enum ThemeLayoutMode: String, Codable, CaseIterable {
    case standard = "standard"
    case centeredMinimal = "centeredMinimal"
    case rightFlow = "rightFlow"
    case lyricsOnly = "lyricsOnly"

    var displayName: String {
        switch self {
        case .standard: return L10n.tr("layout.standard")
        case .centeredMinimal: return L10n.tr("layout.centeredMinimal")
        case .rightFlow: return L10n.tr("layout.rightFlow")
        case .lyricsOnly: return L10n.tr("layout.lyricsOnly")
        }
    }
}

enum ThemeSlotPosition: String, Codable, CaseIterable {
    case left = "left"
    case right = "right"
    case hidden = "hidden"

    var displayName: String {
        switch self {
        case .left: return L10n.tr("slot.left")
        case .right: return L10n.tr("slot.right")
        case .hidden: return L10n.tr("slot.hidden")
        }
    }
}

enum ThemeBackingPlacement: String, Codable, CaseIterable {
    case below = "below"
    case above = "above"
    case inlineBeside = "inlineBeside"

    var displayName: String {
        switch self {
        case .below: return L10n.tr("backing.below")
        case .above: return L10n.tr("backing.above")
        case .inlineBeside: return L10n.tr("backing.inline")
        }
    }
}

enum ThemeTextAlign: String, Codable, CaseIterable {
    case center = "center"
    case left = "left"
    case right = "right"

    var displayName: String {
        switch self {
        case .center: return L10n.tr("align.center")
        case .left: return L10n.tr("align.left")
        case .right: return L10n.tr("align.right")
        }
    }

    var nsAlignment: NSTextAlignment {
        switch self {
        case .center: return .center
        case .left: return .left
        case .right: return .right
        }
    }
}

enum ThemeProgressPosition: String, Codable, CaseIterable {
    case bottom = "bottom"
    case top = "top"
    case hidden = "hidden"

    var displayName: String {
        switch self {
        case .bottom: return L10n.tr("progress.bottom")
        case .top: return L10n.tr("progress.top")
        case .hidden: return L10n.tr("progress.hidden")
        }
    }
}

enum ThemeEQStyle: String, Codable, CaseIterable {
    case bars = "bars"
    case pulseDot = "pulseDot"
    case none = "none"

    var displayName: String {
        switch self {
        case .bars: return L10n.tr("eq.bars")
        case .pulseDot: return L10n.tr("eq.pulseDot")
        case .none: return L10n.tr("eq.none")
        }
    }
}

enum ThemeLineTransition: String, Codable, CaseIterable {
    case pushUp = "pushUp"
    case pushDown = "pushDown"
    case slideLeft = "slideLeft"
    case slideRight = "slideRight"
    case crossfade = "crossfade"
    case zoomSoft = "zoomSoft"
    case scaleFade = "scaleFade"
    case elasticBounce = "elasticBounce"
    case none = "none"

    var displayName: String {
        switch self {
        case .pushUp: return L10n.tr("trans.pushUp")
        case .pushDown: return L10n.tr("trans.pushDown")
        case .slideLeft: return L10n.tr("trans.slideLeft")
        case .slideRight: return L10n.tr("trans.slideRight")
        case .crossfade: return L10n.tr("trans.crossfade")
        case .zoomSoft: return L10n.tr("trans.zoomSoft")
        case .scaleFade: return L10n.tr("trans.scaleFade")
        case .elasticBounce: return L10n.tr("trans.elasticBounce")
        case .none: return L10n.tr("trans.none")
        }
    }
}

enum ThemeWordAnimation: String, Codable, CaseIterable {
    case karaokeLift = "karaokeLift"
    case smoothWipe = "smoothWipe"
    case typewriter = "typewriter"
    case glowPulse = "glowPulse"
    case waveRipple = "waveRipple"
    case springPop = "springPop"
    case spotlightGlow = "spotlightGlow"
    case neonBounce = "neonBounce"
    case elasticScale = "elasticScale"
    case letterDrop = "letterDrop"
    case solid = "solid"

    var displayName: String {
        switch self {
        case .karaokeLift: return L10n.tr("word.karaokeLift")
        case .smoothWipe: return L10n.tr("word.smoothWipe")
        case .typewriter: return L10n.tr("word.typewriter")
        case .glowPulse: return L10n.tr("word.glowPulse")
        case .waveRipple: return L10n.tr("word.waveRipple")
        case .springPop: return L10n.tr("word.springPop")
        case .spotlightGlow: return L10n.tr("word.spotlightGlow")
        case .neonBounce: return L10n.tr("word.neonBounce")
        case .elasticScale: return L10n.tr("word.elasticScale")
        case .letterDrop: return L10n.tr("word.letterDrop")
        case .solid: return L10n.tr("word.solid")
        }
    }
}

enum ThemeColorSyncMode: String, Codable, CaseIterable {
    case adaptiveArtwork = "adaptiveArtwork"
    case vividArtwork = "vividArtwork"
    case themeOnly = "themeOnly"

    var displayName: String {
        switch self {
        case .adaptiveArtwork: return L10n.tr("color.adaptive")
        case .vividArtwork: return L10n.tr("color.vivid")
        case .themeOnly: return L10n.tr("color.themeOnly")
        }
    }
}

enum ThemeNotchStyle: String, Codable, CaseIterable {
    case attachedBezel = "attachedBezel"
    case floatingIsland = "floatingIsland"
    case edgeDockStrip = "edgeDockStrip"

    var displayName: String {
        switch self {
        case .attachedBezel: return L10n.tr("notch.attachedBezel")
        case .floatingIsland: return L10n.tr("notch.floatingIsland")
        case .edgeDockStrip: return L10n.tr("notch.edgeDockStrip")
        }
    }
}

enum VocalSyncMode: String, Codable, CaseIterable {
    case balanced = "balanced"
    case strictCrowded = "strictCrowded"
    case fastLock = "fastLock"
    case manual = "manual"

    var displayName: String {
        switch self {
        case .balanced: return L10n.tr("syncMode.balanced")
        case .strictCrowded: return L10n.tr("syncMode.strictCrowded")
        case .fastLock: return L10n.tr("syncMode.fastLock")
        case .manual: return L10n.tr("syncMode.manual")
        }
    }
}
