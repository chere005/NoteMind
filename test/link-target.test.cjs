'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const {pathToFileURL}=require('node:url');
const path=require('node:path');
const {classifyLink,resolveTarget,riskOf,createLinkOpener}=require('../src/main/link-target.cjs');

test('web and mail links go to the system; scripts and unknown schemes are blocked',()=>{
 assert.equal(classifyLink('https://example.com/a').kind,'web');
 assert.equal(classifyLink('HTTP://example.com').kind,'web');
 assert.equal(classifyLink('mailto:a@example.com').kind,'mail');
 for(const bad of ['javascript:alert(1)','JaVaScRiPt:1','data:text/html,x','vbscript:x','ftp://x/y','ssh://h','x-apple.systempreferences:','','#top','//host/share','a\nb'])assert.equal(classifyLink(bad).kind,'blocked',bad);
 assert.equal(classifyLink(null).kind,'blocked');
});

test('file: urls, absolute and relative paths are path targets',()=>{
 for(const p of ['file:///home-a/x.csv','/home-a/x.csv','notes/x.csv','../x.csv','C:\\a\\b.txt'])assert.equal(classifyLink(p).kind,'path',p);
});

test('paths resolve against the Notepad folder; drafts accept absolute paths only',()=>{
 const home=path.resolve('/home-a'),note=path.join(home,'n','note.nm'),csv=path.join(home,'My Docs','a.csv');
 assert.equal(resolveTarget('data/a%20b.csv',note).path,path.join(home,'n','data','a b.csv'));
 assert.equal(resolveTarget('../x.csv',note).path,path.join(home,'x.csv'));
 assert.equal(resolveTarget(pathToFileURL(csv).href,null).path,csv);
 assert.equal(resolveTarget(path.join(home,'x.csv'),null).path,path.join(home,'x.csv'));
 assert.equal(resolveTarget('x.csv',null).error,'needs-save');
 assert.equal(resolveTarget('file://remote/share/x',null).error,'bad');
});

test('risk: launchable and executable targets confirm, notepads open in-app, folders reveal',()=>{
 for(const f of ['a.app','b.command','c.sh','d.tool','e.scpt','f.terminal','g.workflow','h.pkg','i.dmg','j.APP'])assert.equal(riskOf('/x/'+f,{}),'confirm',f);
 assert.equal(riskOf('/x/run',{mode:0o755}),'confirm');
 assert.equal(riskOf('/x/data.csv',{mode:0o755}),'open');
 assert.equal(riskOf('/x/plain',{mode:0o644}),'open');
 assert.equal(riskOf('/x/a.nm',{}),'notepad');
 assert.equal(riskOf('/x/a.md',{}),'notepad');
 assert.equal(riskOf('/x/dir',{directory:true}),'folder');
});

function harness(answer=true){
 const calls={external:[],paths:[],confirm:[]};
 const shell={openExternal:async u=>{calls.external.push(u);},openPath:async p=>{calls.paths.push(p);return '';}};
 const confirm=async f=>{calls.confirm.push(f);return answer;};
 // Windows does not expose POSIX execute bits for the extensionless program fixture.
 const files={realpath:fs.promises.realpath,stat:async file=>{
  const stat=await fs.promises.stat(file);
  if(process.platform==='win32'&&path.basename(file)==='prog')stat.mode|=0o111;
  return stat;
 }};
 return {calls,open:createLinkOpener({fs:files,shell,confirm})};
}

test('main-side opener validates every kind of target',async t=>{
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'nm-link-')));
 try{
  fs.writeFileSync(path.join(dir,'a.csv'),'x');fs.writeFileSync(path.join(dir,'n.nm'),'x');fs.writeFileSync(path.join(dir,'t.command'),'x');fs.writeFileSync(path.join(dir,'prog'),'x',{mode:0o755});fs.mkdirSync(path.join(dir,'sub'));
  const base=path.join(dir,'note.nm');
  let h=harness();
  assert.equal((await h.open('https://example.com',base)).status,'opened');
  assert.equal((await h.open('mailto:a@example.com',base)).status,'opened');
  assert.deepEqual(h.calls.external,['https://example.com','mailto:a@example.com']);
  assert.equal((await h.open('javascript:alert(1)',base)).status,'blocked');
  assert.equal((await h.open('a.csv',base)).status,'opened');
  assert.equal((await h.open(pathToFileURL(path.join(dir,'a.csv')).href,null)).status,'opened');
  assert.equal((await h.open('sub',base)).status,'opened');
  assert.deepEqual(h.calls.paths,[path.join(dir,'a.csv'),path.join(dir,'a.csv'),path.join(dir,'sub')]);
  assert.deepEqual(await h.open('n.nm',base),{status:'notepad',path:path.join(dir,'n.nm')});
  assert.equal((await h.open('nope.csv',base)).status,'missing');
  assert.equal((await h.open('a.csv',null)).status,'needs-save');
  assert.equal(h.calls.confirm.length,0);
  assert.equal(h.calls.paths.length,3);
  for(const name of ['t.command','prog']){assert.equal((await h.open(name,base)).status,'opened');}
  assert.deepEqual(h.calls.confirm,[path.join(dir,'t.command'),path.join(dir,'prog')]);
  h=harness(false);
  assert.equal((await h.open('t.command',base)).status,'cancelled');
  assert.equal(h.calls.paths.length,0,'declining never opens it');
  if(!require('./helpers/symlinks.cjs').symlinkCases(t))return;
  fs.symlinkSync(path.join(dir,'t.command'),path.join(dir,'harmless.csv'));
  assert.equal((await h.open('harmless.csv',base)).status,'cancelled','a symlink is judged by its target');
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('the app wires the opener, preload bridge, renderer click rule and build list',()=>{
 const read=f=>fs.readFileSync(require.resolve(f),'utf8');
 assert.match(read('../src/main/main.cjs'),/ipcMain\.handle\('open-link-path'/);
 assert.match(read('../src/preload/preload.cjs'),/openLinkPath:\(href,baseFile\)=>invoke\('open-link-path'/);
 const lib=read('../src/renderer/notes-library.js');
 assert.match(lib,/e\.metaKey\|\|e\.ctrlKey/);
 assert.match(lib,/getSelection\(\)\.isCollapsed/);
 assert.match(read('../scripts/build.cjs'),/checkScripts\('src'\)/);
});
