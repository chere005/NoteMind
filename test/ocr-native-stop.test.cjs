// Cancelling a reading while onnxruntime-node is inside a model call must not
// end NoteMind: terminating a worker there aborts the process (SIGABRT), so
// TextReader's OcrWorker asks the worker to stop first (src/ocr/ocr.cjs, src/ocr/worker.ts).
const {test}=require('node:test'),assert=require('node:assert/strict'),cp=require('node:child_process'),path=require('node:path');
const child=path.join(__dirname,'helpers/ocr-stop-child.cjs');
test('cancelling readings mid-model and disposing keeps the process alive, and the next reading still works',{timeout:180000},()=>{
 const run=cp.spawnSync(process.execPath,[child],{windowsHide:true,encoding:'utf8',timeout:170000});
 assert.equal(run.signal,null,'the process was killed: '+run.stderr.slice(-400));assert.equal(run.status,0,run.stderr.slice(-800));
 const result=JSON.parse(run.stdout.trim().split('\n').at(-1));assert.equal(result.runtime,'native');assert.ok(result.cancelled>=3,JSON.stringify(result));assert.ok(result.text>100);
});
test('a worker that never answers the stop request is still ended after the grace period',{timeout:60000},async()=>{
 const {OcrWorker}=require('../src/ocr/ocr.cjs'),worker=new OcrWorker('setInterval(()=>{},1000)',{eval:true});
 const started=Date.now(),original=setTimeout;let grace;global.setTimeout=(fn,ms,...rest)=>{if(ms===30000){grace=ms;ms=50;}return original(fn,ms,...rest);};
 try{await worker.terminate();}finally{global.setTimeout=original;}
 assert.equal(grace,30000);assert.ok(Date.now()-started<5000);
});
test('reading text starts no usage reports of the recognition library',{timeout:180000,skip:process.platform+'-'+process.arch==='darwin-arm64'?false:'onnxruntime-node reads on Apple silicon only'},()=>{
 const env={...process.env};delete env.ORT_DISABLE_TELEMETRY;
 const run=cp.spawnSync(process.execPath,[path.join(__dirname,'helpers/ocr-reports-child.cjs')],{windowsHide:true,encoding:'utf8',timeout:170000,env});
 assert.equal(run.status,0,run.stderr.slice(-800));
 const result=JSON.parse(run.stdout.trim().split('\n').at(-1));assert.equal(result.runtime,'native');assert.ok(result.library>0,'the library is not in the sample, so it shows nothing');assert.equal(result.reports,0);
});
