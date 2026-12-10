// Child process for test/ocr-native-stop.test.cjs: cancels readings while the
// worker is inside native model calls, then disposes. A worker terminated in a
// native onnxruntime-node call aborts the whole process (SIGABRT).
const fs=require('node:fs'),path=require('node:path'),{Worker}=require('node:worker_threads');
const {TextReader}=require(path.resolve(__dirname,'../../src/ocr/ocr.cjs'));
const unsafe=process.argv[2]==='unsafe',picture=fs.readFileSync(path.resolve(__dirname,'../ocr-bench/corpus/en-print-small.png'));
(async()=>{
 const reader=new TextReader({maxCacheBytes:0,runtime:'native',...(unsafe?{workerFactory:(file,options)=>new Worker(file,options)}:{})});
 let cancelled=0;
 for(const delay of [40,120,250,400,600]){const controller=new AbortController(),pending=reader.read(picture,{signal:controller.signal});setTimeout(()=>controller.abort(),delay);try{await pending;}catch(error){if(error.name!=='AbortError')throw error;cancelled++;}}
 const value=await reader.read(picture);
 await reader.dispose();
 process.stdout.write(JSON.stringify({cancelled,text:value.text.length,runtime:value.timing.runtime})+'\n');
})().catch(error=>{console.error(error);process.exit(1);});
