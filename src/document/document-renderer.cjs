const MarkdownIt=require('markdown-it');
const Turndown=require('turndown');
const {gfm}=require('turndown-plugin-gfm');
const {imageSize}=require('image-size');
const syntax=require('../shared/syntax-highlighter.cjs');
const graphics=require('../shared/graphic-blocks.cjs');
function imageDimensions(bytes){try{const size=imageSize(bytes),rotated=size.orientation>=5&&size.orientation<=8,width=rotated?size.height:size.width,height=rotated?size.width:size.height;return Number.isFinite(width)&&Number.isFinite(height)&&width>0&&height>0&&width<=1000000&&height<=1000000?{width,height}:null;}catch{return null;}}
const md=new MarkdownIt({html:false,linkify:true,breaks:false,typographer:false,highlight:(text,language)=>syntax.highlight(text,language)});
// markdown-it rejects file: destinations; NoteMind renders them as ordinary links (display only: clicks never open local files, see main's will-navigate guard). javascript:, vbscript: and data: stay rejected.
const validateLink=md.validateLink.bind(md);md.validateLink=url=>/^file:/i.test(String(url).trim())||validateLink(url);
// A page break is an explicit block marker in NoteMind's Markdown format.
require('../shared/markdown-footnotes.cjs')(md);
md.block.ruler.before('paragraph','notemind_page_break',(state,startLine,endLine,silent)=>{if(state.env?.markdownMode)return false;const start=state.bMarks[startLine]+state.tShift[startLine],end=state.eMarks[startLine];if(state.sCount[startLine]-state.blkIndent>3||!/^\\newpage[ \t]*$/.test(state.src.slice(start,end)))return false;if(silent)return true;const token=state.push('notemind_page_break','hr',0);token.block=true;token.map=[startLine,startLine+1];state.line=startLine+1;return true;});
// Markdown tables use a safe, attribute-free line break for multiline entries.
md.inline.ruler.before('emphasis','table_break',(state,silent)=>{const match=state.src.slice(state.pos).match(/^<br\s*\/?\s*>/i);if(!match)return false;if(!silent)state.push('hardbreak','br',0);state.pos+=match[0].length;return true;});
md.inline.ruler.before('emphasis','highlight',(state,silent)=>{if(state.env?.markdownMode)return false;const start=state.pos;if(state.src.slice(start,start+2)!=='==')return false;const end=state.src.indexOf('==',start+2);if(end<start+3||state.src.slice(start+2,end).includes('\n'))return false;if(!silent){state.push('mark_open','mark',1);const children=[],nested=new state.md.inline.State(state.src,state.md,state.env,children);nested.pos=start+2;nested.posMax=end;nested.level=state.level+1;state.md.inline.tokenize(nested);for(const rule of state.md.inline.ruler2.getRules(''))rule(nested);for(const child of children)state.tokens.push(child);state.push('mark_close','mark',-1);}state.pos=end+2;return true;});
// Pandoc-style inline notes stay in the Markdown source at their point of use.
md.inline.ruler.before('emphasis','notemind_inline_footnote',(state,silent)=>{if(state.env?.markdownMode||state.env?.notemindFootnoteDepth||state.src.slice(state.pos,state.pos+2)!=='^[')return false;let depth=1,end=-1;for(let at=state.pos+2;at<state.src.length;at++){if(state.src[at]==='\\'){at++;continue;}if(state.src[at]==='[')depth++;else if(state.src[at]===']'&&!--depth){end=at;break;}}if(end<0)return false;const content=state.src.slice(state.pos+2,end);if(!content.trim())return false;if(!silent){const notes=state.env?.notemindFootnotes;if(!Array.isArray(notes))return false;const index=notes.push(content);const token=state.push('notemind_footnote_ref','sup',0);token.meta={index,content};}state.pos=end+1;return true;});
// Underline is the one inline HTML tag kept: <u>…</u> inside a single inline run, so the rest of the text stays escaped.
md.inline.ruler.before('emphasis','underline',(state,silent)=>{const rest=state.src.slice(state.pos);if(/^<u>/i.test(rest)&&/<\/u>/i.test(rest.slice(3))){if(!silent){state.push('u_open','u',1);(state.notemindUnderlines ||= []).push(state.level);}state.pos+=3;return true;}if(/^<\/u>/i.test(rest)&&state.notemindUnderlines?.at(-1)===state.level){if(!silent){state.notemindUnderlines.pop();state.push('u_close','u',-1);}state.pos+=4;return true;}return false;});
// Text colour (docs/NM-FORMAT-v2.md §4.17): `[text]{color=red}` becomes <span class="nm-color nm-color-red" data-color="red">. The grammar lives in shared/text-colour.cjs. Markdown mode has no colour: the text stays literal.
md.inline.ruler.before('emphasis','nm_color',(state,silent)=>{// Silent scans (a link label looking for its closing bracket) must see a bare bracket: markdown-it refuses a link whose text holds another token that starts with `[`.
if(silent||state.src.charCodeAt(state.pos)!==0x5B||state.env?.markdownMode)return false;const found=textColour.match(state.src,state.pos,state.posMax);if(!found)return false;{const open=state.push('nm_color_open','span',1);open.attrs=[['class','nm-color nm-color-'+found.name],['data-color',found.name]];open.meta={name:found.name};const at=state.pos,max=state.posMax;state.pos=found.open+1;state.posMax=found.close;state.md.inline.tokenize(state);state.pos=at;state.posMax=max;state.push('nm_color_close','span',-1);}state.pos=found.end;return true;});
// A paragraph that is only <br> is a blank line somebody wrote; the editor's own empty line is white space (markdown-writer.cjs).
md.core.ruler.after('inline','written_breaks',state=>{if(state.env?.keepDefinitions)state.tokens.forEach((t,i)=>{if(t.type==='inline'&&t.children.length&&t.children.every(c=>c.type==='hardbreak')&&state.tokens[i-1]?.type==='paragraph_open')state.tokens[i-1].attrSet('data-written-break','');});});
md.core.ruler.after('inline','tasks',state=>{for(let i=0;i<state.tokens.length;i++){const t=state.tokens[i];if(t.type!=='inline'||state.tokens[i-1]?.type!=='paragraph_open'||state.tokens[i-2]?.type!=='list_item_open')continue;
 // `[x]: # (comment)` is a definition of x: a ticked box is still a box there, not a link to it.
 const c=t.children||[];if(c[0]?.type==='link_open'&&/^[xX]$/.test(c[1]?.content)&&c[2]?.type==='link_close'&&/^\[[xX]\](?: |$)/.test(t.content)){const box=c[1];box.content='['+box.content+']';box.level=0;c.splice(0,3,box);if(c[1]?.type==='text')box.content+=c.splice(1,1)[0].content;}
 const first=c[0];// An empty item lost the space after its brackets with the end of the line.
if(first?.type!=='text'||!/^\[[ xX]\] /.test(first.content)&&!(t.children.length===1&&/^\[[ xX]\]$/.test(first.content)))continue;const checked=first.content[1].toLowerCase()==='x';first.content=first.content.slice(4);const input=new state.Token('task_check','input',0);input.meta={checked};t.children.unshift(input);state.tokens[i-2].attrSet('class','task-item');}});
md.renderer.rules.task_check=(tokens,index)=>'<input type="checkbox" aria-label="Complete task"'+(tokens[index].meta.checked?' checked':'')+' contenteditable="false"> ';
md.renderer.rules.notemind_footnote_ref=(tokens,index)=>{const {index:id,content}=tokens[index].meta;return '<sup class="notemind-footnote-ref" id="notemind-footnote-ref-'+id+'" data-notemind-footnote-index="'+id+'" data-notemind-footnote="'+encodeURIComponent(content)+'" contenteditable="false"><a href="#notemind-footnote-'+id+'" role="doc-noteref" aria-label="Footnote '+id+'">'+id+'</a></sup>';};
const calloutLabels={NOTE:'Note',TIP:'Tip',IMPORTANT:'Important',WARNING:'Warning',CAUTION:'Caution'};
md.core.ruler.after('inline','notemind_callouts',state=>{for(let i=0;i<state.tokens.length;i++){const open=state.tokens[i];if(open.type!=='blockquote_open')continue;const inline=state.tokens[i+1]?.type==='paragraph_open'?state.tokens[i+2]:null,first=inline?.children[0];if(first?.type!=='text')continue;// The marker opens the quote's own first line: one inside a nested quote or below a code block belongs there.
const match=/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(first.content);if(!match)continue;const kind=match[1].toUpperCase();first.content=first.content.slice(match[0].length);open.attrSet('class','note-callout note-callout-'+kind.toLowerCase());open.attrSet('data-callout',kind);const label=new state.Token('notemind_callout_label','span',0);label.meta={text:calloutLabels[kind]};inline.children.unshift(label);}});
md.renderer.rules.notemind_callout_label=(tokens,index)=>'<span class="notemind-callout-label" aria-hidden="true">'+md.utils.escapeHtml(tokens[index].meta.text)+'</span>';
// Definitions draw nothing. A page that is written back (`keepDefinitions`) carries their source as a comment in their place.
const sourceLines=(source,token)=>{const lines=source.slice(...token.map).map(line=>line.replace(/^[ \t>]*/,'').trimEnd());lines[0]=lines[0].slice(lines[0].indexOf('['));return lines.join('\n');};
md.core.ruler.before('strip_references','notemind_definitions',state=>{if(!state.env?.keepDefinitions)return;const out=[];let source;for(const t of state.tokens){const note=t.type==='footnote_reference_open';if(!note&&t.type!=='reference_definition'||state.env.markdownMode&&t.level===0){out.push(t);continue;}const content=note?t.meta.source:sourceLines(source??=state.src.split('\n'),t),last=out.at(-1);if(last?.type==='notemind_definition'&&last.map[1]===t.map[0]&&last.level===t.level){last.content+='\n'+content;last.map=[last.map[0],t.map[1]];}else{const kept=new state.Token('notemind_definition','',0);Object.assign(kept,{content,map:t.map,level:t.level,block:true});out.push(kept);}if(note)out.push(t);}state.tokens=out;});
md.renderer.rules.notemind_definition=(tokens,index)=>writer.sourceComment(tokens[index].content);
// A fence naming a graphic kind (```timeline) renders as that graphic; its source is kept for saving.
const fenceRule=md.renderer.rules.fence;
// An unclosed graphic fence stays ordinary code, so it never hides the rest of the note.
md.core.ruler.push('notemind_graphic_fences',state=>{for(const t of state.tokens)if(t.type==='fence'&&graphics.kindOf(t.info)&&!graphics.closed(t,state.src))t.meta={...t.meta,unclosedGraphic:true};});
// §4.18 Code output: an `output` fence right after a Python, C, C++ or Rust block is that block's last run, shown under it.
const RUNNABLE_CODE=new Set(['python','c','cpp','rust']),OUTPUT_INFO=/^output(?:[ \t]+exit=(-?\d{1,9}))?[ \t]*$/;
md.core.ruler.push('notemind_code_output',state=>{if(state.env?.markdownMode)return;const tokens=state.tokens;for(let i=1;i<tokens.length;i++){const t=tokens[i],prev=tokens[i-1],found=t.type==='fence'&&OUTPUT_INFO.exec(t.info.trim());if(!found||prev.type!=='fence'||prev.meta?.output||!RUNNABLE_CODE.has(syntax.resolve(prev.info.trim().split(/\s+/)[0]||'')))continue;prev.meta={...prev.meta,output:{text:t.content.replace(/\n$/,''),exit:found[1]===undefined?0:Number(found[1])}};tokens.splice(i,1);i--;}});
const codeOutputHtml=output=>'<div class="code-output" data-code-output="" data-editor-control="code-output" contenteditable="false" data-state="'+(output.exit===0?'ok':'failed')+'" data-exit="'+output.exit+'"><div class="code-output-head"><span class="code-output-label">'+(output.exit===0?'Output':'Exit '+output.exit)+'</span><button type="button" class="code-output-close" title="Remove the output" aria-label="Remove the output">×</button></div><pre class="code-output-text">'+md.utils.escapeHtml(output.text)+'</pre></div>';
md.renderer.rules.fence=(tokens,index,options,env,self)=>{const t=tokens[index],kind=!env.markdownMode&&!t.meta?.unclosedGraphic&&graphics.kindOf(t.info);if(kind)return graphics.html(kind,t.content,t.markup,{theme:env.graphicTheme,maxWidth:env.graphicMaxWidth},t.info);if(t.info.trim()!==firstWord(t.info))t.attrSet('data-info',t.info.trim());const html=fenceRule(tokens,index,options,env,self),output=t.meta?.output;if(!output)return html;const end=html.lastIndexOf('</pre>');return end<0?html:html.slice(0,end)+codeOutputHtml(output)+html.slice(end);};
// The language a fence names, as its class shows it.
const firstWord=info=>md.utils.unescapeAll(info||'').trim().split(/\s+/)[0];
// Markdown normalizes destinations; storage keeps the exact owned filename.
function resolveAssetName(name,...owners){
 if(typeof name!=='string')return null;
 for(const owner of owners)if(owner&&Object.hasOwn(owner,name))return name;
 if(/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(name))return null;
 let decoded;try{decoded=decodeURIComponent(name);}catch{return null;}
 if(decoded===name||/^(?:[a-z][a-z0-9+.-]*:|\/|\\)/i.test(decoded))return null;
 for(const owner of owners)if(owner&&Object.hasOwn(owner,decoded))return decoded;
 return null;
}
const mime=name=>({'png':'image/png','jpg':'image/jpeg','jpeg':'image/jpeg','svg':'image/svg+xml','gif':'image/gif','webp':'image/webp','bmp':'image/bmp','avif':'image/avif'})[name.split('.').pop().toLowerCase()];
const imageWidth=value=>Number.isInteger(value)&&value>=16&&value<=8192?value:null;
md.renderer.rules.image=(tokens,index,options,env)=>{const t=tokens[index],given=t.attrGet('src'),name=resolveAssetName(given,env.assets),data=name===null?undefined:env.assets[name],type=mime(name||given);const kept=t.attrGet('title')?' data-image-title="'+md.utils.escapeHtml(t.attrGet('title'))+'"':'';// A picture that cannot be shown keeps its source beside its description.
if(!data||!type)return '<span class="missing-image" data-image-source="'+md.utils.escapeHtml(given||'')+'" data-image-alt="'+md.utils.escapeHtml(t.content)+'"'+kept+' contenteditable="false">'+md.utils.escapeHtml(t.content||'Image')+'</span>';const src=env.imageUrl?env.imageUrl(name,data,type):'data:'+type+';base64,'+data;const size=env.imageSize?.(name,data,type),dimensions=size?' width=\"'+size.width+'\" height=\"'+size.height+'\"':'',width=env.markdownMode?null:imageWidth(env.meta?.imageWidths?.[name]);const image='<img'+dimensions+(width?' data-image-width style=\"width:'+width+'px\"':'')+' data-asset="'+md.utils.escapeHtml(name)+'" src="'+md.utils.escapeHtml(src)+'"'+(env.imageUrl&&!env.eagerImages?' loading="lazy" decoding="async"':'')+' alt="'+md.utils.escapeHtml(t.content)+'"'+kept+'>';const pane=env.markdownMode?undefined:env.meta?.graphicsPanes?.[name],floating=pane?.docked===false||(pane?.docked===undefined&&pane?.inkOnly===true);return pane||!env.markdownMode&&env.assets?.[name+'.json']?'<span class="graphics-pane'+(pane?.inkOnly===true?' ink-only':'')+(floating?' floating-graphics':'')+'" data-graphics-pane="'+md.utils.escapeHtml(name)+'" contenteditable="false" role="group" aria-label="Graphics pane">'+image+'<button type="button" data-editor-control="graphics" data-edit-graphics="" title="Edit this drawing in the capture pane">Edit in Wacom</button></span>':image;};
const td=new Turndown({headingStyle:'atx',codeBlockStyle:'fenced',bulletListMarker:'-',emDelimiter:'*'});td.use(gfm);
const textColour=require('../shared/text-colour.cjs'),writer=require('./markdown-writer.cjs')({md,td,colourName:n=>colourName(n)});
td.addRule('embedded',{filter:'img',replacement:(_,n)=>writer.picture(n.getAttribute('alt')??'Image',md.normalizeLink(n.getAttribute('data-asset')||n.getAttribute('src')||''),n.getAttribute('data-image-title'))});
td.addRule('missingImage',{filter:n=>n.nodeName==='SPAN'&&n.hasAttribute('data-image-source'),replacement:(_,n)=>{const alt=n.getAttribute('data-image-alt')||'',flat=text=>text.replace(/\s+/g,' ').trim(),shown=flat(n.textContent);return writer.picture(shown===flat(alt||'Image')?alt:shown,n.getAttribute('data-image-source'),n.getAttribute('data-image-title'));}});
md.renderer.rules.notemind_page_break=()=>'<hr class="notemind-page-break" data-page-break>\n';
// A line break inside a heading stays in the heading as <br>; a trailing one is only the editor's empty-line placeholder.
const headingOf=n=>{for(let p=n.parentNode;p;p=p.parentNode)if(/^H[1-6]$/.test(p.nodeName))return p;return null;};
const lastLine=n=>{for(let s=n.nextSibling;s;s=s.nextSibling){if(s.nodeName==='BR'||s.nodeType===1&&s.hasAttribute&&s.hasAttribute('data-editor-control'))continue;if(s.nodeType===3&&!s.nodeValue.replace(/[\s\u00a0]/g,''))continue;return false;}const p=n.parentNode;return !p||/^H[1-6]$/.test(p.nodeName)||lastLine(p);};
td.addRule('headingBreak',{filter:n=>n.nodeName==='BR'&&!!headingOf(n),replacement:(_,n)=>lastLine(n)?'':writer.mark('r')+'<br>'});
td.addRule('task',{filter:n=>n.nodeName==='INPUT'&&n.getAttribute('type')==='checkbox',replacement:(_,n)=>n.checked?'[x] ':'[ ] '});
td.addRule('underline',{filter:['u','ins'],replacement:content=>content.trim()?'<u>'+content+'</u>':content});
// A colour span is written only for a palette name, never inside another span (the innermost wins), and never in Markdown mode (td.markdownMode).
const colourName=n=>n.nodeType===1&&n.nodeName==='SPAN'&&n.classList.contains('nm-color')?textColour.nameOf(n.getAttribute('data-color')||(n.getAttribute('class')||'').split(/\s+/).find(c=>/^nm-color-/.test(c))?.slice(9)):null;
td.addRule('textColour',{filter:n=>!!colourName(n),replacement:(content,n)=>{if(td.markdownMode||n.querySelector('.nm-color'))return content;const wrapped=textColour.wrap(writer.bracketed(content).replace(/^(\s*)\^/gm,'$1\\^'),colourName(n));
// A `[` right after a literal ! or ^ is not a span (§4.17), so that character is written escaped (markdown-writer.cjs settles the mark).
return wrapped!==content&&/[!^]$/.test(n.previousSibling?.nodeType===3?n.previousSibling.nodeValue:'')?writer.mark('b')+wrapped:wrapped;}});
td.addRule('inlineFootnote',{filter:n=>n.nodeName==='SUP'&&n.hasAttribute('data-notemind-footnote'),replacement:(_,n)=>{let content='';try{content=decodeURIComponent(n.getAttribute('data-notemind-footnote')||'');}catch{}return '^['+content+']';}});
td.addRule('gfmFootnoteRef',{filter:n=>n.nodeName==='SUP'&&n.hasAttribute('data-footnote-label'),replacement:(_,n)=>'[^'+n.getAttribute('data-footnote-label')+']'+writer.mark('n')});
td.addRule('gfmFootnotes',{filter:n=>n.nodeName==='SECTION'&&n.hasAttribute('data-generated-footnotes'),replacement:()=>''});
// Raised and lowered text (raised-text.cjs). What has no characters of its own keeps its formatting between the brackets.
const {characters,raised}=require('../shared/raised-text.cjs');
td.addRule('raised',{filter:n=>(n.nodeName==='SUP'||n.nodeName==='SUB')&&!n.hasAttribute('data-notemind-footnote')&&!n.hasAttribute('data-footnote-label')&&!n.querySelector('a,img'),replacement:(content,n)=>characters(n.textContent,n.nodeName==='SUP')??(/\d/.test(n.textContent)?(n.nodeName==='SUP'?'^(':'\\_(')+content.trim()+')':content)});
td.addRule('generatedFootnotes',{filter:n=>n.nodeName==='SECTION'&&n.classList.contains('notemind-footnotes'),replacement:()=>''});
td.addRule('calloutLabel',{filter:n=>n.nodeName==='SPAN'&&n.classList.contains('notemind-callout-label'),replacement:()=>''});
td.addRule('callout',{filter:n=>n.nodeName==='BLOCKQUOTE'&&n.hasAttribute('data-callout'),replacement:(content,n)=>{const body=content.trim(),quoted=body?body.split('\n').map(line=>line?'> '+line:'>').join('\n'):'> ',apart=/^(?:\[[^\]]+\]:|(?!1[.)] )\d{1,9}[.)]|[-+](?:\n|$))/.test(body)?'>\n':'';return '\n\n> [!'+n.getAttribute('data-callout')+']\n'+apart+quoted+'\n\n';}});
td.addRule('pageBreak',{filter:n=>n.nodeType===1&&n.hasAttribute('data-page-break'),replacement:()=> '\n\n\\newpage\n\n'});
const graphicNode=n=>n.nodeType===1&&n.hasAttribute('data-graphic')&&n.hasAttribute('data-source'),graphicMarkdown=(_,n)=>'\n\n'+graphics.markdownOf(n)+'\n\n';td.addRule('graphic',{filter:graphicNode,replacement:graphicMarkdown});
// A graphic without any text is still a block, never blank.
const blankGraphic=td.rules.blankRule.replacement;td.rules.blankRule.replacement=(content,n)=>graphicNode(n)?graphicMarkdown(content,n):blankGraphic(content,n);
td.addRule('editorControls',{filter:n=>n.hasAttribute('data-editor-control'),replacement:()=>''});
// A code block with a kept run writes its fence, then the `output` fence (§4.18).
const keptOutput=n=>{if(n.nodeName!=='PRE'||n.firstChild?.nodeName!=='CODE')return null;for(const child of n.childNodes)if(child.nodeType===1&&child.hasAttribute('data-code-output')&&/^(ok|failed)$/.test(child.getAttribute('data-state')||'')&&/^-?\d{1,9}$/.test(child.getAttribute('data-exit')||''))return child;return null;};
// A fence line closes the block with up to three spaces before it, and in a quote or list with its markers.
const fenceFor=(text,char='`')=>{let size=3;for(const m of text.matchAll(new RegExp('^[ \\t>]*('+char+'{3,})','gm')))size=Math.max(size,m[1].length+1);return char.repeat(size);};
// The whole info string goes back, also the words after the language; one with a backtick needs a tilde fence.
const codeFence=code=>{const language=((code.getAttribute('class')||'').match(/(?:^|\s)language-(\S+)/)||[null,''])[1],raw=code.getAttribute('data-info')||'',info=!raw||!language?language:firstWord(raw)===language?raw:language+raw.replace(/^\S+/,''),text=code.textContent,fence=fenceFor(text,info.includes('`')?'~':'`');return fence+info+'\n'+(text?text.replace(/\n$/,'')+'\n':'')+fence;};
td.addRule('codeBlock',{filter:n=>n.nodeName==='PRE'&&n.firstChild?.nodeName==='CODE',replacement:(_,n)=>'\n\n'+codeFence(n.firstChild)+'\n\n'});
td.addRule('codeWithOutput',{filter:n=>!td.markdownMode&&!!keptOutput(n),replacement:(_,n)=>{const out=keptOutput(n),exit=Number(out.getAttribute('data-exit')),result=(out.querySelector('.code-output-text')?.textContent||'').replace(/\n$/,''),outFence=fenceFor(result);return '\n\n'+codeFence(n.firstChild)+'\n\n'+outFence+'output'+(exit===0?'':' exit='+exit)+'\n'+result+(result?'\n':'')+outFence+'\n\n';}});
td.addRule('stackedImageJoin',{
 filter:n=>n.nodeName==='SPAN'&&n.classList.contains('image-join-line')&&n.classList.contains('stacked'),
 replacement:content=>content.trim()?'\n\n'+content.trim()+'\n\n':''
});
td.addRule('attachment',{filter:n=>n.nodeName==='A'&&n.hasAttribute('data-attachment'),replacement:(_,n)=>writer.mark('b')+'['+(n.getAttribute('data-title')||'Attachment').replace(/[\\[\]]/g,'\\$&')+']('+writer.destination(md.normalizeLink(n.getAttribute('data-attachment')))+')'});
const cellAlignment=cell=>/(?:^|;)\s*text-align\s*:\s*(left|center|right)/i.exec(cell?.getAttribute('style')||'')?.[1].toLowerCase()||(/^(?:left|center|right)$/i.exec(cell?.getAttribute('align')||'')?.[0]||'').toLowerCase(),dividers={'':'---',left:':---',center:':---:',right:'---:'};
// Markdown has no merged cells: a cell stands in the first place it covers and the other places stay empty, so the cells after it keep
// their columns. A column in which no cell starts holds nothing and is left out, as when one cell is set to span "all" columns.
function tableCells(node){
 const rows=Array.from(node.querySelectorAll('tr')).filter(row=>row.closest('table')===node),grid=rows.map(()=>[]),used=new Set();
 rows.forEach((row,y)=>{let x=0;for(const cell of Array.from(row.children).filter(n=>['TD','TH'].includes(n.nodeName))){
  while(grid[y][x]!==undefined)x++;
  // rowspan 0 reaches the last row. The width is capped so that a made-up number cannot cost much work.
  const wide=Math.min(100,Math.max(1,parseInt(cell.getAttribute('colspan'),10)||1)),down=parseInt(cell.getAttribute('rowspan'),10),tall=Math.min(rows.length-y,down===0?rows.length:Math.max(1,down||1));
  for(let dy=0;dy<tall;dy++)for(let dx=0;dx<wide;dx++)grid[y+dy][x+dx]??=null;
  grid[y][x]=cell;used.add(x);x+=wide;
 }});
 const columns=[...used].sort((a,b)=>a-b);return grid.map(row=>columns.filter(x=>x<row.length).map(x=>row[x]||null));
}
td.addRule('tables',{filter:'table',replacement:(_,node)=>{const cells=tableCells(node),rows=cells.map(row=>row.map(n=>!n?'':writer.cell(td.turndown(n.innerHTML)).trim().replace(/ *\n/g,'<br>').replace(/\|/g,'\\|')));if(!rows.length)return '';const width=Math.max(...rows.map(r=>r.length));const line=row=>'| '+Array.from({length:width},(_,i)=>row[i]||'').join(' | ')+' |';return '\n\n'+[line(rows[0]),line(Array.from({length:width},(_,i)=>dividers[cells.map(row=>cellAlignment(row[i])).find(Boolean)||''])),...rows.slice(1).map(line)].join('\n')+'\n\n';}});
const linkOpen=md.renderer.rules.link_open || ((tokens,i,opts,env,self)=>self.renderToken(tokens,i,opts));
md.renderer.rules.link_open=(tokens,i,opts,env,self)=>{const t=tokens[i],given=t.attrGet('href'),href=resolveAssetName(given,env.assets,env.metadataAttachments?env.meta?.attachments:null)||given;if((Object.hasOwn(env.assets||{},href)&&env.assets[href]||env.metadataAttachments&&Object.hasOwn(env.meta?.attachments||{},href)&&env.meta.attachments[href])&&!mime(href)){const info=env.meta?.attachments?.[href]||{},title=info.title || tokens[i+1]?.content || href.split('/').pop();t.attrSet('data-attachment',href);t.attrSet('data-title',title);t.attrSet('contenteditable','false');t.attrSet('class','attachment-card');const thumbName=resolveAssetName(info.thumbnail,env.assets),thumb=thumbName!==null&&env.assets[thumbName],thumbUrl=thumb&&(env.imageUrl?env.imageUrl(thumbName,thumb,'image/png'):'data:image/png;base64,'+thumb),size=thumb&&env.imageSize?.(thumbName,thumb,'image/png'),dimensions=size?' width="'+size.width+'" height="'+size.height+'"':'';return linkOpen(tokens,i,opts,env,self)+(thumb?'<img alt="PDF preview" data-asset="'+md.utils.escapeHtml(thumbName)+'" src="'+md.utils.escapeHtml(thumbUrl)+'"'+dimensions+(env.imageUrl&&!env.eagerImages?' loading="lazy" decoding="async"':'')+'>':'')+'<span class="attachment-label">'+(info.pages?md.utils.escapeHtml(String(info.pages))+' pages · ':'');}if(t.info==='auto')t.attrSet('data-bare-link',t.markup);return linkOpen(tokens,i,opts,env,self);};
md.renderer.rules.link_close=(tokens,i,opts,env,self)=>{let depth=1,open;for(let j=i-1;j>=0;j--){if(tokens[j].type==='link_close')depth++;if(tokens[j].type==='link_open'&&!--depth){open=tokens[j];break;}}return (open?.attrGet('data-attachment')?'</span>':'')+'</a>';};
// An older rich editor left a marker-only paragraph and a leading nonbreaking space when it split prose.
function restoreFootnoteFlow(tokens){
 const flow=[];
 const plainText=token=>['text','code_inline'].includes(token.type)&&token.content.trim();
 for(let i=0;i<tokens.length;i++){
  const open=tokens[i],body=tokens[i+1],previous=flow.at(-2),close=flow.at(-1);
  const marker=open.type==='paragraph_open'&&body.children.length===1&&body.children[0];
  if(marker?.type!=='notemind_footnote_ref'||close?.type!=='paragraph_close'||previous.level!==body.level){flow.push(open);continue;}
  const next=tokens[i+3]?.type==='paragraph_open'?tokens[i+4]:null;
  const before=previous.children.findLast(plainText)?.content.trimEnd();
  const continuation=next?.children[0];
  if(!before||!next?.content.startsWith('\u00a0')||next.level!==body.level||continuation?.type!=='text'||
    !/^\u00a0\p{Ll}/u.test(continuation.content)||/[.!?…][)\]"'”’]*$/u.test(before)){flow.push(open);continue;}
  continuation.content=' '+continuation.content.slice(1);
  previous.children=previous.children.concat(marker,next.children);
  i+=5;
 }
 return flow;
}
function renderFootnotes(notes,env){if(!notes.length)return '';const items=notes.map((content,index)=>'<li id="notemind-footnote-'+(index+1)+'" data-notemind-footnote-index="'+(index+1)+'" role="doc-endnote">'+md.renderInline(content,{...env,notemindFootnoteDepth:true,notemindFootnotes:[]})+' <a class="notemind-footnote-backref" href="#notemind-footnote-ref-'+(index+1)+'" role="doc-backlink" aria-label="Back to footnote reference">↩</a></li>').join('');return '\n<section class="notemind-footnotes" role="doc-endnotes" aria-label="Footnotes" contenteditable="false"><h2>Footnotes</h2><ol>'+items+'</ol></section>\n';}
md.render=function(text,env={}){const notes=[],scope={...env,notemindFootnotes:notes},tokens=md.parse(text,scope),html=md.renderer.render(notes.length?restoreFootnoteFlow(tokens):tokens,md.options,scope);return scope.omitInlineFootnotes?html:html+renderFootnotes(notes,scope);};
function render(text,assets={},meta={},imageUrl,imageSize,{eagerImages=false,metadataAttachments=false,graphicTheme,graphicMaxWidth,omitInlineFootnotes=false,markdownMode=false,inline=false,footnoteLabels}={}){const env={assets,meta,imageUrl,imageSize,eagerImages,metadataAttachments,graphicTheme,graphicMaxWidth,omitInlineFootnotes,markdownMode};
 // A part of a note: the marks of these footnotes are marks although their definitions stand elsewhere, and no list of them is drawn.
 if(footnoteLabels)Object.assign(env,{footnotes:{refs:Object.fromEntries(footnoteLabels.map(label=>[':'+label,-1]))},footnoteMarksOnly:true});
 return inline?md.renderInline(text,{...env,notemindFootnotes:[]}):md.render(text,{...env,keepDefinitions:true});}
const toMarkdown=writer.write;
// `metadata` is the Markdown metadata codec (docs/NM-FORMAT-v2.md §3-§4): the editor's source view and any web reader use it.
const markdownMode=require('../shared/markdown-mode-model.cjs')({md,td,write:writer.write});
module.exports={textColour,markdownMode,render,toMarkdown,md,mime,imageDimensions,imageWidth,syntax,resolveAssetName,graphics,raised,metadata:require('../archive/markdown-metadata.cjs')};
