// What a PDF holds beside the pictures and the text of its pages, or of the pages in `only`.
export async function extrasOf(pdf,only){
 const wanted=only&&new Set(only),name=file=>String(file?.filename||'file'),out={files:[...(await pdf.getAttachments())?.values()||[]].map(name),outline:(await pdf.getOutline()||[]).length,links:0,marks:0,comments:0,fields:0};
 for(let index=1;index<=pdf.numPages;index++){if(wanted&&!wanted.has(index))continue;const page=await pdf.getPage(index);
  for(const note of await page.getAnnotations())switch(note.subtype){
   case'Link':if(note.url||note.unsafeUrl||note.dest)out.links++;break;
   case'FileAttachment':out.files.push(name(note.file));break;
   case'Widget':if(Array.isArray(note.fieldValue)?note.fieldValue.length:note.fieldValue&&note.fieldValue!=='Off')out.fields++;break;
   case'Popup':break;   // the window of another mark, which is counted
   default:out.marks++;if(note.contentsObj?.str?.trim())out.comments++;
  }
  page.cleanup();}
 return out;
}
