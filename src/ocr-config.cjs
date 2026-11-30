// The facts of the shared OCR configuration the main process needs, mirrored
// from OCR_CONFIG in src/ocr/ppocr-core.ts (test/ocr-config.test.cjs keeps
// them equal). OCR_VERSION goes into every OCR cache key and every stored
// image-search entry, so text read under an older configuration is read again.
const OCR_VERSION=2;
// Detector input bounds (OCR_CONFIG.det), for the memory plans. The contrast
// stretch reads through a 256-entry tone map, so it holds no picture copy.
const DETECTOR={maxSide:1280,minSide:640};
function detectorSize(width,height){const {maxSide,minSide}=DETECTOR;const scale=Math.max(width,height)>maxSide?maxSide/Math.max(width,height):Math.min(width,height)<minSide?Math.min(minSide/Math.min(width,height),maxSide/Math.max(width,height)):1;const round=side=>Math.max(32,Math.round(side*scale/32)*32);return{width:round(width),height:round(height)};}
module.exports={OCR_VERSION,DETECTOR,detectorSize};
