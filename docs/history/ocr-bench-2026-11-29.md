# OCR benchmark and the shared OCR configuration

Study of 2026-11-29 on branch `ocr/quality`. Requirement: OCR gives the same text for the same picture on macOS, Windows, Linux, iOS, Android and the web, in NoteMind and MealMind. Machine: Apple M1 Pro, 16 GB, macOS 27.2.1. The machine was shared with other jobs (load 6 to 14), so single-run latency is noisy; the paired latency below is the authority on speed.

## 1. Recommendation (implement this; no re-run needed)

### One engine everywhere

PaddleOCR PP-OCRv5 mobile through ONNX Runtime on every platform. Apple Vision, Windows.Media.Ocr and tesseract.js are not used anywhere.

| Platform | Runtime package | Version | Threads |
|---|---|---|---|
| NoteMind desktop (macOS, Windows, Linux) | `onnxruntime-node` (native CPU; shipped since this branch), `onnxruntime-web` wasm as the fallback where the native binding cannot load | 1.30.0 | 2 |
| MealMind iOS, Android | `onnxruntime-react-native` | 1.24.3 (the newest on npm) | 2 |
| MealMind web | `onnxruntime-web` wasm, CPU (no WebGPU/WebGL) | 1.30.0 | as many as `crossOriginIsolated` allows, else 1 |
| MealMind desktop | same as MealMind web | 1.30.0 | 2 |

Thread count, runtime package and runtime version do not change the text: measured identical on 25/25 pictures for node vs web, 1 vs 2 vs 4 threads, and ORT 1.30.0 vs 1.24.3 (section 4). Use the CPU execution provider only: no CoreML, NNAPI, XNNPACK, WebGPU or GPU providers, which use different float kernels and were not shown to agree.

### Models (unchanged; already bundled in `src/helpers/text-ocr/models/`)

| Role | File | Bytes | sha256 |
|---|---|--:|---|
| `det` | `ch_PP-OCRv5_det_mobile.onnx` | 4 819 576 | `4d97c44a…6ae78ae` |
| `rec` (English) | `en_PP-OCRv5_rec_mobile.onnx` | 7 872 351 | `c3461add…1924be8` |
| `recMulti` (Japanese/Chinese/English) | `ch_PP-OCRv5_rec_mobile.onnx` | 16 631 306 | `5825fc7e…1742c5` |

Full hashes are in `OCR_CONFIG.models` and `src/helpers/text-ocr/models.json`. The CTC alphabet is read from each recogniser's ONNX metadata (`ctcAlphabet(bytes)`), so no dictionary file ships.

### The shared configuration: `OCR_CONFIG` version 2

| Setting | v1 (NoteMind 1.3.0 today) | **v2 (recommended)** | Why |
|---|---|---|---|
| `normalise` | none | **stretch** (0.5/99.5 % luminance percentiles to 0..255, integer maths) | largest single gain: CER 2.1 → 1.2 % |
| `det.maxSide` | 1600 | **1280** | better on handwriting and Japanese, detection about 40 % cheaper on a phone page |
| `det.minSide` | 640 | 640 | 480 and 960 were worse in combination |
| `det.threshold` | 0.3 | 0.3 | 0.2 to 0.4 within noise |
| `det.boxThreshold` | 0.5 | 0.5 | no effect at 0.4/0.6 |
| `det.unclip` | 1.6 | **1.5** | 1.4 helps handwriting, hurts Japanese; 1.8+ merges lines |
| `rec.mode` | en+multi | en+multi | `en` alone loses Japanese (CER 69 %); `multi` alone is 30 % faster but doubles handwriting errors |
| `rec.batch` | 1 | 1 | batching only helped because it padded strips; `padMultiple` gives that gain without making a line's text depend on its neighbours |
| `rec.padMultiple` | 1 | **160** (zero padding to a multiple of 160 px, minimum 320) | photo CER 3.4 → 1.6 % on its own |
| `rec` height | 48 | 48 | fixed by the model |
| `minConfidence` | 0.5 | 0.5 | 0.3/0.65 no better |
| `rowOverlap` | 0.45 | 0.45 | 0.6 merges photo rows; 0.3 equal |

Effect on the 25-picture corpus (onnxruntime-web, 2 threads):

