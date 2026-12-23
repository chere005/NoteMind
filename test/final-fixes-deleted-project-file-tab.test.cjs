'use strict';
// Delete… on an item of a project closes the tabs that show it (notes-core.js closeProjectItems, called by project-tree.js). A file of
// the project is shown from <working folder>/files/<id>/open/<name>: its tab closes with it, as a note's does, and no other tab does.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const read=name=>fs.readFileSync(path.join(__dirname,'..','src','renderer',name),'utf8'),renderer=read('renderer.js');
// The renderer's own functions for the key of a path and for taking tabs away, as they are written there.
const own=name=>{const start=renderer.indexOf('\nfunction '+name+'('),line=renderer.indexOf('\n',start+1),end=renderer[line-1]==='}'?line:renderer.indexOf('\n}',start)+2;assert.ok(start>=0&&end>start,name);return renderer.slice(start,end);};
const element=()=>({style:{},hidden:false,textContent:'',children:[],setAttribute(){},append(...nodes){this.children.push(...nodes);},before(){}});
const PROJECT='C:\\Work\\Plan.nmpr',FOLDER='C:\\Data\\open\\4f0c\\files\\',NOTE='11111111-2222-4333-8444-555555555555',OTHER='99999999-2222-4333-8444-555555555555',FILE='aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',SECOND='bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee';
function fixture(t,paths,{platform='win32'}={}){
 const timers=new Set(),lists=[],events=[],forgotten=[],elements={status:element(),source:{value:''},toolbar:{}},no=()=>{};
 const c={tabs:[],activeTab:null,closedTabs:[],doc:null,dirty:false,visual:true,source:elements.source,rich:{parentElement:{before:no}},structuredClone,Date,console,
  Event:class{constructor(type){this.type=type;}},CustomEvent:class{constructor(type,init){this.type=type;this.detail=init?.detail;}},setTimeout:(run,ms)=>{const timer=setTimeout(run,Math.min(ms,60));timers.add(timer);return timer;},clearTimeout,
  $:id=>elements[id]||{},updateTitle:no,refreshEditor:no,currentText:()=>c.source.value,rememberCurrent(){if(c.activeTab){c.activeTab.doc.text=c.source.value;c.activeTab.dirty=c.dirty;}},render:text=>text,action:run=>run(),
  NoteMindDocument:{mime:()=>''},document:{createElement:element,hasFocus:()=>false}};
 c.activateTab=tab=>{c.rememberCurrent();c.activeTab=tab;c.doc=tab.doc;c.dirty=tab.dirty;c.source.value=tab.doc.text;};
 c.addTab=(doc,{placeholder=false}={})=>{const tab={doc:{id:'id-'+c.tabs.length+'-'+lists.length,meta:{},...doc},dirty:false,visual:true,...(placeholder?{placeholder}:{})};c.tabs.push(tab);c.activateTab(tab);return tab;};
 c.window={notemind:{platform,notes:{onIndexProgress:no,draft:async doc=>({...doc,created:'now'}),session:async state=>{lists.push(state.tabs.map(tab=>tab.path));}},dirty:no},navigator:{platform:''},addEventListener:no,dispatchEvent:event=>{events.push(event.type);},
  NoteMindNoteTitle:require('../src/renderer/notes-title.js'),NoteMindNotepadHistory:{forget:tabs=>forgotten.push(...tabs)}};
 t.after(()=>{for(const timer of timers)clearTimeout(timer);c.setTimeout=()=>0;});
 vm.createContext(c);
 vm.runInContext(read('note-names.js')+';var NoteMindNames=window.NoteMindNames;'+own('notePathKey')+own('belongsTo')+own('removeTrashedTabs'),c);
 for(const file of paths)c.addTab({path:file,text:'text of '+file,assets:{}});
 vm.runInContext(read('notes-core.js'),c);
 return {c,notes:c.window.NoteMindNotes,lists,events,forgotten,open:()=>Array.from(c.tabs,tab=>tab.doc.path)};
}
const shown=(id,name)=>FOLDER+id+'\\open\\'+name,note=(id,project=PROJECT)=>project+'\\notes\\'+id+'.nm';

