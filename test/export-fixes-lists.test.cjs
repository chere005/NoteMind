// In Word only an item's first paragraph carries the number or bullet; later paragraphs and quotes stay under it, unnumbered.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{DOMParser}=require('@xmldom/xmldom');
const {wordStreamPackage}=require('../src/word/word-stream-package.cjs'),{writeZipFile}=require('../src/archive/zip-stream.cjs'),zip=require('../src/archive/zip.cjs'),{exportWord}=require('../src/main/documents.cjs');
async function streamed(t,text){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-export-lists-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const packet=await wordStreamPackage({text,assets:{},title:'Lists'},{},{},{spoolRoot:root}),file=path.join(root,'lists.docx');
 try{await writeZipFile(packet.entries,{file,expected:null});}finally{await packet.release();}
 return zip.unpack(await fs.readFile(file));
}
// Every paragraph as [text, numbering "id/level" or null, left indent or null].
function paragraphs(files){
 const xml=new DOMParser().parseFromString(files['word/document.xml'].toString(),'text/xml'),all=(node,tag)=>Array.from(node.getElementsByTagName(tag)),value=(node,tag,name)=>all(node,tag)[0]?.getAttribute(name)||null;
 return all(xml,'w:p').map(p=>[all(p,'w:t').map(n=>n.textContent).join(''),all(p,'w:numPr').length?value(p,'w:numId','w:val')+'/'+value(p,'w:ilvl','w:val'):null,value(p,'w:ind','w:left')]);
}
const text='1. One\n\n   More of one\n\n   > Quoted in one\n\n2. Two\n   - Inner\n\n     More of inner\n\n   Back in two\n\n3. Three\n\n- Bullet\n\n  More of bullet\n\nAfter';
const expected=[['One','n',null],['More of one',null,'720'],['Quoted in one',null,'1200'],['Two','n',null],['Inner','b',null],['More of inner',null,'1440'],['Back in two',null,'720'],['Three','n',null],['Bullet','b',null],['More of bullet',null,'720'],['After',null,null]];
const simplify=list=>list.map(([words,number,left])=>[words,number&&(number.startsWith('1/')?'b':'n'),left]);
test('the streamed document numbers each item once and indents what follows',async t=>{
 const list=paragraphs(await streamed(t,text));assert.deepEqual(simplify(list),expected);
 assert.deepEqual(list.filter(([words])=>['One','Two','Three'].includes(words)).map(([,number])=>number),['2/0','2/0','2/0'],'one list, so the items count 1, 2, 3');
 assert.deepEqual(list.filter(([words])=>['Inner','Bullet'].includes(words)).map(([,number])=>number),['1/1','1/0']);
});
test('the buffered writer agrees',async()=>{
 const list=paragraphs(zip.unpack(await exportWord({text,assets:{}})));
 assert.deepEqual(list.map(([words,number,left])=>[words,!!number,left]),expected.map(([words,number,left])=>[words,!!number,left]));
});
test('a list inside a quote keeps the quote edge for its later paragraphs',async t=>{
 const list=paragraphs(await streamed(t,'> 1. One\n>\n>    More of one\n> 2. Two'));
 assert.deepEqual(simplify(list),[['One','n','480'],['More of one',null,'480'],['Two','n','480']]);
});
test('an item that starts with a quote still shows its number',async t=>{
 const list=paragraphs(await streamed(t,'1. > Quoted first\n\n   Then text\n2. Two'));
 assert.deepEqual(simplify(list),[['Quoted first','n','480'],['Then text',null,'720'],['Two','n',null]]);
});
