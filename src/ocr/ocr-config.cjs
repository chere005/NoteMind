// The facts of the shared OCR configuration the main process needs, mirrored
// from OCR_CONFIG in src/ocr/ppocr-core.ts (test/ocr-config.test.cjs keeps
// them equal). OCR_VERSION goes into every OCR cache key and every stored
// image-search entry, so text read under an older configuration is read again.
const OCR_VERSION=2;
// Detector input bounds (OCR_CONFIG.det), for the memory plans. The contrast
// stretch reads through a 256-entry tone map, so it holds no picture copy.
const DETECTOR={maxSide:1280,minSide:640};
function detectorSize(width,height){const {maxSide,minSide}=DETECTOR;const scale=Math.max(width,height)>maxSide?maxSide/Math.max(width,height):Math.min(width,height)<minSide?Math.min(minSide/Math.min(width,height),maxSide/Math.max(width,height)):1;const round=side=>Math.max(32,Math.round(side*scale/32)*32);return{width:round(width),height:round(height)};}
// Where onnxruntime-node reads: only platforms whose native text has been
// measured byte-identical to test/ocr-bench/expected-v2.json (macOS arm64,
// docs/history/ocr-bench-2026-11-29.md 1b). The reads turn on float cut-offs, and other CPU
// kernels (x64 FMA/AVX) were never measured, so Windows and Linux read with the
// bundled wasm runtime, as 1.3.0 did, until `npm run ocr:platform-gate` passes
// there (.github/workflows/ocr-platform-gate.yml); then add them here.
const NATIVE_PLATFORMS=['darwin-arm64'];
const nativeRuntime=(platform=process.platform,arch=process.arch)=>NATIVE_PLATFORMS.includes(platform+'-'+arch);
module.exports={OCR_VERSION,DETECTOR,detectorSize,NATIVE_PLATFORMS,nativeRuntime};
