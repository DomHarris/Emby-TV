// Dev-time generator for Live TV channel artwork.
//
// Produces two sets into src/EmbyGuide.Plugin/Resources/:
//   channel-<id>.png — square category marks (icon-endpoint fallback for the
//                      guide's own apps)
//   logo-<id>.png    — wide "icon + channel name" lockups for Emby's Live TV
//                      guide, where clients show only the logo image; baking
//                      the name in keeps it visible in every Emby client
//
// Category channels come from the fixed table below (mirroring
// SnapshotService.CategoryChannels). Curated channels are read from the LIVE
// plugin data (channels.json + uploaded {id}.webp icons), so re-running this
// script refreshes the lockups for the current lineup.
//
//   swift emby-plugin/tools/render-channel-icons.swift [<plugin-data-dir>]
//
// Default data dir: /Users/domharris/docker/emby/config/data/emby-guide

import CoreGraphics
import CoreImage
import CoreText
import Foundation
import ImageIO
import UniformTypeIdentifiers

let repoRoot = URL(fileURLWithPath: #filePath)
    .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
let symbolsFontURL = repoRoot.appendingPathComponent("tvos/EmbyGuide/Fonts/MaterialSymbolsRounded.ttf")
let displayFontURL = repoRoot.appendingPathComponent("tvos/EmbyGuide/Fonts/BricolageGrotesque.ttf")
let outDir = repoRoot.appendingPathComponent("emby-plugin/src/EmbyGuide.Plugin/Resources")
let dataDir = URL(fileURLWithPath: CommandLine.arguments.count > 1
    ? CommandLine.arguments[1]
    : "/Users/domharris/docker/emby/config/data/emby-guide")

struct ChannelSpec {
    let id: String
    let name: String
    let symbol: String?
    let hex: UInt32
    let iconFile: URL?
}

let categoryChannels: [ChannelSpec] = [
    .init(id: "movies", name: "Movies", symbol: "movie", hex: 0xFFAA05, iconFile: nil),
    .init(id: "tv", name: "TV", symbol: "tv", hex: 0xFA6B3B, iconFile: nil),
    .init(id: "anime", name: "Anime", symbol: "comic_bubble", hex: 0xF0679F, iconFile: nil),
    .init(id: "standup", name: "Stand Up", symbol: "comedy_mask", hex: 0x84BC34, iconFile: nil),
    .init(id: "theatre", name: "Theatre", symbol: "theater_comedy", hex: 0x0D8A69, iconFile: nil),
]

func loadCuratedChannels() -> [ChannelSpec] {
    struct Record: Decodable {
        let Id: String
        let Name: String
        let Color: String?
        let MaterialIcon: String?
        let HasIcon: Bool?
    }
    struct Doc: Decodable { let Channels: [Record] }
    let file = dataDir.appendingPathComponent("channels.json")
    guard let data = try? Data(contentsOf: file),
          let doc = try? JSONDecoder().decode(Doc.self, from: data) else {
        print("warning: no curated channels at \(file.path)")
        return []
    }
    return doc.Channels.map { record in
        let hex = UInt32((record.Color ?? "#6d3fc7").dropFirst(), radix: 16) ?? 0x6D3FC7
        let icon = dataDir.appendingPathComponent("\(record.Id).webp")
        let hasIcon = (record.HasIcon ?? false) && FileManager.default.fileExists(atPath: icon.path)
        return ChannelSpec(
            id: record.Id,
            name: record.Name,
            symbol: hasIcon ? nil : record.MaterialIcon,
            hex: hex,
            iconFile: hasIcon ? icon : nil)
    }
}

func fourCC(_ tag: String) -> UInt32 {
    tag.unicodeScalars.reduce(0) { ($0 << 8) + UInt32($1.value) }
}

func loadFont(_ url: URL, size: CGFloat, axes: [String: Double]) -> CTFont {
    guard let data = try? Data(contentsOf: url),
          let provider = CGDataProvider(data: data as CFData),
          let cg = CGFont(provider) else { fatalError("cannot load \(url.path)") }
    let base = CTFontCreateWithGraphicsFont(cg, size, nil, nil)
    guard !axes.isEmpty else { return base }
    let variation = Dictionary(uniqueKeysWithValues: axes.map { (fourCC($0.key) as CFNumber, $0.value as CFNumber) })
    let descriptor = CTFontDescriptorCreateWithAttributes([kCTFontVariationAttribute: variation] as CFDictionary)
    return CTFontCreateCopyWithAttributes(base, size, nil, descriptor)
}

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

func makeContext(width: Int, height: Int) -> CGContext {
    CGContext(
        data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
        space: CGColorSpace(name: CGColorSpace.sRGB)!,
        bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
}

func writePNG(_ ctx: CGContext, to url: URL) {
    guard let image = ctx.makeImage(),
          let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil) else {
        fatalError("write \(url.path)")
    }
    CGImageDestinationAddImage(dest, image, nil)
    CGImageDestinationFinalize(dest)
}

func drawLine(_ ctx: CGContext, text: String, font: CTFont, fill: CGColor, center: CGPoint) {
    let attributes: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): fill,
        NSAttributedString.Key(kCTLigatureAttributeName as String): 2 as CFNumber,
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
    let bounds = CTLineGetImageBounds(line, ctx)
    ctx.textPosition = CGPoint(x: center.x - bounds.midX + ctx.textPosition.x - bounds.origin.x + bounds.origin.x,
                               y: center.y - bounds.midY)
    ctx.textPosition = CGPoint(x: center.x - bounds.midX, y: center.y - bounds.midY)
    CTLineDraw(line, ctx)
}

