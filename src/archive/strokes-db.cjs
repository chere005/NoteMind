'use strict';
// NoteMind stroke database (docs/NM-FORMAT-v2.md section 5): strokes/<ink-id>.sqlite holds the pen strokes of ONE drawing
// (or of one inked PDF). The id is the file name, not stored inside.
// Points are exact binary64 blobs; committed strokes are immutable, so an edit deletes a row and inserts another.
const fs=require('node:fs'),path=require('node:path'),{randomUUID,createHash}=require('node:crypto');
const {DatabaseSync,backup:sqliteBackup}=require('node:sqlite');
const APPLICATION_ID=0x4E4D494B,USER_VERSION=1,PAGE_SIZE=4096;
const MAX_STROKES_PER_PAGE=2000000,MAX_POINTS_PER_PAGE=2000000,MAX_PDF_PAGES=10000,MAX_JSON_BYTES=16*1024,MAX_DB_BYTES=150*1024*1024;
const INK_ID=/^[A-Za-z0-9_-]{1,64}$/,COLOR=/^#[0-9a-fA-F]{6}$/,BACKDROP=/^img\/[\w./ -]+$/,HASH=/^[a-f0-9]{64}$/;
const DDL=`
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
CREATE TABLE pages (
  id       INTEGER PRIMARY KEY,
  page     INTEGER NOT NULL UNIQUE,
  aspect   REAL    NOT NULL,
  extent_x REAL, extent_y REAL, extent_w REAL, extent_h REAL,
  paper    TEXT    NOT NULL DEFAULT '{}',
  backdrop TEXT
);
CREATE TABLE strokes (
  id          INTEGER PRIMARY KEY,
  page_id     INTEGER NOT NULL REFERENCES pages(id) ON DELETE CASCADE,
  order_index INTEGER NOT NULL,
  tool        INTEGER NOT NULL DEFAULT 0,
  color       TEXT    NOT NULL,
  width       REAL    NOT NULL,
  format      INTEGER NOT NULL,
  point_count INTEGER NOT NULL,
  points      BLOB    NOT NULL,
  x0 REAL NOT NULL, y0 REAL NOT NULL, x1 REAL NOT NULL, y1 REAL NOT NULL
);
CREATE UNIQUE INDEX strokes_order ON strokes (page_id, order_index);
`;
// The exact column order of section 5.2; a reader checks it.
const COLUMNS={
 meta:['key','value'],
 pages:['id','page','aspect','extent_x','extent_y','extent_w','extent_h','paper','backdrop'],
 strokes:['id','page_id','order_index','tool','color','width','format','point_count','points','x0','y0','x1','y1']
};
class StrokeDbError extends Error{constructor(code,message){super(message);this.name='StrokeDbError';this.code=code;}}
const finite=n=>typeof n==='number'&&Number.isFinite(n),coordinate=n=>finite(n)&&Number.isFinite(n*10000);
const formatSize=format=>format===1?16:format===2?24:0;

