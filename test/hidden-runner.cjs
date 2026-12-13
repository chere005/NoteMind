require('./disable-native-pen.cjs');
// Closing a test's last window must not start a real Welcome process (only the close-rule test, which names its launch, may).
if(!process.env.NOTEMIND_LAUNCH_ARGS)process.env.NOTEMIND_NO_WELCOME_HANDOFF='1';
// NoteMind starts its own window processes (project windows, Welcome) visible; this flag, inherited by them, starts them hidden.
process.env.NOTEMIND_TEST_HIDE_WINDOWS='1';
// Run an Electron test without showing or focusing any of its windows. maximize() would show one, so it is only counted (maximizeRequests).
const electron=require('electron'),Module=require('node:module'),path=require('node:path');
if(process.platform==='darwin')electron.app.dock.hide();
const load=Module._load;Module._load=function(request,parent,isMain){const result=load.call(this,request,parent,isMain);return request==='electron'?{...result,BrowserWindow:class extends result.BrowserWindow{constructor(options){super({...options,show:false});let visible=options?.show!==false;this.show=this.showInactive=()=>{visible=true};this.hide=()=>{visible=false};this.isVisible=()=>visible;this.focus=()=>{};this.maximize=()=>{this.maximizeRequests=(this.maximizeRequests||0)+1};}}}:result;};
const name=process.argv[2];if(!/^[\w-]+$/.test(name||''))throw Error('Choose a test by name.');require(path.join(__dirname,name+'.cjs'));
