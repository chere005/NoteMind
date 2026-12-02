// Sync with iCloud: the Notepads in the NoteMind folder (Documents/NoteMind on Mac and Windows) kept the same on every computer
// through the signed-in Apple ID's private CloudKit database, with no iCloud Drive and no iCloud for Windows. Ported from
// ScrollMind's sync (ScrollMind src/core/icloud-sync.mjs) and adapted to files: a Notepad is a file (with a Markdown Notepad's
// picture folders), its name is its place in the NoteMind folder ('/'-separated), and the iCloud copy is the file's own bytes.
// This file is the whole of the sync, with no Electron and no disk in it: the app (src/icloud-sync-service.cjs) hands it the
// NoteMind folder (`host`, src/icloud-sync-host.cjs), its way to CloudKit (`cloud`, src/icloud-web-bridge.cjs), a place to keep
// what was last agreed (`store`) and SHA-256 (`digest`).
//
// Records, all in the private database's default zone, all of record types NoteMind 1.6.0's "Notepads on the web" already made
// (NoteMindFile and NoteMindIndex, see docs/CLOUDKIT-SCHEMA.md), and only fields those already have:
// - NoteMindFile `nmf-<40 hex of sha256("sync:" + syncId)>`, one per Notepad. The fields 1.6.0 wrote stay what the MindSuite web
//   reader reads: path (the name), bytes, modified, sha256, format, text, meta, and the file itself as `file` or ordered 12 MiB
//   `parts`. The sync's own facts go inside `meta` (a JSON string the reader already parses for pinned, tags, id and kind) under
//   `sync`: {format, id, revision, content, deleted (1 = tombstone, no file), device, companions}.
// - NoteMindFile `nmf-<40 hex of sha256("sync:" + syncId + "/" + rel + "@" + sha256)>`: one file of a Markdown Notepad's picture
//   folders (rel is its place beside the Notepad). Named by its content, so it never changes once written. Sync never removes one:
//   a picture record no revision uses any more is harmless storage.
// - NoteMindIndex `notemind-sync`: the list of Notepads ({format, sync: 1, files: [{id, record, name, revision, content, deleted,
//   modified, device, bytes, companions}]}) in its `files` field, so nothing is queried. Merged by revision, written with its tag.
// - NoteMindIndex `notemind-index`: 1.6.0's list ({format: 1, files: [[path, record, bytes, modified]]}) that the web reader reads,
//   rewritten from the sync list (live Notepads and their pictures) whenever it differs.
//
// Every write of a Notepad's record names the recordChangeTag this computer last saw, so CloudKit refuses it if another computer
// wrote in between; the refusal is a conflict, handled by reading the record again. A Notepad changed on two computers since they
// last agreed is kept twice: this computer's stays as it is and goes up, the other's arrives beside it as
// "<name> (from <computer>, <date>).<ext>". A Notepad deleted here that changed elsewhere comes back; one deleted elsewhere that
// changed here goes up again. A deletion that arrives moves the Notepad file to Recently Deleted and the Recycle Bin / Trash. Nothing is
// overwritten without its writing being somewhere, and no picture or picture folder is ever deleted, trashed or moved by sync.
'use strict';

const SYNC_FORMAT=1,LEGACY_FORMAT=1;
/** How a record lists a Markdown Notepad's pictures (its sync facts' `companionFormat`). 2: only files in the Notepad's own picture
 * folders, each "<own folder>/<path inside>", the folder named as the sending computer has it; the receiving computer puts them in
 * its own sidecar folder for the Notepad and points the links there. Before (1.7 development builds), a list could also hold folders
 * the Notepad merely linked: only the sending Notepad's own folders, by its name, are taken from those. */
const COMPANION_FORMAT=2;
const FILE_TYPE='NoteMindFile',INDEX_TYPE='NoteMindIndex',SYNC_INDEX='notemind-sync',LEGACY_INDEX='notemind-index';
const PART_BYTES=12*1024*1024,PAYLOAD_LIMIT=240*1024*1024,MAX_PARTS=20,COMPANION_LIMIT=1000;
const TEXT_CHARS=100000,TEXT_BYTES=600000;
/** Notepads missing from the NoteMind folder without having been deleted in NoteMind: more than this many in one pass, or (more than
 * one and) more than this share of the synced ones, looks like a folder gone or a disk not ready, not a person: none is deleted. */
const MISSING_LIMIT=3,MISSING_SHARE=0.2;
/** Deletions arriving from iCloud: more than this many and more than this share of the Notepads here looks like a wipe: none is applied. */
const REMOTE_DELETE_LIMIT=3,REMOTE_DELETE_SHARE=0.5;
/** Tombstones leave the sync list after this long (their records stay, so a computer that knew the Notepad still learns of it). */
const TOMBSTONE_MS=90*24*60*60*1000;
const RETRIES=3,BATCH=100,STATE_FORMAT=2;
const RECORD=/^nmf-[0-9a-f]{40}$/;
const NOTE_EXT=/\.(nm|wm|md|txt|py)$/i;
const encoder=new TextEncoder();