// ---------- point blobs ----------
// Sheet strokes use {colorHex,width,points:[{x,y}],pressures?}; the blob is the NMGFX2 point record, bit for bit.
function encodeStroke(stroke){
 if(!stroke||!COLOR.test(stroke.colorHex)||!coordinate(stroke.width)||stroke.width<=0||!Array.isArray(stroke.points))throw new StrokeDbError('INVALID_STROKE','Invalid stroke.');
 const pressures=stroke.pressures==null?null:stroke.pressures,count=stroke.points.length;
 if(pressures&&(!Array.isArray(pressures)||pressures.length!==count))throw new StrokeDbError('INVALID_STROKE','Invalid stroke pressures.');
 const stride=pressures?24:16,blob=Buffer.allocUnsafe(count*stride);let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity,at=0;
 for(let i=0;i<count;i++){
  const point=stroke.points[i];if(!point||!coordinate(point.x)||!coordinate(point.y))throw new StrokeDbError('INVALID_STROKE','Invalid stroke point.');
  blob.writeDoubleLE(point.x,at);blob.writeDoubleLE(point.y,at+8);at+=16;
  if(pressures){if(!finite(pressures[i]))throw new StrokeDbError('INVALID_STROKE','Invalid stroke pressure.');blob.writeDoubleLE(pressures[i],at);at+=8;}
  if(point.x<x0)x0=point.x;if(point.x>x1)x1=point.x;if(point.y<y0)y0=point.y;if(point.y>y1)y1=point.y;
 }
 if(!count){x0=y0=x1=y1=0;}
 const tool=stroke.tool===undefined?0:stroke.tool;if(!Number.isInteger(tool)||tool<0)throw new StrokeDbError('INVALID_STROKE','Invalid stroke tool.');
 return {tool,color:stroke.colorHex,width:stroke.width,format:pressures?2:1,point_count:count,points:blob,x0,y0,x1,y1};
}
// Returns {points,pressures?} or throws when the blob does not match its declared format and count.
function decodePoints(format,count,blob){
 const stride=formatSize(format);
 if(!stride)throw new StrokeDbError('UNKNOWN_FORMAT','Unknown point format '+format+'.');
 if(!Number.isInteger(count)||count<0||!(blob instanceof Uint8Array)||blob.length!==count*stride)throw new StrokeDbError('INVALID_STROKE','Stroke points do not match their size.');
 const view=new DataView(blob.buffer,blob.byteOffset,blob.byteLength),points=new Array(count),pressures=format===2?new Array(count):null;let at=0;
 for(let i=0;i<count;i++){
  const x=view.getFloat64(at,true),y=view.getFloat64(at+8,true);at+=16;
  if(!coordinate(x)||!coordinate(y))throw new StrokeDbError('INVALID_STROKE','Invalid stroke point.');
  points[i]={x,y};
  if(pressures){const p=view.getFloat64(at,true);at+=8;if(!finite(p))throw new StrokeDbError('INVALID_STROKE','Invalid stroke pressure.');pressures[i]=p;}
 }
 return pressures?{points,pressures}:{points};
}
function boundsOf(points){let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;for(const p of points){if(p.x<x0)x0=p.x;if(p.x>x1)x1=p.x;if(p.y<y0)y0=p.y;if(p.y>y1)y1=p.y;}return points.length?{x0,y0,x1,y1}:{x0:0,y0:0,x1:0,y1:0};}

// ---------- JSON columns ----------
function jsonObject(text,what){
 if(text===null||text===undefined)return null;
 if(typeof text!=='string'||Buffer.byteLength(text)>MAX_JSON_BYTES)throw new StrokeDbError('INVALID_DRAWING',what+' is too large.');
 let value;try{value=JSON.parse(text);}catch{throw new StrokeDbError('INVALID_DRAWING',what+' is not JSON.');}
 if(!value||typeof value!=='object'||Array.isArray(value))throw new StrokeDbError('INVALID_DRAWING',what+' is not an object.');
 return value;
}
const jsonText=(value,what)=>{if(value===undefined||value===null)return null;const text=typeof value==='string'?value:JSON.stringify(value);jsonObject(text,what);return text;};

