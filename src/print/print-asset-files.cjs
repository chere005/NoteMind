const fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{pathToFileURL}=require('node:url');
const {mime}=require('../document/document-renderer.cjs'),{isRawAsset}=require('../document/document-asset-sessions.cjs');
const LIMIT=199*1024*1024;
const pendingWork=new Set(),failedCleanups=new Set();
function track(promise){pendingWork.add(promise);promise.finally(()=>pendingWork.delete(promise)).catch(()=>{});return promise;}
async function retryPrintCleanup(){const results=await Promise.allSettled([...failedCleanups].map(release=>release())),failures=results.filter(result=>result.status==='rejected').map(result=>result.reason);if(failures.length)throw new AggregateError(failures,'Printable image cleanup could not finish.');}
async function drainPrintFiles(){do{while(pendingWork.size)await Promise.allSettled([...pendingWork]);await retryPrintCleanup();}while(pendingWork.size||failedCleanups.size);}
function referencedImages(doc){return new Set(require('../word/word-markdown.cjs').appImageNames(doc));}
function createPrintFiles(doc,options){return track(createFiles(doc,options));}
async function createFiles(doc,{storage=require('../archive/archive-codec.cjs'),filesystem=fs,tempRoot=os.tmpdir()}={}){
 await retryPrintCleanup();
 const folder=await filesystem.mkdtemp(path.join(tempRoot,'notemind-print-')),urls=new Map();let total=0,index=0,closed=false,closing;
 const release=()=>{if(closed)return Promise.resolve();if(closing)return closing;return closing=Promise.resolve().then(()=>filesystem.rm(folder,{recursive:true,force:true})).then(()=>{closed=true;failedCleanups.delete(release);},error=>{closing=null;failedCleanups.add(release);throw error;});};
 try{for(const name of referencedImages(doc)){const value=doc.assets[name],extension=({'image/png':'.png','image/jpeg':'.jpg','image/gif':'.gif','image/webp':'.webp','image/svg+xml':'.svg','image/bmp':'.bmp'})[mime(name)]||'.img',file=path.join(folder,String(++index)+extension);const write=async bytes=>{total+=bytes.length;if(bytes.length>50*1024*1024||total>LIMIT)throw Error('The printable images exceed the document size limit.');await filesystem.writeFile(file,bytes,{flag:'wx'})};if(isRawAsset(value))await storage.withRawAssetBytes(value,write);else if(ArrayBuffer.isView(value))await write(Buffer.from(value.buffer,value.byteOffset,value.byteLength));else if(typeof value==='string')await write(Buffer.from(value,'base64'));else throw Error('Invalid printable image.');urls.set(name,pathToFileURL(file).href)}return{folder,file:path.join(folder,'document.html'),url:name=>{const value=urls.get(name);if(!value)throw Error('A printable image is missing.');return value},release,bytes:total};}catch(error){try{await release();}catch(cleanupError){const failure=new AggregateError([error,cleanupError],'Printable images could not be staged or removed.');Object.defineProperty(failure,'printFilesCleanup',{value:{release,bytes:total}});throw failure;}throw error}
}
function withPrintFiles(doc,run,options){return track((async()=>{const files=await createPrintFiles(doc,options);try{return await run(files)}finally{await files.release()}})());}
module.exports={createPrintFiles,withPrintFiles,referencedImages,drainPrintFiles};
