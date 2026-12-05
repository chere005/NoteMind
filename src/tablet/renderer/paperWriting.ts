import { localMean, localMeanRadius, WritingMaskWorkspace, writingMaskFromInk } from "./cameraInkLift"

export const PAPER_WRITING_MAX_PIXELS = 16 * 1024 * 1024

type PaperWritingOptions = { backgroundCleanup?: number; textLightness?: number; highlightPickup?: number }
const validLevel = (level: number | undefined) => level === undefined || Number.isFinite(level) && level >= 0 && level <= 100

function contrastCutoff(level: number) {
  // The middle setting is the established Tablet threshold.
  return level <= 50 ? 8 + level * 18 / 50 : 26 + (level - 50) * 36 / 50
}

type PaperTint = { redGreen: number; greenBlue: number }
const TINT_REGIONS = 8

// Sample overlapping regions of paper. Normalizing by the brightest channel
// keeps its tint comparable under shadows. Medians let a bright marker stripe
// cross a region without making that stripe the estimated paper color.
function paperTints(pixels: Uint8ClampedArray, grey: Uint8Array, mean: Uint8Array,
  width: number, height: number, columns: number, rows: number): PaperTint[] {
  const regions: PaperTint[] = []
  for (let row = 0; row < rows; row++) {
    const top = Math.max(0, Math.floor((row - 1) * height / rows))
    const bottom = Math.min(height, Math.ceil((row + 2) * height / rows))
    const yStep = Math.max(1, Math.floor((bottom - top) / 24))
    for (let column = 0; column < columns; column++) {
      const left = Math.max(0, Math.floor((column - 1) * width / columns))
      const right = Math.min(width, Math.ceil((column + 2) * width / columns))
      const xStep = Math.max(1, Math.floor((right - left) / 24))
      const redGreen: number[] = [], greenBlue: number[] = []
      for (let y = top; y < bottom; y += yStep) {
        for (let x = left; x < right; x += xStep) {
          const at = y * width + x, pixel = at * 4
          if (pixels[pixel + 3]! < 128 || grey[at]! < 48 || grey[at]! + 24 < mean[at]!) continue
          const r = pixels[pixel]!, g = pixels[pixel + 1]!, b = pixels[pixel + 2]!
          const scale = 255 / Math.max(r, g, b)
          redGreen.push((r - g) * scale)
          greenBlue.push((g - b) * scale)
        }
      }
      redGreen.sort((a, b) => a - b)
      greenBlue.sort((a, b) => a - b)
      const middle = Math.floor(redGreen.length / 2)
      regions.push({ redGreen: redGreen[middle] ?? 0, greenBlue: greenBlue[middle] ?? 0 })
    }
  }
  return regions
}

function regionPositions(size: number, regions: number) {
  return Array.from({ length: size }, (_, pixel) => {
    const position = Math.min(regions - 1, Math.max(0, (pixel + 0.5) * regions / size - 0.5))
    const first = Math.floor(position)
    return { first, second: Math.min(first + 1, regions - 1), fraction: position - first }
  })
}

const interpolate = (a: number, b: number, fraction: number) => a + (b - a) * fraction
function highlightAlpha(r: number, g: number, b: number, grey: number, mean: number,
  paperRedGreen: number, paperGreenBlue: number, pickup: number) {
  const lightest = Math.max(r, g, b)
  if (lightest - Math.min(r, g, b) < 15 - pickup * 5 || grey < 85 - pickup * 50) return 0
  const scale = 255 / lightest
  const redGreen = (r - g) * scale - paperRedGreen
  const greenBlue = (g - b) * scale - paperGreenBlue
  const difference = Math.max(Math.abs(redGreen), Math.abs(greenBlue), Math.abs(redGreen + greenBlue))
  // Higher pickup admits darker saturated pen marks and pigments in a shadow.
  // Near-neutral strokes still take the configured text shade.
  const strongPigment = Math.max(0, pickup - 0.5) * Math.min(0.76, difference / 110)
  const separation = difference - (26 - 20 * pickup)
  if (separation < 0 || lightest < mean * (0.97 - 0.23 * pickup - strongPigment)
    || grey < mean * (0.88 - 0.39 * pickup - strongPigment)) return 0
  // Soften uncertain chroma in shadows, where JPEG artifacts and faint bleed-through are strongest.
  const fade = Math.min(1, Math.max(0, 190 - mean) / 35)
  return Math.max(2, Math.round(255 * (1 - fade * Math.max(0, 1 - separation / 18))))
}

