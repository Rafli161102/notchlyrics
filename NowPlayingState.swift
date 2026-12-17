import Cocoa

// MARK: - Private Touch Bar / DFRFoundation Bridge

private typealias DFRElementSetPresenceFn = @convention(c) (CFString, Bool) -> Void
private typealias DFRShowsCloseBoxFn = @convention(c) (Bool) -> Void

enum DFRBridge {
    private static let handle: UnsafeMutableRawPointer? = dlopen(
        "/System/Library/PrivateFrameworks/DFRFoundation.framework/DFRFoundation",
        RTLD_NOW
    )

    static func setControlStripPresence(_ identifier: String, visible: Bool) {
        guard let h = handle,
              let sym = dlsym(h, "DFRElementSetControlStripPresenceForIdentifier") else { return }
        let fn = unsafeBitCast(sym, to: DFRElementSetPresenceFn.self)
        fn(identifier as CFString, visible)
    }

    static func setShowsCloseBoxWhenFrontMost(_ show: Bool) {
        guard let h = handle,
              let sym = dlsym(h, "DFRSystemModalShowsCloseBoxWhenFrontMost") else { return }
        let fn = unsafeBitCast(sym, to: DFRShowsCloseBoxFn.self)
        fn(show)
    }

    static func addSystemTrayItem(_ item: NSTouchBarItem) {
        let sel = NSSelectorFromString("addSystemTrayItem:")
        if NSTouchBarItem.responds(to: sel) {
            NSTouchBarItem.perform(sel, with: item)
        }
    }

    static func presentSystemModalTouchBar(_ touchBar: NSTouchBar, trayID: String) {
        let sel = NSSelectorFromString("presentSystemModalTouchBar:systemTrayItemIdentifier:")
        if NSTouchBar.responds(to: sel) {
            NSTouchBar.perform(sel, with: touchBar, with: trayID as NSString)
        }
    }

    static func dismissSystemModalTouchBar(_ touchBar: NSTouchBar) {
        let sel = NSSelectorFromString("dismissSystemModalTouchBar:")
        if NSTouchBar.responds(to: sel) {
            NSTouchBar.perform(sel, with: touchBar)
        }
    }
}

struct NowPlayingState: Equatable {
    var title: String = ""
    var artist: String = ""
    var album: String = ""
    var duration: TimeInterval = 0
    var baseElapsed: TimeInterval = 0
    var timestamp: Date = Date()
    var playbackRate: Double = 1.0
    var playing: Bool = false
    var parentBundleID: String = ""
    var bundleID: String = ""
    var artworkData: String = ""

    var trackKey: String {
        "\(title.lowercased())|\(artist.lowercased())|\(Int(duration.rounded()))"
    }

    var isSafari: Bool {
        parentBundleID == "com.apple.Safari" || bundleID == "com.apple.Safari"
    }

    func currentElapsed(at now: Date = Date()) -> TimeInterval {
        guard playing else { return max(0, baseElapsed) }
        let rate = playbackRate > 0 ? playbackRate : 1.0
        let delta = max(0, now.timeIntervalSince(timestamp))
        let computed = baseElapsed + delta * rate
        return duration > 0 ? min(max(0, computed), duration) : max(0, computed)
    }
}
