'use strict';
// The name of a password protected project (docs/NM-FORMAT-v2.md sections 8.2 and 11): creating one, setting, changing and
// removing its password and renaming it, with a refused write at each step.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
require('./helpers/plain-rename.cjs');const replacing=require('../src/archive/replace-file.cjs');
const seal=require('../src/archive/nm-seal.cjs'),nmproject=require('../src/archive/nm-project.cjs'),{ProjectSession}=require('../src/archive/nm-project-session.cjs'),nmFiles=require('../src/archive/nm-open-files.cjs'),working=require('../src/archive/nm-working.cjs');
const workspaces=require('../src/main/workspaces.cjs'),{createProtect}=require('../src/main/protect.cjs'),{NotesStore}=require('../src/main/notes-store.cjs'),newProject=require('../src/main/new-project.cjs');
const MARK='Zyzzyva-marker',NEXT='Quokka-marker';
const everyFile=dir=>fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
// Files and names under `dir` that hold `needle` as UTF-8 or UTF-16LE.
const holds=(dir,needle)=>everyFile(dir).filter(file=>[Buffer.from(needle),Buffer.from(needle,'utf16le')].some(bytes=>fs.readFileSync(file).includes(bytes))||file.includes(needle));

async function setup(t,options){
 const dir=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-hidden-')));
 const folder=path.join(dir,'Documents'),home=path.join(dir,'data');await fsp.mkdir(folder);await fsp.mkdir(home);
 replacing.useFolder(path.join(dir,'replaced'));t.after(()=>replacing.useFolder(null));   // searched like the rest
 nmFiles.configure({sessions:{workRoot:path.join(dir,'work'),setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir}});
 const service=require('../src/main/projects.cjs')(home,path.join(home,'workspaces'),undefined,options);
 const h={dir,folder,home,service,answers:[],asked:[],errors:[],logged:[]};
 h.protect=createProtect({
  ask:async(info,submit)=>{h.asked.push(info);for(;;){const values=h.answers.shift();if(!values)return null;try{const result=await submit(values);if(!result.error)return result.value;h.errors.push(result.error);}catch(error){h.errors.push(error.message);}}},
  nmFiles:{sessions:nmFiles.sessions,projectSessions:nmFiles.projectSessions,recoverer:()=>({beforeOpen:async()=>{}})},
  moved:(from,to)=>service.moved(from,to),relocate:(...args)=>service.relocate(...args),userData:()=>home,log:message=>h.logged.push(message),
  tell:async files=>{await h.tell?.(files);},now:()=>Date.now()+(h.later||0),
 });
 t.after(async()=>{t.mock.restoreAll();await nmFiles.projectSessions().closeAll().catch(()=>{});seal.forgetAll();await fsp.rm(dir,{recursive:true,force:true});});
 return h;
}
// An ordinary project called `name`, with a note.
async function plain(h,name=MARK){
 const project=await h.service.create(path.join(h.folder,name)),session=await nmFiles.projectSessions().open(project.file);
 const id=await session.createNote({name:'Note'});await (await session.openNote(id)).applyDocument({id,text:'body text',meta:{},assets:{}});await nmFiles.projectSessions().closeAll();
 return project.file;
}
// A project protected as NoteMind 3.3.0 did it: the file keeps its name and holds no name.
async function legacy(h,name=MARK,password='pw'){
 const file=await plain(h,name);await seal.rewrite(file,await seal.create(password));return file;
}
// The one project file there is: whether it is protected, the name inside and the name a user is shown.
async function state(h,passwords=['pw','next']){
 const names=fs.readdirSync(h.folder);
 assert.equal(names.length,1,'one file and no leftovers: '+names.join(', '));
 const file=path.join(h.folder,names[0]),sealed=!!await seal.sealedId(file);let password=null;
 if(sealed){seal.forgetAll();for(const candidate of passwords)if(await seal.unlock(file,candidate)){password=candidate;break;}assert.ok(password,'a known password opens it');}
 const {archive,project,catalog}=await nmproject.readContainer(file);await archive.close();
 assert.equal(catalog.notes.size,1,'with its note');
 const stem=path.basename(file,'.nmpr');
 return {file,stem,sealed,password,inner:project.name??null,shown:sealed&&project.name?project.name:stem};
}
const set={password:'pw',confirm:'pw'},change={action:'change',current:'pw',password:'next',confirm:'next'},remove={action:'remove',current:'pw'};
const once=(t,object,method,when=()=>true,code='EIO')=>{
 const original=object[method];let done=false;
 t.mock.method(object,method,function(...args){if(!done&&when(...args)){done=true;return Promise.reject(Object.assign(Error(code+': refused'),{code}));}return original.apply(this,args);});
};

test('a project created with a password is sealed from its first byte under a neutral name',async t=>{
 const h=await setup(t),link=fsp.link,seen=[];
 t.mock.method(fsp,'link',async(from,to)=>{
  if(!to.endsWith('.nmpr'))return link(from,to);   // the recents lock links too
  seen.push(path.basename(from));
  assert.ok(fs.readFileSync(from).subarray(0,8).equals(seal.MAGIC),'the temporary file is already encrypted');
  assert.deepEqual(holds(h.dir,MARK),[]);
  return link(from,to);
 });
 await fsp.writeFile(path.join(h.folder,'Protected Project.nmpr'),'someone else');
 const first=await h.service.createProtected(h.folder,MARK,'pw'),second=await h.service.createProtected(h.folder,MARK,'pw');
 assert.deepEqual([first.name,second.name],['Protected Project 2','Protected Project 3']);
 assert.equal(await fsp.readFile(path.join(h.folder,'Protected Project.nmpr'),'utf8'),'someone else');
 assert.ok(seen.every(name=>/^Protected Project\.nmpr\.[0-9a-f]{8}\.tmp$/.test(name)),seen.join());
 assert.equal(seal.anyKeys(),false,'the key is not kept');
 assert.deepEqual(holds(h.dir,MARK),[]);
 assert.equal(await seal.unlock(first.file,'pw'),true);
 const {archive,project}=await nmproject.readContainer(first.file);await archive.close();
 assert.equal(project.name,MARK);assert.equal(project.version,3);
 assert.deepEqual((await fsp.readdir(h.folder)).sort(),['Protected Project 2.nmpr','Protected Project 3.nmpr','Protected Project.nmpr']);
});

test('a name taken while the project is being written goes to the next number',async t=>{
 const h=await setup(t),link=fsp.link;let raced=false;
 t.mock.method(fsp,'link',async(from,to)=>{if(!raced&&to.endsWith('.nmpr')){raced=true;fs.writeFileSync(to,'the other machine');}return link(from,to);});
 const made=await h.service.createProtected(h.folder,MARK,'pw');
 assert.equal(made.name,'Protected Project 2');
 assert.equal(await fsp.readFile(path.join(h.folder,'Protected Project.nmpr'),'utf8'),'the other machine');
 const both=await Promise.all([h.service.createProtected(h.folder,MARK,'pw'),h.service.createProtected(h.folder,MARK,'pw')]);
 assert.deepEqual(both.map(item=>item.name).sort(),['Protected Project 3','Protected Project 4']);
});

test('without hard links a protected project is written in place, encrypted once',async t=>{
 const h=await setup(t);
 const link=fsp.link;
 t.mock.method(fsp,'link',async(from,to)=>{if(!to.endsWith('.nmpr'))return link(from,to);throw Object.assign(Error('ENOTSUP'),{code:'ENOTSUP'});});
 await fsp.writeFile(path.join(h.folder,'Protected Project.nmpr'),'mine');
 // A key that still covers the name (a project that was here before) must not encrypt the bytes again.
 const stale=await seal.create('old');seal.cover(path.join(h.folder,'Protected Project 2.nmpr'),stale);
 const made=await h.service.createProtected(h.folder,MARK,'pw');
 assert.equal(made.name,'Protected Project 2');assert.equal(await fsp.readFile(path.join(h.folder,'Protected Project.nmpr'),'utf8'),'mine');
 seal.forgetAll();assert.equal(await seal.unlock(made.file,'pw'),true);
 const {archive,project}=await nmproject.readContainer(made.file);await archive.close();assert.equal(project.name,MARK);
 assert.deepEqual((await fsp.readdir(h.folder)).sort(),['Protected Project 2.nmpr','Protected Project.nmpr']);
 assert.deepEqual(holds(h.dir,MARK),[]);
});

