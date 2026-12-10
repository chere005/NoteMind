# Native OCR feasibility

## 2026-11-29 — shipped as the OCR runtime (branch `ocr/quality`)

`onnxruntime-node` 1.30.0 now runs NoteMind's OCR on macOS arm64 in the existing worker thread (not a separate process); Windows and Linux keep the wasm runtime until `test/ocr-bench/platform-gate.cjs` passes there (`src/ocr/ocr-config.cjs`, `NATIVE_PLATFORMS`). The wasm runtime is also the fallback as the fallback where the binding cannot load (macOS 13). The 100-photo app workload with the 4 GiB test guard completed 100/100 pages: OCR phase 346.5 s against 409.6 s for 1.3.0's wasm engine in the paired run, peak aggregate 1,054.1 MiB against 1,130.0 MiB, peak main process 586.0 MiB against 733.4 MiB. Text equals the wasm runtime's on all 25 benchmark pictures (measured on macOS arm64 only). Details: `docs/OCR-BENCH.md`, section 1b. The child-process experiment below is superseded; its diagnostics (`test/ocr-native-*`, `test/ocr-quality-corpus-prepare.cjs`, `test/prepare-native-owned-fixture.cjs`) patch seams of the old engine and no longer apply.

## 2026-11-18

The current 100-photo app run used the native child with the original 1 GiB aggregate guard. It displayed all 100 photos and delivered the first 1,800 × 2,400 RGBA input to the child. The guard stopped the run before the first OCR reply. Exit code 1, 0/100 pages, peak 1,046.1 MiB. The child and all observed processes exited.

The built-in engine averaged 3.90 seconds per completed OCR request on the 100-photo measurement with the raised test-only guard. The native full-workload time per page is unavailable because the run completed zero pages.

| Same quality input in isolated processes | Native seconds per page | Built-in seconds per page |
| --- | ---: | ---: |
| Cold original 1,800 × 2,400 photo | 4.87 | 4.37 |
| English PNG | 0.42 | 0.52 |
| Japanese PNG | 0.36 | 0.42 |
| Handwriting PNG | 0.42 | 0.55 |

Recognized text, line and word text, and geometry matched on all four quality inputs. The largest confidence difference was 0.00000149. The native quality driver exited 1 because it also checks exact confidence values. Both quality processes completed their four cases and their workers exited.
