// Notes with ink for the tests of what a save keeps: PDFs with ink on their pages, drawings, and stroke databases changed behind the app's back.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),{DatabaseSync}=require('node:sqlite');
const graphics=require('../../src/shared/graphics-pane.js'),nmdoc=require('../../src/archive/nm-document.cjs'),zip=require('../../src/archive/nm-zip.cjs'),{NmSessions}=require('../../src/archive/nm-session.cjs');
const b64=value=>Buffer.from(value).toString('base64'),HASH='a'.repeat(64);
const temp=t=>{const root=fs.mkdtempSync(path.join(os.tmpdir(),'nm-keep-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return root;};
const stroke=(y,color='#FfAa00')=>({colorHex:color,width:3,points:[{x:.1,y},{x:.1+1/3,y:y+1/7}]});
const sheet=(...ys)=>({name:'Drawing',aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},backdrop:null,strokes:ys.map(y=>stroke(y))});
const pageSheet=(page,ys,hash=HASH)=>({name:'PDF page '+page,aspect:1,paper:{kind:'blank',spacing:'medium',colour:'white',pdfReference:{version:1,sourceHash:hash,page,aspect:.75}},backdrop:null,strokes:ys.map(y=>stroke(y))});
const encoded=value=>b64(graphics.encode(value));
// {1:[.1],2:[.2]} -> a note with one PDF that has these strokes on its pages.
function pdfNote(pages,{name='assets/r.pdf',id='assets/r.pdf',hash=HASH}={}){
 const assets={[name]:b64('%PDF-1.4 '+name)},listed={},stem=name.replace(/\W/g,'');
 for(const [page,ys] of Object.entries(pages)){const asset='assets/pdf-ink-'+stem+page+'.json';assets[asset]=encoded(pageSheet(Number(page),ys,hash));listed[page]={asset,revision:'r'+page};}
 return {id:'note',text:'[r.pdf]('+name+')\n',meta:{attachments:{[name]:{title:'r.pdf',pageCount:9,reference:{version:1,id,sourceHash:hash,pages:listed}}}},assets};
}
const drawingNote=(sheets,picture='<svg/>')=>{const assets={},graphicsPanes={};let text='# Note\n';for(const [name,value] of Object.entries(sheets)){const key='assets/'+name+'.svg';assets[key]=b64(picture);assets[key+'.json']=encoded(value);graphicsPanes[key]={version:1};text+='\n!['+name+']('+key+')\n';}return {id:'note',text,meta:{graphicsPanes},assets};};
const strokesOf=(doc,asset)=>graphics.decode(Buffer.from(doc.assets[asset],'base64')).strokes;
const ysOf=(doc,name='assets/r.pdf')=>Object.fromEntries(Object.entries(doc.meta.attachments[name]?.reference?.pages||{}).map(([page,{asset}])=>[page,doc.assets[asset]===undefined?'missing':strokesOf(doc,asset).map(item=>item.points[0].y)]));
const read=file=>nmdoc.read(file,{assets:'inline'});
async function entries(file){const archive=await zip.openArchive(file);try{return new Map(await Promise.all(archive.entries.map(async entry=>[entry.name,await zip.readEntry(archive,entry)])));}finally{await archive.close();}}
const manager=(root,name='open',options={})=>new NmSessions({workRoot:path.join(root,name),setTimer:()=>null,clearTimer(){},...options});
// Change one entry of a file, the way another version or a bad disk would.
async function changeEntry(root,file,change){
 const {session}=await manager(root,'change').openDocument(file),names=(await entries(file));
 for(const [name,data] of names){const next=await change(name,data);if(!next||next===data)continue;const to=path.join(session.folder,...name.split('/'));fs.mkdirSync(path.dirname(to),{recursive:true});fs.writeFileSync(to,next);session.dirty.add(name);}
 await session.markChanged();await session.close();
}
// Run SQL in every stroke database of a file.
const changeInk=(root,file,sql)=>changeEntry(root,file,(name,data)=>{if(!name.endsWith('.sqlite'))return null;const at=path.join(root,'work.sqlite');fs.writeFileSync(at,data);const db=new DatabaseSync(at);try{db.exec(sql);}finally{db.close();}const out=fs.readFileSync(at);fs.rmSync(at);return out;});
const inkEntries=async file=>[...await entries(file)].filter(([name])=>name.startsWith('strokes/'));
module.exports={b64,HASH,temp,stroke,sheet,pageSheet,encoded,pdfNote,drawingNote,strokesOf,ysOf,read,entries,manager,changeEntry,changeInk,inkEntries};
