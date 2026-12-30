const fs=require('node:fs/promises'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto'),{beside}=require('../archive/short-names.cjs'),{afresh,ended}=require('../archive/replace-file.cjs');

async function withFileLock(file,run){
 return require('../archive/native-file-lock.cjs').runWithNativeLock(file,()=>withPortableFileLock(file,run));
}

async function withPortableFileLock(file,run){
 await fs.mkdir(path.dirname(file),{recursive:true});
 // The lock has the same name as in older versions, so both respect each other.
 const release=await require('../archive/lock-owner.cjs').claimLock(beside(file,'.notemind-lock'),{io:fs,busy:'This file is being saved in another window. Your draft is safe.'});
 try{return await run();}finally{await release();}
}

// A file that is replaced while it is read (a drive can answer ENOENT then) is not a missing one: the new one is read. A check that replaceFile repeats
// anyway asks with ONCE: it waits for a file somebody holds, and both waits together made a refused save three times as long.
const ONCE={patience:0};
async function readExisting(file,options){try{return await afresh(()=>fs.readFile(file),options);}catch(error){if(error.code==='ENOENT'&&!ended(error))return null;throw error;}}
const sameBytes=(a,b)=>a===null?b===null:b!==null&&(Buffer.isBuffer(a)?a:Buffer.from(a)).equals(b);
async function matchesExisting(file,expected,options){
 if(expected===null){try{await fs.lstat(file);return false;}catch(error){if(error.code==='ENOENT')return true;throw error;}}
 if(Buffer.isBuffer(expected)||ArrayBuffer.isView(expected)||expected instanceof ArrayBuffer)return sameBytes(expected,await readExisting(file,options));
 if(!expected||typeof expected!=='object')throw Error('Invalid expected file revision.');
 if(!Number.isSafeInteger(expected.bytes)||expected.bytes<0||typeof expected.sha256!=='string'||!/^[a-f0-9]{64}$/.test(expected.sha256))throw Error('Invalid expected file revision.');
 const current=await fingerprintFile(file,options);return current!==null&&current.bytes===expected.bytes&&current.sha256===expected.sha256;
}
const fingerprintFile=(file,options)=>afresh(()=>fingerprintNow(file),options);
async function fingerprintNow(file){
 let handle;try{handle=await fs.open(file,'r');}catch(error){if(error.code==='ENOENT')return null;throw error;}
 try{
  const before=await handle.stat();if(!before.isFile())throw Error('This file is not a regular document.');
  const hash=createHash('sha256'),chunk=Buffer.allocUnsafe(128*1024);let total=0;
  for(;;){const {bytesRead}=await handle.read(chunk,0,chunk.length,null);if(!bytesRead)break;hash.update(chunk.subarray(0,bytesRead));total+=bytesRead;}
  const after=await handle.stat(),named=await fs.stat(file).catch(error=>{if(error.code==='ENOENT')return null;throw error;});
  if(!named||named.dev!==after.dev||named.ino!==after.ino||total!==before.size||before.size!==after.size||before.mtimeMs!==after.mtimeMs||before.ctimeMs!==after.ctimeMs)throw Error('The file changed while it was being saved. Your draft is safe. Reopen it or use Save As to keep both.');
  return {bytes:total,sha256:hash.digest('hex')};
 }finally{await handle.close();}
}

// Prepare the replacement first, then compare again immediately before its atomic commit.
// Resolves to what was written ({dev,ino,bytes,sha256,mtimeNs}); `landed` false: another program has already put something else there.
async function replaceIfUnchanged(file,bytes,expected,{beforeCommit,afterCommit}={}){
 // Windows refuses to replace a read-only file. Elsewhere the rights of its folder decide, so it would be replaced.
 if(process.platform!=='win32'&&await require('../archive/nm-working.cjs').readOnlyFile(file))throw Object.assign(Error('"'+path.basename(file)+'" is read only, so it was not replaced.'),{code:'EACCES',path:file});
 const temp=beside(file,'.'+randomUUID()+'.tmp');let committed=false,publication;await fs.mkdir(path.dirname(file),{recursive:true});
 try{
  const handle=await fs.open(temp,'wx');try{await handle.writeFile(bytes);await handle.sync();const owned=await handle.stat({bigint:true});publication={dev:owned.dev,ino:owned.ino,bytes:Number(owned.size),mtimeNs:owned.mtimeNs,sha256:createHash('sha256').update(bytes).digest('hex')};}finally{await handle.close();}
  await withFileLock(file,async()=>{
   // Another program can hold the file for a moment. Every try compares it again.
   // The final cancellation fence is synchronous; verification remains the last asynchronous operation before the atomic publication.
   const sha256=expected&&(expected.sha256||createHash('sha256').update(Buffer.isBuffer(expected)?expected:expected instanceof ArrayBuffer?Buffer.from(expected):Buffer.from(expected.buffer,expected.byteOffset,expected.byteLength)).digest('hex'));
   ({landed:publication.landed}=await require('../archive/replace-file.cjs').replaceFile(temp,file,{known:sha256?{sha256}:null,fence:beforeCommit,verify:async()=>{if(!await matchesExisting(file,expected,ONCE))throw Error('The file changed while it was being saved. Your draft is safe. Reopen it or use Save As to keep both.');}}));
   committed=true;
   const failures=[];try{await afterCommit?.(publication);}catch(error){failures.push(error);}try{await require('./fs-durability.cjs').syncDirectory(path.dirname(file));}catch(error){failures.push(error);}if(failures.length)throw failures.length===1?failures[0]:new AggregateError(failures,'The file was saved, but final durability or metadata work could not finish.');
  });
  return publication;
 }catch(error){if(committed){if(!(error instanceof Error))error=Error(String(error));error.notemindFileCommitted=true;}throw error;
 }finally{await fs.unlink(temp).catch(()=>{});}
}

module.exports={withFileLock,replaceIfUnchanged,readExisting,fingerprintFile,ONCE};