| | CER all | CER print | CER handwriting | CER Japanese | CER photo | WER all | Line order |
|---|--:|--:|--:|--:|--:|--:|--:|
| v1 (shipped) | 2.1 % | 0.3 % | 2.3 % | 1.2 % | 3.4 % | 8.7 % | 98.7 % |
| **v2** | **0.9 %** | **0.0 %** | **1.0 %** | **0.7 %** | **2.0 %** | **3.9 %** | **99.4 %** |
| Apple Vision, best setting (reference only) | 1.3 % | 0.3 % | 0.7 % | 3.8 % | 0.6 % | 4.8 % | 100 % |

Speed (paired, same process, same load): v2 costs the same as v1 on average (node −4 %, web +3 %; median per-picture ratio 1.03 to 1.05) and is 15 % faster on a full 1800 × 2400 phone photo (node 1.81 → 1.54 s, web 3.07 → 2.67 s), because detection of that page at 1280 px is 33 % (node) to 47 % (web) cheaper while padded recognition costs a little more.

Known v2 regressions: `photo-ja-recipe` 0.0 → 3.7 % CER (two small kana dropped). Remaining recipe weakness: handwritten vulgar fractions (`½`, `¼`) read as `%`, `/4` or `1/4` in Noteworthy; Vision has the same problem less often. That belongs in MealMind's recipe parser (e.g. a digit followed by `%` before a unit), not in the shared OCR, which must stay domain-free.

### The one remaining cross-platform difference: image decoding

The pipeline is deterministic from RGBA pixels on. Two JPEG decoders give different pixels: the photos decoded by macOS ImageIO vs libjpeg (PIL) gave different text on 4 of 6 photos (`11/2` vs `1 1/2`, `6o` vs `60`). iOS (ImageIO), Android (libjpeg-turbo/Skia) and browsers each decode with their own code, and HEIC is decoded by the OS. Therefore every app must hand the core RGBA pixels produced by **one shared decoder**:

- PNG: `src/ocr/png.ts` (already in NoteMind, pure TS) — make it part of the shared module.
- JPEG: a pure-JS baseline+progressive JPEG decoder in the shared module. NoteMind has none today; adding one (the `jpeg-js` npm package, MIT, pure JS, or a vendored decoder) is a **decision for the owner** (new dependency). Until then cross-platform identity holds for PNG input and for JPEG decoded by the same decoder.
- MealMind capture: request JPEG from the camera/picker (`expo-image-picker` with `quality` set produces JPEG; HEIC is converted by the OS before the bytes reach JS), then decode the bytes in JS. Do not decode with `Image`/`<canvas>`/`UIImage`/`BitmapFactory`.
- EXIF orientation: apply it in the shared code (rotate the RGBA buffer by 90° steps), never by the platform.
- Also resize nothing before the core: the core does all scaling (bilinear with fixed supersampling, integer and IEEE-exact operations only).

### Where the canonical module lives and its API

- **Canonical copy:** MindSuite `packages/mind-core/src/ocr/ppocr-core.ts` (+ `packages/mind-core/src/ocr/png.ts`, and the JPEG decoder once chosen), exported as `@mind/core/ocr`. MealMind imports it through the workspace like the other `@mind/core` modules.
- **NoteMind pinned copy:** `src/ocr/ppocr-core.ts` (this branch, the reference implementation), byte-identical. NoteMind is not in the monorepo, so the drift check is an `external` entry in MindSuite `tools/shared-files.json`:
  ```json
  { "id": "notemind-ocr-ppocr-core-ts", "origin": "packages/mind-core/src/ocr/ppocr-core.ts", "repo": "NoteMind", "path": "src/ocr/ppocr-core.ts", "note": "shared OCR pipeline; change only in mind-core" }
  ```
  checked by `node tools/check-shared.mjs --external` (compares with the sibling checkout `../NoteMind`). Add a second entry for `png.ts` when it moves.
- **Models:** each app bundles the three files above and checks the sha256 from `OCR_CONFIG.models` on first load.

API (all in `ppocr-core.ts`, no imports, no platform code):

