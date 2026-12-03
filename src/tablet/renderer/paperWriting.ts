import { localMean, localMeanRadius, WritingMaskWorkspace, writingMaskFromInk } from "./cameraInkLift"

export const PAPER_WRITING_MAX_PIXELS = 16 * 1024 * 1024

/**
 * Keep handwriting over a transparent page. Local contrast removes paper tint,
 * uneven light and faint show-through; permissive component limits favor keeping
 * small marks over removing every speck.
 */
export function paperWriting(pixels: Uint8ClampedArray, width: number, height: number, colour: string) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > PAPER_WRITING_MAX_PIXELS
    || pixels.length !== width * height * 4 || !/^#[\da-f]{6}$/i.test(colour)) throw Error("Invalid paper cleanup image.")

  const count = width * height, grey = new Uint8Array(count)
  for (let at = 0; at < count; at++) {
    const pixel = at * 4
    grey[at] = pixels[pixel + 3] === 0 ? 255 : Math.round(pixels[pixel]! * 0.299 + pixels[pixel + 1]! * 0.587 + pixels[pixel + 2]! * 0.114)
  }

  const mean = localMean(grey, width, height, localMeanRadius(width, height))
  const raw = new Uint8Array(count)
  for (let at = 0; at < count; at++) if (pixels[at * 4 + 3] !== 0 && mean[at]! - grey[at]! >= 26) raw[at] = 1

  const workspace = new WritingMaskWorkspace(count)
  const mask = writingMaskFromInk(raw, width, height, { minimumArea: 2, minimumSize: 1, keepEdges: true }, workspace)
  const rgb = colour.slice(1).match(/.{2}/g)!.map(value => parseInt(value, 16))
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
