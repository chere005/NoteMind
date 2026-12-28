'use strict';
// A PDF of a note with the marks of its pages drawn into it: the copy that keeps them where they cannot stay editable.
// `doc` holds the PDF and its ink files; `doc.meta.attachment` names the PDF and its `reference` (docs/NM-FORMAT-v2.md 4.6).
const {annotatePDF}=require('./pdf-reference-export.cjs'),codec=require('./pdf-ink-codec.cjs');
async function annotatedAttachment(doc,{storage,signal}={}){
 const {asset,reference}=doc?.meta?.attachment||{},has=name=>typeof name==='string'&&Object.hasOwn(doc.assets||{},name);
 if(!has(asset)||!/\.pdf$/i.test(asset)||!reference||!/^[a-f0-9]{64}$/.test(reference.sourceHash||''))throw Error('Invalid PDF attachment.');
 const read=value=>typeof value==='string'?Promise.resolve(Buffer.from(value,'base64')):storage.withRawAssetBytes(value,bytes=>Buffer.from(bytes)),pages=new Map();
 for(const [number,page] of Object.entries(reference.pages||{})){
  if(!page)continue;if(!has(page.asset))throw Error('The marks on page '+number+' could not be read.');
  const ink=await codec.decodeAsync(await read(doc.assets[page.asset]));
  if(ink.sourceHash!==reference.sourceHash||ink.page!==Number(number))throw Error('The marks on page '+number+' belong to another PDF.');
  if(ink.strokes.length)pages.set(ink.page,ink.strokes);
 }
 const source=await read(doc.assets[asset]),count=(await require('pdf-lib').PDFDocument.load(source,{updateMetadata:false,ignoreEncryption:true})).getPageCount();
 for(const number of pages.keys())if(number>count)throw Error('The marks on page '+number+' belong to another PDF.');
 const {bytes}=await annotatePDF(source,{sourceHash:reference.sourceHash,pageCount:count},{signal,loadPage:async number=>pages.get(number)}),out=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 return {text:'',assets:{[asset]:storage?.hasRawAssetScope?.()?await storage.importRawAssetBytes(out):out.toString('base64')},meta:{}};
}
module.exports={annotatedAttachment};
