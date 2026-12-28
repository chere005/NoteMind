'use strict';
// Saving while NoteMind's own folder cannot be written: the file is on a disk with room and gets its text, and nothing is replaced whose only other copy would have been there.
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{randomUUID}=require('node:crypto');
const {setup,fullNote,tree,sha,b64,PNG}=require('./helpers/main-save.cjs');
const files=require('../src/archive/markdown-files.cjs'),keep=require('../src/archive/keep-check.cjs');
const full=()=>Object.assign(Error('ENOSPC: no space left on device, write'),{code:'ENOSPC'});
// What NoteMind keeps for itself cannot be written: recovery copies, versions, receipts. The working copies of .nm files are in a folder that cannot be written either.
function fill(h,t){
 const was={};for(const name of ['register','draft','version','versionFromFile','recordCommitIntent','takeName'])if(h.store[name]){was[name]=h.store[name];h.store[name]=async()=>{throw full();};}
 const sessions=h.nmFiles.sessions(),save=sessions.save;sessions.save=async()=>{throw full();};const root=sessions.workRoot;sessions.workRoot=path.join(h.root,'full');fs.writeFileSync(sessions.workRoot,'');
 const empty=()=>{for(const name in was)delete h.store[name];delete sessions.save;sessions.workRoot=root;fs.rmSync(path.join(h.root,'full'),{force:true});};t.after(empty);return empty;
}
const WHY=/The disk with NoteMind's own data is full\./;
const typed=(doc,text)=>({...doc,text,dirty:true,recoveryId:undefined});

test('files of one name are told apart by their links, one of a name of its own is not',async t=>{
 const h=await setup(t),file=h.at('N.md');fs.writeFileSync(file,'[a](one/no.csv) [b](two/no.csv) [c](no.csv) [d](sub/only.csv)\n');const left=[];await files.withLinkedFiles({text:fs.readFileSync(file,'utf8'),assets:{},meta:{}},h.folder,{left});
 assert.deepEqual(files.leftText(left).split('\n'),['• "one/no.csv" was not found','• "two/no.csv" was not found','• "no.csv" was not found','• "only.csv" was not found']);
});
test('a file that cannot hold what is in the tab names each thing, up to ten',()=>{
 const lost=n=>Array.from({length:n},(_,at)=>({text:'Thing '+(at+1)}));assert.equal(keep.refusal(lost(1),'/x/A.md'),'Not saved: "A.md" cannot keep everything. Thing 1. Use Save As: a .nm keeps it all.');
 assert.equal(keep.refusal(lost(3),'/x/A.md'),'Not saved: "A.md" cannot keep everything. Thing 1; Thing 2; Thing 3. Use Save As: a .nm keeps it all.');assert.match(keep.refusal(lost(12),'/x/A.md'),/Thing 10; and 2 more\. Use/);
});
