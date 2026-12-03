import AppKit
import AretuzaKit

/// The icon in the menu bar: the Aretuza mark from the same pixel rows as the board's logo, at 16 points.
/// It is a template image, so macOS colours it for a light or a dark menu bar.
enum MenuIcon {
    static func image() -> NSImage {
        let image = NSImage(size: NSSize(width: 16, height: 16))
        for pixels in [16, 32] {
            if let rep = rep(pixels) { image.addRepresentation(rep) }
        }
        image.isTemplate = true
        image.accessibilityDescription = "Aretuza.Code"
        return image
    }

    /// The mark at `pixels` pixels, shown 16 points wide: 16 pixels on a normal screen, 32 on a Retina screen.
    private static func rep(_ pixels: Int) -> NSBitmapImageRep? {
        guard let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: pixels, pixelsHigh: pixels, bitsPerSample: 8,
                                         samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
                                         bytesPerRow: pixels * 4, bitsPerPixel: 32),
              let data = rep.bitmapData else { return nil }
        for (i, a) in Mark.alpha(pixels).enumerated() {
            data[i * 4] = 0
            data[i * 4 + 1] = 0
            data[i * 4 + 2] = 0
            data[i * 4 + 3] = a
        }
        rep.size = NSSize(width: 16, height: 16)
        return rep
    }
}
