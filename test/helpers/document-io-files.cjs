// The real document-io with only Electron replaced, for exports to real files. `answer` is the button pressed in a message box,
// `answers.unread` what the print page reports as damaged; `asked` receives every message box with whether the target existed unchanged.
const assert=require('node:assert/strict'),fs=require('node:fs/promises'),{readFileSync}=require('node:fs'),vm=require('node:vm'),path=require('node:path'),os=require('node:os'),{createRequire}=require('node:module'),{EventEmitter}=require('node:events');
const file=require.resolve('../../src/document/document-io.cjs'),relative=createRequire(file);
const pixel='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==';
async function documentFiles(t,name){
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notemind-document-files-')),target=path.join(root,name),asked=[],answers={button:1,unread:[]};await fs.writeFile(target,'previous');
 const app=new EventEmitter();app.getAppMetrics=()=>[];app.quit=()=>{};app.getPath=()=>root;
 const read=()=>fs.readFile(target).catch(()=>null);
 class Window{constructor(options){assert.equal(options.show,false);this.webContents={getOSProcessId:()=>1,executeJavaScript:async()=>answers.unread,printToPDF:async()=>Buffer.from('printed')};}async loadFile(){}isDestroyed(){return!!this.gone;}destroy(){this.gone=true;}}
 const dialog={showSaveDialog:async()=>({canceled:false,filePath:target}),showMessageBox:async(...args)=>{asked.push({...args.at(-1),before:String(await read())==='previous'});return{response:answers.button};}};
 // Graphics become a picture of one pixel: there is no page here to draw them on.
 const codec=new (relative('../archive/archive-codec.cjs').ArchiveCodec)({idleMs:1}),media=relative('../word/word-export-media.cjs'),bytes=Buffer.from(pixel,'base64');
 const word={exportWordWithMedia:(doc,path,options,services)=>media.exportWordWithMedia(doc,path,options,{...services,convertImageFile:async()=>({bytes,width:1,height:1})})};
 const module={exports:{}},handlers=new Map();
 vm.runInNewContext(readFileSync(file,'utf8'),{module,exports:module.exports,__dirname:path.dirname(file),Buffer,structuredClone,AbortController,setTimeout,clearTimeout,setInterval,clearInterval,process,require:name=>name==='electron'?{app,BrowserWindow:Window,ipcMain:{handle:(name,run)=>handlers.set(name,run)},dialog,shell:{}}:name==='../archive/archive-codec.cjs'?codec:name==='../word/word-export-media.cjs'?word:relative(name)});
 t.after(async()=>{app.emit('before-quit',{preventDefault(){}});app.emit('will-quit',{preventDefault(){}});await codec.dispose();await fs.rm(root,{recursive:true,force:true});});
 return{io:module.exports,root,handlers,target,asked,answers,read};
}
module.exports={documentFiles,pixel};
