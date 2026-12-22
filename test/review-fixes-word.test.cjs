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
