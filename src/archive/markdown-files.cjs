const fs=require('node:fs/promises'),path=require('node:path'),crypto=require('node:crypto');
const {md}=require('../document/document-renderer.cjs');
const {replaceIfUnchanged,withFileLock,readExisting}=require('../main/guarded-write.cjs'),{afresh}=require('./replace-file.cjs');
function references(text){const env={},tokens=md.parse(text,env),urls=new Set();for(const t of tokens)for(const c of t.children||[])if(c.type==='image'||c.type==='link_open')urls.add(c.attrGet(c.type==='image'?'src':'href'));return [...urls];}
const rewriteReferences=require('../renderer/markdown-reference-rewrite.js');
const rewriteAll=(text,mapping)=>rewriteReferences(md,text,mapping);
function rewrite(text,from,to){return rewriteAll(text,{[from]:to});}
function remapMeta(meta,mapping){meta=structuredClone(meta||{});const mapped=name=>typeof name==='string'&&Object.hasOwn(mapping,name)?mapping[name]:name;meta.attachments=Object.fromEntries(Object.entries(meta.attachments||{}).map(([name,value])=>{const info=value||{};if(info.reference?.pages)info.reference.pages=Object.fromEntries(Object.entries(info.reference.pages).map(([page,entry])=>[page,{...entry,asset:mapped(entry.asset)}]));return [mapped(name),{...info,thumbnail:mapped(info.thumbnail)}];}));for(const key of ['graphicsPanes','imageWidths'])if(meta[key])meta[key]=Object.fromEntries(Object.entries(meta[key]).map(([name,info])=>[mapped(name),key==='graphicsPanes'&&typeof info?.strokes==='string'?{...info,strokes:mapped(info.strokes)}:info]));return meta;}
// File text whose links were already repointed: the asset paths inside its {…} attributes repointed too, or null when none moved.
function remapAttributes(text,mapping){
 const codec=require('./markdown-metadata.cjs'),parsed=codec.parse(text),meta=codec.merge({},parsed);
 const moves=Object.values(meta.attachments||{}).some(info=>Object.values(info?.reference?.pages||{}).some(page=>Object.hasOwn(mapping,page?.asset)))||Object.values(meta.graphicsPanes||{}).some(pane=>Object.hasOwn(mapping,pane?.strokes));
 if(!moves)return null;
 const next=codec.serialize(parsed.text,remapMeta(meta,mapping)).text;return next===text?null:next;
}
function assetMapping(assets,target){const mapping=Object.create(null);const map=name=>{if(Object.hasOwn(mapping,name))return mapping[name];const preview=name.endsWith('.json')&&name.slice(0,-5);return mapping[name]=preview&&Object.hasOwn(assets,preview)?map(preview)+'.json':target(name)};for(const name of Object.keys(assets))map(name);return mapping;}
function assetHash(assets,name){const hash=crypto.createHash('sha256').update(Buffer.from(assets[name],'base64'));if(assets[name+'.json'])hash.update('\0').update(Buffer.from(assets[name+'.json'],'base64'));return hash.digest('hex');}
function canonical(doc){const mapping=assetMapping(doc.assets||{},name=>/^assets\/[\w./ -]+$/.test(name)&&!name.split('/').some(p=>p==='..'||p==='.'||!p)?name:'assets/'+assetHash(doc.assets,name).slice(0,16)+path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g,'')),assets=Object.fromEntries(Object.entries(doc.assets||{}).map(([name,data])=>[mapping[name],data]));return {...doc,text:rewriteAll(doc.text,mapping),assets,meta:remapMeta(doc.meta,mapping)};}
const yieldAsset=()=>new Promise(resolve=>setImmediate(resolve));
async function visitAsset(data,visit){
 if(Buffer.isBuffer(data)){for(let at=0;at<data.length;at+=256*1024){await visit(data.subarray(at,at+256*1024));await yieldAsset();}return;}
 if(typeof data!=='string')return require('./archive-codec.cjs').withRawAssetBytes(data,async bytes=>{for(let at=0;at<bytes.length;at+=256*1024){await visit(bytes.subarray(at,at+256*1024));await yieldAsset();}});
 let carry='',padded=false;
 for(let at=0;at<data.length;at+=65536){
  const part=carry+data.slice(at,at+65536).replace(/\s/g,'');if(padded&&part)throw Error('Invalid attachment data.');
  if(!/^[a-z0-9+/]*={0,2}$/i.test(part))throw Error('Invalid attachment data.');
  const length=at+65536>=data.length?part.length:Math.floor(part.length/4)*4,complete=part.slice(0,length);carry=part.slice(length);
  if(complete){if(complete.length%4===1||complete.includes('=')&&complete.length%4)throw Error('Invalid attachment data.');padded=complete.endsWith('=');await visit(Buffer.from(complete,'base64'));}
  await yieldAsset();
 }
 if(carry)throw Error('Invalid attachment data.');
}
async function assetMappingAsync(assets,target){const mapping=Object.create(null);const map=async name=>{if(Object.hasOwn(mapping,name))return mapping[name];const preview=name.endsWith('.json')&&name.slice(0,-5);return mapping[name]=preview&&Object.hasOwn(assets,preview)?await map(preview)+'.json':await target(name);};for(const name of Object.keys(assets))await map(name);return mapping;}
async function assetHashAsync(assets,name){const hash=crypto.createHash('sha256');await visitAsset(assets[name],bytes=>hash.update(bytes));if(assets[name+'.json']){hash.update('\0');await visitAsset(assets[name+'.json'],bytes=>hash.update(bytes));}return hash.digest('hex');}
async function canonicalAsync(doc,{exact=false}={}){
 const input={...doc,assets:{...(doc.assets||{})},meta:structuredClone(doc.meta||{})},assets={},mapping=await assetMappingAsync(input.assets,async name=>/^assets\/[\w./ -]+$/.test(name)&&!name.split('/').some(p=>p==='..'||p==='.'||!p)?name:'assets/'+(await assetHashAsync(input.assets,name)).slice(0,16)+path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g,''));
 for(const [name,data]of Object.entries(input.assets))assets[mapping[name]]=data;
 if(exact)return {...input,assets,meta:{...remapMeta(input.meta,mapping),markdown:{links:{...mapping}}}};
 return {...input,text:rewriteAll(input.text,mapping),assets,meta:remapMeta(input.meta,mapping)};
}
// The library stores assets under names of its own. The text of a .md is its file, so there it is kept as it is, and `meta.markdown` says which stored
// asset each link means ({links: {url -> name}}; `file` when it was read from the file and not from a window). Everything else is stored as canonicalAsync has it.
const storable=doc=>canonicalAsync(doc,{exact:!!doc.path&&markdown(doc.path)});
// The way back: the text as it was, its assets by the links that lead to them.
function restored(doc){
 const stored=doc.meta?.markdown;if(!stored||typeof stored.links!=='object'||!stored.links)return doc;
 const {markdown:_markdown,...meta}=doc.meta,links=new Set(references(doc.text)),assets={};
 for(const [url,name] of Object.entries(stored.links))if((links.has(url)||!stored.file)&&Object.hasOwn(doc.assets||{},name))Object.defineProperty(assets,url,{value:doc.assets[name],enumerable:true,writable:true,configurable:true});
 return {...doc,assets,meta:stored.file?{}:remapMeta(meta,Object.fromEntries(Object.entries(stored.links).map(([url,name])=>[name,url]))),mode:'markdown'};
}
// A version of the .md at `file` that an earlier release stored: its links were renamed, and in one read from the file (`lifted`) front matter and {…} were
// taken out of the text. Both go back as far as they can be told: a link where a file the .md shows now has the stored bytes.
async function restoredOlder(doc,file,{lifted=false}={}){
 const codec=require('./markdown-metadata.cjs'),names=Object.create(null),dir=path.dirname(file);let text=lifted?codec.serialize(doc.text,doc.meta).text:doc.text;
 const current=await fs.readFile(file).then(bytes=>textCodec(bytes).text,()=>'');
 for(const url of references(current))try{
  const found=await linkTarget(url,dir);if(!found?.inside||!found.stat.isFile()||found.suffix||found.stat.size>require('./archive-limits.cjs').ENTRY_BYTES)continue;
  const hash=crypto.createHash('sha256').update(await fs.readFile(found.real)),ink=await ownFile(found.file+'.json',dir).then(sheet=>sheet&&fs.readFile(sheet.real)).catch(()=>null);if(ink)hash.update('\0').update(ink);
  names['assets/'+hash.digest('hex').slice(0,16)+path.extname(url).toLowerCase().replace(/[^.a-z0-9]/g,'')]??=url;
 }catch{}
 const known=Object.fromEntries(Object.entries(names).filter(([name])=>Object.hasOwn(doc.assets||{},name)));if(Object.keys(known).length)text=rewriteAll(text,known);
 const links=new Set(references(text)),assets={};for(const [name,data] of Object.entries(doc.assets||{})){const key=known[name]||name;if(links.has(key))assets[key]=data;}
 return {...doc,text,assets,meta:lifted?{}:{...doc.meta,attachments:{},graphicsPanes:{}},mode:'markdown'};
}
async function matchesAsset(target,data){
 const handle=await fs.open(target,'r');let position=0;
 try{const before=await handle.stat({bigint:true});if(!before.isFile())throw Error('An attachment with this filename already exists.');
  await visitAsset(data,async bytes=>{const existing=Buffer.allocUnsafe(bytes.length);let offset=0;while(offset<existing.length){const result=await handle.read(existing,offset,existing.length-offset,position+offset);if(!result.bytesRead)throw Error('An attachment with this filename already exists.');offset+=result.bytesRead;}if(!existing.equals(bytes))throw Error('An attachment with this filename already exists.');position+=bytes.length;});
  const after=await handle.stat({bigint:true});if(after.size!==BigInt(position)||before.size!==after.size||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs)throw Error('An attachment with this filename already exists.');
 }finally{await handle.close();}
}
async function writeAsset(target,data){
 const temp=require('./short-names.cjs').beside(target,'.notemind-'+process.pid+'-'+crypto.randomUUID()+'.tmp');let handle;
 try{
  handle=await fs.open(temp,'wx');let position=0;
  await visitAsset(data,async bytes=>{let offset=0;while(offset<bytes.length){const written=await handle.write(bytes,offset,bytes.length-offset,position+offset);if(!written.bytesWritten)throw Error('Attachment write stopped.');offset+=written.bytesWritten;}position+=bytes.length;});
  await handle.sync();await handle.close();handle=null;
  try{await fs.link(temp,target);}catch(error){
   // No hard links (Windows cloud drives report EISDIR): move the finished file into place unless one is already there.
   const unlinkable=['EISDIR','ENOTSUP','EOPNOTSUPP','ENOSYS','EPERM','EXDEV','EBUSY','EACCES','EINVAL'].includes(error.code),there=()=>fs.lstat(target).then(()=>true,missing=>{if(missing.code!=='ENOENT')throw missing;return false;});
   if(error.code!=='EEXIST'&&!unlinkable)throw error;
   if(unlinkable&&!await there())await require('./nm-working.cjs').renameWithRetry(temp,target,{free:true}).catch(error=>{throw error.code==='EEXIST'?Error('An attachment with this filename already exists.'):error;});
   else await matchesAsset(target,data);
  }
  await require('../main/snapshot-store.cjs').syncHierarchy(path.dirname(target),path.dirname(target));
 }finally{await handle?.close();await fs.unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error;});}
}

