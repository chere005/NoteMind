import { paperWriting } from "../tablet/renderer/paperWriting"

import { colourOfPaper, type PaperColour } from "../tablet/renderer/tabletPaper"

type Job = { id: number; bitmap: ImageBitmap; paperColour: PaperColour; backgroundCleanup?: number; textLightness?: number; highlightPickup?: number; flattenPaper?: boolean }
type Answer = { id: number; blob: Blob; width: number; height: number; writingPixels: number } | { id: number; error: string }

const colours: Record<PaperColour, string> = { white: "#1c1c1e", cream: "#1c1c1e", dark: "#f2f2f7" }
const scope = self as unknown as { onmessage: ((event: MessageEvent<Job>) => void) | null; postMessage(message: Answer): void }

scope.onmessage = async (event) => {
  const { id, bitmap, paperColour, backgroundCleanup, textLightness, highlightPickup, flattenPaper } = event.data
  let canvas: OffscreenCanvas | null = null
  try {
    if (!Number.isSafeInteger(id) || id < 1 || !bitmap || !Object.hasOwn(colours, paperColour) || flattenPaper !== undefined && typeof flattenPaper !== "boolean") throw Error("Invalid paper cleanup request.")
    const { width, height } = bitmap
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > 16 * 1024 * 1024) throw Error("This picture is too large to clean up safely.")
    canvas = new OffscreenCanvas(width, height)
    const context = canvas.getContext("2d", { willReadFrequently: true })
    if (!context) throw Error("Could not prepare the picture for paper cleanup.")
    context.drawImage(bitmap, 0, 0)
    bitmap.close()
    const image = context.getImageData(0, 0, width, height)
    const cleaned = paperWriting(image.data, width, height, colours[paperColour], { backgroundCleanup, textLightness, highlightPickup })
    if (!cleaned.writingPixels) throw Error("No handwriting was detected. The original picture is unchanged.")
    context.putImageData(new ImageData(cleaned.pixels, width, height), 0, 0)
    if (flattenPaper) {
      context.globalCompositeOperation = "destination-over"
      context.fillStyle = colourOfPaper(paperColour).paper
      context.fillRect(0, 0, width, height)
    }
    const blob = await canvas.convertToBlob({ type: "image/png" })
    scope.postMessage({ id, blob, width, height, writingPixels: cleaned.writingPixels })
  } catch (error) {
    scope.postMessage({ id, error: String((error as Error).message ?? error) })
  } finally {
    bitmap?.close()
    if (canvas) { canvas.width = 1; canvas.height = 1 }
  }
}
