// Footnotes of both kinds reach Word as real footnotes: a numbered mark in the text and its words in footnotes.xml.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{createHash}=require('node:crypto'),{DOMParser}=require('@xmldom/xmldom');
const {wordStreamPackage}=require('../src/word/word-stream-package.cjs'),{writeZipFile}=require('../src/archive/zip-stream.cjs'),zip=require('../src/archive/zip.cjs'),{exportWord,importWord}=require('../src/main/documents.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64'),picture={width:20,height:10,type:'png',contentHash:createHash('sha256').update(png).digest('hex')};
async function streamed(t,text,images={}){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-export-footnotes-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const packet=await wordStreamPackage({text,assets:{},title:'Footnotes'},images,{},{spoolRoot:root}),file=path.join(root,'footnotes.docx');
 try{await writeZipFile(packet.entries.map(entry=>entry.image?{name:entry.name,data:png,store:true}:entry),{file,expected:null});}finally{await packet.release();}
 assert.deepEqual(await fs.readdir(root),['footnotes.docx'],'no spool is left behind');
 const files=zip.unpack(await fs.readFile(file));
 for(const [name,bytes]of Object.entries(files).filter(([name])=>/\.(xml|rels)$/.test(name))){const errors=[];new DOMParser({onError:(level,message)=>{if(level!=='warning')errors.push(message);}}).parseFromString(bytes.toString(),'text/xml');assert.deepEqual(errors,[],name);}
 return files;
}
const all=(node,tag)=>Array.from(node.getElementsByTagName(tag)),parse=(files,name)=>new DOMParser().parseFromString(files[name].toString(),'text/xml');
// The text of a node with <n> for a footnote mark, <#> for a note's own number and <=n> for a repeated mark.
function read(node){
 let out='',field='';
 (function walk(n){
  if(n.nodeName==='w:footnoteReference')out+='<'+n.getAttribute('w:id')+'>';
  else if(n.nodeName==='w:footnoteRef')out+='<#>';
  else if(n.nodeName==='w:instrText')field=n.textContent;
  else if(n.nodeName==='w:fldChar'&&n.getAttribute('w:fldCharType')==='separate')out+='<=';
  else if(n.nodeName==='w:fldChar'&&n.getAttribute('w:fldCharType')==='end'){assert.match(field,/NOTEREF _RefNmNote\d+ /);out+='>';}
  else if(n.nodeName==='w:t')out+=n.textContent;
  else for(const child of Array.from(n.childNodes||[]))walk(child);
 })(node);return out;
}
const body=files=>all(parse(files,'word/document.xml'),'w:p').map(read).filter(Boolean);
const notes=files=>all(parse(files,'word/footnotes.xml'),'w:footnote').filter(n=>!n.getAttribute('w:type')).map(n=>[n.getAttribute('w:id'),all(n,'w:p').map(read)]);
const text='Fact^[See the *book*, p. 4] end.\n\nFact[^b] and more[^a], again[^b].\n\n[^a]: Source **one**.\n\n[^b]: Source two.\n\n    More of two.\n\nLast paragraph.';
test('inline and numbered footnotes become Word footnotes in reading order',async t=>{
 const files=await streamed(t,text),xml=files['word/document.xml'].toString();
 assert.deepEqual(body(files),['Fact<1> end.','Fact<2> and more<3>, again<=2>.','Last paragraph.']);
 assert.deepEqual(notes(files),[['1',['<#> See the book, p. 4']],['2',['<#> Source two.','More of two.']],['3',['<#> Source one.']]]);
 assert.doesNotMatch(xml,/\^\[|\[\^/);assert.match(files['word/footnotes.xml'].toString(),/<w:footnote w:type="separator" w:id="-1">/,'the separators stay');
 assert.match(files['word/footnotes.xml'].toString(),/<w:i\/>/);assert.match(xml,/<w:bookmarkStart w:id="2" w:name="_RefNmNote2"\/>/);
 assert.match(files['[Content_Types].xml'].toString(),/PartName="\/word\/footnotes.xml"/);assert.match(files['word/_rels/document.xml.rels'].toString(),/Target="footnotes.xml"/);
 const back=(await importWord(await require('node:fs/promises').readFile(await save(t,files)))).text;for(const part of ['See the','Source two.','More of two.','Last paragraph.'])assert.ok(back.includes(part),part);
});
async function save(t,files){const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-export-footnotes-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const file=path.join(root,'again.docx');await fs.writeFile(file,zip.pack(files));return file;}
test('the buffered writer agrees on both parts',async()=>{
 const files=zip.unpack(await exportWord({text,assets:{}}));
 assert.deepEqual(body(files).map(line=>line.replace('again2','again<=2>')),['Fact<1> end.','Fact<2> and more<3>, again<=2>.','Last paragraph.']);
 assert.deepEqual(notes(files).map(([id,list])=>[id,list.map(line=>line.replace('<#> ','<#>'))]),[['1',['<#>See the book, p. 4']],['2',['<#>Source two.','More of two.']],['3',['<#>Source one.']]]);
});
test('marks in headings, lists, quotes and tables leave the surrounding layout alone',async t=>{
 const files=await streamed(t,'# Title^[on a title]\n\n1. Item^[in a list]\n\n   After\n2. Next\n\n> Quoted^[in a quote] text\n\n| A^[in a cell] | B |\n| --- | ---: |\n| x | y[^t] |\n\n[^t]: in a table');
 assert.deepEqual(body(files),['Title<1>','Item<2>','After','Next','Quoted<3> text','A<4>','B','x','y<5>']);
 assert.deepEqual(notes(files).map(([,list])=>list.join('|')),['<#> on a title','<#> in a list','<#> in a quote','<#> in a cell','<#> in a table']);
 const styles=all(parse(files,'word/document.xml'),'w:p').map(p=>all(p,'w:pStyle')[0]?.getAttribute('w:val')||'');assert.deepEqual(styles.slice(0,4),['Heading1','ListParagraph','ListParagraph','ListParagraph']);
 assert.equal(all(parse(files,'word/document.xml'),'w:numPr').length,2);
 for(const style of all(parse(files,'word/footnotes.xml'),'w:pStyle'))assert.equal(style.getAttribute('w:val'),'FootnoteText');
});
test('links and pictures inside a footnote use the footnotes part\'s own relationships',async t=>{
 const files=await streamed(t,'One^[see [site][s] and https://b.example/?a=1&b=2] and ![in text](img/a.png)\n\nTwo[^p]\n\n[^p]: ![in note](img/a.png)\n\n[s]: https://a.example',{'img/a.png':picture});
 const links=files['word/_rels/footnotes.xml.rels'].toString(),xml=files['word/footnotes.xml'].toString(),used=[...xml.matchAll(/r:(?:id|embed)="([^"]+)"/g)].map(m=>m[1]);
 assert.equal(used.length,3);for(const id of used)assert.match(links,new RegExp('Id="'+id+'"'));
 assert.match(links,/Target="https:\/\/a.example" TargetMode="External"/);assert.match(links,/a=1&amp;b=2/);assert.match(links,/Target="media\/notemind-1.png"/);
 assert.doesNotMatch(files['word/_rels/document.xml.rels'].toString(),/a.example/);
 const outside=[...files['word/document.xml'].toString().matchAll(/r:(?:id|embed)="([^"]+)"/g)].map(m=>m[1]);for(const id of outside)assert.match(files['word/_rels/document.xml.rels'].toString(),new RegExp('Id="'+id+'"'));
});
test('a footnote named inside another keeps every text, and Word never gets a mark inside a footnote',async t=>{
 const files=await streamed(t,'Text[^1] and[^2].\n\n[^1]: See [^2] and [^deep], ^[an aside].\n[^2]: Second.\n[^deep]: Only from a note, back to [^1] and [^deep].\n[^unused]: Nobody points here.\n[^1]: A repeated definition.');
 assert.doesNotMatch(files['word/footnotes.xml'].toString(),/footnoteReference /);
 assert.deepEqual(body(files),['Text<1> and<2>.']);
 assert.deepEqual(notes(files),[['1',['<#> See 2 and [deep],  (an aside).','[deep] Only from a note, back to 1 and [deep].']],['2',['<#> Second.']]]);
});
test('definitions above their marks, lists, code, tables and empty definitions are complete',async t=>{
 const files=await streamed(t,'[^z]: Defined first, see [^y].\n\n[^y]: - item\n\n    ```\n    code\n    ```\n\n    | h |\n    | --- |\n    | cell |\n\n[^e]:\n\nA[^y] B[^z] C[^e]');
 assert.deepEqual(body(files),['A<1> B<2> C<3>']);
 assert.deepEqual(notes(files),[['1',['<#>[y] item','code','h','cell','']],['2',['<#> Defined first, see [y].']],['3',['<#> ']]]);
});
test('a very long footnote and a long table row in one survive the private spool',async t=>{
 const long='word '.repeat(30000).trim(),row='| '+'cell '.repeat(16000).trim()+' |\n| --- |\n| end |';
 const files=await streamed(t,'A[^l]^['+long+'] B\n\n[^l]: '+long+'\n\n    '+row.replaceAll('\n','\n    '));
 const list=notes(files);assert.equal(list.length,2);assert.equal(list[0][1][0].length,long.length+4);assert.equal(list[0][1][1],'cell '.repeat(16000).trim());assert.equal(list[1][1][0].length,long.length+4);
});
test('a document with many footnotes numbers every one of them',async t=>{
 const count=1200,files=await streamed(t,Array.from({length:count},(_,i)=>'P'+i+'[^n'+i+']\n').join('\n')+'\n'+Array.from({length:count},(_,i)=>'[^n'+i+']: Note '+i).join('\n')),xml=files['word/footnotes.xml'].toString();
 assert.equal((xml.match(/<w:footnoteRef\/>/g)||[]).length,count+2);assert.match(xml,new RegExp('w:id="'+count+'"[^]*Note '+(count-1)));
});
test('a document without footnotes keeps the template\'s footnotes part byte for byte',async t=>{
 const files=await streamed(t,'Plain'),empty=zip.unpack(await exportWord({text:'',assets:{}}));
 for(const name of ['word/footnotes.xml','word/_rels/footnotes.xml.rels'])assert.equal(files[name].toString(),empty[name].toString());
});
test('the app\'s whole Word export finds a picture that stands only in an inline footnote',async t=>{
 const {ArchiveCodec}=require('../src/archive/archive-codec.cjs'),{exportWordWithMedia}=require('../src/word/word-export-media.cjs'),root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-export-footnotes-')),storage=new ArchiveCodec({idleMs:1}),file=path.join(root,'app.docx');
 t.after(async()=>{await storage.dispose();await fs.rm(root,{recursive:true,force:true});});
 const receipt=await exportWordWithMedia({text:'Fact^[see ![proof](img/a.png)]',assets:{'img/a.png':png.toString('base64')},meta:{},title:'Note'},file,{},{storage,tempRoot:root,convertImageFile:()=>assert.fail('no conversion expected')}),files=zip.unpack(await fs.readFile(file));
 assert.deepEqual(receipt.warnings||[],[]);assert.deepEqual(body(files),['Fact<1>']);assert.equal(all(parse(files,'word/footnotes.xml'),'w:drawing').length,1);assert.equal(Object.keys(files).filter(name=>name.startsWith('word/media/')).length,1);
});
