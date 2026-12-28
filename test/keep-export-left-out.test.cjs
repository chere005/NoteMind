'use strict';
// What a PDF or Word file made of a note cannot hold is named before anything is written; Cancel leaves the existing file alone.
const {test}=require('node:test'),assert=require('node:assert/strict');
const {documentFiles,pixel}=require('./helpers/document-io-files.cjs');
const whole={title:'Plan',text:'# Plan\n\n![Seen](assets/pixel.png)\n\nA fact.[^a]\n\n[site](https://example.com)\n\n[^a]: Its source.',assets:{'assets/pixel.png':pixel},meta:{}};
const lossy={title:'Plan',text:['# Plan','[Quarterly report](assets/report.pdf) and [the plan](assets/plan.png)','![Harbour](https://example.com/harbour.png)','![Lost](assets/gone.png)','```timeline\n- 2025-03: First\na stray line\n```','Fact.[^a]','[^a]: One.\n\n[^b]: Never shown.'].join('\n\n'),
 assets:{'assets/plan.png':pixel},   // the PDF itself does not travel to the export
 meta:{attachments:{'assets/report.pdf':{title:'report.pdf',pages:3,reference:{version:1,id:'11111111-1111-4111-8111-111111111111',sourceHash:'a'.repeat(64),pages:{1:{asset:'assets/pdf-ink-a.nmink'},3:{asset:'assets/pdf-ink-b.nmink'}}}}}}};
