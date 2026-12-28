const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path');
const {spawn}=require('node:child_process'),{createInterface}=require('node:readline');
const {setup,page}=require('./helpers/sidebar-page.cjs'),nmproject=require('../src/archive/nm-project.cjs');
// What a project file holds, as its sidebar lists it.
const names=rows=>rows.flatMap(row=>row.type==='group'?[row.name+'/',...names(row.children).map(name=>'  '+name)]:[row.name]);
const holds=async(h,project)=>names((await h.run('project-tree',project.file)).rows);
const until=async(check,what)=>{for(let i=0;i<2400;i++){if(await check())return;await new Promise(resolve=>setTimeout(resolve,50));}assert.fail('never: '+what);};
const thesisFolder=async at=>{await fs.mkdir(path.join(at,'data'),{recursive:true});await fs.writeFile(path.join(at,'chapter.md'),'# Chapter\n');await fs.writeFile(path.join(at,'data','run.csv'),'1,2');return at;};
const registered=async(h,project)=>(await h.projectService.registry.list()).find(item=>item.id===project.id);

test('in a project file Add Files, Add Folder and Keep Open Notepad in Project copy into the project, and the chosen folder stays',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),thesis=await thesisFolder(path.join(h.root,'Thesis'));
 const loose=await h.note(path.join(h.root,'Loose.nm'),'loose words');await h.close(loose.path);
 const s=await page(h,{id:project.id});
 h.dialog.picked=loose.path;await s.command('projectAddFiles');
 await until(async()=>(await holds(h,project)).length===1,'Add Files');assert.equal(s.said.at(-1),'Imported into the project.');
 h.dialog.picked=thesis;await s.command('chooseFolder');
 await until(async()=>(await holds(h,project)).length===5,'Add Folder');
 assert.deepEqual(await holds(h,project),['loose words','Thesis/','  Chapter','  data/','    run.csv']);
 assert.deepEqual((await registered(h,project)).folders,[],'the folder is not linked as well');
 await s.open(loose.path);const keep=(await s.projectMenu()).find(item=>item?.label==='Keep Open Notepad in Project');
 assert.ok(!keep.disabled);await keep.run();
 assert.equal((await holds(h,project)).filter(name=>name==='loose words').length,2);
 // The page loads again in the same window, as after a renderer crash.
 const again=await page(h,{id:project.id});await again.settle(1000);
 assert.ok(await h.exists(path.join(thesis,'data','run.csv')));assert.deepEqual(await fs.readdir(path.join(h.root,'bin')),[]);
 assert.equal((await holds(h,project)).length,6);
});

test('a folder from elsewhere that an earlier version linked to a project file is copied in and stays where it is',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr'));
 const thesis=await thesisFolder(path.join(h.root,'Thesis')),section=await thesisFolder(path.join(h.notes,'Uni','Topics'));
 await h.features('workspace-put',{...await registered(h,project),folders:[thesis,section]});
 await page(h,{id:project.id});
 await until(async()=>(await holds(h,project)).length===8&&!await h.exists(section),'both folders are in the project');
 assert.ok(await h.exists(path.join(thesis,'chapter.md')),'the person\'s own folder is not moved to the Recycle Bin');
 // The folder an old New Section made beside the project file still goes, as before.
 assert.deepEqual(await fs.readdir(path.join(h.root,'bin')),['0-Topics']);
});

test('Add to Project and a Notepad dragged from another window copy into a project file',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),loose=await h.note(path.join(h.notes,'Loose.nm'),'loose words');await h.close(loose.path);
 const s=await page(h);await s.open(loose.path);
 const add=(await s.projectMenu()).find(item=>item?.label==='Add to Project');
 await add.submenu.find(item=>item.label==='Term').run();
 assert.deepEqual(await holds(h,project),['loose words']);assert.equal(s.said.at(-1),'Imported into the project.');
 assert.deepEqual((await registered(h,project)).files||[],[],'no link that the project never shows');
 const p=await page(h,{id:project.id}),data=JSON.stringify({file:loose.path,projectId:'default'});
 p.byId('sidebar').dispatchEvent({type:'drop',target:{closest:()=>null},preventDefault(){},dataTransfer:{types:['application/x-notemind-notepad'],getData:()=>data}});
 await until(async()=>(await holds(h,project)).length===2,'the dropped Notepad is in the project');
 assert.deepEqual(await fs.readdir(path.join(h.notes,'Uni')),['Term.nmpr'],'no copy beside the project file');
 assert.ok(await h.exists(loose.path));
});