const legacyFolder=file=>path.basename(file,path.extname(file)).replace(/[^\p{L}\p{N}_.-]/gu,'-')+'.assets';
// Exact filenames distinguish names that sanitize to the same stem, including case-sensitive volumes.
function sidecarFolder(file){const name=path.basename(file),stem=legacyFolder(file).slice(0,-7);let short='';for(const c of stem){if(Buffer.byteLength(short+c)>120)break;short+=c;}return (short||'note')+'-'+crypto.createHash('sha256').update(name).digest('hex').slice(0,12)+'.assets';}
// The bytes of a file in `root`, as they are when it is open: one that became a link, or another file than the one looked at (`identity`), is not read.
const linkedBytes=async(file,name,root,identity)=>(await require('./archive-version-source.cjs').readLinkedAsset(file,{name,root},identity?{expectedIdentity:identity}:{})).bytes;
async function read(file,text){
 const codec=require('./archive-codec.cjs'),{ENTRY_BYTES,GRAPHICS_BYTES,TOTAL_BYTES}=require('./archive-limits.cjs'),scoped=codec.hasRawAssetScope(),assets={},base=await fs.realpath(path.dirname(file));let total=0,metadata={};
 for(const folder of [sidecarFolder(file),legacyFolder(file)]){try{const input=await require('../main/read-limited.cjs').readLimited(path.join(base,folder,'notemind.json'),ENTRY_BYTES,'Notepad metadata is too large.'),value=await codec.parseJson(input);if(!value||typeof value!=='object'||Array.isArray(value))continue;if(value.sourceName&&value.sourceName!==path.basename(file))continue;if(folder===legacyFolder(file)&&!value.sourceName){const siblings=await fs.readdir(base);if(siblings.some(name=>name!==path.basename(file)&&/\.md$/i.test(name)&&legacyFolder(name)===folder))break;}metadata=value;break;}catch(error){if(scoped)codec.hasRawAssetScope();if(error.code==='EBUSY')throw error;}}
 // The Markdown is the truth for what the person set (docs/NM-FORMAT-v2.md §3-§4); notemind.json only adds caches or an older layout's values.
 // A notemind.json without the format marker was written by an older NoteMind: its {…} after pictures is the person's text.
 const codecMeta=require('./markdown-metadata.cjs'),source=text,legacy=Object.keys(metadata).length&&!codecMeta.current(metadata.meta)?'markdown':undefined;
 let parsed=codecMeta.read(source,metadata.meta||{},{id:metadata.id,legacy});text=parsed.text;
 const links=references(text),refs=new Set([...links,...links.map(url=>url+'.json'),...Object.keys(parsed.meta.attachments||{}),...Object.values(parsed.meta.attachments||{}).map(i=>i?.thumbnail).filter(Boolean),...require('./markdown-metadata.cjs').referencedAssets(parsed.meta),...(metadata.extraAssets||[])]);
 for(const url of refs){const at=places.place(url,base);if(!at?.file||at.absolute||at.never)continue;let decoded;try{decoded=decodeURIComponent(url)}catch{continue;}
  try{
   const requested=path.resolve(base,decoded),admitted=await require('./archive-version-source.cjs').linkedAssetPath(requested,{root:base});if(!admitted)continue;const target=admitted.file,name='assets/linked'+path.extname(decoded).toLowerCase().replace(/[^.a-z0-9]/g,''),maximum=/\.json$/i.test(decoded)?GRAPHICS_BYTES:ENTRY_BYTES;
   if(admitted.bytes>maximum||total+admitted.bytes>TOTAL_BYTES)continue;
   // The scoped importer owns one validated file buffer in the archive worker.
   // Pass the original path so its confinement/identity checks see symlinks too.
   if(scoped){const asset=await codec.importRawAssetFile(requested,{name,root:base});if(total+asset.bytes>TOTAL_BYTES)throw Error('This Notepad is too large. Use fewer or smaller images.');Object.defineProperty(assets,url,{value:asset,enumerable:true,writable:true,configurable:true});total+=asset.bytes;}
   else{const bytes=await linkedBytes(target,name,base,admitted.sourceIdentity);if(total+bytes.length>TOTAL_BYTES)continue;Object.defineProperty(assets,url,{value:bytes.toString('base64'),enumerable:true,writable:true,configurable:true});total+=bytes.length;}
  }catch(error){if(scoped&&(!error.code||!['ENOENT','ENOTDIR','EACCES','EPERM'].includes(error.code)))throw error;}
 }
 // Metadata is keyed as the assets are (markdown-it's normalized link), so a width or title read from the text is found.
 parsed=codecMeta.read(source,metadata.meta||{},{id:metadata.id,legacy,assetNames:Object.keys(assets)});
 return {path:file,text,assets,id:parsed.id,title:metadata.title,created:metadata.created,meta:parsed.meta};
}
// A Markdown Notepad's file text: its body with the person's metadata in front matter and {…} attributes.
const fileText=doc=>require('./markdown-metadata.cjs').serialize(doc.text,doc.meta,{id:doc.id}).text;
// notemind.json beside the file is only a cache (attachment sizes, pages, previews, search text, the strokes files list)
// plus a copy of the front matter id, so the library still recognises a moved Notepad by its old folder.
async function writeMetadata(doc,file){await require('../main/notes-store.cjs').atomic(path.join(path.dirname(file),sidecarFolder(file),'notemind.json'),JSON.stringify({sourceName:path.basename(file),id:doc.id,title:doc.title,created:doc.created,meta:require('./markdown-metadata.cjs').storedCache(doc.text,doc.meta,{id:doc.id}).cache,extraAssets:Object.keys(doc.assets||{}).filter(n=>n.endsWith('.json'))}));}
async function prepare(doc,file,{metadata=true}={}){const assets={},dir=path.dirname(file),folder=sidecarFolder(file),input={...doc.assets},mapping=await assetMappingAsync(input,async name=>folder+'/'+(await assetHashAsync(input,name)).slice(0,24)+path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g,''));
 if(Object.keys(input).length)await fs.mkdir(path.join(dir,folder),{recursive:true});
 for(const [name,data]of Object.entries(input)){const targetName=mapping[name];await writeAsset(path.join(dir,targetName),data);assets[targetName]=data;}
 const next={...doc,text:rewriteAll(doc.text,mapping),assets,meta:remapMeta(doc.meta,mapping)};
 if(metadata)await writeMetadata(next,file);
 return next;
}
// ---------- Markdown mode (docs/NM-FORMAT-v2.md §8.1) ----------
// A standalone .md/.markdown is plain Markdown: the text is the document, byte for byte (byte order mark and line endings included);
// no metadata is lifted out of it and nothing but the file and the pictures the person inserts is ever written.
const markdown=file=>/\.(md|markdown)$/i.test(file);
const imageUrls=text=>{const urls=new Set();for(const token of md.parse(text,{markdownMode:true}))for(const child of token.children||[])if(child.type==='image')urls.add(child.attrGet('src'));return [...urls];};
const imageName=name=>/\.(png|jpe?g|gif|webp|bmp|avif|svg)$/i.test(name);
async function readMode(file,text){
 const codec=require('./archive-codec.cjs'),{ENTRY_BYTES,TOTAL_BYTES}=require('./archive-limits.cjs'),scoped=codec.hasRawAssetScope(),assets={},base=await fs.realpath(path.dirname(file)),seen=await seenIn(file);let total=0;
 for(const url of imageUrls(text)){
  const at=places.place(url,base);if(!at?.file||at.absolute||at.never)continue;let decoded;try{decoded=decodeURIComponent(url)}catch{continue;}
  if(!imageName(decoded))continue;
  const remember=async(data,{sourceIdentity:id})=>{see(seen,url,await hashOf(data),stampText(id));};
  try{
   const requested=path.resolve(base,decoded),admitted=await require('./archive-version-source.cjs').linkedAssetPath(requested,{root:base});if(!admitted)continue;
   const name='assets/linked'+path.extname(decoded).toLowerCase().replace(/[^.a-z0-9]/g,'');
   if(admitted.bytes>ENTRY_BYTES||total+admitted.bytes>TOTAL_BYTES)continue;
   if(scoped){const asset=await codec.importRawAssetFile(requested,{name,root:base});if(total+asset.bytes>TOTAL_BYTES)throw Error('This Notepad is too large. Use fewer or smaller images.');Object.defineProperty(assets,url,{value:asset,enumerable:true,writable:true,configurable:true});total+=asset.bytes;await remember(asset,admitted);}
   else{const bytes=await linkedBytes(admitted.file,name,base,admitted.sourceIdentity);if(total+bytes.length>TOTAL_BYTES)continue;Object.defineProperty(assets,url,{value:bytes.toString('base64'),enumerable:true,writable:true,configurable:true});total+=bytes.length;await remember(bytes,admitted);}
  }catch(error){if(scoped&&(!error.code||!['ENOENT','ENOTDIR','EACCES','EPERM'].includes(error.code)))throw error;}
 }
 return {path:file,text,assets,mode:'markdown'};
}
// Front matter is the person's: nothing in it is taken for a link and rewritten.
const bodyAt=text=>require('../shared/markdown-mode-model.cjs').layout(text).bodyStart,bodyOf=text=>text.slice(bodyAt(text));
const inBody=(text,change)=>{const at=bodyAt(text);return text.slice(0,at)+change(text.slice(at));};
const digest=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');
const modeStem=file=>path.basename(file,path.extname(file));
const modeFolder=file=>modeStem(file)+'.assets';
// Does a version 1 companion (<name>.assets/notemind.json) sit beside the file? It is never read as metadata (§8.1 rule 5).
async function legacyCompanion(file){
 for(const folder of [modeFolder(file),sidecarFolder(file),legacyFolder(file)])try{if((await fs.stat(path.join(path.dirname(file),folder,'notemind.json'))).isFile())return true;}catch{}
 return false;
}
// A file as a link destination: nothing in its name ends the link or reads as something else.
const destination=file=>encodeURI(file).replace(/[#?()]|&(?=#?\w+;)|(?<=^[^/]*):/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase());
// The strokes a document holds (drawings, marks on PDFs) as bytes, for keep-check.cjs: {name -> Buffer}.
async function strokeBytes(doc){
 const out=new Map();
 for(const [name,data] of Object.entries(doc.assets||{}))if(/\.json$/i.test(name)&&typeof data!=='string'){const parts=[];await visitAsset(data,bytes=>{parts.push(Buffer.from(bytes));});out.set(name,Buffer.concat(parts));}
 return out;
}
const rolesOf=async doc=>{const bytes=await strokeBytes(doc);return keep().roles(doc,{bytes:name=>bytes.get(name)||null});};
const keep=()=>require('./keep-check.cjs');
// Each PDF of `doc` that has marks, as a copy with them drawn in: {name -> bytes}. Marks that cannot be read, or are of another PDF, and a PDF that
// may not be changed stop it: nobody would notice them missing.
async function flattenMarked(doc,known){
 const out={},marked=new Map(),graphics=require('../shared/graphics-pane.js');
 for(const [asset,{role,of,page,strokes}] of known)if(role==='ink'&&strokes!==0&&of!==null&&Object.hasOwn(doc.assets,of))marked.set(of,[...(marked.get(of)||[]),[page,asset]]);
 for(const [name,pages] of marked){
  const info=doc.meta.attachments[name],hash=info.reference.sourceHash,shown='"'+(info.title||path.basename(name))+'"',strokes={};
  const collect=async asset=>{const parts=[];await visitAsset(doc.assets[asset],bytes=>{parts.push(Buffer.from(bytes));});return Buffer.concat(parts);};
  for(const [page,asset] of pages){
   let sheet=null;try{sheet=graphics.decode(await collect(asset));}catch{}
   const reference=sheet?.paper?.pdfReference;if(!sheet||reference?.sourceHash!==hash||reference.page!==page)throw Error('The marks on page '+page+' of '+shown+' cannot be read, so nothing was saved. Save as .nm to keep them.');
   strokes[page]=sheet.strokes.map(({colorHex,width,points,pressures})=>({colorHex,width,points,...(pressures?{pressures}:{})}));
  }
  try{out[name]=await require('../pdf/pdf-flatten-worker.cjs').flattenPDF({source:await collect(name),sourceHash:hash,pages:strokes});}
  catch(error){throw Error(shown+' cannot be saved with its marks, so nothing was saved: '+String(error?.message||error).replace(/\.$/,'')+'. Save as .nm to keep them.');}
 }
 return out;
}
// Puts `data` (base64, bytes or a descriptor), or the file at `from`, into `folder` under `wanted`, or under the next free number when another file
// has that name; one with the same bytes is used as it is. Names count as the same whatever their case or Unicode form, as on a disk that finds
// them so. Resolves to the name.
async function placeFile(folder,wanted,data,{from=null,made=[]}={}){
 const ext=path.extname(wanted),stem=wanted.slice(0,wanted.length-ext.length);
 try{await fs.mkdir(folder,{recursive:true});}catch(error){if(error.code==='EEXIST'||error.code==='ENOTDIR')throw Error('"'+path.basename(folder)+'" is not a folder, so there is no place for the pictures and files. Choose another name.');throw error;}
 const alike=async there=>{try{if(!from){await matchesAsset(there,data);return true;}return await sameFile(from,there);}catch(error){if(error.code||!/already exists/.test(error.message))throw error;return false;}};
 for(let n=1;n<10000;n++){
  const name=n===1?wanted:stem+' ('+n+')'+ext,listed=await fs.readdir(folder),there=asListed(name,listed);
  if(there){const stat=await fs.lstat(path.join(folder,there));if(stat.isFile()&&await alike(path.join(folder,there)))return there;continue;}
  const target=path.join(folder,name);
  try{if(from){await fs.copyFile(from,target,require('node:fs').constants.COPYFILE_EXCL);made.push(target);if(!await sameFile(from,target))throw Error('"'+path.basename(from)+'" could not be copied.');}else{await writeAsset(target,data);made.push(target);}return name;}
  catch(error){if(error.code!=='EEXIST'&&!/already exists/.test(error.message))throw error;}   // another program took the name
 }
 throw Error('There is no free name for "'+wanted+'".');
}
async function sameFile(a,b){
 const [x,y]=await Promise.all([fs.open(a,'r'),fs.open(b,'r')]);
 try{if((await x.stat()).size!==(await y.stat()).size)return false;const one=Buffer.allocUnsafe(1024*1024),two=Buffer.allocUnsafe(1024*1024);for(let at=0;;){const [p,q]=await Promise.all([x.read(one,0,one.length,at),y.read(two,0,two.length,at)]);if(p.bytesRead!==q.bytesRead||!one.subarray(0,p.bytesRead).equals(two.subarray(0,q.bytesRead)))return false;if(!p.bytesRead)return true;at+=p.bytesRead;}}
 finally{await Promise.all([x.close(),y.close()]);}
}
const places=require('./markdown-links.cjs');
// What the link `url` in a file in `dir` leads to (markdown-links.cjs).
async function linkTarget(url,dir){
 try{return await places.follow(url,dir);}catch(error){if(!error.code)throw error;throw Error('"'+path.basename(keep().decoded(url))+'", which the text links to, could not be read ('+error.code+'), so nothing was saved.');}
}
// What is at `file` when it really is in `dir` or below, as {real, stat}, else null; ownFile: only when it is an ordinary file.
async function ownEntry(file,dir){
 const at=places.judge(path.relative(path.resolve(dir),path.resolve(file)),dir);if(at.absolute||at.never)return null;
 const found=await places.reach(at.file,dir).catch(()=>null);return found?.stat&&places.within(await fs.realpath(dir),found.real)?found:null;
}
const ownFile=async(file,dir)=>{const found=await ownEntry(file,dir);return found?.stat.isFile()?found:null;};
// Where the picture `name` of a .md in `dir` is, as its link says, or null: not in that folder.
const spotOf=(name,dir)=>{const at=places.place(name,dir);return at?.file&&!at.absolute&&!at.never&&places.within(path.resolve(dir),at.file)?at.file:null;};
// A link to `file` from a text in `dir`: relative, or an address where no relative path leads there (another drive, or a text without a folder).
function linkTo(file,dir){const way=dir?path.relative(dir,file):file;return path.isAbsolute(way)?require('node:url').pathToFileURL(file).href:destination(way.split(path.sep).join('/')||'.');}
const NOTES=/\.(md|markdown|nm|wm|nmpr|wmpr)$/i;
// The links of the text of a .md that was in `from` and goes to `dir`, so that each still leads somewhere: {url -> link}. A file that lay with the old
// .md (in its folder or below) comes along into `folder`; notes, folders and what is elsewhere stay, and the link leads back to them.
// `skip`: the links that are taken care of.
async function movedLinks(urls,from,dir,folder,{made=[],placed=[],skip=()=>false}={}){
 const mapping=Object.create(null);
 for(const url of urls){
  if(skip(url))continue;const found=await linkTarget(url,from);if(!found||found.absolute)continue;   // an absolute one leads there from anywhere
  if(found.inside&&found.stat.isFile()&&!NOTES.test(found.file)){const name=await placeFile(path.join(dir,folder),keep().fileName(path.basename(found.file)),null,{from:found.real,made});placed.push({file:path.join(dir,folder,name),from:found.real});mapping[url]=destination(folder+'/'+name)+found.suffix;}
  else mapping[url]=linkTo(found.file,dir)+found.suffix;
 }
 return mapping;
}
// `text` with the sources of its <img> tags changed by `mapping`, {url as the text means it -> link}.
function rewriteHtml(text,mapping){
 for(const {start,end,quote} of htmlSources(text).reverse()){
  const url=entities(text.slice(start,end));if(!Object.hasOwn(mapping,url))continue;
  text=text.slice(0,start)+mapping[url].replace(quote?/[&"']/g:/[&"'<>\s]/g,c=>({'&':'&amp;','"':'&quot;',"'":'&#39;'})[c]||encodeURIComponent(c))+text.slice(end);
 }
 return text;
}
const htmlUrls=text=>htmlSources(text).map(({start,end})=>entities(text.slice(start,end)));
// What each picture of a .md that is open had on disk when it was last read or saved: {file -> {asset -> {sha256, stamp, had}}}, `had`: every SHA-256 it was
// seen with there. A save need not read again what nobody touched, and it can tell a picture that another program changed or deleted from one this tab changed.
const lastSeen=new Map();
async function seenIn(file){
 const dir=path.dirname(file),key=path.join(await fs.realpath(dir).catch(()=>dir),path.basename(file)),seen=lastSeen.get(key)||new Map();
 lastSeen.delete(key);lastSeen.set(key,seen);if(lastSeen.size>100)lastSeen.delete(lastSeen.keys().next().value);return seen;
}
const see=(seen,name,sha256,stamp)=>seen.set(name,{sha256,stamp,had:(seen.get(name)?.had||new Set()).add(sha256)});
const stampText=stat=>[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join();
// null: there is no ordinary file.
const stampOf=async file=>{const stat=await fs.stat(file,{bigint:true}).catch(()=>null);return stat?.isFile()?stampText(stat):null;};
// The SHA-256 of an asset. That of a raw one is known without its bytes, and never changes.
const rawHashes=new Map();
async function hashOf(data){
 if(typeof data==='string'||Buffer.isBuffer(data))return digest(typeof data==='string'?Buffer.from(data,'base64'):data);
 let hash=rawHashes.get(data.rawAssetToken);if(!hash){hash=(await require('./archive-codec.cjs').rawAssetInfo(data)).sha256;rawHashes.set(data.rawAssetToken,hash);if(rawHashes.size>20000)rawHashes.delete(rawHashes.keys().next().value);}
 return hash;
}
// Does the file at `target` have the bytes of `data`? In pieces when it is large.
async function sameBytes(target,data){
 const bytes=typeof data==='string'?Buffer.from(data,'base64'):Buffer.isBuffer(data)?data:null,size=bytes?bytes.length:data?.bytes;
 try{
  const stat=await fs.stat(target);if(!stat.isFile()||Number.isSafeInteger(size)&&stat.size!==size)return false;
  if(!(size<=16*1024*1024)){await matchesAsset(target,data);return true;}
  const there=await fs.readFile(target);return bytes?there.equals(bytes):await require('./archive-codec.cjs').withRawAssetBytes(data,held=>there.equals(held));
 }catch(error){if(/^ARCHIVE_RAW/.test(error.code||''))throw error;return false;}
}
// Everything attached to `doc` that is not an identical file beside the .md already becomes an ordinary file in <name>.assets/, and its links are
// rewritten; everything else in the text is left exactly as it is. The strokes of a drawing and the marks on a PDF have no place in a .md: whoever
// calls has asked (keep-check.cjs), and `flat` has the PDFs with their marks drawn in.
// `from`: the folder the .md came from, when it goes to another one. `made` gets the path of every file that was not there before, for a caller that
// has to take them away again. `placed` gets what each asset became: {asset, file, data, stamp, written, theirs, gone}.
// `own`: the .md is saved over itself. A picture this tab did not change is then left as it is when another program changed or deleted it (`theirs`,
// `gone`): the link stays, and nothing is put in its place. Only a version that is restored (doc.restoredVersion) brings it back.
// Whether nothing is at `spot`, a place in `dir` that no link of the file system leads out of; then the file is written there.
const freeSpot=async(spot,dir)=>!await fs.lstat(spot).then(()=>true,()=>false)&&places.within(await fs.realpath(dir),(await places.reach(spot,dir)).real||path.sep);
async function fillSpot(name,spot,data,seen,made=[]){
 for(let at=path.dirname(spot);!await fs.lstat(at).then(()=>true,()=>false);at=path.dirname(at))made.unshift(at);
 await fs.mkdir(path.dirname(spot),{recursive:true});await writeAsset(spot,data);made.unshift(spot);see(seen,name,await hashOf(data),await stampOf(spot));
}
async function prepareMode(doc,file,{made=[],flat={},known,from=null,placed=[],own=false}={}){
 const dir=path.dirname(file),folder=modeFolder(file),mapping=Object.create(null),assets={},infos=doc.meta?.attachments||{},urls=references(bodyOf(doc.text)),shown=new Set(urls),seen=await seenIn(file);known||=await rolesOf(doc);
 for(const [name,{role}] of known){
  if(role!=='picture'&&role!=='file')continue;
  const data=flat[name]||doc.assets[name],raw=typeof data!=='string'&&!Buffer.isBuffer(data),spot=flat[name]?null:spotOf(name,dir),stay=item=>{placed.push({asset:name,file:spot,data,...item});if(role==='picture')assets[name]=doc.assets[name];};
  if(spot){
   const last=seen.get(name),stamp=await stampOf(spot),still=!!stamp&&last?.stamp===stamp;
   if(stamp&&(raw&&still&&last.sha256===await hashOf(data)||await sameBytes(spot,data))){if(!still)see(seen,name,await hashOf(data),stamp);stay({stamp});continue;}
   if(own&&last&&!doc.restoredVersion&&last.had.has(await hashOf(data))){stay(stamp?{theirs:true}:{gone:true,linked:shown.has(name)});continue;}
   // A picture of a version that is restored comes back at its link. assets/ is where a Notepad has what was put in.
   if(!stamp&&!from&&doc.restoredVersion&&!/^assets\//.test(name)&&shown.has(name)&&await freeSpot(spot,dir)){await fillSpot(name,spot,data,seen,made);stay({written:true});continue;}
  }
  let wanted,hash=null;
  if(role==='file')wanted=keep().fileName(name,infos[name]);
  else{hash=await hashOf(data);wanted=path.basename(keep().decoded(name),path.extname(name)).replace(/[^\p{L}\p{N}_.-]/gu,'-').slice(0,40)+'-'+hash.slice(0,10)+path.extname(name).toLowerCase().replace(/[^.a-z0-9]/g,'');}
  const target=folder+'/'+await placeFile(path.join(dir,folder),wanted,data,{made}),at=path.join(dir,target),stamp=await stampOf(at),written=made.includes(at);
  placed.push({asset:name,file:at,data,stamp,written});mapping[name]=destination(target);if(role==='picture')assets[md.normalizeLink(mapping[name])]=doc.assets[name];
  if(!flat[name])see(seen,md.normalizeLink(mapping[name]),hash||await hashOf(data),stamp);
 }
 let text=doc.text;const links=Object.assign(Object.create(null),mapping);
 // A link may name a page of an attachment (report.pdf#page=2).
 for(const url of urls){const part=url.replace(/[?#].*$/,'');for(const name of [part,keep().decoded(part)])if(part!==url&&Object.hasOwn(mapping,name)&&!Object.hasOwn(mapping,url))links[url]=mapping[name]+url.slice(part.length);}
 if(from&&path.relative(from,dir)){
  const pages=htmlUrls(bodyOf(text)),moved=await movedLinks([...new Set([...urls,...pages])],from,dir,folder,{made,placed,skip:url=>Object.hasOwn(links,url)||Object.hasOwn(assets,url)});
  Object.assign(links,moved);text=inBody(text,body=>rewriteHtml(body,links));
 }
 if(Object.keys(links).length)text=inBody(text,body=>rewriteAll(body,links));
 // What a .md has no place for is not carried on in the window either; tags and the like of a file are in the library.
 const meta=doc.meta?require('./markdown-metadata.cjs').withDefaults(Object.fromEntries(['tags','pinned','collapsed'].filter(key=>Object.hasOwn(doc.meta,key)).map(key=>[key,doc.meta[key]]))):doc.meta;
 return {...doc,text,assets,...(meta?{meta}:{}),mode:'markdown',...(doc.restoredVersion?{restoredVersion:false}:{})};
}
// What of `placed` another program deleted while the .md still links to it, by asset: the window has the last copy.
const goneOf=placed=>placed.filter(item=>item.gone&&item.linked).map(item=>item.asset);
// The same for a .md that is open and not being saved: which of `names`, assets of its tab, were at their links and are not any more, as `text` has them.
// One look at the disk for each. null: not known, because the .md is on another computer or is not there itself.
async function missingLinks({file,text,names}){
 if(places.judge(file,path.parse(file).root).never||!await fs.stat(file).then(stat=>stat.isFile(),()=>false))return null;
 const dir=path.dirname(file),seen=await seenIn(file),away=(await Promise.all(names.map(async name=>{
  const spot=seen.has(name)?spotOf(name,dir):null;return spot&&await fs.stat(spot).then(()=>false,error=>['ENOENT','ENOTDIR'].includes(error.code))?name:null;
 }))).filter(name=>name!==null);
 if(!away.length)return away;const shown=new Set(references(bodyOf(text)));return away.filter(name=>shown.has(name));
}
// Writes what another program deleted to its place again, never over anything: {back: [name], failed: [{name, reason}]}.
async function putBack(file,assets){
 const dir=path.dirname(file),back=[],failed=[];await fs.realpath(dir);const seen=await seenIn(file);
 for(const [name,data] of Object.entries(assets))try{
  const spot=spotOf(name,dir);if(!spot)throw Error('It is not in the folder of the Markdown file.');
  if(!await freeSpot(spot,dir)){if(!await sameBytes(spot,data))throw Error('Another file is there now.');see(seen,name,await hashOf(data),await stampOf(spot));}
  else await fillSpot(name,spot,data,seen);
  back.push(name);
 }catch(error){failed.push({name,reason:/already exists/.test(error.message)?'Another file is there now.':error.code==='ENOSPC'?'The disk is full.':['EACCES','EPERM','EROFS'].includes(error.code)?'Its folder is read only.':error.code?'It could not be written ('+error.code+').':error.message});}
 return {back,failed};
}
// The last look before a file is written: each asset of `doc` is on disk with the bytes it has to have (read again when this save wrote it or it is not the
// file it was a moment ago), or on the list the person agreed to, or deleted by the person in another program, or nothing of a person's (an empty page of marks, a preview NoteMind made). Anything else is a mistake here, and the save stops.
async function checkKept(doc,placed,{known,agreed=[]}={}){
 const fine=new Set(agreed.flatMap(item=>item.assets||[]));known||=await rolesOf(doc);
 const lost=async(name,why)=>{throw Error('"'+(doc.meta?.attachments?.[name]?.title||path.basename(name))+'" '+why+', so nothing was saved.');};
 const spots=new Map(placed.map(item=>[item.asset,item]));
 for(const name of Object.keys(doc.assets||{})){
  const at=spots.get(name),role=known.get(name);
  if(at?.gone)continue;
  if(at){const stamp=await stampOf(at.file);if(!stamp||!at.theirs&&(at.written||stamp!==at.stamp)&&!await sameBytes(at.file,at.data))await lost(name,'could not be written');}
  else if(!fine.has(name)&&!(role?.role==='ink'&&role.strokes===0)&&!(role?.role==='thumbnail'&&role.generated))await lost(name,'would have been lost');
 }
 for(const item of placed)if(item.from&&!await fs.stat(item.file).then(stat=>stat.isFile(),()=>false))throw Error('"'+path.basename(item.from)+'" could not be copied, so nothing was saved.');
}
const modeBytes=doc=>Buffer.from(doc.text,'utf8');
// A Notepad holds what its text links to: every file a link in `doc` (its text as it is in the folder `from`) leads to becomes an attachment when it really
// is in that folder or below. What is outside it nobody chose: such a link, and one to a note or a folder, stays a link, and leads back from `dir`,
// the folder the Notepad goes to (null: it has none yet).
// `left` gets what is not taken in, each file once however its links are written: {url, name, file, why: 'outside' | 'missing' | 'large' | 'unreadable' | 'special' | 'html'}, `file` the whole path.
async function withLinkedFiles(doc,from,{dir=from,left=[]}={}){
 const {ENTRY_BYTES,GRAPHICS_BYTES,TOTAL_BYTES}=require('./archive-limits.cjs'),codec=require('./archive-codec.cjs'),assets={...doc.assets},attachments={...doc.meta?.attachments},mapping=Object.create(null),shown=keep().labels(doc.text);
 const size=data=>typeof data==='string'?Math.floor(data.length*3/4):data?.bytes||0;let total=Object.values(assets).reduce((sum,data)=>sum+size(data),0);
 const told=new Set(),leftOut=(item,at)=>{if(!told.has(at)){told.add(at);left.push(item);}};
 for(const url of references(doc.text)){
  if(Object.hasOwn(assets,url))continue;const at=places.place(url,from);if(!at)continue;
  const name=path.basename(keep().decoded(url.replace(/[?#].*$/,'')))||url,leave=(why,file)=>leftOut({url,name,why,...(file?{file}:{})},found?.real||found?.file||at.file||url);let found;
  try{found=await linkTarget(url,from);}catch{leave('unreadable');continue;}
  if(!found){if(!at.absolute)leave('missing');continue;}   // /docs/page is a place on a website as often as one on a disk
  let taken=false;
  if(!found.never&&found.stat.isDirectory()||NOTES.test(found.file)){}
  else if(found.never||!found.inside)leave('outside',found.file);
  else if(!found.stat.isFile())leave('special',found.file);
  else{
   if(found.stat.size>(/\.json$/i.test(found.file)?GRAPHICS_BYTES:ENTRY_BYTES)||total+found.stat.size>TOTAL_BYTES)leave('large');
   else try{
    const {real}=found,kind='assets/linked'+path.extname(found.file).toLowerCase().replace(/[^.a-z0-9]/g,'');
    const root=await fs.realpath(from),data=codec.hasRawAssetScope()?await codec.importRawAssetFile(real,{name:kind,root}):(await linkedBytes(real,kind,root)).toString('base64');
    // A link that names a page or a line of the file (report.pdf#page=2) keeps that part; the attachment has the name the library would give it.
    let name=url;if(found.suffix){name='assets/'+(await assetHashAsync({[url]:data},url)).slice(0,16)+path.extname(found.file).toLowerCase().replace(/[^.a-z0-9]/g,'');mapping[url]=name+found.suffix;}
    assets[name]=data;
    total+=found.stat.size;taken=true;
    if(!imageName(found.file))attachments[name]={...attachments[name],title:attachments[name]?.title||shown.get(url)?.find(Boolean)||path.basename(found.file)};
   }catch(error){if(/^ARCHIVE_RAW/.test(error.code||''))throw error;leave('unreadable');}
  }
  if(!taken&&!found.absolute&&(!dir||path.relative(from,dir)))mapping[url]=linkTo(found.file,dir)+found.suffix;
 }
 // A Notepad shows an <img> tag as text: its file stays where it is.
 const tags=Object.create(null);for(const url of new Set(htmlUrls(doc.text))){const found=await linkTarget(url,from).catch(()=>null);if(!found)continue;leftOut({url,name:path.basename(found.file),why:'html',file:found.file},found.real||found.file);if(!found.absolute&&(!dir||path.relative(from,dir)))tags[url]=linkTo(found.file,dir)+found.suffix;}
 return {...doc,text:Object.keys(mapping).length?rewriteAll(rewriteHtml(doc.text,tags),mapping):rewriteHtml(doc.text,tags),assets,meta:{...doc.meta,...(Object.keys(attachments).length?{attachments}:{})}};
}
// Convert to NoteMind note (§8.1 rule 6), also for Import and for a .md that joins a project: the legacy reader supplies a version 1 companion's
// metadata and ink, and every file in its folder that the text links to comes along. The .md and its folder are not touched.
async function noteFromMarkdown(file,{left=[],dir=path.dirname(file)}={}){
 const {readLimited}=require('../main/read-limited.cjs'),codec=textCodec(await readLimited(file,200*1024*1024,'The Markdown file is too large.'));
 if(codec.bytewise)throw Error('"'+path.basename(file)+'" is not UTF-8 text. Some of its characters would be lost in a Notepad. Save it as UTF-8 first.');
 const doc=await read(file,codec.text),linked=new Set(references(doc.text)),inks=new Set(require('./markdown-metadata.cjs').referencedAssets(doc.meta));
 // A link to another note stays a link. The legacy reader also looks for strokes beside every link: beside anything but a picture they are none.
 for(const name of Object.keys(doc.assets))if(NOTES.test(name)||name.endsWith('.json')&&!linked.has(name)&&!inks.has(name)&&!imageName(name.slice(0,-5))){delete doc.assets[name];if(doc.meta?.attachments)delete doc.meta.attachments[name];}
 return canonicalAsync(await withLinkedFiles(doc,path.dirname(file),{left,dir}));
}
// The question before a Notepad is made of the .md at `file` without all of what `left` names. The first button goes on, Cancel is the default.
const leftQuestion=(left,file,action)=>({type:'warning',title:action,message:'The Notepad will not have every file "'+path.basename(file)+'" links to.',detail:leftText(left)+'\n\nThe links stay in the text.',buttons:[action,'Cancel'],defaultId:1,cancelId:1,noLink:true});
// What `left` says, for a dialog.
function leftText(left){
 const why={missing:'was not found',large:'is too large for a Notepad',unreadable:'could not be read',html:'is in an <img> tag, which a Notepad shows as text',outside:'is not in the folder of the Markdown file',special:'is not an ordinary file'},whole=['outside','special'],named=new Map();for(const item of left)named.set(item.name,(named.get(item.name)||new Set()).add(item.url));
 // Two files of one name are told apart by their links, as the text has them.
 const lines=[...new Map(left.map(item=>[item.url,'• "'+(whole.includes(item.why)?item.file:named.get(item.name).size>1?item.url:item.name)+'" '+why[item.why]])).values()];
 return lines.length>12?[...lines.slice(0,11),'• and '+(lines.length-11)+' more'].join('\n'):lines.join('\n');
}

async function scopedAssets(run){
 const codec=require('./archive-codec.cjs');if(codec.hasRawAssetScope())return run();
 const owner=crypto.randomUUID(),lease=await codec.preflightRawAssets([],{owner});let failed=false;
 try{return await lease.run(run);}catch(error){failed=true;throw error;}
 finally{try{await lease.release();await codec.releaseRawAssets(owner);}catch(error){if(!failed&&!['ARCHIVE_RAW_LEASE_LOST','ARCHIVE_RAW_ASSET_MISSING'].includes(error.code))throw error;}}
}
async function absent(file){if(await readExisting(file)!==null)throw Object.assign(Error('An item already exists at '+file),{code:'EEXIST'});}
// A duplicate of a password protected note has the same password: it is encrypted from its first byte, the temporary file too.
async function duplicateSealed(source,target,salt){
 const seal=require('./nm-seal.cjs');await seal.require(source);
 const bytes=await require('./nm-document.cjs').duplicateBytes(source,{id:crypto.randomUUID()});
 await absent(target);seal.cover(target,salt);
 try{await require('./nm-project-import.cjs').writeNew(target,bytes);}
 catch(error){if(await fs.lstat(target).then(()=>false,()=>true))seal.uncover(target);else await seal.adopt(target);throw error;}
}
// A .md as text, and the way back, which gives every byte again: UTF-8, UTF-16 by its mark, or else one character a byte, so that a
// file in any other encoding changes in its repointed links only.
function textCodec(bytes){
 const utf16=big=>({encode:text=>{const out=Buffer.from(text,'utf16le');return big?out.swap16():out;},decode:()=>(big?Buffer.from(bytes).swap16():bytes).toString('utf16le')});
 const mark=bytes.length%2?null:bytes[0]===0xff&&bytes[1]===0xfe?utf16(false):bytes[0]===0xfe&&bytes[1]===0xff?utf16(true):null;
 for(const codec of [mark,{encode:text=>Buffer.from(text,'utf8'),decode:()=>bytes.toString('utf8')}])if(codec){const text=codec.decode();if(codec.encode(text).equals(bytes))return {text,encode:codec.encode};}
 return {text:bytes.toString('latin1'),encode:text=>Buffer.from(text,'latin1'),bytewise:true};
}
// The pictures folder of `source` as a link may spell it, and the name it has at `target`: null where the link leads elsewhere or may stay.
function folderChange(source,target,bytewise){
 // The file may have been renamed in upper and lower case only, and exFAT and HFS+ list its name decomposed: a link that spells the
 // folder another way still leads into it. One that already spells the new name, but for the Unicode form, stays as it is.
 const own=modeFolder(source),next=modeFolder(target),from=path.join(path.dirname(source),own),{keyPath}=require('../main/path-key.cjs'),nfc=name=>name.normalize('NFC'),same=process.platform==='darwin'?nfc:name=>name;
 const leads=name=>name===own||nfc(name).toLowerCase()===nfc(own).toLowerCase()&&keyPath(path.join(path.dirname(source),name))===keyPath(from);
 return name=>{
  // Read a byte a character, a UTF-8 name in the link comes apart, and one in Windows-1252 has other dashes and quotes.
  if(bytewise&&!leads(name)&&!/[^\x00-\xff]/.test(name)){const raw=Buffer.from(name,'latin1');name=[raw.toString('utf8'),new TextDecoder('windows-1252').decode(raw)].find(leads)??name;}
  // On a Mac the two Unicode forms are one name; elsewhere a link in the old form would lead nowhere.
  return !leads(name)||(name===own?own===next:same(name)===same(next))?null:name===own?next:same(next);
 };
}
// The links in `text` that lead into the pictures folder of `source` and need another folder name, each as a change to the link as it
// is written: the folder is replaced and everything after it stays, escapes, query and fragment too.
function repointed(text,source,target,bytewise){
 const decode=url=>{try{return decodeURIComponent(url);}catch{return url;}},change=folderChange(source,target,bytewise);
 const mapping={};
 for(const url of references(text)){
  const slash=process.platform==='win32'?/[\\/]/:'/',parts=decode(url).split(slash);let at=0;while(parts[at]==='.')at++;   // other editors begin such a link with ./
  if(at>=parts.length-1)continue;
  const moved=change(parts[at]);if(moved===null)continue;
  const through=parts.slice(0,at+1).join('/'),folder=destination(moved);
  mapping[url]=written=>{
   for(const {index:end} of written.matchAll(/\/|%2f|\\\/|&(?:#0*47|#x0*2f|sol);|\\|%5c|&(?:#0*92|#x0*5c|bsol);/gi))if(decode(md.normalizeLink(md.utils.unescapeAll(written.slice(0,end)))).split(slash).join('/')===through)return written.slice(0,end).replace(/[^/]*$/,()=>folder)+written.slice(end);
   // None of its slashes ends the folder as it is written: the link is written anew.
   return [...parts.slice(0,at),folder,...parts.slice(at+1).map(part=>encodeURIComponent(part).replace(/[()]/g,c=>'%'+c.charCodeAt(0).toString(16)))].join('/');
  };
 }
 return mapping;
}
// NoteMind shows <img src="Name.assets/…"> as text, but other programs show the picture: the src of each such tag in `text`, as
// {start,end,quote} around its value. A tag in code, in a comment or in a script is none, and one that cannot be placed for sure is left out.
const HTML_MEDIA=/<(?:img|video|audio|source)(?![\w-])/gi;
function htmlTag(text,at){
 const tag=/<[a-z]+/iy;tag.lastIndex=at;if(!tag.test(text))return null;
 const part=/\s*(?:(\/?>)|\/|([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?)/y;let src=null;
 for(part.lastIndex=tag.lastIndex;;){
  const from=part.lastIndex,found=part.exec(text);if(!found||part.lastIndex===from)return null;
  if(found[1])return {end:part.lastIndex,src};
  const value=found[3]??found[4]??found[5];
  if(found[2].toLowerCase()==='src'&&value!==undefined&&!src)src={start:part.lastIndex-value.length-(found[5]===undefined?1:0),end:part.lastIndex-(found[5]===undefined?1:0),quote:found[3]!==undefined?'"':found[4]!==undefined?"'":''};
 }
}
// Where a tag begins in `text` -> what the parser makes of it there: with `html` the tag where it is one, without it true where it
// is plain text, else null (code, a comment, the text in place of a picture). A block whose tags cannot be counted off against the text is left out.
function htmlPlaces(text,html){
 const parser=Object.create(md);parser.options={...md.options,html};
 const places=new Map(),tokens=parser.parse(text.replace(/\0/g,'\ufffd'),{}),count=content=>[...String(content||'').matchAll(HTML_MEDIA)].length;
 const inline=(children,out,dead)=>{for(const child of children){
  if(child.children?.length)inline(child.children,out,dead||child.type==='image');
  else if(!dead&&html&&child.type==='html_inline'&&count(child.content)===1&&child.content.search(HTML_MEDIA)===0)out.push(child.content);
  else for(let i=count(child.content);i>0;i--)out.push(!dead&&!html&&child.type==='text'||null);
 }};
 const block=(content,out)=>{const dead=[...content.matchAll(/<!--[\s\S]*?(?:-->|$)|<(script|style|textarea|title|xmp|plaintext)(?![\w-])[\s\S]*?(?:<\/\1\s*>|$)/gi)].map(found=>[found.index,found.index+found[0].length]);
  for(const found of content.matchAll(HTML_MEDIA)){const tag=dead.some(([from,to])=>found.index>=from&&found.index<to)?null:htmlTag(content,found.index);out.push(tag&&content.slice(found.index,tag.end));}};
 const starts=[0];for(const found of text.matchAll(/\r\n?|\n/g))starts.push(found.index+found[0].length);starts.push(text.length);
 for(let i=0;i<tokens.length;i++){
  const first=tokens[i];if(first.level!==0||!first.map)continue;
  let last=i;if(first.nesting===1)for(let depth=1;depth&&++last<tokens.length;)depth+=tokens[last].nesting;
  const expected=[];for(const token of tokens.slice(i,last+1)){if(token.type==='inline')inline(token.children||[],expected);else if(token.type==='html_block')block(token.content,expected);else if(!token.children)for(let n=count(token.content)+count(token.info);n>0;n--)expected.push(null);}
  i=last;
  const from=starts[first.map[0]],to=starts[Math.min(first.map[1],starts.length-1)],found=[...text.slice(from,to).matchAll(HTML_MEDIA)];
  if(found.length===expected.length)found.forEach((tag,n)=>places.set(from+tag.index,expected[n]));
 }
 return places;
}
function htmlSources(text){
 if(!/<(?:img|video|audio|source)/i.test(text))return [];
 const sources=[],plain=text=>text.replace(/\r\n?/g,'\n');
 try{
  // Both readings must agree: a tag for a program that knows HTML, and no code for one that does not.
  const shown=htmlPlaces(text,false);
  for(const [at,written] of htmlPlaces(text,true)){const tag=written&&shown.get(at)&&htmlTag(text,at);if(tag?.src&&plain(text.slice(at,tag.end))===written)sources.push(tag.src);}
 }catch{return [];}
 return sources;
}
const entities=value=>value.includes('&')?md.utils.unescapeAll(value.replace(/\\/g,'\\\\')):value;
// Each %20 as what it stands for; a % that begins none stays.
const unpercent=text=>text.replace(/(?:%[0-9a-f]{2})+/gi,run=>{try{return decodeURIComponent(run);}catch{return run;}});
// `text` with the pictures folder of `source` renamed to that of `target` in its <img> tags.
function repointHtml(text,source,target,bytewise){
 const change=folderChange(source,target,bytewise);
 for(const {start,end,quote} of htmlSources(text).reverse()){
  const written=text.slice(start,end),found=/^((?:\.(?:\/|\\))*)([^\/\\]+)(?=[\/\\].)/.exec(process.platform==='win32'?written:written.replace(/\\/g,'\0'));if(!found)continue;
  const name=written.slice(found[1].length,found[0].length);let plain=entities(name);try{plain=decodeURIComponent(plain);}catch{}
  const moved=change(plain);if(moved===null)continue;
  // Written as the old name was: with %20 where it had them, and always so where no quotes hold a space or the encoding of the file is not known.
  const coded=bytewise||!quote||/%[0-9a-f]{2}/i.test(written)&&!/\s/.test(written),escaped={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
  const folder=(coded?encodeURIComponent(moved):moved.replace(/[%#?]/g,c=>'%'+c.charCodeAt(0).toString(16).toUpperCase())).replace(quote==='"'?/[&<>"]/g:quote?/[&<>']/g:/[&<>"']/g,c=>escaped[c]);
  text=text.slice(0,start+found[1].length)+folder+text.slice(start+found[0].length);
 }
 return text;
}
// `text` with every link into the pictures folder of `source` leading into that of `target`; the same text when none does.
const repoint=(whole,source,target,bytewise)=>inBody(whole,text=>{const mapping=repointed(text,source,target,bytewise);return repointHtml(Object.keys(mapping).length?rewriteAll(text,mapping):text,source,target,bytewise);});
const fold=name=>name.normalize('NFC').toLowerCase();
// `name` as the folder that lists `listed` has it: a drive that finds a name in another case or Unicode form lists it in its own.
const asListed=(name,listed)=>listed.includes(name)?name:listed.find(other=>fold(other)===fold(name));
// The pictures folders in `dir` that the links and <img> tags in `text` lead into, each with the files there that they name.
async function pictureFolders(text,dir,listed,bytewise){
 const found=new Map();
 for(const url of [...references(text),...htmlSources(text).map(({start,end})=>entities(text.slice(start,end)))]){
  const part=unpercent(url).split(process.platform==='win32'?/[\\/]/:'/');while(part[0]==='.')part.shift();if(part.length<2)continue;
  const names=[part[0]],file=part.slice(1).join('/');if(bytewise&&!/[^\x00-\xff]/.test(part[0])){const raw=Buffer.from(part[0],'latin1');names.push(raw.toString('utf8'),new TextDecoder('windows-1252').decode(raw));}
  for(const name of names)if(/\.assets$/i.test(name))for(const at of new Set([file,file.replace(/[?#].*$/,'')]))if(await ownEntry(path.join(dir,name,at),dir)){const folder=asListed(name,listed);if(folder)found.set(folder,(found.get(folder)||new Set()).add(at));}
 }
 return found;
}
// Does `text` name `folder`, in a link of any form (HTML and front matter too)? A longer name that ends in it is another folder.
function naming(folder,listed){
 const name=fold(folder),longer=listed.map(fold).filter(other=>other!==name&&other.endsWith(name));
 return text=>{text=fold(unpercent(md.utils.unescapeAll(text)));for(const other of longer)text=text.replaceAll(other,'\0');return text.includes(name);};
}
const refused=to=>Object.assign(Error('The folder "'+path.basename(to)+'" already exists there, and the pictures of this file need that name.'),{code:'EEXIST',path:to});
// What the file at `from` needs in `home` out of the folders in `found` beside it: new place -> original, without what is there already, which has
// to be the same. The folders stay as they are: another file, beside them or below, may show pictures in them too. `shown` null: all of a folder.
async function bringing(found,from,home,named=folder=>folder){
 const dir=path.dirname(from),own=[modeFolder(from),sidecarFolder(from),legacyFolder(from)].map(fold),copies=new Map();
 for(const [folder,shown] of found){
  // Its folder from an older NoteMind (notemind.json) also holds the ink of its drawings: all of it comes along.
  const all=!shown||own.includes(fold(folder))&&await fs.stat(path.join(dir,folder,'notemind.json')).then(stat=>stat.isFile(),()=>false);
  for(const file of all?await fs.readdir(path.join(dir,folder),{recursive:true}):shown){
   const inside=path.normalize(file);if(inside.split(path.sep)[0]==='..'||path.isAbsolute(inside))continue;
   const to=path.join(home,named(folder),inside),source=all?path.join(dir,folder,inside):(await ownFile(path.join(dir,folder,inside),dir))?.real;if(!source||!(await fs.stat(source).catch(error=>{if(error.code==='ENOENT')return null;throw error;}))?.isFile())continue;
   const held=await readExisting(to);
   if(held===null)copies.set(to,source);
   else if(!held.equals(await fs.readFile(source)))throw refused(path.join(home,named(folder)));
  }
 }
 return copies;
}
// `text` of a .md that goes from `source` to another folder: its links and <img> tags to files that stay lead back to them. Not those into the pictures
// folders in `along`, which go with it, and not a dead link, which may find its file at the new place. Resolves to {text, files}: what they lead to.
async function relinked(text,source,target,[own,...along]){
 const from=path.dirname(source),dir=path.dirname(target),taken=new Set(along.map(fold)),mapping=Object.create(null),files=new Set();
 const body=bodyOf(text);
 for(const url of new Set([...references(body),...htmlUrls(body)])){
  let first=keep().decoded(url);while(/^\.[\\/]/.test(first))first=first.slice(2);const folder=fold(first.split(process.platform==='win32'?/[\\/]/:'/')[0]);if(folder===fold(own))continue;
  const found=await linkTarget(url,from).catch(()=>null);if(!found||found.absolute||found.inside&&taken.has(folder))continue;
  if(path.relative(found.file,source))files.add(found.file);
  mapping[url]=path.relative(found.file,source)?linkTo(found.file,dir)+found.suffix:destination(path.basename(target))+found.suffix;
 }
 return Object.keys(mapping).length?{text:inBody(text,body=>rewriteAll(rewriteHtml(body,mapping),mapping)),files:[...files]}:{text,files:[]};
}
// The .md at `file` links to `from`, which is at `to` now: the link follows it. Nothing else in the file changes, and it keeps its date.
async function follow(file,from,to){
 const bytes=await fs.readFile(file),codec=textCodec(bytes),{keyPath,pathText}=require('../main/path-key.cjs'),dir=path.dirname(file),mapping=Object.create(null),gone=keyPath(from);
 const body=bodyOf(codec.text);
 for(const url of new Set([...references(body),...htmlUrls(body)])){
  const part=url.replace(/[?#].*$/,''),place=places.place(part,dir);if(!place?.file||place.never||place.absolute&&!/^file:/i.test(url))continue;
  const at=place.file,there=await places.reach(at,dir).catch(()=>null);if(!there||there.never)continue;const key=pathText(there.real);if(key===gone||key.startsWith(gone+path.sep))mapping[url]=linkTo(path.join(to,path.relative(from,at)),dir)+url.slice(part.length);
 }
 if(!Object.keys(mapping).length)return;
 const out=codec.encode(inBody(codec.text,body=>rewriteAll(rewriteHtml(body,mapping),mapping)));if(out.equals(bytes))return;
 const {atime,mtime}=await fs.stat(file);await replaceIfUnchanged(file,out,{sha256:crypto.createHash('sha256').update(bytes).digest('hex'),bytes:bytes.length});await fs.utimes(file,atime,mtime).catch(()=>{});
}
// What the .md files in the folder `source` need when it goes to `target`: a relative link that leads out of the folder it is in leads somewhere else
// from there. [{name, bytes, out, leads}], `out` null when nothing changes, `leads` the files outside that it links to.
async function folderLinks(source,target){
 const found=[];
 for(const entry of await fs.readdir(source,{recursive:true,withFileTypes:true})){
  if(!entry.isFile()||!markdown(entry.name))continue;
  const file=path.join(entry.parentPath,entry.name),name=path.relative(source,file),bytes=await fs.readFile(file);if(!/\.\0?\.|%2e/i.test(bytes.toString('latin1')))continue;
  const codec=textCodec(bytes),body=bodyOf(codec.text),from=path.dirname(file),dir=path.dirname(path.join(target,name)),mapping=Object.create(null),leads=[];
  for(const url of new Set([...references(body),...htmlUrls(body)])){
   if(!keep().decoded(url).split(/[\\/]/).includes('..'))continue;
   const at=await linkTarget(url,from).catch(()=>null);if(!at||at.absolute||at.never)continue;
   const along=places.within(source,at.file),goes=along?path.join(target,path.relative(source,at.file)):at.file;if(!along)leads.push(at.file);
   if(places.place(url.slice(0,url.length-at.suffix.length),dir)?.file!==goes)mapping[url]=linkTo(goes,dir)+at.suffix;
  }
  const out=Object.keys(mapping).length?codec.encode(inBody(codec.text,body=>rewriteAll(rewriteHtml(body,mapping),mapping))):null;found.push({name,bytes,out:out&&!out.equals(bytes)?out:null,leads});
 }
 return found;
}
// Moves a folder with the .md files in it. Resolves to what the way back needs: `texts` {name -> {sha256, bytes}}, what each of them is now and was before.
async function moveFolder(source,target,took){
 const plan=await folderLinks(source,target),done=[],texts=new Map(),{moveEntry}=require('./move-entry.cjs');
 // One that is as the last move left it gets back every byte it had before that.
 for(const item of plan){const last=took?.texts?.get(item.name);if(last&&last.sha256===digest(item.bytes))item.out=last.bytes.equals(item.bytes)?null:last.bytes;}
 await moveEntry(source,target);
 const write=async(item,from,to)=>{const file=path.join(target,item.name),{atime,mtime,mode}=await fs.stat(file),shut=!(mode&0o200);
  if(shut)await fs.chmod(file,mode&0o777|0o200);   // a read-only one is moved like any other, and stays read-only
  try{await replaceIfUnchanged(file,to,{sha256:digest(from),bytes:from.length});}finally{await fs.utimes(file,atime,mtime).catch(()=>{});await fs.chmod(file,mode&0o777).catch(()=>{});}};
 for(const item of plan){
  texts.set(item.name,{sha256:digest(item.out||item.bytes),bytes:item.bytes});if(!item.out)continue;
  try{await write(item,item.bytes,item.out);done.push(item);}
  catch(error){
   const failed=Error('The links in "'+path.basename(item.name)+'" lead out of the folder and could not be changed, so the folder was not moved: '+String(error.message).replace(/\.$/,'')+'.',{cause:error});
   try{for(const changed of done)await write(changed,changed.out,changed.bytes);await moveEntry(target,source);}catch(cleanup){failed.moveCleanupError=cleanup.message;}
   throw failed;
  }
 }
 return {texts,leads:plan.flatMap(({name,leads})=>leads.map(to=>({name,to})))};
}
// The files in pictures folders that the Markdown files in `dir` but `self` show, or null when one of those cannot be read. `folder`: only that one
// matters, so a file that does not name it is not taken apart (that is slow, and there can be thousands beside it).
async function shownIn(dir,{self,folder}={}){
 const listed=await fs.readdir(dir),{keyPath}=require('../main/path-key.cjs'),shown=new Set(),left=listed.filter(name=>markdown(name)&&name!==self),names=folder&&naming(folder,listed);let whole=true;
 const look=async()=>{
  for(let name;whole&&(name=left.pop());){
   const bytes=await fs.readFile(path.join(dir,name)).catch(()=>null);if(!bytes){whole=false;return;}
   if(!/assets/i.test(bytes.toString('latin1'))&&!bytes.includes(0))continue;
   const codec=textCodec(bytes);if(names&&!codec.bytewise&&!names(codec.text))continue;
   for(const [folder,files] of await pictureFolders(codec.text,dir,listed,codec.bytewise))for(const file of files)shown.add(keyPath(path.join(dir,folder,file)));
  }
 };
 await Promise.all(Array.from({length:16},look));return whole?shown:null;
}
// May a Markdown file in Recently Deleted need the pictures folder `folder` when it is restored? `deleted` resolves to those files: {path} is where each
// one had its pictures beside it, {saved} its copy. What cannot be told counts as yes: a folder too many is no harm, a missing picture is.
async function awaited(folder,deleted){
 if(!deleted)return false;
 try{
  const {keyPath}=require('../main/path-key.cjs'),dir=path.dirname(folder),home=keyPath(dir),keys=new Map(),near=[];
  for(const item of await deleted()){const at=path.dirname(item.path);if(!keys.has(at))keys.set(at,keyPath(at));if(markdown(item.path)&&keys.get(at)===home)near.push(item.saved);}
  if(!near.length)return false;
  const listed=await fs.readdir(dir),name=asListed(path.basename(folder),listed)||path.basename(folder),names=naming(name,listed);
  for(const saved of near){
   if((await fs.stat(saved)).isDirectory())continue;
   const {text,bytewise}=textCodec(await fs.readFile(saved));if(names(text)||(await pictureFolders(text,dir,listed,bytewise)).has(name))return true;
  }
  return false;
 }catch{return true;}
}
// A move resolves to what it made at the new place: the pictures folder that went along (`folders`), copies of pictures the file shows out of other
// folders (`files`, each with its original, and `made`, the folders made for them), and which those pictures are (`shown`). `own` is where its own folder
// is now, `stayed` whether the old place has it too, `foreign` one of its name there that is not its own: it was there before, or holds copies.
// `before` are the file's bytes, or null when they moved as they were. `took` is that of the move this one takes back. For a folder see moveFolder.
async function copyInScope(source,target,{duplicate=false,move=false,took=null,deleted=null}={}){
 if(duplicate&&/\.(nm|wm)$/i.test(source)&&/\.(nm|wm)$/i.test(target)){
  const salt=await require('./nm-seal.cjs').sealedId(source);if(salt)return duplicateSealed(source,target,salt);
  if(await require('./nm-document.cjs').kind(source)==='v2'){await replaceIfUnchanged(target,await require('./nm-document.cjs').duplicateBytes(source,{id:crypto.randomUUID()}),null);return;}   // docs/NM-FORMAT-v2.md
  const bytes=await require('../main/read-limited.cjs').readLimited(source,200*1024*1024,'The Notepad is too large to duplicate.'),input=bytes.byteOffset===0&&bytes.byteLength===bytes.buffer.byteLength?bytes:Uint8Array.from(bytes),duplicated=await require('./archive-codec.cjs').duplicateArchiveOwned(input,{id:crypto.randomUUID()});
  await replaceIfUnchanged(target,duplicated,null);
  return;
 }
 if(!markdown(source)||!markdown(target)||(await fs.stat(source)).isDirectory()){
  if(move&&(await fs.lstat(source)).isDirectory())return moveFolder(source,target,took);
  if(move)await require('./move-entry.cjs').moveEntry(source,target);else await fs.cp(source,target,{recursive:true,force:false,errorOnExist:true});return;
 }
 return withFileLock(source,async()=>{
  const {briefly}=require('./nm-working.cjs'),{copyChecked,setAside,stamps,remove,byName}=require('./move-entry.cjs'),sourceIdentity=await fs.lstat(source,{bigint:true}),bytes=await briefly(()=>afresh(()=>fs.readFile(source)));
  const sameSource=stat=>stat.dev===sourceIdentity.dev&&stat.ino===sourceIdentity.ino&&stat.size===sourceIdentity.size&&stat.mtimeNs===sourceIdentity.mtimeNs&&stat.ctimeNs===sourceIdentity.ctimeNs;
  const checkSource=async()=>{if(!sameSource(await fs.lstat(source,{bigint:true}))||!bytes.equals(await afresh(()=>fs.readFile(source)))||!sameSource(await fs.lstat(source,{bigint:true})))throw Error('The file changed while it was being moved. Try again.');};
  // Markdown mode: the bytes move as they are. A <name>.assets folder beside the file follows it, and only the links into it are repointed.
  await absent(target);let publication,out=bytes,copies=new Map(),others=[],shown=[],now=null,foreign=null,spare=null,leads=[];const companions=[],files=[],made=[],home=path.resolve(path.dirname(target)),{keyPath}=require('../main/path-key.cjs'),hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex'),taken=place=>fs.stat(place).then(()=>true,()=>false);
  {const own=modeFolder(source),from=path.join(path.dirname(source),own),to=path.join(path.dirname(target),modeFolder(target)),codec=textCodec(bytes),text=codec.text;
   const away=keyPath(path.dirname(from))!==keyPath(path.dirname(to));
   // What a move had to leave behind (a picture in use) is there with the same pictures: the file goes to them, and nothing is copied.
   const same=async(from,to)=>{const {contents}=require('./move-entry.cjs');try{return await contents(from)===await contents(to);}catch{return false;}};
   // Everything of the one folder is in the other.
   const within=async(from,to)=>{const {contents}=require('./move-entry.cjs');try{const held=new Set((await contents(to)).split('\n'));return (await contents(from)).split('\n').every(line=>held.has(line));}catch{return false;}};
   // Two folders of that name are parts of one where they have a picture in common and none that differs: another file that shows some of them went there before.
   const parts=async(from,to)=>{const {contents}=require('./move-entry.cjs');try{const [a,b]=(await Promise.all([contents(from),contents(to)])).map(text=>new Map(text.split('\n').map(line=>line.split('\0')))),both=[...a.keys()].filter(name=>b.has(name));return both.every(name=>a.get(name)===b.get(name))&&both.some(name=>a.get(name)!=='folder');}catch{return false;}};
   const beside=place=>fs.stat(place).then(x=>x.isDirectory(),()=>false),holds=from!==to&&await beside(from),listed=/assets/i.test(text)&&(holds||move&&away)?await fs.readdir(path.dirname(source)).catch(()=>[]):[];
   const links=listed.length?await pictureFolders(text,path.dirname(source),listed,codec.bytewise):new Map(),unchanged=took?.sha256===hash(bytes),mine=!took||(unchanged?took.own===from:took.foreign!==from),linked=mine&&links.delete(asListed(own,listed)),key=(name,file)=>fold(name)+'/'+file;
   // Taken back with the text it was moved with, a file has no more pictures than it had before: one that a dead link happened to find there stays there.
   if(unchanged)for(const [name,files] of links){for(const file of files)if(!took.shown.includes(key(name,file))&&!took.folders.some(place=>path.basename(place)===name))files.delete(file);if(!files.size)links.delete(name);}
   shown=[...new Set([...unchanged?took.shown:[],...[...links].flatMap(([name,files])=>[...files].map(file=>key(name,file)))])];
   // With its pictures in another folder, one of its name that it does not name is not its own: it stays where it is. A move back takes its own if it came along.
   if(holds&&mine&&(linked||naming(own,listed)(text)||(took?took.own===from:!links.size||codec.bytewise||await taken(path.join(from,'notemind.json'))))){
    const there=await taken(to);
    if(!there||await same(from,to)){const next=repoint(text,source,target,codec.bytewise);if(next!==text)out=codec.encode(next);if(!there)companions.push({from,to});else if(took?.folders.includes(from))spare={from,within:()=>within(from,to)};now=to;}
    // One that stayed when the move took a copy gets what was added to the copy since.
    else if((took?.stayed||away&&!took?.folders.includes(from))&&await parts(from,to)){out=codec.encode(repoint(text,source,target,codec.bytewise));copies=await bringing([[own,null]],source,home,()=>modeFolder(target));now=to;if(took?.stayed)spare={from,within:()=>within(from,to)};}
    // In another folder its links would lead into the pictures that are there already, and its own would stay behind.
    else if(away&&repoint(text,source,from+'.md',codec.bytewise)!==text){
     if(!took)throw refused(to);
     // A move back never fails for that: its own gets a free name beside the other.
     let free,i=2;do free=path.join(path.dirname(target),modeStem(target)+' '+i++ +path.extname(target));while(await taken(free)||await taken(path.join(path.dirname(free),modeFolder(free)))||[...links.keys()].some(name=>fold(name)===fold(modeFolder(free))));
     out=codec.encode(repoint(text,source,free,codec.bytewise));now=path.join(path.dirname(free),modeFolder(free));companions.push({from,to:now});
    }}
   if(unchanged&&now===to)out=took.before||bytes;   // byte for byte, also a dead link that happened to have the other name
   if(now!==to&&(await taken(to)||[...links.keys()].some(name=>fold(name)===fold(path.basename(to)))))foreign=to;
   if(move&&away){
    // A folder that was given a free name (above) goes back as it came.
    for(const place of took?.folders||[]){const name=path.basename(place),next=path.join(home,name);if(place!==from&&await beside(place)&&!await taken(next)){companions.push({from:place,to:next});links.delete(name);}}
    for(const name of links.keys())if(companions.some(item=>keyPath(item.to)===keyPath(path.join(home,name))))throw refused(path.join(home,name));
    copies=new Map([...copies,...await bringing(links,source,home)]);others=[...links.keys()].map(name=>path.join(path.dirname(source),name));
    // Its links to files that stay lead back to them. Taken back unchanged, the text is what it was before, byte for byte.
    if(unchanged){leads=took.leads||[];if(leads.length&&took.before&&out===bytes)out=took.before;}
    else{const next=await relinked(text,source,target,[own,...links.keys()]);leads=next.files;if(next.text!==text)out=codec.encode(now?repoint(next.text,source,now.slice(0,-7)+'.md',codec.bytewise):next.text);}
   }else if(away){const next=await relinked(text,source,target,[own]);if(next.text!==text)out=codec.encode(now?repoint(next.text,source,target,codec.bytewise):next.text);}}
  // exFAT and FAT32 give an empty file a new number at its new name; one empty file is as good as another.
  const targetOwned=async()=>{if(!publication)return false;const matches=stat=>stat.isFile()&&!stat.isSymbolicLink()&&stat.dev===publication.dev&&(!publication.bytes||stat.ino===publication.ino)&&Number(stat.size)===publication.bytes;try{if(!matches(await fs.lstat(target,{bigint:true})))return false;const current=await require('../main/source-file-revision.cjs').sourceFileRevision(target);return current?.bytes===publication.bytes&&current.sha256===publication.sha256&&matches(await fs.lstat(target,{bigint:true}));}catch(error){if(error.code==='ENOENT'||/changed while/.test(error.message))return false;throw error;}};
  if([...companions.map(item=>item.from),...others].some(from=>{const inside=path.relative(keyPath(from),keyPath(path.dirname(target)));return !/^\.\.(?:[\\/]|$)/.test(inside)&&!path.isAbsolute(inside);}))throw Error('A file cannot be moved into the folder of its own pictures.');
  const inUse=(used,folder)=>!used||[...used].some(file=>!path.relative(keyPath(folder),file).startsWith('..'));
  // Its folder is copied, and stays as well, when another Markdown file beside it shows a picture in it, or one in Recently Deleted would.
  if(move)for(const item of companions)item.stays=inUse(await shownIn(path.dirname(source),{self:path.basename(source),folder:path.basename(item.from)}),item.from)||await awaited(item.from,deleted);
  await checkSource();
  const drop=async(files,made)=>{let failed;for(const file of files)await remove(file).catch(error=>{failed=error;});for(const folder of [...made].sort((a,b)=>b.length-a.length))await fs.rmdir(folder).catch(()=>{});if(failed)throw failed;};   // a folder goes only when it is empty
  const uncopy=async()=>{for(const item of companions)if(item.stamps)await remove(item.to);await drop(files,made);};
  const alike=async(a,b)=>{const [x,y]=await Promise.all([readExisting(a),readExisting(b)]).catch(()=>[]);return !!x&&!!y&&x.equals(y);};
  try{
   for(const item of companions)item.stamps=await copyChecked(item.from,item.to);
   for(const [to,from] of copies){
    if(await alike(from,to))continue;   // one picture named in two ways
    for(let at=path.dirname(to);at!==home&&!await taken(at);at=path.dirname(at))made.push(at);
    await fs.mkdir(path.dirname(to),{recursive:true});await copyChecked(await fs.realpath(from).catch(()=>from),to);files.push(to);
   }
  }catch(error){await uncopy().catch(cleanup=>{error.moveCleanupError=cleanup.message;});throw error;}
  try{await replaceIfUnchanged(target,out,null,{afterCommit:async receipt=>{
    publication=receipt;
    // A network share gives a file another number with its name: from here on it is the one it has there.
    if(receipt.landed){const {dev,ino,mtimeNs}=await fs.lstat(target,{bigint:true});if(mtimeNs===receipt.mtimeNs)publication={...receipt,dev,ino};}
    if(!await targetOwned())throw Error('The destination changed outside NoteMind. Both files remain in place.');}});}
  catch(error){if(!error.notemindFileCommitted)await uncopy().catch(cleanup=>{error.moveCleanupError=cleanup.message;});throw error;}
  if(!move)return;
  const pictures=[];
  try{
   await checkSource();if(!await targetOwned())throw Error('The move destination changed outside NoteMind. Both files remain in place.');
   {const stat=await fs.stat(source);await fs.utimes(target,stat.atime,stat.mtime).catch(()=>{});await fs.chmod(target,stat.mode&0o777).catch(()=>{});}   // the date and the read-only mark stay
   for(const item of companions)if(!item.stays)pictures.push(await setAside(item.from,item.stamps));   // a picture in use stops the move while both are whole
   await briefly(async()=>{const {look,removeOwned}=require('./replace-file.cjs'),now=look(source);await checkSource();if(!await byName(source,async file=>removeOwned(file,now)))throw Error('The file changed while it was being moved. Try again.');});
  }catch(error){
   // The copy goes only while the original, and every folder that went along, is whole at its own name.
   try{
    for(const item of pictures)await item.back();for(const item of companions)if(await stamps(item.from)!==item.stamps)throw Error('The pictures are not as they were, so the copy stays.');
    {
     // Or what another program made of it: a file that is there and that nobody is writing at the moment.
     const {look,same}=require('./replace-file.cjs'),seen=look(source),there=await briefly(()=>afresh(()=>fs.readFile(source)));if(!bytes.equals(there)&&!(there.length&&same(look(source),seen)))throw Error('The original is not as it was, so the copy stays.');
    }
    if(await targetOwned()){await byName(target,file=>fs.unlink(file));await uncopy();}
   }catch(cleanup){error.moveCleanupError=cleanup.message;}
   throw error;
  }
  for(const item of pictures)await item.drop().catch(()=>item.back()).catch(()=>{});
  // So does the copy such a way back had made of its folder, with Redo.
  if(spare)try{if(!inUse(await shownIn(path.dirname(source),{folder:path.basename(spare.from)}),spare.from)&&!await awaited(spare.from,deleted)&&await spare.within())await remove(spare.from);}catch{}
  // The copies the move had made go again, but for one that is not the same any more or that another file there shows by now.
  if(took?.files.length)try{
   const left=path.dirname(source),used=await shownIn(left),gone=[],needed=new Map(),folder=file=>path.join(left,path.relative(left,file).split(path.sep)[0]);
   for(const [file] of took.files)if(!needed.has(folder(file)))needed.set(folder(file),await awaited(folder(file),deleted));
   for(const [file,first] of used?took.files:[])if(!used.has(keyPath(file))&&!needed.get(folder(file))&&await alike(file,first))gone.push(file);
   await drop(gone,took.made);
  }catch{}   // they are only copies
  return {folders:companions.map(item=>item.to),files:files.map(to=>[to,copies.get(to)]),made,shown,own:now,foreign,leads,stayed:companions.some(item=>item.stays),before:out===bytes?null:bytes,sha256:publication.sha256};
 });
}
// A copy has the date of its original on Windows only. Elsewhere it is given to each file, to the millisecond a revision is made of (nm-revision.cjs).
async function dated(from,to){
 if(process.platform==='win32')return;
 for(const name of (await fs.stat(from)).isDirectory()?await fs.readdir(from,{recursive:true}):[''])try{
  const stat=await fs.lstat(path.join(from,name));if(stat.isFile())await fs.utimes(path.join(to,name),stat.atimeMs/1000,(Math.floor(stat.mtimeMs)+.5)/1000);
 }catch{}
}
// A raw copy remains compatible with old snapshots; the adjacent Notepad preserves editable assets.
async function captureInScope(source,saved){
 const stat=await fs.stat(source),run=async()=>{
  if(stat.isFile())await fs.copyFile(source,saved,require('node:fs').constants.COPYFILE_EXCL);else await fs.cp(source,saved,{recursive:true,force:false,errorOnExist:true});
  await dated(source,saved);
  if(!stat.isFile())return;
  try{
   const revision=require('../main/source-file-revision.cjs').sourceFileRevision,options={maxBytes:Number.MAX_SAFE_INTEGER},copied=await revision(saved,options),current=await revision(source,options);
   if(!copied||!current||copied.bytes!==current.bytes||copied.sha256!==current.sha256)throw Error('The file changed while its recovery copy was being made. Try again.');
  }
  catch(error){await fs.rm(saved,{recursive:true,force:true});await fs.rm(saved+'.notemind',{recursive:true,force:true});throw error;}
 };
 return stat.isFile()?withFileLock(source,run):run();
}
// The pictures a deleted Markdown file shows are kept with its copy, for the folder they are in can be renamed, moved or deleted before it is
// restored. In <copy>.notemind, which goes wherever the copy goes. All of them or none: without them the ones at the old place are used.
const keptAt=(saved,file)=>path.join(saved+'.notemind',path.basename(file));
async function keepPictures(source,saved){
 if(!markdown(source)||(await fs.stat(saved)).isDirectory())return;
 const kept=keptAt(saved,source),home=path.dirname(kept);
 try{
  const {text,bytewise}=textCodec(await fs.readFile(saved)),dir=path.dirname(source),listed=/assets/i.test(text)?await fs.readdir(dir):[];
  for(const [to,from] of await bringing(await pictureFolders(text,dir,listed,bytewise),source,home)){
   await fs.mkdir(path.dirname(to),{recursive:true});await fs.copyFile(from,to,require('node:fs').constants.COPYFILE_FICLONE);
   if((await fs.stat(to)).size!==(await fs.stat(from)).size)throw Error('A picture could not be copied.');
  }
 }catch(error){
  await fs.rm(home,{recursive:true,force:true}).catch(()=>{});
  throw Object.assign(Error('The pictures and files of "'+path.basename(source)+'" could not be kept with it, so it was not deleted: '+String(error?.message||error).replace(/\.$/,'')+'.'),{code:error?.code,cause:error});
 }
}
// The raw copy taken by capture holds the exact bytes (up to an old version .notemind was an archive, which is no longer used).
// A Markdown file gets back the pictures kept with its copy. Without those, one restored to another folder (`from` is where it was) would leave
// its pictures behind: it gets copies of those it shows. A picture that is there is never replaced: where one
// differs, those of the note go to a free folder beside it, and its links with them. Resolves to the size of the file when that changed it. The old
// folder is never moved, for another file, or a newer one of the old name in Recently Deleted, may show pictures in it too.
async function restoreInScope(saved,target,from){
 const raw=async()=>{await fs.cp(saved,target,{recursive:true,force:false,errorOnExist:true});await dated(saved,target);},{keyPath}=require('../main/path-key.cjs');
 if(!from||!markdown(from)||!markdown(target)||(await fs.stat(saved)).isDirectory())return raw();
 const folders=async file=>(await fs.readdir(path.dirname(file)).catch(()=>[])).filter(name=>/\.assets$/i.test(name)),kept=await folders(keptAt(saved,from));
 if(kept.length)return restoreWithPictures(saved,target,keptAt(saved,from),kept);
 const listed=keyPath(path.dirname(from))===keyPath(path.dirname(target))?[]:await folders(from);return listed.length?restoreWithPictures(saved,target,from,listed):raw();
}
async function restoreWithPictures(saved,target,from,listed){
 const home=path.resolve(path.dirname(target)),codec=textCodec(await fs.readFile(saved)),made=[];
 const found=await pictureFolders(codec.text,path.dirname(from),listed,codec.bytewise),copies=new Map(),apart=new Map(),there=file=>fs.lstat(file).then(()=>true,()=>false);
 for(const [folder,files] of found){
  const one=new Map([[folder,files]]);const taken=await fs.stat(path.join(home,folder)).then(stat=>!stat.isDirectory(),()=>false);let own=taken?null:await bringing(one,from,home).catch(()=>null);   // also where the one there cannot be read, or is a file
  if(!own){
   const stem=folder.slice(0,-7);let free,i=2;do free=stem+' '+i++ +'.assets';while(await there(path.join(home,free))||[...found.keys(),...apart.values()].some(name=>fold(name)===fold(free)));
   apart.set(folder,free);own=await bringing(one,from,home,()=>free);
  }
  for(const [to,source] of own)copies.set(to,source);
 }
 await absent(target);
 try{
  for(const [to,source] of copies){
   await fs.mkdir(path.dirname(to),{recursive:true});
   try{await fs.copyFile(source,to,require('node:fs').constants.COPYFILE_EXCL);made.push(to);}
   catch(error){if(error.code!=='EEXIST'||!(await fs.readFile(to)).equals(await fs.readFile(source)))throw error;}   // one picture named in two ways
  }
  // A link that does not follow leaves the text as it was: it shows the picture that is there, and the note's own lies beside it.
  let next=codec.text;for(const [folder,free] of apart)next=repoint(next,path.join(path.dirname(from),folder.slice(0,-7)+'.md'),path.join(home,free.slice(0,-7)+'.md'),codec.bytewise);
  if(next!==codec.text){
   const now=await pictureFolders(next,home,await fs.readdir(home),codec.bytewise);
   if([...apart].every(([folder,free])=>!now.has(folder)&&[...found.get(folder)].every(file=>now.get(free)?.has(file)))){
    const out=codec.encode(next);
    const {mode,atime,mtime}=await fs.stat(saved);
    try{await fs.writeFile(target,out,{flag:'wx',mode});await fs.utimes(target,atime,mtime).catch(()=>{});}catch(error){if(error.code!=='EEXIST')await fs.unlink(target).catch(()=>{});throw error;}
    return out.length;
   }
  }
  await fs.cp(saved,target,{force:false,errorOnExist:true});await dated(saved,target);
 }catch(error){
  for(const file of made)await fs.unlink(file).catch(()=>{});
  for(const to of copies.keys())for(let at=path.dirname(to);at!==home;at=path.dirname(at))await fs.rmdir(at).catch(()=>{});   // only what is empty goes
  throw error;
 }
}
const copy=(source,target,options)=>scopedAssets(()=>copyInScope(source,target,options)),capture=(source,saved)=>scopedAssets(()=>captureInScope(source,saved)),restore=(saved,target,from)=>scopedAssets(()=>restoreInScope(saved,target,from));
module.exports={readMode,prepareMode,modeBytes,legacyCompanion,noteFromMarkdown,modeFolder,imageName,markdown,read,prepare,writeMetadata,fileText,canonical,canonicalAsync,references,rewrite,sidecarFolder,copy,capture,keepPictures,restore};
module.exports.legacyFolder=legacyFolder;
Object.assign(module.exports,{storable,restored,restoredOlder,follow,withLinkedFiles,leftText,leftQuestion,rolesOf,strokeBytes,flattenMarked,checkKept,goneOf,missingLinks,putBack,placeFile,linkTarget,linkTo,destination});
module.exports.remapMeta=remapMeta;
module.exports.remapAttributes=remapAttributes;
module.exports.assetMapping=assetMapping;
module.exports.rewriteAll=rewriteAll;
