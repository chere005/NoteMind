// The ONNX Runtime side of NoteMind's OCR: one session per PP-OCRv5 model and
// the `run` function the shared core (./ppocr-core) calls. Everything between
// the pixels and the text is the core's; this file only loads models, runs
// them and frees what it owns as soon as the core says it is done with it.
//
// The same code drives either runtime package, because both expose the same
// API: onnxruntime-node (native CPU kernels, what NoteMind runs on macOS arm64)
// and onnxruntime-web (wasm: what it runs on Windows and Linux, and the fallback
// where the native binding cannot load, e.g. macOS 13). Both use the CPU
// provider only and give the same text on macOS arm64 (docs/history/ocr-bench-2026-11-29.md 1b).

import { createHash } from "node:crypto"
import { existsSync, promises as fs } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { isMarkedAsUntransferable } from "node:worker_threads"
import { OCR_CONFIG, ctcAlphabet, type Alphabets, type ModelName, type OcrConfig, type RunModel } from "./ppocr-core"

export const MODEL_FILES: Record<ModelName, string> = {
  det: OCR_CONFIG.models.det.file,
  rec: OCR_CONFIG.models.rec.file,
  recMulti: OCR_CONFIG.models.recMulti.file,
}

/** Which bundled models a folder holds: the detector and English recogniser are required, the multilingual one optional. */
export function modelsIn(folder: string): { ok: boolean; japanese: boolean } {
  const has = (name: ModelName) => existsSync(path.join(folder, MODEL_FILES[name]))
  return { ok: has("det") && has("rec"), japanese: has("recMulti") }
}

// MARK: - The runtime, as far as this file needs it

export interface TensorLike { readonly dims: readonly number[]; readonly data: unknown; readonly location?: string; dispose?(): void }
export interface SessionLike {
  readonly inputNames: readonly string[]
  readonly outputNames: readonly string[]
  run(feeds: Record<string, TensorLike>): Promise<Record<string, TensorLike>>
  release?(): Promise<void>
}
export interface OrtLike {
  env: { wasm?: { numThreads?: number; wasmPaths?: unknown } }
  Tensor: new (type: "float32", data: Float32Array, dims: readonly number[]) => TensorLike
  InferenceSession: { create(model: Uint8Array, options: Record<string, unknown>): Promise<SessionLike> }
}

export type RuntimeKind = "native" | "wasm"

export interface LoadOptions {
  runtime: RuntimeKind
  /** Kernel threads per session (intra-op for native, wasm worker threads for wasm). */
  threads?: number
  /** wasm only: the folder holding ort-wasm-simd-threaded.{mjs,wasm}. */
  wasmFolder?: string
  /** The models a load must match (size and sha256); OCR_CONFIG by default. */
  config?: OcrConfig
}

export interface Engine {
  runtime: RuntimeKind
  /** The core's model seam; loads a recogniser on its first call. */
  run: RunModel
  /** Alphabet loaders: reading a recogniser's alphabet also loads its session, so a picture without text loads neither. */
  alphabets: Alphabets
  /** Whether the multilingual (Japanese) recogniser is bundled. */
  japanese: boolean
  /** The core's `release` hook: frees an array the read no longer uses when this side owns its backing. */
  release: (data: Float32Array) => void
  /** Releases every session; the engine is unusable afterwards. */
  dispose(): Promise<void>
}

/** Session options. CPU provider only; native turns off the arena and memory patterns so each picture's working memory is given back. */
export function sessionOptions(runtime: RuntimeKind, threads: number): Record<string, unknown> {
  if (runtime === "wasm") return { executionProviders: ["wasm"], graphOptimizationLevel: "all" }
  return {
    executionProviders: ["cpu"], graphOptimizationLevel: "all", executionMode: "sequential",
    intraOpNumThreads: Math.max(1, threads), interOpNumThreads: 1, enableCpuMemArena: false, enableMemPattern: false,
  }
}

/** Detaches an exclusively owned, transferable backing; anything shared or borrowed is left to the garbage collector. */
export function retire(data: ArrayBufferView | undefined): void {
  const backing = data?.buffer
  if (!data || !data.byteLength || !(backing instanceof ArrayBuffer) || data.byteOffset || data.byteLength !== backing.byteLength || isMarkedAsUntransferable(backing)) return
  try { (backing as ArrayBuffer & { transfer(size: number): ArrayBuffer }).transfer(0) } catch { /* an external backing the runtime still owns */ }
}

