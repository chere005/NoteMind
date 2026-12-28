// What an import or a conversion cannot take along is named before anything is written, and the folder it is in is never thrown away.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {b64,temp,pdfNote,ysOf,read}=require('./helpers/keep-ink.cjs'),{setup}=require('./helpers/sidebar-page.cjs');
const imports=require('../src/archive/nm-project-import.cjs'),nmproject=require('../src/archive/nm-project.cjs'),nmdoc=require('../src/archive/nm-document.cjs'),{convertProject}=require('../src/archive/nm-project-migrate.cjs');
const put=(at,data='x')=>{fs.mkdirSync(path.dirname(at),{recursive:true});fs.writeFileSync(at,data);return at;};
const holds=async file=>{const {archive,catalog,project}=await nmproject.readContainer(file);await archive.close();return {notes:catalog.notes.size,files:[...catalog.files.keys()].map(ref=>path.posix.basename(ref)).sort(),external:project.external};};
const windows=process.platform==='win32';
// A folder with everything an import passes over, and what is said of it.
function folder(root){
 const at=path.join(root,'Section');put(path.join(at,'Plan.md'),'# Plan\n\n![in](in.png)\n![out](../out.png)\n<img src="../tag.png">\n![gone](gone.png)\n![web](https://example.com/w.png)\n');put(path.join(at,'in.png'),'in');put(path.join(root,'out.png'),'out');put(path.join(root,'tag.png'),'tag');
 put(path.join(at,'data.csv'),'1,2');put(path.join(at,'.hidden.nm'));put(path.join(at,'.draft','x.md'));put(path.join(at,'.DS_Store'));const want=['.hidden.nm','.draft','tag.png','out.png'];
 if(!windows){put(path.join(root,'Elsewhere','far.md'));fs.symlinkSync(path.join(root,'Elsewhere'),path.join(at,'Linked'));want.push('Linked');}
 return {at,want:want.sort()};
}

