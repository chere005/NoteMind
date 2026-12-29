// The same instant elsewhere: a file that changes while it is being opened, converted, moved or renamed (see same-instant.test.cjs).
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path');
const {folder,note}=require('./helpers/files-fixes.cjs'),{NmSessions}=require('../src/archive/nm-session.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs');
const pack=require('../src/archive/nm-pack.cjs'),working=require('../src/archive/nm-working.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),nmproject=require('../src/archive/nm-project.cjs'),{copy}=require('../src/archive/markdown-files.cjs');
let replacing=null;try{replacing=require('../src/archive/replace-file.cjs');}catch{}
const swapIn=(from,to)=>{fs.copyFileSync(from,to+'.other');fs.renameSync(to+'.other',to);};
test('a Notepad that changes while it is opened is opened as it is then',async t=>{
 for(const when of ['before the text is read','after it'])await t.test(when,async t=>{
  const root=await folder(t),file=await note(path.join(root,'Note.nm'),'# Old\n'),other=await note(path.join(root,'Newer.nm'),'# Newer\n'),unpack=pack.unpack;let first=true;
  t.mock.method(pack,'unpack',async(target,...rest)=>{const now=first;first=false;if(now&&when!=='after it')swapIn(other,file);const result=await unpack(target,...rest);if(now&&when==='after it')swapIn(other,file);return result;});
  const sessions=new NmSessions({workRoot:path.join(root,'open'),packImpl:pack.pack}),session=await sessions.open(file);
  assert.match(fs.readFileSync(path.join(session.folder,'document.md'),'utf8'),/# Newer/);assert.equal(await working.matchesStamp(file,session.state.source),true);
  const manifest=JSON.parse(fs.readFileSync(path.join(session.folder,'manifest.json'),'utf8'));assert.equal(manifest.id,'doc-Newernm');assert.equal(session.manifest.id,manifest.id);await sessions.closeAll();
 });
});
test('a project that changes while it is opened is opened as it is then',async t=>{
 const root=await folder(t),file=path.join(root,'Work.nmpr'),other=path.join(root,'Newer.nmpr');await nmproject.writeNew(file);await nmproject.writeNew(other);
 const id=async at=>{const {archive,project}=await nmproject.readContainer(at);await archive.close();return project.id;},newer=await id(other),read=nmproject.readContainer;let first=true;
 t.mock.method(nmproject,'readContainer',async(...args)=>{const result=await read(...args);if(first){first=false;const {archive}=result,close=archive.close.bind(archive);archive.close=async()=>{await close();swapIn(other,file);};}return result;});   // Windows: not while it is open
 const sessions=new ProjectSessions({workRoot:path.join(root,'open'),packImpl:pack.pack}),session=await sessions.open(file);assert.equal(session.project.id,newer);await sessions.closeAll();
});
test('a file that changed since it was judged is not converted over',async t=>{
 const root=await folder(t),file=await note(path.join(root,'Note.nm'),'# Judged\n'),{nmRevision}=require('../src/archive/nm-revision.cjs'),{sha256}=await nmRevision(file);swapIn(await note(path.join(root,'Newer.nm'),'# Newer\n'),file);const theirs=fs.readFileSync(file);
 await assert.rejects(nmdoc.write({id:'one',text:'# Ours\n',meta:{},assets:{}},file,{workRoot:path.join(root,'open'),expected:sha256}),{code:'TARGET_CHANGED'});assert.ok(fs.readFileSync(file).equals(theirs));
});
// The last instant before a file takes a name: `act` runs directly before the system is asked for it.
function before(t,act){
 if(replacing){const exclusive=(from,to)=>{act(from,to);return fs.existsSync(to)?'EEXIST':(fs.renameSync(from,to),null);},{native}=replacing.seams;replacing.seams.native={exclusive};t.after(()=>{replacing.seams.native=native;});}
 else{const rename=fsp.rename;t.mock.method(fsp,'rename',async(from,to)=>{act(from,to);return rename(from,to);});}
}
test('a file that appears at the new name in the last instant is not replaced by a rename',async t=>{
 for(const name of ['Note.nm','Pictures'])await t.test(name,async t=>{
  const root=await folder(t),source=path.join(root,name),target=path.join(root,'New '+name);if(name==='Pictures'){fs.mkdirSync(source);fs.writeFileSync(path.join(source,'a.txt'),'a');}else await note(source);
  before(t,(from,to)=>{if(to===target)fs.writeFileSync(target,'theirs');});await assert.rejects(copy(source,target,{move:true}));
  assert.equal(fs.readFileSync(target,'utf8'),'theirs');assert.ok(fs.existsSync(source));
 });
 await t.test('a protected project',async t=>{
  const root=await folder(t),source=path.join(root,'Name.nmpr'),{moveFree}=require('../src/main/protected-project.cjs');await nmproject.writeNew(source);
  before(t,(from,to)=>{if(to===path.join(root,'Free.nmpr'))fs.writeFileSync(to,'theirs');});
  const moved=await moveFree(source,'Free').catch(()=>null);
  assert.equal(fs.readFileSync(path.join(root,'Free.nmpr'),'utf8'),'theirs');if(moved)assert.equal(moved,path.join(root,'Free 2.nmpr'));
 });
});
test('a source that is replaced in the last instant of a move or a rename is not deleted',async t=>{
 const last=(t,source,act)=>{let done=false;const once=()=>{if(!done){done=true;act();}};if(replacing){replacing.seams.step=(name,{file})=>{if(name==='compared'&&file===source)once();};t.after(()=>{replacing.seams.step=null;});}else{const unlink=fsp.unlink;t.mock.method(fsp,'unlink',async file=>{if(file===source)once();return unlink(file);});}};
 await t.test('Markdown',async t=>{
  const root=await folder(t),source=path.join(root,'A.md'),target=path.join(root,'B.md');fs.writeFileSync(source,'one');fs.writeFileSync(path.join(root,'other'),'theirs');
  last(t,source,()=>fs.renameSync(path.join(root,'other'),source));await copy(source,target,{move:true}).catch(()=>{});assert.equal(fs.readFileSync(source,'utf8'),'theirs');
 });
 await t.test('an older project',async t=>{
  const root=await folder(t),home=path.join(root,'home'),source=path.join(root,'Old.nmpr');fs.mkdirSync(home);fs.writeFileSync(source,'{"version":2,"folders":[],"files":[]}');fs.writeFileSync(path.join(root,'other'),'{"version":2,"folders":["theirs"],"files":[]}');
  const service=require('../src/main/projects.cjs')(home,path.join(home,'workspaces')),project=await service.open(source);last(t,source,()=>fs.renameSync(path.join(root,'other'),source));
  await service.rename(project,'New').catch(()=>{});assert.match(fs.readFileSync(source,'utf8'),/theirs/);
 });
});