const exactCopy = (bytes: Uint8Array): Uint8Array =>
  bytes.buffer instanceof ArrayBuffer && !bytes.byteOffset && bytes.byteLength === bytes.buffer.byteLength && !isMarkedAsUntransferable(bytes.buffer) ? new Uint8Array(bytes.buffer) : Uint8Array.from(bytes)

export async function loadEngine(ort: OrtLike, models: string, options: LoadOptions): Promise<Engine> {
  const { runtime } = options, threads = Math.max(1, options.threads ?? 1), config = options.config ?? OCR_CONFIG
  if (runtime === "wasm") {
    const wasm = ort.env.wasm ??= {}
    wasm.numThreads = threads
    if (options.wasmFolder) {
      const base = pathToFileURL(path.resolve(options.wasmFolder) + path.sep)
      wasm.wasmPaths = { mjs: new URL("ort-wasm-simd-threaded.mjs", base).href, wasm: new URL("ort-wasm-simd-threaded.wasm", base).href }
    }
  }
  const settings = sessionOptions(runtime, threads)
  const created: SessionLike[] = []
  let disposed = false

  const readModel = async (name: ModelName): Promise<Uint8Array> => {
    const want = config.models[name]
    const bytes = exactCopy(await fs.readFile(path.join(models, want.file)))
    if (bytes.byteLength !== want.bytes || createHash("sha256").update(bytes).digest("hex") !== want.sha256) {
      retire(bytes)
      throw new Error(`The text model ${want.file} failed verification.`)
    }
    return bytes
  }
  // Both runtimes copy the model into their own memory before create() settles,
  // so the file bytes are freed straight away.
  const load = async (name: ModelName): Promise<{ session: SessionLike; alphabet: string[] | null }> => {
    const bytes = await readModel(name)
    try {
      const alphabet = name === "det" ? null : ctcAlphabet(bytes)
      if (name !== "det" && !alphabet) throw new Error(`${config.models[name].file} carries no character list`)
      if (disposed) throw new Error("The text reader engine was released.")
      const session = await ort.InferenceSession.create(bytes, settings)
      // dispose() may have run while create() was pending; that session is no one's to release but this load's.
      if (disposed) {
        await session.release?.()
        throw new Error("The text reader engine was released.")
      }
      created.push(session)
      return { session, alphabet }
    } finally { retire(bytes) }
  }
  // One pending load per model, shared by concurrent callers; a failed load can be retried.
  const pending = new Map<ModelName, Promise<{ session: SessionLike; alphabet: string[] | null }>>()
  const model = (name: ModelName) => {
    let loading = pending.get(name)
    if (!loading) {
      loading = load(name)
      const owned = loading
      owned.catch(() => { if (pending.get(name) === owned) pending.delete(name) })
      pending.set(name, loading)
    }
    return loading
  }

  const japanese = existsSync(path.join(models, config.models.recMulti.file))
  try { await model("det") } catch (error) {
    await Promise.allSettled(created.map(async session => { await session.release?.() }))
    throw error
  }

  const run: RunModel = async (name, data, dims) => {
    const { session } = await model(name)
    const input = new ort.Tensor("float32", data, dims)
    const out = await session.run({ [session.inputNames[0]!]: input })
    const first = out[session.outputNames[0]!]!
    for (const tensor of Object.values(out)) if (tensor !== first) tensor.dispose?.()
    if (!(first.data instanceof Float32Array)) throw new Error(`the ${name} model returned no float32 output`)
    return { data: first.data, dims: first.dims }
  }
  const alphabet = (name: "rec" | "recMulti") => async () => (await model(name)).alphabet!
  return {
    runtime, run, japanese, release: retire,
    alphabets: { rec: alphabet("rec"), ...(japanese ? { recMulti: alphabet("recMulti") } : {}) },
    async dispose() {
      disposed = true
      const results = await Promise.allSettled(created.splice(0).map(async session => { await session.release?.() }))
      const failed = results.find(result => result.status === "rejected")
      if (failed?.status === "rejected") throw failed.reason
    },
  }
}
