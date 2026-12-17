import Cocoa
import QuartzCore

extension TouchBarLyricsView {
    func hideGhostLayer(_ ghostLayer: CALayer) {
        CATransaction.begin()
        CATransaction.setDisableActions(true)
        ghostLayer.removeAllAnimations()
        ghostLayer.contents = nil
        ghostLayer.opacity = 0
        ghostLayer.isHidden = true
        CATransaction.commit()
    }

    func prepareOutgoingGhost(
        from view: NSView,
        onto ghostLayer: CALayer,
        token: inout Int,
        duration: TimeInterval,
        style: ThemeLineTransition
    ) {
        let bounds = view.bounds
        guard bounds.width > 4, bounds.height > 4,
              let rep = view.bitmapImageRepForCachingDisplay(in: bounds) else {
            return
        }
        view.cacheDisplay(in: bounds, to: rep)
        guard let cgImg = rep.cgImage else { return }

        token += 1
        let myToken = token
        let scale = window?.backingScaleFactor ?? NSScreen.main?.backingScaleFactor ?? 2.0

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        ghostLayer.removeAllAnimations()
        ghostLayer.contents = cgImg
        ghostLayer.contentsScale = scale
        ghostLayer.frame = view.frame
        ghostLayer.opacity = 1.0
        ghostLayer.transform = CATransform3DIdentity
        ghostLayer.isHidden = false
        CATransaction.commit()

        let timing = CAMediaTimingFunction(controlPoints: 0.22, 1.0, 0.36, 1.0)
        let group = CAAnimationGroup()
        group.duration = duration
        group.timingFunction = timing
        group.fillMode = .forwards
        group.isRemovedOnCompletion = false

        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 1.0
        fade.toValue = 0.0

        var anims: [CAAnimation] = [fade]
        switch style {
        case .none:
            hideGhostLayer(ghostLayer)
            return
        case .pushUp:
            let move = CABasicAnimation(keyPath: "transform.translation.y")
            move.fromValue = 0.0
            move.toValue = 9.0
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 1.0
            sc.toValue = 0.96
            anims.append(contentsOf: [move, sc])
        case .pushDown:
            let move = CABasicAnimation(keyPath: "transform.translation.y")
            move.fromValue = 0.0
            move.toValue = -9.0
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 1.0
            sc.toValue = 0.96
            anims.append(contentsOf: [move, sc])
        case .slideLeft:
            let move = CABasicAnimation(keyPath: "transform.translation.x")
            move.fromValue = 0.0
            move.toValue = -18.0
            anims.append(move)
        case .slideRight:
            let move = CABasicAnimation(keyPath: "transform.translation.x")
            move.fromValue = 0.0
            move.toValue = 18.0
            anims.append(move)
        case .crossfade:
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 1.0
            sc.toValue = 0.975
            anims.append(sc)
        case .zoomSoft:
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 1.0
            sc.toValue = 1.04
            anims.append(sc)
        case .scaleFade:
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 1.0
            sc.toValue = 0.90
            anims.append(sc)
        case .elasticBounce:
            let move = CABasicAnimation(keyPath: "transform.translation.y")
            move.fromValue = 0.0
            move.toValue = 8.0
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 1.0
            sc.toValue = 0.93
            anims.append(contentsOf: [move, sc])
        }

        group.animations = anims
        CATransaction.begin()
        CATransaction.setCompletionBlock { [weak self, weak ghostLayer] in
            guard let self = self, let ghostLayer = ghostLayer else { return }
            let activeTok = (ghostLayer === self.outgoingMainLayer) ? self.mainTransitionToken : self.backingTransitionToken
            if activeTok == myToken {
                self.hideGhostLayer(ghostLayer)
            }
        }
        ghostLayer.add(group, forKey: "ghostExit")
        CATransaction.commit()
    }

    func applyLineTransition(duration: TimeInterval) {
        guard let layer = mainLyricLabel.layer else { return }
        layer.removeAnimation(forKey: "mainLyricArrive")
        let timing = CAMediaTimingFunction(controlPoints: 0.22, 1.0, 0.36, 1.0)

        let group = CAAnimationGroup()
        group.duration = duration
        group.timingFunction = timing
        group.fillMode = .backwards

        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0.0
        fade.toValue = 1.0
        var anims: [CAAnimation] = [fade]

        switch theme.lineTransition {
        case .none:
            return
        case .pushUp:
            let slide = CABasicAnimation(keyPath: "transform.translation.y")
            slide.fromValue = -10.0
            slide.toValue = 0.0
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 0.97
            sc.toValue = 1.0
            anims.append(contentsOf: [slide, sc])
        case .pushDown:
            let slide = CABasicAnimation(keyPath: "transform.translation.y")
            slide.fromValue = 10.0
            slide.toValue = 0.0
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 0.97
            sc.toValue = 1.0
            anims.append(contentsOf: [slide, sc])
        case .slideLeft:
            let slide = CABasicAnimation(keyPath: "transform.translation.x")
            slide.fromValue = 18.0
            slide.toValue = 0.0
            anims.append(slide)
        case .slideRight:
            let slide = CABasicAnimation(keyPath: "transform.translation.x")
            slide.fromValue = -18.0
            slide.toValue = 0.0
            anims.append(slide)
        case .crossfade:
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 1.018
            sc.toValue = 1.0
            anims.append(sc)
        case .zoomSoft:
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 0.93
            sc.toValue = 1.0
            anims.append(sc)
        case .scaleFade:
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 1.09
            sc.toValue = 1.0
            anims.append(sc)
        case .elasticBounce:
            group.timingFunction = CAMediaTimingFunction(controlPoints: 0.16, 1.32, 0.30, 1.0)
            let slide = CABasicAnimation(keyPath: "transform.translation.y")
            slide.fromValue = -12.0
            slide.toValue = 0.0
            let sc = CABasicAnimation(keyPath: "transform.scale")
            sc.fromValue = 0.91
            sc.toValue = 1.0
            anims.append(contentsOf: [slide, sc])
        }

        group.animations = anims
        layer.add(group, forKey: "mainLyricArrive")
    }

    func animateBackingEntrance(duration: TimeInterval) {
        guard let layer = backingLyricLabel.layer else { return }
        layer.removeAnimation(forKey: "backingStaggerIn")

        let group = CAAnimationGroup()
        group.duration = duration
        group.beginTime = CACurrentMediaTime() + 0.025
        group.timingFunction = CAMediaTimingFunction(controlPoints: 0.22, 1.0, 0.36, 1.0)
        group.fillMode = .backwards

        let fade = CABasicAnimation(keyPath: "opacity")
        fade.fromValue = 0.0
        fade.toValue = 1.0

        let slide = CABasicAnimation(keyPath: "transform.translation.y")
        slide.fromValue = -6.0
        slide.toValue = 0.0

        group.animations = [fade, slide]
        layer.add(group, forKey: "backingStaggerIn")
    }
}