test('New Project takes a name under the Rename rule and makes either kind',async t=>{
 const h=await setup(t),app={getPath:key=>key==='documents'?h.dir:h.home};
 const make=answers=>{h.answers=answers.map(values=>({confirm:'',password:'',folder:h.folder,...values}));h.errors=[];return newProject({app,projectService:h.service,protect:h.protect});};
 const made=await make([{name:'a/b'},{name:'..'},{name:'x'.repeat(201)},{name:MARK,password:'pw',confirm:'no'},{name:'  Plain  '}]);
 assert.equal(h.errors.length,4);assert.match(h.errors[0],/special characters/);assert.match(h.errors[2],/200/);assert.equal(h.errors[3],'The passwords do not match.');
 assert.equal(made.file,path.join(h.folder,'Plain.nmpr'));assert.equal(fs.readFileSync(made.file).subarray(0,2).toString(),'PK');
 assert.equal(await make([{name:'Plain'}]),null);assert.match(h.errors[0],/already exists/);
 const hidden=await make([{name:MARK,password:'pw',confirm:'pw'}]);
 assert.equal(hidden.file,path.join(h.folder,'Protected Project.nmpr'));assert.equal(hidden.name,'Protected Project');
 assert.deepEqual(holds(h.dir,MARK),[]);
 assert.equal(h.asked[0].mode,'create');assert.equal(h.asked[0].name,'Project');
});

test('setting, changing, renaming and removing move the name in and out of the file',async t=>{
 const h=await setup(t),first=await plain(h),id=(await h.service.registry.byFile(first)).id;
 h.answers=[set];const done=await h.protect.manage(first);
 const hidden=path.join(h.folder,'Protected Project.nmpr');
 assert.deepEqual(done,{action:'set',file:hidden});
 assert.deepEqual(holds(h.dir,MARK),[],'the old name is nowhere');
 assert.equal((await h.service.registry.byFile(hidden)).id,id);assert.equal((await h.service.registry.byFile(hidden)).name,'Protected Project');
 assert.deepEqual((await h.service.recents.read()).projects.map(x=>x.path),[hidden]);
 h.answers=[change];assert.deepEqual(await h.protect.manage(hidden),{action:'change'});assert.equal(h.asked.at(-1).name,MARK,'the unlocked window names it');
 const renamed=await h.service.rename(await h.service.registry.byFile(hidden),NEXT);
 assert.equal(renamed.file,hidden);assert.equal(renamed.name,'Protected Project');assert.equal(renamed.id,id);
 assert.deepEqual(holds(h.dir,NEXT),[]);
 assert.equal((await state(h)).inner,NEXT);
 // Taken names are left alone when the name comes back.
 await fsp.writeFile(path.join(h.dir,NEXT+'.nmpr'),'other');await fsp.rename(path.join(h.dir,NEXT+'.nmpr'),path.join(h.folder,NEXT+'.nmpr'));
 h.answers=[{action:'remove',current:'next'}];const removed=await h.protect.manage(hidden);
 assert.deepEqual(removed,{action:'remove',file:path.join(h.folder,NEXT+' 2.nmpr')});
 assert.equal(await fsp.readFile(path.join(h.folder,NEXT+'.nmpr'),'utf8'),'other');
 const {archive,project}=await nmproject.readContainer(removed.file);await archive.close();
 assert.equal('name' in project,false);
});

test('a project protected before this change takes a neutral name at its next change or rename',async t=>{
 const h=await setup(t),file=await legacy(h);
 h.answers=[{action:'change',current:'pw',password:'next',confirm:'next'}];
 const done=await h.protect.manage(file);assert.equal(done.action,'change');
 let now=await state(h);assert.deepEqual([now.stem,now.inner,now.password],['Protected Project',MARK,'next']);
 await nmFiles.projectSessions().closeAll();await fsp.rm(h.folder,{recursive:true});await fsp.mkdir(h.folder);
 const other=await legacy(h);await seal.unlock(other,'pw');
 const session=await nmFiles.projectSessions().open(other),[note]=nmproject.references(session.project.items).notes;await session.openNote(note);
 await assert.rejects(h.service.rename(await h.service.registry.byFile(other),NEXT),/Close the open notes/);
 await nmFiles.projectSessions().closeAll();
 const renamed=await h.service.rename(await h.service.registry.byFile(other),NEXT);
 now=await state(h);assert.deepEqual([now.stem,now.inner],['Protected Project',NEXT]);assert.equal(renamed.file,now.file);
});

test('a protected project is renamed while its notes are open',async t=>{
 const h=await setup(t),file=await plain(h);
 h.answers=[set];const hidden=(await h.protect.manage(file)).file;
 const session=await nmFiles.projectSessions().open(hidden),[id]=nmproject.references(session.project.items).notes,note=await session.openNote(id);
 await note.applyDocument({id,text:'typed while open',meta:{},assets:{}});
 await h.service.rename(await h.service.registry.byFile(hidden),NEXT);
 assert.equal(note.closed,false);assert.equal((await session.listing()).title,NEXT);assert.equal((await session.listing()).name,'Protected Project');
 assert.match((await note.document()).text,/typed while open/);
});

const step={
 'writing the name inside':t=>once(t,ProjectSession.prototype,'pack'),
 'writing the encrypted file':t=>once(t,seal,'rewrite'),
 'moving the file':t=>once(t,fsp,'rename',(from,to)=>/\.nmpr$/.test(from)&&/\.nmpr$/.test(to)),
};
for(const [label,fail] of Object.entries(step))test('set: a refused write while '+label+' leaves one file with its name',async t=>{
 const h=await setup(t),file=await plain(h);
 h.answers=[set];fail(t);
 const done=await h.protect.manage(file);
 t.mock.restoreAll();
 const now=await state(h);assert.equal(now.shown,MARK);
 if(now.sealed){assert.equal(now.inner,MARK);assert.equal(done.action,'set');assert.match(done.warning,/keeps its name/);assert.equal(now.file,file);}
 else{assert.equal(done,null);assert.equal(h.errors.length,1);assert.equal(now.file,file);}
});
for(const [label,fail] of Object.entries(step))test('change: a refused write while '+label+' leaves one file with its name',async t=>{
 const h=await setup(t),file=await legacy(h);
 h.answers=[change];fail(t);
 const done=await h.protect.manage(file);
 t.mock.restoreAll();
 const now=await state(h);assert.equal(now.shown,MARK);assert.equal(now.sealed,true);
 if(done){assert.equal(now.password,'next');assert.match(done.warning,/keeps its name/);}else{assert.equal(now.password,'pw');assert.equal(now.file,file);}
});
for(const [label,fail] of Object.entries(step))test('remove: a refused write while '+label+' leaves one file with its name',async t=>{
 const h=await setup(t),start=await plain(h);
 h.answers=[set];const file=(await h.protect.manage(start)).file;
 h.answers=[remove];h.errors=[];fail(t);
 const done=await h.protect.manage(file);
 t.mock.restoreAll();
 const now=await state(h);assert.equal(now.shown,MARK);
 // A name that could not be taken out of an unprotected file is ignored there.
 if(label==='writing the name inside'){assert.equal(now.sealed,false);assert.equal(done.action,'remove');assert.equal(now.stem,MARK);}
 else{assert.equal(done,null);assert.equal(h.errors.length,1);assert.equal(now.sealed,true);assert.equal(now.inner,MARK);assert.equal(now.file,file);}
});
for(const label of ['writing the name inside','moving the file'])test('rename: a refused write while '+label+' leaves one file with a whole name',async t=>{
 const h=await setup(t),file=await legacy(h);
 await seal.unlock(file,'pw');const project=await h.service.open(file);
 step[label](t);
 const result=await h.service.rename(project,NEXT).catch(error=>error);
 t.mock.restoreAll();await nmFiles.projectSessions().closeAll();
 const now=await state(h);assert.equal(now.sealed,true);assert.equal(now.file,file);
 if(label==='writing the name inside'){assert.match(result.message,/refused/);assert.equal(now.shown,MARK);}
 else{assert.equal(now.inner,NEXT);assert.match(result.renameWarnings[0],/keeps its name/);}
});

// Another process holds the registry: nothing in it changes until the function returned is called.
function busyRegistry(t,registry){
 let busy=true;for(const method of ['move','retire']){const original=registry[method];t.mock.method(registry,method,(...args)=>busy?Promise.reject(Error('The project registry is busy. Try again.')):original.apply(registry,args));}
 return ()=>{busy=false;};
}
test('a registry that cannot follow is reported, the file stays whole and the next start finishes it',async t=>{
 const h=await setup(t),file=await plain(h),known=await h.service.registry.byFile(file);
 h.answers=[set];const free=busyRegistry(t,h.service.registry);
 const done=await h.protect.manage(file);free();
 assert.equal(done.action,'set');assert.equal((await state(h)).shown,MARK);
 assert.ok(h.logged.some(line=>line.includes('Project registry')));
 const [kept]=journals(h),at=path.join(h.home,'workspaces',kept);
 await fsp.writeFile(at,JSON.stringify({...await json(at),pid:deadPid()}));await h.service.recover();
 assert.deepEqual((await stored(h)).map(item=>[item.id,item.file]),[[known.id,done.file]]);
 assert.deepEqual(journals(h),[]);assert.deepEqual(holds(h.dir,MARK),[]);
});