test('an open Notepad goes into a project file, by itself or in its folder, with what autosave has not packed into its file yet',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr'));
 let doc=await h.note(path.join(h.notes,'Topic','Loose.nm'),'first words');
 for(const [chosen,text] of [[doc.path,'first words and the autosaved rest'],[path.dirname(doc.path),'later words']]){
  doc=await h.edit(doc,text,{automatic:true});
  const {notes:[id]}=await h.run('project-import-paths',project.file,[chosen],[]),inside=nmproject.notePath(project.file,id);
  assert.equal((await h.open(inside)).text,text,chosen);await h.close(inside);
 }
 await h.close(doc.path);
});

test('a folder goes into a project file although the file of an open Notepad in it was changed by another program',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),topic=path.join(h.notes,'Topic');
 let doc=await h.note(path.join(topic,'Loose.nm'),'first words');await h.close((await h.note(path.join(topic,'Other.nm'),'other words')).path);
 const outside=await h.note(path.join(h.root,'x','Outside.nm'),'outside words');await h.close(outside.path);
 doc=await h.edit(doc,'typed and not in the file yet',{automatic:true});await fs.copyFile(outside.path,doc.path);
 const session=h.nmFiles.sessions().get(doc.path);let planned=0;const {schedule}=session;session.schedule=function(){planned++;return schedule.call(this);};
 // It is said before anything goes in, and Cancel leaves the project as it was.
 assert.equal(await h.run('project-import-paths',project.file,[topic],[]),null);assert.deepEqual(await holds(h,project),[]);
 h.dialogs.length=0;planned=0;h.answers.push('Import Anyway');await h.run('project-import-paths',project.file,[topic],[]);
 assert.deepEqual((await holds(h,project)).map(name=>name.trim()).sort(),['Topic/','other words','outside words'].sort());
 assert.equal(h.dialogs.length,1);assert.match(h.dialogs[0].detail,/^Loose\.nm: the changes in its tab could not be saved, so it goes in as it is on disk/);assert.equal(h.dialogs[0].buttons[h.dialogs[0].defaultId],'Cancel');
 assert.equal(planned,1,'the tab asks about the changed file later, as without the import');
 assert.match(await fs.readFile(path.join(session.folder,'document.md'),'utf8'),/typed and not in the file yet/,'its text is kept');
 // Nothing is said when every open Notepad could be saved first.
 h.dialogs.length=0;const calm=await h.note(path.join(h.notes,'Calm','Calm.nm'),'calm');await h.edit(calm,'calm and more',{automatic:true});
 await h.run('project-import-paths',project.file,[path.dirname(calm.path)],[]);assert.deepEqual(h.dialogs,[]);await h.close(calm.path);
});

