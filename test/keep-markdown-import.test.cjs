'use strict';
// Convert to NoteMind Note and Import take in every file in its folder that a .md links to, and name the others before anything is written.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const {setup,tree,PNG,b64}=require('./helpers/main-save.cjs'),files=require('../src/archive/markdown-files.cjs');
const source=fs.readFileSync(require.resolve('../src/main/main.cjs'),'utf8'),part=source.slice(source.indexOf("ipcMain.handle('convert-markdown'"),source.indexOf("ipcMain.handle('dirty',"));
async function room(t,answer=1){
 const h=await setup(t),handlers={},asked=[],picks={};
 vm.runInNewContext(part,{require:name=>require(name.startsWith('.')?path.join(__dirname,'../src/main',name):name),path,win:null,physicalPath:file=>file,fileOperationRequests:{run:work=>work()},ipcMain:{handle:(name,fn)=>{handlers[name]=fn;}},notesStore:h.store,notesIPC:{send(){}},
  dialog:{showSaveDialog:async()=>({filePath:picks.save}),showOpenDialog:async()=>({filePaths:[picks.open]}),showMessageBox:async(_,box)=>{asked.push({...box,before:tree(h.folder)});return {response:answer};}}});
 for(const dir of ['one','two'])fs.mkdirSync(h.at(dir));const put=(name,data)=>fs.writeFileSync(h.at(...name.split('/')),data);fs.mkdirSync(h.at('one','two'));put('one/p.png',PNG);put('one/two/a b.pdf','%PDF-1.4 x');put('one/d.csv','1,2');put('one/other.md','# other');put('one/two/up.zip','zip');put('two/far.zip','far');
 return {...h,asked,picks,put,convert:(file,to)=>{picks.save=to;return handlers['convert-markdown'](null,file);},take:file=>{picks.open=file;return handlers['import-markdown']();}};
}
const TEXT='---\ntags: [x]\nauthor: me\n---\n![p](p.png) [r](<two/a b.pdf>) [d](d.csv#row=1) [z](two/up.zip) [o](other.md) [w](https://example.invalid/a.pdf)\n';
const data=doc=>Object.values(doc.assets).map(value=>Buffer.from(value,'base64').toString('latin1')).sort();
const all=[PNG.toString('latin1'),'%PDF-1.4 x','1,2','zip'].sort();
test('Convert takes in every file in the folder that the text links to, and asks nothing',async t=>{
 const h=await room(t);h.put('one/N.md',TEXT);const before=tree(h.folder),target=await h.convert(h.at('one','N.md'),h.at('one','N.nm'));assert.equal(h.asked.length,0);
 const doc=await h.reread(target);assert.deepEqual(data(doc),all);assert.match(doc.text,/\[o\]\(other\.md\)/);assert.match(doc.text,/#row=1\)/);const after=tree(h.folder);for(const [name,value] of Object.entries(before))assert.equal(after[name],value,name);
});
test('Convert and Import name the files that are not there before anything is written, and Cancel writes nothing',async t=>{
 for(const answer of [1,0]){
  const h=await room(t,answer);h.put('one/N.md',TEXT+'[gone](gone.pdf) ![lost](pics/lost.png) [far](../two/far.zip)\n');const before=tree(h.folder),target=await h.convert(h.at('one','N.md'),h.at('one','N.nm'));
  assert.equal(h.asked.length,1);assert.deepEqual(h.asked[0].before,before);assert.equal(h.asked[0].defaultId,1);assert.match(h.asked[0].detail,/"gone\.pdf" was not found/);assert.match(h.asked[0].detail,/"lost\.png" was not found/);assert.ok(h.asked[0].detail.includes('"'+h.at('two','far.zip')+'" is not in the folder of the Markdown file'));
  if(answer){assert.equal(target,null);assert.deepEqual(tree(h.folder),before);}else assert.deepEqual(data(await h.reread(target)),all);
  const id=await h.take(h.at('one','N.md'));assert.equal(h.asked.length,2);if(answer){assert.equal(id,null);assert.deepEqual(await h.store.list(),[]);}else assert.deepEqual(data(await h.store.loadDraft(id)),all);
 }
});
test('Import reads a .md as Convert does: an unsaved Notepad of its own, with the files and the front matter',async t=>{
 const h=await room(t);h.put('one/N.md',TEXT);const id=await h.take(h.at('one','N.md')),doc=await h.store.loadDraft(id);assert.equal(h.asked.length,0);assert.equal(doc.path??null,null);assert.equal(doc.dirty,true);assert.deepEqual(data(doc),all);assert.deepEqual([...doc.meta.tags],['x']);assert.match(doc.meta.frontMatter,/author: me/);assert.equal(fs.readFileSync(h.at('one','N.md'),'utf8'),TEXT);
});
test('converted into another folder, links to notes and <img> tags lead back, and the tag is named',async t=>{
 const h=await room(t,0);h.put('one/N.md','[o](other.md) <img src="p.png">\n');const doc=await h.reread(await h.convert(h.at('one','N.md'),h.at('two','N.nm')));assert.match(h.asked[0].detail,/"p\.png" is in an <img> tag/);assert.equal(doc.text,'[o](../one/other.md) <img src="../one/p.png">\n');
});
test('text in another encoding is read whole, or not taken in at all',async t=>{
 const h=await room(t);h.put('one/U.md',Buffer.from('\ufeffZażółć\n','utf16le'));assert.match((await files.noteFromMarkdown(h.at('one','U.md'))).text,/Zażółć/);h.put('one/L.md',Buffer.from('caf\xe9\n','latin1'));await assert.rejects(h.take(h.at('one','L.md')),/not UTF-8/);assert.deepEqual(await h.store.list(),[]);
});