test('a registry that was busy is tried again in the same run',async t=>{
 const h=await setup(t,{retryMs:50}),file=await plain(h),known=await h.service.registry.byFile(file);
 h.answers=[set];const free=busyRegistry(t,h.service.registry);
 const done=await h.protect.manage(file);
 assert.equal(journals(h).length,1);assert.equal((await stored(h))[0].file,file);
 await new Promise(resolve=>setTimeout(resolve,120));assert.equal(journals(h).length,1,'it stays while the registry is busy');free();
 assert.deepEqual(await recent(h),[done.file]);
 for(let i=0;i<2400&&journals(h).length;i++)await new Promise(resolve=>setTimeout(resolve,50));
 assert.deepEqual(await recent(h),[done.file],'the second time finds it moved');
 assert.deepEqual((await stored(h)).map(item=>[item.id,item.file]),[[known.id,done.file]]);
 assert.deepEqual(journals(h),[]);assert.deepEqual(holds(h.dir,MARK),[]);
});

test('the name member is kept by an ordinary save and ignored while the project is not protected',async t=>{
 const h=await setup(t),file=path.join(h.folder,'Visible.nmpr');
 await nmproject.writeNew(file,{...nmproject.newProject(),name:MARK});
 const session=await nmFiles.projectSessions().open(file);await session.createNote({name:'Note'});await session.pack({reason:'save'});
 assert.equal((await session.listing()).title,undefined);
 await nmFiles.projectSessions().closeAll();
 const project=await workspaces.readProject(file);
 assert.equal(project.name,'Visible');assert.equal('name' in project.extra,false);assert.ok(!JSON.stringify(project).includes(MARK));
 const {archive,project:kept}=await nmproject.readContainer(file);await archive.close();assert.equal(kept.name,MARK);assert.equal(kept.version,3);
});

test('a new project does not take the id of one renamed away from its path',async t=>{
 const h=await setup(t),first=await h.service.createProtected(h.folder,MARK,'pw');
 await seal.unlock(first.file,'pw');
 h.answers=[remove];const moved=(await h.protect.manage(first.file)).file;
 const second=await h.service.createProtected(h.folder,NEXT,'pw');
 assert.equal(second.file,first.file);assert.notEqual(second.id,first.id);
 assert.equal((await h.service.registry.byFile(moved)).id,first.id);
});

const hiddenProject=h=>path.join(h.folder,'Protected Project.nmpr');
const recent=async h=>(await h.service.recents.read()).projects.map(item=>item.path);
const stored=async h=>(JSON.parse(await fsp.readFile(path.join(h.home,'workspaces','index.json'),'utf8')));

const index=h=>path.join(h.home,'workspaces','index.json');
const list=(h,items)=>fsp.writeFile(index(h),JSON.stringify(items));
const windowFolder=(h,id)=>path.join(h.home,'workspaces',id);
// What a window keeps of a project: its seed and its open tabs.
async function windowOf(h,id,file,folder=windowFolder(h,id)){
 await fsp.mkdir(path.join(folder,'note-recovery'),{recursive:true});
 await fsp.writeFile(path.join(folder,'workspace.json'),JSON.stringify({id,name:path.basename(file,'.nmpr'),folders:[],file}));
 await fsp.writeFile(path.join(folder,'note-recovery','session.json'),JSON.stringify({tabs:[{id:'t',path:path.join(file,'notes','00000000-0000-4000-8000-000000000000.nm')},{id:'o',path:path.join(h.dir,'other.nm')}],active:'t'}));
}
const json=async file=>JSON.parse(await fsp.readFile(file,'utf8'));
// What the window keeps of a note it has opened: its text and where it is.
const NOTE='00000000-0000-4000-8000-000000000000';
const draftOf=(h,id,file,dirty=false)=>new NotesStore(path.join(h.dir,'library'),path.join(windowFolder(h,id),'note-recovery')).draft({id:NOTE,path:nmproject.notePath(file,NOTE),text:'body text',assets:{},meta:{},dirty});

for(const how of ['moved','renamed'])for(const dirty of [false,true])test('a project '+how+' in Finder before its password was set leaves no name in the window folder it had'+(dirty?', nor loses the unsaved draft there':''),async t=>{
 const h=await setup(t),first=await plain(h),old=await h.service.registry.byFile(first);
 await windowOf(h,old.id,first);await draftOf(h,old.id,first,dirty);await fsp.writeFile(path.join(windowFolder(h,old.id),'startup.log'),"ENOENT: open '"+first+"'\n");
 const file=how==='moved'?path.join(h.dir,'Elsewhere',path.basename(first)):path.join(h.folder,NEXT+'.nmpr');
 await fsp.mkdir(path.dirname(file),{recursive:true});await fsp.rename(first,file);
 const now=await h.service.open(file);assert.notEqual(now.id,old.id);
 h.answers=[set];const done=await h.protect.manage(file);
 assert.deepEqual(holds(h.home,MARK),[]);assert.deepEqual(holds(h.home,NEXT),[]);
 const entries=Object.fromEntries((await stored(h)).map(item=>[item.id,item.file])),draft=path.join(windowFolder(h,old.id),'note-recovery',NOTE);
 assert.equal(entries[now.id],done.file);assert.equal(!!entries[old.id],how==='moved'||dirty,'an entry whose name is taken stays only for unsaved work');
 for(const ext of ['.json','.wm'])assert.equal(fs.existsSync(draft+ext),dirty);
 if(dirty)assert.equal((await json(draft+'.json')).path,nmproject.notePath(entries[old.id],NOTE));
});

test('a project renamed before its password is set leaves neither name in its window folder',async t=>{
 const h=await setup(t),first=await plain(h),project=await h.service.registry.byFile(first);
 await windowOf(h,project.id,first);await draftOf(h,project.id,first);
 const {file}=await h.service.rename(project,NEXT);
 assert.equal((await json(path.join(windowFolder(h,project.id),'note-recovery',NOTE+'.json'))).path,nmproject.notePath(file,NOTE));
 h.answers=[set];await h.protect.manage(file);
 assert.deepEqual(holds(h.home,MARK),[]);assert.deepEqual(holds(h.home,NEXT),[]);
});

test('the entry left where the project was before it was moved in Finder follows its name',async t=>{
 const h=await setup(t),first=await plain(h),old=await h.service.registry.byFile(first);
 const elsewhere=path.join(h.dir,'Elsewhere');await fsp.mkdir(elsewhere);
 const file=path.join(elsewhere,MARK+'.nmpr');await fsp.rename(first,file);
 // Two entries of one project: the one for where it was stays listed beside the one it is opened at.
 const now=await h.service.open(file);await list(h,[old,{...now,id:'now'}]);
 await windowOf(h,old.id,first);
 h.answers=[set];await h.protect.manage(file);
 const kept=(await stored(h)).find(item=>item.id===old.id);
 assert.deepEqual([kept.file,kept.name],[hiddenProject(h),'Protected Project']);
 assert.deepEqual((await json(path.join(windowFolder(h,old.id),'workspace.json'))).file,hiddenProject(h));
 assert.deepEqual(holds(h.dir,MARK),[]);
});

test('an entry whose new path is taken is dropped, and the window is told its id',async t=>{
 const h=await setup(t),first=await plain(h),known=await h.service.registry.byFile(first),far=path.join(h.dir,'Elsewhere');
 await list(h,[known,{...known,id:'taken',file:path.join(far,'Protected Project.nmpr'),name:'x'},{...known,id:'old',file:path.join(far,MARK+'.nmpr')}]);
 h.answers=[set];await h.protect.manage(first);
 assert.deepEqual((await stored(h)).map(item=>item.id).sort(),[known.id,'taken'].sort());
 assert.deepEqual(await h.service.registry.forgotten(),['old']);
});