```ts
type ModelName = "det" | "rec" | "recMulti"
type RunModel = (model: ModelName, input: Float32Array, dims: number[]) =>
  Promise<{ data: Float32Array; dims: readonly number[] }>          // first output of one float32 NCHW run
interface Rgba { width: number; height: number; data: Uint8Array | Uint8ClampedArray }  // RGBA8, alpha over white
type AlphabetSource = string[] | (() => Promise<string[]>)          // or a loader, called when a line first needs it
interface Alphabets { rec: AlphabetSource; recMulti?: AlphabetSource } // from ctcAlphabet(modelBytes)
const OCR_CONFIG: OcrConfig                                          // version 2, the table above
function ctcAlphabet(model: Uint8Array): string[] | null
function readText(image: Rgba, run: RunModel, alphabets: Alphabets,
  options?: { config?: OcrConfig; language?: "auto" | "en"; shouldStop?: () => boolean; now?: () => number;
              release?: (data: Float32Array) => void }  // told about each tensor/output it no longer reads
): Promise<OcrResult>
interface OcrResult { lines: OcrLine[]; text: string; timing: { detect; recognise; boxes; recCalls } }
interface OcrLine { text; confidence; x; y; width; height; words: OcrWord[] }   // boxes are 0..1 fractions, top-left origin
// also exported for tests and tools: withConfig, contrastMap, stretchContrast, detectorSize, detectorInput, linesInMap,
// minAreaRect, convexHull, stripShape, sampleStrip, cutStrip, ctcDecode, lineFrom, pickReading, hasJapanese,
// readingOrder, alphabetFromKeys
```

An app supplies only `run`: create one `InferenceSession` per model (CPU provider, `graphOptimizationLevel: "all"`), and `run = (m, data, dims) => session[m].run({[inputName]: new ort.Tensor("float32", data, dims)})` returning the first output. `test/ocr-bench/core-runner.ts` is a complete 30-line example for both `onnxruntime-node` and `-web`. Pass alphabet loaders to load recognisers lazily: a picture without text loads neither, `language: "en"` never loads `recMulti`. `OCR_CONFIG.version` belongs in any OCR result cache key.

Memory (2026-11-29, NoteMind integration): `readText` holds at most one group of strips (`batch` lines; one with the v2 config), read by every recogniser before the next group is sampled, and the contrast stretch reads the picture through a 256-entry tone map instead of a stretched copy. Both are byte-identical to the earlier all-strips-then-copy form (`test/ocr-core.test.cjs`, and the committed v2 texts). An app that owns its tensors frees them on `release`.

Determinism rules the module keeps (enforced by `test/ocr-core.test.cjs`): only `+ - * /`, `Math.sqrt/floor/ceil/round/min/max/abs` (exactly rounded in every JS engine: V8, JavaScriptCore, Hermes); no `Math.exp/pow/hypot/sin/cos/atan2/log`; explicit tie-breaks in every sort; greedy CTC with lowest-class ties.

### Builder A: NoteMind — done 2026-11-29 (branch `ocr/quality`)

NoteMind reads through `readText` with `OCR_CONFIG` v2 (`src/ocr/pipeline.ts`, `engine.ts`, `worker.ts`); `TextReader`, the worker protocol, cancellation, the PNG/pixel admission paths and the reading-order formatter (`src/ocr/ocr-reading-order.cjs`) are unchanged. The runtime is `onnxruntime-node` 1.30.0 (CPU provider, 2 intra-op threads, arena and memory patterns off) on macOS, Windows and Linux, packaged per platform by `scripts/ocr-runtime.cjs` (43 MB on macOS arm64, against the 14 MB wasm runtime); the bundled `onnxruntime-web` wasm runtime stays as the fallback where the native binding cannot load (its macOS binary needs macOS 14; NoteMind supports 13). Models are sha256-checked on load. Terminating a worker inside a native `onnxruntime-node` call aborts the process (`libc++abi … Napi::Error`, found by `test/tablet-two-bars.test.cjs`, reproduced by `test/ocr-native-stop.test.cjs`), so `TextReader` asks its worker to stop and ends it only when no model call is running. MealMind's runtimes need the same care if they can cancel by killing a JS thread mid-call. `OCR_CONFIG.version` is in the `TextReader` cache key, the pixel key (`src/ocr/ocr-pixels.cjs`) and every stored image-search entry (`ocr` field; older entries are read again). The detector memory plan (`src/ocr/ocr-public.cjs`) follows the 1280 px detector (`src/ocr/ocr-config.cjs`, checked against `OCR_CONFIG` by `test/ocr-config.test.cjs`). Results: section 1b.

