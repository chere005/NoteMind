'use strict';
// The lock beside a password protected Notepad (shared/lock-glyph.js, main/lock-menu-icon.cjs) and where its state comes from:
// the library record, the Welcome window's rows (the file's first bytes) and the change notice behind the Open Recent menus.
// The windows themselves are checked by lock-icon-app.test.cjs.
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),Module=require('node:module');
const lock=require('../src/shared/lock-glyph.js'),menuIcon=require('../src/main/lock-menu-icon.cjs');
const seal=require('../src/archive/nm-seal.cjs'),{NmSessions}=require('../src/archive/nm-session.cjs'),{createRecovery}=require('../src/archive/nm-recovery.cjs'),{createProtect}=require('../src/main/protect.cjs'),{NotesStore}=require('../src/main/notes-store.cjs');

// Just enough of a document for the badge: elements with attributes, class lists, children and innerHTML.
function fakeDocument(){
 const make=tag=>{const node={tagName:tag.toUpperCase(),attributes:{},children:[],parent:null,className:'',title:'',innerHTML:'',
  setAttribute(name,value){this.attributes[name]=String(value);},getAttribute(name){return this.attributes[name]??null;},
  get classList(){const node=this;return {contains:name=>node.className.split(/\s+/).includes(name)};},
  append(...nodes){for(const child of nodes){child.parent=this;this.children.push(child);}},
  remove(){if(this.parent)this.parent.children.splice(this.parent.children.indexOf(this),1);this.parent=null;}};return node;};
 return {createElement:make};
}

