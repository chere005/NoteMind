'use strict';
// Channels that hand a note, or a part of it, to another place: what goes in is compared with what comes out, through the app's own handler.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),raw=require('node:fs'),path=require('node:path'),vm=require('node:vm'),{createRequire}=require('node:module'),{randomUUID}=require('node:crypto');
const {folder,note}=require('./helpers/files-fixes.cjs'),{documentFiles,pixel}=require('./helpers/document-io-files.cjs');
const nmdoc=require('../src/archive/nm-document.cjs'),nmproject=require('../src/archive/nm-project.cjs'),{ProjectSessions}=require('../src/archive/nm-project-session.cjs');
const DATA=Buffer.from(Array.from({length:600},(_,at)=>at*7%256));
// The lines of a source file from `from` to the end of the line that holds `to`, run with `context`; gives its handlers.
function handlersOf(file,from,to,context){
 const name=require.resolve(file),source=raw.readFileSync(name,'utf8'),start=source.indexOf(from),end=source.indexOf('\n',source.indexOf(to,start)+1);assert.ok(start>=0&&end>start,from);
 const handlers=new Map();vm.runInNewContext(source.slice(start,end),{path,Error,Buffer,Blob,require:createRequire(name),ipcMain:{handle:(channel,run)=>handlers.set(channel,run)},...context});return handlers;
}
const answering=target=>({showSaveDialog:async()=>({canceled:false,filePath:target})});

