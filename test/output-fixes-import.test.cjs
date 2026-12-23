// What a pasted or imported table with merged cells, and raised or lowered digits, become in a Notepad.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),D=require('docx');
const {toMarkdown,render}=require('../src/document/document-renderer.cjs'),{importWordFile}=require('../src/word/word-import-file.cjs');
const table=rows=>'<table>'+rows.map(row=>'<tr>'+row.join('')+'</tr>').join('')+'</table>',written=rows=>toMarkdown(table(rows)).split('\n').filter((_,index)=>index!==1);
test('cells after a merged cell keep their columns',()=>{
 assert.deepEqual(written([['<th colspan="2">Name</th>','<th>Age</th>'],['<td>Ann</td>','<td>Lee</td>','<td>41</td>']]),['| Name |  | Age |','| Ann | Lee | 41 |']);
 assert.deepEqual(written([['<td rowspan="2">Fruit</td>','<td>Apple</td>','<td>3</td>'],['<td>Pear</td>','<td>5</td>']]),['| Fruit | Apple | 3 |','|  | Pear | 5 |']);
 assert.deepEqual(written([['<td rowspan="2" colspan="2">Big</td>','<td>c</td>'],['<td>f</td>'],['<td>g</td>','<td>h</td>','<td>i</td>']]),['| Big |  | c |','|  |  | f |','| g | h | i |']);
 // rowspan 0 reaches the last row.
 assert.deepEqual(written([['<td rowspan="0">All</td>','<td>1</td>'],['<td>2</td>'],['<td>3</td>']]),['| All | 1 |','|  | 2 |','|  | 3 |']);
 // A cell set to span more columns than the table has adds none, whatever the number.
 assert.deepEqual(written([['<td colspan="3">Title</td>'],['<td>a</td>']]),['| Title |','| a |']);
 assert.deepEqual(written([['<td colspan="99999" rowspan="99999">Title</td>','<td>b</td>'],['<td>c</td>']]),['| Title | b |','|  | c |']);
 // The alignment is read from the column the cells stand in.
 assert.equal(toMarkdown(table([['<th colspan="2">Name</th>','<th style="text-align:right">Age</th>'],['<td>Ann</td>','<td>Lee</td>','<td>41</td>']])).split('\n')[1],'| --- | --- | ---: |');
});
test('tables without merged cells are written as before',()=>{
 assert.deepEqual(written([['<td>a</td>','<td>b</td>'],['<td>c</td>'],['<td>d</td>','<td>e</td>','<td>f</td>']]),['| a | b |  |','| c |  |  |','| d | e | f |']);
 const own='| A | B |\n| :--- | ---: |\n| 1 | 2\\|3 |';assert.equal(toMarkdown(render(own,{},{})),own);
});
test('raised and lowered digits keep their meaning',()=>{
 assert.equal(toMarkdown('<p>10<sup>5</sup> m<sup>2</sup> H<sub>2</sub>O 10<sup>\u22123</sup> x<sup>2n</sup> a<sub>(1)</sub></p>'),'10⁵ m² H₂O 10⁻³ x²ⁿ a₍₁₎');
 // Signs alone too: chloride is Cl⁻, not Cl-.
 assert.equal(toMarkdown('<p>Cl<sup>-</sup> Na<sup>+</sup> x<sup>n</sup> x<sub>n</sub></p>'),'Cl⁻ Na⁺ xⁿ xn');
 // No character for it: the text says that it was raised or lowered.
 assert.equal(toMarkdown('<p>e<sup>2x</sup> and CO<sub>2e</sub></p>'),'e^(2x) and CO\\_(2e)');assert.match(render('*a* CO\\_(2e) *b*',{},{}),/<em>a<\/em> CO_\(2e\) <em>b<\/em>/);
 // Endings, marks and links read the same on the line, and the note's own footnotes are not touched.
 assert.equal(toMarkdown('<p>1<sup>st</sup> Name<sup>TM</sup> see<sup><a href="#n1">1</a></sup></p>'),'1st NameTM see[1](#n1)');
 for(const text of ['Fact^[A note with 2 digits.] and more.','Fact[^1] and more.\n\n[^1]: Note 1.'])assert.equal(toMarkdown(render(text,{},{})),text);
});
test('a Word document keeps its raised digits and its merged cells',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-output-import-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const paragraph=(...parts)=>new D.Paragraph({children:parts.map(part=>typeof part==='string'?new D.TextRun(part):new D.TextRun(part))}),cell=(text,options)=>new D.TableCell({children:[paragraph(text)],...options});
 const write=async(name,children)=>{const file=path.join(root,name);await fs.writeFile(file,await D.Packer.toBuffer(new D.Document({sections:[{children}]})));return file;};
 const digits=await write('digits.docx',[paragraph('10',{text:'5',superScript:true},' m',{text:'2',superScript:true},', H',{text:'2',subScript:true},'O, the 1',{text:'st',superScript:true},', Cl',{text:'-',superScript:true},', e',{text:'2x',superScript:true},', C',{text:'a1',subScript:true})]);
 // Both readers: the second one is what a document above 4 MiB takes.
 for(const streamXml of [false,true])assert.equal((await importWordFile(digits,{streamXml})).text,'10⁵ m², H₂O, the 1st, Cl⁻, e^(2x), C\\_(a1)',streamXml?'streamed':'whole');
 const merged=await write('merged.docx',[new D.Table({rows:[new D.TableRow({children:[cell('Name',{columnSpan:2}),cell('Age')]}),new D.TableRow({children:[cell('Ann'),cell('Lee'),cell('41')]})]}),paragraph('Between'),new D.Table({rows:[new D.TableRow({children:[cell('Fruit',{rowSpan:2}),cell('Apple'),cell('3')]}),new D.TableRow({children:[cell('Pear'),cell('5')]})]})]);
 assert.equal((await importWordFile(merged,{})).text,'| Name |  | Age |\n| --- | --- | --- |\n| Ann | Lee | 41 |\n\nBetween\n\n| Fruit | Apple | 3 |\n| --- | --- | --- |\n|  | Pear | 5 |');
});
