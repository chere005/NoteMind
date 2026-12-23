// Options previews reserve the full layout but load pixels only for the selected page.
const {printHtml}=require('../main/documents.cjs'),{mime,imageDimensions}=require('../document/document-renderer.cjs'),{create}=require('../renderer/image-previews.js');
const {isRawAsset,isPrintSource}=require('../document/document-asset-sessions.cjs'),{base64}=require('../document/document-worker-bytes.cjs');
const {conversionInput,sourceDimensions}=require('./print-asset-files.cjs');
const TEXT_LIMIT=256*1024;
const privateImage=data=>isRawAsset(data)||isPrintSource(data);
function html(doc,{dimensions=new Map(),unknown}={}){
 const previews=create({lazy:true}),truncated=doc.text.length>TEXT_LIMIT;
 const size=(name,data,type)=>{
  if(!privateImage(data))return previews.size(name,data,type);
  const box=dimensions.get(name);
  if(!box)unknown?.set(name,data);
  return box;
 };
 const url=(name,data,type)=>{
  if(!privateImage(data))return previews.url(name,data,type);
  const box=dimensions.get(name);
  return 'data:image/svg+xml;charset=utf-8,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="'+(box?.width||1)+'" height="'+(box?.height||1)+'"/>');
 };
 try{return printHtml({...doc,text:truncated?doc.text.slice(0,TEXT_LIMIT):doc.text},{preview:true,truncated,imageUrl:url,imageSize:size});}
 finally{previews.clear();}
}
// Most notes already know their picture sizes from opening or scrolling. Only
// probe unresolved pictures actually emitted by the bounded preview, including
// reference links and attachment thumbnails, never the rest of the archive.
async function layout(doc,{storage,measure}={}){
 const dimensions=new Map(),unknown=new Map();
 for(const [name,value]of Object.entries(doc.assets||{})){
  const box=sourceDimensions(value,name);
  if(box)dimensions.set(name,box);
 }
 const markup=html(doc,{dimensions,unknown});
 if(!unknown.size)return markup;
 for(const [name,data]of unknown){
  const length=Math.min(data.bytes,65536);
  let header;
  if(isPrintSource(data)){
   const parts=[];
   for await(const part of require('../archive/lazy-assets.cjs').stream(data,{length}))parts.push(part);
   header=Buffer.concat(parts);
  }else header=length?await storage.readRawAsset(data,{length}):new Uint8Array();
  let box=imageDimensions(header);
  // A damaged picture has no size and no pixels. The pages are shown without it, and the export names it.
  if(!box)try{box=await measure(conversionInput(data),mime(name));}catch{}
  dimensions.set(name,box);
 }
 return html(doc,{dimensions});
}
async function images(doc,options,convert){
 const entries=Object.entries(doc.assets||{}).filter(([name])=>mime(name));
 // The dialog is approximately 320 CSS pixels wide. Bound the complete preview to four megapixels.
 const maxDimension=Math.max(16,Math.min(512,Math.floor(Math.sqrt(4*1024*1024/Math.max(1,entries.length))))),assets={};let bytes=0;
 for(const [name,data]of entries){
  let image;try{image=await convert(conversionInput(data),mime(name),!!options?.clean,maxDimension,sourceDimensions(data,name));}catch{continue;}
  const value=Buffer.isBuffer(image.data)?base64(image.data):image.data;
  bytes+=value.length;
  if(bytes>24*1024*1024)throw Error('This page contains too many pictures to preview. The full document can still be exported.');
  assets[name]=value;
 }
 return {...doc,assets};
}
module.exports={html,layout,images,TEXT_LIMIT};
