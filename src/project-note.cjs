'use strict';
// Opening a note of a container project (docs/NM-FORMAT-v2.md section 8.2) for the editor: the project's working copy hands over the
// note's document, which is registered under its virtual path <project.nmpr>/notes/<id>.nm.
const nmproject=require('./nm-project.cjs');
async function openNote({file,id},{notesStore,nmFiles}){
 const project=await nmFiles.projectSessions().open(file),note=await project.openNote(id);
 const codec=require('./archive-codec.cjs'),scoped=typeof codec.hasRawAssetScope==='function'&&codec.hasRawAssetScope();
 const adopt=scoped?async({bytes,read})=>bytes>0?codec.importRawAssetBytes(await read()):'':null;
 const parsed=await note.document({adopt}),revision=note.revision,virtual=nmproject.notePath(project.file,id);
 const opened=await notesStore.register({path:virtual,text:parsed.text,assets:parsed.assets,id:parsed.id,meta:parsed.meta,created:parsed.created,revision});
 opened.externalRevisionChecked=revision;opened.projectNote={file:project.file,id,readOnly:!!note.readOnly};
 return opened;
}
module.exports={openNote};