// A copy of the project in another folder that is not there while the password is set, with work its window never packed.
async function copyAway(h,first,names){
 const drive=path.join(h.dir,'Drive'),copies=[];await fsp.mkdir(drive);
 for(const name of names){
  const file=path.join(drive,name+'.nmpr');await fsp.copyFile(first,file);const {id}=await h.service.open(file);
  await windowOf(h,id,file);await fsp.mkdir(path.join(windowFolder(h,id),'open','x'),{recursive:true});await fsp.writeFile(path.join(windowFolder(h,id),'open','x','document.md'),'unsaved');
  copies.push({id,file});
 }
 await fsp.rename(drive,drive+' away');
 return {copies,back:()=>fsp.rename(drive+' away',drive)};
}
for(const name of [MARK,MARK+' backup'])test('a copy on a drive that was away while the password was set opens in its own window: '+name,async t=>{
 const h=await setup(t),first=await plain(h),{copies:[copy],back}=await copyAway(h,first,[name]);
 h.answers=[set];await h.protect.manage(first);
 assert.ok(!JSON.stringify(await stored(h)).includes(MARK),'its name is not kept meanwhile');
 await back();
 // Another copy beside it is another project window.
 const other=path.join(path.dirname(copy.file),'Other.nmpr');await fsp.rename(copy.file,other);await fsp.copyFile(other,copy.file);
 const project=await h.service.open(copy.file);
 assert.deepEqual([project.id,project.file],[copy.id,copy.file],'the window folder with the unsaved work is its own again');
 assert.notEqual((await h.service.open(other)).id,copy.id);
 assert.deepEqual((await stored(h)).filter(item=>item.id===copy.id).map(item=>item.file),[copy.file]);
 assert.equal((await json(path.join(windowFolder(h,copy.id),'workspace.json'))).file,copy.file);
 assert.ok((await json(path.join(windowFolder(h,copy.id),'note-recovery','session.json'))).tabs[0].path.startsWith(copy.file+path.sep));
});

test('of two copies on that drive neither loses unsaved work',async t=>{
 const h=await setup(t),first=await plain(h),{copies,back}=await copyAway(h,first,['One','Two']);
 h.answers=[set];await h.protect.manage(first);
 assert.ok(!JSON.stringify(await stored(h)).includes('Two'),'nor keeps its name');await back();
 for(const copy of copies.reverse())assert.equal((await h.service.open(copy.file)).id,copy.id);
});

for(const id of [null,'renamed'])test('a copy on that drive that was never opened does not take the window and the unsaved work of the other one'+(id?', whose id does not come from its name':''),async t=>{
 const h=await setup(t),first=await plain(h),{copies:[copy],back}=await copyAway(h,first,['One']),two=path.join(path.dirname(copy.file),'Two.nmpr');
 if(id){const items=await stored(h);items.find(item=>item.id===copy.id).id=id;await list(h,items);await fsp.rename(windowFolder(h,copy.id),windowFolder(h,id));copy.id=id;}
 h.answers=[set];await h.protect.manage(first);await back();await fsp.copyFile(copy.file,two);
 const other=await h.service.open(two);assert.notEqual(other.id,copy.id,'a window of its own');assert.equal(other.file,two);
 assert.ok(!(await json(path.join(windowFolder(h,copy.id),'note-recovery','session.json'))).tabs[0].path.startsWith(two));
 const project=await h.service.open(copy.file);assert.deepEqual([project.id,project.file],[copy.id,copy.file]);
 assert.ok((await json(path.join(windowFolder(h,copy.id),'note-recovery','session.json'))).tabs[0].path.startsWith(copy.file+path.sep));
 assert.equal((await h.service.open(two)).id,other.id);assert.ok((await stored(h)).every(item=>!item.was));
});

test('a project renamed outside NoteMind while its drive was away links up again although another project took its old name',async t=>{
 const h=await setup(t),first=await plain(h),{copies:[copy],back}=await copyAway(h,first,['One']),renamed=path.join(path.dirname(copy.file),'Renamed.nmpr');
 h.answers=[set];await h.protect.manage(first);await back();await fsp.rename(copy.file,renamed);await fsp.copyFile(await plain(h,'Unrelated'),copy.file);
 const project=await h.service.open(renamed);assert.deepEqual([project.id,project.file],[copy.id,renamed],'with its window and unsaved work');
 assert.notEqual((await h.service.open(copy.file)).id,copy.id);
});
test('a copy that got a password elsewhere keeps its window and unsaved work when another copy beside it is opened first',async t=>{
 const h=await setup(t),first=await plain(h),{copies:[copy],back}=await copyAway(h,first,['One']),two=path.join(path.dirname(copy.file),'Two.nmpr');
 h.answers=[set];await h.protect.manage(first);await back();await fsp.copyFile(copy.file,two);
 await seal.rewrite(copy.file,await seal.create('other'));seal.forgetAll();require('../src/archive/nm-zip.cjs').dropCached(copy.file);   // nobody can look into it now
 assert.notEqual((await h.service.open(two)).id,copy.id);
 assert.ok(!(await json(path.join(windowFolder(h,copy.id),'note-recovery','session.json'))).tabs[0].path.startsWith(two));
});

test('a renamed copy keeps its unsaved work when another project on that drive is protected before it is opened',async t=>{
 const h=await setup(t),first=await plain(h),{copies:[copy],back}=await copyAway(h,first,[MARK+' B']);
 // Rename Project gives the file a name its id does not come from.
 const items=await stored(h),entry=items.find(item=>item.id===copy.id);entry.id='renamed';await list(h,items);await fsp.rename(windowFolder(h,copy.id),windowFolder(h,'renamed'));
 h.answers=[set];await h.protect.manage(first);await back();
 const other=await plain({...h,folder:path.dirname(copy.file)},NEXT);
 h.answers=[set];const done=await h.protect.manage(other);assert.equal(path.basename(done.file),'Protected Project.nmpr');
 assert.equal((await h.service.open(copy.file)).id,'renamed');
 assert.ok((await json(path.join(windowFolder(h,'renamed'),'note-recovery','session.json'))).tabs[0].path.startsWith(copy.file+path.sep));
});

test('an entry that only has the same name is dropped only when nothing is lost with it',async t=>{
 const h=await setup(t),first=await plain(h),known=await h.service.registry.byFile(first);
 const away=name=>path.join(h.dir,name,MARK+'.nmpr');
 for(const name of ['bare','other','working','draft','cloud'])await fsp.mkdir(path.join(h.dir,name));
 const {projectId,...linking}=known,item=(id,extra={})=>({...linking,id,file:away(id),...extra});
 await list(h,[known,item('bare'),item('other',{projectId:'11111111-1111-4111-8111-111111111111'}),item('working'),item('draft'),item('cloud'),item('unmounted')]);
 await fsp.mkdir(path.join(windowFolder(h,'working'),'open','x'),{recursive:true});await fsp.writeFile(path.join(windowFolder(h,'working'),'open','x','document.md'),'unsaved');
 await fsp.mkdir(path.join(windowFolder(h,'draft'),'note-recovery'),{recursive:true});await fsp.writeFile(path.join(windowFolder(h,'draft'),'note-recovery','a.json'),'{"dirty":true}');
 await fsp.writeFile(path.join(h.dir,'cloud','.'+MARK+'.nmpr.icloud'),'');
 await windowOf(h,'bare',away('bare'));
 h.answers=[set];await h.protect.manage(first);
 assert.deepEqual((await stored(h)).map(x=>x.id).sort(),[known.id,'other','working','draft','cloud','unmounted'].sort());
 assert.equal(fs.existsSync(path.join(windowFolder(h,'bare'),'workspace.json')),false);
 assert.deepEqual(await h.service.registry.forgotten(),['bare']);
});

test('start-up keeps a project whose file is not there',async t=>{
 const h=await setup(t),gone=await plain(h,'Gone'),known=await h.service.registry.byFile(gone);
 await fsp.rm(gone);await h.service.recover();
 assert.deepEqual((await stored(h)).map(item=>item.id),[known.id]);
 assert.equal(h.service.prune,undefined);
 assert.doesNotMatch(fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),/projectService\.prune/);
});

