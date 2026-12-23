const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs/promises'),path=require('node:path'),vm=require('node:vm');
const {library,cut}=require('./library-fixes-main.cjs');
// checkName of main.cjs as it runs on `platform`: what it says of a name, or null when the name is taken.
const checkOn=async platform=>{const source=await fs.readFile(require.resolve('../src/main/main.cjs'),'utf8'),context=vm.createContext({process:{platform},Error});vm.runInContext(cut(source,'const validName =',"ipcMain.handle('create-folder'")+';globalThis.checkName=checkName;',context);return name=>{try{context.checkName(name,'Choose a valid name.');return null;}catch(error){return error.message;}};};
const dot='Windows cannot open a name that ends in a dot. Choose another name.',kept=name=>'Windows keeps the name "'+name+'" for itself. Choose another name.';
const unreachable={'Smith Inc.':dot,'Vol. 1.':dot,CON:kept('CON'),'con.nm':kept('con'),'CON .nm':kept('CON'),'Aux.md':kept('Aux'),'NUL.tar.gz':kept('NUL'),COM1:kept('COM1'),'lpt9.nm':kept('lpt9'),'COM¹.nm':kept('COM¹'),'CONIN$':kept('CONIN$')};
const fine=['Smith Inc','Vol. 1','Console.nm','Conference','COM0.nm','COM10.nm','auxiliary','.hidden','nul-set.nm','Con artists.nm','Ünïcode 語.nm'];

test('on Windows a name that Windows cannot open is refused; elsewhere it stays allowed',async()=>{
 const windows=await checkOn('win32'),mac=await checkOn('darwin'),linux=await checkOn('linux');
 for(const [name,said] of Object.entries(unreachable)){assert.equal(windows(name),said,name);assert.equal(mac(name),null,name);assert.equal(linux(name),null,name);}
 for(const name of fine)for(const check of [windows,mac,linux])assert.equal(check(name),null,name);
 for(const name of ['A\u0001B.nm','Line\nbreak','Tab\there.nm','a/b','a:b',' lead','trail ','','.','..'])for(const check of [windows,mac,linux])assert.equal(check(name),'Choose a valid name.',JSON.stringify(name));
});

test('New Section and Rename refuse such a name and leave everything as it was',{skip:process.platform!=='win32'&&'these names are ordinary outside Windows'},async t=>{
 const h=await library(t),note=await h.note('Plan.nm','plan');await h.close(note.path);
 await assert.rejects(h.run('create-folder',h.notes,'Smith Inc.'),/cannot open a name that ends in a dot/);await assert.rejects(h.run('create-folder',h.notes,'a/b'),/Choose a valid folder name\./);
 for(const [name,said] of [['Vol. 1.',/ends in a dot/],['CON.nm',/keeps the name "CON" for itself/],['A\u0001B.nm',/Choose a valid name\./]])await assert.rejects(h.run('rename-entry',note.path,name),said,name);
 assert.deepEqual(await fs.readdir(h.notes),['Plan.nm']);
 // A folder that has such a name already can still be given a good one.
 const old=path.join(h.notes,'Smith Inc.');await fs.mkdir(old);
 assert.equal(await h.run('rename-entry',old,'Smith Inc'),path.join(h.notes,'Smith Inc'));
 assert.equal(await h.run('create-folder',h.notes,'Vol. 1'),path.join(h.notes,'Vol. 1'));
});
