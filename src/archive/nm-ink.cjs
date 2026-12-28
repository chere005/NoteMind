'use strict';
// Conversions between NoteMind's in-memory ink (graphics sheets: the version 1 sidecars) and stroke database rows
// (docs/NM-FORMAT-v2.md sections 5 and 6, steps 4 and 5). Points are copied bit for bit; nothing is rounded.
const {createHash,randomUUID}=require('node:crypto');
const graphics=require('../shared/graphics-pane.js');
const {INK_ID}=require('./strokes-db.cjs');
const HASH=/^[a-f0-9]{64}$/;
const MIME_EXT={'image/png':'png','image/jpeg':'jpg','image/webp':'webp','image/gif':'gif','image/bmp':'bmp','image/avif':'avif','image/svg+xml':'svg'};
const EXT_MIME=Object.fromEntries(Object.entries(MIME_EXT).map(([mime,ext])=>[ext,mime]));
const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
const validInkId=value=>typeof value==='string'&&INK_ID.test(value);
const newInkId=()=>randomUUID();
function paperObject(paper){
 if(paper===undefined||paper===null)return {};
 if(typeof paper==='string'){try{const value=JSON.parse(paper);if(value&&typeof value==='object'&&!Array.isArray(value))return value;}catch{}return {};}
 return typeof paper==='object'&&!Array.isArray(paper)?paper:{};
}
// "data:image/png;base64,AAAA" -> {mime,bytes,ext}; null when it is not an allowed backdrop.
function decodeBackdrop(url){
 const match=/^data:(image\/(?:png|jpeg|webp|gif|bmp|avif|svg\+xml));base64,([a-z0-9+/=\r\n]+)$/i.exec(url||'');
 if(!match)return null;const mime=match[1].toLowerCase();return {mime,ext:MIME_EXT[mime],bytes:Buffer.from(match[2],'base64')};
}
const backdropUrl=(name,bytes)=>{const ext=String(name).split('.').pop().toLowerCase();return 'data:'+(EXT_MIME[ext]||'image/png')+';base64,'+Buffer.from(bytes).toString('base64');};
// A graphics sheet {name,aspect,paper,backdrop,extent,strokes} -> a pane drawing (the contents of one strokes/<ink-id>.sqlite). `backdrops` collects {name->bytes} for img/.
function sheetToPane(sheet,{backdrops}={}){
 let backdrop=null;
 if(sheet.backdrop){
  const decoded=decodeBackdrop(sheet.backdrop);
  if(!decoded)throw Error('Invalid graphics background.');
  const digest=sha256(decoded.bytes);backdrop='img/backdrop-'+digest.slice(0,16)+'.'+decoded.ext;
  if(backdrops)backdrops.set(backdrop,decoded.bytes);
 }
 return {kind:'pane',name:sheet.name||'Drawing',pages:[{page:0,aspect:sheet.aspect,extent:sheet.extent||undefined,paper:paperObject(sheet.paper),backdrop,strokes:sheet.strokes.map(toRow)}]};
}
const toRow=stroke=>({colorHex:stroke.colorHex,width:stroke.width,points:stroke.points,...(stroke.pressures?{pressures:stroke.pressures}:{}),...(stroke.tool!==undefined?{tool:stroke.tool}:{})});
// Reverse: the database page -> a graphics sheet (the in-memory ink the editor reads). `backdropBytes(name)` supplies the image.
function paneToSheet(drawing,{backdropBytes}={}){
 const page=drawing.pages.find(item=>item.page===0);
 if(!page)return null;
 const paper=JSON.parse(page.paper||'{}');
 // '{}' in the file means the drawing has no paper of its own; the editor's word for that is a missing paper, and it refuses an empty one.
 const sheet={name:drawing.name||'Drawing',aspect:page.aspect,...(Object.keys(paper).length?{paper}:{}),backdrop:null,strokes:page.strokes.filter(stroke=>!stroke.unknown).map(stroke=>({colorHex:stroke.colorHex,width:stroke.width,points:stroke.points,...(stroke.pressures?{pressures:stroke.pressures}:{})}))};
 if(page.extent)sheet.extent=page.extent;
 if(page.backdrop){const bytes=backdropBytes?.(page.backdrop);if(bytes)sheet.backdrop=backdropUrl(page.backdrop,bytes);}
 return sheet;
}
// PDF ink: one version 1 ink file per page ({paper:{pdfReference:{version,sourceHash,page,aspect}}}, sheet aspect 1)
// becomes one page of a `pdf` drawing. The true page aspect lives in the reference, never in the sheet's own aspect.
function pdfPageFromSheet(sheet,{sourceHash,page}){
 const reference=sheet.paper&&typeof sheet.paper==='object'?sheet.paper.pdfReference:paperObject(sheet.paper).pdfReference;
 if(!reference||reference.version!==1||reference.sourceHash!==sourceHash||reference.page!==page)throw Error('This ink belongs to another PDF page or is damaged.');
 if(!Number.isFinite(reference.aspect)||reference.aspect<=0||reference.aspect>1000000)throw Error('Invalid PDF page proportions.');
 const {pdfReference,...paper}=paperObject(sheet.paper);
 return {page,aspect:reference.aspect,extent:sheet.extent&&sheet.extent.x===0&&sheet.extent.y===0&&sheet.extent.width===1&&sheet.extent.height===1?undefined:sheet.extent||undefined,paper,backdrop:null,strokes:sheet.strokes.map(toRow)};
}
function pdfPageToSheet(drawing,page){
 const paper={kind:'blank',spacing:'medium',colour:'white',...JSON.parse(page.paper||'{}'),pdfReference:{version:1,sourceHash:drawing.sourceHash,page:page.page,aspect:page.aspect}};
 return {name:'PDF page '+page.page,aspect:1,strokes:page.strokes.filter(stroke=>!stroke.unknown).map(stroke=>({colorHex:stroke.colorHex,width:stroke.width,points:stroke.points,...(stroke.pressures?{pressures:stroke.pressures}:{})})),backdrop:null,extent:page.extent||{x:0,y:0,width:1,height:1},paper};
}
// Bytes of a synthesized sidecar. Binary NMGFX2 for everything: it is exact and the editor reads either form.
const sidecarBytes=sheet=>Buffer.from(graphics.encodeBytes(sheet));
const pdfInkAssetName=(id,page)=>'assets/pdf-ink-'+id.slice(0,16).replace(/[^\w-]/g,'')+'-'+page+'.json';
module.exports={validInkId,newInkId,sheetToPane,paneToSheet,pdfPageFromSheet,pdfPageToSheet,sidecarBytes,pdfInkAssetName,decodeBackdrop,backdropUrl,paperObject,sha256,HASH};
