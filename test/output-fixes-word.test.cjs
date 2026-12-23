// What the Word export writes for wrapped source lines, characters XML cannot hold and tables that follow each other.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),{DOMParser}=require('@xmldom/xmldom');
const {ArchiveCodec}=require('../src/archive/archive-codec.cjs'),{exportWordWithMedia}=require('../src/word/word-export-media.cjs'),{exportWord}=require('../src/main/documents.cjs'),zip=require('../src/archive/zip.cjs');
async function exported(t,doc){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-output-word-')),storage=new ArchiveCodec({idleMs:1}),file=path.join(root,'Note.docx');
 t.after(async()=>{await storage.dispose();await fs.rm(root,{recursive:true,force:true});});
 await exportWordWithMedia({title:'Note',meta:{},assets:{},...doc},file,{},{storage,tempRoot:root,convertImageFile:()=>assert.fail('no conversion expected')});
 return zip.unpack(await fs.readFile(file));
}
const all=(node,tag)=>Array.from(node.getElementsByTagName(tag)),body=files=>new DOMParser().parseFromString(files['word/document.xml'].toString(),'text/xml');
// Each paragraph's text, with "/" where Word starts a new line inside it.
const lines=files=>all(body(files),'w:p').map(p=>all(p,'w:r').map(run=>all(run,'w:br').length?'/':all(run,'w:t').map(n=>n.textContent).join('')).join('')).filter(Boolean);
test('source lines of one paragraph run on in Word, and a written break still breaks',async t=>{
 const text='This text is wrapped\nin the source file\nat a [fixed\nwidth](https://example.com/a).\\\nA new line.\n\n| A<br>B |\n| --- |\n| c |',expected=['This text is wrapped in the source file at a fixed width./A new line.','A/B','c'];
 assert.deepEqual(lines(await exported(t,{text})),expected,'streamed');
 assert.deepEqual(lines(zip.unpack(await exportWord({text,assets:{}}))),expected,'buffered');
});
test('characters XML cannot hold do not reach the Word file',async t=>{
 // U+FFFE is what some PDF viewers leave in copied text where a word was hyphenated.
 const doc={title:'Age\uFFFEnda\u000B\uFFFF',text:'co\uFFFEpied \uFFFF [link](https://example.com/\uFFFEz)\n\n![a\uFFFEb](https://example.com/x.png)\n\n```\nco\uFFFEde\n```'};
 const files=await exported(t,doc);
 for(const [part,bytes]of Object.entries(files))if(/\.(?:xml|rels)$/.test(part))assert.doesNotMatch(bytes.toString(),/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/,part);
 assert.match(files['docProps/core.xml'].toString(),/<dc:title>Age nda  <\/dc:title>/);
 assert.deepEqual(lines(files),['co\uFFFDpied \uFFFD link','a\uFFFDb (https://example.com/x.png)','co\uFFFDde']);
});
// What stands directly in the document: T for a table, p for a paragraph, - for one without text.
const outline=files=>Array.from(body(files).getElementsByTagName('w:body')[0].childNodes).filter(n=>/^w:(?:p|tbl)$/.test(n.nodeName)).map(n=>n.nodeName==='w:tbl'?'T':n.textContent?'p':'-').join('');
test('two tables in a row stay two tables in Word',async t=>{
 const table='| a | b |\n| --- | --- |\n| c | d |',text=[table,table,'Between',table,'> '+table.replace(/\n/g,'\n> '),table].join('\n\n');
 assert.equal(outline(await exported(t,{text})),'T-TpT-T-T','streamed');
 assert.equal(outline(zip.unpack(await exportWord({text,assets:{}}))),'T-TpT-T-T','buffered');
});
