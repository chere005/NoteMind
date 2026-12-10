const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createDatabase,openDatabase,verifyFile,encodeStroke,decodePoints,StrokeDbError,APPLICATION_ID}=require('../src/archive/strokes-db.cjs');
const {DatabaseSync}=require('node:sqlite');
const temp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'nm-strokes-'));
const pane=(strokes,extra={})=>({kind:'pane',name:'Drawing',pages:[{page:0,aspect:1.5,paper:{kind:'ruled',spacing:'medium',colour:'white'},strokes,...extra}]});
const stroke=n=>({colorHex:'#00000'+n,width:1,points:[{x:n/10,y:0}]});
test('point blobs have the exact binary64 layout',()=>{
 const row=encodeStroke({colorHex:'#AbCdEf',width:3,points:[{x:.25,y:-1.5},{x:2,y:0}],pressures:[.5,1]});
 assert.equal(row.format,2);assert.equal(row.points.length,48);
 assert.equal(row.points.readDoubleLE(0),.25);assert.equal(row.points.readDoubleLE(8),-1.5);assert.equal(row.points.readDoubleLE(16),.5);assert.equal(row.points.readDoubleLE(24),2);
 assert.deepEqual([row.x0,row.y0,row.x1,row.y1],[.25,-1.5,2,0]);
 const plain=encodeStroke({colorHex:'#000000',width:1,points:[{x:0,y:0}]});assert.equal(plain.format,1);assert.equal(plain.points.length,16);
 assert.deepEqual(decodePoints(2,2,row.points).pressures,[.5,1]);
 assert.throws(()=>decodePoints(1,2,Buffer.alloc(16)),StrokeDbError);assert.throws(()=>decodePoints(9,0,Buffer.alloc(0)),/Unknown/);
 assert.throws(()=>encodeStroke({colorHex:'#12',width:1,points:[]}));assert.throws(()=>encodeStroke({colorHex:'#000000',width:1,points:[{x:NaN,y:0}]}));assert.throws(()=>encodeStroke({colorHex:'#000000',width:1,points:[{x:1e305,y:0}]}));
});
test('pragmas and schema match the format; round trip keeps bits, colour case, tool and order',()=>{
 const dir=temp(),file=path.join(dir,'x.sqlite'),pts=[{x:.1+.2,y:1/3},{x:Math.PI/10,y:-0.0}];
 const db=createDatabase(file,{wal:true,drawing:{...pane([{colorHex:'#FfAa00',width:2.5,points:pts,tool:3},{colorHex:'#000000',width:1,points:pts,pressures:[.1,.9],tool:7}]),generator:'NoteMind test',extra:{keep:1}}});
 assert.equal(db.db.prepare('PRAGMA application_id').get().application_id,0x4E4D494B);assert.equal(APPLICATION_ID,0x4E4D494B);
 assert.equal(db.db.prepare('PRAGMA user_version').get().user_version,1);assert.equal(db.db.prepare('PRAGMA page_size').get().page_size,4096);
 assert.equal(db.db.prepare('PRAGMA journal_mode').get().journal_mode,'wal');
 const tables=db.db.prepare("SELECT name FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name").all().map(r=>r.name);assert.deepEqual(tables,['meta','pages','strokes','strokes_order']);
 const read=db.readDrawing();assert.equal(read.kind,'pane');assert.deepEqual(read.extra,{keep:1});assert.equal(read.pages[0].strokes.length,2);
 const [a,b]=read.pages[0].strokes;assert.equal(a.colorHex,'#FfAa00');assert.equal(a.tool,3);assert.equal(b.tool,7);
 assert.ok(Object.is(a.points[1].y,-0));assert.equal(a.points[0].x,.1+.2);assert.deepEqual(b.pressures,[.1,.9]);assert.equal(JSON.parse(read.pages[0].paper).kind,'ruled');
 db.setMeta('future',{a:1});db.putDrawing(pane([]));assert.deepEqual(db.getMeta('future'),{a:1},'unknown meta keys are preserved');assert.equal(db.getMeta('extra'),undefined);
 db.close();for(const s of ['-wal','-shm'])assert.equal(fs.existsSync(file+s),false);
 assert.equal(new DatabaseSync(file,{readOnly:true}).prepare('PRAGMA journal_mode').get().journal_mode,'delete');
 assert.deepEqual(verifyFile(file),[]);
});
test('pdf databases need a source hash and page count; pages stay in range',()=>{
 const dir=temp(),hash='a'.repeat(64);
 assert.throws(()=>createDatabase(path.join(dir,'a.sqlite'),{drawing:{kind:'pdf',pages:[]}}),StrokeDbError);
 const db=createDatabase(path.join(dir,'b.sqlite'),{drawing:{kind:'pdf',sourceHash:hash,pageCount:3,pages:[{page:2,aspect:.7,strokes:[stroke(1)]}]}});
 assert.equal(db.readDrawing().pages[0].page,2);assert.throws(()=>db.putDrawing({kind:'pdf',sourceHash:hash,pageCount:3,pages:[{page:4,aspect:1,strokes:[]}]}),StrokeDbError);db.close();
});
test('invariants: foreign keys on, reorder never collides',()=>{
 const dir=temp(),db=createDatabase(path.join(dir,'s.sqlite'),{wal:true,drawing:pane([stroke(1),stroke(2),stroke(3)])});
 assert.equal(db.db.prepare('PRAGMA foreign_keys').get().foreign_keys,1);
 const pageId=db.pageId(0),ids=db.prepare('SELECT id FROM strokes ORDER BY order_index').all().map(r=>r.id);
 db.reorderPage(pageId,[ids[2],ids[0],ids[1]]);
 assert.deepEqual(db.prepare('SELECT id FROM strokes ORDER BY order_index').all().map(r=>r.id),[ids[2],ids[0],ids[1]]);
 assert.throws(()=>db.reorderPage(pageId,[ids[0]]),StrokeDbError);
 const added=db.addStroke(pageId,stroke(4));assert.ok(added>ids[2]);assert.equal(db.deleteStroke(added),true);
 db.close();
});
test('unknown stroke formats are kept; a violating database is unreadable, not fatal',()=>{
 const dir=temp(),file=path.join(dir,'s.sqlite'),db=createDatabase(file,{drawing:pane([stroke(1)])});
 db.db.prepare("INSERT INTO strokes(page_id,order_index,tool,color,width,format,point_count,points,x0,y0,x1,y1) VALUES(?,9,0,'#111111',1,99,1,x'00',0,0,0,0)").run(db.pageId(0));
 const good=db.readDrawing();assert.equal(good.unknownFormat,true);assert.equal(good.pages[0].strokes.length,2);
 db.db.exec("UPDATE meta SET value='\"nope\"' WHERE key='kind'");assert.ok(db.readDrawing().unreadable);assert.equal(db.problems().length,1);db.close();
});
test('a foreign or damaged database is refused',()=>{
 const dir=temp(),file=path.join(dir,'x.sqlite'),raw=new DatabaseSync(file);raw.exec('CREATE TABLE t(a)');raw.close();
 assert.throws(()=>openDatabase(file,{readOnly:true}),e=>e.code==='NOT_NOTEMIND');
 const ok=path.join(dir,'ok.sqlite'),db=createDatabase(ok,{drawing:pane([])});db.db.exec('PRAGMA user_version=2');db.close({atRest:false});
 assert.throws(()=>openDatabase(ok,{readOnly:true}),e=>e.code==='NEWER_SCHEMA');
 const extra=path.join(dir,'e.sqlite'),d2=createDatabase(extra,{drawing:pane([])});d2.db.exec('CREATE VIEW v AS SELECT 1');d2.close({atRest:false});
 assert.throws(()=>openDatabase(extra,{readOnly:true}),e=>e.code==='BAD_LAYOUT');
});
test('snapshot copy is checkpointed, at rest, and opens read-only',async()=>{
 const dir=temp(),db=createDatabase(path.join(dir,'s.sqlite'),{wal:true,drawing:pane([stroke(1)])});
 const copy=path.join(dir,'snap.sqlite');await db.snapshotTo(copy);
 assert.equal(new DatabaseSync(copy,{readOnly:true}).prepare('PRAGMA journal_mode').get().journal_mode,'delete');
 const r=openDatabase(copy,{readOnly:true});assert.equal(r.readDrawing().pages[0].strokes.length,1);r.close({atRest:false});
 db.addStroke(db.pageId(0),stroke(2));
 const vac=path.join(dir,'v.sqlite');await db.snapshotTo(vac,{vacuum:true});assert.equal(openDatabase(vac,{readOnly:true}).readDrawing().pages[0].strokes.length,2);
 db.close();
});
