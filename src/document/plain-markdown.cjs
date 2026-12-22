// A standalone .md or .markdown file is plain Markdown (docs/NM-FORMAT-v2.md §8.1): on paper, in PDF and in Word its properties are left off,
// and what only means something in a note stays text. Returns null for a note.
function plainMarkdown(doc){
 const {markdownMode}=require('./document-renderer.cjs');
 return markdownMode.isMarkdownPath(doc.path)?{...doc,path:null,text:doc.text.slice(markdownMode.layout(doc.text).bodyStart),meta:{}}:null;
}
module.exports={plainMarkdown};
