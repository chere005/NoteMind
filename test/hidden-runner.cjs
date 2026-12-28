require('./disable-native-pen.cjs');
// NoteMind starts its own window processes (project windows, Welcome) visible; this flag, inherited by them, starts them hidden.
process.env.NOTEMIND_TEST_HIDE_WINDOWS='1';
// Run an Electron test without showing or focusing any of its windows. maximize() would show one, so it is only counted (maximizeRequests).
const electron=require('electron'),Module=require('node:module'),path=require('node:path');
// A link that a test follows must never reach the browser of the person at this computer.
electron.shell.openExternal=async url=>{if(process.env.NOTEMIND_TEST_LINKS)require('node:fs').appendFileSync(process.env.NOTEMIND_TEST_LINKS,url+'\n');};
// Nor may a file that a test deletes land in their Trash or Recycle Bin: it is only gone. A test that needs more puts its own in place of this.
electron.shell.trashItem=async file=>require('node:fs').promises.rm(file,{recursive:true});
if(process.platform==='darwin')electron.app.dock.hide();
const load=Module._load;Module._load=function(request,parent,isMain){const result=load.call(this,request,parent,isMain);return request==='electron'?{...result,BrowserWindow:class extends result.BrowserWindow{constructor(options){super({...options,show:false});let visible=options?.show!==false;this.show=this.showInactive=()=>{visible=true};this.hide=()=>{visible=false};this.isVisible=()=>visible;this.focus=()=>{};this.maximize=()=>{this.maximizeRequests=(this.maximizeRequests||0)+1};}}}:result;};
const name=process.argv[2];if(!/^[\w-]+$/.test(name||''))throw Error('Choose a test by name.');require(path.join(__dirname,name+'.cjs'));
