// Opening a version 1 notepad without reading its pictures (src/archive/nm-v1-lazy.cjs), and reading a picture again and again
// from one parsed directory (nm-zip.cjs openArchiveCached, lazy-assets.cjs stream).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {openLazy}=require('../src/archive/nm-v1-lazy.cjs'),lazyAssets=require('../src/archive/lazy-assets.cjs'),zip=require('../src/archive/nm-zip.cjs');
const {writeVersion1}=require('./helpers/nm-version1.cjs');
const folder=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-v1-lazy-'));
// A JPEG-shaped picture: SOI, a JFIF APP0, a SOF0 saying width x height, then filler.
function jpeg(width,height,bytes,seed){const head=Buffer.from([0xff,0xd8,0xff,0xe0,0,16,0x4a,0x46,0x49,0x46,0,1,1,0,0,1,0,1,0,0,0xff,0xc0,0,17,8,height>>8,height&255,width>>8,width&255,3,1,0x22,0,2,0x11,1,3,0x11,1]);const body=Buffer.alloc(bytes-head.length-2);for(let i=0;i<body.length;i++)body[i]=(i*31+seed)&0x7f;return Buffer.concat([head,body,Buffer.from([0xff,0xd9])]);}

test('a version 1 note opens with its text, its pictures listed in place and its stamp revision, reading no picture whole',async()=>{
 const dir=folder(),file=path.join(dir,'Log.nm');
 try{
  const pictures={'assets/word-image-1.jpg':jpeg(1050,1400,300000,1),'assets/word-image-2.jpg':jpeg(1400,1050,500000,2),'assets/tiny.jpg':jpeg(10,10,2000,3)};
  const text='# Log\n\n![Image](assets/word-image-1.jpg)\n\n![Image](assets/word-image-2.jpg)\n\n![Image](assets/tiny.jpg)\n';
  const bytes=writeVersion1(text,pictures,{id:'log-1',title:'Log'});fs.writeFileSync(file,bytes);
  const opened=await openLazy(file);
  assert.ok(opened);
  assert.equal(opened.doc.text,text);assert.equal(opened.doc.id,'log-1');assert.equal(opened.doc.title,'Log');
  const stamped=await require('../src/archive/nm-revision.cjs').fileRevision(file);
  assert.equal(opened.revision,stamped.sha256,'the revision is the file\'s stamp (size, time, central directory), the one a save checks');
  assert.equal(stamped.version,1);assert.equal(stamped.nm,false,'still converted by a full rewrite when saved');
  assert.notEqual(opened.revision,createHash('sha256').update(bytes).digest('hex'),'not the digest of every byte');
  assert.equal((await require('../src/archive/nm-revision.cjs').fullRevision(file)).sha256,createHash('sha256').update(bytes).digest('hex'),'which is still there for a revision kept from before');
  const big=opened.doc.assets['assets/word-image-2.jpg'];
  assert.equal(lazyAssets.isLazy(big),true,'a photo is listed, not read');
  assert.deepEqual({width:big.width,height:big.height,bytes:big.bytes,mime:big.mime},{width:1400,height:1050,bytes:500000,mime:'image/jpeg'});
  assert.equal(typeof opened.doc.assets['assets/tiny.jpg'],'string','a tiny picture is carried as bytes');
  assert.ok((await lazyAssets.readAll(big)).equals(pictures['assets/word-image-2.jpg']),'a listed photo reads back byte for byte');
  assert.ok((await lazyAssets.readAll(opened.doc.assets['assets/word-image-1.jpg'])).equals(pictures['assets/word-image-1.jpg']));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('anything but a plain, sound version 1 notepad is left to the full reader',async()=>{
 const dir=folder();
 try{
  const picture={'assets/a.jpg':jpeg(800,600,100000,4)},text='![A](assets/a.jpg)\n';
  const cases={
   drawing:writeVersion1(text,picture,{kind:'drawing'}),
   workspace:writeVersion1(text,picture,{extra:[['workspace.json',Buffer.from('{}')]]}),
  };
  for(const [label,bytes] of Object.entries(cases)){const file=path.join(dir,label+'.nm');fs.writeFileSync(file,bytes);assert.equal(await openLazy(file),null,label);}
  const file=path.join(dir,'damaged.nm');fs.writeFileSync(file,writeVersion1(text,picture,{wrongDigest:['document.md']}));
  assert.equal(await openLazy(file),null,'a damaged text');
  assert.equal(await openLazy(path.join(dir,'missing.nm')),null,'a missing file');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('a picture read again reuses the parsed directory until the file changes, and a changed picture is refused',async()=>{
 const dir=folder(),file=path.join(dir,'Log.nm');
 try{
  const pictures={'assets/p.jpg':jpeg(1050,1400,300000,5),'assets/q.jpg':jpeg(1050,1400,300000,6)};
  fs.writeFileSync(file,writeVersion1('![P](assets/p.jpg)\n![Q](assets/q.jpg)\n',pictures));
  const opened=await openLazy(file),p=opened.doc.assets['assets/p.jpg'];
  const first=await zip.openArchiveCached(file,{legacy:false}),second=await zip.openArchiveCached(file,{legacy:false});
  assert.equal(first.byName,second.byName,'the second open reuses the first one\'s directory');await first.close();await second.close();
  assert.ok((await lazyAssets.readAll(p)).equals(pictures['assets/p.jpg']));
  // The same file with one picture's bytes changed in place (same size, so the directory still lists the old CRC-32).
  const bytes=fs.readFileSync(file),start=bytes.indexOf(pictures['assets/p.jpg'].subarray(0,64));bytes[start+5000]^=0xff;fs.writeFileSync(file,bytes);
  await assert.rejects(lazyAssets.readAll(p),{code:'LAZY_ASSET_CHANGED'},'a picture whose bytes no longer match its CRC-32 is refused');
  // A rewritten file (new pictures) has a new directory: the old listing no longer matches.
  fs.writeFileSync(file,writeVersion1('![P](assets/p.jpg)\n',{'assets/p.jpg':jpeg(1050,1400,300001,7)}));
  const third=await zip.openArchiveCached(file,{legacy:false});assert.notEqual(third.byName,first.byName);assert.equal(third.byName.get('assets/p.jpg').size,300001);await third.close();
  await assert.rejects(lazyAssets.readAll(p),{code:'LAZY_ASSET_CHANGED'});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('opening reads the end of the file, the text and the first bytes of the first pictures; opened again with kept sizes, no picture',async()=>{
 const dir=folder(),file=path.join(dir,'Big.nm'),log=path.join(dir,'reads.log');
 process.env.NOTEMIND_READ_ROOT=dir;process.env.NOTEMIND_READ_LOG=log;
 delete require.cache[require.resolve('./helpers/read-meter.cjs')];const meter=require('./helpers/read-meter.cjs');
 try{
  const pictures={};let text='# Big\n';for(let n=0;n<30;n++){pictures['assets/p'+n+'.jpg']=jpeg(1050,1400,300000,n);text+='\n![P](assets/p'+n+'.jpg)\n';}
  fs.writeFileSync(file,writeVersion1(text,pictures));
  const {createPictureSizes}=require('../src/main/picture-sizes.cjs'),sizes=createPictureSizes(path.join(dir,'sizes.json'));
  const read=()=>meter.totals(log,0,{all:Date.now()+1000}).all;
  const first=await openLazy(file,{sizes});const once=read();
  assert.equal(Object.keys(first.doc.assets).length,30);
  assert.equal(first.doc.assets['assets/p0.jpg'].width,1050,'the first pictures of the text have their size');
  assert.equal(first.doc.assets['assets/p29.jpg'].width,undefined,'one far down is laid out when it loads');assert.equal(first.doc.assets['assets/p29.jpg'].mime,'image/jpeg');
  assert.ok(once.bytes<400*1024,'a 9 MB note opens reading '+once.bytes+' bytes');
  fs.rmSync(log,{force:true});
  const again=await openLazy(file,{sizes});const twice=read();
  assert.deepEqual(again.doc.assets['assets/p7.jpg'].width,1050);
  assert.ok(twice.bytes<200*1024&&twice.reads<=4,'opened again it reads '+twice.reads+' times, '+twice.bytes+' bytes');
 }finally{delete process.env.NOTEMIND_READ_ROOT;delete process.env.NOTEMIND_READ_LOG;fs.rmSync(dir,{recursive:true,force:true});}
});

test('picture sizes are kept by CRC-32, size and type, and read back by a later session',()=>{
 const dir=folder(),file=path.join(dir,'sizes.json');
 try{
  const {createPictureSizes}=require('../src/main/picture-sizes.cjs'),first=createPictureSizes(file);
  assert.equal(first.get(123,4567,'a.jpg'),null);
  first.set(123,4567,'a.jpg',{mime:'image/jpeg',width:1050,height:1400,binaryGraphics:false});first.set(1,2,'b.png',{mime:'image/png'});first.flush();
  const later=createPictureSizes(file);
  assert.deepEqual(later.get(123,4567,'x/b.jpg'),{mime:'image/jpeg',binaryGraphics:false,width:1050,height:1400});
  assert.equal(later.get(123,4567,'a.png'),null,'another type is another picture');assert.equal(later.get(1,2,'b.png'),null,'a picture without a size is not kept');
  fs.writeFileSync(file,'not json');assert.equal(createPictureSizes(file).get(123,4567,'a.jpg'),null,'a damaged file is ignored');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('a note listed from its directory alone checks each local header when the entry is first read',async()=>{
 const dir=folder();
 try{
  const pictures={'assets/a.jpg':jpeg(800,600,50000,1),'assets/b.jpg':jpeg(800,600,50000,2)},bytes=writeVersion1('![A](assets/a.jpg) ![B](assets/b.jpg)\n',pictures);
  const sound=path.join(dir,'sound.nm');fs.writeFileSync(sound,bytes);
  let archive=await zip.openArchiveCached(sound,{legacy:false});
  try{
   const entry=archive.byName.get('assets/b.jpg');assert.equal(entry.dataStart,undefined,'listed without reading its local header');
   assert.ok((await zip.readEntry(archive,entry)).equals(pictures['assets/b.jpg']));assert.ok(entry.dataStart>entry.offset);
  }finally{await archive.close();}
  // The same file with the second picture's local header renamed: the directory still lists it, its read is refused.
  const damaged=Buffer.from(bytes),at=damaged.indexOf(Buffer.from('assets/b.jpg'));damaged.write('assets/x.jpg',at);
  const file=path.join(dir,'damaged.nm');fs.writeFileSync(file,damaged);
  archive=await zip.openArchiveCached(file,{legacy:false});
  try{
   assert.ok((await zip.readEntry(archive,archive.byName.get('assets/a.jpg'))).equals(pictures['assets/a.jpg']),'the other entries read as before');
   await assert.rejects(zip.readEntry(archive,archive.byName.get('assets/b.jpg')),/damaged/);
   await assert.rejects(async()=>{for await(const piece of zip.streamEntry(archive,archive.byName.get('assets/b.jpg')))void piece;},/damaged/);
  }finally{await archive.close();}
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('a directory read with legacy names serves the read without them (the version sniff, then the lazy listing); one with a legacy-only name does not',async()=>{
 const dir=folder();
 try{
  const plain=path.join(dir,'Plain.nm'),old=path.join(dir,'Old.nm');
  fs.writeFileSync(plain,writeVersion1('# P\n',{'assets/a.jpg':jpeg(10,10,2000,1)}));
  fs.writeFileSync(old,writeVersion1('# O\n',{'assets/a.jpg':jpeg(10,10,2000,1)},{extra:[['drawing.json',Buffer.from('{}')]]}));
  const sniffed=await zip.openArchiveCached(plain),listed=await zip.openArchiveCached(plain,{legacy:false});
  assert.equal(listed.entries,sniffed.entries,'the directory was parsed once');
  const reverse=path.join(dir,'Reverse.nm');fs.copyFileSync(plain,reverse);const first=await zip.openArchiveCached(reverse,{legacy:false}),second=await zip.openArchiveCached(reverse);assert.equal(second.entries,first.entries);
  await Promise.all([sniffed.close(),listed.close(),first.close(),second.close()]);
  const a=await zip.openArchiveCached(old);await a.close();
  await assert.rejects(zip.openArchiveCached(old,{legacy:false}),'a legacy-only name is still refused without legacy');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
