// Draws the synthetic OCR corpus: reads the case list as JSON on stdin and
// writes <id>.png (or .jpg) into the folder named by the first argument. Text is set
// with Core Text in installed macOS fonts; photo cases are then rotated, lit
// unevenly, blurred, given seeded noise and stored as <id>.jpg.
// Build: swiftc -O -o render test/ocr-bench/render.swift
import Foundation
import CoreGraphics
import CoreText
import CoreImage
import ImageIO
import UniformTypeIdentifiers

struct Block: Decodable { let font: String; let size: Double; let x: Double; let y: Double; let lines: [String]; let pitch: Double; let ink: String?; let tabs: [Double]? }
struct Degrade: Decodable { let rotate: Double; let blur: Double; let light: Double; let noise: Double; let jpeg: Double }
struct Case: Decodable { let id: String; let width: Int; let height: Int; let background: String; let blocks: [Block]; let degrade: Degrade? }

func color(_ hex: String) -> CGColor {
  let v = UInt32(hex.dropFirst(), radix: 16) ?? 0
  return CGColor(srgbRed: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
}

func font(_ name: String, _ size: Double) -> CTFont {
  let f = CTFontCreateWithName(name as CFString, size, nil)
  let got = CTFontCopyPostScriptName(f) as String
  if got != name { FileHandle.standardError.write("font \(name) not installed (got \(got))\n".data(using: .utf8)!); exit(2) }
  return f
}

let space = CGColorSpace(name: CGColorSpace.sRGB)!
func context(_ w: Int, _ h: Int) -> CGContext {
  CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w * 4, space: space, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
}

func paper(_ ctx: CGContext, _ c: Case) {
  let w = CGFloat(c.width), h = CGFloat(c.height)
  switch c.background {
  case "card":  // an index card: cream, a red header rule, faint blue rules
    ctx.setFillColor(color("#fbf8ef")); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.setStrokeColor(color("#e3a3a8")); ctx.setLineWidth(2)
    ctx.move(to: CGPoint(x: 0, y: h - 100)); ctx.addLine(to: CGPoint(x: w, y: h - 100)); ctx.strokePath()
    ctx.setStrokeColor(color("#bcd3ea")); ctx.setLineWidth(1)
    var y = h - 100 - 46.0
    while y > 0 { ctx.move(to: CGPoint(x: 0, y: y)); ctx.addLine(to: CGPoint(x: w, y: y)); y -= 46 }
    ctx.strokePath()
  case "lined":  // ruled notebook paper
    ctx.setFillColor(color("#ffffff")); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
    ctx.setStrokeColor(color("#a9c4e4")); ctx.setLineWidth(1)
    var y = h - 30.0
    while y > 0 { ctx.move(to: CGPoint(x: 0, y: y)); ctx.addLine(to: CGPoint(x: w, y: y)); y -= 51 }
    ctx.strokePath()
  default:
    ctx.setFillColor(color("#ffffff")); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  }
}

func draw(_ c: Case) -> CGImage {
  let ctx = context(c.width, c.height)
  paper(ctx, c)
  for b in c.blocks {
    let f = font(b.font, b.size)
    let ascent = CTFontGetAscent(f)
    let ink = color(b.ink ?? "#1a1a1a")
    for (i, line) in b.lines.enumerated() {
      let baseline = Double(c.height) - (b.y + Double(ascent) + Double(i) * b.pitch)
      let cells = line.components(separatedBy: "\t")
      for (j, cell) in cells.enumerated() {
        let x = b.x + (b.tabs?[j] ?? 0)
        let text = NSAttributedString(string: cell, attributes: [kCTFontAttributeName as NSAttributedString.Key: f, kCTForegroundColorAttributeName as NSAttributedString.Key: ink])
        let ct = CTLineCreateWithAttributedString(text)
        let width = CTLineGetTypographicBounds(ct, nil, nil, nil)
        if x + width > Double(c.width) - 10 { FileHandle.standardError.write("\(c.id): line too wide: \(cell)\n".data(using: .utf8)!); exit(3) }
        ctx.textPosition = CGPoint(x: x, y: baseline)
        CTLineDraw(ct, ctx)
      }
    }
    if let last = b.lines.indices.last, Double(c.height) - (b.y + Double(last) * b.pitch + b.size * 1.4) < 0 {
      FileHandle.standardError.write("\(c.id): block runs off the page\n".data(using: .utf8)!); exit(3)
    }
  }
  return ctx.makeImage()!
}

// A small deterministic generator, so noise is the same on every run.
struct Seeded { var s: UInt64; mutating func next() -> Double { s = s &* 6364136223846793005 &+ 1442695040888963407; return Double(s >> 11) / Double(1 << 53) } }

func degrade(_ image: CGImage, _ d: Degrade, seed: UInt64) -> Data {
  let w = image.width, h = image.height
  // Rotate on a table-coloured background, keeping the frame.
  let ctx = context(w, h)
  ctx.setFillColor(color("#5b4a3c")); ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
  ctx.translateBy(x: CGFloat(w) / 2, y: CGFloat(h) / 2)
  ctx.rotate(by: CGFloat(d.rotate * .pi / 180))
  let inset = 0.94  // the page sits a little inside the photo
  ctx.scaleBy(x: inset, y: inset)
  ctx.interpolationQuality = .high
  ctx.draw(image, in: CGRect(x: -CGFloat(w) / 2, y: -CGFloat(h) / 2, width: CGFloat(w), height: CGFloat(h)))
  var out = ctx.makeImage()!
  // Blur.
  let ci = CIContext(options: [.workingColorSpace: space, .outputColorSpace: space])
  if d.blur > 0 {
    let blurred = CIImage(cgImage: out).clampedToExtent().applyingGaussianBlur(sigma: d.blur).cropped(to: CGRect(x: 0, y: 0, width: w, height: h))
    out = ci.createCGImage(blurred, from: CGRect(x: 0, y: 0, width: w, height: h), format: .RGBA8, colorSpace: space)!
  }
  // Uneven light (darker toward one corner) and seeded noise, in the pixels.
  let pc = context(w, h)
  pc.draw(out, in: CGRect(x: 0, y: 0, width: w, height: h))
  let data = pc.data!.bindMemory(to: UInt8.self, capacity: w * h * 4)
  var rng = Seeded(s: seed)
  for y in 0..<h {
    for x in 0..<w {
      let fx = Double(x) / Double(w), fy = Double(y) / Double(h)
      let shade = 1 - d.light * (0.15 + 0.85 * (fx * 0.6 + fy * 0.4)) * (0.6 + 0.4 * sin(fx * 3 + fy * 2))
      let n = (rng.next() + rng.next() - 1) * d.noise
      let o = (y * w + x) * 4
      for c in 0..<3 { data[o + c] = UInt8(max(0, min(255, Double(data[o + c]) * shade + n))) }
    }
  }
  out = pc.makeImage()!
  // The photo is stored as the JPEG itself.
  let jpeg = NSMutableData()
  let dest = CGImageDestinationCreateWithData(jpeg, UTType.jpeg.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, out, [kCGImageDestinationLossyCompressionQuality: d.jpeg] as CFDictionary)
  CGImageDestinationFinalize(dest)
  return jpeg as Data
}

func writePNG(_ image: CGImage, _ url: URL) {
  // Flatten to opaque RGB so every engine sees identical pixels.
  let ctx = CGContext(data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width * 4, space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)!
  ctx.draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
  let dest = CGImageDestinationCreateWithURL(url as CFURL, UTType.png.identifier as CFString, 1, nil)!
  CGImageDestinationAddImage(dest, ctx.makeImage()!, nil)
  if !CGImageDestinationFinalize(dest) { FileHandle.standardError.write("could not write \(url.path)\n".data(using: .utf8)!); exit(4) }
}

let folder = URL(fileURLWithPath: CommandLine.arguments[1])
let cases = try JSONDecoder().decode([Case].self, from: FileHandle.standardInput.readDataToEndOfFile())
for (i, c) in cases.enumerated() {
  let image = draw(c)
  if let d = c.degrade { try degrade(image, d, seed: UInt64(1000 + i)).write(to: folder.appendingPathComponent(c.id + ".jpg")) }
  else { writePNG(image, folder.appendingPathComponent(c.id + ".png")) }
  print(c.id)
}
