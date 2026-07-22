// Dev-time generator for the category channels' Live TV logos.
//
// Renders each category's Material Symbols glyph (FILL 1, wght 600 — the same
// axes the apps use) as white on the category's candy colour, into 400x400
// PNGs embedded in the plugin (Resources/channel-<id>.png). Run on macOS:
//
//   swift emby-plugin/tools/render-channel-icons.swift
//
// Categories/colours mirror CategoryChannels in Snapshot/SnapshotService.cs.

import CoreGraphics
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

let repoRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
let fontURL = repoRoot.appendingPathComponent("tvos/EmbyGuide/Fonts/MaterialSymbolsRounded.ttf")
let outDir = repoRoot.appendingPathComponent("emby-plugin/src/EmbyGuide.Plugin/Resources")

let channels: [(id: String, symbol: String, hex: UInt32)] = [
    ("movies", "movie", 0xFFAA05),
    ("tv", "tv", 0xFA6B3B),
    ("anime", "comic_bubble", 0xF0679F),
    ("standup", "comedy_mask", 0x84BC34),
    ("theatre", "theater_comedy", 0x0D8A69),
]

func fourCC(_ tag: String) -> UInt32 {
    tag.unicodeScalars.reduce(0) { ($0 << 8) + UInt32($1.value) }
}

guard let fontData = try? Data(contentsOf: fontURL),
      let provider = CGDataProvider(data: fontData as CFData),
      let cgBase = CGFont(provider) else {
    fatalError("cannot load \(fontURL.path)")
}
let baseFont = CTFontCreateWithGraphicsFont(cgBase, 148, nil, nil)
let variation: [CFNumber: CFNumber] = [
    fourCC("FILL") as CFNumber: 1 as CFNumber,
    fourCC("wght") as CFNumber: 600 as CFNumber,
    fourCC("GRAD") as CFNumber: 0 as CFNumber,
    fourCC("opsz") as CFNumber: 48 as CFNumber,
]
let descriptor = CTFontDescriptorCreateWithAttributes([
    kCTFontVariationAttribute: variation,
] as CFDictionary)
let font = CTFontCreateCopyWithAttributes(baseFont, 148, nil, descriptor)

func color(_ hex: UInt32, alpha: CGFloat = 1) -> CGColor {
    CGColor(
        srgbRed: CGFloat((hex >> 16) & 0xFF) / 255,
        green: CGFloat((hex >> 8) & 0xFF) / 255,
        blue: CGFloat(hex & 0xFF) / 255,
        alpha: alpha)
}

/// Eight-lobed "cookie" blob approximating the apps' channel shapes.
func blobPath(center: CGPoint, radius: CGFloat, lobes: Int = 8, depth: CGFloat = 0.09) -> CGPath {
    let path = CGMutablePath()
    let steps = 720
    for i in 0...steps {
        let t = CGFloat(i) / CGFloat(steps) * 2 * .pi
        let r = radius * (1 + depth * cos(CGFloat(lobes) * t))
        let p = CGPoint(x: center.x + r * cos(t), y: center.y + r * sin(t))
        if i == 0 { path.move(to: p) } else { path.addLine(to: p) }
    }
    path.closeSubpath()
    return path
}

try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)

for channel in channels {
    let size = 400
    guard let ctx = CGContext(
        data: nil, width: size, height: size, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { fatalError("ctx") }

    // Transparent canvas, coloured blob, white glyph.
    ctx.setFillColor(color(channel.hex))
    ctx.addPath(blobPath(center: CGPoint(x: 200, y: 200), radius: 172))
    ctx.fillPath()

    let attributes: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): color(0xFFFFFF),
        NSAttributedString.Key(kCTLigatureAttributeName as String): 2 as CFNumber,
    ]
    let line = CTLineCreateWithAttributedString(
        NSAttributedString(string: channel.symbol, attributes: attributes))
    let bounds = CTLineGetImageBounds(line, ctx)
    ctx.textPosition = CGPoint(
        x: 200 - bounds.midX + ctx.textPosition.x,
        y: 200 - bounds.midY + ctx.textPosition.y)
    CTLineDraw(line, ctx)

    guard let image = ctx.makeImage() else { fatalError("image") }
    let out = outDir.appendingPathComponent("channel-\(channel.id).png")
    guard let dest = CGImageDestinationCreateWithURL(out as CFURL, UTType.png.identifier as CFString, 1, nil) else { fatalError("dest") }
    CGImageDestinationAddImage(dest, image, nil)
    CGImageDestinationFinalize(dest)
    print("wrote \(out.lastPathComponent) (glyph bounds \(Int(bounds.width))x\(Int(bounds.height)))")
}
