// ZIP32 file publication. Original media stays in bounded streams, never an aggregate output Buffer.
const fs=require('node:fs/promises'),path=require('node:path'),zlib=require('node:zlib');
const {finished}=require('node:stream/promises'),{createHash}=require('node:crypto'),{isMarkedAsUntransferable}=require('node:worker_threads');
const MAX_BYTES=0xffffffff,MAX_ENTRIES=65535,MAX_NAMES=8*1024*1024,CHUNK=512*1024;
const table=Uint32Array.from({length:256},(_,n)=>{for(let i=0;i<8;i++)n=(n>>>1)^(0xedb88320&-(n&1));return n>>>0;});
function crc32(bytes,seed=0){if(typeof zlib.crc32==='function')return zlib.crc32(bytes,seed)>>>0;let n=(seed^0xffffffff)>>>0;for(const byte of bytes)n=(n>>>8)^table[(n^byte)&255];return(n^0xffffffff)>>>0;}
function checkedName(value){if(typeof value!=='string'||!value||value.includes('\\')||value.includes('\0')||value.startsWith('/')||value.split('/').some(part=>!part||part==='.'||part==='..'))throw Error('Invalid ZIP entry name.');const bytes=Buffer.from(value);if(bytes.length>65535)throw Error('ZIP entry name is too long.');return bytes;}
function revision(value){if(value===null)return;if(!value||!Number.isSafeInteger(value.bytes)||value.bytes<0||!/^[a-f0-9]{64}$/.test(value.sha256))throw Error('Invalid expected Word file revision.');}
function describe(entries,limit=MAX_BYTES,nameLimit=MAX_NAMES){if(!Array.isArray(entries)||!entries.length||entries.length>MAX_ENTRIES)throw Error('Too many ZIP entries.');const names=new Set();let nameBytes=0,minimum=22;return entries.map(entry=>{if(!entry||typeof entry!=='object')throw Error('Invalid ZIP entry.');const name=checkedName(entry.name);if(names.has(entry.name))throw Error('Duplicate ZIP entry.');names.add(entry.name);if((nameBytes+=name.length)>nameLimit)throw Error('ZIP entry names are too large.');const data=entry.data;if(data!==undefined&&!(data instanceof Uint8Array))throw Error('Invalid ZIP entry bytes.');if(data===undefined&&typeof entry.source!=='function')throw Error('ZIP entry has no byte source.');const size=data?.byteLength??entry.bytes;if(!Number.isSafeInteger(size)||size<0||size>MAX_BYTES)throw Error('ZIP entry is too large.');if(entry.sha256!==undefined&&!/^[a-f0-9]{64}$/.test(entry.sha256))throw Error('Invalid ZIP source digest.');const store=entry.store===true;minimum+=30+name.length+16+46+name.length+(store||entry.level===0?size:0);if(minimum>limit)throw Error(limit===MAX_BYTES?'The Word document exceeds the ZIP32 file limit.':'The archive exceeds its file size limit.');return{...entry,nameBytes:name,bytes:size,store};});}
async function* boundedSource(entry,check){const source=entry.data!==undefined?(async function*(){yield entry.data})():await entry.source();let total=0,crc=0;const hash=createHash('sha256');for await(const bytes of source){check();if(!(bytes instanceof Uint8Array))throw Error('Invalid ZIP source bytes.');for(let at=0;at<bytes.byteLength;at+=CHUNK){check();const part=bytes.subarray(at,Math.min(bytes.byteLength,at+CHUNK));total+=part.byteLength;if(total>entry.bytes)throw Error('ZIP source length changed.');crc=crc32(part,crc);hash.update(part);yield part;}}check();if(total!==entry.bytes)throw Error('ZIP source length changed.');const digest=hash.digest('hex');if(entry.sha256!==undefined&&entry.sha256!==digest)throw Error('ZIP source digest changed.');entry.result={bytes:total,crc,sha256:digest};}
const discard=bytes=>{const backing=bytes?.buffer;if(backing instanceof ArrayBuffer&&bytes.byteOffset===0&&bytes.byteLength===backing.byteLength&&!isMarkedAsUntransferable?.(backing)&&typeof backing.transfer==='function')try{backing.transfer(0)}catch{}};
async function deflate(source,write,check,level=6){
 const encoder=zlib.createDeflateRaw({level,chunkSize:64*1024}),encoderDone=finished(encoder,{cleanup:true}).catch(()=>{}),encoderClosed=new Promise(resolve=>encoder.once('close',resolve)),inputs=new Set(),partialOutputs=new Set();
 const consume=async bytes=>{
  const owned=Uint8Array.from(bytes);inputs.add(owned);
  await new Promise((resolve,reject)=>{
   const cleanup=()=>{encoder.off('error',failed);encoder.off('close',closed)},failed=error=>{cleanup();reject(error)},closed=()=>failed(Error('ZIP compression stopped.'));
   encoder.once('error',failed);encoder.once('close',closed);
   try{encoder.write(owned,error=>{cleanup();if(error)reject(error);else{inputs.delete(owned);discard(owned);resolve();}});}catch(error){cleanup();reject(error);}
  });
 };
 // Write consumption callbacks bound private input to one source chunk, while
 // the concurrent reader lets zlib make progress under file-write backpressure.
 const writing=(async()=>{try{for await(const bytes of source){check();if(encoder.destroyed)throw Error('ZIP compression stopped.');await consume(bytes);}encoder.end();}catch(error){encoder.destroy(error);throw error;}})();writing.catch(()=>{});
 try{
  for await(const bytes of encoder){try{await write(bytes);}finally{if(bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength)discard(bytes);else partialOutputs.add(bytes.buffer);}}
  await writing;
 }finally{
  encoder.destroy();await writing.catch(()=>{});await Promise.all([encoderDone,encoderClosed]);
  // A partial output buffer can still be zlib's next write destination. Error
  // inputs may also remain native-owned until actual close, so join it first.
  for(const bytes of inputs)discard(bytes);for(const backing of partialOutputs)if(backing.byteLength)discard(new Uint8Array(backing));
 }
}
async function validateZipFileSize(entries,{maxBytes=MAX_BYTES,maxNameBytes=MAX_NAMES,check=()=>{}}={}){
 if(!Number.isSafeInteger(maxBytes)||maxBytes<22||maxBytes>MAX_BYTES)throw Error('Invalid ZIP file size limit.');
 if(!Number.isSafeInteger(maxNameBytes)||maxNameBytes<1||maxNameBytes>50*1024*1024)throw Error('Invalid ZIP entry name budget.');
 const files=describe(entries,maxBytes,maxNameBytes),overhead=22+files.reduce((sum,entry)=>sum+92+2*entry.nameBytes.length,0);
 // A conservative DEFLATE bound avoids source reads in ordinary admission.
 // Only uncertain near-limit archives need the real bounded compressor.
 const bound=bytes=>bytes+Math.ceil(bytes/8)+Math.ceil(bytes/64)+64;
 let upper=overhead,measured=overhead;for(const entry of files){check();upper+=entry.store?entry.bytes:bound(entry.bytes);if(entry.store)measured+=entry.bytes;}
 if(upper<=maxBytes)return;
 for(const entry of files){check();if(entry.store)continue;await deflate(boundedSource(entry,check),async bytes=>{check();measured+=bytes.byteLength;if(measured>maxBytes)throw Error('The archive exceeds its file size limit.');},check,entry.level);}
 check();if(measured>maxBytes)throw Error('The archive exceeds its file size limit.');
}
async function writeZipFile(entries,target,services={}){
 const limit=services.maxBytes??MAX_BYTES;if(!Number.isSafeInteger(limit)||limit<22||limit>MAX_BYTES)throw Error('Invalid ZIP file size limit.');const nameLimit=services.maxNameBytes??MAX_NAMES;if(!Number.isSafeInteger(nameLimit)||nameLimit<1||nameLimit>50*1024*1024)throw Error('Invalid ZIP entry name budget.');const files=describe(entries,limit,nameLimit);if(!target||typeof target.file!=='string'||!path.isAbsolute(target.file))throw Error('Word output requires an absolute file path.');revision(target.expected);const check=target.check||(()=>{}),io=services.fs||fs,guard=services.guard||require('../main/guarded-write.cjs'),syncDirectory=services.syncDirectory||((root,directory)=>require('../main/snapshot-store.cjs').syncHierarchy(root,directory)),file=target.file,directory=path.dirname(file);let handle,temp,staging,ownedStat,offset=0,committed=false,outputRevision;const warnings=[],hash=createHash('sha256');check();const created=await io.mkdir(directory,{recursive:true});
 const write=async bytes=>{check();if(offset+bytes.byteLength>limit)throw Error(limit===MAX_BYTES?'The Word document exceeds the ZIP32 file limit.':'The archive exceeds its file size limit.');let at=0;while(at<bytes.byteLength){check();const result=await handle.write(bytes,at,Math.min(CHUNK,bytes.byteLength-at),offset+at);if(!result.bytesWritten)throw Error('The Word file write stopped.');at+=result.bytesWritten;}hash.update(bytes);offset+=bytes.byteLength;};
 try{
  if(services.cleanupTemps)await services.cleanupTemps(directory);else await require('../word/word-temp.cjs').cleanupWordTemps(directory);staging=await require('../word/word-temp.cjs').createWordTemp(file,{id:target.tempId,io});handle=staging.handle;temp=staging.temp;const central=[];
  for(const entry of files){check();const localOffset=offset,method=entry.store?0:8,header=Buffer.alloc(30);header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(0x808,6);header.writeUInt16LE(method,8);header.writeUInt16LE(0x21,12);header.writeUInt16LE(entry.nameBytes.length,26);await write(header);await write(entry.nameBytes);const start=offset,source=boundedSource(entry,check);
   if(entry.store){for await(const bytes of source)await write(bytes);}else await deflate(source,write,check,entry.level);
   check();if(!entry.result)throw Error('ZIP source did not finish.');const compressed=offset-start,descriptor=Buffer.alloc(16);descriptor.writeUInt32LE(0x08074b50);descriptor.writeUInt32LE(entry.result.crc,4);descriptor.writeUInt32LE(compressed,8);descriptor.writeUInt32LE(entry.result.bytes,12);await write(descriptor);const c=Buffer.alloc(46);c.writeUInt32LE(0x02014b50);c.writeUInt16LE(20,4);c.writeUInt16LE(20,6);c.writeUInt16LE(0x808,8);c.writeUInt16LE(method,10);c.writeUInt16LE(0x21,14);c.writeUInt32LE(entry.result.crc,16);c.writeUInt32LE(compressed,20);c.writeUInt32LE(entry.result.bytes,24);c.writeUInt16LE(entry.nameBytes.length,28);c.writeUInt32LE(localOffset,42);central.push(c,entry.nameBytes);
  }
  const directoryOffset=offset;for(const bytes of central)await write(bytes);const directoryBytes=offset-directoryOffset,end=Buffer.alloc(22);end.writeUInt32LE(0x06054b50);end.writeUInt16LE(files.length,8);end.writeUInt16LE(files.length,10);end.writeUInt32LE(directoryBytes,12);end.writeUInt32LE(directoryOffset,16);await write(end);check();await handle.sync();ownedStat=await handle.stat({bigint:true});await handle.close();handle=null;outputRevision={bytes:offset,sha256:hash.digest('hex')};
  if(services.publish){const receipt=await services.publish({bytes:offset,revision:outputRevision,syncRoot:created||directory});if(!receipt?.committed||receipt.file!==file||receipt.revision?.bytes!==offset||receipt.revision?.sha256!==outputRevision.sha256)throw Error('Invalid Word publication receipt.');committed=true;warnings.push(...(receipt.warnings||[]));}
  else await guard.withFileLock(file,async()=>{check();const seen=require('./replace-file.cjs').look(file),current=await guard.fingerprintFile(file);check();if(current===null?target.expected!==null:target.expected===null||current.bytes!==target.expected.bytes||current.sha256!==target.expected.sha256)throw Error('The Word file changed while it was being exported.');await services.beforeRename?.({temp,stat:ownedStat,revision:outputRevision});check();await staging.assert(ownedStat);check();if(io===fs)await require('./replace-file.cjs').replaceFile(temp,file,{seen,fence:check,known:target.expected?{sha256:target.expected.sha256}:null});else await io.rename(temp,file);committed=true;try{await services.afterRename?.();await syncDirectory(created||directory,directory);}catch(error){warnings.push('The Word file was saved, but its durability could not be confirmed: '+(error?.message||String(error)));}});
  return{file,bytes:offset,revision:outputRevision,committed:true,warnings};
 }catch(error){if(committed){warnings.push('The Word file was saved, but finalization could not be confirmed: '+(error?.message||String(error)));return{file,bytes:offset,revision:outputRevision,committed:true,warnings};}throw error;}
 finally{await handle?.close().catch(()=>{});try{await staging?.finish({committed});}catch(error){if(committed)warnings.push('The Word file was saved, but temporary-file cleanup could not be confirmed: '+(error?.message||String(error)));else throw error;}}
}
module.exports={writeZipFile,validateZipFileSize,describeZipEntries:describe,crc32,checkedName,MAX_BYTES,MAX_ENTRIES};
