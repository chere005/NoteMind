
import { promises as fs } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { parentPort, workerData } from "node:worker_threads"
import * as web from "onnxruntime-web"
import { loadEngine, type Engine, type OrtLike, type RuntimeKind } from "./engine"
import { readPicture } from "./pipeline"
import { OCR_CONFIG } from "./ppocr-core"
import { decodePng, isPng, type Rgba } from "./png"

interface Job { id: number; file?: string; bytes?: Uint8Array; pixels?: Rgba; ownedPixels?: boolean; ownedPNG?: boolean; phaseAdmission?: boolean; admit?: boolean; japanese?: boolean }

const { folder, threads, runtime: wanted } = workerData as { folder: string; threads: number; runtime?: RuntimeKind }
let engine: Promise<Engine> | null = null
// Why the native binding did not load, when the wasm fallback reads instead; reported in every reply's timing.
let nativeError: string | undefined

// onnxruntime-node (native CPU) where the parent allows it (macOS arm64, see
// src/ocr/ocr-config.cjs); the bundled wasm runtime where it asks for wasm or the
// native binding cannot load (e.g. macOS 13). Both give the same text there, so
// the fallback changes speed, never results.
const requireNative = createRequire(path.join(folder, "worker.mjs"))
async function start(): Promise<Engine> {
  const models = path.join(folder, "models"), wasmFolder = path.join(folder, "ort")
  if (wanted !== "wasm") {
    try {
      const native = requireNative("onnxruntime-node") as OrtLike
      return await loadEngine(native, models, { runtime: "native", threads })
    } catch (error) {
      if (wanted === "native") throw error
      nativeError = String((error as Error)?.message ?? error).slice(0, 500)
    }
  }
  return loadEngine(web as unknown as OrtLike, models, { runtime: "wasm", threads, wasmFolder })
}
const admissions = new Map<number, () => void>()

// Stopping (src/ocr/ocr.cjs, OcrWorker): terminating a worker inside a native model
// call aborts the process, so the parent asks first. Model calls and loads are
// counted; once asked, no new one starts, the current read stops at its next
// check, and the answer goes out when none is running.
let stopping = false, busy = 0
const stopReady = () => parentPort!.postMessage({ kind: "notemind-ocr-stop-ready" })
const cancelled = () => Object.assign(new Error("cancelled"), { name: "AbortError" })
async function modelCall<T>(work: () => Promise<T>): Promise<T> {
  if (stopping) throw cancelled()
  busy += 1
  try { return await work() } finally { busy -= 1; if (stopping && !busy) stopReady() }
}
function guarded(ready: Engine): Engine {
  const loader = (source: Engine["alphabets"]["rec"] | undefined) => typeof source === "function" ? () => modelCall(source) : source
  const recMulti = loader(ready.alphabets.recMulti)
  return { ...ready, run: (model, data, dims) => modelCall(() => ready.run(model, data, dims)),
    alphabets: { rec: loader(ready.alphabets.rec)!, ...(recMulti ? { recMulti } : {}) } }
}

parentPort!.on("message", async (job: Job) => {
  if ((job as { kind?: string }).kind === "notemind-ocr-stop") { stopping = true; if (!busy) stopReady(); return }
  if (job.admit) { const next = admissions.get(job.id); admissions.delete(job.id); next?.(); return }
  let ownedImage: Rgba | undefined = job.ownedPixels ? job.pixels : undefined
  let pixelsReleased = !job.ownedPixels
  let encodedReleased = !job.ownedPNG
  const retireEncoded = () => {
    if (!job.ownedPNG || encodedReleased) return
    const bytes = job.bytes
    if (!(bytes instanceof Uint8Array) || !(bytes.buffer instanceof ArrayBuffer) || bytes.byteOffset || bytes.byteLength !== bytes.buffer.byteLength) throw new Error("unconfirmed private PNG ownership")
    const backing = bytes.buffer as ArrayBuffer & { transfer(size: number): ArrayBuffer }
    if (backing.byteLength) backing.transfer(0)
    if (backing.byteLength) throw new Error("PNG backing did not retire")
    job.bytes = undefined
    encodedReleased = true
  }
  const retireImage = () => {
    const image = ownedImage
    if (image) {
      if (!(image.data?.buffer instanceof ArrayBuffer) || image.data.byteOffset || image.data.byteLength !== image.data.buffer.byteLength) throw new Error("unconfirmed private pixel ownership")
      const backing = image.data.buffer as ArrayBuffer & { transfer(size: number): ArrayBuffer }
      if (backing.byteLength) backing.transfer(0)
      if (backing.byteLength) throw new Error("pixel backing did not retire")
    }
    ownedImage = undefined
    pixelsReleased = true
  }
  try {
    const started = performance.now()
    let image = job.pixels
    if (image) {
      const { width, height, data } = image
      if (!Number.isSafeInteger(width) || width < 1 || width > 32768 || !Number.isSafeInteger(height) || height < 1 || height > 32768 || width * height > 16_000_000 || !(data instanceof Uint8Array || data instanceof Uint8ClampedArray) || data.byteLength !== width * height * 4) throw new Error("invalid exact RGBA pixels")
      if (job.ownedPixels) {
        if (!(data.buffer instanceof ArrayBuffer) || data.byteOffset || data.byteLength !== data.buffer.byteLength) throw new Error("invalid owned RGBA backing")
        ownedImage = image
      }
    }
    if (!image) {
      const bytes = job.bytes ?? new Uint8Array(await fs.readFile(job.file!))
      try {
        if (!isPng(bytes)) throw new Error("the bundled reader decodes PNG itself; other pictures come as pixels")
        image = decodePng(bytes)
        ownedImage = image
      } finally { retireEncoded() }
    }
    const decoded = performance.now()
    if (job.ownedPNG && job.phaseAdmission) {
      const admitted = new Promise<void>(resolve => admissions.set(job.id, resolve))
      parentPort!.postMessage({ id: job.id, phase: "decoded", encodedReleased, width: image.width, height: image.height })
      await admitted
    }
    engine ??= modelCall(start)
    // Validate/decode before loading model sessions; the engine is reused for the next queued picture.
    const ready = await engine.catch((error: unknown) => { engine = null; throw error })
    const loaded = performance.now()
    const reading = await readPicture(guarded(ready), image, { japanese: job.japanese !== false, shouldStop: () => stopping })
    retireImage()
    parentPort!.postMessage({ id: job.id, lines: reading.lines, timing: { ...reading.timing, decode: decoded - started, load: loaded - decoded, runtime: ready.runtime, config: OCR_CONFIG.version, ...(nativeError && ready.runtime === "wasm" ? { nativeError } : {}) }, japanese: ready.japanese, ...(job.ownedPixels ? { pixelsReleased } : {}), ...(job.ownedPNG ? { encodedReleased } : {}) })
  } catch (error) {
    let failure = error
    try { retireImage() } catch (cleanup) { failure = new Error("Pixel cleanup failed: " + (cleanup as Error).message) }
    try { retireEncoded() } catch (cleanup) { failure = new Error("PNG cleanup failed: " + (cleanup as Error).message) }
    parentPort!.postMessage({ id: job.id, error: (failure as Error).message ?? String(failure), ...(job.ownedPixels ? { pixelsReleased } : {}), ...(job.ownedPNG ? { encodedReleased } : {}) })
  }
})