test('the open tabs a window stored follow a password set, and its logs lose the name',async t=>{
 const h=await setup(t),first=await plain(h),known=await h.service.registry.byFile(first);
 await windowOf(h,known.id,first);await windowOf(h,known.id,first,h.home);
 for(const folder of [h.home,windowFolder(h,known.id)])await fsp.writeFile(path.join(folder,'startup.log'),"2026-12-22T00:00:00.000Z renderer: ENOENT: open '"+first+"'\n2026-12-22T00:00:01.000Z load failed: -3\n");
 h.answers=[set];await h.protect.manage(first);
 for(const folder of [h.home,windowFolder(h,known.id)]){
  const {tabs}=await json(path.join(folder,'note-recovery','session.json'));
  assert.ok(tabs[0].path.startsWith(hiddenProject(h)+path.sep));assert.equal(tabs[1].path,path.join(h.dir,'other.nm'));
  assert.match(await fsp.readFile(path.join(folder,'startup.log'),'utf8'),/<file>\.nmpr'\n2026-12-22T00:00:01\.000Z load failed: -3\n$/);
 }
 assert.deepEqual(holds(h.dir,MARK),[]);
});

// ----- the rename written down before it happens -----
const journals=h=>fs.readdirSync(path.join(h.home,'workspaces')).filter(name=>name.startsWith('moving-'));
const deadPid=()=>require('node:child_process').spawnSync(process.execPath,['-e','']).pid;
async function journal(h,from,to,{pid=deadPid(),age=0}={}){
 const file=path.join(h.home,'workspaces','moving-'+require('node:crypto').randomUUID()+'.json');
 await fsp.writeFile(file,JSON.stringify({from,to,pid}));
 if(age){const when=new Date(Date.now()-age);await fsp.utimes(file,when,when);}
 return file;
}

test('a rename is written down while it happens and not after',async t=>{
 const h=await setup(t),file=await plain(h),working=require('../src/archive/nm-working.cjs'),rename=working.renameWithRetry,seen=[];
 t.mock.method(working,'renameWithRetry',async(from,to)=>{
  if(path.basename(to)==='Protected Project.nmpr')for(const name of journals(h))seen.push(await json(path.join(h.home,'workspaces',name)));
  return rename(from,to);
 });
 h.answers=[set];await h.protect.manage(file);
 assert.equal(seen.length,1);assert.deepEqual([seen[0].from,seen[0].to,seen[0].pid],[file,hiddenProject(h),process.pid]);
 assert.deepEqual(journals(h),[]);
});

test('a neutral name is taken only after the rename was written down',async t=>{
 const h=await setup(t),file=await plain(h),rename=fsp.rename;let seen=null;
 t.mock.method(fsp,'rename',async(from,target)=>{
  if(target===hiddenProject(h))seen=await Promise.all(journals(h).map(name=>json(path.join(h.home,'workspaces',name))));
  return rename(from,target);
 });
 h.answers=[set];await h.protect.manage(file);
 assert.deepEqual(seen.map(({from,to})=>[from,to]),[[file,hiddenProject(h)]]);
 // What the next start does with it is tested below.
});

test('start-up finishes a rename the app died in, keeping the id',async t=>{
 const h=await setup(t),first=await plain(h),known=await h.service.registry.byFile(first),to=hiddenProject(h);
 await seal.rewrite(first,await seal.create('pw'));await fsp.rename(first,to);
 await windowOf(h,known.id,first);await journal(h,first,to);
 await Promise.all([h.service.recover(),h.service.recover()]);
 assert.deepEqual((await stored(h)).map(item=>[item.id,item.file,item.name]),[[known.id,to,'Protected Project']]);
 assert.deepEqual((await h.service.recents.read()).projects.map(x=>x.path),[to]);
 assert.deepEqual(journals(h),[]);assert.deepEqual(holds(h.dir,MARK),[]);
});

test('start-up finishes what is left when the registry had followed already',async t=>{
 const h=await setup(t),first=await plain(h),known=await h.service.registry.byFile(first),to=hiddenProject(h);
 await seal.rewrite(first,await seal.create('pw'));await fsp.rename(first,to);await h.service.registry.move(first,to);await h.service.recents.moved(first,to);
 await windowOf(h,known.id,first);await fsp.writeFile(path.join(windowFolder(h,known.id),'startup.log'),"ENOENT: open '"+first+"'\n");await journal(h,first,to);
 await h.service.recover();
 assert.deepEqual(journals(h),[]);assert.deepEqual(holds(h.dir,MARK),[]);assert.deepEqual(await recent(h),[to]);
});

for(const both of [false,true])test('a rename finished late keeps the window the project got meanwhile'+(both?', and the first one when that has unsaved work too':''),async t=>{
 const h=await setup(t),first=await plain(h),known=await h.service.registry.byFile(first),to=hiddenProject(h);
 await seal.rewrite(first,await seal.create('pw'));await fsp.rename(first,to);await windowOf(h,known.id,first);
 const newer=await h.service.open(to);assert.notEqual(newer.id,known.id);
 for(const id of [newer.id,...(both?[known.id]:[])]){await fsp.mkdir(path.join(windowFolder(h,id),'open','x'),{recursive:true});await fsp.writeFile(path.join(windowFolder(h,id),'open','x','document.md'),'unsaved');}
 await journal(h,first,to);await h.service.recover();
 assert.equal((await h.service.open(to)).id,newer.id);assert.deepEqual(journals(h),[]);
 assert.deepEqual((await stored(h)).map(item=>item.id).sort(),(both?[newer.id,known.id]:[newer.id]).sort());
 assert.deepEqual(holds(h.dir,MARK),[]);if(!both)assert.deepEqual(await h.service.registry.forgotten(),[known.id]);
});

test('a process number in use does not hold up a rename written down before the computer started, or 30 days ago',async t=>{
 const h=await setup(t),first=await plain(h),to=hiddenProject(h);
 t.mock.method(os,'uptime',()=>3600);
 await journal(h,first,to,{pid:process.ppid,age:1800000});await h.service.recover();assert.equal(journals(h).length,1,'written since: its process runs');
 await fsp.rm(path.join(h.home,'workspaces',journals(h)[0]));
 await journal(h,first,to,{pid:process.ppid,age:7200000});await h.service.recover();assert.deepEqual(journals(h),[]);
 t.mock.method(os,'uptime',()=>90*86400);
 await journal(h,path.join(h.dir,'far','a.nmpr'),path.join(h.dir,'far','b.nmpr'),{pid:process.ppid,age:31*86400000});await h.service.recover();assert.deepEqual(journals(h),[]);
});

test('start-up removes the placeholder of a rename that never happened, and waits when it cannot tell',async t=>{
 const h=await setup(t),first=await plain(h),to=hiddenProject(h),far=path.join(h.dir,'Unmounted');
 await fsp.writeFile(to,'');await journal(h,first,to);
 await h.service.recover();
 assert.equal(fs.existsSync(to),false);assert.ok(fs.existsSync(first));assert.deepEqual(journals(h),[]);
 // Another file at the target is left alone.
 await fsp.writeFile(to,'');await journal(h,first,to);await fsp.rm(to);await fsp.writeFile(to,'mine');
 await h.service.recover();assert.equal(await fsp.readFile(to,'utf8'),'mine');assert.deepEqual(journals(h),[]);
 await journal(h,path.join(far,'a.nmpr'),path.join(far,'b.nmpr'));
 await h.service.recover();assert.equal(journals(h).length,1,'kept for the next start');
 await fsp.rm(path.join(h.home,'workspaces',journals(h)[0]));
 await journal(h,path.join(far,'a.nmpr'),path.join(far,'b.nmpr'),{age:31*86400000});
 await h.service.recover();assert.deepEqual(journals(h),[]);
 await journal(h,path.join(far,'a.nmpr'),path.join(far,'b.nmpr'),{pid:process.ppid});
 await fsp.writeFile(path.join(h.home,'workspaces','moving-0.json'),'{');
 await h.service.recover();assert.equal(journals(h).length,1,'a running process has its own; an unreadable one goes');
});

test('a project that takes a neutral name used before has one registry entry',async t=>{
 const h=await setup(t),first=await plain(h);
 h.answers=[set];await h.protect.manage(first);
 await fsp.rm(hiddenProject(h));
 const made=await h.service.createProtected(h.folder,NEXT,'pw');
 assert.equal(made.file,hiddenProject(h));
 assert.equal((await h.service.open(made.file)).id,made.id);
 assert.equal((await stored(h)).filter(item=>item.file===made.file).length,1);
});

for(const [label,late] of [['its name was taken',false],['the rename took effect',true]])test('a rename that fails after '+label+' removes no project',async t=>{
 const h=await setup(t),file=await plain(h),working=require('../src/archive/nm-working.cjs'),rename=working.renameWithRetry;
 t.mock.method(working,'renameWithRetry',async(from,to)=>{
  if(path.basename(to)!=='Protected Project.nmpr')return rename(from,to);
  if(late)await fsp.rename(from,to);else await fsp.writeFile(to,'the other machine');
  throw Object.assign(Error('ETIMEDOUT'),{code:'ETIMEDOUT'});
 });
 h.answers=[set];const done=await h.protect.manage(file);
 t.mock.restoreAll();
 if(late){assert.deepEqual(done,{action:'set',file:hiddenProject(h)});assert.equal((await state(h)).inner,MARK);}
 else{assert.match(done.warning,/keeps its name/);assert.ok(await seal.sealedId(file));assert.equal(await fsp.readFile(hiddenProject(h),'utf8'),'the other machine');}
});

test('nothing unprotected and no name waits in the folder of replaced files, whatever was saved just before',async t=>{
 const h=await setup(t),file=await plain(h),replaced=path.join(h.dir,'replaced'),waiting=()=>fs.existsSync(replaced)?fs.readdirSync(replaced):[];
 const temp=path.join(h.folder,'.next.tmp');await fsp.copyFile(file,temp);await replacing.replaceFile(temp,file);assert.equal(waiting().length,2,'what was replaced just before, and its record');
 h.answers=[set];await h.protect.manage(file);await new Promise(done=>setTimeout(done,50));
 assert.deepEqual(waiting(),[]);assert.deepEqual(holds(h.dir,MARK),[]);assert.equal((await state(h)).inner,MARK);
});
// What the sidebar does when the folder watcher fires while the password is being derived.
const listMeanwhile=(t,file)=>{const create=seal.create;t.mock.method(seal,'create',async(...args)=>{await nmFiles.projectSessions().open(file);return create(...args);});};
test('a listing made while a password is set leaves no plain working copy',async t=>{
 const h=await setup(t),file=await plain(h);
 h.answers=[set];listMeanwhile(t,file);await h.protect.manage(file);
 assert.deepEqual(nmFiles.projectSessions().list(),[]);
 assert.deepEqual(holds(h.dir,MARK),[]);
});
test('a listing made while a password is changed leaves nothing that cannot be saved',async t=>{
 const h=await setup(t),file=await legacy(h);
 h.answers=[change];listMeanwhile(t,file);await h.protect.manage(file);
 assert.deepEqual(nmFiles.projectSessions().list(),[]);
 assert.deepEqual(holds(h.dir,MARK),[]);
});

test('the sidebar waits to list a project until its password is set',async t=>{
 const h=await setup(t),file=await plain(h),handlers={};
 require('../src/main/project-ipc.cjs')({ipcMain:{handle:(name,job)=>{handlers[name]=job;}},dialog:{},getWin:()=>null,nmFiles,projectService:h.service,protect:h.protect});
 const create=seal.create;let settled=false,listing;
 t.mock.method(seal,'create',async(...args)=>{
  listing=handlers['project-tree'](null,file).finally(()=>{settled=true;});
  await new Promise(resolve=>setTimeout(resolve,200));assert.equal(settled,false,'the listing waits');
  return create(...args);
 });
 h.answers=[set];const done=await h.protect.manage(file);
 assert.equal(done.action,'set');assert.deepEqual(h.errors,[]);
 const quiet={moved:true,readOnly:true,rows:[],orphans:[],hits:[]};
 assert.deepEqual(await listing,quiet);assert.deepEqual(await handlers['project-tree'](null,file,'body'),quiet);
 assert.equal((await handlers['project-tree'](null,done.file)).rows.length,1);
 assert.deepEqual((await state(h)).inner,MARK);
});

test('when the eight hours end after a password was set here, the sidebar offers Unlock and asks nothing',async t=>{
 const h=await setup(t),file=await plain(h),handlers={};
 require('../src/main/project-ipc.cjs')({ipcMain:{handle:(name,job)=>{handlers[name]=job;}},dialog:{},getWin:()=>null,nmFiles,projectService:h.service,protect:h.protect});
 h.answers=[set];const {file:hidden}=await h.protect.manage(file);h.asked.length=0;
 assert.equal((await handlers['project-tree'](null,hidden)).rows.length,1);
 let listing;h.tell=async()=>{listing=await handlers['project-tree'](null,hidden);};
 h.later=seal.TTL_MS+1000;await h.protect.sweep();
 const locked={locked:true,readOnly:true,rows:[],orphans:[]};
 assert.deepEqual(listing,locked);assert.deepEqual(await handlers['project-tree'](null,hidden),locked);assert.deepEqual(h.asked,[]);
});

// The save path of main.cjs, with its real modules.
function mainSave(h){
 const source=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),cut=(start,end)=>{const at=source.indexOf(start);return source.slice(at,source.indexOf(end,at));};
 const {keyPath,physicalPath}=require('../src/main/path-key.cjs');
 const load=require('node:module').createRequire(require.resolve('../src/main/main.cjs')),actual=load('./protect.cjs'),protect={...actual,changeOf:file=>h.protect.changeOf(file),where:file=>h.protect.where(file),idle:file=>h.protect.idle(file)};
 const context={fs:fsp,path,keyPath,physicalPath,nmFiles,notesStore:new NotesStore(path.join(h.dir,'library')),notesIPC:{send(){}},notice(){},win:null,projectService:h.service,require:name=>name==='./protect.cjs'?protect:load(name)};
 return require('node:vm').runInNewContext(cut('const documentWrites=new Map();',"ipcMain.handle('save',")+cut('async function openPath(',"ipcMain.handle('open'")+'\n({saveDocument,settleDocumentWrites,openPath,placed:typeof placed==="function"?placed:null})',context);
}
// The text of the one note in `file`, a project or a Notepad.
async function textIn(file){
 const zip=require('../src/archive/nm-zip.cjs'),archive=await zip.openArchiveCached(file);
 try{return (await zip.readEntry(archive,archive.entries.find(entry=>/(^|\/)document\.md$/.test(entry.name)))).toString('utf8');}finally{await archive.close();}
}
for(const kind of ['project note','Notepad'])test('a save of a '+kind+' made while a password is set lands in the file',async t=>{
 const h=await setup(t),{saveDocument}=mainSave(h),create=seal.create;let file,note,saving;
 if(kind==='project note'){
  file=await plain(h);const {archive,catalog}=await nmproject.readContainer(file);await archive.close();
  const id=[...catalog.notes.keys()][0];note={id,path:nmproject.notePath(file,id)};
 }else{
  file=path.join(h.folder,'Single.nm');const made=await saveDocument({id:require('node:crypto').randomUUID(),path:file,text:'body text',meta:{},assets:{}},false,false);   // held open, as a window holds its Notepad
  note={id:made.id,path:file,revision:made.revision};
 }
 t.mock.method(seal,'create',async(...args)=>{
  saving=saveDocument({...note,text:'typed meanwhile',meta:{},assets:{}},false,true).catch(error=>error);
  await new Promise(resolve=>setTimeout(resolve,300));return create(...args);
 });
 h.answers=[set];const done=await h.protect.manage(file);assert.equal(done.action,'set');assert.deepEqual(h.errors,[]);
 const outcome=await saving,at=done.file||file;
 assert.equal(outcome.message,undefined);
 assert.equal(outcome.path,kind==='Notepad'?file:nmproject.notePath(at,note.id));
 await nmFiles.projectSessions().closeAll();await nmFiles.sessions().closeAll();
 assert.match(await textIn(at),/typed meanwhile/,'an edit reported as saved is in the file');
 assert.equal(h.protect.changeOf(file),null);
});

