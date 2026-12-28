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
// For a file that holds ink already:
//   unchanged(name,id)  the sidecar / ink-page asset is exactly what the database `id` holds. That database is left as it is.
//   deltaBase(id)       that database as a file, to change in place: only what differs is written (applied by the caller).
//   served(id)          the PDF pages the document was given from it. One of these the document no longer names was removed.
//   longest             how long an entry name may be (a note of a project has less room)
//   occupied            ids whose database may not be changed (damaged, or of a newer version): new strokes get a database of their own.
// `unread`: drawings and PDFs whose database is named but whose strokes are not in the document. The caller sees that it goes along.
const inkOf=info=>ink.validInkId(info?.reference?.id)?info.reference.id:ink.validInkId(info?.inkId)?info.inkId:null;
const inkPages=(key,info)=>Object.entries(info?.reference?.pages||{}).map(([number,entry])=>{const page=Number(number);if(!Number.isInteger(page)||page<1||page>10000)throw Error('Invalid PDF ink page '+number+' of '+key+'.');return {page,asset:entry&&entry.asset};});
// Whether the ink of one PDF is what its database holds: every page as it was given, and none of those gone.
function inkKept(key,info,{have,unchanged,served}){
 const id=inkOf(info),pages=inkPages(key,info),listed=new Set(pages.map(page=>page.page));
 return !!pages.length&&ink.validInkId(info.reference.id)&&pages.every(page=>have(page.asset)&&unchanged(page.asset,id))&&[...served(id)].every(page=>listed.has(page));
}
// What the note knows of a file that its text has no place for (a PDF linked by reference, a file or drawing nothing links to) goes into the
// manifest, by entry name (section 2.3): the ink above all, the title, the pane, the width. null: nothing.
const UNPLACED_BYTES=48*1024,isObject=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
function unplacedOf(cache,text,entryNames){
 const present=new Set(entryNames),out={},put=(kind,key,value)=>{(out[kind]||={})[key]=value;};
 for(const [key,info] of Object.entries(cache.attachments||{})){
  if(!present.has(key)||!isObject(info))continue;
  const id=inkOf(info),value={};
  if(id&&!text.includes(id))value.ink=id;
  if(typeof info.title==='string'&&info.title&&info.title!==key.split('/').pop())value.title=info.title;
  if(info.thumbnail!==key+'.preview.png'&&present.has(info.thumbnail))value.thumbnail=info.thumbnail;
  if(Object.keys(value).length||/\.pdf$/i.test(key)&&typeof info.title==='string')put('attachments',key,value);
 }
 for(const [key,pane] of Object.entries(cache.graphicsPanes||{}))if(present.has(key)&&isObject(pane)){const {strokes:_strokes,...rest}=pane;put('drawings',key,rest);}
 for(const [key,width] of Object.entries(cache.imageWidths||{}))if(present.has(key))put('widths',key,width);
 if(!Object.keys(out).length)return null;
 if(Buffer.byteLength(JSON.stringify(out))>UNPLACED_BYTES)throw Error('This note has too many files that its text does not link to, so nothing was saved. Link to them or remove some.');
 return out;
}
function planEncode(doc,{readSidecar,directory,unchanged=()=>false,served=()=>[],deltaBase=()=>null,occupied=new Set(),longest=255}={}){
 const assetNames=Object.keys(doc.assets||{}),have=new Set(assetNames),meta=structuredClone(doc.meta||{});
 const databases=new Map(),deltas=new Map(),backdrops=new Map(),consumed=new Map(),used=new Set(),unread=[],inks=new Map(),pdfInks=new Map(),problems=[];
 const claim=(...wanted)=>{const id=wanted.find(value=>ink.validInkId(value)&&!used.has(value)&&!occupied.has(value))||ink.newInkId();used.add(id);return id;};
 const need=(name,what)=>{const bytes=readSidecar(name);if(!bytes)throw Error('The ink of '+what+' could not be read, so nothing was saved.');return bytes;};
 meta.graphicsPanes&&typeof meta.graphicsPanes==='object'||(meta.graphicsPanes={});
 // Drawings: a pane (a .drawing picture) or any picture with an adjacent sheet that reads as one.
 const keys=new Set(Object.keys(meta.graphicsPanes)),changed=[],attachments=[];
 for(const name of assetNames)if(name.endsWith('.json')&&have.has(name.slice(0,-5)))keys.add(name.slice(0,-5));
 // What stays as it is keeps its database to itself, so it is settled before anything new gets one.
 for(const key of keys){
  const sidecar=key+'.json',held=meta.graphicsPanes[key],pane=held&&typeof held==='object'?held:null;
  if(!have.has(sidecar)){if(ink.validInkId(pane?.ink)&&(have.has(key)||doc.text.includes(key))){used.add(pane.ink);unread.push({id:pane.ink,key,present:have.has(key)});}continue;}
  if(pane&&unchanged(sidecar,pane.ink)&&!used.has(pane.ink)){consumed.set(sidecar,{id:pane.ink});used.add(pane.ink);delete pane.strokes;}else changed.push(key);
 }
 for(const [key,info] of Object.entries(meta.attachments||{})){
  const reference=info&&info.reference,id=inkOf(info);
  if(!reference||typeof reference!=='object'){if(id){used.add(id);unread.push({id,key,present:have.has(key),pdf:true});}continue;}
  if(!used.has(id)&&inkKept(key,info,{have:name=>have.has(name),unchanged,served})){used.add(id);for(const {page,asset} of inkPages(key,info))consumed.set(asset,{id,page});}else attachments.push([key,info]);
 }
 for(const key of changed){
  const sidecar=key+'.json',held=meta.graphicsPanes[key],bytes=held?need(sidecar,'the drawing '+key):readSidecar(sidecar);if(!bytes)continue;
  let sheet;try{sheet=graphics.decode(bytes);}catch(error){if(held)throw Error('The drawing '+key+' could not be converted: '+error.message);continue;}
  const pane=held&&typeof held==='object'?held:(meta.graphicsPanes[key]={version:1}),id=claim(pane.ink);pane.ink=id;delete pane.strokes;inks.set(key,id);
  const drawing=ink.sheetToPane(sheet,{backdrops}),file=deltaBase(id);
  if(file)deltas.set(id,{file,pane:{generator:'NoteMind',...drawing}});else databases.set(id,buildDatabase(drawing,{directory}));consumed.set(sidecar,{id});
 }
 // PDF ink pages (version 1 ink files named by the reference). A database is one PDF's whole ink: it is changed page by page, or made of every page.
 for(const [key,info] of attachments){
  const reference=info.reference,pages=inkPages(key,info),listed=new Set(pages.map(page=>page.page)),max=Math.max(1,...listed);
  if(!/^[a-f0-9]{64}$/i.test(reference.sourceHash||''))throw Error('The PDF ink reference for '+key+' has no valid source hash.');
  const sourceHash=reference.sourceHash.toLowerCase(),before=inkOf(info),id=claim(reference.id,info.inkId),file=id===before?deltaBase(id):null,put=[],keep=[],absent=[];
  for(const {page,asset} of pages){
   if(!have.has(asset)){absent.push(page);continue;}
   consumed.set(asset,{id,page});if(file&&unchanged(asset,id)){keep.push(page);continue;}
   const bytes=need(asset,key+' page '+page);let sheet;try{sheet=graphics.decode(bytes);}catch(error){throw Error('The PDF ink for '+key+' page '+page+' could not be read: '+error.message);}
   put.push(ink.pdfPageFromSheet(sheet,{sourceHash:sheet.paper&&sheet.paper.pdfReference?.sourceHash||sourceHash,page}));
  }
  const pageCount=[info.pageCount,info.pages].find(value=>Number.isInteger(value)&&value>=max&&value<=10000)??max;
  reference.id=id;pdfInks.set(key,id);
  if(file)deltas.set(id,{file,pdf:{name:key,sourceHash,pageCount,put,keep,absent,drop:[...served(id)].filter(page=>!listed.has(page)),generator:'NoteMind'}});
  else{for(const page of absent)problems.push('PDF ink page '+page+' of '+key+' has no stored ink.');databases.set(id,buildDatabase({kind:'pdf',name:key,sourceHash,pageCount,pages:put},{directory}));}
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
  // An entry name holds only so much (section 2.5): a longer one is cut, with a number when that name is taken.
  if(target.length>longest||taken.has(lowerKey(target))){const last=path.posix.extname(target),ext=last.length>20?'':last,stem=target.slice(0,target.length-ext.length),cut=end=>stem.slice(0,longest-ext.length-end.length)+end+ext;let next=cut('');for(let n=2;taken.has(lowerKey(next));n++)next=cut('-'+n);target=next;}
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
 const {text:fileText,cache}=metadata.serialize(text,remapped,{assetNames:entryNames,v2:true});
 return {text:fileText,unplaced:unplacedOf(cache,fileText,entryNames),names:archiveNames,consumed,databases,deltas,backdrops,problems,meta:remapped,unread,inks,pdfInks};
}
// ---------- file -> memory ----------
// What the text says of a file goes first; the manifest has the rest.
function place({meta},{unplaced,present}){
 if(!isObject(unplaced))return;
 const each=(kind,use)=>{for(const [key,value] of Object.entries(isObject(unplaced[kind])?unplaced[kind]:{}))if(present.has(key))use(key,value);};
 each('attachments',(key,value)=>{
  if(!isObject(value))return;
  const info=(meta.attachments||={})[key]||={};
  info.title||=typeof value.title==='string'?value.title:key.split('/').pop();if(!info.inkId&&!info.reference&&ink.validInkId(value.ink))info.inkId=value.ink;if(!info.thumbnail&&present.has(value.thumbnail))info.thumbnail=value.thumbnail;
 });
 each('drawings',(key,value)=>{if(isObject(value)&&!meta.graphicsPanes?.[key])(meta.graphicsPanes||={})[key]=structuredClone(value);});
 each('widths',(key,value)=>{if(metadata.imageWidth(value)&&meta.imageWidths?.[key]===undefined)(meta.imageWidths||={})[key]=value;});
}
// Earlier versions kept the ink of a PDF without an inline link in the file and forgot whose it was. The database names the PDF by its hash:
// it goes back to the one PDF that has it, unless a later version has said what that PDF has.
function adoptInk({meta,links},{unplaced,entryNames,inkIds,getDatabase,readEntry,directory}){
 const attachments=meta.attachments||{},free=entryNames.filter(name=>/\.pdf$/i.test(name)&&!links?.[name]&&!inkOf(attachments[name])&&!unplaced?.attachments?.[name]);if(!free.length)return;
 const named=new Set([...Object.values(meta.graphicsPanes||{}).map(pane=>pane?.ink),...Object.values(attachments).map(inkOf)]),left=new Map();
 for(const id of inkIds){
  if(named.has(id))continue;const bytes=getDatabase(id);if(!bytes)continue;let source;try{source=openBytes(bytes,{directory});}catch{continue;}
  try{const drawing=source.handle.readDrawing();if(drawing?.kind==='pdf'&&!drawing.unreadable&&drawing.pages.some(page=>page.strokes.length))left.set(drawing.sourceHash,[...left.get(drawing.sourceHash)||[],id]);}finally{source.close();}
 }
 if(!left.size)return;
 const owners=new Map();for(const name of free){const bytes=readEntry(name);if(!bytes)continue;const hash=ink.sha256(bytes);owners.set(hash,[...owners.get(hash)||[],name]);}
 for(const [hash,ids] of left){const pdfs=owners.get(hash);if(ids.length===1&&pdfs?.length===1)((meta.attachments||={})[pdfs[0]]||={}).inkId=ids[0];}
}
// text: document.md; entries: archive asset entry names (img/, assets/); databases: Map(ink id -> bytes) lazily via getDatabase(id).
// Returns {text, meta, id, names (archive->memory), sidecars: Map(memory name -> Buffer), consumedEntries: Set(archive names), problems,
// stored: Map(sidecar name -> {id,page} of the database it comes from), dangling: ids named without a database, loose: Map(ink-page asset
// that a file has beside its database -> entry)}. A problem is {id,key,page?,reason}: ink that is in the file and is not shown.
// `unplaced`: that member of the manifest. `inkIds`: every database of the file.
function readV2({text,entryNames,getDatabase,readEntry,legacy,directory,unplaced=null,inkIds=[]}){
 const present=new Set(entryNames),names=new Map(),used=new Set();
 for(const name of entryNames)if(name.startsWith('assets/'))used.add(name);
 for(const name of entryNames){
  if(name.startsWith('assets/')){names.set(name,name);continue;}
  let target='assets/'+name.slice(4);if(used.has(target)){const ext=path.posix.extname(target),stem=target.slice(0,target.length-ext.length);let n=2;while(used.has(stem+'-'+n+ext))n++;target=stem+'-'+n+ext;}
  used.add(target);names.set(name,target);
 }
 const parsed=metadata.read(text,{},{assetNames:entryNames,legacy});
 place(parsed,{unplaced,present});if(inkIds.length)adoptInk(parsed,{unplaced,entryNames,inkIds,getDatabase,readEntry,directory});
 const mapping={},metaMapping={};
 for(const [from,to] of names)if(from!==to){metaMapping[from]=to;mapping[from]=from.startsWith('img/')&&to==='assets/'+from.slice(4)?swap('assets'):to;}
 const body=Object.keys(mapping).length?lazy.files.rewriteAll(parsed.text,mapping):parsed.text;
 const meta=Object.keys(metaMapping).length?lazy.files.remapMeta(parsed.meta,metaMapping):parsed.meta;
 const listed=new Set(names.values());for(const [key,info] of Object.entries(meta.attachments||{}))if(info&&!info.thumbnail&&listed.has(key+'.preview.png'))info.thumbnail=key+'.preview.png';
 const sidecars=new Map(),stored=new Map(),dangling=new Set(),loose=new Map(),consumedEntries=new Set(),problems=[];
 const open=(id,key)=>{const bytes=getDatabase(id);if(!bytes){dangling.add(id);return null;}try{return openBytes(bytes,{directory});}catch(error){problems.push({id,key,reason:error.message});return null;}};
 const free=name=>{let next=name;for(let n=2;used.has(next)||sidecars.has(next);n++)next=name.replace(/(\.json)$/,'-'+n+'$1');return next;};
 for(const pane of Object.values(meta.graphicsPanes||{}))if(pane&&typeof pane==='object')delete pane.strokes;   // a version 1 strokes= value is read and ignored
 for(const [key,pane] of Object.entries(meta.graphicsPanes||{})){
  if(!pane||!ink.validInkId(pane.ink))continue;
  const source=open(pane.ink,key);if(!source)continue;
  try{
   const drawing=source.handle.readDrawing();
   if(!drawing||drawing.unreadable||drawing.kind!=='pane'){problems.push({id:pane.ink,key,reason:drawing?.unreadable||'This is not the ink of a drawing.'});continue;}
   if(drawing.unknownFormat){problems.push({id:pane.ink,key,reason:'It has strokes of a newer NoteMind.'});continue;}
   // NoteMind up to 3.3.0 could move a backdrop to assets/ when the text was saved; its name holds its digest, so it is the same picture.
   const sheet=ink.paneToSheet(drawing,{backdropBytes:name=>{const held=present.has(name)?name:name.replace(/^img\//,'assets/'),bytes=present.has(held)?readEntry(held):null;if(bytes)consumedEntries.add(held);return bytes;}});
   if(sheet){sidecars.set(key+'.json',ink.sidecarBytes(sheet));stored.set(key+'.json',{id:pane.ink});}
  }finally{source.close();}
 }
 const inked=[];
 for(const [key,info] of Object.entries(meta.attachments||{})){
  const id=info&&(info.inkId||info.reference?.id);if(!ink.validInkId(id)||info.reference?.pages)continue;
  const source=open(id,key);if(!source)continue;
  try{
   const drawing=source.handle.readDrawing();
   if(!drawing||drawing.unreadable||drawing.kind!=='pdf'){problems.push({id,key,reason:drawing?.unreadable||'This is not the ink of a PDF.'});continue;}
   const pages={};
   for(const page of drawing.pages){
    if(page.strokes.some(stroke=>stroke.unknown)){problems.push({id,key,page:page.page,reason:'It has strokes of a newer NoteMind.'});continue;}
    const bytes=ink.sidecarBytes(ink.pdfPageToSheet(drawing,page)),asset=free(ink.pdfInkAssetName(id,page.page));
    sidecars.set(asset,bytes);stored.set(asset,{id,page:page.page});pages[page.page]={asset,revision:ink.sha256(bytes)};
   }
   info.reference={version:1,id,sourceHash:drawing.sourceHash,pages};inked.push({info,pages,held:new Set(drawing.pages.map(page=>page.page))});
  }finally{source.close();}
 }
 // Earlier versions could leave the pages of a PDF that had not changed beside a database that lacked them. Each names its PDF and page, so it
 // is shown again where it belongs; the next save puts it into the database. A page the database has, or two PDFs could have, stays as it is.
 if(inked.length)for(const [entry,name] of names){
  if(!/^assets\/pdf-ink-[\w-]+\.json$/.test(entry)||text.includes(entry)||meta.attachments[name])continue;
  let sheet;try{sheet=graphics.decode(readEntry(entry));}catch{continue;}
  const at=sheet.paper?.pdfReference,owners=inked.filter(item=>item.info.reference.sourceHash===at?.sourceHash);
  if(at?.version!==1||owners.length!==1||!Number.isInteger(at.page)||at.page<1||at.page>10000||owners[0].held.has(at.page))continue;
  const bytes=readEntry(entry);owners[0].held.add(at.page);owners[0].pages[at.page]={asset:name,revision:ink.sha256(bytes)};sidecars.set(name,bytes);loose.set(name,entry);
 }
 return {text:body,meta,id:parsed.id,names,sidecars,consumedEntries,problems,stored,dangling,loose};
}
module.exports={planEncode,readV2,inkOf,inkKept,buildDatabase,openBytes,strokeEntryName,strokeEntryId,STROKES_DIR,pictureTargets,swap};