test('the badge is one image named Password protected, with that tooltip, drawn in the icon set\'s stroke style',()=>{
 const doc=fakeDocument(),badge=lock.badge(12,doc);
 assert.equal(lock.LABEL,'Password protected');
 assert.equal(badge.className,'lock-badge');
 assert.equal(badge.getAttribute('role'),'img');
 assert.equal(badge.getAttribute('aria-label'),'Password protected');
 assert.equal(badge.title,'Password protected');
 assert.match(badge.innerHTML,/^<svg class="wm-icon lock-glyph" width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">/);
 assert.ok(badge.innerHTML.includes(lock.PATHS));
 assert.match(lock.svg(11),/width="11" height="11"/);
 // The shell's own icons share the frame, so the lock sits with them.
 const shell=fs.readFileSync(require.resolve('../src/renderer/shell.js'),'utf8');
 assert.ok(shell.includes('viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"'));
});

test('marking a row adds one lock for a protected Notepad, none for a plain one, and follows a change either way',()=>{
 const doc=fakeDocument(),line=doc.createElement('div'),title=doc.createElement('div');title.className='title';line.append(title);
 assert.equal(lock.mark(line,false,12,doc),null);
 assert.equal(line.children.length,1,'a plain Notepad gets nothing');
 const first=lock.mark(line,true,12,doc);
 assert.equal(line.children.length,2);assert.equal(line.children[1],first);assert.equal(line.children[0],title,'after the name');
 assert.equal(lock.mark(line,true,12,doc),first,'drawn again, still one');
 assert.equal(line.children.filter(child=>child.className==='lock-badge').length,1);
 const extra=lock.badge(12,doc);line.append(extra);
 lock.mark(line,true,12,doc);
 assert.equal(line.children.filter(child=>child.className==='lock-badge').length,1,'a stray second lock goes');
 lock.mark(line,false,12,doc);
 assert.deepEqual(line.children,[title],'the password removed: the lock goes');
 assert.equal(lock.mark(null,true,12,doc),null);
});

test('the menu lock is the same outline, transparent around it and hollow inside',()=>{
 const {width,height,pixels}=menuIcon.bitmap(2),alpha=(x,y)=>pixels[(y*width+x)*4+3];
 assert.equal(width,32);assert.equal(height,32);
 for(let i=0;i<pixels.length;i+=4)assert.equal(pixels[i]+pixels[i+1]+pixels[i+2],0,'black, coloured by the menu as a template');
 assert.ok(alpha(16,27)>200,'the bottom edge of the body');
 assert.ok(alpha(7,21)>200&&alpha(24,21)>200,'its sides');
 assert.ok(alpha(16,6)>200,'the top of the shackle');
 assert.equal(alpha(16,21),0,'the body is hollow');
 assert.equal(alpha(16,11),0,'so is the shackle');
 for(const [x,y] of [[0,0],[31,0],[0,31],[31,31],[16,1]])assert.equal(alpha(x,y),0,'clear at '+x+','+y);
 for(let y=0;y<32;y++)for(let x=0;x<16;x++)assert.ok(Math.abs(alpha(x,y)-alpha(31-x,y))<=1,'symmetric at '+x+','+y);
 assert.ok(menuIcon.distance(8,13.75)<0.01&&menuIcon.distance(8,3)<0.01&&menuIcon.distance(5.5,6.5)<0.01,'the centre lines of shared/lock-glyph.js');
 assert.match(lock.PATHS,/x="3.5" y="7.25" width="9" height="6.5" rx="1.5"/);
 assert.match(lock.PATHS,/M5.5 7.25V5.5a2.5 2.5 0 0 1 5 0v1.75/);
 let made=0;const image={setTemplateImage(value){this.template=value;}};
 const native={createFromBitmap(buffer,options){made++;assert.equal(buffer.length,32*32*4);assert.deepEqual(options,{width:32,height:32,scaleFactor:2});return image;}};
 assert.equal(menuIcon.lockMenuIcon(native,'darwin'),image);assert.equal(image.template,true);
 assert.equal(menuIcon.lockMenuIcon(native,'darwin'),image);assert.equal(made,1,'made once');
});

test('off macOS the menu lock is a middle grey that reads on a light and a dark menu',()=>{
 const black=menuIcon.bitmap(2),grey=menuIcon.bitmap(2,menuIcon.GREY);
 for(let i=0;i<grey.pixels.length;i+=4){
  assert.equal(grey.pixels[i+3],black.pixels[i+3],'the same outline');
  if(grey.pixels[i+3])assert.deepEqual([...grey.pixels.subarray(i,i+3)],[menuIcon.GREY,menuIcon.GREY,menuIcon.GREY]);
 }
 const luminance=v=>{const c=v/255;return c<=0.03928?c/12.92:((c+0.055)/1.055)**2.4;},ratio=(a,b)=>(Math.max(a,b)+0.05)/(Math.min(a,b)+0.05),lock=luminance(menuIcon.GREY);
 assert.ok(ratio(lock,1)>=3,'on a white menu');
 assert.ok(ratio(lock,luminance(0x2b))>=3,'on a dark menu (#2B2B2B)');
 const images=[],native={createFromBitmap(buffer){const image={buffer,setTemplateImage(){this.template=true;}};images.push(image);return image;}};
 const win=menuIcon.lockMenuIcon(native,'win32');
 assert.equal(win.template,undefined,'not a template: Windows and Linux draw it as it is');
 assert.ok(win.buffer.some((v,i)=>i%4===0&&v===menuIcon.GREY));
 const blank=menuIcon.blankMenuIcon(native,'win32');
 assert.equal(blank.buffer.length,32*32*4);assert.ok(blank.buffer.every(v=>v===0),'the clear image is empty');
});

test('in an Open Recent list with a protected file every entry has an image of the same size, so the names line up',()=>{
 const native={createFromBitmap(buffer,options){return {options,empty:buffer.every(v=>v===0),setTemplateImage(){}};}};
 const locked=new Set(['/a/Diary.nm']),sealed=file=>locked.has(file);
 const icons=menuIcon.recentIcons(['/a/Plan.nm','/a/Diary.nm','/a/Notes.md'],sealed,native,'darwin');
 assert.equal(icons[1].icon.empty,false);assert.equal(icons[1].toolTip,'Password protected');
 for(const i of [0,2]){assert.equal(icons[i].icon.empty,true);assert.equal(icons[i].toolTip,undefined);assert.deepEqual(icons[i].icon.options,icons[1].icon.options);}
 assert.deepEqual(menuIcon.recentIcons(['/a/Plan.nm','/a/Notes.md'],sealed,native,'darwin'),[{},{}],'a list with no protected file has no images');
});

test('which recent files are protected is read once per file version, never for a file that is not on this Mac',async t=>{
 const {createSealedFiles}=require('../src/main/sealed-files.cjs');
 const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'nm-sealed-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const locked=path.join(dir,'Diary.nm'),plain=path.join(dir,'Plan.nm'),text=path.join(dir,'Readme.md');
 fs.writeFileSync(locked,'x');fs.writeFileSync(plain,'PK');fs.writeFileSync(text,'NMSEAL');
 const reads=[],read=async file=>{reads.push(path.basename(file));return fs.readFileSync(file,'utf8').startsWith('NMSEAL')?'id':null;};
 const files=createSealedFiles({read,platform:'linux'});
 fs.writeFileSync(locked,'NMSEAL');
 assert.equal(await files.isSealed(locked),true);
 assert.equal(await files.isSealed(plain),false);
 assert.equal(await files.isSealed(text),false,'only NoteMind files and projects');
 assert.equal(await files.isSealed(path.join(dir,'Gone.nm')),false);
 assert.deepEqual(reads,['Diary.nm','Plan.nm']);
 for(let i=0;i<5;i++){await files.isSealed(locked);await files.isSealed(plain);}
 assert.equal(reads.length,2,'listed again: a stat each, no read');
 fs.writeFileSync(plain,'NMSEAL protected now');const later=new Date(Date.now()+5000);fs.utimesSync(plain,later,later);
 assert.equal(await files.isSealed(plain),true,'a changed file is read again');
 assert.deepEqual(reads,['Diary.nm','Plan.nm','Plan.nm']);
 fs.renameSync(locked,path.join(dir,'Journal.nm'));
 assert.equal(await files.isSealed(locked),false,'renamed away: no lock at the old name');
 assert.equal(await files.isSealed(path.join(dir,'Journal.nm')),true);
 // An iCloud file kept only in the cloud: it has a size but no blocks on this Mac, and opening it would download it.
 const cloud=createSealedFiles({read,platform:'darwin',stat:async()=>({isFile:()=>true,size:4096,blocks:0,mtimeMs:1,ino:9})});
 const before=reads.length;
 assert.equal(await cloud.isSealed(path.join(dir,'Offloaded.nm')),false);
 assert.equal(reads.length,before,'not opened');
 const bounded=createSealedFiles({read:async()=>null,stat:async()=>({isFile:()=>true,size:1,blocks:1,mtimeMs:1,ino:1})});
 for(let i=0;i<require('../src/main/sealed-files.cjs').LIMIT+40;i++)await bounded.isSealed('/x/'+i+'.nm');
 assert.equal(bounded.size(),require('../src/main/sealed-files.cjs').LIMIT,'the cache stays bounded');
});

test('a renamed or moved file keeps its place in Open Recent, inside a renamed folder too',async t=>{
 const dir=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-recent-')));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
 const recents=require('../src/main/recents.cjs')(path.join(dir,'recent.json'));
 const a=path.join(dir,'Diary.nm'),folder=path.join(dir,'Work'),b=path.join(folder,'Plan.nm'),c=path.join(dir,'Workshop.nm');
 await recents.remember(c);await recents.remember(b);await recents.remember(a);
 await recents.moved(a,path.join(dir,'Journal.nm'));
 await recents.moved(folder,path.join(dir,'Archive'));
 assert.deepEqual((await recents.read()).files.map(x=>x.path),[path.join(dir,'Journal.nm'),path.join(dir,'Archive','Plan.nm'),c],'Workshop.nm is not inside Work');
});

test('a renamed protected Notepad is listed by its new name',async t=>{
 const h=await setup(t),file=await note(h,'Diary.nm','# Diary\n');
 await seal.rewrite(file,await seal.create('pw'));
 const opened=await h.store.register({path:file,text:'# Diary\n',assets:{}});
 assert.equal(opened.sealed,true);
 const target=path.join(h.dir,'Journal.nm');fs.renameSync(file,target);
 await h.store.rename(file,target);
 const record=(await h.store.list({paths:[target]})).find(r=>r.path===target);
 assert.equal(record.title,'Journal');assert.equal(record.sealed,true);
});

async function setup(t){
 const dir=await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(),'nm-lock-')));
 const work=path.join(dir,'work'),data=path.join(dir,'data'),options={workRoot:work,setTimer:()=>null,clearTimer:()=>{},tempDirectory:dir};
 const sessions=new NmSessions(options),projects=new NmSessions(options),recovery=createRecovery({workRoot:work,dialog:{showMessageBox:async()=>({response:0})}});
 const store=new NotesStore(path.join(data,'notes-library'),path.join(data,'note-recovery'));
 const h={dir,data,sessions,store,answers:[],changed:[]};
 h.protect=createProtect({ask:async(info,submit)=>{for(;;){const values=h.answers.shift();if(!values)return null;const result=await submit(values);if(!result.error)return result.value;}},nmFiles:{sessions:()=>sessions,projectSessions:()=>projects,recoverer:()=>recovery},notesStore:store,userData:()=>data});
 h.protect.onChange(file=>h.changed.push(file));
 t.after(async()=>{await sessions.closeAll().catch(()=>{});seal.forgetAll();await fsp.rm(dir,{recursive:true,force:true});});
 return h;
}
async function note(h,name,text){
 const file=path.join(h.dir,name);
 await h.sessions.save({id:require('node:crypto').randomUUID(),text,meta:{},assets:{}},file,{pack:true});await h.sessions.closeAll();
 return file;
}

