'use strict';
// The bridge between NoteMind's in-memory document and the version 2 file (docs/NM-FORMAT-v2.md).
// In memory a document stays {text, meta, assets}: every asset is named `assets/…`, a drawing is a picture with an adjacent
// `<picture>.json` sheet, and PDF ink is a set of ink-page assets named by meta.attachments[…].reference. In the file, pictures
// live in `img/`, other files in `assets/`, and all ink is rows of per-drawing stroke databases referenced by `ink=<id>`.
// planEncode (memory -> file) is also the version 1 -> version 2 conversion of section 6; readV2 is the reverse.
const fs=require('./nm-seal.cjs').fs,os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
const graphics=require('../shared/graphics-pane.js');
const ink=require('./nm-ink.cjs');
const db=require('./strokes-db.cjs');
const metadata=require('./markdown-metadata.cjs');
const lazy={get md(){return require('../document/document-renderer.cjs').md;},get files(){return require('./markdown-files.cjs');}};
const STROKES_DIR='strokes/',strokeEntryName=id=>STROKES_DIR+id+'.sqlite';
const strokeEntryId=name=>{const match=/^strokes\/([A-Za-z0-9_-]{1,64})\.sqlite$/.exec(name);return match?match[1]:null;};
const MEMORY_NAME=/^assets\/[\w./ -]+$/;
const swap=folder=>raw=>raw.replace(/^(\.\/)?(?:assets|img)\//,(_,dot)=>(dot||'')+folder+'/');
const lowerKey=name=>name.toLowerCase();
function pictureTargets(text){
 const found=new Set();
 for(const token of lazy.md.parse(String(text),{}))for(const child of token.children||[])if(child.type==='image')found.add(child.attrGet('src'));
 return found;
}
function tempFile(directory,suffix){return path.join(directory,'nm-'+randomUUID()+suffix);}
// Build one stroke database (no WAL, no free pages) and return its bytes.
function buildDatabase(drawing,{directory=os.tmpdir()}={}){
 const file=tempFile(directory,'.sqlite');
 try{const handle=db.createDatabase(file,{wal:false,drawing:{generator:'NoteMind',...drawing}});handle.close();return fs.readFileSync(file);}
 finally{for(const suffix of ['','-wal','-shm','-journal'])fs.rmSync(file+suffix,{force:true});}
}
// Open database bytes read-only (section 5.7). The temporary file is removed by the returned close().
function openBytes(bytes,{directory=os.tmpdir()}={}){
 const file=tempFile(directory,'.sqlite');fs.writeFileSync(file,bytes);
 try{const handle=db.openDatabase(file,{readOnly:true});return {handle,close(){handle.close({atRest:false});for(const suffix of ['','-wal','-shm','-journal'])fs.rmSync(file+suffix,{force:true});}};}
 catch(error){fs.rmSync(file,{force:true});throw error;}
}
// ---------- memory -> file ----------
// doc: {text, meta, assets}; readSidecar(name) -> Buffer for a sidecar/ink-page asset (or null). Throws if ink cannot be converted
// without loss: the caller leaves the original untouched (section 6).
// unchanged(name) says that a sidecar / ink-page asset is exactly what was read from the file: its database is then neither
// rebuilt nor written (the entry stays as it is), and the sidecar is not stored as an asset.
function planEncode(doc,{readSidecar,directory,unchanged=()=>false,deltaBase=()=>null}={}){
 const assetNames=Object.keys(doc.assets||{}),have=new Set(assetNames),meta=structuredClone(doc.meta||{});
 const databases=new Map(),deltas=new Map(),backdrops=new Map(),consumed=new Set(),usedIds=new Set(),problems=[];
 meta.graphicsPanes&&typeof meta.graphicsPanes==='object'||(meta.graphicsPanes={});
 // Drawings: a pane (a .drawing picture) or any picture with an adjacent sheet that reads as one.
 const keys=new Set(Object.keys(meta.graphicsPanes));
 for(const name of assetNames)if(name.endsWith('.json')&&have.has(name.slice(0,-5)))keys.add(name.slice(0,-5));
 for(const key of keys){
  const sidecar=key+'.json';if(!have.has(sidecar))continue;
  if(unchanged(sidecar)){consumed.add(sidecar);const kept=meta.graphicsPanes[key];if(kept&&typeof kept==='object')delete kept.strokes;continue;}
  const bytes=readSidecar(sidecar);if(!bytes)continue;
  let sheet;try{sheet=graphics.decode(bytes);}catch(error){if(meta.graphicsPanes[key])throw Error('The drawing '+key+' could not be converted: '+error.message);continue;}
  const pane=meta.graphicsPanes[key]&&typeof meta.graphicsPanes[key]==='object'?meta.graphicsPanes[key]:(meta.graphicsPanes[key]={version:1});
  let id=ink.validInkId(pane.ink)?pane.ink:ink.newInkId();while(usedIds.has(id))id=ink.newInkId();usedIds.add(id);pane.ink=id;delete pane.strokes;
  const paneDrawing=ink.sheetToPane(sheet,{backdrops}),base=deltaBase(id);
  // With a database already in the working folder only the changed strokes are written to it (applied by the caller after the plan succeeds).
  if(base)deltas.set(id,{file:base,pane:{generator:'NoteMind',...paneDrawing}});else databases.set(id,buildDatabase(paneDrawing,{directory}));consumed.add(sidecar);
 }
 // PDF ink pages (version 1 ink files named by the reference).
 for(const [key,info] of Object.entries(meta.attachments||{})){
  const reference=info&&info.reference;if(!reference||typeof reference!=='object')continue;
  const pageAssets=Object.values(reference.pages||{}).map(entry=>entry&&entry.asset);
  if(pageAssets.length&&ink.validInkId(reference.id)&&pageAssets.every(asset=>have.has(asset)&&unchanged(asset))){for(const asset of pageAssets)consumed.add(asset);continue;}
  if(!/^[a-f0-9]{64}$/i.test(reference.sourceHash||''))throw Error('The PDF ink reference for '+key+' has no valid source hash.');
  const sourceHash=reference.sourceHash.toLowerCase(),pages=[];let max=1;
  for(const [number,entry] of Object.entries(reference.pages||{})){
   const page=Number(number),asset=entry&&entry.asset;if(!Number.isInteger(page)||page<1||page>10000)throw Error('Invalid PDF ink page '+number+'.');
   max=Math.max(max,page);if(!have.has(asset)){problems.push('PDF ink page '+page+' of '+key+' has no stored ink.');continue;}
   const bytes=readSidecar(asset);if(!bytes)continue;
   let sheet;try{sheet=graphics.decode(bytes);}catch(error){throw Error('The PDF ink for '+key+' page '+page+' could not be read: '+error.message);}
   pages.push(ink.pdfPageFromSheet(sheet,{sourceHash:sheet.paper&&sheet.paper.pdfReference?.sourceHash||sourceHash,page}));consumed.add(asset);
  }
  const count=[info.pageCount,info.pages].find(value=>Number.isInteger(value)&&value>=max&&value<=10000)??max;
  let id=ink.validInkId(reference.id)?reference.id:ink.validInkId(info.inkId)?info.inkId:ink.newInkId();while(usedIds.has(id))id=ink.newInkId();usedIds.add(id);
  reference.id=id;
  databases.set(id,buildDatabase({kind:'pdf',name:key,sourceHash,pageCount:count,pages},{directory}));
 }
 // Folders (section 2.6): a picture goes to img/, any other file to assets/.
 const pictures=new Set([...pictureTargets(doc.text)].map(value=>value)),mapping={},archiveNames=new Map(),taken=new Set();
 const folderOf=name=>{const normalized=lazy.md.normalizeLink(name);return pictures.has(normalized)||pictures.has(name)?'img':'assets';};
 // The photo under a drawing is listed like any picture. Nothing links to it, so it is the drawing's own entry, not one more copy.
 const listed=JSON.stringify(meta),backdropOf=name=>{
  const match=/^assets\/(backdrop-[0-9a-f]{16})(?:-\d+)?(\.\w+)$/.exec(name),entry=match&&'img/'+match[1]+match[2],data=entry&&backdrops.get(entry),size=doc.assets[name]?.bytes;
  return data&&(size===undefined||size===data.length)&&!doc.text.includes(name)&&!listed.includes(name)?entry:null;
 };
 for(const name of assetNames){
  if(consumed.has(name))continue;
  if(!MEMORY_NAME.test(name))throw Error('Invalid asset name: '+name);
  const backdrop=backdropOf(name);if(backdrop){archiveNames.set(name,backdrop);continue;}
  const folder=folderOf(name);let target=folder+'/'+name.slice('assets/'.length);
  if(taken.has(lowerKey(target))){const ext=path.posix.extname(target),stem=target.slice(0,target.length-ext.length);let n=2;while(taken.has(lowerKey(stem+'-'+n+ext)))n++;target=stem+'-'+n+ext;}
  taken.add(lowerKey(target));archiveNames.set(name,target);
  if(target!==name)mapping[name]=target.startsWith('img/')&&target===folder+'/'+name.slice('assets/'.length)?swap('img'):target;
 }
 for(const [name] of backdrops)taken.add(lowerKey(name));
 const textMapping={},metaMapping={};
 for(const [name,target] of archiveNames)if(target!==name){metaMapping[name]=target;textMapping[name]=target===('img/'+name.slice(7))?swap('img'):target;}
 const text=Object.keys(textMapping).length?lazy.files.rewriteAll(doc.text,textMapping):doc.text;
 const remapped=lazy.files.remapMeta(meta,metaMapping);
 for(const key of ['graphicsPanes'])if(!Object.keys(remapped[key]||{}).length)delete remapped[key];
 const entryNames=[...new Set([...archiveNames.values(),...backdrops.keys()])];
 const fileText=metadata.serialize(text,remapped,{assetNames:entryNames,v2:true}).text;
 return {text:fileText,names:archiveNames,consumed,databases,deltas,backdrops,problems,meta:remapped};
}
// ---------- file -> memory ----------
// text: document.md; entries: archive asset entry names (img/, assets/); databases: Map(ink id -> bytes) lazily via getDatabase(id).
// Returns {text, meta, id, names (archive->memory), sidecars: Map(memory name -> Buffer), consumedEntries: Set(archive names), problems}.
function readV2({text,entryNames,getDatabase,readEntry,legacy,directory}){
 const present=new Set(entryNames),names=new Map(),used=new Set();
 for(const name of entryNames)if(name.startsWith('assets/'))used.add(name);
 for(const name of entryNames){
  if(name.startsWith('assets/')){names.set(name,name);continue;}
  let target='assets/'+name.slice(4);if(used.has(target)){const ext=path.posix.extname(target),stem=target.slice(0,target.length-ext.length);let n=2;while(used.has(stem+'-'+n+ext))n++;target=stem+'-'+n+ext;}
  used.add(target);names.set(name,target);
 }
 const parsed=metadata.read(text,{},{assetNames:entryNames,legacy});
 const mapping={},metaMapping={};
 for(const [from,to] of names)if(from!==to){metaMapping[from]=to;mapping[from]=from.startsWith('img/')&&to==='assets/'+from.slice(4)?swap('assets'):to;}
 const body=Object.keys(mapping).length?lazy.files.rewriteAll(parsed.text,mapping):parsed.text;
 const meta=Object.keys(metaMapping).length?lazy.files.remapMeta(parsed.meta,metaMapping):parsed.meta;
 const sidecars=new Map(),consumedEntries=new Set(),problems=[];
 const open=id=>{const bytes=getDatabase(id);if(!bytes)return null;try{return openBytes(bytes,{directory});}catch(error){problems.push({id,reason:error.message});return null;}};
 for(const pane of Object.values(meta.graphicsPanes||{}))if(pane&&typeof pane==='object')delete pane.strokes;   // a version 1 strokes= value is read and ignored
 for(const [key,pane] of Object.entries(meta.graphicsPanes||{})){
  if(!pane||!ink.validInkId(pane.ink))continue;
  const source=open(pane.ink);if(!source)continue;
  try{
   const drawing=source.handle.readDrawing();
   if(!drawing||drawing.unreadable||drawing.kind!=='pane'){if(drawing?.unreadable)problems.push({id:pane.ink,reason:drawing.unreadable});continue;}
   if(drawing.unknownFormat){problems.push({id:pane.ink,reason:'This drawing has strokes this version cannot edit.'});continue;}
   // NoteMind up to 3.3.0 could move a backdrop to assets/ when the text was saved; its name holds its digest, so it is the same picture.
   const sheet=ink.paneToSheet(drawing,{backdropBytes:name=>{const held=present.has(name)?name:name.replace(/^img\//,'assets/'),bytes=present.has(held)?readEntry(held):null;if(bytes)consumedEntries.add(held);return bytes;}});
   if(sheet)sidecars.set(key+'.json',ink.sidecarBytes(sheet));
  }finally{source.close();}
 }
 for(const [key,info] of Object.entries(meta.attachments||{})){
  const id=info&&(info.inkId||info.reference?.id);if(!ink.validInkId(id)||info.reference?.pages)continue;
  const source=open(id);if(!source)continue;
  try{
   const drawing=source.handle.readDrawing();
   if(!drawing||drawing.unreadable||drawing.kind!=='pdf'){if(drawing?.unreadable)problems.push({id,reason:drawing.unreadable});continue;}
   const pages={};
   for(const page of drawing.pages){
    if(page.strokes.some(stroke=>stroke.unknown))continue;
    const bytes=ink.sidecarBytes(ink.pdfPageToSheet(drawing,page)),asset=ink.pdfInkAssetName(id,page.page);
    sidecars.set(asset,bytes);pages[page.page]={asset,revision:ink.sha256(bytes)};
   }
   info.reference={version:1,id,sourceHash:drawing.sourceHash,pages};
  }finally{source.close();}
 }
 return {text:body,meta,id:parsed.id,names,sidecars,consumedEntries,problems};
}
module.exports={planEncode,readV2,buildDatabase,openBytes,strokeEntryName,strokeEntryId,STROKES_DIR,pictureTargets,swap};