// Another window that has the project open: a process of its own, with its own working copy. `group` makes a group there; `close` ends it.
async function otherWindow(t,h,project,password=''){
 const work=path.join(h.projectService.root,project.id,'open');await fs.mkdir(work,{recursive:true});
 const child=spawn(process.execPath,['-e',`const {ProjectSessions}=require(process.argv[1]),[,,work,file,password]=process.argv;let session;
  const jobs={open:async()=>{if(password)await require(process.argv[1].replace('nm-project-session','nm-seal')).unlock(file,password);session=await new ProjectSessions({workRoot:work,tempDirectory:work}).open(file);},group:async()=>{await session.newGroup('Theirs');await session.pack({interactive:false});},close:async()=>{await session.close({interactive:false});process.exit(0);}};
  let last=Promise.resolve();require('node:readline').createInterface({input:process.stdin}).on('line',line=>{last=last.then(jobs[line]).then(()=>console.log('done'),error=>console.log('failed '+error.message));});`,require.resolve('../src/archive/nm-project-session.cjs'),work,project.file,password],{windowsHide:true,stdio:['pipe','pipe','inherit']});
 t.after(()=>child.kill());
 const answers=createInterface({input:child.stdout})[Symbol.asyncIterator](),ended=new Promise(resolve=>child.once('exit',resolve)),ask=async job=>{child.stdin.write(job+'\n');const {value}=await answers.next();if(value)assert.equal(value,'done');};
 await ask('open');return {group:()=>ask('group'),close:async()=>{child.stdin.write('close\n');await ended;}};
}
const onDisk=async project=>{const {archive,project:{items}}=await nmproject.readContainer(project.file);await archive.close();return items.map(item=>item.name||item.note&&'a note');};

test('Add to Project never changes a project file behind the window that has it open, and keeps no working copy of it',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),loose=await h.note(path.join(h.notes,'Loose.nm'),'loose words');await h.close(loose.path);
 const s=await page(h);await s.open(loose.path);
 const add=async()=>(await s.projectMenu()).find(item=>item?.label==='Add to Project').submenu.find(item=>item.label==='Term').run();
 let term=await otherWindow(t,h,project);await add();
 assert.equal(s.said.at(-1),'"Term" is open in another window. Drag the Notepad there, or close that window first.');assert.deepEqual(await onDisk(project),[]);
 await term.group();await term.close();
 await add();assert.equal(s.said.at(-1),'Imported into the project.');assert.equal((await onDisk(project)).length,2);
 assert.deepEqual(h.nmFiles.projectSessions().list(),[],'the project is not held open here');
 // Its own window works on, and what is added after that comes to what it wrote.
 term=await otherWindow(t,h,project);await term.group();await term.close();
 await add();assert.equal((await onDisk(project)).length,4);assert.deepEqual(h.dialogs,[],'no question about a changed file');
 await fs.rm(project.file);await add();assert.equal(s.said.at(-1),'"Term" could not be found.');
});

test('Add to Project knows a project with a password that another window has open',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),loose=await h.note(path.join(h.notes,'Loose.nm'),'loose words');await h.close(loose.path);
 const seal=require('../src/archive/nm-seal.cjs'),salt=await seal.create('a password');await seal.rewrite(project.file,salt);await seal.unlock(project.file,'a password');
 const term=await otherWindow(t,h,project,'a password'),before=await fs.readFile(project.file),add=()=>h.run('project-import-paths',project.file,[loose.path],[]);
 await assert.rejects(add(),/"Term" is open in another window\. Drag the Notepad there/);assert.deepEqual(await fs.readFile(project.file),before);
 await term.close();await add();assert.equal((await onDisk(project)).length,1);
});

test('a read only project says so instead of taking an addition in silence',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),loose=await h.note(path.join(h.notes,'Loose.nm'),'loose words');await h.close(loose.path);
 const {archive,project:value}=await nmproject.readContainer(project.file);await archive.close();
 await fs.rm(project.file);await nmproject.writeNew(project.file,{...value,version:99});await h.projectService.open(project.file);
 const s=await page(h);await s.open(loose.path);
 await (await s.projectMenu()).find(item=>item?.label==='Add to Project').submenu.find(item=>item.label==='Term').run();
 assert.equal(s.said.at(-1),'This project uses a newer format and is read only.');
 const p=await page(h,{id:project.id});await p.open(loose.path);
 assert.equal((await p.projectMenu()).find(item=>item?.label==='Keep Open Notepad in Project').disabled,true);
 h.dialog.picked=loose.path;await p.command('projectAddFiles');assert.equal(p.said.at(-1),'This project uses a newer format and is read only.');
});