// Text from before a crash is encrypted with the old password, so the change is refused; a save made meanwhile has waited for it.
for(const [action,answer] of Object.entries({set,change,remove}))test(action+': refused while text from before a crash waits, and the save made meanwhile lands in the file',async t=>{
 const h=await setup(t),{saveDocument}=mainSave(h),file=path.join(h.folder,'Single.nm'),id=require('node:crypto').randomUUID(),work=path.join(h.dir,'work');
 let doc=await saveDocument({id,path:file,text:'body',meta:{},assets:{}},false,false);
 if(action!=='set'){h.answers=[set];doc.revision=(await h.protect.manage(file)).revision;}
 doc=await saveDocument({...doc,text:'typed before the crash',meta:{},assets:{}},false,true);
 const sessions=nmFiles.sessions(),session=sessions.get(file);session.clearTimers();session.closed=true;sessions.forget(session);
 await fsp.writeFile(path.join(session.folder,'working.lock'),JSON.stringify({pid:999999,host:os.hostname(),token:'gone'}));
 const salt=await seal.sealedId(file),before=fs.readFileSync(file);let saving;
 h.answers=[answer];const {listWorking}=working;
 t.mock.method(working,'listWorking',(...args)=>{saving??=saveDocument({...doc,text:'typed meanwhile',meta:{},assets:{}},false,false).catch(error=>error);return listWorking(...args);});
 const done=await h.protect.manage(file);t.mock.restoreAll();
 assert.match(h.errors.join(),/"Single" has unsaved changes from before NoteMind last closed/);assert.equal(done?.action??null,null);
 assert.ok(saving,'a save was made while the change ran');const outcome=await saving;assert.equal(outcome.message,undefined);
 assert.equal(h.protect.changeOf(file),null);assert.equal(await seal.sealedId(file),salt,'the password is what it was');assert.notDeepEqual(fs.readFileSync(file),before);
 assert.match(await textIn(file),/typed meanwhile/);
 const left=working.listWorking(work).map(({folder})=>{try{return seal.fs.readFileSync(path.join(folder,'document.md'),'utf8');}catch{return '';}});
 assert.ok(left.some(text=>/typed before the crash/.test(text)),'what waited is still there to recover');
});