test('the tab of a deleted project file closes, and no other tab does',async t=>{
 const paths=[note(NOTE),shown(FILE,'Report.md'),shown(SECOND,'Report.md'),'C:\\Notes\\Report.md','C:\\Notes\\files\\'+FILE+'\\Report.md','C:\\Notes\\files\\'+FILE+'\\kept\\Report.md','C:\\Notes\\'+FILE+'\\open\\Report.md'],h=fixture(t,paths);
 h.c.activateTab(h.c.tabs[1]);
 const closed=await h.notes.closeProjectItems(PROJECT,{notes:[],files:[FILE+'/Report.md']});
 assert.deepEqual(closed.map(tab=>tab.doc.path),[paths[1]]);
 assert.deepEqual(h.open(),paths.filter((_,i)=>i!==1));
 // The tab that takes its place is shown, the saved list of tabs no longer has it, and the sidebar is told.
 assert.equal(h.c.activeTab.doc.path,paths[2]);assert.deepEqual(Array.from(h.lists.at(-1)),h.open());assert.ok(h.events.includes('notes-files-changed'));assert.deepEqual(h.forgotten,closed);
});
test('it closes however the path of the working folder is written',async t=>{
 for(const [platform,file,ref] of [['win32','c:/data/OPEN/4f0c/files/'+FILE.toUpperCase()+'/open/Report.md',FILE+'/Report.md'],['darwin','/Users/example/Library/Application Support/NoteMind/open/4f0c/files/'+FILE+'/open/Übersicht 2026.pdf',FILE+'/a.pdf'],['linux','/home/example/.config/NoteMind/open/4f0c/files/'+FILE+'/open/a b.md',FILE+'/a b.md']]){
  const h=fixture(t,[file,'/keep/me.md'],{platform});
  assert.equal((await h.notes.closeProjectItems('/p/Plan.nmpr',{notes:[],files:[ref]})).length,1,platform);assert.deepEqual(h.open(),['/keep/me.md']);
 }
});
test('a deleted group closes the tabs of its notes and of its files together',async t=>{
 const paths=[note(NOTE),note(OTHER),note(NOTE,'C:\\Work\\Other.nmpr'),shown(FILE,'a.md'),shown(SECOND,'b.md'),'C:\\Notes\\keep.nm'],h=fixture(t,paths);
 const closed=await h.notes.closeProjectItems(PROJECT,{notes:[NOTE.toUpperCase()],files:[FILE+'/a.md',SECOND+'/b.md']});
 assert.equal(closed.length,3);assert.deepEqual(h.open(),[paths[1],paths[2],paths[5]]);
});
test('the last tab leaves an empty one, and a deletion that touches no tab changes nothing',async t=>{
 const h=fixture(t,[shown(FILE,'a.md')]);
 assert.deepEqual(Array.from(await h.notes.closeProjectItems(PROJECT,{notes:[OTHER],files:[SECOND+'/a.md']})),[]);assert.equal(h.lists.length,0);assert.deepEqual(h.open(),[shown(FILE,'a.md')]);
 assert.deepEqual(Array.from(await h.notes.closeProjectItems(PROJECT,null)),[]);
 await h.notes.closeProjectItems(PROJECT,{notes:[],files:[FILE+'/a.md']});
 assert.equal(h.c.tabs.length,1);assert.equal(h.c.tabs[0].placeholder,true);assert.equal(h.c.tabs[0].doc.path,null);
});
test('Delete… in the project tree hands what was deleted to the tabs',()=>{
 assert.match(read('project-tree.js'),/const deleteItem=async row=>\{const held=await api\(\)\.deleteItem\(file,row\.addr,row\.name\);if\(held\)await window\.NoteMindNotes\?\.closeProjectItems\(file,held\);return held;\};/);
 // What the project gives back names a file as <id>/<name>, and the file is shown from files/<id>/open/<name>.
 const session=fs.readFileSync(path.join(__dirname,'..','src','archive','nm-project-session.cjs'),'utf8');
 assert.match(session,/const \[id,segment\]=ref\.split\('\/'\),dir=path\.join\(this\.folder,'files',id\)/);assert.match(session,/const shown=path\.join\(dir,'open',name\);/);
});
