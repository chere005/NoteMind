// Child process for test/ocr-native-stop.test.cjs: reads a picture with onnxruntime-node, then looks at its own threads (macOS `sample`).
// The library's usage reports run on threads of their own, in Microsoft::Applications::Events.
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const {TextReader}=require(path.resolve(__dirname,'../../src/ocr/ocr.cjs'));
(async()=>{
 const reader=new TextReader({maxCacheBytes:0,runtime:'native'}),value=await reader.read(fs.readFileSync(path.resolve(__dirname,'../ocr-bench/corpus/en-print-small.png')));
 const threads=execFileSync('/usr/bin/sample',[String(process.pid),'1','-file','/dev/stdout'],{encoding:'utf8',maxBuffer:256*1024*1024,windowsHide:true,stdio:['ignore','pipe','ignore']});
 const count=pattern=>(threads.match(pattern)||[]).length;
 await reader.dispose();
 process.stdout.write(JSON.stringify({runtime:value.timing.runtime,library:count(/libonnxruntime/g),reports:count(/Microsoft::Applications::Events/g)})+'\n');
})().catch(error=>{console.error(error);process.exit(1);});