test('copy-table and copy-png put exactly what they are given on the clipboard, or say that they cannot',async()=>{
 for(const modern of[true,false]){
  let held;class Item{constructor(data){this.data=data;}}
  const image=bytes=>({isEmpty:()=>!bytes.length,toPNG:()=>bytes}),handlers=handlersOf('../src/main/main.cjs',"ipcMain.handle('copy-table'","ipcMain.handle('copy-png'",{ClipboardItem:modern?Item:undefined,nativeImage:{createFromBuffer:image},clipboard:{write:async value=>{held=value;},writeImage:value=>{held=value;}}});
  const text='Plant\tUse\nMint\tTea\t\u6f22\u5b57',html='<table><tr><td>Mint <b>leaf</b></td><td><img src="notemind-asset:a"></td></tr></table>';
  await handlers.get('copy-table')({},{text,html});const table=modern?held[0].data:{'text/plain':held.text,'text/html':held.html};assert.equal(table['text/plain'],text);assert.equal(table['text/html'],html);
  const before=held;assert.throws(()=>handlers.get('copy-table')({},{text,html:'x'.repeat(5_000_001)}),/Invalid table/);assert.equal(held,before,'too large: the clipboard stays');
  await handlers.get('copy-png')({},pixel);assert.equal((modern?Buffer.from(await held[0].data['image/png'].arrayBuffer()):held.toPNG()).toString('base64'),pixel);
  assert.throws(()=>handlers.get('copy-png')({},''),/Could not copy image/);
 }
});
test('edit-native sends one command to the page it belongs to and refuses any other',()=>{
 const sent=[],page=name=>Object.fromEntries(['cut','copy','paste','selectAll'].map(action=>[action,()=>sent.push(name+' '+action)])),handlers=handlersOf('../src/main/main.cjs',"ipcMain.handle('edit-native'","ipcMain.handle('edit-native'",{win:{webContents:page('note')},padController:{contents:()=>page('pad')}}),edit=handlers.get('edit-native');
 for(const action of['cut','copy','paste','selectAll']){edit({},action);edit({},action,true);}
 assert.deepEqual(sent,['cut','copy','paste','selectAll'].flatMap(action=>['note '+action,'pad '+action]));assert.throws(()=>edit({},'delete'),/Invalid edit action/);
});
test('notes-attachment-export writes the attached file byte for byte',async t=>{
 const root=await folder(t,'keep-attachment'),target=path.join(root,'Seeds.zip'),io=new(require('../src/archive/attachment-io.cjs').AttachmentIO)({tempRoot:root,dialog:answering(target)});t.after(()=>io.dispose());await fs.writeFile(target,'previous');
 const handlers=handlersOf('../src/main/notes-ipc.cjs','const attachmentDoc=',"ipcMain.handle('notes-attachment-export'",{attachments:io});
 assert.equal(await handlers.get('notes-attachment-export')({},'Seeds.zip',DATA.toString('base64')),target);assert.deepEqual(await fs.readFile(target),DATA);
});
test('document-print-html holds the text and the pictures of the note',async t=>{
 const f=await documentFiles(t,'Plan.pdf');f.io.register(()=>null);
 const html=await f.handlers.get('document-print-html')({sender:null},{title:'Plan',text:'# Plan\n\nMint **tea** \u6f22\u5b57\n\n![Seen](assets/pixel.png)\n\n| A | B |\n|---|---|\n| one | two |\n\nA fact.[^a]\n\n[^a]: Its source.',assets:{'assets/pixel.png':pixel},meta:{}},{clean:false});
 for(const part of['Plan','<strong>tea</strong> \u6f22\u5b57','one','two','Its source.',pixel])assert.ok(html.includes(part),part);
});
test('document-convert-path takes in the text and the picture of a Word file',async t=>{
 const f=await documentFiles(t,'Plan.pdf'),file=path.join(f.root,'Plan.docx');f.io.register(()=>null);
 await fs.writeFile(file,await require('../src/main/documents.cjs').exportWord({text:'# Plan\n\nMint **tea** \u6f22\u5b57\n\n![Seen](assets/pixel.png)',assets:{}},{'assets/pixel.png':{data:Buffer.from(pixel,'base64'),width:1,height:1,type:'png'}}));
 const before=await fs.readFile(file),doc=await f.handlers.get('document-convert-path')({sender:null},file,{id:'keep'});
 assert.match(doc.text,/# Plan/);assert.match(doc.text,/Mint \*\*tea\*\* \u6f22\u5b57/);const [name,...more]=Object.keys(doc.assets);assert.deepEqual(more,[]);assert.ok(doc.text.includes(name));assert.equal(doc.assets[name],pixel);assert.deepEqual(await fs.readFile(file),before,'the Word file stays as it is');
});
test('a file of a project opens, leaves and returns to the list byte for byte',async t=>{
 const root=await folder(t,'keep-project'),file=path.join(root,'Garden.nmpr'),source=path.join(root,'data.bin'),target=path.join(root,'out.bin');await nmproject.writeNew(file);await fs.writeFile(source,DATA);await fs.writeFile(target,'previous');
 const sessions=new ProjectSessions({workRoot:path.join(root,'open'),tempDirectory:root}),project=await sessions.open(file),{files:[ref]}=await project.importPaths([source]),handlers=new Map();t.after(()=>project.close().catch(()=>{}));
 require('../src/main/project-ipc.cjs')({ipcMain:{handle:(name,run)=>handlers.set(name,run)},dialog:answering(target),getWin:()=>null,nmFiles:{projectSessions:()=>sessions,sessions:()=>({list:()=>[]})},projectService:{}});
 const run=(name,...args)=>handlers.get(name)({},file,...args),held=()=>nmproject.references(project.project.items).files;
 const shown=await run('project-open-file',ref);assert.deepEqual(await fs.readFile(shown),DATA);
 const edited=Buffer.concat([DATA,Buffer.from('edited')]);await fs.writeFile(shown,edited);assert.equal(await run('project-export-file',ref,'data.bin'),target);assert.deepEqual(await fs.readFile(target),edited,'with what was changed in the opened file');
 // An item missing from the list, as a damaged list leaves it: taken back in, with its content.
 await project.edit(value=>{value.items=[];});assert.deepEqual([...held()],[]);await run('project-adopt','file',ref);assert.deepEqual([...held()],[ref]);await run('project-export-file',ref,'data.bin');assert.deepEqual(await fs.readFile(target),edited);
});
test('copy-project-notepad copies the text, pictures, drawing and properties of a note',async t=>{
 const root=await folder(t,'keep-copy'),from=path.join(root,'One'),to=path.join(root,'Two'),file=path.join(from,'Note.nm');await fs.mkdir(from);await fs.mkdir(to);await note(file);
 const projects=[{id:'a',folders:[from],files:[]},{id:'b',folders:[to],files:[]}],main=require.resolve('../src/main/main.cjs'),relative=createRequire(main),actions=require('../src/main/file-actions.cjs')(path.join(root,'history'),async()=>randomUUID());
 const handlers=handlersOf(main,"ipcMain.handle('copy-project-notepad'",'\n}));',{fileOperationRequests:{run:job=>job()},projectService:{registry:{list:async()=>projects}},projectContainsPath:(inner,outer)=>!path.relative(outer,inner).startsWith('..'),keyPath:value=>value,projectContentFolder:async()=>to,projectFilesAndFolders:project=>project,settleDocumentWrites:async()=>{},nmFiles:{sessions:()=>({get:()=>null})},fileActions:actions,notesIPC:{send(){}},require:name=>name==='./protect.cjs'?{open:async()=>{}}:relative(name)});
 const made=await handlers.get('copy-project-notepad')({},file,'a','b',to),[a,b]=[await nmdoc.read(file,{assets:'inline'}),await nmdoc.read(made,{assets:'inline'})];
 assert.equal(path.dirname(made),to);assert.equal(b.text,a.text);assert.equal(Object.keys(a.assets).length,3);assert.deepEqual(b.assets,a.assets);assert.deepEqual(b.meta.graphicsPanes,a.meta.graphicsPanes);assert.notEqual(b.id,a.id);
});
