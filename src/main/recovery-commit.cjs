const path=require('node:path'),{createHash}=require('node:crypto');
const {readLimited}=require('./read-limited.cjs');
// Runs in the archive worker. A receipt applies only to these exact committed bytes.
async function readCommitted(file,revision,hooks){
 if(typeof file!=='string'||!path.isAbsolute(file)||typeof revision!=='string'||!/^[a-f0-9]{64}$/.test(revision))throw Error('Invalid recovery commit receipt.');
 const ext=path.extname(file).toLowerCase();if(!['.nm','.wm','.md','.markdown','.txt','.py','.c','.h','.cc','.cpp','.cxx','.hpp','.hh','.rs'].includes(ext))throw Error('Invalid recovery commit file.');
 if(['.nm','.wm'].includes(ext)){const nm=require('../archive/nm-document.cjs');if(await nm.kind(file)==='v2'){const current=await require('../archive/nm-revision.cjs').nmRevision(file);if(!current||current.sha256!==revision)return null;const {id,created,text,meta,assets}=await nm.read(file,{assets:'inline'});return {id,created,text,meta,assets};}}
 const bytes=await readLimited(file,200*1024*1024,'Open Notepads up to 200 MB.');
 if(createHash('sha256').update(bytes).digest('hex')!==revision)return null;
 if(['.nm','.wm'].includes(ext)){const nm=require('../archive/nm-document.cjs');if(await nm.kind(file)==='v2'){const {id,created,text,meta,assets}=await nm.read(file,{assets:'inline'});return {id,created,text,meta,assets};}const {files,kind,...doc}=require('../archive/notepad-format.cjs').decode(bytes,hooks);return doc;}
 const decoded=require('./read-limited.cjs').decodeUtf8(bytes);if(!decoded.exact)return null;   // not UTF-8: never taken for a committed text
 if(ext==='.md'||ext==='.markdown')return require('../archive/markdown-files.cjs').readMode(file,decoded.text);
 return {text:decoded.text,assets:{}};
}
module.exports={readCommitted};
