const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{pathToFileURL}=require('node:url');
const {mime}=require('../document/document-renderer.cjs'),{isRawAsset,isPrintSource}=require('../document/document-asset-sessions.cjs');
const LIMIT=199*1024*1024;
const pendingWork=new Set(),failedCleanups=new Set();
function track(promise){pendingWork.add(promise);promise.finally(()=>pendingWork.delete(promise)).catch(()=>{});return promise;}
async function retryPrintCleanup(){const results=await Promise.allSettled([...failedCleanups].map(release=>release())),failures=results.filter(result=>result.status==='rejected').map(result=>result.reason);if(failures.length)throw new AggregateError(failures,'Printable image cleanup could not finish.');}
async function drainPrintFiles(){do{while(pendingWork.size)await Promise.allSettled([...pendingWork]);await retryPrintCleanup();}while(pendingWork.size||failedCleanups.size);}
function referencedImages(doc){return new Set(require('../word/word-markdown.cjs').appImageNames(doc));}
function sourceDimensions(value,name){
 if(!isPrintSource(value))return;
 const size=value.width&&value.height?value:require('../main/picture-sizes.cjs').shared()?.get(value.crc,value.bytes,name);
 if(size?.width>0&&size.height>0)return {width:size.width,height:size.height};
}
function conversionInput(value,signal){
 if(isPrintSource(value))return {byteLength:value.bytes,documentByteStream:()=>require('../archive/lazy-assets.cjs').stream(value,{signal})};
 if(isRawAsset(value)||ArrayBuffer.isView(value)||typeof value==='string')return value;
 throw Error('Invalid printable image.');
}
function createPrintFiles(doc,options){return track(createFiles(doc,options));}
async function createFiles(doc,{storage=require('../archive/archive-codec.cjs'),filesystem=fs,tempRoot=os.tmpdir(),render,signal,cleanImage,compressImage}={}){
 await retryPrintCleanup();
 const folder=await filesystem.mkdtemp(path.join(tempRoot,'notemind-print-')),urls=new Map();let total=0,index=0,closed=false,closing;
 const release=()=>{if(closed)return Promise.resolve();if(closing)return closing;return closing=Promise.resolve().then(()=>filesystem.rm(folder,{recursive:true,force:true})).then(()=>{closed=true;failedCleanups.delete(release);},error=>{closing=null;failedCleanups.add(release);throw error;});};
 try{
  // The PDF renderer knows exactly which assets it emits. Assign stable URLs
  // during that pass instead of parsing all the Markdown a second time.
  const entries=new Map();
  // Drawings and graphics stay vectors.
  const compresses=name=>!!compressImage&&mime(name)!=='image/svg+xml';
  const plan=name=>{
   if(urls.has(name))return urls.get(name);
   const extension=({'image/png':'.png','image/jpeg':'.jpg','image/gif':'.gif','image/webp':'.webp','image/svg+xml':'.svg','image/bmp':'.bmp','image/avif':'.avif'})[mime(name)];
   if(!extension||!Object.hasOwn(doc.assets,name))throw Error('Invalid printable image.');
   // Chromium reads a picture's format from its bytes: a PNG kept under .jpg still loads.
   const file=path.join(folder,String(++index)+(compresses(name)?'.jpg':cleanImage?'.png':extension));
   entries.set(name,file);urls.set(name,pathToFileURL(file).href);
   return urls.get(name);
  };
  const markup=render?.(plan);
  if(!render)for(const name of referencedImages(doc))plan(name);
  function reserve(length){
   total+=length;
   if(length>50*1024*1024||total>LIMIT)throw Error('The printable images exceed the document size limit.');
  }
  const streams=[];
  for(const [name,file]of entries){
   signal?.throwIfAborted();
   let value=doc.assets[name];
   const convert=compresses(name)?compressImage:cleanImage;
   let converted;
   if(convert){
    // Write each converted picture before decoding another original, keeping
    // the original name for layout, drawing metadata and repeated references.
    // Nothing back means the original is already the better file.
    converted=await convert(conversionInput(value,signal),mime(name),sourceDimensions(value,name),name);
    if(converted)value=converted.data;
    signal?.throwIfAborted();
   }
   if(!converted&&isPrintSource(value)){reserve(value.bytes);streams.push([value,file]);continue;}
   const write=async bytes=>{reserve(bytes.length);await filesystem.writeFile(file,bytes,{flag:'wx',signal});};
   if(isRawAsset(value))await storage.withRawAssetBytes(value,write);
   else if(ArrayBuffer.isView(value))await write(Buffer.from(value.buffer,value.byteOffset,value.byteLength));
   else if(typeof value==='string')await write(Buffer.from(value,'base64'));
   else throw Error('Invalid printable image.');
  }
  // The archive checks the entry's identity and CRC as it streams. Never
  // queue a document's worth of originals, or remove a folder during a write.
  for(let at=0;at<streams.length;at+=4){
   signal?.throwIfAborted();
   const batch=streams.slice(at,at+4).map(async([value,file])=>{
    const source=require('../archive/lazy-assets.cjs').stream(value,{signal});
    await filesystem.writeFile(file,source,{flag:'wx',signal});
   });
   const failure=(await Promise.allSettled(batch)).find(result=>result.status==='rejected');
   if(failure)throw failure.reason;
  }
  return{folder,file:path.join(folder,'document.html'),url:name=>{const value=urls.get(name);if(!value)throw Error('A printable image is missing.');return value},release,bytes:total,markup};
 }catch(error){try{await release();}catch(cleanupError){const failure=new AggregateError([error,cleanupError],'Printable images could not be staged or removed.');Object.defineProperty(failure,'printFilesCleanup',{value:{release,bytes:total}});throw failure;}throw error}
}
function withPrintFiles(doc,run,options){return track((async()=>{const files=await createPrintFiles(doc,options);try{return await run(files)}finally{await files.release()}})());}
module.exports={createPrintFiles,withPrintFiles,referencedImages,drainPrintFiles,conversionInput,sourceDimensions};