test('an import names what it passes over before anything is written; Cancel leaves the project as it was',async t=>{
 const h=await setup(t),project=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),{at,want}=folder(h.root),before=fs.readFileSync(project.file);
 assert.equal(await h.run('project-import-paths',project.file,[at],[]),null);assert.ok(fs.readFileSync(project.file).equals(before),'nothing was written');
 assert.equal(h.dialogs.length,1);const [{detail,buttons,defaultId}]=h.dialogs;for(const name of want)assert.ok(detail.split('\n').some(line=>line.startsWith((name==='out.png'?path.join(h.root,name):name)+': ')),name+' is named');assert.doesNotMatch(detail,/DS_Store|gone\.png|w\.png|in\.png/);assert.equal(buttons[defaultId],'Cancel');
 h.answers.push('Import Anyway');const done=await h.run('project-import-paths',project.file,[at],[]);assert.deepEqual(done.left.map(item=>path.basename(item.path)).sort(),want);
 await h.nmFiles.projectSessions().get(project.file)?.close();assert.deepEqual(await holds(project.file).then(({notes,files})=>({notes,files})),{notes:1,files:['data.csv','in.png']});
 h.dialogs.length=0;await h.run('project-import-paths',project.file,[put(path.join(h.root,'Calm','a.md'),'calm')],[]);assert.deepEqual(h.dialogs,[],'nothing is asked when everything goes along');
});
test('without a question an import that would leave something out is refused',async t=>{
 const h=await setup(t),made=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr')),{at}=folder(h.root),session=await h.nmFiles.projectSessions().open(made.file);
 await assert.rejects(session.importPaths([at]),error=>error.code==='LEFT_OUT'&&/\.hidden\.nm/.test(error.message));await assert.rejects(session.importPaths([path.join(at,'.draft'),path.join(h.root,'none.md')]),/none\.md: it could not be found/);
 const hidden=path.join(h.root,'Hidden');put(path.join(hidden,'.x'));await assert.rejects(session.importPaths([hidden]),error=>error.code==='LEFT_OUT'&&!/nothing to import/i.test(error.message),'a folder with only this is not taken for an empty one');
});
test('a linking project is converted only when what stays out was named; it is listed in the project',async t=>{
 const root=fs.realpathSync(temp(t)),{at,want}=folder(root),file=path.join(root,'Old.nmpr'),project={file,folders:[at],files:[],excluded:[],version:2},options={backupRoot:path.join(root,'originals'),tempRoot:root};put(file,JSON.stringify({version:2,folders:['Section'],files:[]}));const before=fs.readFileSync(file);
 await assert.rejects(convertProject(project,options),{code:'MIGRATION_LEFT_OUT'});let asked;
 await assert.rejects(convertProject(project,{...options,confirm:async left=>{asked=left.map(item=>path.basename(item.path)).sort();assert.ok(fs.readFileSync(file).equals(before));return false;}}),{code:'MIGRATION_CANCELLED'});assert.deepEqual(asked,want);assert.ok(fs.readFileSync(file).equals(before));
 const done=await convertProject(project,{...options,confirm:async()=>true});assert.equal(done.notes,1);const {external=[]}=await holds(file);for(const name of want.filter(name=>name==='Linked'))assert.ok(external.some(item=>item.endsWith(name)),name);assert.ok(!external.some(item=>/(^|\/)\./.test(item)),'a hidden item was no link of the project: '+external);
});
test('settings files of other programs and of the system are no question of their own; a hidden folder is one, and it is named with them',async t=>{
 const root=fs.realpathSync(temp(t)),at=path.join(root,'Section'),options={backupRoot:path.join(root,'originals'),tempRoot:root};put(path.join(at,'Plan.md'),'plan');for(const name of ['.gitignore','.gitattributes','.DS_Store','Thumbs.db','desktop.ini'])put(path.join(at,name));
 const old=name=>{const file=put(path.join(root,name),JSON.stringify({version:2,folders:['Section'],files:[]}));return {file,folders:[at],files:[],excluded:[],version:2};},quiet=old('Quiet.nmpr');
 await convertProject(quiet,options);assert.deepEqual(await holds(quiet.file),{notes:1,files:[],external:undefined});
 const h=await setup(t),made=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr'));await h.run('project-import-paths',made.file,[at],[]);assert.deepEqual(h.dialogs,[]);
 put(path.join(at,'.git','HEAD'));put(path.join(at,'.obsidian','app.json'));const loud=old('Loud.nmpr');let asked;await convertProject(loud,{...options,confirm:async left=>{asked=left.map(item=>path.basename(item.path)).sort();return true;}});
 assert.deepEqual(asked,['.git','.gitattributes','.gitignore','.obsidian']);assert.deepEqual(await holds(loud.file),{notes:1,files:[],external:undefined});
});
test('a linking project with an open Notepad that cannot be saved is not converted',async t=>{
 const h=await setup(t),doc=await h.note(path.join(h.notes,'Topic','Loose.nm'),'first words'),outside=await h.note(path.join(h.root,'x','Outside.nm'),'outside words');await h.close(outside.path);
 await h.edit(doc,'typed and not in the file yet',{automatic:true});fs.copyFileSync(outside.path,doc.path);const file=put(path.join(h.notes,'Old.nmpr'),JSON.stringify({version:2,folders:['Topic'],files:[]})),before=fs.readFileSync(file);
 const {convert}=require('../src/main/project-ipc.cjs')({ipcMain:{handle(){}},dialog:h.dialog,getWin:()=>null,nmFiles:h.nmFiles,projectService:h.projectService});
 await assert.rejects(convert({id:'p1',file}),/"Loose\.nm" could not be saved, so its project was not converted/);assert.ok(fs.readFileSync(file).equals(before));
});
test('ink of a PDF linked by reference stays with it when its long name is shortened for a project',async t=>{
 const h=await setup(t),name='assets/'+'r'.repeat(225)+'.pdf',source=path.join(h.root,'Long.nm'),made=await h.projectService.create(path.join(h.notes,'Uni','Term.nmpr'));
 await nmdoc.write({...pdfNote({2:[.25]},{name,id:name,hash:require('node:crypto').createHash('sha256').update('%PDF-1.4 '+name).digest('hex')}),text:'[r][p]\n\n[p]: '+name+'\n'},source,{workRoot:path.join(h.root,'w')});
 const {notes:[id]}=await h.run('project-import-paths',made.file,[source],[]);await h.nmFiles.projectSessions().get(made.file)?.close();const doc=await nmdoc.read(made.file,{assets:'inline',prefix:'notes/'+id+'/'});
 const short=Object.keys(doc.assets).find(item=>item.endsWith('.pdf'));assert.ok(short.length<name.length);assert.equal(doc.assets[short],b64('%PDF-1.4 '+name));assert.deepEqual(ysOf(doc,short),{2:[.25]});
});