/// Left-aligned draw returning the drawn width.
func drawLineLeft(_ ctx: CGContext, text: String, font: CTFont, fill: CGColor, at origin: CGPoint) {
    let attributes: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
        NSAttributedString.Key(kCTForegroundColorAttributeName as String): fill,
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
    ctx.textPosition = origin
    CTLineDraw(line, ctx)
}

func textWidth(_ text: String, font: CTFont) -> CGFloat {
    let attributes: [NSAttributedString.Key: Any] = [
        NSAttributedString.Key(kCTFontAttributeName as String): font,
    ]
    let line = CTLineCreateWithAttributedString(NSAttributedString(string: text, attributes: attributes))
    return CGFloat(CTLineGetTypographicBounds(line, nil, nil, nil))
}

func loadImage(_ url: URL) -> CGImage? {
    guard let source = CGImageSourceCreateWithURL(url as CFURL, nil) else { return nil }
    return CGImageSourceCreateImageAtIndex(source, 0, nil)
}

/// Draw the channel's mark (blob+glyph or uploaded icon) into a square box.
func drawMark(_ ctx: CGContext, spec: ChannelSpec, box: CGRect) {
    if let iconFile = spec.iconFile, let icon = loadImage(iconFile) {
        ctx.saveGState()
        ctx.interpolationQuality = .high
        ctx.draw(icon, in: box.insetBy(dx: box.width * 0.02, dy: box.height * 0.02))
        ctx.restoreGState()
        return
    }
    let center = CGPoint(x: box.midX, y: box.midY)
    ctx.setFillColor(color(spec.hex))
    ctx.addPath(blobPath(center: center, radius: box.width * 0.43))
    ctx.fillPath()
    if let symbol = spec.symbol {
        let glyphFont = loadFont(symbolsFontURL, size: box.width * 0.37,
                                 axes: ["FILL": 1, "wght": 600, "GRAD": 0, "opsz": 48])
        drawLine(ctx, text: symbol, font: glyphFont, fill: color(0xFFFFFF), center: center)
    }
}

try? FileManager.default.createDirectory(at: outDir, withIntermediateDirectories: true)
let allChannels = categoryChannels + loadCuratedChannels()

for spec in allChannels {
    // Square mark (only for blob/glyph channels — uploaded icons already exist).
    if spec.iconFile == nil {
        let ctx = makeContext(width: 400, height: 400)
        drawMark(ctx, spec: spec, box: CGRect(x: 0, y: 0, width: 400, height: 400))
        writePNG(ctx, to: outDir.appendingPathComponent("channel-\(spec.id).png"))
    }

    // Wide lockup: mark + name, white text with a soft dark shadow so it reads
    // on both dark and light Emby themes.
    let width = 880
    let height = 240
    let ctx = makeContext(width: width, height: height)
    drawMark(ctx, spec: spec, box: CGRect(x: 8, y: 8, width: 224, height: 224))

    var fontSize: CGFloat = 88
    let maxTextWidth: CGFloat = CGFloat(width) - 280 - 16
    var nameFont = loadFont(displayFontURL, size: fontSize, axes: ["wght": 750, "opsz": 60])
    while textWidth(spec.name, font: nameFont) > maxTextWidth && fontSize > 40 {
        fontSize -= 4
        nameFont = loadFont(displayFontURL, size: fontSize, axes: ["wght": 750, "opsz": 60])
    }
    ctx.saveGState()
    ctx.setShadow(offset: CGSize(width: 0, height: -2), blur: 10, color: color(0x000000, alpha: 0.55))
    drawLineLeft(ctx, text: spec.name, font: nameFont, fill: color(0xFFFFFF),
                 at: CGPoint(x: 272, y: CGFloat(height) / 2 - fontSize * 0.36))
    ctx.restoreGState()
    writePNG(ctx, to: outDir.appendingPathComponent("logo-\(spec.id).png"))
    print("rendered \(spec.id) (\(spec.iconFile != nil ? "uploaded icon" : spec.symbol ?? "?")) name @\(Int(fontSize))pt")
}
