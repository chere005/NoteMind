// What the Word export shows where a page has callouts, checkboxes, empty items, damaged pictures or unused footnotes, and how a long export opens again.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),zlib=require('node:zlib'),{DOMParser}=require('@xmldom/xmldom');
const {ArchiveCodec}=require('../src/archive/archive-codec.cjs'),{exportWordWithMedia}=require('../src/word/word-export-media.cjs'),{importWordFile}=require('../src/word/word-import-file.cjs'),{streamMarkdown}=require('../src/word/word-markdown.cjs'),{exportWord}=require('../src/main/documents.cjs'),{md,render}=require('../src/document/document-renderer.cjs'),zip=require('../src/archive/zip.cjs');
async function exported(t,text,assets={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-review-word-')),storage=new ArchiveCodec({idleMs:1}),file=path.join(root,'Note.docx');
 t.after(async()=>{await storage.dispose();await fs.rm(root,{recursive:true,force:true});});
 const receipt=await exportWordWithMedia({title:'Note',meta:{},text,assets},file,{},{storage,tempRoot:root,convertImageFile:()=>assert.fail('no conversion expected')}),bytes=await fs.readFile(file);
 return{file,bytes,files:zip.unpack(bytes),warnings:receipt.warnings||[]};
}
const all=(node,tag)=>Array.from(node.getElementsByTagName(tag));
// Every paragraph as [text, "kind of list/level" or null]; the kind is the numbering's own first format.
function paragraphs(files){
 const parse=name=>new DOMParser().parseFromString(files[name].toString(),'text/xml'),numbering=parse('word/numbering.xml'),formats=new Map(all(numbering,'w:abstractNum').map(node=>[node.getAttribute('w:abstractNumId'),all(node,'w:numFmt')[0].getAttribute('w:val')])),kinds=new Map(all(numbering,'w:num').map(node=>[node.getAttribute('w:numId'),formats.get(all(node,'w:abstractNumId')[0].getAttribute('w:val'))]));
 return all(parse('word/document.xml'),'w:p').map(p=>[all(p,'w:t').map(n=>n.textContent).join(''),all(p,'w:numPr').length?kinds.get(all(p,'w:numId')[0].getAttribute('w:val'))+'/'+all(p,'w:ilvl')[0].getAttribute('w:val'):null]);
}
const tokens=source=>{const read=token=>(token.children||[]).map(child=>[child.type,child.content,child.meta]),streamed=[];streamMarkdown(source,token=>{if(token.type==='inline')streamed.push(read(token));});return{streamed,page:md.parse(source,{}).filter(token=>token.type==='inline').map(read)};};
test('callouts and checkboxes in Word are the ones the page shows',()=>{
 for(const source of ['> [!WARNING]\n> Text','> [!NOTE] Same line','> ### [!NOTE] Head','> - [!NOTE] in a list','> > [!TIP] inner','> plain\n>\n> [!NOTE] late','- [ ]','- [x]\n- [ ] \n- [X] Done','- [x] done\n\n  [x]: # (comment)','- [x] done\n\n[x]: https://example.com/x','1. [ ] first\n\n   [ ] second','- > [ ] quoted','- [ ]text','- [x](https://example.com) link']){const {streamed,page}=tokens(source);assert.deepEqual(streamed,page,source);}
 assert.equal(tokens('- [ ]').streamed[0][0][0],'task_check');assert.equal(tokens('- [x] done\n\n  [x]: # (comment)').streamed[0][0][0],'task_check');
});
const list='1. One\n2.\n3. ```\n   code\n   ```\n4. Four\n5. | a |\n   | --- |\n   | b |\n6. - Inner\n7. ---\n8. Eight',marked=(rows,ordered)=>rows.filter(([,number])=>number&&number.startsWith(ordered)&&number.endsWith('/0')).map(([words])=>words);
test('an item that is empty or starts with a code block, table, line or list still counts',async t=>{
 const streamed=paragraphs((await exported(t,list)).files),buffered=paragraphs(zip.unpack(await exportWord({text:list,assets:{}})));
 for(const [name,rows]of [['streamed',streamed],['buffered',buffered]]){assert.deepEqual(marked(rows,'decimal'),['One','','','Four','','','','Eight'],name);assert.deepEqual(rows.filter(([words])=>words==='Inner').map(([,number])=>number),['bullet/1'],name);}
});
// A PNG with real picture data, to be damaged in different places.
function png(size=60){
 const chunk=(type,data)=>{const b=Buffer.alloc(12+data.length);b.writeUInt32BE(data.length,0);b.write(type,4,'latin1');data.copy(b,8);b.writeUInt32BE(zlib.crc32(b.subarray(4,8+data.length)),8+data.length);return b;},head=Buffer.alloc(13),raw=Buffer.alloc((size*3+1)*size);
 head.writeUInt32BE(size,0);head.writeUInt32BE(size,4);head[8]=8;head[9]=2;for(let i=0;i<raw.length;i++)raw[i]=i%(size*3+1)?i*7919%251:0;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',head),chunk('IDAT',zlib.deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
test('pictures are packed so that LibreOffice opens the document',async t=>{
 const picture=png(),{bytes,files}=await exported(t,'![dot](img/a.png)',{'img/a.png':picture.toString('base64')}),name=Object.keys(files).find(name=>name.startsWith('word/media/'));
 assert.ok(files[name].equals(picture),'the picture itself is unchanged');
 // It refuses a stored entry (method 0) whose size only follows behind the data (flag bit 3).
 let entries=0;for(let at=bytes.indexOf('PK\x01\x02','latin1');at>=0;at=bytes.indexOf('PK\x01\x02',at+4,'latin1')){entries++;assert.ok(bytes.readUInt16LE(at+10)!==0||!(bytes.readUInt16LE(at+8)&8),'entry '+bytes.toString('utf8',at+46,at+46+bytes.readUInt16LE(at+28)));}
 assert.equal(entries,Object.keys(files).length);
});
test('a damaged picture is named, and one without picture data leaves its description',async t=>{
 const good=png(),flipped=Buffer.from(good);flipped[good.length>>1]^=1;
 const jpeg=Buffer.concat([Buffer.from('ffd8ffe000104a46494600010100000100010000ffc0000b080010001001011100ffda0008010100003f00','hex'),Buffer.alloc(400,0x55),Buffer.from('ffd9','hex')]);
 const pictures={'good.png':good,'half.png':good.subarray(0,good.length>>1),'flipped.png':flipped,'head.png':good.subarray(0,40),'good.jpg':jpeg,'half.jpg':jpeg.subarray(0,200)},names=Object.keys(pictures);
 const {files,warnings}=await exported(t,names.map(name=>'!['+name+'](img/'+name+')').join('\n\n'),Object.fromEntries(names.map(name=>['img/'+name,pictures[name].toString('base64')])));
 assert.deepEqual(paragraphs(files).map(([words])=>words).filter(Boolean),['head.png (img/head.png)']);
 assert.equal(warnings.length,2);assert.ok(warnings.some(value=>/^Not included as pictures/.test(value)&&value.includes('head.png (img/head.png)')));
 assert.ok(warnings.includes('Damaged pictures, which may show only in part or not at all: img/half.png; img/flipped.png; img/half.jpg.'),warnings.join('\n'));
});
test('footnotes that nothing refers to are named when the document is written',async t=>{
 const first=await exported(t,'Fact^[see also [^b] here] and[^a].\n\n[^a]: Used.\n\n[^b]: Only named inside another note.\n\n[^c]: Never named.');
 assert.deepEqual(first.warnings,['Footnotes that nothing refers to were left out: b; c.']);
 const second=await exported(t,'Fact[^a], again[^a].\n\n[^a]: See [^b].\n\n[^b]: Used by the first.');assert.deepEqual(second.warnings,[]);
});
test('a long Word export with footnotes opens again with its notes',async t=>{
 const text='Fact[^one], ^[a quick note] and the first again[^one].\n\n| Head |\n| --- |\n| cell[^two] |\n\n[^three]\\: starts a line\n\n[^one]: The **source** text.\n\n    - point\n\n    More.\n\n[^two]: See ![dot](img/a.png) and [site](https://example.com/a).\n\n[^three]: Third.',{file}=await exported(t,text,{'img/a.png':png().toString('base64')});
 // streamXml is the reader that every document above 4 MiB takes.
 const back=await importWordFile(file,{streamXml:true});
 assert.equal(back.text,'Fact[^1], [^2] and the first again[^1].\n\n| Head |\n| --- |\n| cell[^3] |\n\n[^4]\\: starts a line\n\n[^1]: The **source** text.\n\n    -   point\n\n    More.\n\n[^2]: a quick note\n\n[^3]: See ![dot](assets/word-image-1.png) and [site](https://example.com/a).\n\n[^4]: Third.');
 assert.deepEqual(back.warnings,[]);assert.deepEqual(Object.keys(back.assets),['assets/word-image-1.png']);
 assert.equal((render(back.text,{},{}).match(/class="footnote-item"/g)||[]).length,4);
});
test('a document above 4 MiB takes that reader by itself',async t=>{
 const {file,files}=await exported(t,'Fact[^1].\n\n[^1]: The source text.\n\n'+('lorem ipsum dolor sit amet '.repeat(400)+'\n\n').repeat(420));
 assert.ok(files['word/document.xml'].length>4*1024*1024);const back=await importWordFile(file,{});
 assert.ok(back.text.startsWith('Fact[^1].\n\nlorem'));assert.ok(back.text.endsWith('\n\n[^1]: The source text.'));
});
test('a footnote that is named again stays a mark when a Word export is opened again',async t=>{
 const text='See Smith[^s] and again Smith[^s] in 200[^s] years, **bold**[^t][^s].\n\n| Year |\n| --- |\n| 190[^t] |\n\n[^s]: Source, see page 12[^t].\n\n[^t]: Second.',one='[\\[1\\]](#footnote-1)',two='[\\[2\\]](#footnote-2)',{file,bytes}=await exported(t,text);
 const wanted=`See Smith${one} and again Smith${one} in 200${one} years, **bold**${two}${one}.\n\n| Year |\n| --- |\n| 190${two} |\n\n1.  Source, see page 12${two}. [↑](#footnote-ref-1)\n    \n2.  Second. [↑](#footnote-ref-2)`;
 for(const back of [await importWordFile(file,{}),await require('../src/main/documents.cjs').importWord(bytes)]){assert.equal(back.text,wanted);assert.deepEqual(back.warnings,[]);}
});
test('numbers in the footnote style of a document from another program are read as before',async t=>{
 const {file,files}=await exported(t,'Smith[^s] and Smith[^s].\n\n[^s]: Source.');
 // Without the bookmarks of this app's own export a number in that style may be anything.
 files['word/document.xml']=Buffer.from(files['word/document.xml'].toString().replaceAll('_RefNmNote','_Ref12345'));await fs.writeFile(file,zip.pack(files));
 assert.equal((await importWordFile(file,{})).text,'Smith[\\[1\\]](#footnote-1) and Smith1.\n\n1.  Source. [↑](#footnote-ref-1)');
});
// streamXml is the reader that every document above 4 MiB takes: it had the number of a note named inside another join the text before it.
test('a footnote named inside another stays a mark when a long Word export is opened again',async t=>{
 for(const [text,wanted] of [
  ['See Smith[^s] and[^t].\n\n[^s]: Source, see page 12[^t].\n\n[^t]: Second, cf. **5**[^s] and itself[^t].','See Smith[^1] and[^2].\n\n[^1]: Source, see page 12[^2].\n\n[^2]: Second, cf. **5**[^1] and itself[^2].'],
  ['| Year |\n| --- |\n| 190[^t] |\n\nSmith[^s]\n\n[^s]: Page 12[^t] and 13[^s].\n\n    More, 14[^t].\n\n[^t]: Second.','| Year |\n| --- |\n| 190[^1] |\n\nSmith[^2]\n\n[^1]: Second.\n\n[^2]: Page 12[^1] and 13[^2].\n\n    More, 14[^1].'],
  // A note that only another note names has no number in Word: its name stays as it was written.
  ['Text[^1].\n\n[^1]: See [^deep] and 7.\n[^deep]: Only from a note.','Text[^1].\n\n[^1]: See \\[deep\\] and 7.\n\n    \\[deep\\] Only from a note.'],
 ]){const {file}=await exported(t,text),back=await importWordFile(file,{streamXml:true});assert.equal(back.text,wanted);assert.deepEqual(back.warnings,[]);}
});
test('that reader leaves numbers in the footnote style of a document from another program as they are',async t=>{
 const {file,files}=await exported(t,'Smith[^s] and[^t].\n\n[^s]: Source 12[^t].\n\n[^t]: Second.');
 files['word/document.xml']=Buffer.from(files['word/document.xml'].toString().replaceAll('_RefNmNote','_Ref12345'));await fs.writeFile(file,zip.pack(files));
 assert.equal((await importWordFile(file,{streamXml:true})).text,'Smith[^1] and[^2].\n\n[^1]: Source 122.\n\n[^2]: Second.');
 // A number in that style that names no footnote of the text, in this app's own export, is text too.
 const own=await exported(t,'Smith[^s].\n\n[^s]: Source.'),notes=own.files['word/footnotes.xml'].toString().replace('Source.','Source</w:t></w:r><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:t>7</w:t></w:r><w:r><w:t>.');
 assert.notEqual(notes,own.files['word/footnotes.xml'].toString());own.files['word/footnotes.xml']=Buffer.from(notes);await fs.writeFile(own.file,zip.pack(own.files));
 assert.equal((await importWordFile(own.file,{streamXml:true})).text,'Smith[^1].\n\n[^1]: Source7.');
});
