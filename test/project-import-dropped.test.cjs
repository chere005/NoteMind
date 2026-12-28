// What is added to a project another program has changed: when the person gives up this window's version, nothing was added, and it says so.
// And a copy of a folder holds what is typed in the notes and projects that are open in it. Runs the app's own code.
const {test}=require('node:test'),assert=require('node:assert/strict'),raw=require('node:fs'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm');
const {library,cut}=require('./library-fixes-main.cjs');
const nmproject=require('../src/archive/nm-project.cjs'),zip=require('../src/archive/nm-zip.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs');
const held=async file=>{const {archive,catalog}=await nmproject.readContainer(file);await archive.close();return {notes:[...catalog.notes.keys()],files:[...catalog.files.keys()]};};
const noteText=async(file,id)=>{const {archive}=await nmproject.readContainer(file);try{return (await zip.readEntry(archive,archive.byName.get('notes/'+id+'/document.md'))).toString();}finally{await archive.close();}};
// Another program (a second computer over a synced folder) adds a note to the project while it is open here.
async function changed(t,answer){
 const h=await library(t),made=await h.project('Plans.nmpr',['mine']),file=made.project.file,projects=h.nmFiles.projectSessions();
 const other=new ProjectSessions({workRoot:path.join(h.root,'other'),tempDirectory:h.root,setTimer:()=>null,clearTimer(){}}),theirs=await other.open(file);
 const added=await theirs.createNote({text:'from the other computer'});await theirs.close({interactive:false});
 const before=raw.readFileSync(file),asked=[];projects.resolveConflict=async session=>{asked.push(path.basename(session.file));return answer(h);};
 const source=path.join(h.root,'Report.md');await fs.writeFile(source,'the report');await fs.writeFile(path.join(h.root,'data.csv'),'1,2');
 return {h,file,projects,added,before,asked,source,mine:nmproject.parseNotePath(made.path).id};
}
const ANSWERS={
 'Discard Mine':{answer:()=>({action:'discard'}),says:/^Nothing was added: "Plans" was changed outside NoteMind and your unsaved changes were discarded\./},
 'Save As Another File':{answer:h=>({action:'saveAs',file:path.join(h.notes,'Mine.nmpr')}),says:/^Nothing was added: "Plans" was changed outside NoteMind, so your version was saved as "Mine\.nmpr"\./},
};
const ADD={
 'files added':d=>d.h.run('project-import-paths',d.file,[d.source,path.join(d.h.root,'data.csv')],[]),
 'a new Notepad':d=>d.h.run('project-new-note',d.file,[],'New'),
};
for(const [name,{answer,says}] of Object.entries(ANSWERS))for(const [what,add] of Object.entries(ADD))test(what+' to a project that changed outside NoteMind: '+name+' says that nothing was added',async t=>{
 const d=await changed(t,answer),{h,file,projects}=d;
 await assert.rejects(add(d),error=>{assert.match(error.message,says);assert.doesNotMatch(error.message,/project changed outside/i,'not taken for the question about an older project file');return true;});
 assert.deepEqual(d.asked,['Plans.nmpr'],'asked once');
 assert.ok(raw.readFileSync(file).equals(d.before),'the other version is untouched');assert.equal(await fs.readFile(d.source,'utf8'),'the report');
 assert.equal(await h.exists(path.join(h.notes,'Mine.nmpr')),name==='Save As Another File');
 assert.equal(projects.list().length,0,'no working copy is left');assert.deepEqual(await fs.readdir(projects.workRoot).then(names=>names.filter(name=>!name.startsWith('.')),()=>[]),[],'and nothing was written back into its folder');
 // Added once more, it goes into the project as it is now.
 projects.resolveConflict=null;await add(d);const now=await held(file);
 assert.ok(now.notes.includes(d.added)&&now.notes.includes(d.mine));assert.equal(now.notes.length,3);assert.equal(now.files.length,what==='files added'?1:0);
});

test('an import that fails still leaves the project as it was',async t=>{
 const d=await changed(t,()=>({action:'wait'}));
 await assert.rejects(ADD['files added'](d),{code:'TARGET_CHANGED'});
 const tree=await d.h.run('project-tree',d.file,'');assert.deepEqual(tree.rows.map(row=>row.id),[d.mine,d.added],'its own note and the one from the other computer, nothing else');assert.ok(raw.readFileSync(d.file).equals(d.before));
});

// shell.js: a folder an old version made beside the project is brought in, and only then goes to the Trash.
async function adopt(importPaths){
 const source=await fs.readFile(require.resolve('../src/renderer/shell.js'),'utf8'),status={textContent:''},calls=[],project={container:true,file:'/n/Plans.nmpr',folders:['/n/Section'],files:[]};
 const context=vm.createContext({currentProject:()=>project,byId:()=>status,basename:file=>file.split('/').pop(),parentOf:file=>file.slice(0,file.lastIndexOf('/')),roots:[],expanded:new Set(),contents:new Map(),saveWorkspaces(){},render(){},
  window:{sidebarOrder:{direct:()=>true},notemind:{project:{importPaths,newGroup:async(_,name)=>{calls.push('group '+name);}},trashEntry:async folder=>{calls.push('trash '+folder);}}}});
 await vm.runInContext('('+cut(source,'async function adoptContainerFolders(){','function addWorkspaceFile(').trim()+')',context)();
 return {calls,status:status.textContent};
}
test('an old section folder goes to the Trash only when it is in the project',async()=>{
 assert.deepEqual(await adopt(async()=>({notes:['a'],files:[]})),{calls:['trash /n/Section'],status:''});
 assert.deepEqual(await adopt(async()=>{throw Error('There is nothing to import.');}),{calls:['group Section'],status:''});
 assert.deepEqual(await adopt(async()=>{throw Error('Nothing was added.');}),{calls:[],status:'"Section" is not in the project yet: Nothing was added.'});
 // What the project did not get would go with the folder.
 assert.deepEqual(await adopt(async()=>({notes:['a'],files:[],left:[{path:'/n/Section/.x',reason:'a hidden file'}]})),{calls:[],status:'"Section" stays beside the project: not everything in it could be taken in.'});
 assert.deepEqual(await adopt(async()=>null),{calls:[],status:'"Section" stays beside the project: it was not taken in.'});
});

test('the copy of a folder has what is typed in the note and the project that are open in it',async t=>{
 const h=await library(t),folder=path.join(h.notes,'Work');
 const note=await h.note('Work/Deep/A.nm','one'),made=await h.project('Work/Plans.nmpr',['first']),id=nmproject.parseNotePath(made.path).id,elsewhere=await h.note('B.nm','one');
 await h.edit(note,'one two',{automatic:true});await h.edit(await h.open(made.path),'first second',{automatic:true});await h.edit(elsewhere,'one two',{automatic:true});
 assert.equal(await h.text(note.path),'one','still only in the working copy');assert.equal(await noteText(made.project.file,id),'first');
 const copy=await h.run('duplicate-entry',folder);assert.equal(copy,folder+' copy');
 assert.equal(await h.text(path.join(copy,'Deep','A.nm')),'one two');
 const copied=path.join(copy,'Plans.nmpr'),notes=(await held(copied)).notes;assert.equal(notes.length,1);assert.equal(await noteText(copied,notes[0]),'first second');
 assert.equal(h.nmFiles.sessions().list().length,2,'the tabs stay open');assert.equal(await h.text(elsewhere.path),'one','a note outside the folder is left alone');
});

for(const what of ['note','project'])test('a folder with a '+what+' that cannot be saved is not duplicated',async t=>{
 const h=await library(t),folder=path.join(h.notes,'Work');let file;
 if(what==='note'){const note=await h.note('Work/A.nm','one');file=note.path;await h.edit(note,'one two',{automatic:true});}
 else{const made=await h.project('Work/A.nmpr',['first']);file=made.project.file;await h.edit(await h.open(made.path),'first second',{automatic:true});}
 const theirs=await h.note('Other.nm','from the other computer');await fs.copyFile(theirs.path,file);
 await assert.rejects(h.run('duplicate-entry',folder),error=>error.message.startsWith('"'+path.basename(file)+'" could not be saved before this change: ')&&error.message.endsWith('Nothing was duplicated.'));
 assert.deepEqual((await fs.readdir(h.notes)).sort(),['Other.nm','Work']);assert.ok(raw.readFileSync(file).equals(raw.readFileSync(theirs.path)),'the other version is untouched');
});