/** A Notepad name ('/'-separated place in the NoteMind folder) made safe: no empty, '.' or '..' parts, nothing a file name cannot hold. */
function cleanName(name,fallback='Notepad.md'){
 const parts=String(name??'').replace(/\\/g,'/').split('/').map(part=>part.replace(/[\u0000-\u001f\u007f:*?"<>|]/g,'-').replace(/^\s+|[\s.]+$/g,'')).filter(part=>part&&part!=='.'&&part!=='..');
 const out=parts.join('/');
 return out&&NOTE_EXT.test(out)?out.slice(0,1000):fallback;
}
const dirOf=name=>{const at=name.lastIndexOf('/');return at<0?'':name.slice(0,at);};
const baseOf=name=>name.slice(name.lastIndexOf('/')+1);
const join=(dir,rel)=>dir?dir+'/'+rel:rel;

/** Record name of a synced Notepad. 1.6.0's reader accepts only `nmf-` and 40 hex digits. */
async function recordNameFor(syncId,digest){return 'nmf-'+(await digest(encoder.encode('sync:'+syncId))).slice(0,40);}
/** Record name of one picture-folder file of a Notepad, named by its content. */
async function companionRecordFor(syncId,rel,sha,digest){return 'nmf-'+(await digest(encoder.encode('sync:'+syncId+'/'+rel+'@'+sha))).slice(0,40);}

/** The name of the other computer's version kept beside a Notepad both changed: "<stem> (from <computer>, <date>).<ext>". */
function conflictName(name,device,when=Date.now()){
 const date=new Date(when),pad=n=>String(n).padStart(2,'0');
 const stamp=Number.isFinite(date.getTime())?`${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())} ${pad(date.getHours())}.${pad(date.getMinutes())}`:'earlier';
 const from=String(device||'another computer').replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g,' ').replace(/\s+/g,' ').trim().slice(0,32)||'another computer';
 const clean=cleanName(name),dir=dirOf(clean),base=baseOf(clean),dot=base.lastIndexOf('.'),stem=dot>0?base.slice(0,dot):base,ext=dot>0?base.slice(dot):'.md';
 const tail=` (from ${from}, ${stamp})`;
 return join(dir,stem.slice(0,Math.max(1,120-tail.length)).trim()+tail+ext);
}

/** A Notepad's text, cut to what one record can carry next to its other fields (as 1.6.0 cut it). */
function clipText(text){
 let out=String(text||'').slice(0,TEXT_CHARS);
 while(Buffer.byteLength(out)>TEXT_BYTES)out=out.slice(0,Math.floor(out.length*0.9));
 return out;
}

const damaged=()=>Object.assign(Error('The iCloud sync list is damaged.'),{code:'DAMAGED'});
/** The sync list, read from its record: entries by Notepad id. Anything malformed is left out; a newer format is refused. */
function parseSyncIndex(text){
 let parsed;
 try{parsed=JSON.parse(String(text??''));}catch{throw damaged();}
 if(!parsed||!Array.isArray(parsed.files))throw damaged();
 if(parsed.format!==SYNC_FORMAT)throw Object.assign(Error('The iCloud sync list comes from a newer NoteMind. Update NoteMind to sync.'),{code:'NEWER'});
 const entries=new Map();
 for(const entry of parsed.files){
  if(!entry||typeof entry!=='object'||typeof entry.id!=='string'||!/^[A-Za-z0-9-]{8,64}$/.test(entry.id))continue;
  if(typeof entry.record!=='string'||!RECORD.test(entry.record)||!Number.isSafeInteger(entry.revision)||entry.revision<1)continue;
  entries.set(entry.id,{
   id:entry.id,record:entry.record,name:cleanName(entry.name),revision:entry.revision,content:typeof entry.content==='string'?entry.content:'',
   deleted:entry.deleted===true,modified:Number(entry.modified)||0,device:typeof entry.device==='string'?entry.device.slice(0,64):'',bytes:Number(entry.bytes)||0,
   companions:Array.isArray(entry.companions)?entry.companions.filter(c=>Array.isArray(c)&&typeof c[0]==='string'&&typeof c[1]==='string'&&RECORD.test(c[1])).map(([rel,record,size])=>[rel,record,Number(size)||0]):[],
  });
 }
 return entries;
}
function serializeSyncIndex(entries){
 const files=[...entries.values()].sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0);
 return JSON.stringify({format:SYNC_FORMAT,sync:1,files});
}

/** 1.6.0's list from the sync list: each live Notepad and the files of its picture folders, one path each (the reader's paths). */
function legacyIndex(entries){
 const taken=new Set(),files=[];
 for(const entry of [...entries.values()].sort((a,b)=>a.id<b.id?-1:1)){
  if(entry.deleted)continue;
  let rel=entry.name;
  if(taken.has(rel.toLowerCase())){const dot=rel.lastIndexOf('.');rel=rel.slice(0,dot)+' ('+entry.id.slice(0,8)+')'+rel.slice(dot);}
  taken.add(rel.toLowerCase());
  files.push([rel,entry.record,entry.bytes,entry.modified]);
  for(const [companion,record,size] of entry.companions){
   const at=cleanCompanion(companion);if(!at)continue;
   const full=join(dirOf(rel),at);
   if(taken.has(full.toLowerCase()))continue;
   taken.add(full.toLowerCase());files.push([full,record,size,entry.modified]);
  }
 }
 files.sort(([a],[b])=>a<b?-1:a>b?1:0);
 return JSON.stringify({format:LEGACY_FORMAT,files});
}
/** A picture-folder file's place beside its Notepad: inside a folder ending in .assets, no '..'. */
function cleanCompanion(rel){
 const parts=String(rel??'').split('/');
 if(parts.length<2||parts.some(part=>!part||part==='.'||part==='..'||/[\u0000-\u001f\u007f\\:*?"<>|]/.test(part))||!/\.assets$/i.test(parts[0]))return null;
 return parts.join('/');
}

/** A refusal from CloudKit because the record changed (or already exists) since this computer last read it. */
const isConflict=error=>Boolean(error?.conflict)||/CONFLICT|EXISTS|OP_LOCK/.test(String(error?.code??''));
/** CloudKit refusing a record type or field its schema does not have (the development schema is not made by these saves). */
const isSchemaError=error=>{
 const code=String(error?.code??''),text=String(error?.message??error??'');
 return code==='SCHEMA'||(/NOT_FOUND|BAD_REQUEST|INVALID_ARGUMENTS|BAD_REQUEST_EXCEPTION/.test(code)||/NOT_FOUND|BAD_REQUEST/.test(text))&&/record[ _]?type|unknown field|no such field|field .*(not found|does not exist)|cannot create new (type|field)|schema/i.test(text);
};
function schemaMessage(error){
 const text=String(error?.message??error??'');
 const named=/record[ _]?type with name '([^']+)'/i.exec(text)||/(?:field|type) '([^']+)'/i.exec(text);
 return 'NoteMind\'s storage in iCloud is not set up yet'+(named?' (iCloud has no “'+named[1]+'”)':'')+'. Nothing was changed here or in iCloud; sync starts once it is set up.';
}

const fresh=appleId=>({format:SYNC_FORMAT,appleId,docs:{},keys:{},legacyRemove:[],last:null,conflicts:[],failed:{}});
const accountKey=appleId=>'id:'+appleId;
const isState=value=>Boolean(value&&typeof value==='object'&&value.docs&&typeof value.docs==='object'&&value.keys&&typeof value.keys==='object');
/** What the sync remembers, for every Apple ID that synced here, never wiped by signing out. `current` is the one signed in now. */
function readAll(loaded){
 if(loaded&&loaded.format===STATE_FORMAT&&loaded.accounts&&typeof loaded.accounts==='object')return {format:STATE_FORMAT,current:typeof loaded.current==='string'?loaded.current:null,accounts:loaded.accounts};
 return {format:STATE_FORMAT,current:null,accounts:{}};
}
function split(bytes,size=PART_BYTES){
 const parts=[];
 for(let offset=0;offset<bytes.length;offset+=size)parts.push(bytes.subarray(offset,offset+size));
 return parts.length?parts:[bytes];
}

/**
 * The sync. host: list() → [{key, name, unavailable?}] and deletions made in NoteMind [{key, name, deleted: true, deletedAt, folder?}]
 * (throws with code UNAVAILABLE when the NoteMind folder is not there); fingerprint(key) → string (cheap "has it changed");
 * read(key) → {bytes, companions: [{rel, bytes}]}; facts?(key, payload) → {text, meta} for the web reader's list;
 * create({name, payload}) → {key, name}; replace(key, {payload, name}, {fingerprint}) → {key, name} (refuses with code
 * LOCAL_CHANGED when the fingerprint moved or it has unsaved edits); rename(key, name) → {key, name}; renamed?(key, oldName) (a
 * rename found here: carry its folders); identity?(name) → NoteMind's own id for a Markdown Notepad of that name (its picture
 * folder's notemind.json, there even after the file moved away) or null; remove(key, {fingerprint}) (the Notepad file only, recoverable; BUSY while open); notify?({changed, created, removed, conflicts}). Keys are names as this computer compares them.
 * cloud: appleId(); fetch(names, keys, {appleId}) → Map name → {name, tag, fields, assets: {field: [url]}}; download(urls, size) →
 * bytes; save(record, {mode: 'create'|'replace'|'force', tag, appleId}) → new tag (throws a conflict, see isConflict); remove(names).
 * store: load() → state | null; save(state). digest(bytes) → hex SHA-256.
 */
function createSync({host,cloud,store,digest,device='',now=()=>Date.now(),log=()=>{},legacyRemove=[],partBytes=PART_BYTES,uuid=()=>globalThis.crypto.randomUUID()}={}){
 if(!host||!cloud||!store||!digest)throw Error('iCloud sync needs the Notepads, CloudKit, its state and SHA-256.');
 let state=null,all=null,passId=null,pendingLegacy=[...legacyRemove];
 const facts=new WeakMap();

 /**
  * A payload's SHA-256s: the file's, each picture's, the content (the file's alone when it has no pictures), and its shape: the
  * writing with every link to one of its pictures read as that picture's SHA-256. NoteMind's own Move / Rename rewrites the links
  * to the new name's folder and the pictures' names (src/markdown-files.cjs prepare), so only the shape stays the same.
  */
 async function describe(payload){
  if(facts.has(payload))return facts.get(payload);
  const sha=await digest(payload.bytes);
  const companions=[];
  for(const item of payload.companions||[])companions.push({rel:item.rel,bytes:item.bytes,size:item.bytes.length,sha:await digest(item.bytes)});
  companions.sort((a,b)=>a.rel<b.rel?-1:a.rel>b.rel?1:0);
  const content=companions.length?await digest(encoder.encode(sha+'\n'+companions.map(c=>c.rel+'\0'+c.sha).join('\n'))):sha;
  let shape=sha;
  if(companions.length){
   let text=Buffer.from(payload.bytes).toString('utf8');
   const linked=companions.filter(c=>!/(^|\/)notemind\.json$/i.test(c.rel)).sort((a,b)=>b.rel.length-a.rel.length);
   for(const c of linked)for(const form of new Set([c.rel,encodeURI(c.rel),c.rel.split('/').map(encodeURIComponent).join('/')]))text=text.split(form).join('\0'+c.sha+'\0');
   shape=await digest(encoder.encode(text));
  }
  const out={sha,companions,content,shape};
  facts.set(payload,out);
  return out;
 }
 const hashOf=async payload=>(await describe(payload)).content;
 const isEmpty=payload=>!payload.bytes.length&&!(payload.companions||[]).length;

 async function loadAll(){let loaded=null;try{loaded=await store.load();}catch{loaded=null;}return readAll(loaded);}
 async function loadState(appleId){
  all=await loadAll();
  let loaded=all.accounts[accountKey(appleId)];
  if(!isState(loaded)||loaded.format!==SYNC_FORMAT||loaded.appleId!==appleId)loaded=fresh(appleId);
  all.current=appleId;
  if(!Array.isArray(loaded.legacyRemove))loaded.legacyRemove=[];
  if(!Array.isArray(loaded.conflicts))loaded.conflicts=[];
  if(pendingLegacy.length){loaded.legacyRemove=[...new Set([...loaded.legacyRemove,...pendingLegacy])];pendingLegacy=[];}
  return loaded;
 }
 const persist=()=>{all.accounts[accountKey(state.appleId)]=state;return store.save(all);};
 const pass=()=>({appleId:passId});

 /** The sync list and 1.6.0's list, as iCloud has them now. */
 async function readIndex(){
  const got=await cloud.fetch([SYNC_INDEX,LEGACY_INDEX],['files'],pass());
  const found=got.get(SYNC_INDEX),legacy=got.get(LEGACY_INDEX);
  const legacyText=typeof legacy?.fields?.files==='string'?legacy.fields.files:null;
  if(!found)return {entries:new Map(),tag:null,legacyText,legacyTag:legacy?.tag??null};
  return {entries:parseSyncIndex(found.fields?.files),tag:found.tag,legacyText,legacyTag:legacy?.tag??null};
 }
 async function fetchRecords(names,keys=['path','meta','bytes','sha256','modified','file','parts']){
  const out=new Map();
  for(let i=0;i<names.length;i+=BATCH){const got=await cloud.fetch(names.slice(i,i+BATCH),keys,pass());for(const [name,record] of got)out.set(name,record);}
  return out;
 }
 const urlsOf=record=>(record?.assets?.parts?.length?record.assets.parts:record?.assets?.file)||[];

 /** A record's sync facts; null for one 1.6.0 published (no sync facts in its meta). */
 function remoteOf(record){
  if(!record)return null;
  const f=record.fields||{};let meta;
  try{meta=JSON.parse(String(f.meta??''));}catch{return null;}
  const s=meta&&typeof meta==='object'?meta.sync:null;
  if(!s||typeof s!=='object'||typeof s.id!=='string')return null;
  if(s.format!==SYNC_FORMAT)throw Object.assign(Error('This Notepad was synced by a newer NoteMind. Update NoteMind to sync it.'),{code:'NEWER'});
  return {
   tag:record.tag,syncId:s.id,name:cleanName(f.path),revision:Number(s.revision)||0,content:typeof s.content==='string'?s.content:'',deleted:Number(s.deleted)===1,
   device:typeof s.device==='string'?s.device.slice(0,64):'',modified:Number(f.modified)||0,bytes:Number(f.bytes),sha256:typeof f.sha256==='string'?f.sha256:'',
   companions:Array.isArray(s.companions)?s.companions.filter(c=>Array.isArray(c)&&cleanCompanion(c[0])&&typeof c[1]==='string'&&RECORD.test(c[1])).map(([rel,rec,size,sha])=>[rel,rec,Number(size)||0,String(sha||'')]):[],
   layout:Number(s.companionFormat)===COMPANION_FORMAT?COMPANION_FORMAT:1,
   urls:urlsOf(record),
  };
 }

 async function download(urls,size,sha){
  if(!Number.isSafeInteger(size)||size<0||size>PAYLOAD_LIMIT)throw Error('This Notepad is too large to sync.');
  if(!urls.length||urls.length>Math.max(MAX_PARTS,Math.ceil(PAYLOAD_LIMIT/partBytes)))throw Error('The iCloud copy is incomplete.');
  const bytes=await cloud.download(urls,size);
  if(bytes.length!==size)throw Error('iCloud did not send the whole Notepad.');
  if(await digest(bytes)!==sha)throw Error('The iCloud copy failed its checksum.');
  return bytes;
 }
 /** The Notepad as iCloud has it: the file, its pictures, checked against the content its record names. */
 async function downloadPayload(remote){
  const bytes=await download(remote.urls,remote.bytes,remote.sha256);
  const companions=[];
  if(remote.companions.length>COMPANION_LIMIT)throw Error('This Notepad has too many pictures to sync.');
  if(remote.companions.length){
   const records=await fetchRecords(remote.companions.map(c=>c[1]),['bytes','sha256','file','parts']);
   for(const [rel,name,size,sha] of remote.companions){
    const record=records.get(name);
    if(!record)throw Error('A picture of this Notepad is not in iCloud yet.');
    companions.push({rel,bytes:await download(urlsOf(record),size,sha)});
   }
  }
  const payload={bytes,companions};
  if(await hashOf(payload)!==remote.content)throw Error('The iCloud copy is incomplete.');
  // How its pictures are listed, and the name they were sent under: the host places them in this computer's own folder for it.
  return Object.assign(payload,{layout:remote.layout,from:remote.name});
 }

 /** The record of this computer's version of a Notepad (or its tombstone), and its pictures' records. */
 async function recordsFor({syncId,record,name,revision,payload=null,deleted=false,key=null}){
  const described=deleted?null:await describe(payload);
  const companions=[];
  if(described)for(const c of described.companions)companions.push({...c,record:await companionRecordFor(syncId,c.rel,c.sha,digest)});
  let about=null;
  if(described&&host.facts){try{about=await host.facts(key,payload);}catch(error){log(name+': '+(error?.message??error));}}
  const meta=about?.meta&&typeof about.meta==='object'?about.meta:{};
  const fields={
   path:name,format:LEGACY_FORMAT,modified:now(),bytes:described?payload.bytes.length:0,sha256:described?described.sha:'',text:described?clipText(about?.text):'',
   meta:JSON.stringify({
    pinned:meta.pinned===true,tags:Array.isArray(meta.tags)?meta.tags.filter(tag=>typeof tag==='string').slice(0,20):[],id:typeof meta.id==='string'?meta.id:null,kind:typeof meta.kind==='string'?meta.kind:null,
    sync:{format:SYNC_FORMAT,id:syncId,revision,content:described?described.content:'',deleted:deleted?1:0,device:String(device).slice(0,64),companions:companions.map(c=>[c.rel,c.record,c.size,c.sha]),companionFormat:COMPANION_FORMAT},
   }),
  };
  const assets={};
  if(described){
   if(payload.bytes.length>PAYLOAD_LIMIT)throw Error(name+' is too large to sync.');
   if(payload.bytes.length<=partBytes)assets.file={list:false,items:[{bytes:payload.bytes,name:baseOf(name)}]};
   else assets.parts={list:true,items:split(payload.bytes,partBytes).map((part,index)=>({bytes:part,name:'part-'+index}))};
  }
  const pictures=companions.map(c=>({recordType:FILE_TYPE,recordName:c.record,fields:{path:join(dirOf(name),c.rel),format:LEGACY_FORMAT,modified:now(),bytes:c.size,sha256:c.sha},
   assets:c.size<=partBytes?{file:{list:false,items:[{bytes:c.bytes,name:baseOf(c.rel)}]}}:{parts:{list:true,items:split(c.bytes,partBytes).map((part,index)=>({bytes:part,name:'part-'+index}))}}}));
  return {record:{recordType:FILE_TYPE,recordName:record,fields,assets},pictures,companions:companions.map(c=>[c.rel,c.record,c.size,c.sha]),content:described?.content??'',sha:described?.sha??'',shape:described?.shape??''};
 }

 const entryFor=(syncId,doc)=>({
  id:syncId,record:doc.record,name:cleanName(doc.name),revision:doc.revision,content:doc.remoteContent??doc.content,deleted:Boolean(doc.deleted),modified:doc.modified||0,
  device:doc.device||'',bytes:doc.bytes||0,companions:(doc.companions||[]).map(([rel,record,size])=>[rel,record,size]),
 });

 /** One pass over every Notepad. Returns what happened; throws only when iCloud or the NoteMind folder cannot be reached at all. */
 async function run(){
  const appleId=await cloud.appleId();
  if(!appleId)return {signedIn:false};
  passId=appleId;
  state=await loadState(appleId);
  const result={signedIn:true,sent:0,received:0,removed:0,conflicts:[],errors:[],held:0,waiting:0};
  const changed=new Set(),created=new Set(),removed=new Set(),touched=new Map(),failed={};
  let stop=null;   // the schema is missing what a save needs: nothing more is tried this pass
  const fail=(what,error,syncId=null)=>{
   if(isSchemaError(error)){stop??=schemaMessage(error);log(what+': '+(error?.message??error));return;}
   const message=what+': '+(error?.message??error);result.errors.push(message);log(message);if(syncId)failed[syncId]=String(error?.message??error);
  };

  // iCloud first: when it cannot be read, nothing here is looked at or changed.
  const index=await readIndex();
  let listed;
  try{listed=await host.list();}
  catch(error){if(error?.code==='UNAVAILABLE'&&!Object.keys(state.docs).length)listed=[];else throw error;}   // no NoteMind folder yet, nothing synced: nothing here
  const locals=new Map(),deletions=[];
  for(const doc of listed){
   if(!doc||typeof doc.key!=='string')continue;
   if(doc.deleted){deletions.push(doc);continue;}
   if(typeof doc.name==='string')locals.set(doc.key,doc);
  }
  for(const [key,syncId] of Object.entries(state.keys))if(state.docs[syncId]?.key!==key)delete state.keys[key];

  /** A name here differs from the one recorded only in its folders' case (Finder's "Work" to "work", or two computers whose folders
   * differ in case) on Mac and Windows: one place, not a rename. The file name's own case still counts. */
  const folderCaseOnly=(a,b)=>typeof a==='string'&&typeof b==='string'&&a!==b&&!!host.fold&&host.fold('A')===host.fold('a')&&host.fold(a)===host.fold(b)&&a.slice(a.lastIndexOf('/')+1)===b.slice(b.lastIndexOf('/')+1);
  /** What this computer has of a Notepad now: present?, content hash, name, payload (only read when needed). */
  async function localOf(key,known){
   const doc=locals.get(key);
   if(!doc)return {present:false,missing:true};
   if(known&&folderCaseOnly(doc.name,known.local))known.local=doc.name;
   if(doc.unavailable)return {present:false,unavailable:true};
   // A picture not downloaded here (iCloud Drive's Optimize Storage): the Notepad waits whole, never goes up without it.
   let fingerprint,payload;
   try{
    fingerprint=await host.fingerprint(key);
    if(known&&fingerprint!=null&&fingerprint===known.fingerprint)return {present:true,doc,fingerprint,hash:known.content,changed:false,nameChanged:doc.name!==known.local};
    payload=await host.read(key);
   }catch(error){if(error?.code==='UNAVAILABLE')return {present:false,unavailable:true};throw error;}
   const hash=await hashOf(payload);
   return {present:true,doc,fingerprint,payload,hash,changed:!known||hash!==known.content,nameChanged:!known||doc.name!==known.local};
  }
  const fingerprintOf=async key=>{try{return await host.fingerprint(key);}catch{return null;}};
  async function mint(key,doc){
   const syncId=uuid();
   state.docs[syncId]={key,local:doc.name,name:doc.name,record:await recordNameFor(syncId,digest),tag:null,revision:0,content:null,fingerprint:null,isNew:true,seen:now()};
   state.keys[key]=syncId;
   work.add(syncId);
   return syncId;
  }

  // Notepads here that iCloud has not had from this computer.
  const unmapped=[];
  for(const [key,doc] of locals){
   if(doc.unavailable||state.keys[key])continue;
   try{const payload=await host.read(key);if(isEmpty(payload))continue;const described=await describe(payload);unmapped.push({key,doc,hash:described.content,sha:described.sha,shape:described.shape});}
   catch(error){if(error?.code==='UNAVAILABLE')log(doc.name+': '+error.message);else fail(doc.name,error);}
  }
  // Synced Notepads this computer no longer lists. One that is a new file here was renamed or moved here (in NoteMind, Explorer or
  // Finder): it keeps its id. Found by its writing and pictures (a rename in Finder), by the file alone, by NoteMind's own id for it
  // (its picture folder's notemind.json, which NoteMind's Move / Rename carries to the new name while it rewrites the picture links
  // and names), or by its shape (the writing with its picture links read by content: a Markdown Notepad without an id moved in
  // NoteMind). One deleted in NoteMind (Recently Deleted has it) is deleted. Any other is missing: deleted when few go at once, held
  // (neither deleted in iCloud nor brought back) when many do, since that looks like a folder gone.
  const missing=[],identities=new Map();
  const identityOf=async name=>{
   if(!host.identity)return null;
   if(!identities.has(name)){let id=null;try{id=await host.identity(name);}catch(error){log(name+': '+(error?.message??error));}identities.set(name,typeof id==='string'&&id?id:null);}
   return identities.get(name);
  };
  const only=hits=>hits.length===1?hits[0]:-1;
  for(const [syncId,known] of Object.entries(state.docs))if(!known.isNew&&!locals.has(known.key))missing.push(syncId);
  for(const syncId of [...missing]){
   const known=state.docs[syncId],ext=known.local.slice(known.local.lastIndexOf('.')).toLowerCase();
   const sameExt=item=>item.doc.name.slice(item.doc.name.lastIndexOf('.')).toLowerCase()===ext;
   let at=unmapped.findIndex(item=>item.hash===known.content&&sameExt(item));
   if(at<0&&known.sha)at=unmapped.findIndex(item=>item.sha===known.sha&&sameExt(item));
   if(at<0&&ext==='.md'){
    const id=await identityOf(known.local),hits=[];
    if(id)for(let i=0;i<unmapped.length;i++)if(sameExt(unmapped[i])&&await identityOf(unmapped[i].doc.name)===id)hits.push(i);
    at=only(hits);
   }
   if(at<0&&known.shape&&known.shape!==known.sha)at=only(unmapped.flatMap((item,i)=>item.shape===known.shape&&sameExt(item)?[i]:[]));
   if(at<0)continue;
   const [item]=unmapped.splice(at,1);
   const before=known.local;
   delete state.keys[known.key];known.key=item.key;state.keys[item.key]=syncId;
   missing.splice(missing.indexOf(syncId),1);
   // Renamed in Finder or Explorer: its picture folders (notemind.json and attachments the writing does not link included) are
   // copied to the new name, so they go up with it rather than being left behind.
   if(host.renamed)try{await host.renamed(item.key,before);}catch(error){log(item.doc.name+': '+(error?.message??error));}
  }
  // A Notepad iCloud Drive moved off this computer under a name sync does not know may be a missing one renamed (elsewhere, or in
  // Finder) while evicted: those of its kind are held, neither deleted in iCloud nor forgotten, until it is back.
  const extOf=name=>name.slice(name.lastIndexOf('.')).toLowerCase();
  const evictedKinds=new Set([...locals.values()].filter(doc=>doc.unavailable&&!state.keys[doc.key]).map(doc=>extOf(doc.name)));
  const deliberate=syncId=>{const known=state.docs[syncId];return deletions.some(item=>(item.key===known.key||item.folder&&known.key.startsWith(item.key+'/'))&&Date.parse(item.deletedAt||'')>=(known.seen||0)-1000);};
  const vanished=missing.filter(syncId=>!deliberate(syncId));
  const live=Object.values(state.docs).filter(doc=>!doc.isNew&&!doc.deleted).length;
  const hold=new Set();
  for(const syncId of vanished)if(evictedKinds.has(extOf(state.docs[syncId].local))){hold.add(syncId);log(state.docs[syncId].local+' is missing while a Notepad here is not downloaded; held until it is');}
  if(vanished.length>MISSING_LIMIT||vanished.length>1&&vanished.length>live*MISSING_SHARE){
   for(const syncId of vanished)hold.add(syncId);
   result.held+=vanished.length;
   result.errors.push(vanished.length+' Notepads went missing from the NoteMind folder at once, so they were not deleted in iCloud. Put them back, or delete them in NoteMind.');
   log(vanished.length+' of '+live+' synced Notepads are missing here; none was deleted in iCloud');
  }

  const work=new Set(Object.keys(state.docs));
  // A Notepad here with exactly the writing of one iCloud already has (synced from here before under a state since lost, or the
  // same file on another computer, say through the iCloud Drive copy) is that Notepad, not a new one: adopted, nothing sent twice.
  // The one with its name when several have that writing ("X.md" and "X copy.md"); by writing alone only when one does.
  const folded=name=>host.fold?host.fold(name):name;
  for(const [syncId,entry] of index.entries){
   if(state.docs[syncId]||entry.deleted||!entry.content)continue;
   const same=unmapped.filter(item=>item.hash===entry.content);
   const pick=same.find(item=>folded(item.doc.name)===folded(entry.name))??(same.length===1?same[0]:null);
   if(!pick)continue;
   const at=unmapped.indexOf(pick);
   const [{key,doc,hash,shape}]=unmapped.splice(at,1);
   state.docs[syncId]={key,local:doc.name,name:doc.name,record:entry.record,tag:null,revision:entry.revision,content:hash,shape,remoteContent:entry.content,fingerprint:null,adopting:true,seen:now()};
   state.keys[key]=syncId;
   work.add(syncId);
  }
  for(const {key,doc} of unmapped)await mint(key,doc);
  for(const [syncId,entry] of index.entries){
   const known=state.docs[syncId];
   if(known?entry.revision!==known.revision||entry.deleted!==Boolean(known.deleted):!entry.deleted)work.add(syncId);
  }
  // Many deletions arriving at once (more than half of what is here) look like a wipe, not a person: none is applied this pass.
  const holdRemote=new Set();
  const incoming=[...index.entries].filter(([syncId,entry])=>entry.deleted&&state.docs[syncId]&&!state.docs[syncId].isNew&&locals.has(state.docs[syncId].key)&&entry.revision!==state.docs[syncId].revision).map(([syncId])=>syncId);
  if(incoming.length>REMOTE_DELETE_LIMIT&&incoming.length>live*REMOTE_DELETE_SHARE){
   for(const syncId of incoming)holdRemote.add(syncId);
   result.held+=incoming.length;
   result.errors.push(incoming.length+' Notepads were deleted in iCloud at once, so NoteMind kept them here. Delete them here if that was meant.');
   log(incoming.length+' deletions arrived at once; none was applied');
  }

  // Read the records of everything that may have changed on either side.
  const recordNames=new Map(),looks=new Map();
  for(const syncId of work){
   const known=state.docs[syncId],entry=index.entries.get(syncId),name=known?.record??entry?.record;
   if(!name)continue;
   recordNames.set(syncId,name);
   try{
    const local=!known?{present:false}:hold.has(syncId)?{present:false,unavailable:true}:await localOf(known.key,known);
    if(known&&local.present){known.seen=now();if(!local.changed&&local.fingerprint!=null)known.fingerprint=local.fingerprint;}
    looks.set(syncId,local);
    const needs=!known||known.isNew||!known.tag||local.changed||local.nameChanged||!local.present||!entry||entry.revision!==known.revision;
    if(!needs||local.unavailable)work.delete(syncId);
   }catch(error){work.delete(syncId);fail(known?.local??syncId,error,syncId);}
  }
  const records=await fetchRecords([...work].map(syncId=>recordNames.get(syncId)).filter(Boolean));

  for(const syncId of work){
   if(stop)break;
   let attempt=0,record=records.get(recordNames.get(syncId)),local=looks.get(syncId);
   for(;;){
    try{
     const outcome=await step(syncId,record,local);
     if(outcome){
      if(outcome.changed)changed.add(outcome.changed);
      if(outcome.created)created.add(outcome.created);
      if(outcome.removed){removed.add(outcome.removed);result.removed++;}
      if(outcome.conflict)result.conflicts.push(outcome.conflict);
      if(outcome.sent)result.sent++;
      if(outcome.received)result.received++;
      if(outcome.extra)work.add(outcome.extra);   // the other computer's version, new here: sent in this same pass
     }
     delete state.failed?.[syncId];
     break;
    }catch(error){
     if((isConflict(error)||error?.code==='LOCAL_CHANGED')&&++attempt<RETRIES){
      const name=recordNames.get(syncId)??state.docs[syncId]?.record;
      record=(await fetchRecords([name])).get(name);
      const known=state.docs[syncId];
      local=known?await localOf(known.key,known):{present:false};
      continue;
     }
     if(error?.code==='BUSY'){result.waiting++;log((state.docs[syncId]?.local??syncId)+': open in NoteMind; left until it is closed');break;}
     fail(state.docs[syncId]?.local??index.entries.get(syncId)?.name??syncId,error,syncId);
     break;
    }
   }
   await persist();
  }

  /** One Notepad: decide, act, remember. */
  async function step(syncId,record,local){
   const known=state.docs[syncId],remote=remoteOf(record);
   if(!known){
    // New elsewhere: bring it here.
    if(!remote||remote.deleted||remote.syncId!==syncId)return null;
    // Its name here is a Notepad iCloud Drive moved off this computer (one renamed elsewhere while evicted, say): it waits to be
    // recognised by its writing once it is back, never brought in twice.
    const placeholder=locals.get(folded(host.localName?host.localName(remote.name):remote.name));
    if(placeholder?.unavailable&&!state.keys[placeholder.key]){log(remote.name+' waits: the Notepad here under its name is not downloaded');return null;}
    const payload=await downloadPayload(remote);
    const made=await host.create({name:remote.name,payload});
    const here=await hereOf(made,remote);
    state.docs[syncId]={key:made.key,local:made.name,name:remote.name,record:record.name,tag:remote.tag,revision:remote.revision,content:here.content,remoteContent:remote.content,
     fingerprint:await fingerprintOf(made.key),seen:now(),modified:remote.modified,device:remote.device,companions:remote.companions,bytes:remote.bytes,sha:here.sha,shape:here.shape};
    state.keys[made.key]=syncId;
    locals.set(made.key,{key:made.key,name:made.name});
    touched.set(syncId,entryFor(syncId,state.docs[syncId]));
    return {created:made.key,received:true};
   }
   if(!local)local=await localOf(known.key,known);
   if(local.unavailable){log(known.local+' is not on this computer right now; left as it is');return null;}
   if(local.present&&!local.payload&&(local.changed||known.isNew))local={...local,payload:await host.read(known.key)};

   if(known.adopting){
    delete known.adopting;
    const live=remote&&!remote.deleted&&remote.syncId===syncId;
    if(!live||!local.present||remote.content!==local.hash){
     // Not the same writing after all: this one goes up as its own, and iCloud's (if any) comes here as its own.
     forget(syncId);
     const extra=local.present?await mint(known.key,local.doc):null;
     const out=live?await step(syncId,record,null):null;
     return {...(out||{}),...(extra?{extra}:{})};
    }
    let at={key:known.key,name:local.doc.name};
    if(cleanName(local.doc.name)!==remote.name)at=await host.rename(known.key,remote.name);
    rekey(known,at.key);
    adopt(known,remote,{content:local.hash,fingerprint:await fingerprintOf(at.key),local:at.name});
    touched.set(syncId,entryFor(syncId,known));
    return local.doc.name!==at.name?{changed:at.key}:null;
   }

   if(!remote){
    // Never sent, or its record is gone from iCloud: a Notepad still here goes (back) up; one gone here is forgotten.
    if(!local.present){forget(syncId);return null;}
    return upload(syncId,known,local,null,'create');
   }
   const remoteChanged=remote.tag!==known.tag;
   if(!local.present){
    // Deleted here; elsewhere at most renamed since (the writing unchanged): the deletion stands, when it was a deletion in NoteMind.
    // Missing without one while renamed elsewhere is that rename seen half-way (the old name gone, the new one not here yet, or here
    // evicted): it is forgotten here, never sent as deleted over the rename, and is recognised by its writing once it arrives.
    if(!remoteChanged||!remote.deleted&&remote.content===(known.remoteContent??known.content)){
     if(remote.deleted){forget(syncId);return null;}
     if(remoteChanged&&!deliberate(syncId)){forget(syncId);return null;}
     const {record:tomb}=await recordsFor({syncId,record:known.record,name:remote.name,revision:remote.revision+1,deleted:true});
     const tag=await cloud.save(tomb,{mode:'replace',tag:remote.tag,...pass()});
     Object.assign(known,{tag,revision:remote.revision+1,deleted:true,modified:tomb.fields.modified,device:String(device).slice(0,64),companions:[],bytes:0});
     touched.set(syncId,entryFor(syncId,known));
     forget(syncId);
     return null;
    }
    if(remote.deleted){forget(syncId);return null;}
    // Deleted here but changed elsewhere since: the writing comes back.
    const payload=await downloadPayload(remote);
    const made=await host.create({name:remote.name,payload});
    delete state.keys[known.key];
    adopt(known,remote,{key:made.key,...await hereOf(made,remote),fingerprint:await fingerprintOf(made.key),local:made.name});
    state.keys[made.key]=syncId;
    touched.set(syncId,entryFor(syncId,known));
    return {created:made.key,received:true};
   }

   if(!remoteChanged){
    if(local.changed||local.nameChanged||known.isNew)return upload(syncId,known,local,remote,'replace');
    touched.set(syncId,entryFor(syncId,known));
    return null;
   }
   if(remote.deleted){
    if(local.changed)return upload(syncId,known,local,remote,'replace');   // deleted elsewhere, written here: it stays
    if(holdRemote.has(syncId))return null;
    await host.remove(known.key,{fingerprint:local.fingerprint});
    forget(syncId);
    return {removed:known.key};
   }
   const remoteContentChanged=remote.content!==(known.remoteContent??known.content);
   if(!local.changed||local.hash===remote.content){
    // Only the other side wrote (or both wrote the same): take theirs; a name changed only here stays, and so does the name it has
    // here when the other side did not rename it (one that arrived as "X (2).md" because X.md was taken here keeps that name).
    const renamedHere=local.nameChanged&&!known.isNew,renamedThere=remote.name!==cleanName(known.name);
    const name=renamedHere||!renamedThere?local.doc.name:remote.name;
    let at={key:known.key,name:local.doc.name},here={content:remote.content,sha:remote.sha256,shape:known.shape};
    if(remoteContentChanged&&local.hash!==remote.content){
     const payload=await downloadPayload(remote);
     at=await host.replace(known.key,{payload,name},{fingerprint:local.fingerprint});
     here=await hereOf(at,remote);
    }else if(name!==local.doc.name){at=await host.rename(known.key,name);here=await hereOf(at,remote);}
    rekey(known,at.key);
    adopt(known,remote,{...here,fingerprint:await fingerprintOf(at.key),local:at.name});
    delete known.isNew;
    touched.set(syncId,entryFor(syncId,known));
    const out={changed:at.key,received:remoteContentChanged||name!==local.doc.name};
    if(renamedHere&&cleanName(at.name)!==remote.name){
     // Renamed here: that name goes up over theirs.
     const sent=await upload(syncId,known,{present:true,doc:{...local.doc,key:at.key,name:at.name},hash:known.content,fingerprint:known.fingerprint},remote,'replace');
     return {...out,...sent};
    }
    return out;
   }
   if(!remoteContentChanged){
    // Renamed elsewhere, written here: keep both changes (and the name here when it was not renamed elsewhere).
    const name=local.nameChanged||remote.name===cleanName(known.name)?local.doc.name:remote.name;
    let at={key:known.key,name:local.doc.name};
    if(name!==local.doc.name){at=await host.rename(known.key,name);rekey(known,at.key);}
    return upload(syncId,known,{...local,doc:{...local.doc,key:at.key,name:at.name},fingerprint:await fingerprintOf(at.key)},remote,'replace');
   }
   // Written on both: keep both. The other computer's version arrives beside this one under its own name, and this one goes up.
   const incomingPayload=await downloadPayload(remote);
   const copyName=conflictName(remote.name,remote.device,remote.modified);
   const made=await host.create({name:copyName,payload:incomingPayload});
   locals.set(made.key,{key:made.key,name:made.name});
   const copyId=uuid();
   state.docs[copyId]={key:made.key,local:made.name,name:made.name,record:await recordNameFor(copyId,digest),tag:null,revision:0,content:null,fingerprint:null,isNew:true,seen:now()};
   state.keys[made.key]=copyId;
   const conflict={name:local.doc.name,copy:made.name,device:remote.device,at:now()};
   state.conflicts=[...state.conflicts,conflict].slice(-20);
   log('conflict: '+local.doc.name+' changed here and on '+(remote.device||'another computer')+'; theirs kept as '+made.name);
   // Their version is kept here now: this Notepad's base moves to it, so an upload that fails is retried later as a plain upload
   // over it, never as another copy of the same version.
   Object.assign(known,{tag:remote.tag,revision:remote.revision,remoteContent:remote.content,companions:remote.companions});
   await persist();
   const sent=await upload(syncId,known,local,remote,'replace');
   return {...sent,created:made.key,conflict,extra:copyId};
  }

  function rekey(known,key){
   if(key===known.key)return;
   const syncId=state.keys[known.key];
   delete state.keys[known.key];known.key=key;if(syncId)state.keys[key]=syncId;
  }
  function adopt(known,remote,{key=known.key,content,sha=remote.sha256,shape=known.shape,fingerprint,local}){
   Object.assign(known,{key,local,name:remote.name,tag:remote.tag,revision:remote.revision,content,shape,remoteContent:remote.content,fingerprint,deleted:false,
    modified:remote.modified,device:remote.device,companions:remote.companions,bytes:remote.bytes,sha,seen:now()});
  }
  /**
   * What this computer now has of a Notepad it took from iCloud: what is on disk after the write, which differs from iCloud's when
   * the host placed its pictures under another folder here and pointed the links there, or a picture folder it keeps here (an
   * old-layout folder) goes with it. So the Notepad never reads as changed here without an edit, and a rename in Finder still finds
   * it by its writing.
   */
  async function hereOf(at,remote){
   try{const described=await describe(await host.read(at.key));return {content:described.content,sha:described.sha,shape:described.shape};}
   catch(error){log((at.name??remote.name)+': '+(error?.message??error));return {content:remote.content,sha:remote.sha256,shape:null};}
  }
  function forget(syncId){
   const known=state.docs[syncId];
   if(known&&state.keys[known.key]===syncId)delete state.keys[known.key];
   delete state.docs[syncId];
  }

  /** Send this computer's version, over the version it last saw (`remote`), or as a new record. */
  async function upload(syncId,known,local,remote,mode){
   const payload=local.payload??await host.read(known.key);
   // Sent under the name every computer reads back (cleanName), so the record, the sync list and the other computers agree.
   const name=cleanName(local.doc.name);
   const revision=(remote?.revision??known.revision??0)+1;
   const built=await recordsFor({syncId,record:known.record,name,revision,payload,key:known.key});
   // Only the record this one replaces vouches for a picture in iCloud (an earlier 1.7 development build removed unused ones), and
   // a revision must never list a picture iCloud lacks.
   const there=new Set((remote&&!remote.deleted?remote.companions:[]).map(c=>c[1]));
   for(const picture of built.pictures)if(!there.has(picture.recordName))await cloud.save(picture,{mode:'force',...pass()});
   const tag=await cloud.save(built.record,remote?{mode,tag:remote.tag,...pass()}:{mode:'create',...pass()});
   Object.assign(known,{local:local.doc.name,name,tag,revision,content:built.content,remoteContent:built.content,fingerprint:local.fingerprint??await fingerprintOf(known.key),
    deleted:false,modified:built.record.fields.modified,device:String(device).slice(0,64),companions:built.companions,bytes:payload.bytes.length,sha:built.sha,shape:built.shape,seen:now()});
   delete known.isNew;
   touched.set(syncId,entryFor(syncId,known));
   return {sent:true};
  }

  if(stop){
   // The schema lacks what the saves need: nothing else is written, and the window says so in plain words.
   result.errors.unshift(stop);result.schema=true;
   state.failed={...(state.failed||{}),...failed};
   state.last={at:now(),sent:result.sent,received:result.received,removed:result.removed,errors:result.errors.length,schema:true};
   await persist();
   return finish();
  }

  // The sync list: merge what this pass learned (by revision) and save it over the version read, again if another computer saved first.
  for(const [syncId,known] of Object.entries(state.docs))if(!known.isNew&&known.tag&&!touched.has(syncId))touched.set(syncId,entryFor(syncId,known));
  let merged=index.entries,current=index;
  for(let attempt=0;attempt<5;attempt++){
   merged=new Map(current.entries);
   let dirty=false;
   for(const [syncId,entry] of touched){
    const there=merged.get(syncId);
    if(!there||there.revision<entry.revision||there.revision===entry.revision&&JSON.stringify(there)!==JSON.stringify(entry)){merged.set(syncId,entry);dirty=true;}
   }
   for(const [syncId,entry] of merged)if(entry.deleted&&entry.modified&&now()-entry.modified>TOMBSTONE_MS){merged.delete(syncId);dirty=true;}
   if(!dirty)break;
   try{
    await cloud.save({recordType:INDEX_TYPE,recordName:SYNC_INDEX,fields:{files:serializeSyncIndex(merged),written:now(),app:String(device).slice(0,64)},assets:{}},current.tag?{mode:'replace',tag:current.tag,...pass()}:{mode:'create',...pass()});
    break;
   }catch(error){
    if(!isConflict(error)||attempt===4){fail('the iCloud sync list',error);merged=null;break;}
    current=await readIndex();
   }
  }

  // 1.6.0's list, for the web reader, whenever iCloud's differs from it (a 1.6.0 computer still rewrites it with its iCloud Drive
  // copies), then the records 1.6.0 published from this computer, which sync replaces.
  if(merged&&!stop){
   try{
    const legacy=legacyIndex(merged);
    if(legacy!==current.legacyText)await cloud.save({recordType:INDEX_TYPE,recordName:LEGACY_INDEX,fields:{files:legacy,written:now(),app:String(device).slice(0,64)},assets:{}},{mode:'force',...pass()});
    const live=new Set([...merged.values()].flatMap(entry=>[entry.record,...entry.companions.map(c=>c[1])]));
    const gone=state.legacyRemove.filter(name=>RECORD.test(name)&&!live.has(name));
    if(gone.length)await cloud.remove(gone,pass());
    state.legacyRemove=[];
   }catch(error){fail('the web reader\'s list',error);}
  }
  if(stop){result.errors.unshift(stop);result.schema=true;}

  state.failed=failed;
  state.last={at:now(),sent:result.sent,received:result.received,removed:result.removed,errors:result.errors.length,...(stop?{schema:true}:{})};
  await persist();
  return finish();

  async function finish(){
   if(changed.size||created.size||removed.size||result.conflicts.length){
    try{await host.notify?.({changed:[...changed],created:[...created],removed:[...removed],conflicts:result.conflicts});}catch(error){log('notify: '+(error?.message??error));}
   }
   result.notepads=Object.values(state.docs).filter(doc=>!doc.deleted&&doc.tag).length;
   return result;
  }
 }

 /** What the sync window and the sidebar show: the signed-in Apple ID's Notepads. */
 async function summary(){
  const everything=await loadAll();
  const saved=everything.current?everything.accounts[accountKey(everything.current)]:null;
  const docs=Object.values(saved?.docs||{}).filter(doc=>doc.tag&&!doc.deleted);
  return {appleId:everything.current,notepads:docs.length,last:saved?.last??null,conflicts:Array.isArray(saved?.conflicts)?saved.conflicts.slice(-5):[]};
 }
 /** Each synced Notepad's local name and whether its last try failed (the sidebar's marks). */
 async function files(){
  const everything=await loadAll();
  const saved=everything.current?everything.accounts[accountKey(everything.current)]:null;
  const out=[];
  for(const [syncId,doc] of Object.entries(saved?.docs||{}))if(typeof doc.local==='string')out.push({name:doc.local,synced:Boolean(doc.tag&&!doc.isNew),error:saved.failed?.[syncId]??null});
  return out;
 }
 /** Signed out: what each Apple ID last agreed is kept (signing back in carries on); the Notepads here stay as they are. */
 async function signOut(){const everything=await loadAll();everything.current=null;await store.save(everything);state=null;}
 async function wasSignedIn(){return Boolean((await loadAll()).current);}

 return {run,summary,files,signOut,wasSignedIn};
}

/**
 * When to sync: soon after start, a few seconds after each save settles, on an interval while signed in, and again after a
 * failure (offline included) until it catches up. One pass at a time; a change during a pass syncs again after it.
 */
function createSyncScheduler({run,settleMs=8000,intervalMs=5*60*1000,retryMs=60*1000,startMs=3000,timers=globalThis,onResult=()=>{},onBusy=()=>{},log=()=>{}}={}){
 let timer=null,running=null,again=false,stopped=true,failures=0;
 const busy=()=>{try{onBusy();}catch{}};
 const schedule=ms=>{
  if(stopped)return;
  timers.clearTimeout(timer);
  timer=timers.setTimeout(()=>{timer=null;void now();},ms);
  timer?.unref?.();
 };
 async function pass(){
  let result;
  try{result=await run();}catch(error){result={signedIn:null,failed:true,errors:[String(error?.message??error)]};log('sync: '+(error?.message??error));}
  try{await onResult(result);}catch{}
  return result;
 }
 function now(){
  if(stopped)return Promise.resolve(null);
  if(running){again=true;return running;}
  timers.clearTimeout(timer);timer=null;
  running=pass().then(result=>{
   running=null;
   if(stopped){busy();return result;}
   if(again){again=false;schedule(settleMs);}
   else if(result?.signedIn===false)failures=0;   // nobody signed in: nothing until someone does
   else if(result?.schema){failures++;schedule(intervalMs);}   // waits for the schema: no fast retries
   else if(result?.failed||result?.errors?.length){failures++;schedule(Math.min(intervalMs,retryMs*2**Math.min(failures-1,4)));}
   else{failures=0;schedule(intervalMs);}
   busy();
   return result;
  });
  busy();
  return running;
 }
 return {
  start(ms=startMs){stopped=false;failures=0;schedule(ms);},
  changed(){if(stopped)return;if(running)again=true;else schedule(settleMs);},
  now,
  stop(){stopped=true;again=false;timers.clearTimeout(timer);timer=null;return running??Promise.resolve(null);},
  busy:()=>Boolean(running),
  active:()=>!stopped,
 };
}

module.exports={
 createSync,createSyncScheduler,recordNameFor,companionRecordFor,conflictName,cleanName,cleanCompanion,clipText,parseSyncIndex,serializeSyncIndex,legacyIndex,
 isConflict,isSchemaError,schemaMessage,SYNC_FORMAT,LEGACY_FORMAT,FILE_TYPE,INDEX_TYPE,SYNC_INDEX,LEGACY_INDEX,PART_BYTES,TOMBSTONE_MS,MISSING_LIMIT,
};