### Builder B: MealMind (iOS, Android, web, desktop)

1. Move `ppocr-core.ts` and `png.ts` into MindSuite `packages/mind-core/src/ocr/`, add the `external` drift entry above, export `@mind/core/ocr`.
2. Add `onnxruntime-react-native@1.24.3` (iOS/Android) and `onnxruntime-web@1.30.0` (web/desktop) to MealMind; bundle the three models as assets (29.3 MB; 12.7 MB without `recMulti` if Japanese is not wanted on phones — owner decision).
3. Replace `MealMind/app/src/components/ocr.ts`: drop the Vision `native-ocr` path and tesseract.js; pick → JPEG bytes → shared decoder → `readText` → existing recipe parser. Android gets OCR for the first time. CalMind has the same `components/ocr.ts`/`native-ocr` and should follow the same change if it keeps OCR.
4. Run `readText` off the UI thread (a worklet/JS thread on RN, a Web Worker on web).
5. Verify consistency with the corpus: a test that reads `test/ocr-bench/corpus/*.png` through the app's runtime and compares `text` with the committed v2 texts (`test/ocr-bench/expected-v2.json`).

### Decisions only the owner can make

1. JPEG decoder: add `jpeg-js` (or vendor a decoder) to the shared module — needed for identical results on photos.
2. MealMind phone app size: ship `recMulti` (+16.6 MB, Japanese recipes) or English only.
3. Removing Apple Vision from MealMind/CalMind iOS lowers photo CER slightly in Vision's favour (0.6 % vs 2.0 % on photos) in exchange for identical results everywhere and Japanese that Vision reads poorly in English-first mode (76 % CER as MealMind configures it today).

## 1b. NoteMind after the switch (2026-11-29)

NoteMind now reads with the shared core, `OCR_CONFIG` v2, on `onnxruntime-node` (section 1, Builder A). Re-run of the harness on the same machine, the three app engines one after another in one session (`bench.cjs --engines ppocr-app-1.3.0,ppocr-app,ppocr-app-wasm --repeat 3 --cold 3`; 1.3.0 is exported from its tag):

| NoteMind | CER all | CER print | CER hand | CER ja | CER photo | WER all | Line order | Warm ms (mean/page) | Cold ms small / page | Peak MB |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| 1.3.0 (before) | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 1172 | 1453 / 2464 | 596 |
| **now (onnxruntime-node)** | **0.9** | **0.0** | **1.0** | **0.7** | **2.0** | **3.9** | **99.4** | **838** | **913 / 1634** | **394** |
| now, wasm fallback forced | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 3.9 | 99.4 | 1025 | 1370 / 2211 | 531 |

- Text: the app's text equals the committed v2 texts (`expected-v2.json`) on 25/25 pictures, on the native runtime and on the wasm fallback alike (25/25 identical to each other). **Measured on macOS arm64 only** (native ARM and wasm kernels). The x64 native kernels Windows and Linux would run were never measured, and the reads turn on float cut-offs (detector threshold, box score, CTC argmax, minimum confidence, the reading margin), so NoteMind keeps the wasm runtime on Windows and Linux (`NATIVE_PLATFORMS` in `src/ocr/ocr-config.cjs`) until `test/ocr-bench/platform-gate.cjs` (19 PNG pictures, both runtimes, through `TextReader`; `.github/workflows/ocr-platform-gate.yml`) passes there. Wasm float arithmetic is specified bit for bit (apart from relaxed SIMD), so wasm on x64 is expected, not yet measured, to give the same text; the gate's `wasm` row checks it.
- The signed, hardened-runtime build (`npm run build`, Electron 44.11.3) loads the native binding from the bundle and reads the same text (three corpus pictures checked); `codesign --verify --deep --strict` passes.
- 100-photo app workload (`real-raster-index-completion`, the 2400 px synthetic photo note, 4 GiB test guard as in `docs/audit/LIMITS-IN-PRACTICE.md`), 1.3.0 and now run back to back under the heavy lock:

