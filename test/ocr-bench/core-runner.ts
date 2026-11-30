// Benchmark runner for the shared pipeline (src/ocr/ppocr-core.ts) on either
// ONNX Runtime: onnxruntime-web (wasm, what NoteMind ships and what the web
// and the cheapest mobile path run) or onnxruntime-node (the native CPU
// provider, the same kernels onnxruntime-react-native uses on iOS/Android).
// Bundled by bench.cjs with esbuild.
//   [OCR_BENCH_ORT_DIR=/other/install] core-runner.mjs '<{"backend":"web|node","threads":N,"config":{...},"repeat":N}>' file.png...
// Prints {file, run, ms, timing, text, lines} per read and finally {maxRSS, loadMs}.
import { promises as fs } from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { OCR_CONFIG, ctcAlphabet, readText, withConfig, type ModelName, type RunModel } from "../../src/ocr/ppocr-core"
import { decodePng } from "../../src/ocr/png"

// configs: several configurations read in turn on each picture (paired timing under the same load); rows carry `config`.
interface Settings { backend: "web" | "node"; threads: number; config: Parameters<typeof withConfig>[0]; configs?: Parameters<typeof withConfig>[0][]; repeat: number }

async function main(): Promise<void> {
  const [settingsText, ...files] = process.argv.slice(2)
  const settings = JSON.parse(settingsText!) as Settings
  const configs = (settings.configs ?? [settings.config ?? {}]).map(c => withConfig(c))
  const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../src/helpers/text-ocr")
  // OCR_BENCH_ORT_DIR: take the runtime from another install (an older ORT, as onnxruntime-react-native ships).
  const requireHere = createRequire(process.env.OCR_BENCH_ORT_DIR ? path.join(process.env.OCR_BENCH_ORT_DIR, "index.js") : import.meta.url)
  const loadStart = performance.now()
  const ort = settings.backend === "node" ? requireHere("onnxruntime-node") : requireHere("onnxruntime-web")
  const options: Record<string, unknown> = { graphOptimizationLevel: "all" }
  if (settings.backend === "web") {
    ort.env.wasm.numThreads = Math.max(1, settings.threads)
    const base = pathToFileURL(path.join(folder, "ort") + path.sep)
    ort.env.wasm.wasmPaths = { mjs: new URL("ort-wasm-simd-threaded.mjs", base).href, wasm: new URL("ort-wasm-simd-threaded.wasm", base).href }
  } else {
    Object.assign(options, { executionProviders: ["cpu"], intraOpNumThreads: Math.max(1, settings.threads), interOpNumThreads: 1, executionMode: "sequential" })
  }
  const sessions = new Map<ModelName, Promise<any>>()
  const bytesOf = async (name: ModelName) => new Uint8Array(await fs.readFile(path.join(folder, "models", OCR_CONFIG.models[name].file)))
  const session = (name: ModelName) => {
    if (!sessions.has(name)) sessions.set(name, bytesOf(name).then(bytes => ort.InferenceSession.create(bytes, options)))
    return sessions.get(name)!
  }
  const alphabets = { rec: ctcAlphabet(await bytesOf("rec"))!, recMulti: ctcAlphabet(await bytesOf("recMulti"))! }
  await session("det")
  const loadMs = performance.now() - loadStart
  const run: RunModel = async (name, data, dims) => {
    const s = await session(name)
    const out = await s.run({ [s.inputNames[0]]: new ort.Tensor("float32", data, dims) })
    const t = out[s.outputNames[0]]
    return { data: t.data as Float32Array, dims: t.dims }
  }
  for (const file of files) {
    for (let r = 0; r < settings.repeat; r += 1) for (const [k, config] of configs.entries()) {
      const bytes = new Uint8Array(await fs.readFile(file))
      const started = performance.now()
      const result = await readText(decodePng(bytes), run, alphabets, { config, now: () => performance.now() })
      const ms = performance.now() - started
      process.stdout.write(JSON.stringify({ file, run: r, ...(settings.configs ? { config: k } : {}), ms, timing: result.timing, text: result.text, lines: result.lines.map(({ words: _w, ...line }) => line) }) + "\n")
    }
  }
  process.stdout.write(JSON.stringify({ maxRSS: process.resourceUsage().maxRSS * 1024, loadMs }) + "\n")
  process.exit(0)
}

main().catch(error => { process.stderr.write(String(error?.stack ?? error) + "\n"); process.exit(1) })