test('a change tells the new revision only of a Notepad this process held',async t=>{
 const h=await setup(t),{saveDocument}=mainSave(h),file=path.join(h.folder,'Single.nm');
 const {revision}=await saveDocument({id:require('node:crypto').randomUUID(),path:file,text:'body',meta:{},assets:{}},false,false);
 h.answers=[set];const held=await h.protect.manage(file);
 assert.equal(held.revision,(await require('../src/archive/nm-revision.cjs').fileRevision(file)).sha256);assert.notEqual(held.revision,revision);
 await nmFiles.sessions().closeAll();
 h.answers=[change];assert.equal((await h.protect.manage(file)).revision,undefined);
});

// A Notepad this process holds open, protected unless its password is about to be set, and a version of it saved by another machine.
async function heldNotepad(h,action){
 const {saveDocument}=mainSave(h),file=path.join(h.folder,'Single.nm'),copy=path.join(h.dir,'Other.nm'),id=require('node:crypto').randomUUID();
 let doc=await saveDocument({id,path:file,text:'body',meta:{},assets:{}},false,false);
 if(action!=='set'){h.answers=[set];doc.revision=(await h.protect.manage(file)).revision;doc=await saveDocument({...doc,text:'body again',meta:{},assets:{}},false,false);}
 await fsp.copyFile(file,copy);await seal.adopt(copy);
 const {NmSessions}=require('../src/archive/nm-session.cjs'),other=new NmSessions({workRoot:path.join(h.dir,'other'),setTimer:()=>null,clearTimer:()=>{},tempDirectory:h.dir});
 const {id:held}=(await other.openDocument(copy)).doc;await other.save({id:held,text:'the other machine',meta:{},assets:{}},copy,{pack:true});await other.closeAll();
 return {file,doc,saveDocument,arrive:()=>fsp.rename(copy,file)};
}
const answers={set,change,remove};
for(const action of Object.keys(answers))for(const when of ['before the change','while the file is released','just before it is rewritten'])test(action+': a version from another machine that came '+when+' is not overwritten unasked',async t=>{
 const h=await setup(t),{file,doc,saveDocument,arrive}=await heldNotepad(h,action),session=nmFiles.sessions().get(file);assert.ok(session);
 if(when==='before the change')await arrive();
 else if(when==='just before it is rewritten'){const rewrite=seal.rewrite;t.mock.method(seal,'rewrite',async(...args)=>{await arrive();return rewrite(...args);});}
 else{const close=session.close;session.close=async(...args)=>{const result=await close.apply(session,args);await arrive();return result;};}
 h.answers=[answers[action]];const done=await h.protect.manage(file);
 assert.equal(done.action,action);assert.equal(done.revision,undefined,'the window is not told a version it never saw');
 await assert.rejects(saveDocument({...doc,text:'typed meanwhile',meta:{},assets:{}},false,false),/changed outside this window/);
 await nmFiles.sessions().closeAll();assert.match(await textIn(file),/the other machine/);
});

for(const action of Object.keys(answers))test(action+': a Notepad can still be saved after the change failed',async t=>{
 const h=await setup(t),{file,doc,saveDocument}=await heldNotepad(h,action);
 // Autosaved since: only the change writes this into the file.
 const kept=await saveDocument({...doc,text:'autosaved',meta:{},assets:{}},false,true);
 once(t,seal,'rewrite');h.errors=[];h.answers=[answers[action]];const done=await h.protect.manage(file);
 assert.deepEqual(h.errors,['EIO: refused']);assert.equal(done.action,null);
 await saveDocument({...kept,revision:done.revision,text:'typed meanwhile',meta:{},assets:{}},false,false);
 await nmFiles.sessions().closeAll();assert.match(await textIn(file),/typed meanwhile/);
});

// The library scan of notes-ipc.cjs over the folder of the test, reading files the way the app does.
function scanner(h,openPath){
 const file=require.resolve('../src/main/notes-ipc.cjs'),load=require('node:module').createRequire(file),handlers={},scope={module:{exports:{}},process,console,setTimeout,clearTimeout};
 const electron={app:{getPath:()=>h.home,on(){}},ipcMain:{handle:(name,run)=>{handlers[name]=run;},on(){}},dialog:{},BrowserWindow:{getAllWindows:()=>[]}};
 require('node:vm').runInNewContext(fs.readFileSync(file,'utf8'),{...scope,require:name=>name==='electron'?electron:load(name)});
 scope.module.exports({store:new NotesStore(path.join(h.dir,'library')),getWin:()=>null,openPath,documentIO:{}});
 return ()=>handlers['notes-scan'](null,[h.folder]);
}
const kept=(h,id)=>new NotesStore(path.join(h.dir,'library')).record(id);

test('the library scan leaves the text autosaved in an open Notepad alone',async t=>{
 const h=await setup(t),{saveDocument,openPath}=mainSave(h),scan=scanner(h,openPath),file=path.join(h.folder,'Single.nm');
 const doc=await saveDocument({id:require('node:crypto').randomUUID(),path:file,text:'body',meta:{},assets:{}},false,false);
 await saveDocument({...doc,text:'autosaved',meta:{},assets:{}},false,true);
 await scan();await nmFiles.sessions().closeAll();
 assert.match(await textIn(file),/autosaved/);
});

test('the library scan does not make a version from another machine the one an open Notepad was read from',async t=>{
 const h=await setup(t),{file,doc,saveDocument,arrive}=await heldNotepad(h,'set'),scan=scanner(h,mainSave(h).openPath);
 await arrive();await scan();
 // The question the save then asks (Overwrite, Keep Both, ...) is not answered here.
 await saveDocument({...doc,text:'typed meanwhile',meta:{},assets:{}},false,false).catch(()=>{});
 await nmFiles.sessions().closeAll().catch(()=>{});assert.match(await textIn(file),/the other machine/);
});

test('a Notepad that was only scanned is read again when its file changes, and opened as it is now',async t=>{
 const h=await setup(t),{file,arrive}=await heldNotepad(h,'set'),{openPath}=mainSave(h),scan=scanner(h,openPath);await nmFiles.sessions().closeAll();
 const [id]=await scan();assert.equal((await kept(h,id)).text.trim(),'body');
 await arrive();await scan();assert.equal((await kept(h,id)).text.trim(),'the other machine');
 assert.equal((await openPath(file)).text.trim(),'the other machine');
 // Moved by the app, which closes it and opens again only what was open: a file scanned but not shown stays one.
 await nmFiles.sessions().closeAll();await fsp.utimes(file,new Date(),new Date(Date.now()+5000));await scan();
 assert.deepEqual(await nmFiles.settleOpenCopies(file),[]);
});

test('the old path does not lead to another project that took the new name since',async t=>{
 const h=await setup(t),first=await plain(h),hidden=hiddenProject(h);
 h.answers=[set];await h.protect.manage(first);
 h.answers=[change];await h.protect.manage(hidden);assert.equal(await h.protect.idle(first),hidden,'a changed password is no other project');
 await fsp.rename(hidden,path.join(h.dir,'away.nmpr'));await legacy(h,'Protected Project','other');
 assert.equal(await h.protect.idle(first),first);
 await fsp.rm(hidden);await fsp.rename(path.join(h.dir,'away.nmpr'),hidden);assert.equal(await h.protect.idle(first),hidden);
});

test('after a password change the old path leads to the new one, unless a file is there',async t=>{
 const h=await setup(t),first=await plain(h),hidden=hiddenProject(h);
 h.answers=[set];await h.protect.manage(first);
 assert.equal(await h.protect.idle(first),hidden);
 h.answers=[remove];await h.protect.manage(hidden);
 assert.equal(await h.protect.idle(hidden),first);assert.equal(await h.protect.idle(first),first);
 h.answers=[set];await h.protect.manage(first);
 await fsp.writeFile(first,'another');assert.equal(await h.protect.idle(first),first);
 await fsp.rm(first);assert.equal(await h.protect.idle(first),hidden);
 await fsp.rm(hidden);assert.equal(await h.protect.idle(first),first,'nothing to follow to');
});

