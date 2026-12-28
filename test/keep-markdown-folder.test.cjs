'use strict';
// The pictures folder of a .md also holds attached files (docs/NM-FORMAT-v2.md 8.1): they go wherever its pictures go.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const actions=require('../src/main/file-actions.cjs'),{NotesStore}=require('../src/main/notes-store.cjs'),{tree,PNG}=require('./helpers/main-save.cjs');
const TEXT='[r](N.assets/my%20report.pdf#page=2) [c](<Shared.assets/a b.csv>) ![p](N.assets/p.png)\n';
async function room(t){
 const root=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-md-folder-')));t.after(()=>fsp.rm(root,{recursive:true,force:true}));
 const at=(...names)=>path.join(root,'d',...names),store=new NotesStore(path.join(root,'Library'));for(const dir of ['N.assets','Shared.assets','sub'])fs.mkdirSync(at(dir),{recursive:true});
 fs.writeFileSync(at('N.assets','my report.pdf'),'pdf');fs.writeFileSync(at('Shared.assets','a b.csv'),'1,2');fs.writeFileSync(at('N.assets','p.png'),PNG);fs.writeFileSync(at('N.md'),TEXT);
 const lead=file=>[...fs.readFileSync(file,'utf8').matchAll(/\]\(<?([^)>]+)/g)].map(([,url])=>fs.readFileSync(path.resolve(path.dirname(file),decodeURIComponent(url.replace(/#.*$/,'')))).toString('latin1'));
 const trash=async file=>{const item=await store.captureDeleted(file);await fsp.rm(file);await store.finishDeleted(item);return item.id;};
 return {root,at,store,lead,trash,files:actions(path.join(root,'history'),trash)};
}
const all=['pdf','1,2',PNG.toString('latin1')];
test('renamed, moved and duplicated, a .md keeps its attached files; the other one keeps them too',async t=>{
 const h=await room(t);await h.files.duplicate(h.at('N.md'),h.at('Copy.md'));assert.deepEqual(h.lead(h.at('Copy.md')),all);assert.deepEqual(h.lead(h.at('N.md')),all);
 await h.files.duplicate(h.at('N.md'),h.at('sub','Far.md'));assert.deepEqual(h.lead(h.at('sub','Far.md')),all);
 await h.files.rename(h.at('N.md'),h.at('B.md'));assert.deepEqual(h.lead(h.at('B.md')),all);await h.files.rename(h.at('B.md'),h.at('sub','B.md'));assert.deepEqual(h.lead(h.at('sub','B.md')),all);assert.deepEqual(h.lead(h.at('Copy.md')),all);
});
test('a deleted .md comes back with its attached files, also when their folder is gone, and in another folder',async t=>{
 for(const to of [null,['sub','N.md']]){
  const h=await room(t),before=tree(h.at()),id=await h.trash(h.at('N.md'));fs.rmSync(h.at('N.assets'),{recursive:true});fs.rmSync(h.at('Shared.assets'),{recursive:true});
  const target=h.at(...(to||['N.md']));await h.store.restoreDeleted(id,to?target:undefined);assert.deepEqual(h.lead(target),all);if(!to)assert.deepEqual(tree(h.at()),before);
 }
});
test('a file another .md shows is not taken away with the first one',async t=>{
 const h=await room(t);fs.writeFileSync(h.at('Other.md'),'[r](N.assets/my%20report.pdf)\n');await h.files.rename(h.at('N.md'),h.at('sub','N.md'));assert.deepEqual(h.lead(h.at('sub','N.md')),all);assert.deepEqual(h.lead(h.at('Other.md')),['pdf']);
});
