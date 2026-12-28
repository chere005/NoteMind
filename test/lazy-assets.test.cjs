const{test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),native=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{randomUUID,createHash}=require('node:crypto'),{EventEmitter}=require('node:events');
const{ArchiveCodec}=require('../src/archive/archive-codec.cjs'),{DocumentAssetSessions}=require('../src/document/document-asset-sessions.cjs'),{createAssetSourceFiles}=require('../src/document/document-asset-source-files.cjs'),installIPC=require('../src/document/document-asset-ipc.cjs'),sync=require('../src/document/document-bridge.js'),references=require('../src/document/document-asset-reference.js'),uploads=require('../src/document/document-asset-upload.js');
const nmdoc=require('../src/archive/nm-document.cjs'),graphics=require('../src/shared/graphics-pane.js'),{NmSessions}=require('../src/archive/nm-session.cjs'),lazyAssets=require('../src/archive/lazy-assets.cjs'),zip=require('../src/archive/nm-zip.cjs'),{randomBytes}=require('node:crypto');
const tick=()=>new Promise(setImmediate),sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function fixture(t){const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-lazy-source-')),codec=new ArchiveCodec(),files=createAssetSourceFiles({tempRoot:root,availableBytes:async()=>8*1024**3}),owner=Object.assign(new EventEmitter(),{isDestroyed:()=>false,getOSProcessId:()=>process.pid}),server=new DocumentAssetSessions({raw:codec,referenceFiles:files}),handlers=new Map(),api={},bridge={},main=[],preload=[],world=[];
 assert.equal(typeof codec.acquireScopedRawReceiver,'function','use the real production receiver owner');
 installIPC({handle:(name,fn)=>handlers.set(name,fn)},server);let operation;handlers.set('document-call',({sender},packet)=>server.run(sender,packet,async doc=>{if(operation)return operation(doc,packet);for(const descriptor of Object.values(doc.assets))await codec.withRawAssetBytes(descriptor,bytes=>assert.equal(sha(bytes),expectedSHA));return{...doc,meta:{saved:true}};}));
 const invoke=async(channel,...args)=>{const result=await handlers.get(channel)({sender:owner},...args);if(channel==='document-asset-read'&&result?.kind)main.push(result);const cloned=structuredClone(result);if(channel==='document-asset-read'&&cloned?.kind)preload.push(cloned);return cloned;};
 vm.runInNewContext(native.readFileSync(require.resolve('../src/preload/preload.cjs'),'utf8'),{require:()=>({contextBridge:{exposeInMainWorld:(name,value)=>{if(name==='notemind'){bridge.documentCall=async packet=>structuredClone(await value.documentCall(structuredClone(packet)));for(const[key,fn]of Object.entries(value.documentAssets))api[key]=async(...args)=>{const reply=structuredClone(await fn(...structuredClone(args)));if(key==='read'&&reply?.kind)world.push(reply);return reply;};}}},ipcRenderer:{invoke},webFrame:{},webUtils:{}}),process:{platform:'darwin'},setTimeout,clearTimeout,addEventListener:()=>{}});
 const client=sync.create({uuid:randomUUID,references,lazyAssets:true,transfer:uploads.create(api,{uuid:randomUUID,yieldTask:tick}),retain:ids=>server.retain(owner,ids),invoke:packet=>bridge.documentCall(packet)});

 const source=Uint8Array.from({length:3},()=>0),expectedSHA=sha(source);
 t.after(async()=>{await server.dispose();await files.dispose();codec.dispose();await fs.rm(root,{recursive:true,force:true});});
 return{codec,files,owner,server,client,main,preload,world,setOperation:run=>operation=run};
}