| 100 photos + OCR | Pages | OCR replies / errors | OCR phase | Whole workload | Peak, all processes | Peak main process | 60 s after |
|---|--:|--:|--:|--:|--:|--:|--:|
| 1.3.0 | 100 | 101 / 0 | 409.6 s | 445.3 s | 1,130.0 MiB | 733.4 MiB | 656.2 MiB |
| now | 100 | 101 / 0 | 346.5 s (−15 %) | 375.4 s | 1,054.1 MiB | 586.0 MiB | 603.0 MiB |

  The 1 GiB default aggregate guard is still exceeded by both (display of 100 photos dominates), as recorded for 1.3.0 on 2026-11-18.
- Memory changes that make this possible: one strip group at a time, the contrast stretch through a tone map (no picture copy), every tensor freed as soon as the core releases it, native sessions with the CPU arena and memory patterns off, recognisers loaded only when a line needs them.

## 2. The benchmark

```
node test/ocr-bench/make-corpus.cjs          # regenerate the corpus (macOS: Core Text fonts, swiftc)
node test/ocr-bench/bench.cjs --list         # engines
node test/ocr-bench/bench.cjs --engines final-web,ppocr-app [--repeat 3 --cold 3]
node test/ocr-bench/bench.cjs --table        # the table below from results.json
node test/ocr-bench/latency.cjs --backend node|web --threads 2   # paired v1/v2 latency
node test/ocr-bench/consistency.cjs [--older-ort DIR] [--pil-inputs DIR]
```

