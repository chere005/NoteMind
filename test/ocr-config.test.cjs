// The main process's mirror of the shared OCR configuration (src/ocr/ocr-config.cjs)
// must equal OCR_CONFIG in src/ocr/ppocr-core.ts, and the bundled models must be
// the ones OCR_CONFIG names.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{transformSync}=require('esbuild');
const root=path.resolve(__dirname,'..'),load=file=>{const code=transformSync(fs.readFileSync(path.join(root,file),'utf8'),{loader:'ts',format:'cjs',target:'es2022'}).code,module={exports:{}};new Function('module','exports','require',code)(module,module.exports,require);return module.exports;};
const core=load('src/ocr/ppocr-core.ts'),mirror=require('../src/ocr/ocr-config.cjs');
test('the main-process mirror matches OCR_CONFIG',()=>{assert.equal(mirror.OCR_VERSION,core.OCR_CONFIG.version);assert.deepEqual(mirror.DETECTOR,{maxSide:core.OCR_CONFIG.det.maxSide,minSide:core.OCR_CONFIG.det.minSide});for(const[w,h]of[[1,1],[100,4000],[1800,2400],[4000,4000],[640,200],[33,9000]])assert.deepEqual(mirror.detectorSize(w,h),core.detectorSize(w,h,core.OCR_CONFIG.det));});
test('models.json lists exactly the models OCR_CONFIG names',()=>{const listed=JSON.parse(fs.readFileSync(path.join(root,'src/helpers/text-ocr/models.json'),'utf8')).models,role={det:'det',rec:'rec',recJapanese:'recMulti'};assert.equal(listed.length,3);for(const model of listed){const want=core.OCR_CONFIG.models[role[model.role]];assert.deepEqual({file:model.file,sha256:model.sha256,bytes:model.bytes},want);}});
test('every OCR cache key carries the configuration version',()=>{const {pixelKey}=require('../src/ocr/ocr-pixels.cjs'),pixels={width:1,height:1,data:new Uint8Array(4)};assert.match(fs.readFileSync(path.join(root,'src/ocr/ocr.cjs'),'utf8'),/'\\0ocr-v'\+OCR_VERSION/);assert.notEqual(pixelKey(pixels,'auto'),require('node:crypto').createHash('sha256').update('notemind-index-rgba8\0'+'1,1\0').update(pixels.data).update('\0auto').digest('hex'));});
// onnxruntime-node reads only where its text was measured identical to expected-v2 (macOS arm64); elsewhere the wasm runtime
// reads and no native binaries are packaged.
test('the native runtime is used and packaged only on verified platforms; elsewhere the reader is wasm-only',()=>{
 assert.deepEqual(mirror.NATIVE_PLATFORMS,['darwin-arm64']);
 assert.equal(mirror.nativeRuntime('darwin','arm64'),true);for(const[p,a]of[['win32','x64'],['win32','arm64'],['linux','x64'],['linux','arm64'],['darwin','x64']])assert.equal(mirror.nativeRuntime(p,a),false,p+'-'+a);
 const {copyOcrRuntime,ocrRuntimeFiles}=require('../scripts/ocr-runtime.cjs'),os=require('node:os'),target=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-ocr-runtime-'));
 try{for(const platform of['win32','linux']){assert.equal(copyOcrRuntime(target,{platform,arch:'x64'}),false);assert.deepEqual(fs.readdirSync(target),[]);}}finally{fs.rmSync(target,{recursive:true,force:true});}
 const fake=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-ort-node-'));
 try{const bin=path.join(fake,'bin/napi-v6/darwin/arm64');fs.mkdirSync(bin,{recursive:true});fs.mkdirSync(path.join(fake,'dist'));for(const name of['onnxruntime_binding.node','libonnxruntime.1.dylib','libonnxruntime.1.30.0.dylib'])fs.writeFileSync(path.join(bin,name),'');fs.writeFileSync(path.join(fake,'dist/index.js'),'');fs.writeFileSync(path.join(fake,'package.json'),'{}');
  assert.deepEqual(ocrRuntimeFiles(fake,{platform:'darwin',arch:'arm64'}).map(f=>f.split(path.sep).join('/')).sort(),['bin/napi-v6/darwin/arm64/libonnxruntime.1.dylib','bin/napi-v6/darwin/arm64/onnxruntime_binding.node','dist/index.js','package.json']);
 }finally{fs.rmSync(fake,{recursive:true,force:true});}
 const {TextReader}=require('../src/ocr/ocr.cjs'),real=Object.getOwnPropertyDescriptor(process,'platform');
 try{Object.defineProperty(process,'platform',{...real,value:'win32'});assert.equal(new TextReader({workerFactory(){throw Error('unused')}}).runtime,'wasm');assert.equal(new TextReader({runtime:'native',workerFactory(){throw Error('unused')}}).runtime,'native');}
 finally{Object.defineProperty(process,'platform',real);}
 if(process.platform==='darwin'&&process.arch==='arm64')assert.equal(new TextReader({workerFactory(){throw Error('unused')}}).runtime,undefined);
});
