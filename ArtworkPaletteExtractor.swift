import Cocoa
import ImageIO

// MARK: - Dynamic Song Artwork Color Palette & WCAG AA Guard

struct SongColorPalette: Equatable {
    let accent: NSColor
    let backingAccent: NSColor
    let surfaceTint: NSColor
}

enum ArtworkPaletteExtractor {
    static func extract(from base64OrData: Data) -> SongColorPalette? {
        // Downsample at decode time: covers are often 1400x1400 and we only
        // need a 32x32 color histogram.
        guard let source = CGImageSourceCreateWithData(base64OrData as CFData, nil) else {
            return nil
        }
        let thumbOptions: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 48
        ]
        guard let cgImage = CGImageSourceCreateThumbnailAtIndex(
            source,
            0,
            thumbOptions as CFDictionary
        ) else {
            return nil
        }

        let size = 32
        let bytesPerRow = size * 4
        var pixels = [UInt8](repeating: 0, count: size * bytesPerRow)
        guard let colorSpace = CGColorSpace(name: CGColorSpace.sRGB),
              let ctx = CGContext(
                data: &pixels,
                width: size,
                height: size,
                bitsPerComponent: 8,
                bytesPerRow: bytesPerRow,
                space: colorSpace,
                bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue
              ) else {
            return nil
        }

        ctx.interpolationQuality = .medium
        ctx.draw(cgImage, in: CGRect(x: 0, y: 0, width: size, height: size))

        // 12 hue buckets to find vibrant dominant theme color without washed grays
        struct Bucket {
            var rSum: CGFloat = 0
            var gSum: CGFloat = 0
            var bSum: CGFloat = 0
            var weight: CGFloat = 0
        }
        var buckets = Array(repeating: Bucket(), count: 12)
        var fallbackR: CGFloat = 0, fallbackG: CGFloat = 0, fallbackB: CGFloat = 0, fallbackW: CGFloat = 0

        for i in stride(from: 0, to: pixels.count, by: 4) {
            let a = CGFloat(pixels[i + 3]) / 255.0
            if a < 0.5 { continue }
            let r = CGFloat(pixels[i]) / 255.0
            let g = CGFloat(pixels[i + 1]) / 255.0
            let b = CGFloat(pixels[i + 2]) / 255.0

            let cMax = max(r, g, b)
            let cMin = min(r, g, b)
            let delta = cMax - cMin
            let sat = cMax > 0.01 ? (delta / cMax) : 0
            let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b

            fallbackR += r; fallbackG += g; fallbackB += b; fallbackW += 1

            // Skip near-black / near-white / gray background pixels for accent scoring
            if sat < 0.22 || lum < 0.08 || lum > 0.90 { continue }

            var hue: CGFloat = 0
            if delta > 0.001 {
                if cMax == r {
                    hue = ((g - b) / delta).truncatingRemainder(dividingBy: 6)
                } else if cMax == g {
                    hue = ((b - r) / delta) + 2
                } else {
                    hue = ((r - g) / delta) + 4
                }
                hue /= 6.0
                if hue < 0 { hue += 1.0 }
            }

            let idx = min(11, max(0, Int(hue * 12.0)))
            let w = sat * sat * (0.4 + 0.6 * sin(min(1, max(0, lum)) * .pi))
            buckets[idx].rSum += r * w
            buckets[idx].gSum += g * w
            buckets[idx].bSum += b * w
            buckets[idx].weight += w
        }

        let sorted = buckets.enumerated()
            .filter { $0.element.weight > 0.05 }
            .sorted { $0.element.weight > $1.element.weight }

        let primary: NSColor
        if let best = sorted.first?.element {
            primary = NSColor(
                srgbRed: best.rSum / best.weight,
                green: best.gSum / best.weight,
                blue: best.bSum / best.weight,
                alpha: 1.0
            )
        } else if fallbackW > 0 {
            primary = NSColor(
                srgbRed: fallbackR / fallbackW,
                green: fallbackG / fallbackW,
                blue: fallbackB / fallbackW,
                alpha: 1.0
            )
        } else {
            return nil
        }

        // Pick secondary bucket separated in hue by >= 2 bins if available, else hue-shift 35 deg
        let secondary: NSColor
        if let firstIdx = sorted.first?.offset,
           let alt = sorted.dropFirst().first(where: {
               let dist = abs($0.offset - firstIdx)
               return min(dist, 12 - dist) >= 2 && $0.element.weight > (sorted[0].element.weight * 0.28)
           })?.element {
            secondary = NSColor(
                srgbRed: alt.rSum / alt.weight,
                green: alt.gSum / alt.weight,
                blue: alt.bSum / alt.weight,
                alpha: 1.0
            )
        } else {
            var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 1
            primary.usingColorSpace(.sRGB)?.getHue(&h, saturation: &s, brightness: &b, alpha: &a)
            let shiftedHue = (h + 0.09).truncatingRemainder(dividingBy: 1.0)
            secondary = NSColor(hue: shiftedHue, saturation: max(0.35, min(0.85, s * 0.9)), brightness: min(0.95, max(0.55, b)), alpha: 1.0)
        }

        return SongColorPalette(
            accent: primary,
            backingAccent: secondary,
            surfaceTint: primary
        )
    }
}

extension NSColor {
    func blended(with other: NSColor, fraction: CGFloat) -> NSColor {
        let f = min(max(fraction, 0), 1)
        let c1 = self.usingColorSpace(.sRGB) ?? self
        let c2 = other.usingColorSpace(.sRGB) ?? other
        return NSColor(
            srgbRed: c1.redComponent + (c2.redComponent - c1.redComponent) * f,
            green: c1.greenComponent + (c2.greenComponent - c1.greenComponent) * f,
            blue: c1.blueComponent + (c2.blueComponent - c1.blueComponent) * f,
            alpha: c1.alphaComponent + (c2.alphaComponent - c1.alphaComponent) * f
        )
    }

    func ensuringContrast(against background: NSColor, minRatio: CGFloat = 4.5) -> NSColor {
        if self.contrastRatio(with: background) >= minRatio {
            return self
        }
        let bgLum = background.relativeLuminance
        let target: NSColor = bgLum < 0.35
            ? NSColor(srgbRed: 1, green: 1, blue: 1, alpha: 1)
            : NSColor(srgbRed: 0.06, green: 0.06, blue: 0.07, alpha: 1)

        var lo: CGFloat = 0
        var hi: CGFloat = 1
        var best = target
        for _ in 0..<10 {
            let mid = 0.5 * (lo + hi)
            let candidate = self.blended(with: target, fraction: mid)
            if candidate.contrastRatio(with: background) >= minRatio {
                best = candidate
                hi = mid
            } else {
                lo = mid
            }
        }
        return best
    }
}
