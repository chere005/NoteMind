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
// A copy of a stroke database with what is drawn now: whatever else it holds (pages, strokes and values of a newer version) stays in it.
// null: it cannot be changed. `pdf` and `pane` as for updatePdf and updateDatabase.
function copyDatabase(bytes,{pane,pdf},{directory=os.tmpdir()}={}){
 const file=tempFile(directory,'.sqlite');
 try{fs.writeFileSync(file,bytes,{mode:0o600});const done=pdf?db.updatePdf(file,pdf):db.updateDatabase(file,pane);return done&&{data:fs.readFileSync(file),missing:done.missing||[]};}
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
//   origin(id)          {data, pictures, own}: a database that is not to be changed in place, for the ink is in another file, or another drawing of
//                       this one keeps it (`own`). What is drawn goes into a copy of it.
//   longest             how long an entry name may be (a note of a project has less room)
//   occupied            ids whose database may not be changed (damaged, or of a newer version): new strokes get a database of their own.
// `unread`: drawings and PDFs whose database is named but whose strokes are not in the document. The caller sees that it goes along.
// `notShown` of a PDF, {ink, pages}: the database that holds ink this version cannot show, and the pages it is on (none given: all of it). It is
// there while the document is open, goes along with a copy of the PDF, and is not saved.
const inkOf=info=>ink.validInkId(info?.reference?.id)?info.reference.id:ink.validInkId(info?.inkId)?info.inkId:null;
const hiddenInk=info=>ink.validInkId(info?.notShown?.ink)?{id:info.notShown.ink,pages:Array.isArray(info.notShown.pages)?info.notShown.pages:null}:null;
// The ink of the PDFs of a document that is not shown, for whoever makes something from it: [{key,title,page}], `page` null for all of a PDF.
const inkNotShown=doc=>Object.entries(doc?.meta?.attachments||{}).flatMap(([key,info])=>{const hidden=hiddenInk(info);return hidden?(hidden.pages||[null]).map(page=>({key,title:info.title||key.split('/').pop(),page})):[];});
// Every database a document names, once for each drawing and PDF.
const inkNames=doc=>[...Object.values(doc.meta?.graphicsPanes||{}).map(pane=>pane?.ink),...Object.values(doc.meta?.attachments||{}).flatMap(info=>[inkOf(info),hiddenInk(info)?.id===inkOf(info)?null:hiddenInk(info)?.id])].filter(ink.validInkId);
const newerPage=(page,title)=>Object.assign(Error('Page '+page+' of "'+title+'" has ink of a newer NoteMind, so it cannot be changed here. Nothing was saved. Undo what was written on that page, or update NoteMind.'),{code:'NEWER_STROKES'});
const inkPages=(key,info)=>Object.entries(info?.reference?.pages||{}).map(([number,entry])=>{const page=Number(number);if(!Number.isInteger(page)||page<1||page>10000)throw Error('Invalid PDF ink page '+number+' of '+key+'.');return {page,asset:entry&&entry.asset};});
// Whether the ink of one PDF is what its database holds: every page as it was given.
function inkKept(key,info,{have,unchanged}){const id=inkOf(info),pages=inkPages(key,info);return !!pages.length&&ink.validInkId(info.reference.id)&&pages.every(page=>have(page.asset)&&unchanged(page.asset,id));}
// What the note knows of a file that its text has no place for (a PDF linked by reference, a file or drawing nothing links to) goes into the
// manifest, by entry name (section 2.3): the ink above all, the title, the pane, the width. null: nothing.
const UNPLACED_BYTES=60*1024,isObject=value=>!!value&&typeof value==='object'&&!Array.isArray(value);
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
 if(Buffer.byteLength(JSON.stringify(out))>UNPLACED_BYTES)throw Error('This note has too many files that its text does not link to, so nothing was saved. Remove the ones you do not need under Attachments, or link to them.');
 return out;
}
function planEncode(doc,{readSidecar,directory,unchanged=()=>false,deltaBase=()=>null,origin=()=>null,occupied=new Set(),longest=255}={}){
 const assetNames=Object.keys(doc.assets||{}),have=new Set(assetNames),meta=structuredClone(doc.meta||{});
 const databases=new Map(),deltas=new Map(),backdrops=new Map(),consumed=new Map(),used=new Set(),unread=[],inks=new Map(),pdfInks=new Map(),problems=[];
 const claim=wanted=>{const id=ink.validInkId(wanted)&&!used.has(wanted)&&!occupied.has(wanted)?wanted:ink.newInkId();used.add(id);return id;};
 // Where changed ink goes: {file}, its own database, to change in place; or {made}, a copy of the one it comes from; or neither, and it is made
 // from what is shown. One of another file that cannot be changed goes along as it is, beside the new one.
 const own=id=>ink.validInkId(id)&&!used.has(id)&&!occupied.has(id)?deltaBase(id):null,place=(asked,change,...others)=>{
  const file=own(asked);if(file){used.add(asked);return {id:asked,file};}
  let made=null;
  for(const id of new Set([asked,...others]))if(ink.validInkId(id)&&!made){
   const from=origin(id);if(!from)continue;made=copyDatabase(from.data,change,{directory});
   if(!made&&!from.own&&!used.has(id)){used.add(id);databases.set(id,from.data);for(const [name,bytes] of from.pictures)backdrops.set(name,bytes);}
  }
  return {id:claim(asked),made};
 };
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
  if(info&&!inkOf(info)&&hiddenInk(info))info.inkId=hiddenInk(info).id;
  const reference=info&&info.reference,id=inkOf(info);
  if(!reference||typeof reference!=='object'){if(id){used.add(id);unread.push({id,key,present:have.has(key),pdf:true});}continue;}
  if(!used.has(id)&&inkKept(key,info,{have:name=>have.has(name),unchanged})){used.add(id);for(const {page,asset} of inkPages(key,info))consumed.set(asset,{id,page});}else attachments.push([key,info]);
 }
 for(const key of changed){
  const sidecar=key+'.json',held=meta.graphicsPanes[key],bytes=held?need(sidecar,'the drawing '+key):readSidecar(sidecar);if(!bytes)continue;
  let sheet;try{sheet=graphics.decode(bytes);}catch(error){if(held)throw Error('The drawing '+key+' could not be converted: '+error.message);continue;}
  const pane=held&&typeof held==='object'?held:(meta.graphicsPanes[key]={version:1}),drawing=ink.sheetToPane(sheet,{backdrops}),change={pane:{generator:'NoteMind',...drawing}},{id,file,made}=place(pane.ink,change);
  if(file)deltas.set(id,{file,...change});else databases.set(id,made?made.data:buildDatabase(drawing,{directory}));
  pane.ink=id;delete pane.strokes;inks.set(key,id);consumed.set(sidecar,{id});
 }
 // PDF ink pages (version 1 ink files named by the reference). A database is one PDF's whole ink: it is changed page by page, or made of every page.
 for(const [key,info] of attachments){
  const reference=info.reference,pages=inkPages(key,info),listed=new Set(pages.map(page=>page.page)),max=Math.max(1,...listed);
  if(!/^[a-f0-9]{64}$/i.test(reference.sourceHash||''))throw Error('The PDF ink reference for '+key+' has no valid source hash.');
  const sourceHash=reference.sourceHash.toLowerCase(),before=inkOf(info),hidden=hiddenInk(info),direct=!!own(before),title=info.title||key,put=[],keep=[],absent=[];
  for(const {page,asset} of pages){
   if(!have.has(asset)){absent.push(page);continue;}
   if(direct&&unchanged(asset,before)){keep.push(page);continue;}
   const bytes=need(asset,key+' page '+page);let sheet;try{sheet=graphics.decode(bytes);}catch(error){throw Error('The PDF ink for '+key+' page '+page+' could not be read: '+error.message);}
   put.push(ink.pdfPageFromSheet(sheet,{sourceHash:sheet.paper&&sheet.paper.pdfReference?.sourceHash||sourceHash,page}));
  }
  const pageCount=[info.pageCount,info.pages].find(value=>Number.isInteger(value)&&value>=max&&value<=10000)??max,withheld=hidden?.pages||[];
  const change={pdf:{name:key,sourceHash,pageCount,put,keep,absent:[...absent,...withheld],generator:'NoteMind'}};
  let to;try{to=place(before,change,...(hidden?.pages?[hidden.id]:[]));}catch(error){throw error.code==='NEWER_STROKES'?newerPage(error.page,title):error;}
  const {id,file,made}=to,gone=file?[]:made?made.missing:change.pdf.absent,left=occupied.has(hidden?.id)?null:withheld.find(page=>gone.includes(page));
  if(left)throw Object.assign(Error('Page '+left+' of "'+title+'" has ink of a newer NoteMind that could not be found, so it would be left out. Nothing was saved. Open the note it comes from and try again, or remove the PDF from this note.'),{code:'INK_UNREAD'});
  if(file)deltas.set(id,{file,pdf:{...change.pdf,absent}});
  else{for(const page of absent)if(gone.includes(page))problems.push('PDF ink page '+page+' of '+key+' has no stored ink.');databases.set(id,made?made.data:buildDatabase({kind:'pdf',name:key,sourceHash,pageCount,pages:put},{directory}));}
  for(const {page,asset} of pages)if(have.has(asset))consumed.set(asset,{id,page});
  reference.id=id;pdfInks.set(key,id);
 }
 // Ink of a PDF that could not be shown at all is still that PDF's when something new was written on it.
 for(const [key,info] of Object.entries(meta.attachments||{}))if(info&&typeof info==='object'){const hidden=hiddenInk(info);if(hidden&&!hidden.pages&&!used.has(hidden.id)){used.add(hidden.id);unread.push({id:hidden.id,key,present:have.has(key),pdf:true});}delete info.notShown;}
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
// What the text says of a file goes first; the manifest has the rest. Ink that the manifest gives a PDF is the PDF's only while the hash in its
// database says so: an earlier version keeps the manifest as it is and may have put another PDF under that name.
function place({meta},{unplaced,present,getDatabase,readEntry,directory}){
 if(!isObject(unplaced))return;
 const foreign=(key,id)=>{
  const bytes=getDatabase(id);let source=null;if(!bytes)return false;try{source=openBytes(bytes,{directory});}catch{return false;}
  try{const {kind,sourceHash,unreadable}=source.handle.readDrawing({strokes:false})||{};return kind==='pdf'&&!unreadable&&sourceHash!==ink.sha256(readEntry(key));}finally{source.close();}
 };
 const each=(kind,use)=>{for(const [key,value] of Object.entries(isObject(unplaced[kind])?unplaced[kind]:{}))if(present.has(key))use(key,value);};
 each('attachments',(key,value)=>{
  if(!isObject(value))return;
  const info=(meta.attachments||={})[key]||={};
  info.title||=typeof value.title==='string'?value.title:key.split('/').pop();if(!info.inkId&&!info.reference&&ink.validInkId(value.ink)&&!foreign(key,value.ink))info.inkId=value.ink;if(!info.thumbnail&&present.has(value.thumbnail))info.thumbnail=value.thumbnail;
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
 place(parsed,{unplaced,present,getDatabase,readEntry,directory});if(inkIds.length)adoptInk(parsed,{unplaced,entryNames,inkIds,getDatabase,readEntry,directory});
 const mapping={},metaMapping={};
 for(const [from,to] of names)if(from!==to){metaMapping[from]=to;mapping[from]=from.startsWith('img/')&&to==='assets/'+from.slice(4)?swap('assets'):to;}
 const body=Object.keys(mapping).length?lazy.files.rewriteAll(parsed.text,mapping):parsed.text;
 const meta=Object.keys(metaMapping).length?lazy.files.remapMeta(parsed.meta,metaMapping):parsed.meta;
 const listed=new Set(names.values());for(const [key,info] of Object.entries(meta.attachments||{}))if(info&&!info.thumbnail&&listed.has(key+'.preview.png'))info.thumbnail=key+'.preview.png';
 const sidecars=new Map(),stored=new Map(),dangling=new Set(),loose=new Map(),consumedEntries=new Set(),problems=[];
 const open=(id,key)=>{const bytes=getDatabase(id);if(!bytes){dangling.add(id);return null;}try{return openBytes(bytes,{directory});}catch(error){problems.push({id,key,reason:error.message});return null;}};
 const hide=(info,id,page)=>{info.notShown||={ink:id,...(page?{pages:[]}:{})};if(page)info.notShown.pages.push(page);};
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
  const source=open(id,key);if(!source){if(!dangling.has(id))hide(info,id);continue;}
  try{
   const drawing=source.handle.readDrawing();
   if(!drawing||drawing.unreadable||drawing.kind!=='pdf'){hide(info,id);problems.push({id,key,reason:drawing?.unreadable||'This is not the ink of a PDF.'});continue;}
   const pages={};
   for(const page of drawing.pages){
    if(page.strokes.some(stroke=>stroke.unknown)){hide(info,id,page.page);problems.push({id,key,page:page.page,reason:'It has strokes of a newer NoteMind.'});continue;}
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
module.exports={planEncode,readV2,inkOf,inkKept,inkNames,inkNotShown,newerPage,buildDatabase,openBytes,strokeEntryName,strokeEntryId,STROKES_DIR,pictureTargets,swap};
