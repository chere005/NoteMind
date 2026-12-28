'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),keep=require('../src/archive/keep-check.cjs'),{fullNote}=require('./helpers/main-save.cjs');
const kinds=(doc,file)=>keep.cannotHold(doc,file).map(item=>item.kind);
test('a .nm holds everything, a .md names strokes and marks, text also every file',async()=>{
 const {doc}=await fullNote();assert.deepEqual(kinds(doc,'/a/T.nm'),[]);assert.deepEqual(kinds(doc,null),[]);
 const md=keep.cannotHold(doc,'/a/T.md');assert.deepEqual(new Set(md.map(item=>item.kind)),new Set(['strokes','ink']));assert.ok(md.every(item=>item.assets.every(name=>doc.assets[name])));
 const text=keep.cannotHold(doc,'/a/T.txt');for(const name of Object.keys(doc.assets))assert.ok(text.some(item=>item.assets.includes(name)),name);
});
test('what cannot be read counts as content; what is empty or made by NoteMind does not',async()=>{
 const {doc}=await fullNote(),ink=Object.keys(doc.assets).find(name=>name.includes('pdf-ink')),empty=JSON.parse(Buffer.from(doc.assets[ink],'base64').toString());empty.strokes=[];
 const only=data=>({...doc,assets:{'assets/report.pdf':doc.assets['assets/report.pdf'],[ink]:Buffer.from(data).toString('base64')}});
 assert.deepEqual(kinds(only('{"broken":'),'/a/T.md').filter(kind=>kind==='ink'),['ink']);assert.deepEqual(kinds(only(JSON.stringify(empty)),'/a/T.md').filter(kind=>kind==='ink'),[]);
 const preview={text:'[r](assets/r.pdf)',assets:{'assets/r.pdf':'cA==','assets/r.preview.png':'cA=='},meta:{attachments:{'assets/r.pdf':{title:'r.pdf',thumbnail:'assets/r.preview.png'}}}};assert.deepEqual(kinds(preview,'/a/T.md'),[]);
 preview.meta.attachments['assets/r.pdf'].thumbnail='assets/mine.png';preview.assets['assets/mine.png']='cA==';assert.ok(kinds(preview,'/a/T.md').includes('thumbnail'));
});
test('tags and pins of a file that is no Notepad are in the library, and stay there; front matter that has them keeps them',()=>{
 const meta={tags:['a'],pinned:true,collapsed:['x']};assert.deepEqual(kinds({path:'/a/T.md',text:'x',assets:{},meta},'/a/T.md'),[]);assert.deepEqual(kinds({path:'/a/T.nm',text:'x',assets:{},meta},'/a/T.md'),['tags','pinned','collapsed']);
 assert.deepEqual(kinds({text:'x',assets:{},meta:{...meta,frontMatter:'tags: [a]\npinned: true\ncollapsed: [x]'}},'/a/T.md'),[]);
});
test('names are safe on every disk, and a long list is cut with a count',()=>{
 for(const [name,title,want] of [['assets/a.pdf','A: b/c?','A- b-c-.pdf'],['assets/a.pdf','report.PDF','report.PDF'],['assets/my%20file.zip',null,'my file.zip'],['assets/x.txt','CON','_CON.txt'],['assets/notemind.json','','_notemind.json']])assert.equal(keep.fileName(name,title===null?undefined:{title}),want);
 assert.ok(Buffer.byteLength(keep.fileName('a.pdf',{title:'ż'.repeat(300)}))<=125);
 const lines=keep.describe(Array.from({length:30},(_,i)=>({text:'item '+i}))).split('\n');assert.equal(lines.length,12);assert.equal(lines.at(-1),'• and 19 more');
});
