const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const format=require('../src/archive/notepad-format.cjs'),graphics=require('../src/shared/graphics-pane.js'),nmdoc=require('../src/archive/nm-document.cjs'),zip=require('../src/archive/nm-zip.cjs');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-doc-'));
const sheet={name:'Drawing',aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},backdrop:null,strokes:[{colorHex:'#FfAa00',width:3,points:[{x:.1,y:.2},{x:.3,y:.4}]},{colorHex:'#000000',width:1,points:[{x:.5,y:.5}],pressures:[.7]}]};
const b64=v=>Buffer.from(v).toString('base64');
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(40,3)]);
const v1doc=()=>({text:'# Note\n\n![Drawing](assets/d.svg)\n\n![Pic](assets/p.png)\n\n[Spec](assets/s.txt){title="Spec sheet"}\n\n[Site](https://example.com){title="Home"}\n',
 meta:{graphicsPanes:{'assets/d.svg':{version:1}}},assets:{'assets/d.svg':b64('<svg/>'),'assets/d.svg.json':b64(graphics.encode(sheet)),'assets/p.png':b64(png),'assets/s.txt':b64('spec')}});
test('a version 1 archive converts to version 2 on first write and reads back unchanged',async()=>{
 const dir=temp(),file=path.join(dir,'Note.nm'),work=path.join(dir,'open');
 const old=format.encode({...v1doc(),id:'doc-v1',title:'Note'});fs.writeFileSync(file,old);
 assert.equal(await nmdoc.kind(file),'v1');
 const loaded=format.decode(old);
 const result=await nmdoc.write({...loaded,id:'doc-v1'},file,{workRoot:work});assert.equal(result.mode,'compact');
 assert.equal(await nmdoc.kind(file),'v2');assert.equal(fs.existsSync(path.join(work,'doc-v1')),false,'the working folder is deleted after a clean close');
 const a=await zip.openArchive(file);const names=a.entries.map(e=>e.name);await a.close();
 assert.ok(names.some(n=>/^strokes\/[\w-]+\.sqlite$/.test(n)));assert.ok(names.includes('img/p.png'));assert.ok(names.includes('assets/s.txt'));assert.ok(!names.some(n=>n.endsWith('.json')&&n!=='manifest.json'),'no sidecars in version 2');
 const back=await nmdoc.read(file,{assets:'inline'});
 assert.equal(back.id,'doc-v1');const ink=back.meta.graphicsPanes['assets/d.svg'].ink;assert.match(ink,/^[0-9a-f-]{36}$/);assert.ok(names.includes('strokes/'+ink+'.sqlite'));
 const a2=await zip.openArchive(file),md=(await zip.readEntry(a2,a2.byName.get('document.md'))).toString();await a2.close();
 assert.ok(md.includes('![Drawing](img/d.svg){.drawing ink='+ink+'}'));assert.ok(md.includes('[Spec](assets/s.txt)\\{title="Spec sheet"}'),'literal text that looks like an attribute block is escaped');assert.doesNotMatch(md,/strokes=/);
 assert.match(back.text,/\[Site\]\(https:\/\/example\.com\)\{title="Home"\}/,'an attribute block after a non-attachment link is kept byte for byte');
 const key=Object.keys(back.assets).find(n=>n.endsWith('.json'));assert.ok(key,'the sidecar is reconstructed for the editor');
 const round=graphics.decode(Buffer.from(back.assets[key],'base64'));
 assert.equal(round.strokes.length,2);assert.equal(round.strokes[0].colorHex,'#FfAa00');assert.deepEqual(round.strokes[1].pressures,[.7]);assert.equal(round.aspect,1.5);
 assert.equal(Buffer.from(back.assets['assets/p.png'],'base64').equals(png),true);
 // a second write of the same document changes nothing but may append; the content survives
 const again=await nmdoc.write({...back,id:'doc-v1'},file,{workRoot:work});assert.ok(['none','append'].includes(again.mode));
 const twice=await nmdoc.read(file,{assets:'inline'});assert.equal(twice.text,back.text);assert.deepEqual(Object.keys(twice.assets).sort(),Object.keys(back.assets).sort());
});
test('an unchanged document is not rewritten; a text edit appends only the text',async()=>{
 const dir=temp(),file=path.join(dir,'N.nm'),work=path.join(dir,'open'),doc={...v1doc(),id:'doc-2'};
 await nmdoc.write(doc,file,{workRoot:work});const first=fs.readFileSync(file);
 const back=await nmdoc.read(file,{assets:'inline'}),same=await nmdoc.write({...back,id:'doc-2'},file,{workRoot:work});assert.equal(same.mode,'none');assert.ok(fs.readFileSync(file).equals(first));
 const edited=await nmdoc.write({...back,id:'doc-2',text:back.text+'\nmore\n'},file,{workRoot:work});assert.equal(edited.mode,'append');assert.deepEqual(edited.changed,['document.md']);
 assert.ok(fs.readFileSync(file).subarray(0,first.length).equals(first));
});
test('a deleted attachment disappears from the file',async()=>{
 const dir=temp(),file=path.join(dir,'N.nm'),work=path.join(dir,'open'),doc={...v1doc(),id:'doc-3'};
 await nmdoc.write(doc,file,{workRoot:work});const back=await nmdoc.read(file,{assets:'inline'});
 delete back.assets['assets/s.txt'];back.text=back.text.replace(/\[Spec\].*\n/,'');
 await nmdoc.write({...back,id:'doc-3'},file,{workRoot:work});const a=await zip.openArchive(file);assert.equal(a.byName.has('assets/s.txt'),false);await a.close();
});
test('the pack interval setting defaults to 5 minutes, persists and rejects other values',async()=>{
 const {NotesStore}=require('../src/main/notes-store.cjs'),root=temp();
 assert.equal((await new NotesStore(root).settings()).packMinutes,5);
 await new NotesStore(root).settings({packMinutes:15});
 assert.equal((await new NotesStore(root).settings()).packMinutes,15);
 await assert.rejects(new NotesStore(root).settings({packMinutes:7}),/Choose 1/);
});
test('Compact rewrites an appended file as one generation with the same content',async()=>{
 const dir=temp(),file=path.join(dir,'N.nm'),work=path.join(dir,'open'),doc={...v1doc(),id:'doc-4'};
 await nmdoc.write(doc,file,{workRoot:work});let back=await nmdoc.read(file,{assets:'inline'});
 for(let i=0;i<3;i++){back={...back,id:'doc-4',text:back.text+'\nline '+i+'\n'};await nmdoc.write(back,file,{workRoot:work});}
 const pack=require('../src/archive/nm-pack.cjs'),before=await pack.deadSpace(file);assert.ok(before.dead>0);
 const result=await nmdoc.compact(file,{workRoot:work});assert.ok(result.after<result.before);
 assert.ok((await pack.deadSpace(file)).dead<20);const again=await nmdoc.read(file,{assets:'inline'});assert.equal(again.text,back.text);assert.deepEqual(Object.keys(again.assets).sort(),Object.keys(back.assets).sort());
 assert.equal(fs.existsSync(path.join(work,'doc-4')),false);
});
test('PDF ink in a version 1 file becomes one stroke database per PDF and reads back as ink pages',async()=>{
 const hash='ab'.repeat(32),inkSheet={name:'Page 2',aspect:1,paper:{kind:'blank',spacing:'medium',colour:'white',pdfReference:{version:1,sourceHash:hash,page:2,aspect:.75}},backdrop:null,strokes:[{colorHex:'#AA00bb',width:2,points:[{x:.2,y:.3},{x:.4,y:.6}]}]};
 const doc={id:'doc-pdf',text:'[Report.pdf](assets/report.pdf)\n',meta:{attachments:{'assets/report.pdf':{title:'Report.pdf',pageCount:3,reference:{version:1,id:'assets/report.pdf',sourceHash:hash,pages:{2:{asset:'assets/pdf-ink-1.json',revision:'x'}}}}}},
  assets:{'assets/report.pdf':b64('%PDF-1.4 fake'),'assets/pdf-ink-1.json':b64(graphics.encode(inkSheet))}};
 const dir=temp(),file=path.join(dir,'P.nm'),work=path.join(dir,'open');
 await nmdoc.write(doc,file,{workRoot:work});
 const a=await zip.openArchive(file),names=a.entries.map(e=>e.name);await a.close();
 assert.equal(names.filter(n=>n.startsWith('strokes/')).length,1);assert.ok(names.includes('assets/report.pdf'));assert.ok(!names.includes('assets/pdf-ink-1.json'));
 const back=await nmdoc.read(file,{assets:'inline'}),info=back.meta.attachments['assets/report.pdf'];
 assert.equal(info.reference.sourceHash,hash);assert.deepEqual(Object.keys(info.reference.pages),['2']);
 const sheet=graphics.decode(Buffer.from(back.assets[info.reference.pages[2].asset],'base64'));
 assert.equal(sheet.strokes[0].colorHex,'#AA00bb');assert.equal(sheet.paper.pdfReference.page,2);assert.equal(sheet.paper.pdfReference.aspect,.75);
 const a2=await zip.openArchive(file),md=(await zip.readEntry(a2,a2.byName.get('document.md'))).toString();await a2.close();
 assert.match(md,/\[Report\.pdf\]\(assets\/report\.pdf\)\{ink=[\w-]+\}/);
});
test('a .wm archive converts in place; an ink-less draft without a manifest id still gets one',async()=>{
 const dir=temp(),file=path.join(dir,'Old.wm'),work=path.join(dir,'open');
 fs.writeFileSync(file,format.encode({id:'doc-wm',text:'old\n',assets:{},meta:{}}));
 const loaded=format.decode(fs.readFileSync(file));await nmdoc.write({...loaded},file,{workRoot:work});
 assert.equal(await nmdoc.kind(file),'v2');assert.equal((await nmdoc.read(file,{assets:'inline'})).id,'doc-wm');
 const bare=path.join(dir,'Bare.nm');await nmdoc.write({text:'no id\n',assets:{},meta:{}},bare,{workRoot:work});
 assert.match((await nmdoc.read(bare,{assets:'inline'})).id,/^[0-9a-f-]{36}$/);
});
test('the v1 original is kept in version history before the first conversion (Before save snapshot)',async()=>{
 const {NotesStore}=require('../src/main/notes-store.cjs'),root=temp(),store=new NotesStore(root),dir=temp(),file=path.join(dir,'H.nm');
 const old=format.encode({...v1doc(),id:'doc-h'});fs.writeFileSync(file,old);
 const loaded=await store.register({path:file,...format.decode(old),revision:require('node:crypto').createHash('sha256').update(old).digest('hex')});
 const expected=await require('../src/main/source-file-revision.cjs').sourceFileRevision(file);
 await store.versionFromFile(file,loaded,expected,'Before save');
 const versions=await store.versions(loaded.id);assert.ok(versions.some(v=>/Before save/.test(v.label||'')),'history holds the v1 original');
});
test('converting a version 1 file first keeps a flushed copy of its exact bytes; no copy, no conversion',async()=>{
 const dir=temp(),file=path.join(dir,'Keep.nm'),work=path.join(dir,'open'),backups=path.join(dir,'originals');
 const old=format.encode({...v1doc(),id:'doc-k'});fs.writeFileSync(file,old);
 await nmdoc.write({...format.decode(old),id:'doc-k'},file,{workRoot:work,backupRoot:backups});assert.equal(await nmdoc.kind(file),'v2');
 const kept=fs.readdirSync(backups);assert.equal(kept.length,1);assert.ok(fs.readFileSync(path.join(backups,kept[0])).equals(old),'the backup is the original byte for byte');
 // a note with no library record (no id, never registered) is backed up all the same
 const bare=path.join(dir,'Bare.wm'),bareBytes=format.encode({text:'plain',assets:{}});fs.writeFileSync(bare,bareBytes);
 await nmdoc.write({...format.decode(bareBytes),id:undefined},bare,{workRoot:work,backupRoot:backups});assert.ok(fs.readdirSync(backups).some(name=>fs.readFileSync(path.join(backups,name)).equals(bareBytes)));
 // the backup cannot be written: the file stays version 1, untouched
 const blocked=path.join(dir,'Blocked.nm'),blocker=path.join(dir,'not-a-folder');fs.writeFileSync(blocked,old);fs.writeFileSync(blocker,'x');
 await assert.rejects(nmdoc.write({...format.decode(old),id:'doc-b'},blocked,{workRoot:work,backupRoot:blocker}),/backed up/);
 assert.ok(fs.readFileSync(blocked).equals(old));assert.equal(await nmdoc.kind(blocked),'v1');
});
test('write and Compact never reuse a leftover working folder that holds unsaved changes or a dead process\'s lock',async()=>{
 const working=require('../src/archive/nm-working.cjs');
 for(const leftover of ['unsaved','dead-lock']){
  const dir=temp(),file=path.join(dir,'L.nm'),work=path.join(dir,'open'),doc={...v1doc(),id:'doc-l'};
  await nmdoc.write(doc,file,{workRoot:work});
  // what a crash left: a working folder for this very file with an edit that was never packed
  const folder=path.join(work,'doc-l');fs.mkdirSync(folder,{recursive:true});fs.writeFileSync(path.join(folder,'manifest.json'),JSON.stringify({format:'notemind',version:2,id:'doc-l'}));
  fs.writeFileSync(path.join(folder,'document.md'),'# Unsaved recovery text\n');
  const state=working.newState({id:'doc-l',source:await working.takeStamp(file)});
  await working.writeState(folder,leftover==='unsaved'?{...state,changed:new Date(Date.now()+1000).toISOString()}:state);
  if(leftover==='dead-lock')fs.writeFileSync(path.join(folder,working.LOCK_NAME),JSON.stringify({pid:2147483646,host:require('node:os').hostname(),token:'t'}));
  const back=await nmdoc.read(file,{assets:'inline'});await nmdoc.write({...back,id:'doc-l',text:back.text+'\nmore\n'},file,{workRoot:work});
  await nmdoc.compact(file,{workRoot:work});
  const aside=fs.readdirSync(work).filter(name=>name.startsWith('doc-l.aside-'));assert.equal(aside.length,1,leftover+': moved aside once, not overwritten');
  assert.equal(fs.readFileSync(path.join(work,aside[0],'document.md'),'utf8'),'# Unsaved recovery text\n');
  const found=await nmdoc.scan(work,{alive:()=>false});assert.ok(found.some(entry=>entry.folder===path.join(work,aside[0])),leftover+': recovery still finds it');
  assert.match((await nmdoc.read(file)).text,/more/);
 }
});
test('converting or writing a document whose assets are raw descriptors reads them through the archive codec, sidecars included',async()=>{
 const dir=temp(),file=path.join(dir,'Raw.nm'),work=path.join(dir,'open'),doc=v1doc();fs.writeFileSync(file,format.encode({...doc,id:'doc-r'}));
 const held=new Map(),reads=[];let n=0;
 const raw=value=>{const bytes=Buffer.from(value,'base64'),token='00000000-0000-4000-8000-'+String(++n).padStart(12,'0');held.set(token,bytes);return {rawAssetToken:token,bytes:bytes.length,chars:value.length,epoch:1};};
 const readRaw=async(descriptor,{offset,length})=>{reads.push(descriptor.rawAssetToken);return new Uint8Array(held.get(descriptor.rawAssetToken).subarray(offset,offset+length));};
 const assets=Object.fromEntries(Object.entries(doc.assets).map(([name,value])=>[name,raw(value)]));
 await nmdoc.write({...doc,id:'doc-r',assets},file,{workRoot:work,readRaw,backupRoot:path.join(dir,'originals')});
 const back=await nmdoc.read(file,{assets:'inline'});
 assert.ok(Buffer.from(back.assets['assets/p.png'],'base64').equals(png));assert.equal(Buffer.from(back.assets['assets/s.txt'],'base64').toString(),'spec');
 const key=Object.keys(back.assets).find(name=>name.endsWith('.json'));assert.equal(graphics.decode(Buffer.from(back.assets[key],'base64')).strokes.length,2,'the raw ink sidecar became the drawing\'s strokes');
 assert.equal(new Set(reads).size,4,'every descriptor was read');
});
test('Duplicate of a version 2 file is one generation with every entry and a new identity',async()=>{
 const dir=temp(),file=path.join(dir,'D.nm'),copy=path.join(dir,'D copy.nm'),work=path.join(dir,'open');
 await nmdoc.write({...v1doc(),id:'doc-d'},file,{workRoot:work});let back=await nmdoc.read(file,{assets:'inline'});await nmdoc.write({...back,id:'doc-d',text:back.text+'\nmore\n'},file,{workRoot:work});
 fs.writeFileSync(copy,await nmdoc.duplicateBytes(file,{id:'doc-copy'}));back=await nmdoc.read(file,{assets:'inline'});const dup=await nmdoc.read(copy,{assets:'inline'});
 assert.equal(dup.id,'doc-copy');assert.equal(dup.text,back.text);assert.deepEqual(dup.assets,back.assets);assert.equal((await require('../src/archive/nm-pack.cjs').deadSpace(copy)).dead,0);
});
