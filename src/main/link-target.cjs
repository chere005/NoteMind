'use strict';
const path=require('node:path');
const {fileURLToPath}=require('node:url');
const WEB=['https:','http:','mailto:'];
const LAUNCHABLE=new Set(['.app','.command','.sh','.bash','.zsh','.tool','.scpt','.scptd','.terminal','.workflow','.pkg','.mpkg','.dmg','.action','.exe','.bat','.cmd','.com','.msi','.ps1','.vbs','.js','.jar','.scr','.lnk','.reg','.pl','.rb','.run','.appimage','.desktop']);
const NOTEPAD=new Set(['.nm','.wm','.md','.markdown','.txt','.py','.c','.h','.cc','.cpp','.cxx','.hpp','.hh','.rs']);
const DOCUMENT=new Set(['.pdf','.png','.jpg','.jpeg','.gif','.webp','.bmp','.svg','.avif','.heic','.tif','.tiff','.csv','.tsv','.json','.xml','.html','.htm','.rtf','.doc','.docx','.xls','.xlsx','.ppt','.pptx','.pages','.numbers','.key','.odt','.ods','.odp','.mp3','.m4a','.wav','.mp4','.mov','.m4v','.log','.epub','.zip']);
const schemeOf=href=>/^([a-z][a-z0-9+.-]*):/i.exec(href)?.[1].toLowerCase()||'';
const isDrive=href=>/^[a-zA-Z]:[\\/]/.test(href);
// Sorts a link target into web, path or blocked without touching the disk.
function classifyLink(href){
 if(typeof href!=='string')return {kind:'blocked'};
 const text=href.trim();
 if(!text||text.length>8192||/[\0\r\n]/.test(text)||text.startsWith('#'))return {kind:'blocked'};
 if(isDrive(text)||text.startsWith('\\\\'))return {kind:'path',target:text};
 const scheme=schemeOf(text);
 if(!scheme){if(text.startsWith('//'))return {kind:'blocked'};return {kind:'path',target:text};}
 if(scheme==='file')return {kind:'path',target:text};
 if(WEB.includes(scheme+':'))return {kind:scheme==='mailto'?'mail':'web',url:text};
 return {kind:'blocked'};
}
// Turns a path-kind target into an absolute path. baseFile is the open Notepad's file, or null for a draft.
function resolveTarget(target,baseFile){
 let value=target.trim();
 if(/^file:/i.test(value)){
  let url;try{url=new URL(value);}catch{return {error:'bad'};}
  if(url.host&&url.host!=='localhost')return {error:'bad'};
  try{return {path:path.normalize(fileURLToPath(url))};}catch{return {error:'bad'};}
 }
 try{value=decodeURIComponent(value);}catch{}
 if(value.startsWith('~/'))return {error:'bad'};
 if(path.isAbsolute(value)||isDrive(value))return {path:path.normalize(value)};
 if(!baseFile||typeof baseFile!=='string'||!path.isAbsolute(baseFile))return {error:'needs-save'};
 return {path:path.resolve(path.dirname(baseFile),value)};
}
// What to do with an existing file: 'folder', 'notepad', 'confirm' or 'open'.
function riskOf(file,{directory=false,mode=0}={}){
 if(directory)return 'folder';
 const ext=path.extname(file).toLowerCase();
 if(NOTEPAD.has(ext))return 'notepad';
 if(LAUNCHABLE.has(ext))return 'confirm';
 if(!DOCUMENT.has(ext)&&(mode&0o111))return 'confirm';
 return 'open';
}
// Main-process opener. Everything arrives from the page, so it is validated here.
function createLinkOpener({fs,shell,confirm}){
 return async function openLink(href,baseFile){
  const link=classifyLink(href);
  if(link.kind==='web'||link.kind==='mail'){await shell.openExternal(link.url);return {status:'opened'};}
  if(link.kind!=='path')return {status:'blocked'};
  const resolved=resolveTarget(link.target,baseFile);
  if(resolved.error==='needs-save')return {status:'needs-save'};
  if(resolved.error)return {status:'blocked'};
  let real;try{real=await fs.realpath(resolved.path);}catch{return {status:'missing',path:resolved.path};}
  const stat=await fs.stat(real);
  const risk=riskOf(real,{directory:stat.isDirectory(),mode:stat.mode});
  if(risk==='notepad')return {status:'notepad',path:real};
  if(risk==='confirm'&&!(await confirm(real)))return {status:'cancelled'};
  const error=await shell.openPath(real);
  return error?{status:'failed',message:error}:{status:'opened'};
 };
}
module.exports={classifyLink,resolveTarget,riskOf,createLinkOpener,LAUNCHABLE,NOTEPAD};
