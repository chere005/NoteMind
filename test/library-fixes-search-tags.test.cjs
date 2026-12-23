const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {NotesStore}=require('../src/main/notes-store.cjs');

test('words typed while a smart folder is chosen search inside it: its own text rule still holds',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-smart-query-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const store=new NotesStore(path.join(root,'library'),path.join(root,'recovery'));
 for(const [id,title,text] of [['one','Budget','trip costs for lisbon'],['two','Trip','trip to oslo'],['three','Other','moving to oslo']])await store.register({id,path:path.join(root,id+'.nm'),title,text,assets:{},meta:{}});
 const {smartFolders:[{id}]}=await store.settings({folder:{name:'Trips',query:'trip'}}),titles=async filter=>(await store.list({sort:'title',...filter})).map(record=>record.title);
 assert.deepEqual(await titles({smartId:id}),['Budget','Trip']);
 assert.deepEqual(await titles({smartId:id,query:'oslo'}),['Trip']);
 assert.deepEqual(await titles({query:'oslo'}),['Other','Trip']);
 assert.match((await store.list({smartId:id,query:'Lisbon'}))[0].excerpt,/lisbon/,'the excerpt shows what was typed');
});

// The real Notepad Details and smart folder dialogs of notes-library.js on a stand-in for the dialog box.
async function dialogs({records=[],settings={}}={}){
 const source=await fs.readFile(require.resolve('../src/renderer/notes-library.js'),'utf8'),start=source.indexOf(' // The tags in a field that lists them'),saved=[];
 const context=vm.createContext({window:{},records,settings,saved,tabs:[],activeTab:{doc:{}},escape:String,refresh:async()=>{},NoteMindNames:{isProjectNote:()=>false},notePathKey:String,Map,document:{},
  api:{meta:async(id,patch)=>saved.push(patch),openDraft:async id=>({id,meta:{}}),draft:async()=>{},settings:async patch=>saved.push(patch.folder)},
  N:{flush:async()=>{},dialog:(title,html,actions)=>{const fields=new Map(),of=name=>{if(!fields.has(name))fields.set(name,{value:new RegExp('<input '+name+' value="([^"]*)"').exec(html)?.[1]||'',checked:new RegExp(name+'[^>]* checked').test(html)});return fields.get(name);};
   context.shown={fields:of,run:()=>actions[0].run()};return {querySelector:q=>of(q.slice(1,-1)),close(){}};}}});
 vm.runInContext(source.slice(start<0?source.indexOf(' async function info('):start,source.indexOf(' function insertNoteLink('))+source.slice(source.indexOf(' async function smartFolder('),source.indexOf(' async function smartFolders('))+'globalThis.info=info;globalThis.smartFolder=smartFolder;',context);
 return context;
}
const plain=value=>JSON.parse(JSON.stringify(value));

test('Notepad Details keeps a tag that holds a comma whole, also when others are added or taken away',async()=>{
 const note={id:'n',title:'Call',meta:{tags:['Smith, John','work']}},page=await dialogs({records:[note]});
 const apply=async change=>{await page.info(note);const field=page.shown.fields('data-tags');field.value=change(field.value);await page.shown.run();return plain(page.saved.at(-1).tags);};
 assert.deepEqual(await apply(value=>value),['Smith, John','work']);
 assert.deepEqual(await apply(value=>value+', ideas,'),['Smith, John','work','ideas']);
 assert.deepEqual(await apply(()=>'work, smith,john'),['work','Smith, John']);
 assert.deepEqual(await apply(()=>'work, Smith'),['work','Smith']);
 assert.deepEqual(await apply(()=>''),[]);
});

test('a smart folder can ask for a tag that holds a comma',async()=>{
 const page=await dialogs({settings:{tagCatalog:['Priority','Smith, John']}});
 await page.smartFolder({name:'Calls',tags:['Smith, John'],days:0});await page.shown.run();assert.deepEqual(plain(page.saved.at(-1).tags),['Smith, John']);
 await page.smartFolder({name:'Calls'});page.shown.fields('data-tags').value='Priority, Smith, John, new';await page.shown.run();assert.deepEqual(plain(page.saved.at(-1).tags),['Priority','Smith, John','new']);
});
