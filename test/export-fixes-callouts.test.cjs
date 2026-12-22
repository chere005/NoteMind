// A callout reaches Word with its title and a coloured edge, never as a raw [!WARNING].
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{DOMParser}=require('@xmldom/xmldom');
const {wordStreamPackage}=require('../src/word/word-stream-package.cjs'),{streamMarkdown}=require('../src/word/word-markdown.cjs'),{writeZipFile}=require('../src/archive/zip-stream.cjs'),zip=require('../src/archive/zip.cjs'),{exportWord}=require('../src/main/documents.cjs'),{md}=require('../src/document/document-renderer.cjs');
const {roles,colors}=require('../src/shared/palette-data.cjs'),hex=value=>value.light.slice(1).toUpperCase(),blue=hex(roles.accent),red=hex(colors.red),plain='A0A0A0';
async function streamed(t,text){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-export-callouts-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const packet=await wordStreamPackage({text,assets:{},title:'Callouts'},{},{},{spoolRoot:root}),file=path.join(root,'callouts.docx');
 try{await writeZipFile(packet.entries,{file,expected:null});}finally{await packet.release();}
 return zip.unpack(await fs.readFile(file));
}
// Every paragraph as [text, edge colour or null, bold, style].
function paragraphs(files){
 const xml=new DOMParser().parseFromString(files['word/document.xml'].toString(),'text/xml'),all=(node,tag)=>Array.from(node.getElementsByTagName(tag));
 return all(xml,'w:p').map(p=>[all(p,'w:t').map(n=>n.textContent).join(''),all(p,'w:pBdr')[0]?all(p,'w:left')[0].getAttribute('w:color'):null,all(p,'w:b').length>0,all(p,'w:pStyle')[0]?.getAttribute('w:val')||null]);
}
const text='> [!WARNING]\n> Do not touch\n>\n> Second paragraph\n\n> [!NOTE] Same line\n\n> [!tip]\n>\n> - Item\n\n> [!IMPORTANT]\n\n> [!CAUTION]\n> **Bold** start\n\n> Plain quote [!NOTE]\n\n> \\[!NOTE] literal';
const expected=[['Warning',red,true,null],['Do not touch',red,false,null],['Second paragraph',red,false,null],['Note',blue,true,null],['Same line',blue,false,null],['Tip',blue,true,null],['Item',blue,false,'ListParagraph'],['Important',blue,true,null],['Caution',red,true,null],['Bold start',red,true,null],['Plain quote [!NOTE]',plain,false,null],['[!NOTE] literal',plain,false,null]];
test('callouts show a title and their colour in the streamed document',async t=>{
 const files=await streamed(t,text);assert.deepEqual(paragraphs(files),expected);
 assert.match(files['word/document.xml'].toString(),/<w:keepNext\/>[^]*?Warning/,'the title stays with its text');
 assert.doesNotMatch(files['word/document.xml'].toString().replace(/(Plain quote \[!NOTE\]|\[!NOTE\] literal)/g,''),/\[!/);
});
test('the buffered writer agrees',async()=>assert.deepEqual(paragraphs(zip.unpack(await exportWord({text,assets:{}}))),expected));
test('a callout in a heading or a numbered item keeps the title apart from the heading and the number once',async t=>{
 const list=paragraphs(await streamed(t,'> ### [!NOTE] Head\n\n1. > [!TIP]\n   > Inside\n2. Two'));
 assert.deepEqual(list,[['Note',blue,true,null],['Head',blue,false,'Heading3'],['Tip',blue,true,'ListParagraph'],['Inside',blue,false,'ListParagraph'],['Two',null,false,'ListParagraph']]);
});
test('the stream recognises exactly the callouts the renderer does',()=>{
 const read=token=>(token.children||[]).map(child=>[child.type,child.content,child.meta]);
 for(const source of [text,'> > [!NOTE] inner','> > plain\n>\n> [!NOTE] late','> ```\n> [!NOTE]\n> ```\n\n[!NOTE] outside','> - [!WARNING] in a list','> [!OTHER] x','[!NOTE] no quote','> **[!NOTE]** strong','> [!NOTE]\n> '+'long text '.repeat(4000)]){
  const actual=[],wanted=md.parse(source,{}).filter(token=>token.type==='inline').map(read);streamMarkdown(source,token=>{if(token.type==='inline')actual.push(read(token));});
  assert.deepEqual(actual,wanted,source.slice(0,40));
 }
});
