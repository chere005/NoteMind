const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const domino=require('@mixmark-io/domino');
const page=domino.createDocument('<body></body>');globalThis.document=page;
const R=require('../src/document/document-renderer.cjs'),M=R.markdownMode,{corpus}=require('./markdown-mode-corpus.cjs');
const files=require('../src/archive/markdown-files.cjs'),nm=require('../src/archive/nm-document.cjs');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==','base64');
const show=(text,assets={})=>{const {html,model}=M.render(text,{assets}),root=page.createElement('div');root.innerHTML=html;return {root,model,html};};
const save=({root,model})=>M.serialize(root,model);
const first=(root,selector)=>root.querySelector(selector);

test('every file of the corpus round-trips byte for byte when nothing is edited',()=>{
 for(const [name,text] of Object.entries(corpus)){const view=show(text);assert.equal(save(view),text,name);}
});
test('decoration added after the page is drawn is never an edit: the baseline is taken from the decorated page',()=>{
 const text='```js\nlet  x=1 ;\n```\n\nPlain\n',view=show(text);
 const code=view.root.querySelector('pre');code.innerHTML='<code class="language-js"><span class="hl">let</span>  x=1 ;\n</code><button data-editor-control="code-language">JS</button>';
 M.baseline(view.root,view.model);assert.equal(save(view),text);
});
test('an edit rewrites only its own block; front matter, gaps, definitions, BOM and CRLF stay',()=>{
 const text=corpus['front matter, CRLF and BOM']+'\r\n[ref]: http://x.y\r\n\r\nLast paragraph\r\n',view=show(text);
 first(view.root,'h1').textContent='Changed';
 const out=save(view);
 assert.equal(out,text.replace('# Title  ','# Changed'));
 assert.ok(out.startsWith('\ufeff---\r\n')&&out.includes('# comment\r\nnotemind-id: abc\r\n---\r\n'));
});
test('editing a paragraph keeps the other blocks exactly, including old attributes shown as text',()=>{
 const text=corpus['old NoteMind attributes'],view=show(text);
 assert.match(view.html,/\{width=320\}/);assert.match(view.html,/\{\.drawing ink=0d3f/);assert.ok(!view.html.includes('graphics-pane'));assert.ok(!view.html.includes('data-attachment'));
 const last=Array.from(view.root.querySelectorAll('p')).at(-1);last.textContent='Replaced';
 const out=save(view);assert.equal(out,text.slice(0,text.indexOf('Use '))+'Replaced\n');
});
test('inserted and deleted blocks leave the rest alone and keep definitions of deleted blocks',()=>{
 const text='First\n\n[1]: http://x.y\n\nSecond\n\nThird\n',view=show(text);
 view.root.querySelector('p[data-md-block="1"]').remove();
 const added=page.createElement('p');added.textContent='Inserted';view.root.insertBefore(added,view.root.querySelector('p[data-md-block="2"]'));
 assert.equal(save(view),'First\n\nInserted\n\n[1]: http://x.y\n\nThird\n');
 const empty=show('');const p=page.createElement('p');p.textContent='New text';empty.root.appendChild(p);assert.equal(save(empty),'New text');
 const crlf=show('A\r\n\r\nB\r\n');const q=page.createElement('p');q.textContent='C';crlf.root.appendChild(q);assert.equal(save(crlf),'A\r\n\r\nB\r\n\r\nC\r\n');
});
test('definitions at the end of the file stay on their own line after the last block changes',()=>{
 for(const eol of ['\n','\r\n'])for(const parts of [['h2'],['p','h2']]){
  const text=['See [site][x].','','one','','[x]: https://a.b/',''].join(eol),view=show(text),last=view.root.querySelector('p[data-md-block="1"]');
  for(const tag of parts){const el=page.createElement(tag);el.textContent=tag;view.root.insertBefore(el,last);}last.remove();
  assert.equal(save(view),['See [site][x].',...parts.map(tag=>(tag==='h2'?'## ':'')+tag),'[x]: https://a.b/'].join(eol+eol)+eol);
 }
});
test('front matter is a metadata block that is editable as text and never interpreted',()=>{
 const text='---\ntags: [a]\npinned: true\n---\n\nBody\n',view=show(text);
 const meta=view.root.querySelector('[data-md-front]');assert.ok(meta);assert.equal(meta.textContent,'---\ntags: [a]\npinned: true\n---');
 meta.textContent='---\ntitle: New\n---';assert.equal(save(view),'---\ntitle: New\n---\n\nBody\n');
});
test('Markdown mode shows NoteMind constructs the way a standard renderer does',()=>{
 const text='==x== ^[note] \\newpage {width=3}\n\n```timeline\n2024 | Start\n```\n\n<u>u</u> and <br>\n\n- [x] done\n\n> [!TIP]\n> hi\n\nFootnote[^a].\n\n[^a]: Text\n';
 const {html}=M.render(text,{});
 assert.ok(html.includes('==x== ^[note] \\newpage {width=3}'));assert.ok(!html.includes('<mark'));assert.ok(!html.includes('notemind-graphic'));assert.ok(html.includes('language-timeline'));
 assert.ok(html.includes('<u>u</u>'));assert.ok(html.includes('type="checkbox"'));assert.ok(html.includes('data-callout="TIP"'));assert.ok(html.includes('class="footnotes"'));
 const note=R.render('==x== ^[note]');assert.ok(note.includes('<mark>x</mark>'));assert.ok(note.includes('notemind-footnote-ref'));
});
test('GFM footnotes are in the base dialect: a note renders them, a reference without a definition stays text',()=>{
 const html=R.render('Alpha[^b] beta[^a] gamma[^b] ghost[^zz].\n\n[^a]: Second one\n[^b]: First one\n    more\n');
 assert.match(html,/<a href="#fn1" id="fnref1">\[1\]<\/a>/);assert.match(html,/id="fnref1:1"/);assert.match(html,/<a href="#fn2" id="fnref2">\[2\]<\/a>/);assert.ok(html.includes('[^zz]'));
 assert.ok(html.indexOf('First one')<html.indexOf('Second one'));assert.ok(html.endsWith('</section>\n'));
 const root=page.createElement('div');root.innerHTML=html;assert.ok(R.toMarkdown(root.innerHTML).startsWith('Alpha[^b] beta[^a] gamma[^b] ghost'));
});
test('the source view keeps bytes outside the edit: CRLF, BOM and trailing spaces',()=>{
 const text='\ufeffone  \r\ntwo\r\n\r\nthree\n',view=M.viewOf(text);assert.equal(view,'one  \ntwo\n\nthree\n');
 assert.equal(M.fromView(text,view),text);
 assert.equal(M.fromView(text,view.replace('two','TWO!')),'\ufeffone  \r\nTWO!\r\n\r\nthree\n');
 assert.equal(M.fromView(text,view+'four\n'),text+'four\r\n');
 assert.equal(M.fromView(text,view.replace('two\n\n','two\n\nnew\n\n')),'\ufeffone  \r\ntwo\r\n\r\nnew\r\n\r\nthree\n');
});
async function folder(t){const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'notemind-md-mode-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;}
test('opening reads only the pictures; saving writes only the text and new pictures into <name>.assets',async t=>{
 const root=await folder(t),file=path.join(root,'Note.md'),other=path.join(root,'pics');await fs.mkdir(other);await fs.writeFile(path.join(other,'a b.png'),PNG);
 const text='\ufeff# T\r\n\r\n![x](pics/a%20b.png){width=9} [d](doc.pdf)\r\n';await fs.writeFile(file,text);await fs.writeFile(path.join(root,'doc.pdf'),'%PDF');
 const doc=await files.readMode(file,(await fs.readFile(file)).toString('utf8'));
 assert.equal(doc.text,text);assert.deepEqual(Object.keys(doc.assets),['pics/a%20b.png']);assert.equal(doc.assets['pics/a%20b.png'],PNG.toString('base64'));assert.equal(doc.id,undefined);
 // an existing picture is untouched; a pasted one goes to Note.assets/ and only its link is rewritten
 const pasted={...doc,text:doc.text+'\r\n![new](assets/picture-1.png)\r\n',assets:{...doc.assets,'assets/picture-1.png':PNG.toString('base64')}};
 const prepared=await files.prepareMode(pasted,file);
 const link=/\!\[new\]\((Note\.assets\/[^)]+\.png)\)/.exec(prepared.text);assert.ok(link,prepared.text);assert.ok(prepared.text.startsWith('\ufeff# T\r\n\r\n![x](pics/a%20b.png){width=9}'));
 assert.deepEqual(await fs.readFile(path.join(root,link[1])),PNG);
 assert.deepEqual((await fs.readdir(root)).sort(),['Note.assets','Note.md','doc.pdf','pics']);
 assert.deepEqual(await fs.readdir(path.join(root,'Note.assets')),[path.basename(link[1])]);
 await fs.writeFile(file,files.modeBytes(prepared));assert.equal((await fs.readFile(file,'utf8')),prepared.text);
});
test('a version 1 companion is left untouched, not read as metadata, and is noticed once for conversion',async t=>{
 const root=await folder(t),file=path.join(root,'Old.md'),companion=path.join(root,'Old.assets');await fs.mkdir(companion);
 await fs.writeFile(path.join(companion,'notemind.json'),JSON.stringify({id:'old-id',title:'Old',meta:{tags:['t'],pinned:true}}));await fs.writeFile(path.join(companion,'sketch.svg'),'<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>');await fs.writeFile(path.join(companion,'sketch.svg.json'),'{"x":1}');
 const text='---\ntags: [t]\nnotemind-id: old-id\n---\n\n![Drawing](Old.assets/sketch.svg){.drawing strokes=Old.assets/sketch.svg.json}\n';await fs.writeFile(file,text);
 const before=await fs.readdir(companion);
 const doc=await files.readMode(file,text);
 assert.equal(doc.text,text);assert.equal(doc.id,undefined);assert.equal(doc.meta,undefined);assert.deepEqual(Object.keys(doc.assets),['Old.assets/sketch.svg']);
 assert.equal(await files.legacyCompanion(file),true);assert.equal(await files.legacyCompanion(path.join(root,'None.md')),false);
 assert.deepEqual(await fs.readdir(companion),before);
});
test('Convert to NoteMind note writes a .nm with pictures in img/ and live extensions and leaves the .md and its folder alone',async t=>{
 const root=await folder(t),file=path.join(root,'Plain.md'),target=path.join(root,'Plain.nm');
 const text='---\ntags: [a]\n---\n\n# Plain\n\n![p](pics/p.png){width=64}\n\nSee [other](other.md).\n';
 await fs.mkdir(path.join(root,'pics'));await fs.writeFile(path.join(root,'pics','p.png'),PNG);await fs.writeFile(path.join(root,'other.md'),'# other');await fs.writeFile(file,text);
 const snapshot=async()=>JSON.stringify([(await fs.readdir(root,{recursive:true})).sort(),(await fs.readFile(file,'utf8'))]);const before=await snapshot();
 const doc=await files.noteFromMarkdown(file);
 await nm.write(doc,target,{workRoot:path.join(root,'.work')});
 assert.equal(await nm.kind(target),'v2');
 const note=await nm.read(target,{assets:'inline'});
 assert.deepEqual(note.meta.tags,['a']);assert.equal(note.meta.imageWidths[Object.keys(note.meta.imageWidths)[0]],64);assert.ok(Object.keys(note.assets).some(name=>/png$/.test(name)));assert.ok(note.text.includes('[other](other.md)'));
 const zip=require('../src/archive/nm-zip.cjs'),archive=await zip.openArchive(target);try{const names=archive.entries.map(e=>e.name);assert.ok(names.includes('img/pics/p.png')||names.some(n=>/^img\/.*\.png$/.test(n)),names.join());assert.ok(!names.some(n=>n.includes('other.md')));}finally{await archive.close();}
 const after=JSON.parse(await snapshot()),was=JSON.parse(before);assert.equal(after[1],was[1]);assert.deepEqual(after[0].filter(n=>!/^Plain\.nm$|^\.work/.test(n)),was[0]);
});
test('moving or duplicating a Markdown file moves its bytes and its <name>.assets folder, nothing else is written',async t=>{
 const root=await folder(t),from=path.join(root,'A.md'),companion=path.join(root,'A.assets');await fs.mkdir(companion);await fs.writeFile(path.join(companion,'p.png'),PNG);
 const text='\ufeff# A\r\n\r\n![p](A.assets/p.png)  \r\n';await fs.writeFile(from,text);
 const actions=require('../src/main/file-actions.cjs')(path.join(root,'history'),file=>fs.unlink(file));
 await actions.duplicate(from,path.join(root,'B.md'));
 assert.equal(await fs.readFile(path.join(root,'B.md'),'utf8'),text.replace('A.assets/','B.assets/'));assert.deepEqual(await fs.readFile(path.join(root,'B.assets','p.png')),PNG);assert.equal(await fs.readFile(from,'utf8'),text);
 await actions.rename(path.join(root,'B.md'),path.join(root,'C.md'));
 assert.equal(await fs.readFile(path.join(root,'C.md'),'utf8'),text.replace('A.assets/','C.assets/'));await assert.rejects(fs.access(path.join(root,'B.assets')));
 assert.ok(!(await fs.readdir(root,{recursive:true})).some(n=>/notemind\.json|\.svg\.json/.test(n)));
});