test('the library record says a Notepad is protected the moment its password is set, and stops when it is removed',async t=>{
 const h=await setup(t),file=await note(h,'Plans.nm','# Plans\n\ntext\n');
 const recordOf=async()=>(await h.store.list({paths:[file]})).find(record=>record.path===file);
 await h.store.register({path:file,text:'# Plans\n\ntext\n',assets:{}});
 assert.equal((await recordOf()).sealed,undefined,'plain: no lock');
 h.answers=[{password:'pw',confirm:'pw'}];
 assert.deepEqual(await h.protect.manage(file),{action:'set'});
 assert.equal((await recordOf()).sealed,true,'set: the record carries sealed');
 assert.deepEqual(h.changed,[file],'the Open Recent menus are told');
 // The window reads the file again after a change (renderer/protect.js), which registers it as it now is.
 const opened=await h.store.register({path:file,text:'# Plans\n\ntext\n',assets:{}});
 assert.equal(opened.sealed,true,'an open protected document says so too');
 h.answers=[{action:'remove',current:'pw'}];
 assert.deepEqual(await h.protect.manage(file),{action:'remove'});
 assert.deepEqual(h.changed,[file,file]);
 const plain=await h.store.register({path:file,text:'# Plans\n\ntext\n',assets:{}});
 assert.equal(plain.sealed,undefined);
 assert.equal((await recordOf()).sealed,undefined,'removed: no lock');
 h.answers=[{password:'pw',confirm:'other'}];
 assert.equal(await h.protect.manage(file),null,'a cancelled change');
 assert.equal(h.changed.length,2,'tells nobody');
});