test('a note opened or drafted while a password is set is found in the moved project',async t=>{
 const h=await setup(t),file=await plain(h),{archive,catalog}=await nmproject.readContainer(file);await archive.close();
 const id=[...catalog.notes.keys()][0],old=nmproject.notePath(file,id),to=nmproject.notePath(hiddenProject(h),id);
 const {openPath,placed}=mainSave(h),create=seal.create;let opening,drafting;
 t.mock.method(seal,'create',async(...args)=>{opening=openPath(old);drafting=placed({id,path:old,text:'x'});await new Promise(resolve=>setTimeout(resolve,200));return create(...args);});
 h.answers=[set];await h.protect.manage(file);
 assert.equal((await opening).path,to);assert.equal((await drafting).path,to);
 assert.equal((await placed({path:old})).path,to,'and afterwards');
 assert.deepEqual(holds(path.join(h.dir,'library'),MARK),[]);
});

test('a refused rename names the file, so the log can leave it out',async t=>{
 const h=await setup(t),{scrub}=require('../src/main/startup-log.cjs');await plain(h);
 const other=await h.service.create(path.join(h.folder,'Other')),error=await h.service.rename(other,MARK).catch(e=>e);
 assert.equal(error.message,'A project named '+MARK+'.nmpr already exists.');assert.equal(scrub(error.message),'A project named <file>.nmpr already exists.');
});

test('a copy without the name that arrives before encryption gets the name again',async t=>{
 const h=await setup(t),file=await plain(h),synced=await fsp.readFile(file),create=seal.create;
 t.mock.method(seal,'create',async(...args)=>{await fsp.writeFile(file,synced);return create(...args);});
 h.answers=[set];const done=await h.protect.manage(file);
 assert.equal(done.action,'set');assert.equal((await state(h)).inner,MARK);
});

test('a protected file whose key was dropped is not rewritten',async t=>{
 const h=await setup(t),file=await legacy(h),bytes=await fsp.readFile(file);
 seal.forgetAll();
 for(const salt of [null,await seal.create('next')])await assert.rejects(seal.rewrite(file,salt),{code:'SEAL_LOCKED'});
 assert.deepEqual(await fsp.readFile(file),bytes);
});

// ----- startup.log -----
test('no name of a note or project reaches startup.log',async t=>{
 const startupLog=require('../src/main/startup-log.cjs'),{scrub}=startupLog;
 const id='00000000-0000-4000-8000-000000000000.nm';
 for(const [line,left] of [
  ["[ipc] project-tree: Error invoking remote method 'project-tree': Error: ENOENT: no such file or directory, open '/u/Sean's \"big\" Zyzzyva.nmpr'","[ipc] project-tree: Error invoking remote method project-tree: Error: ENOENT: no such file or directory, open <file>.nmpr'"],
  ["EPERM: operation not permitted, rename 'C:\\a b\\Zyzzyva.nmpr' -> 'C:\\a b\\Protected Project.nmpr'","EPERM: operation not permitted, rename <file>.nmpr'"],
  ['open \\\\server\\share\\Zyzzyva.wmpr failed','open <file>.wmpr failed'],
  ['could not read /x y/Zyzzyva.nmpr/notes/'+id+' (EIO)','could not read <file>.nm (EIO)'],
  ['protect: Zyzzyva.nm kept for recovery: EIO','protect: <file>.nm kept for recovery: EIO'],
  ['protect: could not list Été à Zyzzyva.NM: bad','protect: <file>.NM: bad'],
  ["protect: O'Zyzzyva's notes.nm kept",'protect: <file>.nm kept'],
  ['NoteMind file pack: /a/Zyzzyva.wm Error: no','NoteMind file pack: <file>.wm Error: no'],
  ['Error: "Zyzzyva" is locked.','Error: "<file>" is locked.'],
  ['Error: "plan.pdf" from the project "Zyzzyva" is open in another program. Close it there first.','Error: "<file>" is open in another program. Close it there first.'],
  ['Error: "Zyzzyva" has unsaved changes in another NoteMind window that did not close normally.','Error: "<file>" has unsaved changes in another NoteMind window that did not close normally.'],
  ['Error: "Sean "big" Zyzzyva" is password protected. Open its file.','Error: "<file>" is password protected. Open its file.'],
  ['renderer: [2,"[ipc] project-tree: Error: \\"Zyzzyva\\" is locked."]','renderer: [2,"[ipc] project-tree: Error: \\"<file>" is locked."]'],
  ['[ipc] workspace-rename: Error: A project named Big Zyzzyva already exists.','[ipc] workspace-rename: Error: A project named <file> already exists.'],
  ['Error: A project named Big Zyzzyva.nmpr already exists there.','Error: A project named <file>.nmpr already exists there.'],
  ['    at move (/app/src/archive/nm-project.cjs:1:2)','    at move (/app/src/archive/nm-project.cjs:1:2)'],
  ['load failed: -3 ERR_ABORTED','load failed: -3 ERR_ABORTED'],
 ]){assert.equal(scrub(line),left);assert.equal(scrub(left),left,'once is enough');}
 assert.equal(scrub("a\nat '/Zyzzyva.nm'\nb"),"a\nat <file>.nm'\nb");
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'nm-log-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 await startupLog.write(dir,'one /a/Zyzzyva.nm');startupLog.writeSync(dir,'two /a/Zyzzyva.nm');
 assert.match(await fsp.readFile(path.join(dir,'startup.log'),'utf8'),/^\S+Z one <file>\.nm\n\S+Z two <file>\.nm\n$/);
 const main=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8');
 assert.doesNotMatch(main,/appendFile(Sync)?\([^;]*'startup\.log'/);assert.match(main,/startupLog\.scrub/,'the renderer console is cleaned before it is quoted');
});

// ----- the password window -----
function app(){
 const handlers={},windows=[];let serial=0;
 class BrowserWindow{
  constructor(options){this.options=options;this.webContents={id:++serial};this.destroyed=false;windows.push(this);}
  static getFocusedWindow(){return null;}
  static getAllWindows(){return [];}
  setMenuBarVisibility(){}on(){}once(){}show(){}isVisible(){return true;}isDestroyed(){return this.destroyed;}destroy(){this.destroyed=true;}
  loadFile(){return Promise.resolve();}
 }
 const protect=require('../src/main/protect.cjs').installProtect({app:{on(){},whenReady:()=>new Promise(()=>{}),getPath:()=>os.tmpdir()},BrowserWindow,ipcMain:{handle:(name,job)=>{handlers[name]=job;}},powerMonitor:()=>({on(){}}),nativeTheme:{},nmFiles,getWindow:()=>null});
 return {protect,handlers,windows,submit:values=>handlers['password-submit']({sender:{id:windows.at(-1).webContents.id}},values)};
}
const shownPrompt=async a=>{for(let i=0;i<12000&&!a.windows.length;i++)await new Promise(resolve=>setTimeout(resolve,10));assert.equal(a.windows.length,1);};

test('a password window busy when its file locks closes when the answer is refused',async t=>{
 const h=await setup(t),file=await legacy(h),a=app(),salt=await seal.sealedId(file);
 const managing=a.protect.manage(file);await shownPrompt(a);
 const unlock=seal.unlock;t.mock.method(seal,'unlock',async(...args)=>{await new Promise(resolve=>setTimeout(resolve,100));return unlock(...args);});
 const answer=a.submit({action:'change',current:'wrong',password:'n',confirm:'n'});
 a.protect.dismiss(salt);assert.equal(a.windows[0].destroyed,false,'it stays while it works');
 assert.deepEqual(await answer,{});assert.equal(a.windows[0].destroyed,true);assert.equal(await managing,null);
});

test('a dialog that comes while the password window is open is shown on it',async t=>{
 const h=await setup(t),file=await plain(h),a=app(),main={};
 const {dialogParent}=require('../src/main/protect.cjs');
 assert.equal(dialogParent(main),main);
 const managing=a.protect.manage(file);await shownPrompt(a);
 assert.equal(dialogParent(main),a.windows[0]);assert.equal(dialogParent(null),a.windows[0]);
 await a.handlers['password-cancel']({sender:{id:a.windows[0].webContents.id}});await managing;
 assert.equal(dialogParent(main),main);
 assert.equal((fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8').match(/dialogParent\(\)/g)||[]).length,2);
});
