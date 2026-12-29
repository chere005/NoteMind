// A scanner, an indexer: node short-reader.cjs '<json>'. It opens every file it finds in `dir` for a few ms, hidden names too, and on Windows without
// leave to rename or delete it meanwhile. Nothing is written. It says how often it had one.
const {dir,stop,until,ms=3}=JSON.parse(process.argv[2]),fs=require('node:fs'),path=require('node:path');
let open=file=>{const fd=fs.openSync(file,'r');return ()=>fs.closeSync(fd);};
if(process.platform==='win32'){
 const lib=require('koffi').load('kernel32.dll'),create=lib.func('intptr_t __stdcall CreateFileW(const char16_t* file, uint32_t access, uint32_t share, void* security, uint32_t how, uint32_t flags, void* like)'),close=lib.func('int __stdcall CloseHandle(intptr_t handle)');
 open=file=>{const handle=create(file,0x80000000,1,null,3,0,null);if(Number(handle)===-1)throw Error('refused');return ()=>close(handle);};
}
let count=0;process.stdout.write('ready\n');
(async()=>{
 while(Date.now()<until&&!fs.existsSync(stop)){
  for(const item of fs.readdirSync(dir,{withFileTypes:true,recursive:true})){if(!item.isFile())continue;let done;try{done=open(path.join(item.parentPath,item.name));}catch{continue;}count++;const end=performance.now()+ms;while(performance.now()<end);done();}
  await new Promise(resolve=>setImmediate(resolve));
 }
 process.stdout.write(String(count));
})();
