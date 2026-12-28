'use strict';
// What a Word or PDF file holds and an import does not take in is named in the result. The file itself is never changed.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),{readFileSync}=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),D=require('docx'),lib=require('pdf-lib');
const zip=require('../src/archive/zip.cjs'),{importWordFile}=require('../src/word/word-import-file.cjs');
const words=text=>new D.Paragraph({children:[new D.TextRun(text)]}),folder=async t=>{const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-import-left-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));return root;};
test('Word: headers, footers, comments, embedded files, charts and diagrams are named, and the file stays as it was',async t=>{
 const root=await folder(t),file=path.join(root,'Report.docx'),plain=await D.Packer.toBuffer(new D.Document({
  comments:{children:[{id:0,author:'A',children:[words('Check this')]},{id:1,author:'B',children:[words('And this')]}]},
  sections:[{headers:{default:new D.Header({children:[words('Confidential & draft')]})},footers:{default:new D.Footer({children:[new D.Paragraph({children:[new D.TextRun('Archive 12 / '),new D.TextRun({children:[D.PageNumber.CURRENT]})]})]})},
   children:[new D.Paragraph({children:[new D.CommentRangeStart(0),new D.TextRun('Body text'),new D.CommentRangeEnd(0),new D.TextRun({children:[new D.CommentReference(0)]})]})]}]}));
 const files=zip.unpack(plain);files['word/embeddings/Budget.xlsx']=Buffer.from('sheet');files['word/charts/chart1.xml']=Buffer.from('<c:chartSpace/>');files['word/diagrams/data1.xml']=Buffer.from('<dgm:dataModel/>');await fs.writeFile(file,zip.pack(files));
 // The reader for documents above 4 MiB refuses a text with comments in it, with a message: it gets the same file without them.
 const large=path.join(root,'Large.docx');files['word/document.xml']=Buffer.from(files['word/document.xml'].toString().replace(/<w:comment[^>]*\/>/g,''));await fs.writeFile(large,zip.pack(files));
 const before=await fs.readFile(file);
 for(const streamXml of [false,true]){
  const {text,warnings}=await importWordFile(streamXml?large:file,{streamXml}),said=warnings.join('\n');assert.match(text,/Body text/);
  assert.match(said,/Page headers: “Confidential & draft”/);assert.match(said,/Page footers: “Archive 12 \/”/);assert.match(said,/2 comments/);assert.match(said,/Embedded files: Budget\.xlsx/);assert.match(said,/1 chart/);assert.match(said,/1 diagram/);
 }
 assert.deepEqual(await fs.readFile(file),before);
});
test('Word: a file with page numbers only, and one NoteMind wrote itself, import without a word',async t=>{
 const root=await folder(t),file=path.join(root,'Numbers.docx');
 await fs.writeFile(file,await D.Packer.toBuffer(new D.Document({sections:[{footers:{default:new D.Footer({children:[new D.Paragraph({children:[new D.TextRun({children:[D.PageNumber.CURRENT,' / ',D.PageNumber.TOTAL_PAGES]})]})]})},children:[words('Body')]}]})));
 assert.deepEqual((await importWordFile(file,{})).warnings,[]);
 const own=path.join(root,'Own.docx');await fs.writeFile(own,await require('../src/main/documents.cjs').exportWord({title:'Own',text:'# Own\n\nText[^1]\n\n[^1]: Note.',assets:{}}));assert.deepEqual((await importWordFile(own,{})).warnings,[]);
});
// A PDF with everything the pages' pictures and text do not carry.
async function pdf(){
 const doc=await lib.PDFDocument.create(),{context}=doc,first=doc.addPage([300,400]),second=doc.addPage([300,400]);first.drawText('First page',{x:20,y:300});second.drawText('Second page',{x:20,y:300});
 await doc.attach(Buffer.from('a,b'),'figures.csv',{mimeType:'text/csv'});
 const note=(page,entries)=>page.node.addAnnot(context.register(context.obj({Type:'Annot',Rect:[20,20,80,40],...entries})));
 note(first,{Subtype:'Highlight',QuadPoints:[20,40,80,40,20,20,80,20],Contents:lib.PDFString.of('Check this sum')});note(second,{Subtype:'Underline',QuadPoints:[20,40,80,40,20,20,80,20]});
 note(second,{Subtype:'Link',A:{Type:'Action',S:'URI',URI:lib.PDFString.of('https://example.com')}});
 const field=doc.getForm().createTextField('name');field.setText('Ann');field.addToPage(first,{x:20,y:200,width:100,height:20});
 return Buffer.from(await doc.save());
}
async function extras(bytes,only){const {extrasOf}=await import('../src/pdf/pdf-extras.mjs'),pdfjs=await import('pdfjs-dist/legacy/build/pdf.mjs'),task=pdfjs.getDocument({data:new Uint8Array(bytes),verbosity:0});try{return await extrasOf(await task.promise,only);}finally{await task.destroy();}}
test('PDF: embedded files, comments, filled fields and links are found, on all pages or the chosen ones',async()=>{
 const bytes=await pdf();assert.deepEqual(await extras(bytes),{files:['figures.csv'],outline:0,links:1,marks:2,comments:1,fields:1});assert.deepEqual(await extras(bytes,[2]),{files:['figures.csv'],outline:0,links:1,marks:1,comments:0,fields:0});
 const empty=await lib.PDFDocument.create();empty.addPage();assert.deepEqual(await extras(await empty.save()),{files:[],outline:0,links:0,marks:0,comments:0,fields:0});
});
test('PDF: the result names what the chosen kind of import leaves out',()=>{
 const source=readFileSync(require.resolve('../src/document/document-io.cjs'),'utf8'),code=/function pdfLeftOut\([^]*?\n}\n/.exec(source);assert.ok(code,'the import says what it leaves out');
 const say=vm.runInNewContext('('+code[0]+')',{require:name=>require(path.join(__dirname,'../src/document',name))}),found={files:['figures.csv'],outline:2,links:1,marks:2,comments:1,fields:1},lines=(...args)=>Array.from(say(...args));
 assert.deepEqual(lines(found,'text'),['Files in the PDF: figures.csv','2 marks on the pages, with 1 comment','1 filled form field','Links and outline: 1 link and the outline']);
 assert.deepEqual(lines(found,'images'),['Files in the PDF: figures.csv','The text of 1 comment','Links and outline: 1 link and the outline'],'the pictures show the marks and the fields');
 assert.deepEqual(lines({files:[],outline:0,links:0,marks:1,comments:0,fields:0},'both'),[]);assert.match(lines({error:'Broken'},'both')[0],/could not be checked for comments and embedded files/);
});
// The listener that opens a converted document, and File > Import, both report.
test('an import that left something out stays on the screen until it is read; styles only pass by in the status line',()=>{
 const source=readFileSync(require.resolve('../src/renderer/renderer.js'),'utf8'),start=source.indexOf('const importStyles='),end=source.indexOf("\nwindow.addEventListener('notemind-imported'");assert.ok(start>0&&end>start,'the report');
 const dialogs=[],status={},report=vm.runInNewContext(source.slice(start,end)+';reportImport',{$:()=>status,escapeHtml:text=>text.replace(/</g,'&lt;'),window:{NoteMindNotes:{dialog:(title,body)=>dialogs.push([title,body])}}});
 report({warnings:['Unrecognised paragraph style: \'X\' (Style ID: X)','Links and outline: 1 link'],sourcePath:'/x/Report.docx',assets:{'assets/word-image-1.png':'A'}});assert.equal(dialogs.length,0);assert.match(status.textContent,/Links and outline: 1 link; Pictures have their own size/);
 report({warnings:['2 comments','Embedded files: <a>.xlsx']});assert.equal(dialogs.length,1);assert.match(dialogs[0][1],/<li>2 comments<\/li><li>Embedded files: &lt;a>\.xlsx<\/li>/);report({warnings:[]});assert.equal(status.textContent,'Imported');
 assert.match(source,/notemind-imported',e=>action\(async\(\)=>\{await addTab\(\{\.\.\.e\.detail,imported:true\}\);markDirty\(\);reportImport\(e\.detail\);/);
});
test('the text of a header is read in one pass, whatever the file holds',()=>{
 const {writtenText}=require('../src/word/word-left-out.cjs');
 assert.equal(writtenText('<w:p><w:r><w:t xml:space="preserve">Plan &amp; use</w:t></w:r><w:tab/><w:fldSimple w:instr=" PAGE "><w:r><w:t>7</w:t></w:r></w:fldSimple><w:r><w:t>end</w:t></w:r></w:p><w:p><w:fldChar w:fldCharType="begin"/><w:instrText>DATE</w:instrText><w:fldChar w:fldCharType="separate"/><w:t>May</w:t><w:fldChar w:fldCharType="end"/><w:fldSimple w:instr="x"/><w:t>Last</w:t></w:p>'),'Plan & use end Last');
 for(const part of ['<w:fldSimple w:instr="x">','<w:fldSimple ','<w:fldChar ','<w:t','<w:tab ','<w:t>a','<'.padEnd(9,'w')]){const xml=part.repeat(Math.ceil(4e5/part.length)),from=process.cpuUsage();writtenText(xml);const {user}=process.cpuUsage(from);assert.ok(user<5e5,JSON.stringify(part)+' took '+Math.round(user/1000)+' ms');}
});