// ---------- opening, layout checks (section 5.7) ----------
function layoutProblem(db){
 const rows=db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema").all();
 const allowed=new Set(['meta','pages','strokes']);
 for(const row of rows){
  if(row.type==='table'){if(!allowed.has(row.name)||/WITHOUT\s+ROWID|VIRTUAL/i.test(row.sql||''))return 'Unexpected table '+row.name+'.';}
  else if(row.type==='index'){if(row.sql!==null&&row.name!=='strokes_order')return 'Unexpected index '+row.name+'.';}
  else return 'Unexpected '+row.type+' '+row.name+'.';
 }
 for(const [table,columns] of Object.entries(COLUMNS)){
  const actual=db.prepare('PRAGMA table_info('+table+')').all().map(column=>column.name);
  if(actual.length!==columns.length||actual.some((name,index)=>name!==columns[index]))return 'Table '+table+' has the wrong columns.';
 }
 return null;
}
function verifyOpen(db,{quick=true}={}){
 if(db.prepare('PRAGMA application_id').get().application_id!==APPLICATION_ID)throw new StrokeDbError('NOT_NOTEMIND','This is not a NoteMind stroke database.');
 const version=db.prepare('PRAGMA user_version').get().user_version;
 if(version>USER_VERSION)throw new StrokeDbError('NEWER_SCHEMA','This stroke database was written by a newer NoteMind.');
 if(version!==USER_VERSION)throw new StrokeDbError('BAD_LAYOUT','Unsupported stroke database version.');
 const problem=layoutProblem(db);if(problem)throw new StrokeDbError('BAD_LAYOUT',problem);
 if(quick&&db.prepare('PRAGMA quick_check(1)').get().quick_check!=='ok')throw new StrokeDbError('DAMAGED','The stroke database is damaged.');
}
function configure(db,{readOnly}){
 db.exec('PRAGMA trusted_schema=OFF;PRAGMA busy_timeout=5000;');
 // SQLite does not enforce foreign keys unless asked, per connection. Writers also delete explicitly (section 5.6).
 if(!readOnly)db.exec('PRAGMA foreign_keys=ON;');
 else db.exec('PRAGMA query_only=ON;');
}
// A drawing is {kind:'pane'|'pdf', name, sourceHash, pageCount, extra, meta (unknown keys), pages:[...]}.
function checkHeader(drawing){
 if(!drawing)throw new StrokeDbError('INVALID_DRAWING','Missing drawing.');
 if(drawing.kind==='pane'){if(drawing.sourceHash||drawing.pageCount)throw new StrokeDbError('INVALID_DRAWING','A pane has no source hash.');}
 else if(drawing.kind==='pdf'){if(!HASH.test(drawing.sourceHash||'')||!Number.isInteger(drawing.pageCount)||drawing.pageCount<1||drawing.pageCount>MAX_PDF_PAGES)throw new StrokeDbError('INVALID_DRAWING','Invalid PDF ink header.');}
 else throw new StrokeDbError('INVALID_DRAWING','Unknown drawing kind.');
}
function checkPage(drawing,page){
 if(drawing.kind==='pane'){if(page.page!==0||!finite(page.aspect)||page.aspect<.1||page.aspect>10)throw new StrokeDbError('INVALID_DRAWING','Invalid pane page.');}
 else if(!Number.isInteger(page.page)||page.page<1||page.page>drawing.pageCount||!finite(page.aspect)||page.aspect<=0||page.aspect>1000000)throw new StrokeDbError('INVALID_DRAWING','Invalid PDF page.');
 const e=page.extent;
 if(e){if(![e.x,e.y,e.width,e.height].every(coordinate)||e.x>0||e.y>0||e.width<1||e.height<1||e.x+e.width<1||e.y+e.height<1)throw new StrokeDbError('INVALID_DRAWING','Invalid paper extent.');}
 if(page.backdrop!=null&&(typeof page.backdrop!=='string'||!BACKDROP.test(page.backdrop)))throw new StrokeDbError('INVALID_DRAWING','Invalid backdrop name.');
}
const metaRows=drawing=>{
 const rows={kind:JSON.stringify(drawing.kind),name:JSON.stringify(drawing.name||'')};
 if(drawing.kind==='pdf'){rows.source_hash=JSON.stringify(drawing.sourceHash);rows.page_count=JSON.stringify(drawing.pageCount);}
 const extra=jsonText(drawing.extra,'extra');if(extra!==null)rows.extra=extra;
 if(drawing.generator)rows.generator=JSON.stringify(drawing.generator);
 return rows;
};
const OWN_META=['kind','name','source_hash','page_count','extra','generator'];
// Create a new database holding `drawing` (or just its meta when pages are omitted). The id is the file name, not stored.
function createDatabase(file,{wal=false,drawing}={}){
 fs.mkdirSync(path.dirname(file),{recursive:true});
 if(fs.existsSync(file))throw new StrokeDbError('EXISTS','The stroke database already exists.');
 if(drawing)checkHeader(drawing);
 const db=new DatabaseSync(file,{allowExtension:false});
 try{
  db.exec('PRAGMA page_size='+PAGE_SIZE+";PRAGMA encoding='UTF-8';PRAGMA auto_vacuum=NONE;");
  db.exec('BEGIN');db.exec(DDL);db.exec('PRAGMA application_id='+APPLICATION_ID+';PRAGMA user_version='+USER_VERSION+';');db.exec('COMMIT');
  configure(db,{readOnly:false});
  if(wal)db.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA wal_autocheckpoint=1000;');
  else db.exec('PRAGMA journal_mode=DELETE;PRAGMA synchronous=FULL;');
  const handle=new StrokeDb(db,file,{wal});
  if(drawing)handle.putDrawing(drawing);
  return handle;
 }catch(error){try{db.close();}catch{}for(const suffix of ['','-wal','-shm'])try{fs.rmSync(file+suffix,{force:true});}catch{}throw error;}
}
function openDatabase(file,{readOnly=false,wal=false,quick=true}={}){
 let size;try{size=fs.statSync(file).size;}catch{throw new StrokeDbError('MISSING','The stroke database is missing.');}
 if(size>MAX_DB_BYTES)throw new StrokeDbError('TOO_LARGE','The stroke database is too large.');
 const db=new DatabaseSync(file,{readOnly,allowExtension:false});
 try{
  db.exec('PRAGMA trusted_schema=OFF;');
  verifyOpen(db,{quick});
  configure(db,{readOnly});
  if(!readOnly&&wal)db.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA wal_autocheckpoint=1000;');
  return new StrokeDb(db,file,{wal:!readOnly&&wal,readOnly});
 }catch(error){try{db.close();}catch{}if(error instanceof StrokeDbError)throw error;throw new StrokeDbError('DAMAGED','The stroke database could not be read: '+error.message);}
}
class StrokeDb{
 constructor(db,file,{wal=false,readOnly=false}={}){this.db=db;this.file=file;this.wal=wal;this.readOnly=readOnly;this.closed=false;this.statements=new Map();}
 prepare(sql){let statement=this.statements.get(sql);if(!statement){statement=this.db.prepare(sql);this.statements.set(sql,statement);}return statement;}
 transaction(fn){
  this.db.exec('BEGIN IMMEDIATE');
  try{const result=fn();this.db.exec('COMMIT');return result;}catch(error){try{this.db.exec('ROLLBACK');}catch{}throw error;}
 }
 getMeta(key){const row=this.prepare('SELECT value FROM meta WHERE key=?').get(key);return row?JSON.parse(row.value):undefined;}
 setMeta(key,value){this.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,JSON.stringify(value));}
 allMeta(){return Object.fromEntries(this.prepare('SELECT key,value FROM meta').all().map(row=>[row.key,JSON.parse(row.value)]));}
 // Section 5.6 (6): a database that violates the invariants is unreadable (the drawing), never the whole document.
 readDrawing({strokes=true}={}){
  const meta={};
  try{for(const row of this.prepare('SELECT key,value FROM meta').all())meta[row.key]=JSON.parse(row.value);}catch{return {unreadable:'The drawing properties are damaged.',pages:[]};}
  const drawing={kind:meta.kind,name:typeof meta.name==='string'?meta.name:'',sourceHash:meta.source_hash??null,pageCount:meta.page_count??null,extra:meta.extra??null,generator:meta.generator,meta,pages:[],unknownFormat:false};
  try{
   if(drawing.extra!==null&&(typeof drawing.extra!=='object'||Array.isArray(drawing.extra)||Buffer.byteLength(JSON.stringify(drawing.extra))>MAX_JSON_BYTES))throw new StrokeDbError('INVALID_DRAWING','extra is not an object.');
   checkHeader(drawing);
   let points=0;
   for(const page of this.prepare('SELECT * FROM pages ORDER BY page').all()){
    const extent=page.extent_x===null?undefined:{x:page.extent_x,y:page.extent_y,width:page.extent_w,height:page.extent_h};
    const value={rowId:page.id,page:page.page,aspect:page.aspect,extent,paper:page.paper,backdrop:page.backdrop,strokes:[]};
    checkPage(drawing,value);jsonObject(page.paper,'paper');
    if(strokes){
     let count=0;
     for(const stroke of this.prepare('SELECT * FROM strokes WHERE page_id=? ORDER BY order_index').iterate(page.id)){
      if(++count>MAX_STROKES_PER_PAGE||(points+=stroke.point_count)>MAX_POINTS_PER_PAGE)throw new StrokeDbError('INVALID_DRAWING','Too many strokes.');
      if(!formatSize(stroke.format)){drawing.unknownFormat=true;value.strokes.push({rowId:stroke.id,unknown:true,format:stroke.format,orderIndex:stroke.order_index,tool:stroke.tool,colorHex:stroke.color,width:stroke.width});continue;}
      if(!COLOR.test(stroke.color)||!coordinate(stroke.width)||stroke.width<=0)throw new StrokeDbError('INVALID_DRAWING','Invalid stroke.');
      const decoded=decodePoints(stroke.format,stroke.point_count,stroke.points);
      // Bounds are a cache; a reader recomputes them from the points.
      value.strokes.push({rowId:stroke.id,orderIndex:stroke.order_index,tool:stroke.tool,colorHex:stroke.color,width:stroke.width,...decoded,bounds:boundsOf(decoded.points)});
     }
    }
    drawing.pages.push(value);
   }
  }catch(error){if(error instanceof StrokeDbError){drawing.unreadable=error.message;return drawing;}throw error;}
  return drawing;
 }
 // Replaces the drawing's pages and strokes (and its own meta keys) in one transaction; unknown meta keys stay.
 putDrawing(drawing){
  checkHeader(drawing);
  const rows=metaRows(drawing);
  for(const page of drawing.pages||[])checkPage(drawing,page);
  return this.transaction(()=>{
   this.prepare('DELETE FROM strokes').run();this.prepare('DELETE FROM pages').run();
   for(const key of OWN_META)if(!(key in rows))this.prepare('DELETE FROM meta WHERE key=?').run(key);
   for(const [key,value] of Object.entries(rows))this.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);
   const seen=new Set();
   for(const page of drawing.pages||[]){
    if(seen.has(page.page))throw new StrokeDbError('INVALID_DRAWING','Duplicate page.');seen.add(page.page);
    const paper=jsonText(page.paper===undefined?'{}':page.paper,'paper')??'{}',e=page.extent;
    const pageId=Number(this.prepare('INSERT INTO pages(page,aspect,extent_x,extent_y,extent_w,extent_h,paper,backdrop) VALUES(?,?,?,?,?,?,?,?)').run(page.page,page.aspect,e?e.x:null,e?e.y:null,e?e.width:null,e?e.height:null,paper,page.backdrop??null).lastInsertRowid);
    let order=0,points=0;if((page.strokes||[]).length>MAX_STROKES_PER_PAGE)throw new StrokeDbError('INVALID_DRAWING','Too many strokes.');
    for(const stroke of page.strokes||[]){
     if(stroke.unknown)continue;
     const row=encodeStroke(stroke);if((points+=row.point_count)>MAX_POINTS_PER_PAGE)throw new StrokeDbError('INVALID_DRAWING','Too many points.');
     this.insertRow(pageId,stroke.orderIndex??order,row);order=(stroke.orderIndex??order)+1;
    }
   }
  });
 }
 insertRow(pageId,orderIndex,row){
  return Number(this.prepare('INSERT INTO strokes(page_id,order_index,tool,color,width,format,point_count,points,x0,y0,x1,y1) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(pageId,orderIndex,row.tool,row.color,row.width,row.format,row.point_count,row.points,row.x0,row.y0,row.x1,row.y1).lastInsertRowid);
 }
 pageId(page){const row=this.prepare('SELECT id FROM pages WHERE page=?').get(page);return row?row.id:null;}
 // One committed stroke, one small transaction (section 7.1). Returns the stable row id.
 addStroke(pageId,stroke){
  const row=encodeStroke(stroke);
  return this.transaction(()=>{
   const last=this.prepare('SELECT MAX(order_index) AS m FROM strokes WHERE page_id=?').get(pageId).m;
   return this.insertRow(pageId,last===null?0:last+1,row);
  });
 }
 deleteStroke(rowId){return Number(this.prepare('DELETE FROM strokes WHERE id=?').run(rowId).changes)>0;}
 // Re-order a whole page without colliding on the unique (page_id, order_index) index: park every row on a negative value first.
 reorderPage(pageId,rowIds){
  const current=this.prepare('SELECT id FROM strokes WHERE page_id=?').all(pageId).map(row=>row.id);
  if(current.length!==rowIds.length||new Set(rowIds).size!==rowIds.length||!rowIds.every(id=>current.includes(id)))throw new StrokeDbError('INVALID_DRAWING','Reordering needs every stroke of the page.');
  this.transaction(()=>{
   const park=this.prepare('UPDATE strokes SET order_index=? WHERE id=?'),place=this.prepare('UPDATE strokes SET order_index=? WHERE id=?');
   rowIds.forEach((id,index)=>park.run(-1-index,id));rowIds.forEach((id,index)=>place.run(index,id));
  });
 }
 // Invariants over the whole file: [] when sound.
 problems(){
  const drawing=this.readDrawing({strokes:true}),bad=[];
  if(drawing.unreadable)bad.push({reason:drawing.unreadable});
  const orphan=this.db.prepare('SELECT COUNT(*) AS n FROM strokes WHERE page_id NOT IN (SELECT id FROM pages)').get().n;
  if(orphan)bad.push({reason:'Strokes without a page.'});
  return bad;
 }
 checkpoint(mode='TRUNCATE'){return this.db.prepare('PRAGMA wal_checkpoint('+mode+')').get();}
 // A consistent copy of the database, self-contained and at rest (journal mode DELETE, no -wal/-shm).
 // Cheap route: checkpoint, copy the file, mark the copy's header as rollback-journal. A busy checkpoint falls back to the backup API.
 async snapshotTo(destination,{vacuum=false}={}){
  fs.mkdirSync(path.dirname(destination),{recursive:true});fs.rmSync(destination,{force:true});
  if(vacuum){this.db.exec("VACUUM INTO '"+destination.replace(/'/g,"''")+"'");return restHeader(destination);}
  let copied=false;
  if(this.wal){const result=this.checkpoint('TRUNCATE');if(result&&Number(result.busy)===0&&Number(result.log)<=Number(result.checkpointed)){fs.copyFileSync(this.file,destination);copied=true;}}
  else{fs.copyFileSync(this.file,destination);copied=true;}
  if(!copied){await sqliteBackup(this.db,destination,{rate:256});}
  return restHeader(destination);
 }
 // Close for good. `atRest`: checkpoint and return to journal_mode=DELETE so no companion files remain.
 close({atRest=true}={}){
  if(this.closed)return;this.closed=true;
  try{if(atRest&&!this.readOnly){this.checkpoint('TRUNCATE');this.db.exec('PRAGMA journal_mode=DELETE');}}finally{this.statements.clear();this.db.close();}
 }
}

// Set the file header's read/write versions to the rollback-journal values (1); valid only for a checkpointed database with no -wal.
function restHeader(file){
 const handle=fs.openSync(file,'r+');
 try{const header=Buffer.alloc(2);fs.readSync(handle,header,0,2,18);if(header[0]!==1||header[1]!==1){fs.writeSync(handle,Buffer.from([1,1]),0,2,18);fs.fsyncSync(handle);}}finally{fs.closeSync(handle);}
 for(const suffix of ['-wal','-shm','-journal'])fs.rmSync(file+suffix,{force:true});
 return file;
}
// ---------- per-stroke update (section 5.3: rows are immutable; an edit deletes the row and inserts another) ----------
// The page's strokes become those of `wanted`: the ones that are gone are deleted, the new ones inserted, every other row keeps its id and points.
// A stroke in memory has no tool, so a row with one this version does not know keeps it.
function syncStrokes(handle,pageId,strokes){
 const wanted=(strokes||[]).filter(stroke=>!stroke.unknown).map(stroke=>({row:encodeStroke(stroke),tool:stroke.tool}));
 if(wanted.length>MAX_STROKES_PER_PAGE||wanted.reduce((sum,{row})=>sum+row.point_count,0)>MAX_POINTS_PER_PAGE)throw new StrokeDbError('INVALID_DRAWING','Too many strokes.');
 const digest=row=>row.color+'|'+row.width+'|'+row.format+'|'+row.point_count+'|'+createHash('sha256').update(row.points).digest('hex');
 const rows=handle.prepare('SELECT id,order_index,tool,color,width,format,point_count,points FROM strokes WHERE page_id=? ORDER BY order_index').all(pageId);
 const pool=new Map();for(const row of rows){const key=digest(row);(pool.get(key)||pool.set(key,[]).get(key)).push(row);}
 const plan=wanted.map(({row,tool})=>{const queue=pool.get(digest(row))||[],at=tool===undefined?0:queue.findIndex(old=>old.tool===tool);return at>=0&&at<queue.length?{keep:queue.splice(at,1)[0]}:{insert:row};});
 const removed=[...pool.values()].flat();
 for(const row of removed)handle.prepare('DELETE FROM strokes WHERE id=?').run(row.id);
 // Retained rows keep their order_index when their relative order is unchanged and the new rows fit in the gaps between them
 // (gaps are allowed); otherwise the page is renumbered 0..n-1 in two passes (park on negative values, then place).
 const keptOrder=plan.filter(item=>item.keep).map(item=>item.keep.order_index);
 let increasing=keptOrder.every((value,index)=>index===0||value>keptOrder[index-1]);
 const assigned=new Array(plan.length);
 if(increasing){
  let at=0;
  while(at<plan.length&&increasing){
   if(plan[at].keep){assigned[at]=plan[at].keep.order_index;at++;continue;}
   let end=at;while(end<plan.length&&!plan[end].keep)end++;
   const low=at===0?-1:assigned[at-1],high=end===plan.length?Infinity:plan[end].keep.order_index;
   if(high-low-1<end-at){increasing=false;break;}
   for(let i=at;i<end;i++)assigned[i]=low+1+(i-at);
   at=end;
  }
 }
 let renumbered=false;
 if(!increasing){
  renumbered=true;
  const park=handle.prepare('UPDATE strokes SET order_index=? WHERE id=?');let i=0;
  for(const item of plan)if(item.keep)park.run(-1-(i++),item.keep.id);
  plan.forEach((item,index)=>{assigned[index]=index;});
  const place=handle.prepare('UPDATE strokes SET order_index=? WHERE id=?');
  plan.forEach((item,index)=>{if(item.keep)place.run(index,item.keep.id);});
 }
 let inserted=0;plan.forEach((item,index)=>{if(item.insert){handle.insertRow(pageId,assigned[index],item.insert);inserted++;}});
 return {inserted,deleted:removed.length,renumbered};
}
// The page's own row, written only where it differs; its id is returned.
function syncPageRow(handle,old,page){
 const e=page.extent,paper=jsonText(page.paper===undefined?'{}':page.paper,'paper')??'{}',values=[page.aspect,e?e.x:null,e?e.y:null,e?e.width:null,e?e.height:null,paper,page.backdrop??null];
 if(!old)return Number(handle.prepare('INSERT INTO pages(page,aspect,extent_x,extent_y,extent_w,extent_h,paper,backdrop) VALUES(?,?,?,?,?,?,?,?)').run(page.page,...values).lastInsertRowid);
 if([old.aspect,old.extent_x,old.extent_y,old.extent_w,old.extent_h,old.paper,old.backdrop].some((value,index)=>(value??null)!==values[index]))handle.prepare('UPDATE pages SET aspect=?,extent_x=?,extent_y=?,extent_w=?,extent_h=?,paper=?,backdrop=? WHERE id=?').run(...values,old.id);
 return old.id;
}
// Keys this version does not use stay, and so does `extra`, which it does not read into memory (section 5.3).
function syncMeta(handle,drawing){
 const wanted=metaRows(drawing);
 for(const key of OWN_META)if(!(key in wanted)&&key!=='extra')handle.prepare('DELETE FROM meta WHERE key=?').run(key);
 for(const [key,value] of Object.entries(wanted)){const old=handle.prepare('SELECT value FROM meta WHERE key=?').get(key);if(!old||old.value!==value)handle.prepare('INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value').run(key,value);}
}
// Verified on opening (section 5.7). `run` returns null for a database it may not change; so does this for one that cannot be read. Nothing is changed then.
function updating(file,run){
 let handle;try{handle=openDatabase(file,{readOnly:false,wal:false,quick:true});}catch{return null;}
 try{
  if(handle.prepare('SELECT COUNT(*) AS n FROM strokes WHERE page_id NOT IN (SELECT id FROM pages)').get().n)return null;
  return run(handle);
 }catch(error){if(error.code!=='NEWER_STROKES'&&(error instanceof StrokeDbError||/SQLITE|constraint|database/i.test(error.message)))return null;throw error;}
 finally{
  try{const free=Number(handle.db.prepare('PRAGMA freelist_count').get().freelist_count),total=Number(handle.db.prepare('PRAGMA page_count').get().page_count);if(free>=16&&free*4>total)handle.db.exec('VACUUM');}catch{}
  handle.close({atRest:false});
  for(const suffix of ['-wal','-shm','-journal'])fs.rmSync(file+suffix,{force:true});
 }
}
// Bring the single-page `pane` database at `file` to `drawing`. It must be a plain version 1 pane with only page 0 and only known point formats;
// otherwise nothing is changed and null is returned: the caller leaves that database as it is and gives the drawing another one.
function updateDatabase(file,drawing){
 if(!drawing||drawing.kind!=='pane'||(drawing.pages||[]).length!==1||drawing.pages[0].page!==0)return null;
 return updating(file,handle=>{
  if(handle.getMeta('kind')!=='pane')return null;
  const pages=handle.prepare('SELECT * FROM pages').all();if(pages.length>1||pages.some(page=>page.page!==0))return null;
  if(handle.prepare('SELECT COUNT(*) AS n FROM strokes WHERE format NOT IN (1,2)').get().n)return null;
  checkHeader(drawing);const page=drawing.pages[0];checkPage(drawing,page);
  return handle.transaction(()=>{const id=syncPageRow(handle,pages[0],page);syncMeta(handle,drawing);return syncStrokes(handle,id,page.strokes);});
 });
}
// The same for the ink of one PDF: the pages in `put` are written, the ones in `drop` go, every other page of the database stays as it is. `keep` are
// pages that must be in it already. null: the database cannot be read, is another PDF's, or lacks one of those. `absent` pages are only looked for.
// A page with strokes of a newer version is not changed (section 5.4): writing on it is refused.
function updatePdf(file,{name,sourceHash,pageCount=1,put=[],keep=[],drop=[],absent=[],generator}){
 return updating(file,handle=>{
  if(handle.getMeta('kind')!=='pdf'||handle.getMeta('source_hash')!==sourceHash)return null;
  const rows=new Map(handle.prepare('SELECT * FROM pages').all().map(row=>[row.page,row]));if(keep.some(page=>!rows.has(page)))return null;
  const newer=page=>rows.has(page)&&handle.prepare('SELECT COUNT(*) AS n FROM strokes WHERE page_id=? AND format NOT IN (1,2)').get(rows.get(page).id).n>0;
  for(const {page} of put)if(newer(page))throw Object.assign(new StrokeDbError('NEWER_STROKES','Page '+page+' has ink of a newer NoteMind.'),{page});
  const had=handle.getMeta('page_count'),drawing={kind:'pdf',name,sourceHash,pageCount:Math.max(pageCount,Number.isInteger(had)?had:1),generator};
  checkHeader(drawing);for(const page of put)checkPage(drawing,page);
  return handle.transaction(()=>{
   syncMeta(handle,drawing);const done={inserted:0,deleted:0,missing:absent.filter(page=>!rows.has(page))};
   for(const page of put){const {inserted,deleted}=syncStrokes(handle,syncPageRow(handle,rows.get(page.page),page),page.strokes);done.inserted+=inserted;done.deleted+=deleted;}
   for(const page of drop)if(rows.has(page)&&!newer(page)){done.deleted+=Number(handle.prepare('DELETE FROM strokes WHERE page_id=?').run(rows.get(page).id).changes);handle.prepare('DELETE FROM pages WHERE id=?').run(rows.get(page).id);}
   return done;
  });
 });
}
// Validate a database file on disk without keeping it open (section 5.7): throws a StrokeDbError.
function verifyFile(file){const db=openDatabase(file,{readOnly:true});try{return db.problems();}finally{db.close({atRest:false});}}
const newInkId=()=>randomUUID();
module.exports={APPLICATION_ID,USER_VERSION,PAGE_SIZE,DDL,COLUMNS,INK_ID,StrokeDb,StrokeDbError,createDatabase,openDatabase,updateDatabase,updatePdf,verifyFile,verifyOpen,encodeStroke,decodePoints,boundsOf,newInkId,restHeader,MAX_DB_BYTES};
