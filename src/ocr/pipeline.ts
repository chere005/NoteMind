// NoteMind's read of one picture: the shared core (./ppocr-core, OCR_CONFIG)
// driven through the engine's runtime. The core does all the picture work, so
// NoteMind reads exactly what every other MindSuite app reads.

import type { Engine } from "./engine"
import { OCR_CONFIG, readText, type OcrConfig, type OcrLine, type Rgba } from "./ppocr-core"

export type BundledLine = OcrLine

export interface Reading {
  lines: BundledLine[]
  timing: { detect: number; recognise: number; boxes: number; recCalls: number }
}

export interface ReadChoices {
  /** false reads with the English recogniser only (language "en"). */
  japanese?: boolean
  shouldStop?: () => boolean
  config?: OcrConfig
}

/** Reads a picture's lines (boxes are 0..1 fractions from the top-left). The caller keeps ownership of `image`. */
export async function readPicture(engine: Pick<Engine, "run" | "alphabets" | "release">, image: Rgba, choices: ReadChoices = {}): Promise<Reading> {
  const { lines, timing } = await readText(image, engine.run, engine.alphabets, {
    config: choices.config ?? OCR_CONFIG,
    language: choices.japanese === false ? "en" : "auto",
    shouldStop: choices.shouldStop,
    release: engine.release,
  })
  return { lines, timing }
}