for(const [format,name]of [['pdf','Plan.pdf'],['docx','Plan.docx']]){
 const says=detail=>{
  assert.match(detail,/report\.pdf \(3 pages, with your marks on 2 pages\)/);assert.match(detail,/Pictures attached as links[^\n]*plan\.png/);
  if(format==='docx')assert.match(detail,/Timeline lines that could not be read: a stray line\./);assert.match(detail,/Harbour/);assert.match(detail,/Lost/);assert.match(detail,/Footnotes that nothing refers to: b\./);
 };
 test(format+': the export names what it cannot hold, and Cancel leaves the file that is there',async t=>{
  const f=await documentFiles(t,name),result=await f.io.exportDocument(structuredClone(lossy),format,{});
  assert.equal(result,null);assert.equal(String(await f.read()),'previous');assert.equal(f.asked.length,1);
  const [question]=f.asked;assert.equal(question.before,true,'asked before the file is written');assert.deepEqual([...question.buttons],['Export Anyway','Cancel']);assert.equal(question.defaultId,1);assert.equal(question.cancelId,1);says(question.detail);
 });
 test(format+': the export goes on when told to, and does not say it again',async t=>{
  const f=await documentFiles(t,name);f.answers.button=0;
  assert.equal(await f.io.exportDocument(structuredClone(lossy),format,{}),f.target);assert.notEqual(String(await f.read()),'previous');assert.deepEqual(f.asked.map(box=>box.before),[true]);
 });
 test(format+': a note that goes in whole is exported without a question',async t=>{
  const f=await documentFiles(t,name);assert.equal(await f.io.exportDocument(structuredClone(whole),format,{}),f.target);assert.deepEqual(f.asked,[]);assert.notEqual(String(await f.read()),'previous');
 });
 test(format+': a footnote written twice loses its second text only after a question',async t=>{
  const f=await documentFiles(t,name);await f.io.exportDocument({title:'Plan',text:'Fact.[^a]\n\n[^a]: One.\n\n[^a]: Two.',assets:{},meta:{}},format,{});
  assert.equal(f.asked.length,1);assert.match(f.asked[0].detail,/second text of footnotes written twice: a\./);assert.equal(String(await f.read()),'previous');
 });
}
test('marks of a newer version on a PDF are named by title and page, and nothing is said without any',async t=>{
 const note=notShown=>({...structuredClone(whole),meta:{attachments:{'assets/r.pdf':{title:'r.pdf',...(notShown?{notShown}:{})}}}});
 for(const [format,name]of [['pdf','Plan.pdf'],['docx','Plan.docx']])for(const [notShown,says]of [[{ink:'kept-1',pages:[2,5]},/Marks on PDFs that this version cannot show: pages 2, 5 of r\.pdf\./],[{ink:'kept-1'},/cannot show: r\.pdf\./],[null,null]]){
  const f=await documentFiles(t,name),result=await f.io.exportDocument(note(notShown),format,{});
  if(!says){assert.equal(result,f.target);assert.deepEqual(f.asked,[]);continue;}
  assert.equal(result,null,format);assert.equal(f.asked.length,1);assert.equal(f.asked[0].before,true);assert.equal(f.asked[0].buttons[f.asked[0].defaultId],'Cancel');assert.match(f.asked[0].detail,says);assert.equal(String(await f.read()),'previous');
 }
 const {places}=require('../src/shared/ink-not-shown.js');assert.equal(places([]),'');assert.equal(places([{key:'a',title:'a.pdf',page:2},{key:'b',title:'a.pdf',page:null},{key:'a',title:'a.pdf',page:3}]),'pages 2, 3 of a.pdf; a.pdf');
 assert.match(places(Array.from({length:20},(_,n)=>({key:'a',title:'a.pdf',page:n+1}))),/^pages 1, 2, 3, 4, 5, 6, 7, 8 and 12 more of a\.pdf$/);
});
test('docx: every timeline line that could not be read is named; the PDF prints the first ones itself',async t=>{
 const rows=Array.from({length:7},(_,at)=>'stray line '+(at+1)),doc={title:'Plan',text:'```timeline\n- 2025-03: First\n'+rows.join('\n')+'\n```',assets:{},meta:{}};
 const word=await documentFiles(t,'Plan.docx');await word.io.exportDocument(structuredClone(doc),'docx',{});assert.equal(word.asked.length,1);assert.match(word.asked[0].detail,/Timeline lines that could not be read: .*stray line 1[;.]/);assert.equal(String(await word.read()),'previous');
 const pdf=await documentFiles(t,'Plan.pdf');await pdf.io.exportDocument(structuredClone(doc),'pdf',{});assert.equal(pdf.asked.length,1);assert.match(pdf.asked[0].detail,/stray line 6/);assert.doesNotMatch(pdf.asked[0].detail,/stray line 1[;.]/);
 const few=await documentFiles(t,'Plan.pdf');await few.io.exportDocument({...doc,text:'```timeline\n- 2025-03: First\none stray line\n```'},'pdf',{});assert.deepEqual(few.asked,[]);
});
test('pdf: a damaged picture is named before the file is written',async t=>{
 const f=await documentFiles(t,'Plan.pdf');f.answers.unread=['Seen (assets/pixel.png)'];assert.equal(await f.io.exportDocument(structuredClone(whole),'pdf',{}),null);
 assert.equal(f.asked.length,1);assert.equal(f.asked[0].before,true);assert.match(f.asked[0].detail,/Damaged pictures: Seen \(assets\/pixel\.png\)/);assert.equal(String(await f.read()),'previous');
});
test('docx: a damaged picture is named before the file is written',async t=>{
 const f=await documentFiles(t,'Plan.docx'),cut=Buffer.from(pixel,'base64');cut[45]^=255;
 assert.equal(await f.io.exportDocument({...structuredClone(whole),assets:{'assets/pixel.png':cut.toString('base64')}},'docx',{}),null);assert.equal(f.asked[0].before,true);assert.match(f.asked[0].detail,/Damaged pictures/);assert.equal(String(await f.read()),'previous');
});
test('the same note opened as Markdown is asked about in the same way',async t=>{
 for(const [format,name]of [['pdf','Plan.pdf'],['docx','Plan.docx']]){
  const f=await documentFiles(t,name);await f.io.exportDocument({...structuredClone(lossy),path:'/notes/Plan.md',meta:{}},format,{});assert.equal(f.asked.length,1,format);assert.match(f.asked[0].detail,/Attached files, only their names: report\.pdf/);assert.match(f.asked[0].detail,/Footnotes that nothing refers to: b\./);
 }
});
