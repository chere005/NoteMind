'use strict';
// saveDocument as main.cjs has it, with real files, library and working copies in one temporary folder, and dialogs that are answered here.
const fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),vm=require('node:vm'),{createRequire}=require('node:module'),{createHash,randomUUID}=require('node:crypto');
const main=require.resolve('../../src/main/main.cjs'),load=createRequire(main);
const nmFiles=load('../archive/nm-open-files.cjs'),nmdoc=load('../archive/nm-document.cjs'),graphics=load('../shared/graphics-pane.js'),{NotesStore,resolveTitleOf}=load('./notes-store.cjs'),{keyPath,physicalPath}=load('./path-key.cjs');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex'),b64=value=>Buffer.from(value).toString('base64');
const PNG=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64');
const SVG=Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="30" height="20" viewBox="0 0 30 20"><path d="M1 1L20 10" stroke="#123456"/></svg>');
const stroke=(at,colorHex='#ff0000')=>({colorHex,width:4,points:[{x:at,y:.25},{x:at+.125,y:.5}]});
const sheet=strokes=>graphics.encode({name:'Drawing',aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},strokes});
const page=(sourceHash,number,strokes)=>graphics.encode({name:'PDF page '+number,aspect:1,extent:{x:0,y:0,width:1,height:1},paper:{kind:'blank',spacing:'medium',colour:'white',pdfReference:{version:1,sourceHash,page:number,aspect:.75}},strokes});
async function pdf(pages=3){const lib=require('pdf-lib'),doc=await lib.PDFDocument.create();for(let n=1;n<=pages;n++)doc.addPage([300,400]).drawText('Page '+n,{x:20,y:200});return Buffer.from(await doc.save());}
// The drawing commands of each page of a PDF, as text.
async function pageStreams(bytes){const lib=require('pdf-lib'),doc=await lib.PDFDocument.load(bytes);return doc.getPages().map(page=>{const contents=page.node.Contents();return (contents?.asArray?.()||[contents]).map(ref=>Buffer.from(lib.decodePDFRawStream(page.doc.context.lookup(ref)).decode()).toString('latin1')).join('\n');});}
// Every file below `dir` with its bytes.
const tree=dir=>Object.fromEntries(fs.readdirSync(dir,{recursive:true,withFileTypes:true}).filter(entry=>entry.isFile()).map(entry=>path.join(entry.parentPath,entry.name)).sort().map(file=>[path.relative(dir,file).split(path.sep).join('/'),fs.readFileSync(file).toString('base64')]));

async function setup(t){
 const root=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-main-save-'))),folder=path.join(root,'Documents'),home=path.join(root,'data');await fsp.mkdir(folder);await fsp.mkdir(home);
 nmFiles.configure({sessions:{workRoot:path.join(home,'open'),setTimer:()=>null,clearTimer(){},tempDirectory:root},dialog:{showMessageBox:async()=>{throw Error('No question is expected.');}}});
 const store=new NotesStore(path.join(home,'library'),path.join(home,'recovery')),h={root,folder,home,store,nmFiles,asked:[],picked:null,press:'Cancel',atDialog:null,at:(...names)=>path.join(folder,...names)};
 const source=fs.readFileSync(main,'utf8'),start=source.indexOf('const documentWrites=new Map();'),code=source.slice(start,source.indexOf("ipcMain.handle('save',",start));
 const dialog={showSaveDialog:async()=>h.picked?{canceled:false,filePath:h.picked}:{canceled:true},showMessageBox:async(...args)=>{const box=args.at(-1);h.asked.push(box);await h.atDialog?.(box);const response=box.buttons.indexOf(h.press);return {response:response<0?box.cancelId:response};}};
 const context=vm.createContext({fs:fsp,path,Buffer,keyPath,physicalPath,resolveTitleOf,digest:sha,nmFiles,notesStore:store,notesIPC:{send(){}},notice(){},win:null,dialog,projectService:{},setTimeout,clearTimeout,require:name=>h.stub?.[name]||load(name)});
 h.saveDocument=vm.runInContext('(()=>{'+code+'\nreturn saveDocument})()',context);
 h.saveAs=(doc,file,press='Cancel')=>{h.picked=file;h.press=press;h.asked.length=0;return h.saveDocument({...doc},true,false);};
 h.readMode=file=>load('../archive/markdown-files.cjs').readMode(file,fs.readFileSync(file,'utf8'));
 // The files the links and pictures of a .md lead to, as {link: absolute path}.
 h.linked=file=>Object.fromEntries(load('../archive/markdown-files.cjs').references(fs.readFileSync(file,'utf8')).filter(url=>!/^[a-z][a-z0-9+.-]*:/i.test(url)).map(url=>[url,path.resolve(path.dirname(file),decodeURIComponent(url))]));
 h.write=async(name,doc)=>{const file=h.at(name);await nmdoc.write({id:randomUUID(),meta:{},assets:{},...doc},file,{workRoot:path.join(root,'seed')});return h.open(file);};
 // As the window has it: open, listed, with a clean recovery copy.
 h.open=async file=>{const session=await nmFiles.sessions().open(file),{problems,orphans,...doc}=await session.document(),registered=await store.register({...doc,path:file,revision:session.revision});return {...registered,path:file,revision:session.revision,dirty:false};};
 h.openMarkdown=async file=>{const doc=await h.readMode(file),registered=await store.register(doc);return {...registered,path:file,revision:sha(fs.readFileSync(file)),dirty:false};};
 h.reread=async file=>{await nmFiles.sessions().closeAll().catch(()=>{});return nmdoc.read(file,{assets:'inline'});};
 t.after(async()=>{await nmFiles.sessions().closeAll().catch(()=>{});await fsp.rm(root,{recursive:true,force:true,maxRetries:5});});
 return h;
}
// A Notepad with a marked PDF (ink on two of three pages), another file, a drawing with strokes and a picture.
async function fullNote(){
 const report=await pdf(),hash=sha(report),pages={1:[stroke(.125,'#ff0000')],2:[stroke(.25,'#00ff00'),stroke(.5,'#0000ff')]};
 const assets={'assets/report.pdf':b64(report),'assets/data.csv':b64('a,b\n1,2\n'),'assets/sketch.svg':b64(SVG),'assets/sketch.svg.json':b64(sheet([stroke(.1)])),'assets/photo.png':b64(PNG),'assets/pdf-ink-1.json':b64(page(hash,1,pages[1])),'assets/pdf-ink-2.json':b64(page(hash,2,pages[2]))};
 return {report,hash,pages,doc:{text:'# Trip\n\n[report.pdf](assets/report.pdf)\n\n[data.csv](assets/data.csv)\n\n![Sketch](assets/sketch.svg)\n\n![Photo](assets/photo.png)\n',assets,
  meta:{graphicsPanes:{'assets/sketch.svg':{version:1}},attachments:{'assets/report.pdf':{title:'report.pdf',reference:{version:1,id:randomUUID(),sourceHash:hash,pages:{1:{asset:'assets/pdf-ink-1.json',revision:sha('1')},2:{asset:'assets/pdf-ink-2.json',revision:sha('2')}}}},'assets/data.csv':{title:'data.csv'}}}}};
}
module.exports={setup,fullNote,pdf,pageStreams,tree,sheet,page,stroke,sha,b64,PNG,SVG};
