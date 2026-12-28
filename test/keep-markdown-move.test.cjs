'use strict';
// A .md moved to another folder still leads to what it links to; a Markdown file that is deleted keeps its pictures or says why not.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const actions=require('../src/main/file-actions.cjs'),markdown=require('../src/archive/markdown-files.cjs'),{tree,PNG}=require('./helpers/main-save.cjs');
async function setup(t){
 const root=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-md-move-')));t.after(()=>fsp.rm(root,{recursive:true,force:true}));
 const at=(...names)=>path.join(root,'d',...names);fs.mkdirSync(at('sub'),{recursive:true});fs.mkdirSync(at('files'));fs.mkdirSync(at('N.assets'));fs.writeFileSync(at('files','a b.pdf'),'pdf');fs.writeFileSync(at('data.csv'),'1,2');fs.writeFileSync(at('N.assets','p.png'),PNG);fs.writeFileSync(at('q.png'),PNG);
 return {at,files:actions(path.join(root,'history'),file=>fsp.unlink(file)),leads:file=>Object.fromEntries([...fs.readFileSync(file,'utf8').matchAll(/\[(\w+)\]\(<?([^)>\s]+(?: [^)>]+)?)>?\)/g)].map(([,name,url])=>[name,path.resolve(path.dirname(file),decodeURIComponent(url.replace(/#.*$/,'')))]))};
}
const TEXT='\ufeff# T\r\n[a](<files/a b.pdf>) [c](data.csv#row=2) ![p](N.assets/p.png) [dead](gone.pdf) [me](N.md) [w](https://example.invalid/x)\r\n<img src="q.png">\r\n';
test('the links of a moved .md to files that stay are rewritten, and Undo brings every byte back',async t=>{
 const h=await setup(t),from=h.at('N.md'),to=h.at('sub','N.md');fs.writeFileSync(from,TEXT);const before=tree(h.at());
 await h.files.rename(from,to);const lead=h.leads(to),text=fs.readFileSync(to,'utf8');
 assert.equal(lead.a,h.at('files','a b.pdf'));assert.equal(lead.c,h.at('data.csv'));assert.match(text,/data\.csv#row=2/);assert.equal(lead.p,h.at('sub','N.assets','p.png'));assert.ok(fs.existsSync(lead.p));assert.equal(lead.me,to);assert.match(text,/\[dead\]\(gone\.pdf\)/);assert.match(text,/<img src="\.\.\/q\.png">/);assert.ok(text.startsWith('\ufeff# T\r\n'));
 const moved=tree(h.at());await h.files.step('undo');assert.deepEqual(tree(h.at()),before);await h.files.step('redo');assert.deepEqual(tree(h.at()),moved);await h.files.step('undo');assert.deepEqual(tree(h.at()),before);
});
test('a linked file moved after the .md is still found, and so is one that went first',async t=>{
 const h=await setup(t),from=h.at('N.md'),to=h.at('sub','N.md');fs.writeFileSync(from,TEXT);const before=tree(h.at());
 fs.mkdirSync(h.at('else'));   // not where the .md goes: there a link left as it was would find them by chance
 await h.files.rename(from,to);await h.files.rename(h.at('data.csv'),h.at('else','data.csv'));await h.files.rename(h.at('files'),h.at('else','files'));
 let lead=h.leads(to);assert.equal(lead.c,h.at('else','data.csv'));assert.equal(lead.a,h.at('else','files','a b.pdf'));
 for(let i=0;i<3;i++)await h.files.step('undo');assert.deepEqual(tree(h.at()),before);
 await h.files.rename(h.at('q.png'),h.at('sub','q.png'));await h.files.rename(from,to);assert.match(fs.readFileSync(to,'utf8'),/<img src="q\.png">/);assert.equal(h.leads(to).c,h.at('data.csv'));
});
test('edited after the move, a .md that is moved back keeps its edits and its links',async t=>{
 const h=await setup(t),from=h.at('N.md'),to=h.at('sub','N.md');fs.writeFileSync(from,TEXT);await h.files.rename(from,to);fs.appendFileSync(to,'more\r\n');await h.files.step('undo');
 const lead=h.leads(from);assert.equal(lead.a,h.at('files','a b.pdf'));assert.equal(lead.c,h.at('data.csv'));assert.ok(fs.existsSync(lead.p));assert.match(fs.readFileSync(from,'utf8'),/more\r\n$/);
});