/**
 * Keep handwriting and highlights over a transparent page. Local contrast
 * separates handwriting from uneven light, and a change in color identifies
 * a mark even when it is nearly as bright as the paper.
 */
export function paperWriting(pixels: Uint8ClampedArray, width: number, height: number, colour: string, { backgroundCleanup = 50, textLightness, highlightPickup = 50 }: PaperWritingOptions = {}) {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > PAPER_WRITING_MAX_PIXELS
    || pixels.length !== width * height * 4 || !/^#[\da-f]{6}$/i.test(colour)) throw Error("Invalid paper cleanup image.")
  if (!validLevel(backgroundCleanup) || !validLevel(textLightness) || !validLevel(highlightPickup)) throw Error("Paper cleanup settings must be between 0 and 100.")

  const count = width * height, grey = new Uint8Array(count)
  for (let at = 0; at < count; at++) {
    const pixel = at * 4
    grey[at] = pixels[pixel + 3] === 0 ? 255 : Math.round(pixels[pixel]! * 0.299 + pixels[pixel + 1]! * 0.587 + pixels[pixel + 2]! * 0.114)
  }

  const mean = localMean(grey, width, height, localMeanRadius(width, height))
  const raw = new Uint8Array(count), cutoff = contrastCutoff(backgroundCleanup)
  const pickup = highlightPickup / 100
  const columns = Math.min(TINT_REGIONS, width), rows = Math.min(TINT_REGIONS, height)
  const tints = pickup ? paperTints(pixels, grey, mean, width, height, columns, rows) : []
  const horizontal = pickup ? regionPositions(width, columns) : [], vertical = pickup ? regionPositions(height, rows) : []
  for (let y = 0; y < height; y++) {
    const row = vertical[y]
    const rowTints = row && Array.from({ length: columns }, (_, column) => {
      const { first, second, fraction } = row
      const a = tints[first * columns + column]!, b = tints[second * columns + column]!
      return { redGreen: interpolate(a.redGreen, b.redGreen, fraction), greenBlue: interpolate(a.greenBlue, b.greenBlue, fraction) }
    })
    for (let x = 0; x < width; x++) {
      const at = y * width + x, pixel = at * 4
      if (!pixels[pixel + 3]) continue
      if (rowTints) {
        const { first: left, second: right, fraction } = horizontal[x]!
        const a = rowTints[left]!, b = rowTints[right]!
        const alpha = highlightAlpha(pixels[pixel]!, pixels[pixel + 1]!, pixels[pixel + 2]!, grey[at]!, mean[at]!,
          interpolate(a.redGreen, b.redGreen, fraction), interpolate(a.greenBlue, b.greenBlue, fraction), pickup)
        if (alpha) {
          raw[at] = alpha
          continue
        }
      }
      if (mean[at]! - grey[at]! >= cutoff) raw[at] = 1
    }
  }

  const workspace = new WritingMaskWorkspace(count)
  const mask = writingMaskFromInk(raw, width, height, { minimumArea: 2, minimumSize: 1, keepEdges: true }, workspace)
  const lightness = textLightness === undefined ? null : Math.round(textLightness * 255 / 100)
  const rgb = lightness === null ? colour.slice(1).match(/.{2}/g)!.map(value => parseInt(value, 16)) : [lightness, lightness, lightness]
  const output = new Uint8ClampedArray(count * 4)
  for (let at = 0; at < count; at++) {
    if (!mask[at]) continue
    const pixel = at * 4
    if (raw[at]! > 1) {
      // A marker on dim paper should look like a marker on the cleaned white page.
      const r = pixels[pixel]!, g = pixels[pixel + 1]!, b = pixels[pixel + 2]!
      const lift = Math.min(255 / Math.max(r, g, b), 1 + 1.55 * Math.max(0, 190 - mean[at]!) / Math.max(95, mean[at]!))
      output[pixel] = r * lift
      output[pixel + 1] = g * lift
      output[pixel + 2] = b * lift
      output[pixel + 3] = Math.round(raw[at]! * pixels[pixel + 3]! / 255)
      continue
    }
    const contrast = mean[at]! - grey[at]!
    output[pixel] = rgb[0]!
    output[pixel + 1] = rgb[1]!
    output[pixel + 2] = rgb[2]!
    // Retain softer stroke edges while leaving low-contrast show-through transparent.
    output[pixel + 3] = Math.round(Math.min(255, Math.max(96, (contrast - 8) * 6)) * pixels[pixel + 3]! / 255)
  }
  return { pixels: output, writingPixels: workspace.writingPixels }
}
