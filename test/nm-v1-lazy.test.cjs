// Opening a version 1 notepad without reading its pictures (src/archive/nm-v1-lazy.cjs), and reading a picture again and again
// from one parsed directory (nm-zip.cjs openArchiveCached, lazy-assets.cjs stream).
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{createHash}=require('node:crypto');
const {openLazy}=require('../src/archive/nm-v1-lazy.cjs'),lazyAssets=require('../src/archive/lazy-assets.cjs'),zip=require('../src/archive/nm-zip.cjs');
const {writeVersion1}=require('./helpers/nm-version1.cjs');
const folder=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-v1-lazy-'));
// A JPEG-shaped picture: SOI, a JFIF APP0, a SOF0 saying width x height, then filler.
function jpeg(width,height,bytes,seed){const head=Buffer.from([0xff,0xd8,0xff,0xe0,0,16,0x4a,0x46,0x49,0x46,0,1,1,0,0,1,0,1,0,0,0xff,0xc0,0,17,8,height>>8,height&255,width>>8,width&255,3,1,0x22,0,2,0x11,1,3,0x11,1]);const body=Buffer.alloc(bytes-head.length-2);for(let i=0;i<body.length;i++)body[i]=(i*31+seed)&0x7f;return Buffer.concat([head,body,Buffer.from([0xff,0xd9])]);}

test('a version 1 note opens with its text, its pictures listed in place and its whole-file revision',async()=>{
 const dir=folder(),file=path.join(dir,'Log.nm');
 try{
  const pictures={'assets/word-image-1.jpg':jpeg(1050,1400,300000,1),'assets/word-image-2.jpg':jpeg(1400,1050,500000,2),'assets/tiny.jpg':jpeg(10,10,2000,3)};
  const text='# Log\n\n![Image](assets/word-image-1.jpg)\n\n![Image](assets/word-image-2.jpg)\n\n![Image](assets/tiny.jpg)\n';
  const bytes=writeVersion1(text,pictures,{id:'log-1',title:'Log'});fs.writeFileSync(file,bytes);
  const opened=await openLazy(file);
  assert.ok(opened);
  assert.equal(opened.doc.text,text);assert.equal(opened.doc.id,'log-1');assert.equal(opened.doc.title,'Log');
  assert.equal(opened.revision,createHash('sha256').update(bytes).digest('hex'),'the revision is the digest of the whole file, as for any version 1 file');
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