test('the Welcome window marks protected recent files and projects from their first bytes only',async t=>{
 const h=await setup(t),plain=await note(h,'Plain.nm','# Plain\n'),locked=await note(h,'Locked.nm','# Locked\n');
 await seal.rewrite(locked,await seal.create('pw'));seal.forgetAll();
 const project=path.join(h.dir,'Board.nmpr'),plainProject=path.join(h.dir,'Open.nmpr'),missing=path.join(h.dir,'Gone.nm'),markdown=path.join(h.dir,'Readme.md');
 fs.writeFileSync(project,fs.readFileSync(locked));fs.writeFileSync(plainProject,'PK\u0003\u0004');fs.writeFileSync(markdown,'NMSEAL\u0000\u0001 is just text here');
 const handlers=new Map(),reads=[];
 const electron={app:{getVersion:()=>'9.9.0'},BrowserWindow:class{},ipcMain:{handle:(name,fn)=>handlers.set(name,fn)},dialog:{}};
 const original=Module._load;
 t.mock.method(Module,'_load',function(name,...rest){return name==='electron'?electron:original.call(this,name,...rest);});
 const sealModule=require('../src/archive/nm-seal.cjs'),sealedId=sealModule.sealedId;
 t.mock.method(sealModule,'sealedId',async file=>{reads.push(file);return sealedId(file);});
 delete require.cache[require.resolve('../src/main/welcome.cjs')];
 const recents={read:async()=>({files:[{path:locked},{path:plain},{path:missing},{path:markdown}],projects:[{path:project}]})};
 require('../src/main/welcome.cjs')(()=>null,null,{recents},null,null,async()=>({projects:[{path:plainProject,name:'Open',folder:h.dir}]}));
 const info=await handlers.get('start-info')();
 const byPath=new Map([...info.files,...info.projects].map(row=>[row.path,row]));
 assert.equal(byPath.get(locked).sealed,true);
 assert.equal(byPath.get(plain).sealed,undefined);
 assert.equal(byPath.get(missing).sealed,undefined);assert.equal(byPath.get(missing).exists,false);
 assert.equal(byPath.get(markdown).sealed,undefined,'only NoteMind files and projects are protected');
 assert.equal(byPath.get(project).sealed,true);
 assert.equal(byPath.get(plainProject).sealed,undefined);
 assert.deepEqual(reads.sort(),[locked,plain,plainProject,project].sort(),'one header read for each existing .nm or .nmpr');
 delete require.cache[require.resolve('../src/main/welcome.cjs')];
});

