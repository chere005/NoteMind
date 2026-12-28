'use strict';
// A copy of a PDF with its marks drawn in, made off the main thread: a long PDF would hold every window meanwhile.
const {parentPort,workerData,isMainThread,Worker}=require('node:worker_threads');
async function flatten({source,sourceHash,pages}){
 const pdfLib=require('pdf-lib'),{annotatePDF}=require('./pdf-reference-export.cjs');
 // One load serves both the page count and the export; a PDF that does not load says why there.
 const loaded=await pdfLib.PDFDocument.load(source,{updateMetadata:false}).then(document=>({document}),error=>({error})),load=async()=>{if(loaded.error)throw loaded.error;return loaded.document;};
 const pageCount=loaded.document?.getPageCount()??Math.max(1,...Object.keys(pages).map(Number));
 return (await annotatePDF(source,{format:'notemind-pdf-ink',version:1,sourceHash,pageCount,pages},{pdfLib:{PDFDocument:{load}}})).bytes;
}
// `source`: the PDF's bytes, `pages`: {number -> committed strokes}. Resolves to the bytes of the copy.
function flattenPDF({source,sourceHash,pages}){
 return new Promise((resolve,reject)=>{
  const bytes=Uint8Array.from(source),worker=new Worker(__filename,{workerData:{flattenPDF:{source:bytes,sourceHash,pages}},transferList:[bytes.buffer]});let done=false;
  const end=(settle,value)=>{if(done)return;done=true;worker.terminate().catch(()=>{});settle(value);};
  worker.on('message',({value,error})=>error?end(reject,Error(error)):end(resolve,Buffer.from(value.buffer,value.byteOffset,value.byteLength)));
  worker.on('error',error=>end(reject,error));worker.on('exit',code=>end(reject,Error('The PDF could not be written (exit '+code+').')));
 });
}
if(!isMainThread&&workerData?.flattenPDF)flatten(workerData.flattenPDF).then(bytes=>{const value=Uint8Array.from(bytes);parentPort.postMessage({value},[value.buffer]);},error=>parentPort.postMessage({error:error?.message||String(error)}));
module.exports={flattenPDF};
