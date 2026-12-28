// The names files have in a note: a change of case, a swap or a very long name never costs a file, and a listing that fails stops the save.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {b64,temp,read,entries,manager}=require('./helpers/keep-ink.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),pack=require('../src/archive/nm-pack.cjs'),sealed=require('../src/archive/nm-seal.cjs').fsp;
const picture=n=>b64(Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(30,n)])),note=(assets,text)=>({id:'note',text:text||Object.keys(assets).map(name=>(/png$/.test(name)?'!':'')+'[x]('+name+')\n').join('\n'),meta:{},assets});
const contents=async file=>{const back=await read(file);return Object.fromEntries(Object.entries(back.assets).filter(([name])=>!name.endsWith('.json')).map(([name,data])=>{assert.ok(back.text.includes('('+name+')'),name+' is named in the text');return [name,data];}));};

test('a file whose name differs from the one it replaces in case only is saved',async t=>{
 for(const packed of [true,false]){
  const root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root);await sessions.save(note({'assets/Photo.png':picture(1),'assets/Notes.txt':b64('one')}),file,{pack:packed});
  const next={'assets/photo.png':picture(2),'assets/notes.txt':b64('two')};await sessions.save(note(next),file,{pack:packed});await sessions.save(note(next,(note(next).text+'typed\n')),file,{pack:true});await sessions.get(file).close();
  assert.deepEqual(await contents(file),next,packed?'packed in between':'in one working copy');
 }
});
test('a file given another case of its own name keeps its bytes',async t=>{
 const root=temp(t),file=path.join(root,'N.nm');await nmdoc.write(note({'assets/Photo.png':picture(1)}),file,{workRoot:path.join(root,'seed')});
 const sessions=manager(root),{doc}=await sessions.openDocument(file),value=doc.assets['assets/Photo.png'];
 await sessions.save(note({'assets/photo.png':value}),file,{pack:true});await sessions.get(file).close();assert.deepEqual(await contents(file),{'assets/photo.png':picture(1)});
});
test('a picture that becomes a link while another file takes its name: both keep their bytes',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root),one={'assets/p.png':picture(1),'assets/q.png':picture(2)};await sessions.save(note(one,'![a](assets/p.png)\n[b](assets/q.png)\n'),file);
 await sessions.save(note(one,'[a](assets/p.png)\n![b](assets/q.png)\n'),file);await sessions.save(note({'assets/q.png':picture(2),'assets/P.png':picture(3)},'[b](assets/q.png)\n![a](assets/P.png)\n'),file,{pack:true});await sessions.get(file).close();
 assert.deepEqual(await contents(file),{'assets/P.png':picture(3),'assets/q.png':picture(2)});
});
test('a very long name is shortened, and every file is there under a name of its own',async t=>{
 const long='x'.repeat(260),assets={['assets/'+long+'1.txt']:b64('one'),['assets/'+long+'2.txt']:b64('two'),['assets/'+'y'.repeat(243)+'.png']:picture(3),['assets/'+'z'.repeat(300)]:b64('three')},root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root);
 for(let i=0;i<2;i++)await sessions.save(note(assets,note(assets).text+'typed '.repeat(i)),file,{pack:true});await sessions.get(file).close();
 const back=await contents(file);assert.deepEqual(Object.values(back).sort(),Object.values(assets).sort());for(const name of (await entries(file)).keys())assert.ok(Buffer.byteLength(name)<=255,name);
 const nmproject=require('../src/archive/nm-project.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs'),project=path.join(root,'P.nmpr');await nmproject.writeNew(project);
 const projects=new ProjectSessions({workRoot:path.join(root,'projects'),setTimer:()=>null,clearTimer(){}}),held=await projects.open(project),id=await held.createNote({text:'x'});await (await held.openNote(id)).applyDocument(note(assets));await held.close();
 const doc=await nmdoc.read(project,{assets:'inline',prefix:'notes/'+id+'/'}).finally(()=>{});assert.deepEqual(Object.values(doc.assets).sort(),Object.values(assets).sort(),'in a project, where a name has less room');
});
test('a name a disk still takes and an entry does not is shortened, not left out',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),assets={['assets/'+'w'.repeat(247)+'.txt']:b64('kept')};await manager(root).save(note(assets),file,{pack:true});assert.deepEqual(Object.values(await contents(file)),[b64('kept')]);
});
test('a folder that cannot be listed, or a file with a name no entry can have, stops the pack',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),sessions=manager(root,'open',{packImpl:pack.pack});await sessions.save(note({'assets/a.txt':b64('a')}),file,{pack:true});const before=fs.readFileSync(file),{session}=await sessions.save(note({'assets/a.txt':b64('a'),'assets/b.txt':b64('b')}),file);
 const readdir=sealed.readdir;sealed.readdir=async(at,...rest)=>{if(/assets$/.test(String(at)))throw Object.assign(Error('EIO: i/o error, scandir'),{code:'EIO'});return readdir.call(sealed,at,...rest);};
 try{
  await assert.rejects(session.pack(),/EIO|could not be read/);assert.ok(fs.readFileSync(file).equals(before));
  const {exportWorkingCopy}=require('../src/archive/nm-session.cjs');await assert.rejects(exportWorkingCopy({folder:session.folder,state:session.state,target:path.join(root,'Both.nm')}),/EIO|could not be read/);assert.ok(!fs.existsSync(path.join(root,'Both.nm')));
 }finally{sealed.readdir=readdir;}
 fs.writeFileSync(path.join(session.folder,'assets','no (brackets).txt'),'kept');await assert.rejects(session.pack(),/no \(brackets\)\.txt/);assert.ok(fs.readFileSync(file).equals(before));
 fs.rmSync(path.join(session.folder,'assets','no (brackets).txt'));await session.close();assert.deepEqual(Object.keys(await contents(file)).sort(),['assets/a.txt','assets/b.txt']);
});
test('a file with the longest name an entry can have is written in pieces too',async t=>{
 const root=temp(t),file=path.join(root,'N.nm'),names=['assets/'+'v'.repeat(244)+'.txt','assets/'+'u'.repeat(244)+'.png'],doc=note({[names[0]]:b64('kept'),[names[1]]:picture(5)});await nmdoc.write(doc,file,{workRoot:path.join(root,'seed')});
 const sessions=manager(root),{doc:open}=await sessions.openDocument(file,{adopt:({describe})=>describe()}),copy=path.join(root,'Copy.nm');assert.ok(require('../src/archive/lazy-assets.cjs').isLazy(open.assets[names[0]]));
 await sessions.save({...open,id:'copy'},copy,{pack:true});for(const at of [file,copy])await sessions.get(at).close();assert.deepEqual(await contents(copy),doc.assets);
 const raw={rawAssetToken:'t',bytes:4},plain=path.join(root,'Raw.nm');await nmdoc.write({...doc,assets:{...doc.assets,[names[0]]:raw}},plain,{workRoot:path.join(root,'raw'),readRaw:async(_,{offset,length})=>Buffer.from('kept').subarray(offset,offset+length)});assert.deepEqual(await contents(plain),doc.assets);
 const folder=path.join(root,'left');fs.mkdirSync(path.join(folder,'assets'),{recursive:true});fs.writeFileSync(path.join(folder,'assets','.part-0a1b2c3d'),'half');fs.writeFileSync(path.join(folder,'assets','a.txt'),'a');assert.deepEqual([...(await pack.scanFolder(folder)).keys()],['assets/a.txt'],'what a crash left half written is no file of the note');
});
