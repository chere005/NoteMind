// PDF, print and Word of a standalone .md file follow Markdown mode (docs/NM-FORMAT-v2.md §8.1): no properties block, and what only means something in a note stays text.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os');
const zip=require('../src/archive/zip.cjs'),{ArchiveCodec}=require('../src/archive/archive-codec.cjs'),{exportWordWithMedia}=require('../src/word/word-export-media.cjs'),{exportWord,printHtml}=require('../src/main/documents.cjs'),{readMode}=require('../src/archive/markdown-files.cjs');
const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==';
const front='---\ntitle: My post\ntags: [a, b]\n---\n',note='# Real title\n\nif a == b and c == d\n\n[x]{color=red}\n\n\\newpage\n\nFact^[aside]\n\n```timeline\n2026: Start\n```\n\n> [!TIP]\n> Kept\n\nNumbered[^1]\n\n[^1]: Text\n\n![Pic](img/a.png)';
const literal=['if a == b and c == d','[x]{color=red}','\\newpage','Fact^[aside]'];
const page=html=>html.slice(html.indexOf('<body')).replace(/^<body[^>]*>|<\/body>$/g,''),words=html=>page(html).replace(/<[^>]*>/g,'').replaceAll('&gt;','>').replaceAll('&quot;','"').replaceAll('&amp;','&');
const lines=files=>files['word/document.xml'].toString().match(/<w:p>.*?<\/w:p>/gs).map(p=>[...p.matchAll(/<w:t(?: [^>]*)?>([^<]*)<\/w:t>/g)].map(m=>m[1]).join('').replaceAll('&gt;','>').replaceAll('&amp;','&')).filter(Boolean);
async function word(t,doc){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-export-mode-')),storage=new ArchiveCodec({idleMs:1}),file=path.join(root,'out.docx');t.after(async()=>{await storage.dispose();await fs.rm(root,{recursive:true,force:true});});
 await exportWordWithMedia({title:'Post',assets:{'img/a.png':png},meta:{},...doc},file,{},{storage,tempRoot:root,convertImageFile:()=>assert.fail('no conversion expected')});return zip.unpack(await fs.readFile(file));
}
function plainPage(html){
 assert.doesNotMatch(words(html),/My post|tags:/);assert.match(page(html),/^\s*<h1[^>]*>Real title<\/h1>/);
 for(const part of literal)assert.ok(words(html).includes(part),part);
 assert.doesNotMatch(page(html),/<mark|nm-color|notemind-page-break|<svg|image\/svg/);assert.match(page(html),/2026: Start/);assert.match(page(html),/<img/);assert.match(page(html),/footnote/);
}
function plainWord(files){
 const all=lines(files),xml=files['word/document.xml'].toString();
 assert.equal(all[0],'Real title');for(const part of literal)assert.ok(all.includes(part),part);assert.ok(all.includes('2026: Start'));assert.ok(all.includes('Tip')&&all.includes('Kept'));
 assert.doesNotMatch(all.join('\n'),/My post|tags:/);assert.doesNotMatch(xml,/w:highlight|w:type="page"/);
 assert.equal((xml.match(/<w:drawing>/g)||[]).length,1);assert.equal((xml.match(/<w:footnoteReference /g)||[]).length,1);
}
for(const name of ['post.md','POST.MARKDOWN'])for(const [kind,change]of [['LF',s=>s],['a byte order mark and CRLF',s=>'\ufeff'+s.replaceAll('\n','\r\n')]])test('the page printed from '+name+' with '+kind+' is its Markdown without the properties',()=>{
 plainPage(printHtml({path:'C:/synthetic/'+name,text:change(front+note),assets:{'img/a.png':png},meta:{}}));
});
test('a .md file read from disk goes to PDF and Word the way the editor shows it, and stays as it was',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-export-mode-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const file=path.join(root,'post.md');await fs.mkdir(path.join(root,'img'));await fs.writeFile(path.join(root,'img/a.png'),Buffer.from(png,'base64'));await fs.writeFile(file,front+note);
 const doc=await readMode(file,await fs.readFile(file,'utf8')),before=structuredClone({text:doc.text,path:doc.path});
 plainPage(printHtml(doc));plainWord(await word(t,doc));
 assert.deepEqual({text:doc.text,path:doc.path},before);assert.equal(await fs.readFile(file,'utf8'),front+note);
});
test('Word gets a .md file with a byte order mark and CRLF without its properties, from both writers',async t=>{
 const text='\ufeff'+(front+note).replaceAll('\n','\r\n'),doc={path:'C:/synthetic/post.md',text};plainWord(await word(t,doc));
 plainWord(zip.unpack(await exportWord({...doc,assets:{},meta:{}},{'img/a.png':{data:Buffer.from(png,'base64'),width:1,height:1,type:'png'}})));
});
test('a very long paragraph of a .md file keeps its note-only marks in Word too',async t=>{
 const text='a == b == c ^[d] [x]{color=red} '.repeat(2000).trim(),files=await word(t,{path:'C:/synthetic/long.md',text});
 assert.equal(lines(files).join(''),text);
});
test('only the first block is properties: a rule and a second block stay',async t=>{
 const text=front+'---\nkey: value\n---\n\nBody',html=printHtml({path:'a.md',text,assets:{},meta:{}});
 assert.match(page(html),/^\s*<hr>/);assert.match(words(html),/key: value/);assert.doesNotMatch(words(html),/My post/);assert.deepEqual(lines(await word(t,{path:'a.md',text})),['key: value','Body']);
 assert.match(page(printHtml({path:'a.md',text:'---\n\nNot properties',assets:{},meta:{}})),/^\s*<hr>/);
});
test('a note keeps its own formatting in PDF and Word',async t=>{
 const own=note.replace(/```timeline[^]*?```\n\n/,'').replace('Fact^[aside]\n\n','');
 for(const file of ['C:/synthetic/a.nm',null,undefined]){
  const html=printHtml({path:file,text:own,assets:{'img/a.png':png},meta:{}});assert.match(page(html),/<mark/);assert.match(page(html),/nm-color-red/);assert.match(page(html),/notemind-page-break/);assert.doesNotMatch(words(html),/\\newpage/);assert.match(page(printHtml({path:file,text:note,assets:{},meta:{}})),/<svg|image\/svg/);
  const files=await word(t,{path:file,text:own}),xml=files['word/document.xml'].toString();assert.match(xml,/w:highlight/);assert.match(xml,/w:type="page"/);assert.match(xml,/<w:drawing>/);
 }
});
