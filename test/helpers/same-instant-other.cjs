// The other program of same-instant-stress.test.cjs: node same-instant-other.cjs '<json>'. It changes the files again and again, in every way, and
// writes down each version it finished and which ones it destroyed itself.
const {files,log,seed,stop,until}=JSON.parse(process.argv[2]),fs=require('node:fs'),path=require('node:path');
let state=seed>>>0,id=0;const random=n=>{state=(Math.imul(state,1664525)+1013904223)>>>0;return Math.floor(state/2**32*n);};
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms)),out=fs.openSync(log,'a'),say=line=>fs.writeSync(out,JSON.stringify(process.env.NM_STRESS_TIMES?{...line,t:Date.now()}:line)+'\n');
const idsOf=bytes=>[...bytes.toString('latin1').matchAll(/<v(\d+)>[^<]*<\/v\1>/g)].map(match=>Number(match[1])),seen=file=>{try{return idsOf(fs.readFileSync(file));}catch{return [];}};
const text=n=>Buffer.from('<v'+n+'>'+'theirs '.repeat(1+random(300))+'</v'+n+'>');
const parts=async(fd,bytes,at)=>{const cut=random(bytes.length);fs.writeSync(fd,bytes,0,cut,at);if(random(2))await pause(random(3));fs.writeSync(fd,bytes,cut,bytes.length-cut,at===null?null:at+cut);};
// Which file it went into, and whether this program put that file there.
const {O_RDWR,O_CREAT,O_EXCL,O_APPEND,O_WRONLY}=fs.constants;
let into=null;const node=fd=>{into={ino:String(fs.fstatSync(fd,{bigint:true}).ino)};};
// What this program itself destroys is read directly before, from the very file: those versions are its own to lose.
const destroys=(file,fd)=>{const {size}=fs.fstatSync(fd),bytes=Buffer.alloc(size);fs.readSync(fd,bytes,0,size,0);say({file:path.basename(file),saw:idsOf(bytes)});};
// One step each: opened as it is there, or made.
const open=(file,flags)=>{for(;;)for(const more of [0,O_CREAT|O_EXCL])try{const fd=fs.openSync(file,flags|more);node(fd);into.put=!!more;return fd;}catch(error){if(error.code!==(more?'EEXIST':'ENOENT'))throw error;}};
// Also while NoteMind has a second name for it: it is this program that takes it from its place. On Windows what it replaces is read before and closed:
// NTFS refuses a rename over an open file, and a cloud drive ends that one.
const replaced=(file,act)=>{if(process.platform==='win32'){let fd=null;try{fd=fs.openSync(file,'r');}catch{}const saw=()=>{if(fd===null)return null;try{const {size,ino}=fs.fstatSync(fd,{bigint:true}),bytes=Buffer.alloc(Number(size));fs.readSync(fd,bytes,0,bytes.length,0);return {ino,ids:idsOf(bytes)};}finally{fs.closeSync(fd);}},was=saw();act();if(was)say({file:path.basename(file),saw:was.ids});return;}
 let fd=null;try{fd=fs.openSync(file,'r');}catch{}try{const there=fd!==null&&fs.statSync(file,{bigint:true,throwIfNoEntry:false})?.ino===fs.fstatSync(fd,{bigint:true}).ino;act();if(fd!==null&&(there||fs.fstatSync(fd).nlink===0))destroys(file,fd);}finally{if(fd!==null)fs.closeSync(fd);}};
const ways={
 rename:async(file,bytes)=>{const other=file+'.other';fs.writeFileSync(other,bytes);into={ino:String(fs.statSync(other,{bigint:true}).ino),put:true};replaced(file,()=>fs.renameSync(other,file));},
 write:async(file,bytes)=>{const fd=open(file,O_RDWR);try{destroys(file,fd);fs.ftruncateSync(fd,0);await parts(fd,bytes,0);}finally{fs.closeSync(fd);}},
 append:async(file,bytes)=>{const fd=open(file,O_WRONLY|O_APPEND);try{fs.writeSync(fd,bytes);}finally{fs.closeSync(fd);}},
 truncate:async(file,bytes)=>{const fd=open(file,O_RDWR|O_APPEND);try{destroys(file,fd);fs.ftruncateSync(fd,Math.floor(fs.fstatSync(fd).size/2));fs.writeSync(fd,bytes);}finally{fs.closeSync(fd);}},
 held:async(file,bytes)=>{const fd=fs.openSync(file,'r+');node(fd);try{await pause(random(12));destroys(file,fd);fs.ftruncateSync(fd,0);await parts(fd,bytes,0);}finally{fs.closeSync(fd);}},
 delete:async file=>{replaced(file,()=>fs.rmSync(file));},
};
(async()=>{
 const names=Object.keys(ways);
 while(Date.now()<until&&!fs.existsSync(stop)){
  const file=files[random(files.length)],way=names[random(names.length)],n=++id;
  try{await ways[way](file,text(n));if(way!=='delete')say({file:path.basename(file),made:n,way,...into});else say({deleted:true});}catch(error){if(error.code!=='ENOENT')say({error:error.code,way});}
  if(random(3))await pause(random(25));
 }
 for(const file of files)say({file:path.basename(file),saw:seen(file)});
})();