Files: `corpus.cjs` (case definitions and ground truth), `render.swift` (draws them; degradations: rotation, uneven light, blur, noise, JPEG), `corpus/` (25 pictures, ground truth `<id>.txt` beside each), `metrics.cjs` (CER, WER, line order), `bench.cjs` (engines, runs, summary), `core-runner.ts` (the shared core on either ORT), `app-runner.cjs` (NoteMind's shipped `TextReader` exactly as the app calls it), `vision-ocr.swift` (Apple Vision reference), `latency.cjs`, `consistency.cjs`; results in `results.json`, `latency.json`, `consistency.json`; raw per-engine texts in `test-results/ocr-bench/` (ignored).

Corpus (synthetic only, no personal data): 4 English print (Helvetica note, small Times paragraph, Georgia recipe card, Avenir tabbed ingredient table); 10 handwriting-style (Bradley Hand, Noteworthy, Marker Felt, Chalkboard, Snell Roundhand; a recipe card and a note each, with `1 1/2 cups`, `½ tsp`, `¼`, numbered steps, `350°F`, `$42.75`); 3 Japanese print (Hiragino Sans, Mincho, Maru Gothic; note and recipe), 1 mixed English/Japanese list; 6 photo-like (rotation 1.5 to 6°, blur, uneven light, noise, JPEG q 0.4 to 0.55, including an 1800 × 2400 page); and the committed real pen scan `test/fixtures/ocr-handwriting.png` (a public pangram). NoteMind's ink fixtures (`test/fixtures/camera-ink-parity.json`) hold hashes, not strokes, so no pen strokes could be rendered from them.

Metrics: CER = character edit distance / truth length on NFKC-normalised text (`½` = `1/2`, one dash and quote form, single spaces, blank lines dropped; spaces ignored for Japanese); WER = word edit distance (not for Japanese); line order = longest increasing subsequence of matched truth lines / lines; warm = median of reads 2..N in one process; cold = spawn to first result in a fresh process (runtime and model load included); peak = max RSS of the process (Electron run as Node for ORT engines, which adds about 100 MB of runtime).

## 3. Results

| Engine | CER all | CER print | CER hand | CER ja | CER photo | WER all | Line order | Warm ms (mean/page) | Cold ms small / page | Peak MB |
|---|--:|--:|--:|--:|--:|--:|--:|--:|--:|--:|
| ppocr-app-1.3.0 | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 1172 | 1453 / 2464 | 596 |
| ppocr-app | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 3.9 | 99.4 | 838 | 913 / 1634 | 394 |
| ppocr-app-wasm | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 3.9 | 99.4 | 1025 | 1370 / 2211 | 531 |
| vision-accurate-en | 15.5 | 0.3 | 0.3 | 76.0 | 15.3 | 4.0 | 96.0 | 155 | 265 / 419 | 130 |
| vision-accurate-en-nocorr | 15.7 | 0.3 | 0.6 | 76.2 | 15.5 | 4.4 | 94.9 | 156 | 246 / 415 | 113 |
| vision-accurate-enja | 15.5 | 0.3 | 0.3 | 76.0 | 15.3 | 4.0 | 96.0 | 157 | 264 / 410 | 132 |
| vision-accurate-enja-nocorr | 15.7 | 0.3 | 0.6 | 76.2 | 15.5 | 4.4 | 94.9 | 159 | 251 / 391 | 114 |
| vision-accurate-jaen | 2.9 | 0.6 | 5.5 | 0.0 | 1.7 | 17.7 | 98.9 | 219 | 388 / 570 | 185 |
| vision-fast-en | 37.0 | 2.1 | 33.4 | 77.0 | 42.6 | 45.8 | 82.3 | 29 | 142 / 231 | 109 |
| vision-fast-en-nocorr | 37.4 | 2.3 | 34.1 | 77.0 | 42.7 | 49.1 | 82.8 | 17 | 127 / 204 | 95 |
| vision-docs-enja | 1.3 | 0.3 | 0.7 | 3.8 | 0.6 | 4.8 | 100.0 | 237 | 311 / 418 | 175 |
| mealmind-ios-current | 17.1 | 5.3 | 0.3 | 76.0 | 18.7 | 6.1 | 96.0 | 163 | 274 / 437 | 134 |
| core-web | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 1262 | 1658 / 2951 | 705 |
| core-node | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 992 | 1061 / 2034 | 1134 |
| core-web-t1 | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 2284 | 2126 / 3932 | 544 |
| core-web-t4 | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 733 | 1101 / 1981 | 746 |
| core-node-t1 | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 1160 | 1134 / 2273 | 1030 |
| core-node-t4 | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 1382 | 1321 / 2191 | 1046 |
| core-web-max960 | 2.1 | 0.1 | 2.2 | 0.6 | 4.3 | 8.8 | 98.7 | 975 | 1289 / 2292 | 546 |
| core-web-max1280 | 1.7 | 0.3 | 1.8 | 0.0 | 3.5 | 7.4 | 98.7 | 1140 | 1248 / 2076 | 549 |
| core-web-max2048 | 2.2 | 0.3 | 2.3 | 1.2 | 3.7 | 9.1 | 98.7 | 1079 | 1383 / 2869 | 884 |
| core-web-min480 | 1.8 | 0.3 | 1.9 | 0.6 | 3.2 | 8.0 | 98.1 | 980 | 1194 / 2367 | 652 |
| core-web-min960 | 2.8 | 0.3 | 4.4 | 0.5 | 3.3 | 9.3 | 98.5 | 1114 | 1332 / 2368 | 678 |
| core-web-thr0.2 | 2.2 | 0.3 | 2.5 | 1.2 | 3.4 | 8.5 | 98.6 | 1059 | 1336 / 2414 | 667 |
| core-web-thr0.25 | 2.0 | 0.3 | 2.2 | 1.2 | 3.3 | 8.7 | 98.7 | 1050 | 1311 / 2362 | 680 |
| core-web-thr0.4 | 2.2 | 0.3 | 2.4 | 1.4 | 3.1 | 9.5 | 99.1 | 1059 | 1311 / 2367 | 616 |
| core-web-box0.4 | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 1053 | 1309 / 2368 | 668 |
| core-web-box0.6 | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 1056 | 1338 / 2414 | 608 |
| core-web-unclip1.4 | 1.5 | 0.3 | 1.3 | 2.0 | 3.4 | 6.5 | 98.1 | 1120 | 1746 / 2969 | 575 |
| core-web-unclip1.8 | 4.0 | 0.1 | 5.0 | 0.8 | 6.8 | 12.3 | 99.0 | 1105 | 1341 / 2421 | 648 |
| core-web-unclip2.0 | 6.8 | 1.6 | 8.2 | 1.2 | 11.2 | 16.8 | 99.4 | 1071 | 1322 / 2425 | 670 |
| core-web-rec-en | 15.6 | 0.3 | 2.3 | 68.7 | 16.0 | 9.3 | 94.7 | 719 | 1023 / 1921 | 605 |
| core-web-rec-multi | 2.1 | 0.4 | 2.9 | 0.3 | 3.1 | 12.4 | 98.7 | 766 | 1076 / 1996 | 635 |
| core-web-batch4 | 1.5 | 0.3 | 1.5 | 1.2 | 2.5 | 7.2 | 98.7 | 1159 | 1406 / 2503 | 600 |
| core-web-batch8 | 1.5 | 0.3 | 1.4 | 1.2 | 2.5 | 7.2 | 98.7 | 1153 | 1400 / 2460 | 769 |
| core-web-multi-batch8 | 2.0 | 0.4 | 2.8 | 0.3 | 2.9 | 12.0 | 98.7 | 800 | 1083 / 1959 | 726 |
| core-web-stretch | 1.2 | 0.0 | 1.4 | 0.2 | 2.6 | 5.7 | 98.7 | 1069 | 1328 / 2422 | 667 |
| core-web-conf0.3 | 2.1 | 0.0 | 2.4 | 1.2 | 3.4 | 8.7 | 98.7 | 1060 | 1323 / 2383 | 679 |
| core-web-conf0.65 | 2.1 | 0.3 | 2.3 | 1.2 | 3.4 | 8.7 | 98.7 | 1077 | 1340 / 2409 | 567 |
| core-web-row0.3 | 2.1 | 0.3 | 2.3 | 1.2 | 3.3 | 8.7 | 98.7 | 1087 | 1520 / 2610 | 574 |
| core-web-row0.6 | 3.4 | 0.3 | 2.3 | 1.2 | 9.0 | 10.3 | 98.7 | 1092 | 1418 / 2564 | 565 |
| core-web-pad64 | 1.4 | 0.3 | 1.4 | 1.2 | 2.2 | 6.7 | 98.7 | 1146 | 1445 / 2596 | 567 |
| core-web-pad160 | 1.3 | 0.3 | 1.4 | 1.2 | 1.6 | 6.5 | 98.7 | 1184 | 1485 / 2640 | 598 |
| core-web-pad320 | 1.3 | 0.3 | 1.4 | 1.2 | 1.8 | 6.8 | 98.7 | 1251 | 1491 / 2563 | 579 |
| core-web-S-max1280 | 1.2 | 0.0 | 1.2 | 0.2 | 2.7 | 5.3 | 98.7 | 1010 | 1275 / 2161 | 617 |
| core-web-S-max1280-u1.4 | 1.0 | 0.1 | 1.0 | 0.8 | 2.1 | 5.6 | 99.1 | 1073 | 1304 / 2150 | 577 |
| core-web-S-max1280-u1.5 | 1.1 | 0.0 | 1.1 | 0.7 | 2.6 | 5.1 | 99.4 | 1000 | 1290 / 2132 | 565 |
| core-web-S-max1280-b4 | 0.9 | 0.0 | 0.9 | 0.2 | 2.0 | 4.0 | 98.7 | 1019 | 1286 / 2131 | 633 |
| core-web-S-max1280-u1.5-b4 | 1.0 | 0.0 | 1.0 | 0.7 | 2.4 | 4.6 | 99.4 | 1047 | 1329 / 2239 | 612 |
| core-web-S-max1280-u1.5-p160 | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 3.9 | 99.4 | 1062 | 1351 / 2217 | 625 |
| core-web-S-max1280-min480-u1.5-b4 | 1.1 | 0.0 | 1.1 | 1.0 | 2.4 | 5.6 | 98.9 | 1040 | 1289 / 2179 | 580 |
| core-web-S-max1280-u1.5-b4-multi | 1.9 | 0.2 | 2.3 | 0.7 | 3.3 | 10.1 | 98.7 | 736 | 1007 / 1713 | 588 |
| core-web-S-max1280-p160 | 0.8 | 0.0 | 1.0 | 0.2 | 1.6 | 4.1 | 98.7 | 1084 | 1428 / 3747 | 607 |
| core-web-S-max1280-u1.5-p160-b4 | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 4.0 | 99.4 | 1915 | 2428 / 2560 | 554 |
| final-web | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 3.9 | 99.4 | 1684 | 1450 / 2460 | 598 |
| final-node | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 3.9 | 99.4 | 1026 | 938 / 1749 | 846 |
| final-web-t1 | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 3.9 | 99.4 | 2293 | 2236 / 3441 | 546 |
| final-node-t4 | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 3.9 | 99.4 | 1660 | 945 / 1491 | 805 |
| final-node-b4 | 0.9 | 0.0 | 1.0 | 0.7 | 2.0 | 4.0 | 99.4 | 972 | 1438 / 5553 | 1080 |

Engines: `ppocr-app` = NoteMind's own OCR as the app runs it (`TextReader`, OCR_CONFIG v2, onnxruntime-node, 2 threads), `ppocr-app-wasm` = the same with its wasm fallback forced, `ppocr-app-1.3.0` = NoteMind 1.3.0's (v1, 2 wasm threads, exported from the `v1.3.0` tag; the three `ppocr-app*` rows were re-measured together on 2026-11-29 after the switch, the study's earlier 1.3.0 row read 3349 ms warm under heavier load); `core-*` = the shared core with v1 settings plus one change (`core-web-<variant>`) or several (`S-…` = stretch + changes); `final-*` = v2. `-t1/-t4` = threads. `vision-*` = Apple Vision `VNRecognizeTextRequest` (`docs` = `RecognizeDocumentsRequest`), reference only; `mealmind-ios-current` = Vision as MealMind's iOS module calls it today (accurate, correction on, en-US, lines sorted by bottom edge). Latency columns in this table are unpaired single runs on a loaded machine; use the paired numbers below for speed.

`core-web` (v1 through the shared core) equals `ppocr-app-1.3.0` exactly on every picture: the core reproduces the shipped pipeline before any tuning.

### Paired latency, v1 vs v2

Both configurations read each picture in turn in one process (4 repeats, median), so load hits both alike.

| Runtime | Mean ms v1 | Mean ms v2 | Detect ms v1 / v2 | Median v2/v1 | 1800×2400 page ms v1 / v2 (detect v1 / v2) |
|---|--:|--:|--:|--:|--:|
| web-t2 | 1432 | 1473 | 442 / 392 | 1.05 | 3071 / 2666 (1198 / 631) |
| node-t2 | 891 | 859 | 291 / 273 | 1.03 | 1811 / 1540 (721 / 483) |

Mobile-class cost: single-thread wasm (`-t1`) is the closest stand-in on this Mac for a phone's CPU; expect a phone (A15/Snapdragon 8-class) at roughly 1.5 to 2.5 × the M1 single-thread figures, i.e. about 1 to 3 s for a small recipe card and 5 to 8 s for a full-resolution photo page.

## 4. Consistency

| Comparison (v2 settings) | Identical texts | Max box shift (fraction of picture) | Max confidence shift |
|---|--:|--:|--:|
| node t2 vs web t2 (native CPU vs wasm) | 25/25 | 0 | 0.000001237 |
| node t2 vs node t1 | 25/25 | 0 | 2.921e-7 |
| node t2 vs node t4 | 25/25 | 0 | 4.768e-7 |
| web t1 vs web t4 | 25/25 | 0 | 1.89e-7 |
| node t2 vs itself (run to run) | 25/25 | 0 | 0 |
| node 1.30 vs node 1.24.3 | 25/25 | 0 | 1.863e-7 |
| photos decoded by ImageIO vs libjpeg (PIL) | 2/6 | 0.00683 | 0.03097 |

Decoder differences (ImageIO vs libjpeg):

- photo-recipe-hand-noteworthy: "1/4 cups milk" vs "1%4 cups milk"; "l egg" vs "legg"; "2. Whisk in milk, egg and butter." vs "2 Whisk in milk, egg and butter."
- photo-recipe-print-banana: "11/2 cups flour" vs "1 1/2 cups flour"; "5. Bake 6o min in a greased loaf pan." vs "5. Bake 60 min in a greased loaf pan."
- photo-ja-recipe: "砂糖大さ2" vs "砂糖大さじ2"
- photo-note-bradley: "Return library books by the 14th" vs "Return library bookes by the 14th"; "Total so far: $42.75 (3 items)" vs "Total s0 far: $42.75 (3 items)"

Node vs web, any thread count, and ORT 1.30.0 vs 1.24.3 (the runtime `onnxruntime-react-native` ships) give identical text and identical line boxes; confidences differ by at most 1.2e-6 (float kernels), far below anything that changes a reading. No shared preprocessing fix was needed: the core's resize and normalisation were already written with exactly rounded operations only, and the unit tests prove its tensors byte-identical to the shipped pipeline. The only difference found is JPEG decoding (section 1).
