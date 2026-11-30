// Apple Vision text recognition for the OCR benchmark.
//   vision-ocr --level accurate|fast --correction on|off --langs en-US,ja-JP [--repeat N] [--api text|documents] file...
// Prints one JSON object per file and repeat: {file, run, ms, lines:[{text, confidence, x, y, width, height}]}
// and finally {maxRSS} in bytes; boxes are normalised to a top-left origin, like NoteMind's own lines.
// Build: swiftc -O -o vision-ocr test/ocr-bench/vision-ocr.swift
import Foundation
import Vision
import CoreGraphics
import ImageIO

var level = "accurate", correction = true, langs = ["en-US"], repeatCount = 1, api = "text"
var files: [String] = []
var args = CommandLine.arguments.dropFirst().makeIterator()
while let a = args.next() {
  switch a {
  case "--level": level = args.next()!
  case "--correction": correction = args.next()! == "on"
  case "--langs": langs = args.next()!.split(separator: ",").map(String.init)
  case "--repeat": repeatCount = Int(args.next()!)!
  case "--api": api = args.next()!
  default: files.append(a)
  }
}

func load(_ path: String) -> CGImage {
  let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: path) as CFURL, nil)!
  return CGImageSourceCreateImageAtIndex(src, 0, nil)!
}

struct Line: Encodable { let text: String; let confidence: Float; let x: Double; let y: Double; let width: Double; let height: Double }
struct Result: Encodable { let file: String; let run: Int; let ms: Double; let lines: [Line] }

func box(_ r: CGRect) -> (Double, Double, Double, Double) { (Double(r.minX), Double(1 - r.maxY), Double(r.width), Double(r.height)) }

func readText(_ image: CGImage) throws -> [Line] {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = level == "fast" ? .fast : .accurate
  request.usesLanguageCorrection = correction
  request.recognitionLanguages = langs
  try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
  return (request.results ?? []).compactMap { o in
    guard let top = o.topCandidates(1).first else { return nil }
    let (x, y, w, h) = box(o.boundingBox)
    return Line(text: top.string, confidence: top.confidence, x: x, y: y, width: w, height: h)
  }
}

@available(macOS 26.0, *)
func readDocument(_ image: CGImage) async throws -> [Line] {
  var request = RecognizeDocumentsRequest()
  request.textRecognitionOptions.recognitionLanguages = langs.map { Locale.Language(identifier: $0) }
  request.textRecognitionOptions.useLanguageCorrection = correction
  let observations = try await request.perform(on: image)
  var out: [Line] = []
  for doc in observations {
    for line in doc.document.text.lines {
      let r = line.boundingRegion.boundingBox.cgRect
      let (x, y, w, h) = box(r)
      out.append(Line(text: line.transcript, confidence: 1, x: x, y: y, width: w, height: h))
    }
  }
  return out
}

let encoder = JSONEncoder()
func emit(_ r: Result) { print(String(data: try! encoder.encode(r), encoding: .utf8)!); fflush(stdout) }

let done = DispatchSemaphore(value: 0)
Task {
  do {
    for file in files {
      let image = load(file)
      for run in 0..<repeatCount {
        let started = DispatchTime.now().uptimeNanoseconds
        var lines: [Line]
        if api == "documents" {
          guard #available(macOS 26.0, *) else { throw NSError(domain: "vision-ocr", code: 1, userInfo: [NSLocalizedDescriptionKey: "RecognizeDocumentsRequest needs macOS 26"]) }
          lines = try await readDocument(image)
        } else {
          lines = try readText(image)
        }
        let ms = Double(DispatchTime.now().uptimeNanoseconds - started) / 1e6
        emit(Result(file: file, run: run, ms: ms, lines: lines))
      }
    }
  } catch {
    FileHandle.standardError.write("vision-ocr: \(error)\n".data(using: .utf8)!)
    exit(1)
  }
  var usage = rusage()
  getrusage(RUSAGE_SELF, &usage)
  print("{\"maxRSS\":\(usage.ru_maxrss)}")  // bytes on macOS
  done.signal()
}
done.wait()
