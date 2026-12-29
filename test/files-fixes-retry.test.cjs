// Another program holds a file for a moment: saving, renaming and packing try again, and check again before every try.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
require('./helpers/plain-rename.cjs');
const {folder,note,refuse,refusal,names}=require('./helpers/files-fixes.cjs');
const {replaceIfUnchanged}=require('../src/main/guarded-write.cjs'),{copy}=require('../src/archive/markdown-files.cjs'),zip=require('../src/archive/nm-zip.cjs');
const {NmSessions}=require('../src/archive/nm-session.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),{pack}=require('../src/archive/nm-pack.cjs');   // packed here, not in the worker, where a refusal cannot be injected
const windows={skip:process.platform!=='win32'&&'only Windows refuses a file another program has open'};
const entries=async file=>{const archive=await zip.openArchive(file);try{return archive.entries.map(entry=>entry.name).sort();}finally{await archive.close();}};

test('a Markdown file held for a moment is saved',windows,async t=>{
 const file=path.join(await folder(t),'C.md');await fs.writeFile(file,'old');
 for(const code of ['EPERM','EBUSY','EACCES']){const {left,stop}=refuse(t,'rename',args=>args[1]===file,[code,code]);await replaceIfUnchanged(file,Buffer.from('new '+code),await fs.readFile(file));stop();assert.equal(left.length,0);assert.equal(await fs.readFile(file,'utf8'),'new '+code);}
 assert.deepEqual(await names(path.dirname(file)),['C.md']);
});
test('a file somebody else changes while the save waits is not overwritten',windows,async t=>{
 const file=path.join(await folder(t),'C.md'),rename=fs.rename;await fs.writeFile(file,'old');let first=true;
 t.mock.method(fs,'rename',async(from,to)=>{if(to===file&&first){first=false;await fs.writeFile(file,'theirs');throw refusal('EPERM');}return rename(from,to);});
 await assert.rejects(replaceIfUnchanged(file,Buffer.from('mine'),Buffer.from('old')),/changed while it was being saved/);
 assert.equal(await fs.readFile(file,'utf8'),'theirs');
});
test('a save that was cancelled while it waited is not written, and a refusal that lasts is reported',windows,async t=>{
 const file=path.join(await folder(t),'C.md');await fs.writeFile(file,'old');let cancelled=false;
 const once=refuse(t,'rename',args=>{const mine=args[1]===file;if(mine)cancelled=true;return mine;},['EPERM']);
 await assert.rejects(replaceIfUnchanged(file,Buffer.from('new'),Buffer.from('old'),{beforeCommit:()=>{if(cancelled)throw Object.assign(Error('cancelled'),{name:'AbortError'});}}),{name:'AbortError'});once.stop();
 refuse(t,'rename',args=>args[1]===file,Array(50).fill('EPERM'));
 await assert.rejects(replaceIfUnchanged(file,Buffer.from('new'),Buffer.from('old')),{code:'EPERM'});
 assert.equal(await fs.readFile(file,'utf8'),'old');assert.deepEqual(await names(path.dirname(file)),['C.md']);
});
test('a note, a Markdown file and a folder held for a moment are renamed',windows,async t=>{
 const root=await folder(t);await note(path.join(root,'A.nm'));await fs.writeFile(path.join(root,'B.md'),'text');await fs.mkdir(path.join(root,'S'));await fs.writeFile(path.join(root,'S','x.txt'),'x');
 for(const [from,to,method] of [['A.nm','A2.nm','rename'],['B.md','B2.md','unlink'],['S','S2','rename']]){
  const source=path.join(root,from),{left,stop}=refuse(t,method,args=>args[0]===source,['EBUSY']);await copy(source,path.join(root,to),{move:true});stop();assert.equal(left.length,0,from);
 }
 assert.deepEqual(await names(root),['A2.nm','B2.md','S2','S2/x.txt']);
});
test('a rename that waits never replaces a file that appears at its new name',windows,async t=>{
 const root=await folder(t),source=await note(path.join(root,'A.nm')),target=path.join(root,'B.nm'),rename=fs.rename;let first=true;
 t.mock.method(fs,'rename',async(from,to)=>{if(from===source&&first){first=false;await fs.writeFile(target,'theirs');throw refusal('EBUSY');}return rename(from,to);});
 await assert.rejects(copy(source,target,{move:true}),{code:'EEXIST'});
 assert.equal(await fs.readFile(target,'utf8'),'theirs');assert.equal(await nmdoc.kind(source),'v2');
});
test('a project held for a moment is renamed',windows,async t=>{
 const root=await folder(t),home=path.join(root,'home');await fs.mkdir(home);
 const service=require('../src/main/projects.cjs')(home,path.join(home,'workspaces')),project=await service.create(path.join(root,'P.nmpr'));
 const {left}=refuse(t,'rename',args=>args[0]===project.file,['EBUSY','EPERM']);
 const renamed=await service.rename(project,'Q');assert.equal(left.length,0);assert.equal(path.basename(renamed.file),'Q.nmpr');
});
test('Ctrl+S on a .nm that another program holds for a moment is saved, with every picture',windows,async t=>{
 const root=await folder(t),file=await note(path.join(root,'N.nm')),sessions=new NmSessions({workRoot:path.join(root,'open'),packImpl:pack}),before=await entries(file);
 const {doc}=await sessions.openDocument(file);
 // The other program lets NoteMind read: only opening it for writing is refused.
 const held=refuse(t,'open',args=>args[0]===file&&args[1]!=='r',['EBUSY','EBUSY']);
 await sessions.save({...doc,text:doc.text+'\nmore\n'},file,{pack:true});held.stop();
 assert.equal(held.left.length,0);assert.match((await nmdoc.read(file)).text,/more/);assert.deepEqual(await entries(file),before);
 await sessions.closeAll();
});
test('a .nm that cannot be read during a save keeps its pictures',async t=>{
 const root=await folder(t),file=await note(path.join(root,'N.nm')),sessions=new NmSessions({workRoot:path.join(root,'open'),packImpl:pack}),before=await entries(file);
 const {doc}=await sessions.openDocument(file);
 // Version 3.3 took a file it could not read for an empty one and wrote a new one with the text alone.
 const held=refuse(t,'open',args=>args[0]===file&&args[1]==='r',Array(40).fill('EBUSY'));
 await assert.rejects(sessions.save({...doc,text:doc.text+'\nmore\n'},file,{pack:true}),{code:'EBUSY'});held.stop();
 assert.deepEqual(await entries(file),before,'nothing was replaced');
 await sessions.save({...doc,text:doc.text+'\nmore\n'},file,{pack:true});
 assert.deepEqual(await entries(file),before);const read=await nmdoc.read(file);assert.match(read.text,/more/);assert.deepEqual(Object.keys(read.lazy).sort(),['assets/d.svg','assets/p.png']);
 await sessions.closeAll();
});
test('a recent list that cannot be read is not replaced by a new one',async t=>{
 const dir=await folder(t,'recents'),file=path.join(dir,'recent.json'),list=require('../src/main/recents.cjs')(file);await list.remember(path.join(dir,'a.nm'));
 const read=fs.readFile;let refused=99;const mock=t.mock.method(fs,'readFile',async(name,...rest)=>{if(name===file&&refused-->0)throw refusal('EBUSY');return read(name,...rest);});
 await assert.rejects(list.remember(path.join(dir,'b.nm')),{code:'EBUSY'});
 refused=process.platform==='win32'?1:0;await list.remember(path.join(dir,'c.nm'));mock.mock.restore();
 assert.deepEqual((await list.read()).files.map(item=>path.basename(item.path)),['c.nm','a.nm']);
});
