const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto'),{DOMParser}=require('@xmldom/xmldom');
const {wordStreamPackage}=require('../src/word/word-stream-package.cjs'),{writeZipFile}=require('../src/archive/zip-stream.cjs'),zip=require('../src/archive/zip.cjs'),{importWord,exportWord}=require('../src/main/documents.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64'),hash=createHash('sha256').update(png).digest('hex');
async function build(t,doc,options={},images={}){const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-word-xml-test-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const packet=await wordStreamPackage(doc,images,options,{spoolRoot:root}),file=path.join(root,'streamed.docx');try{await writeZipFile(packet.entries.map(entry=>entry.image?{name:entry.name,data:png,store:true}:entry),{file,expected:null})}finally{await packet.release()}return{root,file,files:zip.unpack(await fs.readFile(file))};}
test('native XML package preserves structured text, source pictures and independent reader semantics',async t=>{const text='# Heading\n\n**Bold** *italic* ~~strike~~ ==marked== <u>underlined</u> `code`\n\n[Link](https://example.com?a=1&b=2) and https://example.org\n\n0. Zero\n1. One\n\n> Outer\n>\n>> Inner\n>\n> Outer again\n\n- [x] Done\n- [ ] Open\n\n| Name | Value |\n| :--- | ---: |\n| A | **B**<br>C |\n\n```js\nconsole.log("hello");\n```\n\n---\n\n![A & B](assets/a.png)',doc={text,assets:{},title:'Native XML'},images={'assets/a.png':{width:20,height:10,type:'png',contentHash:hash}},h=await build(t,doc,{},images),xml=h.files['word/document.xml'].toString();for(const [name,bytes]of Object.entries(h.files).filter(([name])=>/\.xml$|\.rels$/.test(name))){const errors=[];new DOMParser({onError:(level,message)=>{if(level!=='warning')errors.push(message)}}).parseFromString(bytes.toString(),'text/xml');assert.deepEqual(errors,[],name+' is independently well-formed XML')}const read=await importWord(await fs.readFile(h.file));for(const word of['Heading','Bold','italic','Zero','One','Outer again','Done','Open','Name','Value','console.log'])assert.ok(read.text.includes(word),word);assert.equal(Object.keys(read.assets).length,1);assert.deepEqual(Buffer.from(Object.values(read.assets)[0],'base64'),png);assert.match(xml,/<w14:checked w14:val="1"/);assert.match(xml,/<w:highlight w:val="yellow"/);assert.match(xml,/<w:u w:val="single"/);assert.match(xml,/<w:jc w:val="right"/);assert.match(h.files['word/numbering.xml'].toString(),/<w:start w:val="0"/);assert.match(xml,/cx="190500" cy="95250"/);assert.deepEqual(await fs.readdir(h.root),['streamed.docx']);const old=await importWord(await exportWord(doc,{'assets/a.png':{data:png,width:20,height:10,type:'png'}}));assert.equal(read.text,old.text,'independent importer reads equivalent old/new feature structure')});
test('A4 tables, forward definitions, image aliases and attachment thumbnails retain layout resources',async t=>{const doc={text:'[forward][ref]\n\n![A](assets/a.png) ![B](assets/b.png)\n\n[PDF](assets/source.pdf)\n\n| A | B | C |\n| - | - | - |\n| 1 | 2 | 3 |\n\n[ref]: https://example.com',assets:{},meta:{attachments:{'assets/source.pdf':{thumbnail:'assets/a.png'}}}},info={width:30,height:20,type:'png',contentHash:hash},h=await build(t,doc,{pageSize:'A4'},{'assets/a.png':info,'assets/b.png':info});assert.equal(Object.keys(h.files).filter(name=>name.startsWith('word/media/')).length,1);assert.match(h.files['word/document.xml'].toString(),/w:gridCol w:w="3249"/);assert.match(h.files['word/_rels/document.xml.rels'].toString(),/https:\/\/example.com/);const read=await importWord(await fs.readFile(h.file));assert.match(read.text,/forward/);assert.match(read.text,/PDF/)});
test('page breaks export as page-break runs in both Word paths and force PDF pagination',async t=>{const doc={text:'First page\n\n\\newpage\n\nSecond page',assets:{}},h=await build(t,doc),xml=h.files['word/document.xml'].toString(),legacy=zip.unpack(await exportWord(doc))['word/document.xml'].toString(),html=require('../src/main/documents.cjs').printHtml(doc);assert.match(xml,/<w:br w:type="page"\/>/);assert.match(legacy,/<w:br w:type="page"\/>/);assert.match(html,/data-page-break/);assert.match(html,/break-before:page/)});
test('both Word writers keep headings with content and fit tall scans and thumbnails on the selected paper',async t=>{
 const doc={
  text:'### Details\n\n![Tall scan](assets/scan.png)\n\n\\newpage\n\n###### Appendix\n\n[Source](assets/source.pdf)\n\n![Small](assets/small.png)',
  assets:{},meta:{imageWidths:{'assets/scan.png':540,'assets/small.png':96},attachments:{'assets/source.pdf':{thumbnail:'assets/scan.png'}}}
 };
 const scan={width:600,height:3600,type:'png',data:png,contentHash:hash};
 const images={'assets/scan.png':scan,'assets/small.png':{...scan,width:400,height:200}};
 const heights=[];
 for(const pageSize of ['Letter','A4']){
  const streamed=(await build(t,doc,{pageSize},images)).files;
  const buffered=zip.unpack(await exportWord(doc,images,{pageSize}));
  const read=files=>new DOMParser().parseFromString(files['word/document.xml'].toString(),'text/xml');
  const dimensions=[];
  for(const xml of [read(streamed),read(buffered)]){
   assert.equal(Array.from(xml.getElementsByTagName('w:br')).filter(node=>node.getAttribute('w:type')==='page').length,1);
   const headings=Array.from(xml.getElementsByTagName('w:pStyle')).filter(node=>node.getAttribute('w:val').startsWith('Heading'));
   assert.equal(headings.length,2);
   for(const heading of headings){
    for(const tag of ['w:keepNext','w:keepLines'])assert.equal(heading.parentNode.getElementsByTagName(tag).length,1);
   }
   const extents=tag=>Array.from(xml.getElementsByTagName(tag),node=>[Number(node.getAttribute('cx')),Number(node.getAttribute('cy'))]);
   const sizes=extents('wp:extent');
   assert.deepEqual(sizes,extents('a:ext'));
   assert.equal(sizes.length,3);
   for(const [cx,cy] of sizes.slice(0,2)){
    assert.ok(cx>0&&cy>0&&cy<(pageSize==='A4'?16838-2160:15840-2160)*635);
    assert.ok(Math.abs(cx*6-cy)<=3,'keep the scan aspect ratio');
   }
   assert.deepEqual(sizes[2],[96*9525,48*9525],'keep a smaller authored width');
   dimensions.push(sizes);
  }
  assert.deepEqual(dimensions[0],dimensions[1]);
  heights.push(dimensions[0][0][1]);
 }
 assert.ok(heights[0]<heights[1],'A4 has more vertical room than Letter');
});
test('cancelled XML generation reclaims owned spools before any output publication',async t=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-word-xml-cancel-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));let calls=0;await assert.rejects(wordStreamPackage({text:'- text\n'.repeat(12000),assets:{}},{},{},{spoolRoot:root,check:()=>{if(++calls>10)throw Object.assign(Error('cancelled'),{name:'AbortError'})}}),{name:'AbortError'});assert.deepEqual(await fs.readdir(root),[])});
test('real archive worker chooses bounded XML above the compatibility threshold and preserves its exact receipt',async t=>{const {ArchiveCodec}=require('../src/archive/archive-codec.cjs'),codec=new ArchiveCodec({idleMs:1}),root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-word-xml-worker-'));t.after(async()=>{await codec.dispose();await fs.rm(root,{recursive:true,force:true})});const text='Original Unicode 🔵 text '.repeat(13000),file=path.join(root,'worker.docx'),receipt=await codec.exportWordFile({text,assets:{}},{},{},{file,spoolRoot:root,expected:null});assert.equal(receipt.committed,true);const files=zip.unpack(await fs.readFile(file));assert.ok(files['word/document.xml'].toString().includes('Original Unicode 🔵 text'));assert.equal(receipt.revision.sha256,createHash('sha256').update(await fs.readFile(file)).digest('hex'));assert.deepEqual(await fs.readdir(root),['worker.docx']);});