const b64=v=>Buffer.from(v).toString('base64');
const pngOf=(w,h,fill)=>{const zlib=require('node:zlib'),crc=zip.crc32||(()=>0);const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type),data]),c=Buffer.alloc(4);c.writeUInt32BE(zlib.crc32(body)>>>0);return Buffer.concat([len,body,c]);};const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(w,0);ihdr.writeUInt32BE(h,4);ihdr[8]=8;ihdr[9]=0;const raw=Buffer.alloc((w+1)*h,fill);for(let y=0;y<h;y++)raw[y*(w+1)]=0;return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);};
async function noteFile(count=6){
 const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nm-lazy-')),file=path.join(dir,'Note.nm'),assets={},pictures=[];let text='# Note\n';
 for(let n=0;n<count;n++){const png=pngOf(40+n,30+n,n*7),name='assets/p'+n+'.png';pictures.push(png);assets[name]=b64(png);text+='\n![P'+n+']('+name+')\n';}
 const sheet={name:'D',aspect:1.5,paper:{kind:'ruled'},backdrop:null,strokes:[{colorHex:'#112233',width:2,points:[{x:.1,y:.2},{x:.3,y:.4}]}]};assets['assets/d.svg']=b64('<svg/>');assets['assets/d.svg.json']=b64(graphics.encode(sheet));text+='\n![D](assets/d.svg)\n';
 assets['assets/r.txt']=b64('report '.repeat(300));text+='\n[Report](assets/r.txt)\n';
 await nmdoc.write({id:'doc-lazy',text,meta:{graphicsPanes:{'assets/d.svg':{version:1}}},assets},file,{workRoot:path.join(dir,'seed')});
 return {dir,file,pictures,root:path.join(dir,'open')};
}
const count=()=>{const c={streams:0};const original=lazyAssets.stream;lazyAssets.stream=function(...args){c.streams++;return original.apply(this,args);};c.restore=()=>{lazyAssets.stream=original;};return c;};
const describeAdopt=({bytes,describe})=>bytes>0?describe():'';
test('opening a note lists its pictures and attachments without reading any of them',async t=>{
 const {file,root,pictures}=await noteFile(),sessions=new NmSessions({workRoot:root}),counter=count();t.after(()=>counter.restore());
 const {session,doc}=await sessions.openDocument(file,{adopt:describeAdopt});
 const names=Object.keys(doc.assets).filter(n=>!n.endsWith('.json'));assert.ok(names.includes('assets/p0.png')&&names.includes('assets/r.txt')&&names.includes('assets/d.svg'));
 for(const name of names)assert.equal(lazyAssets.isLazy(doc.assets[name]),true,name);
 const p3=doc.assets['assets/p3.png'];assert.equal(p3.bytes,pictures[3].length);assert.equal(p3.mime,'image/png');assert.deepEqual([p3.width,p3.height],[43,33]);
 assert.equal(counter.streams,0,'no asset bytes were read');assert.equal(native.readdirSync(root).length>0,true);
 await session.close({discard:true});
});
test('the renderer gets references: nothing is read until an asset is read, then only that asset, and the bytes are identical',async t=>{
 const f=await fixture(t),{file,root,pictures}=await noteFile(30),sessions=new NmSessions({workRoot:root}),counter=count();t.after(()=>counter.restore());
 const {doc}=await sessions.openDocument(file,{adopt:describeAdopt});
 const loaded=await f.client.hydrate(await f.server.load(f.owner,()=>doc));
 const names=Object.keys(loaded.assets).filter(n=>/p\d+\.png$/.test(n));assert.equal(names.length,30);
 for(const name of names){assert.equal(f.client.isRef(loaded.assets[name]),true);assert.equal(f.client.info(loaded.assets,name).mime,'image/png');}
 assert.equal(counter.streams,0,'opening read nothing');assert.equal(f.main.length,0);
 const hash=createHash('sha256');for await(const chunk of f.client.readChunks(loaded.assets,'assets/p7.png'))hash.update(chunk);
 assert.equal(hash.digest('hex'),sha(pictures[7]));assert.equal(counter.streams,1,'only the asset that was shown was read');
 for await(const chunk of f.client.readChunks(loaded.assets,'assets/p21.png')){void chunk;}assert.equal(counter.streams,2);
});
test('displaying PDF thumbnails leaves clean recovery drafts free of original picture bytes',async t=>{
 const f=await fixture(t),{file,root,dir,pictures}=await noteFile(3),sessions=new NmSessions({workRoot:root});
 const {session,doc}=await sessions.openDocument(file,{adopt:describeAdopt});
 const loaded=await f.client.hydrate(await f.server.load(f.owner,()=>doc));
 const name='assets/p0.png',page={text:'',assets:f.client.copyAssets(loaded.assets,[name]),meta:{}};
 f.client.retainMany([loaded.assets]);
 const {images}=require('../src/print/print-preview.cjs');
 try{
  for(const clean of [false,true]){
   f.setOperation(source=>images(source,{clean},async(input,type,remove,limit,box)=>{
    assert.equal(type,'image/png');assert.equal(remove,clean);assert.equal(limit,512);
    if(input.documentByteStream){
     assert.deepEqual(box,{width:40,height:30});
     const chunks=[];
     for await(const chunk of input.documentByteStream())chunks.push(chunk);
     assert.deepEqual(Buffer.concat(chunks),pictures[0]);
    }else await f.codec.withRawAssetBytes(input,bytes=>assert.deepEqual(bytes,pictures[0]));
    return {data:Buffer.from('thumbnail')};
   }));
   const result=await f.client.call('previewImages',page,{clean});
   assert.equal(result.assets[name],b64('thumbnail'));
   await f.client.releaseDocument(result);
  }
  f.setOperation(source=>{
   assert.ok(lazyAssets.isLazy(source.assets[name]),'a clean draft would include the original picture');
   assert.equal(source.assets[name],doc.assets[name]);
   return 'draft';
  });
  assert.equal(await f.client.call('draft',{...loaded,path:file,dirty:false}),'draft');
 }finally{
  await f.client.releaseDocument(loaded);
  await session.close({discard:true});
  await fs.rm(dir,{recursive:true,force:true});
 }
});
test('PDF layout uses known sizes and export streams only referenced originals from the open note',async t=>{
 const {layout}=require('../src/print/print-preview.cjs'),{withPrintFiles}=require('../src/print/print-asset-files.cjs');
 const {printHtml}=require('../src/main/documents.cjs');
 const f=await fixture(t),{file,root,dir,pictures}=await noteFile(3),sessions=new NmSessions({workRoot:root});
 const {session,doc}=await sessions.openDocument(file,{adopt:describeAdopt});
 const loaded=await f.client.hydrate(await f.server.load(f.owner,()=>doc));
 const names=['assets/p0.png','assets/p1.png','assets/p2.png'];
 const snapshot=f.client.capture({...loaded,assets:f.client.copyAssets(loaded.assets,names),meta:{},
  text:'![First](assets/p0.png)\n\n![Again](assets/p0.png)\n\n![Last](assets/p2.png)'});
 const reads=[],stream=lazyAssets.stream;
 t.mock.method(lazyAssets,'stream',(asset,...args)=>{reads.push(asset.name);return stream(asset,...args);});
 try{
  f.setOperation(async source=>{
   for(const name of names)assert.equal(source.assets[name],doc.assets[name],'retain the original lazy descriptor');
   return layout(source);
  });
  const html=await f.client.call('printHtml',snapshot,{preview:true});
  assert.match(html,/width="40" height="30"/);
  assert.match(html,/width="42" height="32"/);
  assert.deepEqual(reads,[],'sized page placeholders require no picture bodies');

  let folder;
  f.setOperation(async source=>{
   for(const name of names)assert.equal(source.assets[name],doc.assets[name]);
   return withPrintFiles(source,async files=>{
    folder=files.folder;
    assert.match(files.markup,/file:\/\/\//);
    assert.equal(files.bytes,pictures[0].length+pictures[2].length);
    for(const i of [0,2])assert.deepEqual(await fs.readFile(new URL(files.url(names[i]))),pictures[i]);
    assert.throws(()=>files.url(names[1]),/missing/);
    return 'staged';
   },{tempRoot:dir,render:imageUrl=>printHtml(source,{files:true,imageUrl})});
  });
  assert.equal(await f.client.call('exportDocument',snapshot,'pdf',{clean:false}),'staged');
  assert.deepEqual(reads.sort(),[names[0],names[2]],'read each printed image once, skipping the unused one');
  await assert.rejects(fs.stat(folder),{code:'ENOENT'});

  // A renderer can copy the fields of a real descriptor, but it cannot confer Main's permission to read the path.
  const cloned=structuredClone(doc.assets[names[0]]),open=t.mock.method(zip,'openArchiveCached');
  const forged={text:'![Fake](assets/p0.png)',assets:{[names[0]]:cloned}};
  await assert.rejects(withPrintFiles(forged,()=>{},{tempRoot:dir}),/Invalid printable image/);
  assert.equal(open.mock.callCount(),0,'reject the descriptor before opening an archive');
  assert.equal(reads.length,2);
  open.mock.restore();

  // Cancelling the Save panel must not fetch or retain any additional originals.
  reads.length=0;
  f.setOperation(()=>null);
  assert.equal(await f.client.call('exportDocument',snapshot,'pdf',{clean:true}),null);
  assert.deepEqual(reads,[]);

  // Background removal uses the same checked originals, one per emitted name.
  f.setOperation(async source=>{
   for(const name of names)assert.equal(source.assets[name],doc.assets[name]);
   return withPrintFiles(source,async files=>{
    for(const i of [0,2])assert.deepEqual(await fs.readFile(new URL(files.url(names[i]))),pictures[i]);
    return 'converted';
   },{tempRoot:dir,render:imageUrl=>printHtml(source,{files:true,imageUrl}),
    cleanImage:async(input,type,dimensions)=>{
     const i=reads.length===0?0:2;
     assert.equal(type,'image/png');
     assert.deepEqual(dimensions,{width:40+i,height:30+i});
     assert.equal(input.byteLength,pictures[i].length);
     const chunks=[];
     for await(const part of input.documentByteStream())chunks.push(part);
     const data=Buffer.concat(chunks);
     assert.deepEqual(data,pictures[i]);
     return {data};
    }});
  });
  assert.equal(await f.client.call('exportDocument',snapshot,'pdf',{clean:true}),'converted');
  assert.deepEqual(reads,[names[0],names[2]]);
  await assert.rejects(withPrintFiles(forged,()=>assert.fail(),{tempRoot:dir,cleanImage:()=>assert.fail()}),/Invalid printable image/);
  // Other operations still resolve every requested asset in their normal worker scope.
  f.setOperation(async source=>{
   for(const [i,name]of names.entries())
    await f.codec.withRawAssetBytes(source.assets[name],bytes=>assert.deepEqual(bytes,pictures[i]));
   return 'resolved';
  });
  assert.equal(await f.client.call('exportDocument',snapshot,'docx',{}),'resolved');
 }finally{
  await f.client.releaseDocument(snapshot);
  await f.client.releaseDocument(loaded);
  await session.close({discard:true});
  await fs.rm(dir,{recursive:true,force:true});
 }
});
test('every consumer that needs bytes gets the same bytes: an export-style operation, then Save As and Duplicate',async t=>{
 const f=await fixture(t),{file,root,dir,pictures}=await noteFile(5),sessions=new NmSessions({workRoot:root});
 const {session,doc}=await sessions.openDocument(file,{adopt:describeAdopt});
 const loaded=await f.client.hydrate(await f.server.load(f.owner,()=>doc));
 const expected=Object.fromEntries([...pictures.map((p,n)=>['assets/p'+n+'.png',p]),['assets/r.txt',Buffer.from('report '.repeat(300))]]);
 f.setOperation(async source=>{for(const [name,bytes] of Object.entries(expected)){assert.ok(source.assets[name],name);await f.codec.withRawAssetBytes(source.assets[name],got=>assert.ok(Buffer.from(got).equals(bytes),name));}return source;});
 await f.client.call('autosave',loaded);
 // Save As: a document made of lazy pictures is written whole to the new file
 const target=path.join(dir,'Copy.nm'),other=new NmSessions({workRoot:path.join(dir,'open2')});
 await other.save({...doc,id:'copy-id'},target,{pack:true});
 const copy=await nmdoc.read(target,{assets:'inline'});for(const [name,bytes] of Object.entries(expected))assert.ok(Buffer.from(copy.assets[name],'base64').equals(bytes),name);
 // Save onto itself writes nothing new for an unchanged asset; Duplicate copies every entry byte for byte
 const unchanged=await session.applyDocument(doc);assert.equal(unchanged.changed,false);
 const duplicate=await nmdoc.duplicateBytes(file),dup=path.join(dir,'Dup.nm');native.writeFileSync(dup,duplicate);const again=await nmdoc.read(dup,{assets:'inline'});for(const [name,bytes] of Object.entries(expected))assert.ok(Buffer.from(again.assets[name],'base64').equals(bytes),name);
 await session.close({discard:true});
});
test('a changed file is detected: a listed asset whose entry no longer has its CRC-32 is refused, never read as other bytes',async()=>{
 const {file,root,dir}=await noteFile(2),sessions=new NmSessions({workRoot:root});const {doc,session}=await sessions.openDocument(file,{adopt:describeAdopt});
 const stale={...doc.assets['assets/p0.png'],crc:(doc.assets['assets/p0.png'].crc+1)>>>0};
 await assert.rejects(lazyAssets.readAll(stale),error=>error.code==='LAZY_ASSET_CHANGED');await session.close({discard:true});
});

test('a lazy asset whose entry a save renamed (version 1 assets/x to img/x) is found by its CRC-32 and size', () => {
  const {located} = require('../src/archive/lazy-assets.cjs');
  const entry = (crc, size) => ({crc, size});
  const asset = {entry: 'assets/word-image-1.png', prefix: '', crc: 7, bytes: 100};
  const moved = entry(7, 100);
  assert.equal(located({byName: new Map([['img/word-image-1.png', moved], ['img/other.png', entry(8, 100)]])}, asset), moved);
  assert.equal(located({byName: new Map([['assets/word-image-1.png', entry(9, 100)]])}, asset), null, 'a changed entry under the listed name is not taken');
  const twin = entry(7, 100), own = entry(7, 100);
  assert.equal(located({byName: new Map([['img/a.png', twin], ['img/word-image-1.png', own]])}, asset), own, 'the same file name wins over an identical copy');
  assert.equal(located({byName: new Map([['img/a.png', twin], ['img/b.png', entry(7, 100)]])}, asset), null, 'two unrelated candidates are ambiguous');
  assert.equal(located({byName: new Map([['notes/b/img/word-image-1.png', moved]])}, {...asset, prefix: 'notes/a/'}), null, 'another note of a project is not searched');
});
// fillSizes is cancelled with its note: no further batch is probed and nothing is sent to the windows afterwards.
async function fillFixture(count){const {file}=await noteFile(count),archive=await zip.openArchiveCached(file,{legacy:false}),entries=[...archive.byName.keys()].filter(n=>/\.png$/.test(n)).map(name=>({name,entryName:name}));await archive.close();return {file,entries};}
test('cancelFill stops a running fill between batches and nothing is learned afterwards',async t=>{
 const {file,entries}=await fillFixture(12),sent=[];lazyAssets.onLearnedSizes(list=>sent.push(...list));t.after(()=>lazyAssets.onLearnedSizes(null));
 let gets=0;const sizes={get(){gets++;if(gets===lazyAssets.FILL_AT_ONCE)lazyAssets.cancelFill(file);return null;},set(){}};
 lazyAssets.fillSizes({file,entries,sizes});await new Promise(r=>setTimeout(r,900));
 assert.equal(gets,lazyAssets.FILL_AT_ONCE,'only the first batch was started');assert.deepEqual(sent,[]);
});
test('cancelFill before the delay clears the pending fill, and a newer fill of the same file replaces the older',async t=>{
 const {file,entries}=await fillFixture(6),sent=[];lazyAssets.onLearnedSizes(list=>sent.push(...list));t.after(()=>lazyAssets.onLearnedSizes(null));
 let gets=0;const sizes={get(){gets++;return null;},set(){}};
 lazyAssets.fillSizes({file,entries,sizes});lazyAssets.cancelFill(file);await new Promise(r=>setTimeout(r,800));assert.equal(gets,0);assert.deepEqual(sent,[]);
 lazyAssets.fillSizes({file,entries,sizes});lazyAssets.fillSizes({file,entries:entries.slice(0,2),sizes});await new Promise(r=>setTimeout(r,900));
 assert.equal(gets,2,'only the replacing fill ran');assert.equal(sent.length,2);
});
test('cancelFill with a prefix stops only that project note\'s fill',async t=>{
 const {file,entries}=await fillFixture(4),sent=[];lazyAssets.onLearnedSizes(list=>sent.push(...list));t.after(()=>lazyAssets.onLearnedSizes(null));
 const seen=[];const sizes=prefix=>({get(){seen.push(prefix);return null;},set(){}});
 lazyAssets.fillSizes({file,prefix:'notes/a/',entries:entries.slice(0,2),sizes:sizes('a')});lazyAssets.fillSizes({file,prefix:'notes/b/',entries:entries.slice(0,2),sizes:sizes('b')});
 lazyAssets.cancelFill(file,'notes/a/');await new Promise(r=>setTimeout(r,900));
 assert.deepEqual(seen,['b','b'],'the other note of the project goes on');assert.equal(sent.length,2);
});
// The display-copy digest names a picture's content (CRC-32, size, type), not its place in a file.
test('copyDigest is the same for the same bytes under assets/x.png and img/x.png in different files, and differs by CRC-32',()=>{
 const {DocumentAssetReferences}=require('../src/document/document-asset-references.cjs'),refs=new DocumentAssetReferences({files:{},raw:{}}),owner={};
 const asset=(file,entry,crc)=>Object.freeze({lazyAsset:1,entry,name:entry,bytes:5000,chars:4*Math.ceil(5000/3),crc,file,prefix:'',key:lazyAssets.key(file,'',entry,crc,5000),mime:'image/png',binaryGraphics:false});
 const a=asset('/a/One.nm','assets/x.png',123),b=asset('/b/Two.nm','img/x.png',123),c=asset('/a/One.nm','assets/x.png',124);
 assert.match(lazyAssets.copyDigest(a),/^[a-f0-9]{64}$/);assert.equal(lazyAssets.copyDigest(a),lazyAssets.copyDigest(b));assert.notEqual(lazyAssets.copyDigest(a),lazyAssets.copyDigest(c));
 const id=n=>'00000000-0000-4000-8000-00000000000'+n,fa=refs.registerLazy(owner,id(1),a),fb=refs.registerLazy(owner,id(2),b);
 assert.notEqual(fa.sha256,fb.sha256,'the reference hash still names the place');assert.equal(fa.copyDigest,fb.copyDigest);
 assert.equal(require('../src/document/document-asset-reference.js').create(fa).copyDigest,fa.copyDigest,'the renderer keeps it');
});

test('a deflated picture must pass the final archive checksum before PDF printing starts',async t=>{
 const {withPrintFiles}=require('../src/print/print-asset-files.cjs');
 const f=await fixture(t),dir=await fs.mkdtemp(path.join(os.tmpdir(),'nm-print-crc-'));
 t.after(()=>fs.rm(dir,{recursive:true,force:true}));
 const file=path.join(dir,'Damaged.nm'),name='assets/scan.svg';
 const entry=zip.encodeEntry(name,Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"/>'));
 assert.equal(entry.method,8);
 const body=zip.encodeEntry('document.md',Buffer.from('![Scan](assets/scan.svg)'));
 body.offset=0;entry.offset=body.length;entry.crc=(entry.crc+1)>>>0;entry.parts[0].writeUInt32LE(entry.crc,14);
 const directory=zip.encodeDirectory([body,entry]);
 await fs.writeFile(file,Buffer.concat([...body.parts,...entry.parts,...directory.parts,zip.encodeEocd(2,directory.size,body.length+entry.length)]));
 const archive=await zip.openArchiveCached(file,{legacy:false});
 let asset;
 try{asset=await lazyAssets.describe({file,archive,name,entryName:name});}finally{await archive.close();}
 const doc={id:'bad-picture',assets:{[name]:asset},text:'![Scan](assets/scan.svg)',meta:{}};
 const loaded=await f.client.hydrate(await f.server.load(f.owner,()=>doc));
 const {executeBytes}=require('../src/document/document-worker-bytes.cjs');
 const bridge=require('../src/document/document-byte-tools.js')({uuid:randomUUID});
 const worker={window:{NoteMindDocumentBytes:bridge,documentTools:{image:()=>assert.fail('damaged input reached the decoder')}}};
 const cleanImage=(input,type)=>executeBytes(code=>vm.runInNewContext(code,worker),'image',[input,type,true]);
 f.setOperation((source,packet)=>withPrintFiles(source,()=>assert.fail('print should not start'),{
  tempRoot:dir,cleanImage:packet.args[1].clean?cleanImage:undefined
 }));
 try{
  for(const clean of [false,true]){
   await assert.rejects(f.client.call('exportDocument',loaded,'pdf',{clean}),/archive entry .* is damaged/);
   assert.equal(bridge.stats().sessions,0);
  }
 }
 finally{await f.client.releaseDocument(loaded);}
 assert.deepEqual(await fs.readdir(dir),['Damaged.nm']);
});

test('a PDF can use pinned archive pictures while a clean draft syncs, without admitting a second simultaneous export',async t=>{
 const f=await fixture(t),{file,root,dir}=await noteFile(2),sessions=new NmSessions({workRoot:root});
 const {session,doc}=await sessions.openDocument(file,{adopt:describeAdopt});
 const loaded=await f.client.hydrate(await f.server.load(f.owner,()=>doc)),name='assets/p0.png';
 const note={...loaded,path:file,dirty:false,assets:f.client.copyAssets(loaded.assets,[name])};
 f.client.retainMany([loaded.assets]);
 const gate=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{promise,resolve};};
 const draft=gate(),pdf=gate(),started=gate(),shown=gate(),order=[];
 f.setOperation(async (snapshot,packet)=>{
  assert.ok(lazyAssets.isLazy(snapshot.assets[name]));
  order.push(packet.operation);
  if(packet.operation==='draft'){started.resolve();await draft.promise;}
  else if(order.length===2){shown.resolve();await pdf.promise;}
  return 'done';
 });
 const pending=[];
 try{
  pending.push(f.client.call('draft',note));
  await Promise.race([started.promise,pending[0]]);
  pending.push(f.client.call('exportDocument',note,'pdf',{}));
  await Promise.race([shown.promise,new Promise((_,reject)=>setTimeout(()=>reject(Error('PDF waited for the draft')),60000).unref())]);
  pending.push(f.client.call('exportDocument',note,'pdf',{}));
  await tick();
  assert.deepEqual(order,['draft','exportDocument']);
  assert.equal(f.server.session(f.owner).requests,2);
  draft.resolve();await pending[0];await tick();
  assert.deepEqual(order,['draft','exportDocument']);
  pdf.resolve();await Promise.all(pending);
  assert.deepEqual(order,['draft','exportDocument','exportDocument']);
  assert.equal(f.server.session(f.owner).requests,0);
 }finally{
  draft.resolve();pdf.resolve();await Promise.allSettled(pending);
  await f.client.releaseDocument(loaded);await session.close({discard:true});await fs.rm(dir,{recursive:true,force:true});
 }
});