test('every list of Notepads by name draws the lock from what it already has',()=>{
 const read=file=>fs.readFileSync(require.resolve(file),'utf8');
 const shell=read('../src/renderer/shell.js'),renderer=read('../src/renderer/renderer.js'),library=read('../src/renderer/notes-library.js'),tree=read('../src/renderer/project-tree.js'),index=read('../src/renderer/index.html'),start=read('../src/renderer/start-entry.tsx'),main=read('../src/main/main.cjs');
 assert.ok(index.indexOf('../shared/lock-glyph.js')>0&&index.indexOf('../shared/lock-glyph.js')<index.indexOf('src="shell.js"'),'loaded before the sidebar');
 assert.match(shell,/paintLock\(button,item\.sealed\|\|known\?\.sealed\|\|openSealed\(item\.path\)/,'sidebar file rows: the library record or the open tab');
 assert.match(shell,/sealed:!!record\.sealed\},0\);return;\}/,'library rows pass it on');
 assert.match(renderer,/NoteMindNames\.name\(t\.doc\),!!t\.doc\.sealed\]\)/,'a tab is drawn again when its file is protected or not');
 assert.match(renderer,/if\(tab\.doc\.sealed&&window\.NoteMindLock\)/);
 assert.match(library,/if\(r\.sealed\)window\.NoteMindLock\?\.mark\(button\.querySelector\('strong'\),true\);/);
 assert.match(tree,/ctx\.sealed\?\.\(!!\(data\.locked\|\|data\.sealed\)\);/);
 assert.match(start,/row\.sealed && <span className="lock-badge" data-start="lock" role="img"/);
 assert.ok(fs.readFileSync(require.resolve('../src/generated/welcome.js'),'utf8').includes('Password protected'),'the Welcome bundle is rebuilt');
 assert.match(main,/recentIcons\(list,file=>recentSealed\.has\(file\),nativeImage\)/);
 assert.match(main,/require\('\.\/sealed-files\.cjs'\)/,'Open Recent asks the cached header check');
 assert.equal((main.match(/projectService\.recents\.moved\(/g)||[]).length,3,'rename, move and undo or redo of either keep Open Recent current');
 assert.ok(!fs.readFileSync(require.resolve('../src/renderer/welcome.css'),'utf8').includes('.missing .lock-badge'),'a missing file never has a lock');
 assert.match(main,/protect\.onChange\?\.\(/);
 // Nothing that draws a lock decrypts or reads a whole file.
 for(const source of [shell,renderer,library,tree,start])assert.ok(!/unlock\(|readFile|sealedId/.test(source.split('\n').filter(line=>/Lock|sealed/.test(line)).join('\n')));
});
