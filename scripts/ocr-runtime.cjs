// Copies the OCR runtime into a built app: onnxruntime-node with only this
// platform's native binaries, and onnxruntime-common. Platforms where the app
// reads with the wasm runtime only (src/ocr/ocr-config.cjs nativeRuntime) get none. Its other dependencies
// (adm-zip, global-agent) and script/ serve only its npm install step.
const fs=require('node:fs'),path=require('node:path');
function ocrRuntimeFiles(root,{platform=process.platform,arch=process.arch}={}){
 const bin=path.join('bin','napi-v6',platform,arch);
 if(!fs.existsSync(path.join(root,bin,'onnxruntime_binding.node')))throw Error(`onnxruntime-node has no binary for ${platform}-${arch}.`);
 const files=['package.json',...fs.readdirSync(path.join(root,'dist')).filter(name=>name.endsWith('.js')).map(name=>path.join('dist',name))];
 for(const name of fs.readdirSync(path.join(root,bin))){
  // The binding loads @rpath/libonnxruntime.1.dylib; the versioned file is an identical copy.
  if(platform==='darwin'&&/^libonnxruntime\.\d+\.\d+\.\d+\.dylib$/.test(name))continue;
  files.push(path.join(bin,name));
 }
 return files;
}
function copyOcrRuntime(target,{from=process.cwd(),...options}={}){
 if(!require('../src/ocr/ocr-config.cjs').nativeRuntime(options.platform,options.arch))return false;
 const packageRoot=require('./package-root.cjs');
 const node=packageRoot('onnxruntime-node',from).root,common=packageRoot('onnxruntime-common',node).root;
 for(const file of ocrRuntimeFiles(node,options)){const to=path.join(target,'onnxruntime-node',file);fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(path.join(node,file),to);}
 fs.cpSync(common,path.join(target,'onnxruntime-common'),{recursive:true});
 return true;
}
module.exports={ocrRuntimeFiles,copyOcrRuntime};
