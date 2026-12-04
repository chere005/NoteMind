import { localMean, localMeanRadius, WritingMaskWorkspace, writingMaskFromInk } from "./cameraInkLift"

export const PAPER_WRITING_MAX_PIXELS = 16 * 1024 * 1024

type PaperWritingOptions = { backgroundCleanup?: number; textLightness?: number }
const validLevel = (level: number | undefined) => level === undefined || Number.isFinite(level) && level >= 0 && level <= 100

function contrastCutoff(level: number) {
  // The middle setting is the established Tablet threshold.
  return level <= 50 ? 8 + level * 18 / 50 : 26 + (level - 50) * 36 / 50
}

/**
 * Keep handwriting over a transparent page. Local contrast removes paper tint,
 * uneven light and faint show-through; permissive component limits favor keeping
 * small marks over removing every speck.
 */
export function paperWriting(pixels: Uint8ClampedArray, width: number, height: number, colour: string, { backgroundCleanup = 50, textLightness }: PaperWritingOptions = {}) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > PAPER_WRITING_MAX_PIXELS
    || pixels.length !== width * height * 4 || !/^#[\da-f]{6}$/i.test(colour)) throw Error("Invalid paper cleanup image.")
  if (!validLevel(backgroundCleanup) || !validLevel(textLightness)) throw Error("Paper cleanup settings must be between 0 and 100.")

  const count = width * height, grey = new Uint8Array(count)
  for (let at = 0; at < count; at++) {
    const pixel = at * 4
    grey[at] = pixels[pixel + 3] === 0 ? 255 : Math.round(pixels[pixel]! * 0.299 + pixels[pixel + 1]! * 0.587 + pixels[pixel + 2]! * 0.114)
  }

  const mean = localMean(grey, width, height, localMeanRadius(width, height))
  const raw = new Uint8Array(count), cutoff = contrastCutoff(backgroundCleanup)
  for (let at = 0; at < count; at++) if (pixels[at * 4 + 3] !== 0 && mean[at]! - grey[at]! >= cutoff) raw[at] = 1

  const workspace = new WritingMaskWorkspace(count)
  const mask = writingMaskFromInk(raw, width, height, { minimumArea: 2, minimumSize: 1, keepEdges: true }, workspace)
  const lightness = textLightness === undefined ? null : Math.round(textLightness * 255 / 100)
  const rgb = lightness === null ? colour.slice(1).match(/.{2}/g)!.map(value => parseInt(value, 16)) : [lightness, lightness, lightness]
  const output = new Uint8ClampedArray(count * 4)
  for (let at = 0; at < count; at++) {
    if (!mask[at]) continue
    const pixel = at * 4, contrast = mean[at]! - grey[at]!
    output[pixel] = rgb[0]!
    output[pixel + 1] = rgb[1]!
    output[pixel + 2] = rgb[2]!
    // Retain softer stroke edges while leaving low-contrast show-through transparent.
    output[pixel + 3] = Math.round(Math.min(255, Math.max(96, (contrast - 8) * 6)) * pixels[pixel + 3]! / 255)
  }
  return { pixels: output, writingPixels: workspace.writingPixels }
}
