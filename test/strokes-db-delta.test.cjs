const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const sdb=require('../src/archive/strokes-db.cjs'),compat=require('../src/archive/nm-compat.cjs'),graphics=require('../src/shared/graphics-pane.js'),nmdoc=require('../src/archive/nm-document.cjs'),zip=require('../src/archive/nm-zip.cjs');
const {NmSessions}=require('../src/archive/nm-session.cjs');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-delta-')),b64=v=>Buffer.from(v).toString('base64');
const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(40,3)]);
const sheet=n=>({name:'Drawing '+n,aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},backdrop:null,strokes:[{colorHex:'#FfAa00',width:3,points:[{x:.1,y:.2},{x:.3,y:.4+n/100}]}]});
async function fixture(){
 const dir=temp(),file=path.join(dir,'Note.nm'),root=path.join(dir,'open'),assets={'assets/p.png':b64(png)};let text='# Note\n\n![Pic](assets/p.png)\n';const panes={};
 for(let n=0;n<3;n++){const key='assets/d'+n+'.svg';assets[key]=b64('<svg/>');assets[key+'.json']=b64(graphics.encode(sheet(n)));panes[key]={version:1};text+='\n![D](assets/d'+n+'.svg)\n';}
 await nmdoc.write({id:'doc-delta',text,meta:{graphicsPanes:panes},assets},file,{workRoot:path.join(dir,'seed')});
 return {dir,file,root};
}
const stroke=(n,extra={})=>({colorHex:n%2?'#FfAa00':'#112233',width:2+n%3,points:[{x:.1+n/100,y:.2},{x:.3,y:.4+n/100},{x:.5,y:.6}],...extra});
const drawingOf=(strokes,page={})=>({kind:'pane',name:'D',generator:'NoteMind',pages:[{page:0,aspect:1.5,paper:{kind:'ruled'},backdrop:null,strokes,...page}]});
const rowsOf=file=>{const db=sdb.openDatabase(file,{readOnly:true});try{return db.prepare('SELECT order_index,tool,color,width,format,point_count,points,x0,y0,x1,y1 FROM strokes ORDER BY order_index').all().map(r=>({...r,points:Buffer.from(r.points).toString('hex')}));}finally{db.close({atRest:false});}};
const fresh=strokes=>{const file=path.join(temp(),'a.sqlite');sdb.createDatabase(file,{drawing:drawingOf(strokes)}).close();return file;};
const same=(a,b)=>assert.deepEqual(rowsOf(a).map(({order_index,...r})=>r),rowsOf(b).map(({order_index,...r})=>r));
test('a stroke delta (append, delete, middle insert, reorder, replace) leaves the same rows as a full rebuild and satisfies section 5.6',()=>{
 const base=[0,1,2,3,4].map(n=>stroke(n));
 const scenarios={append:[...base,stroke(9)],deleteMiddle:[base[0],base[1],base[3],base[4]],insertMiddle:[base[0],base[1],stroke(8),base[2],base[3],base[4]],reorder:[base[4],base[1],base[2],base[3],base[0]],replace:[base[0],stroke(7,{pressures:[.1,.2,.3]}),base[2],base[3],base[4]],clear:[],twiceSame:[base[0],base[0],base[0]]};
 for(const [name,strokes] of Object.entries(scenarios)){
  const file=fresh(base),rebuilt=fresh(strokes);const before=rowsOf(file);
  const result=sdb.updateDatabase(file,drawingOf(strokes));assert.ok(result,name);
  same(file,rebuilt);assert.deepEqual(sdb.verifyFile(file),[],name);
  const orders=rowsOf(file).map(r=>r.order_index);assert.equal(new Set(orders).size,orders.length,name+' order_index unique');
  for(const suffix of ['-wal','-shm','-journal'])assert.ok(!fs.existsSync(file+suffix),name);
  const db=sdb.openDatabase(file,{readOnly:true});assert.equal(db.db.prepare('PRAGMA journal_mode').get().journal_mode,'delete');assert.equal(db.db.prepare('PRAGMA application_id').get().application_id,sdb.APPLICATION_ID);db.close({atRest:false});
  if(name==='append'){assert.equal(result.inserted,1);assert.equal(result.deleted,0);assert.equal(result.renumbered,false);assert.deepEqual(rowsOf(file).slice(0,5),before);}
  if(name==='deleteMiddle'){assert.equal(result.deleted,1);assert.equal(result.inserted,0);assert.equal(result.renumbered,false);}
  if(name==='reorder')assert.equal(result.renumbered,true);
 }
});
test('a delta keeps the row ids of unchanged strokes and changes the page and meta when they changed',()=>{
 const base=[0,1,2].map(n=>stroke(n)),file=fresh(base);
 const ids=()=>{const db=sdb.openDatabase(file,{readOnly:true});try{return db.prepare('SELECT id FROM strokes ORDER BY order_index').all().map(r=>r.id);}finally{db.close({atRest:false});}};
 const before=ids();sdb.updateDatabase(file,{...drawingOf([base[0],base[2],stroke(6)],{aspect:2,paper:{kind:'grid'}}),name:'Renamed'});
 const after=ids();assert.equal(after[0],before[0]);assert.equal(after[1],before[2]);
 const db=sdb.openDatabase(file,{readOnly:true});assert.equal(db.getMeta('name'),'Renamed');assert.equal(db.prepare('SELECT aspect,paper FROM pages').get().aspect,2);assert.deepEqual(db.problems(),[]);db.close({atRest:false});
});
test('a delta that cannot be applied returns null and changes nothing (missing, foreign, damaged, multi-page, newer)',()=>{
 const dir=temp();assert.equal(sdb.updateDatabase(path.join(dir,'none.sqlite'),drawingOf([])),null);
 const junk=path.join(dir,'junk.sqlite');fs.writeFileSync(junk,Buffer.alloc(9000,7));assert.equal(sdb.updateDatabase(junk,drawingOf([stroke(1)])),null);assert.ok(fs.readFileSync(junk).equals(Buffer.alloc(9000,7)));
 const file=fresh([stroke(1)]);const copy=fs.readFileSync(file);assert.equal(sdb.updateDatabase(file,{...drawingOf([stroke(2)]),kind:'pdf'}),null);assert.ok(fs.readFileSync(file).equals(copy));
 const bad=fresh([stroke(1)]);const db=sdb.openDatabase(bad);db.db.exec("UPDATE strokes SET format=7");db.close({atRest:false});assert.equal(sdb.updateDatabase(bad,drawingOf([stroke(2)])),null);
});
test('a session saves a changed drawing as a delta of its database, packs it, and the drawing reopens with the stroke',async()=>{
 const {file,root}=await fixture(),sessions=new NmSessions({workRoot:root});
 const {session,doc}=await sessions.openDocument(file);const key='assets/d1.svg.json';
 const decoded=graphics.decode(Buffer.from(doc.assets[key],'base64'));
 // first edit: the database is materialized from the file, then updated in place
 const next={...decoded,strokes:[...decoded.strokes,{colorHex:'#112233',width:2,points:[{x:.6,y:.6},{x:.7,y:.8}]}]};
 const result=await session.applyDocument({...doc,assets:{...doc.assets,[key]:b64(graphics.encode(next))}});assert.equal(result.changed,true);
 const ink=doc.meta.graphicsPanes['assets/d1.svg'].ink,local=path.join(session.folder,'strokes',ink+'.sqlite');assert.ok(fs.existsSync(local));
 const idsBefore=(()=>{const db=sdb.openDatabase(local,{readOnly:true});try{return db.prepare('SELECT id FROM strokes ORDER BY order_index').all().map(r=>r.id);}finally{db.close({atRest:false});}})();
 assert.equal(idsBefore.length,2);
 // second edit: delete the first stroke; the surviving row keeps its id
 const result2=await session.applyDocument({...doc,assets:{...doc.assets,[key]:b64(graphics.encode({...decoded,strokes:[next.strokes[1]]}))}});assert.equal(result2.changed,true);
 const idsAfter=(()=>{const db=sdb.openDatabase(local,{readOnly:true});try{return db.prepare('SELECT id FROM strokes ORDER BY order_index').all().map(r=>r.id);}finally{db.close({atRest:false});}})();
 assert.deepEqual(idsAfter,[idsBefore[1]]);
 await session.close();
 const reread=await nmdoc.read(file,{assets:'inline'}),side=Object.entries(reread.assets).find(([name])=>name.endsWith('d1.svg.json'));
 const back=graphics.decode(Buffer.from(side[1],'base64'));assert.equal(back.strokes.length,1);assert.deepEqual(back.strokes[0].points,next.strokes[1].points);
 const archive=await zip.openArchive(file);try{for(const entry of archive.entries)if(entry.name.startsWith('strokes/'))assert.ok(!/-wal|-shm/.test(entry.name));}finally{await archive.close();}
});
test('a drawing whose database is damaged is saved whole into one of its own; the damaged one stays as it is (section 5.7)',async()=>{
 const {file,root}=await fixture(),sessions=new NmSessions({workRoot:root});
 const {session,doc}=await sessions.openDocument(file);const key='assets/d0.svg.json',ink=doc.meta.graphicsPanes['assets/d0.svg'].ink,damaged=Buffer.alloc(8192,1);
 fs.mkdirSync(path.join(session.folder,'strokes'),{recursive:true});fs.writeFileSync(path.join(session.folder,'strokes',ink+'.sqlite'),damaged);
 const decoded=graphics.decode(Buffer.from(doc.assets[key],'base64'));
 await session.applyDocument({...doc,assets:{...doc.assets,[key]:b64(graphics.encode({...decoded,strokes:[stroke(3)]}))}});
 assert.ok(fs.readFileSync(path.join(session.folder,'strokes',ink+'.sqlite')).equals(damaged));const own=fs.readdirSync(path.join(session.folder,'strokes')).filter(name=>name!==ink+'.sqlite');assert.equal(own.length,1);assert.deepEqual(sdb.verifyFile(path.join(session.folder,'strokes',own[0])),[]);
 await session.close();
 const reread=await nmdoc.read(file,{assets:'inline'}),side=Object.entries(reread.assets).find(([name])=>name.endsWith('d0.svg.json'));assert.equal(graphics.decode(Buffer.from(side[1],'base64')).strokes.length,1);
});
