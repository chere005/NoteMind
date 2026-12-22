'use strict';
// Opening a note of a container project (docs/NM-FORMAT-v2.md section 8.2) for the editor: the project's working copy hands over the
// note's document, which is registered under its virtual path <project.nmpr>/notes/<id>.nm.
const path=require('node:path'),nmproject=require('../archive/nm-project.cjs');
// The name the project tree shows for a note (its item name, else the title taken from its text, else "Untitled").
async function noteName(project,id){
 try{
  const walk=rows=>rows.flatMap(row=>row.type==='group'?walk(row.children):[row]),listing=await project.listing({});
  return walk(listing.rows||[]).find(row=>row.type==='note'&&row.id===id)?.name||null;
 }catch{return null;}
}
async function openNote({file,id},{notesStore,nmFiles,recover=false}){
 const project=await nmFiles.projectSessions().open(file),note=await project.openNote(id);
 const codec=require('../archive/archive-codec.cjs'),scoped=typeof codec.hasRawAssetScope==='function'&&codec.hasRawAssetScope();
 const adopt=scoped?async({bytes,describe})=>bytes>0?describe():'':null;
 const parsed=await note.document({adopt}),revision=note.revision,virtual=nmproject.notePath(project.file,id);
 // Looked at before the library takes the note as it is in the project. A copy that is held for a moment is asked for again.
 let unsaved=null;
 if(recover&&!note.readOnly)for(let attempt=0;;attempt++)try{unsaved=await notesStore.unsavedNote({...parsed,path:virtual,revision});break;}
 catch(error){if(!/^(EBUSY|EPERM|EACCES|EMFILE|ENFILE)$/.test(error?.code||''))break;if(attempt>1)throw error;await new Promise(resolve=>setTimeout(resolve,200));}
 const name=await noteName(project,id),opened=await notesStore.register({path:virtual,...(name?{title:name}:{}),text:parsed.text,assets:parsed.assets,id:parsed.id,meta:parsed.meta,created:parsed.created,revision});
 opened.externalRevisionChecked=revision;opened.projectNote={file:project.file,id,readOnly:!!note.readOnly,name:name||opened.title||'Untitled',project:path.basename(project.file,path.extname(project.file))};
 return unsaved?{...opened,...unsaved}:opened;
}
module.exports={openNote,noteName};
