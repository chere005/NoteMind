'use strict';
// The library gives the text of a Markdown file back as it was: front matter, literal {…} and the targets of its links.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {setup,b64,PNG,SVG,sha}=require('./helpers/main-save.cjs'),TEXT='\ufeff---\ntitle: "Mine" # yes\ntags: [a]\n---\n\n![p](pics/my%20pic.png){width=9} [r](<files/a b.pdf>) {literal}\n';
async function markdown(t){const h=await setup(t),file=h.at('N.md');for(const dir of ['pics','files'])fs.mkdirSync(h.at(dir));fs.writeFileSync(h.at('pics','my pic.png'),PNG);fs.writeFileSync(h.at('files','a b.pdf'),'pdf');fs.writeFileSync(file,TEXT);return {h,file,doc:await h.openMarkdown(file)};}
test('restoring any version of a .md writes exactly the text it had',async t=>{
 const {h,file,doc}=await markdown(t);let now=await h.saveDocument({...doc,text:TEXT+'second\n',dirty:true},false,false);now=await h.saveDocument({...now,text:'third\n',dirty:true},false,false);
 const versions=await h.store.versions(doc.id);assert.ok(versions.length>=3);
 for(const [label,want] of [['Before save',TEXT],['Saved',TEXT+'second\n']]){
  const old=await h.store.versionDoc(doc.id,versions.find(version=>version.label===label).id);assert.equal(old.text,want,label);assert.equal(old.mode,'markdown');assert.equal(old.assets['pics/my%20pic.png'],b64(PNG));assert.equal(old.meta.markdown,undefined);
  now=await h.saveDocument({...now,...old,id:now.id,path:now.path,revision:now.revision,dirty:true},false,true);assert.equal(fs.readFileSync(file,'utf8'),want,label);
 }
 assert.ok(!fs.existsSync(h.at('N.assets')));
});
test('a picture that was deleted since comes back at its link',async t=>{
 const {h,file,doc}=await markdown(t),now=await h.saveDocument({...doc,text:'none\n',assets:{},dirty:true},false,false);fs.rmSync(h.at('pics'),{recursive:true});fs.rmSync(h.at('files'),{recursive:true});
 const old=await h.store.versionDoc(doc.id,(await h.store.versions(doc.id))[0].id);await h.saveDocument({...now,...old,id:now.id,path:now.path,revision:now.revision,dirty:true},false,true);
 assert.equal(fs.readFileSync(file,'utf8'),TEXT);assert.deepEqual(fs.readFileSync(h.at('pics','my pic.png')),PNG);assert.equal(fs.readFileSync(h.at('files','a b.pdf'),'utf8'),'pdf');
});
test('the recovery copy of a .md has its text and its links as they are',async t=>{
 const {h,doc}=await markdown(t);await h.store.draft({...doc,text:TEXT+'typed\n',dirty:true});const draft=await h.store.loadDraft(doc.id);
 assert.equal(draft.text,TEXT+'typed\n');assert.deepEqual(Object.keys(draft.assets),['pics/my%20pic.png']);assert.equal(draft.meta.markdown,undefined);assert.equal(draft.dirty,true);
});
test('a version stored by an earlier release gets its front matter, its {…} and its links back',async t=>{
 const {h,doc}=await markdown(t),files=require('../src/archive/markdown-files.cjs'),codec=require('../src/archive/archive-codec.cjs');
 // As 3.13 stored one read from the file, and one saved from a window.
 const parsed=require('../src/archive/markdown-metadata.cjs').read(TEXT,{},{assetNames:['pics/my%20pic.png']}),put=async(label,value)=>{const canonical=await files.canonicalAsync({...value,id:doc.id});assert.match(canonical.text,/assets\/[0-9a-f]{16}\.png/);await h.store.queueVersion(doc.id,label,options=>codec.publishVersion(canonical,options));};
 await put('Before save',{text:parsed.text,meta:parsed.meta,assets:{'pics/my%20pic.png':b64(PNG),'files/a%20b.pdf':b64('pdf')}});await put('Saved',{text:TEXT,meta:{tags:['x']},assets:{'pics/my%20pic.png':b64(PNG)}});
 for(const version of await h.store.versions(doc.id)){const old=await h.store.versionDoc(doc.id,version.id);const link=text=>text.replace(/<files\/a(?: |%20)b\.pdf>/,'files/a%20b.pdf');assert.equal(link(old.text),link(TEXT),version.label);assert.equal(old.mode,'markdown');assert.equal(old.assets['pics/my%20pic.png'],b64(PNG));}
});
// Another program and the tab: what is in the folder belongs to whoever changed it last.
async function shown(t,raw=false){const h=await setup(t),file=h.at('N.md'),pic=h.at('pics','a.png');fs.mkdirSync(h.at('pics'));fs.writeFileSync(pic,PNG);fs.writeFileSync(file,'![a](pics/a.png)\n');const doc=await h.openMarkdown(file);return {h,file,pic,doc,save:async(from,text,rest={})=>h.saveDocument({...from,text,dirty:true,...rest},false,true)};}
const OTHER=Buffer.concat([PNG,Buffer.from('edited elsewhere')]);
test('a picture another program changed keeps its link and its new bytes at the next autosave; one this tab changed is put beside it',async t=>{
 const {h,file,pic,doc,save}=await shown(t);fs.writeFileSync(pic,OTHER);let now=await save(doc,'![a](pics/a.png)\nmore\n');
 assert.equal(fs.readFileSync(file,'utf8'),'![a](pics/a.png)\nmore\n');assert.deepEqual(fs.readFileSync(pic),OTHER);assert.ok(!fs.existsSync(h.at('N.assets')));
 now=await save(now,'![a](pics/a.png)\nmore still\n');assert.deepEqual(fs.readFileSync(pic),OTHER);
 const mine=Buffer.concat([PNG,Buffer.from('mine')]);now=await save(now,'![a](pics/a.png)\nmine\n',{assets:{'pics/a.png':b64(mine)}});assert.deepEqual(fs.readFileSync(pic),OTHER);const [link]=Object.values(h.linked(file));assert.notEqual(link,pic);assert.deepEqual(fs.readFileSync(link),mine);
});
test('a picture deleted in another program stays deleted at the next autosave',async t=>{
 const {h,file,pic,doc,save}=await shown(t);fs.rmSync(h.at('pics'),{recursive:true});let now=await save(doc,'![a](pics/a.png)\nmore\n');
 assert.equal(fs.readFileSync(file,'utf8'),'![a](pics/a.png)\nmore\n');assert.deepEqual(fs.readdirSync(h.folder),['N.md']);
 // Every answer says it for as long as the tab has the last copy; the page keeps it in its bar.
 const said=['pics/a.png'];assert.deepEqual([...now.missingLinks],said);assert.deepEqual([...now.saveWarnings],[]);
 now=await save(now,'![a](pics/a.png)\nand more\n');assert.deepEqual(fs.readdirSync(h.folder),['N.md']);assert.deepEqual([...now.missingLinks],said);
 // Back, there is nothing to say; deleted again, it is said again.
 fs.mkdirSync(h.at('pics'));fs.writeFileSync(pic,PNG);now=await save(now,'![a](pics/a.png)\nback\n');assert.deepEqual([...now.missingLinks],[]);
 fs.rmSync(h.at('pics'),{recursive:true});now=await save(now,'![a](pics/a.png)\ngone\n');assert.deepEqual([...now.missingLinks],said);
 // The version of before brings it back.
 const versions=await h.store.versions(doc.id),old=await h.store.versionDoc(doc.id,versions.find(item=>item.label==='Autosaved').id);now=await save({...now,...old,id:now.id,path:now.path,revision:now.revision},old.text);assert.deepEqual(fs.readFileSync(pic),PNG);assert.equal(now.restoredVersion,false);
});
test('a save reads no picture again that nobody touched, and still sees one that is gone or cut short',async t=>{
 const {h,file,pic}=await shown(t),files=require('../src/archive/markdown-files.cjs'),codec=require('../src/archive/archive-codec.cjs'),fsp=require('node:fs/promises'),owner=randomUUID(),lease=await codec.preflightRawAssets([],{owner});
 try{await lease.run(async()=>{
  const doc=await files.readMode(file,fs.readFileSync(file,'utf8')),read=[],{readFile,open}=fsp;assert.equal(typeof doc.assets['pics/a.png'],'object');
  fsp.readFile=function(at,...rest){if(/\.png$/.test(at))read.push(at);return readFile.call(this,at,...rest);};fsp.open=function(at,...rest){if(/\.png$/.test(at))read.push(at);return open.call(this,at,...rest);};
  try{
   const save=async()=>{const placed=[];await files.prepareMode(doc,file,{placed,own:true});return {placed,check:()=>files.checkKept(doc,placed)};};
   let saved=await save();await saved.check();assert.deepEqual(read,[]);
   saved=await save();fs.rmSync(pic);await assert.rejects(saved.check(),/a\.png" could not be written/);
   fs.writeFileSync(pic,PNG);saved=await save();fs.writeFileSync(pic,PNG.subarray(0,20));await assert.rejects(saved.check(),/a\.png" could not be written/);assert.ok(read.length);
  }finally{Object.assign(fsp,{readFile,open});}
 });}finally{await lease.release();await codec.releaseRawAssets(owner);}
});
