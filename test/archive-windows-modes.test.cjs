// Windows has no POSIX permission bits: Node reports 0o666 for files and 0o777 for folders, so a check for group or other
// bits refused every private archive folder there and NoteMind could not save drawing sheets or close (found by the
// windows-update-test workflow, 2026-11-28). On other systems the check stays.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {shared,createSpoolDirectory}=require('../src/archive/archive-raw-owner.cjs');

// What Windows reports: the same files, with every permission bit set.
const windowsModes=new Proxy(fs,{get(target,key){
 if(!['lstatSync','fstatSync','statSync'].includes(key))return target[key];
 return(...args)=>{const stat=target[key](...args);const open=Object.create(stat);Object.defineProperty(open,'mode',{value:typeof stat.mode==='bigint'?stat.mode|0o777n:stat.mode|0o777});return open;};
}});

function asPlatform(t,platform){const original=Object.getOwnPropertyDescriptor(process,'platform');Object.defineProperty(process,'platform',{...original,value:platform});t.after(()=>Object.defineProperty(process,'platform',original));}

test('group or other bits are shared on POSIX and ignored on Windows',()=>{
 assert.equal(shared({mode:0o40777n},'darwin'),true);
 assert.equal(shared({mode:0o100644},'linux'),true);
 assert.equal(shared({mode:0o40700n},'darwin'),false);
 assert.equal(shared({mode:0o40777n},'win32'),false);
 assert.equal(shared({mode:0o100666},'win32'),false);
});

test('a private archive folder is made and removed when every permission bit is set, as on Windows',async t=>{
 asPlatform(t,'win32');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-win-modes-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const owner=createSpoolDirectory({root,io:windowsModes});
 assert.ok(fs.existsSync(path.join(owner.directory,'owner.jsonl')));
 await owner.cleanup();
 assert.equal(fs.existsSync(owner.directory),false);
});

test('the same open permission bits still refuse the folder outside Windows',async t=>{
 asPlatform(t,'darwin');
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'notemind-win-modes-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 assert.throws(()=>createSpoolDirectory({root,io:windowsModes}),error=>error.code==='ARCHIVE_RAW_SPOOL_CHANGED');
});
