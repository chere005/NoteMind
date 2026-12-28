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
test('a folder that is moved: the .md files in it still lead to what stays, and to each other; Undo brings every byte back',async t=>{
 const h=await setup(t);fs.mkdirSync(h.at('Work','deep'),{recursive:true});fs.mkdirSync(h.at('sub','far'));fs.writeFileSync(h.at('Work','own.csv'),'3');
 const top='\ufeff[a](<../files/a b.pdf>) [c](../data.csv#row=2) [o](own.csv) [w](../Work/own.csv) [dead](../gone.pdf) <img src="../q.png">\r\n',deep='![p](../../N.assets/p.png) [t](../top.md)\n';
 fs.writeFileSync(h.at('Work','top.md'),top);fs.writeFileSync(h.at('Work','deep','low.md'),Buffer.from('\ufeff'+deep,'utf16le'));const old=new Date(1.6e12);fs.utimesSync(h.at('Work','top.md'),old,old);const before=tree(h.at());
 await h.files.rename(h.at('Work'),h.at('sub','far','Work'));const at=(...names)=>h.at('sub','far','Work',...names),text=fs.readFileSync(at('top.md'),'utf8'),lead=h.leads(at('top.md'));
 assert.equal(lead.a,h.at('files','a b.pdf'));assert.equal(lead.c,h.at('data.csv'));assert.match(text,/data\.csv#row=2\)/);assert.equal(lead.o,at('own.csv'));assert.equal(lead.w,at('own.csv'));assert.match(text,/\[dead\]\(\.\.\/gone\.pdf\)/);assert.match(text,/<img src="\.\.\/\.\.\/\.\.\/q\.png">\r\n$/);assert.equal(fs.statSync(at('top.md')).mtimeMs,1.6e12);
 const low=fs.readFileSync(at('deep','low.md'),'utf16le');assert.match(low,/\.\.\/\.\.\/\.\.\/\.\.\/N\.assets\/p\.png/);assert.match(low,/\[t\]\(\.\.\/top\.md\)/);
 const moved=tree(h.at());await h.files.step('undo');assert.deepEqual(tree(h.at()),before);await h.files.step('redo');assert.deepEqual(tree(h.at()),moved);
 // What it links to can go after it; words typed since stay when it goes back.
 await h.files.rename(h.at('data.csv'),h.at('files','data.csv'));assert.equal(h.leads(at('top.md')).c,h.at('files','data.csv'));await h.files.step('undo');
 fs.appendFileSync(at('top.md'),'more\r\n');await h.files.step('undo');const back=h.leads(h.at('Work','top.md'));assert.equal(back.a,h.at('files','a b.pdf'));assert.equal(back.c,h.at('data.csv'));assert.match(fs.readFileSync(h.at('Work','top.md'),'utf8'),/more\r\n$/);
 // Only the name changes: what leads out stays as it is, what leads in by the old name follows.
 await h.files.rename(h.at('Work'),h.at('Job'));assert.equal(h.leads(h.at('Job','top.md')).w,h.at('Job','own.csv'));assert.deepEqual(fs.readFileSync(h.at('Job','deep','low.md')),Buffer.from(before['Work/deep/low.md'],'base64'));
});
test('a folder with a read-only .md is moved; one whose links cannot be changed is not, and says why',{skip:process.platform==='win32'&&'needs a folder that takes no files'},async t=>{
 const h=await setup(t);for(const dir of ['Work','Shut','Shut/in'])fs.mkdirSync(h.at(dir));for(const name of ['Work/a.md','Shut/a.md'])fs.writeFileSync(h.at(name),'[c](../data.csv)\n');fs.writeFileSync(h.at('Shut','in','b.md'),'[c](../../data.csv)\n');fs.chmodSync(h.at('Work','a.md'),0o444);
 await h.files.rename(h.at('Work'),h.at('sub','Work'));assert.equal(h.leads(h.at('sub','Work','a.md')).c,h.at('data.csv'));assert.equal(fs.statSync(h.at('sub','Work','a.md')).mode&0o777,0o444);
 const before=tree(h.at());fs.chmodSync(h.at('Shut','in'),0o555);
 try{await assert.rejects(h.files.rename(h.at('Shut'),h.at('sub','Shut')),/"b\.md" lead out of the folder and could not be changed, so the folder was not moved/);assert.deepEqual(tree(h.at()),before);}
 finally{for(const dir of [h.at('Shut','in'),h.at('sub','Shut','in')])try{fs.chmodSync(dir,0o755);}catch{}}
});
test('front matter stays as it is when a .md, its folder or what it links to is moved, or a copy is saved elsewhere',async t=>{
 const h=await setup(t),head='---\nsee: "[a](data.csv) ![p](N.assets/p.png)"\nup: "[u](../files/x)"\n---\n',text=head+'[a](data.csv) ![p](N.assets/p.png)\n';fs.writeFileSync(h.at('N.md'),text);
 await h.files.rename(h.at('N.md'),h.at('sub','M.md'));const moved=fs.readFileSync(h.at('sub','M.md'),'utf8');assert.ok(moved.startsWith(head));assert.equal(moved.slice(head.length),'[a](../data.csv) ![p](M.assets/p.png)\n');
 await h.files.rename(h.at('data.csv'),h.at('files','data.csv'));assert.ok(fs.readFileSync(h.at('sub','M.md'),'utf8').startsWith(head));assert.equal(h.leads(h.at('sub','M.md')).p,h.at('sub','M.assets','p.png'));assert.match(fs.readFileSync(h.at('sub','M.md'),'utf8'),/\n\[a\]\(\.\.\/files\/data\.csv\)/);
 fs.mkdirSync(h.at('Work'));fs.writeFileSync(h.at('Work','n.md'),head+'[q](../q.png)\n');await h.files.rename(h.at('Work'),h.at('sub','Work'));assert.equal(fs.readFileSync(h.at('sub','Work','n.md'),'utf8'),head+'[q](../../q.png)\n');
 const saved=await markdown.prepareMode({text:head+'[q](q.png)\n',assets:{}},h.at('else.md'),{from:h.at('sub')});assert.ok(saved.text.startsWith(head));
});
