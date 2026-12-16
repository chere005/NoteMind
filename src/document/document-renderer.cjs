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
const textColour=require('../shared/text-colour.cjs');
md.inline.ruler.before('emphasis','nm_color',(state,silent)=>{// Silent scans (a link label looking for its closing bracket) must see a bare bracket: markdown-it refuses a link whose text holds another token that starts with `[`.
if(silent||state.src.charCodeAt(state.pos)!==0x5B||state.env?.markdownMode)return false;const found=textColour.match(state.src,state.pos,state.posMax);if(!found)return false;{const open=state.push('nm_color_open','span',1);open.attrs=[['class','nm-color nm-color-'+found.name],['data-color',found.name]];open.meta={name:found.name};const at=state.pos,max=state.posMax;state.pos=found.open+1;state.posMax=found.close;state.md.inline.tokenize(state);state.pos=at;state.posMax=max;state.push('nm_color_close','span',-1);}state.pos=found.end;return true;});
md.core.ruler.after('inline','tasks',state=>{for(let i=0;i<state.tokens.length;i++){const t=state.tokens[i];if(t.type!=='inline'||state.tokens[i-1]?.type!=='paragraph_open'||state.tokens[i-2]?.type!=='list_item_open')continue;const first=t.children?.[0];if(first?.type!=='text'||!/^\[[ xX]\] /.test(first.content))continue;const checked=first.content[1].toLowerCase()==='x';first.content=first.content.slice(4);const input=new state.Token('task_check','input',0);input.meta={checked};t.children.unshift(input);state.tokens[i-2].attrSet('class','task-item');}});
md.renderer.rules.task_check=(tokens,index)=>'<input type="checkbox" aria-label="Complete task"'+(tokens[index].meta.checked?' checked':'')+' contenteditable="false"> ';
md.renderer.rules.notemind_footnote_ref=(tokens,index)=>{const {index:id,content}=tokens[index].meta;return '<sup class="notemind-footnote-ref" id="notemind-footnote-ref-'+id+'" data-notemind-footnote-index="'+id+'" data-notemind-footnote="'+encodeURIComponent(content)+'" contenteditable="false"><a href="#notemind-footnote-'+id+'" role="doc-noteref" aria-label="Footnote '+id+'">'+id+'</a></sup>';};
const calloutLabels={NOTE:'Note',TIP:'Tip',IMPORTANT:'Important',WARNING:'Warning',CAUTION:'Caution'};
md.core.ruler.after('inline','notemind_callouts',state=>{for(let i=0;i<state.tokens.length;i++){const open=state.tokens[i];if(open.type!=='blockquote_open')continue;let end=i+1,depth=1;for(;end<state.tokens.length&&depth;end++){if(state.tokens[end].type==='blockquote_open')depth++;else if(state.tokens[end].type==='blockquote_close')depth--;}const inline=state.tokens.slice(i+1,end).find(token=>token.type==='inline'),first=inline?.children?.find(token=>token.type==='text');if(!first)continue;const match=/^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/i.exec(first.content);if(!match)continue;const kind=match[1].toUpperCase();first.content=first.content.slice(match[0].length);open.attrSet('class','note-callout note-callout-'+kind.toLowerCase());open.attrSet('data-callout',kind);const label=new state.Token('notemind_callout_label','span',0);label.meta={text:calloutLabels[kind]};inline.children.unshift(label);}});
md.renderer.rules.notemind_callout_label=(tokens,index)=>'<span class="notemind-callout-label" aria-hidden="true">'+md.utils.escapeHtml(tokens[index].meta.text)+'</span>';
// A fence naming a graphic kind (```timeline) renders as that graphic; its source is kept for saving.
const fenceRule=md.renderer.rules.fence;
// An unclosed graphic fence stays ordinary code, so it never hides the rest of the note.
md.core.ruler.push('notemind_graphic_fences',state=>{for(const t of state.tokens)if(t.type==='fence'&&graphics.kindOf(t.info)&&!graphics.closed(t,state.src))t.meta={...t.meta,unclosedGraphic:true};});
// §4.18 Code output: an `output` fence right after a Python, C, C++ or Rust block is that block's last run, shown under it.
const RUNNABLE_CODE=new Set(['python','c','cpp','rust']),OUTPUT_INFO=/^output(?:[ \t]+exit=(-?\d{1,9}))?[ \t]*$/;
md.core.ruler.push('notemind_code_output',state=>{if(state.env?.markdownMode)return;const tokens=state.tokens;for(let i=1;i<tokens.length;i++){const t=tokens[i],prev=tokens[i-1],found=t.type==='fence'&&OUTPUT_INFO.exec(t.info.trim());if(!found||prev.type!=='fence'||prev.meta?.output||!RUNNABLE_CODE.has(syntax.resolve(prev.info.trim().split(/\s+/)[0]||'')))continue;prev.meta={...prev.meta,output:{text:t.content.replace(/\n$/,''),exit:found[1]===undefined?0:Number(found[1])}};tokens.splice(i,1);i--;}});
const codeOutputHtml=output=>'<div class="code-output" data-code-output="" data-editor-control="code-output" contenteditable="false" data-state="'+(output.exit===0?'ok':'failed')+'" data-exit="'+output.exit+'"><div class="code-output-head"><span class="code-output-label">'+(output.exit===0?'Output':'Exit '+output.exit)+'</span><button type="button" class="code-output-close" title="Remove the output" aria-label="Remove the output">×</button></div><pre class="code-output-text">'+md.utils.escapeHtml(output.text)+'</pre></div>';
md.renderer.rules.fence=(tokens,index,options,env,self)=>{const t=tokens[index],kind=!env.markdownMode&&!t.meta?.unclosedGraphic&&graphics.kindOf(t.info);if(kind)return graphics.html(kind,t.content,t.markup,{theme:env.graphicTheme,maxWidth:env.graphicMaxWidth},t.info);const html=fenceRule(tokens,index,options,env,self),output=t.meta?.output;if(!output)return html;const end=html.lastIndexOf('</pre>');return end<0?html:html.slice(0,end)+codeOutputHtml(output)+html.slice(end);};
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
md.renderer.rules.image=(tokens,index,options,env)=>{const t=tokens[index],given=t.attrGet('src'),name=resolveAssetName(given,env.assets),data=name===null?undefined:env.assets[name],type=mime(name||given);if(!data||!type)return '<span class="missing-image">'+md.utils.escapeHtml(t.content||'Image')+'</span>';const src=env.imageUrl?env.imageUrl(name,data,type):'data:'+type+';base64,'+data;const size=env.imageSize?.(name,data,type),dimensions=size?' width=\"'+size.width+'\" height=\"'+size.height+'\"':'',width=env.markdownMode?null:imageWidth(env.meta?.imageWidths?.[name]);const image='<img'+dimensions+(width?' data-image-width style=\"width:'+width+'px\"':'')+' data-asset="'+md.utils.escapeHtml(name)+'" src="'+md.utils.escapeHtml(src)+'"'+(env.imageUrl&&!env.eagerImages?' loading="lazy" decoding="async"':'')+' alt="'+md.utils.escapeHtml(t.content)+'">';const pane=env.markdownMode?undefined:env.meta?.graphicsPanes?.[name],floating=pane?.docked===false||(pane?.docked===undefined&&pane?.inkOnly===true);return pane||!env.markdownMode&&env.assets?.[name+'.json']?'<span class="graphics-pane'+(pane?.inkOnly===true?' ink-only':'')+(floating?' floating-graphics':'')+'" data-graphics-pane="'+md.utils.escapeHtml(name)+'" contenteditable="false" role="group" aria-label="Graphics pane">'+image+'<button type="button" data-editor-control="graphics" data-edit-graphics="" title="Edit this drawing in the capture pane">Edit in Wacom</button></span>':image;};
const td=new Turndown({headingStyle:'atx',codeBlockStyle:'fenced',bulletListMarker:'-',emDelimiter:'*'});td.use(gfm);td.addRule('embedded',{filter:'img',replacement:(_,n)=>'!['+(n.getAttribute('alt')||'Image').replace(/\]/g,'\\]')+']('+md.normalizeLink(n.getAttribute('data-asset')||n.getAttribute('src')||'')+')'});
md.renderer.rules.notemind_page_break=()=>'<hr class="notemind-page-break" data-page-break>\n';
// These extra Markdown forms belong to element replacement rules. Text nodes
// containing the same characters must stay literal after saving and reopening.
const escapeText=td.escape.bind(td);td.escape=text=>escapeText(text).replace(/(\\*)([<>~])/g,(_,slashes,character)=>slashes+(slashes.length%2?'':'\\')+character);
// A line break inside a heading stays in the heading as <br>; a trailing one is only the editor's empty-line placeholder.
const headingOf=n=>{for(let p=n.parentNode;p;p=p.parentNode)if(/^H[1-6]$/.test(p.nodeName))return p;return null;};
const lastLine=n=>{for(let s=n.nextSibling;s;s=s.nextSibling){if(s.nodeName==='BR'||s.nodeType===1&&s.hasAttribute&&s.hasAttribute('data-editor-control'))continue;if(s.nodeType===3&&!s.nodeValue.replace(/[\s\u00a0]/g,''))continue;return false;}const p=n.parentNode;return !p||/^H[1-6]$/.test(p.nodeName)||lastLine(p);};
td.addRule('headingBreak',{filter:n=>n.nodeName==='BR'&&!!headingOf(n),replacement:(_,n)=>lastLine(n)?'':'<br>'});
td.addRule('task',{filter:n=>n.nodeName==='INPUT'&&n.getAttribute('type')==='checkbox',replacement:(_,n)=>n.checked?'[x] ':'[ ] '});
td.addRule('underline',{filter:['u','ins'],replacement:content=>content.trim()?'<u>'+content+'</u>':content});
td.addRule('strike',{filter:['del','s','strike'],replacement:content=>content.trim()?'~~'+content+'~~':content});
td.addRule('highlight',{filter:'mark',replacement:content=>'=='+content+'=='});
// A colour span is written only for a palette name, never inside another span (the innermost wins), and never in Markdown mode (td.markdownMode).
const escapeMark='\uE000'+Math.random().toString(36).slice(2)+'\uE000';
const colourName=n=>n.nodeType===1&&n.nodeName==='SPAN'&&n.classList.contains('nm-color')?textColour.nameOf(n.getAttribute('data-color')||(n.getAttribute('class')||'').split(/\s+/).find(c=>/^nm-color-/.test(c))?.slice(9)):null;
td.addRule('textColour',{filter:n=>!!colourName(n),replacement:(content,n)=>{if(td.markdownMode||n.querySelector('.nm-color'))return content;const wrapped=textColour.wrap(content,colourName(n));
// A `[` right after a literal ! or ^ is not a span (§4.17), so that character is written escaped; the mark is resolved in toMarkdown.
return wrapped!==content&&/[!^]$/.test(n.previousSibling?.nodeType===3?n.previousSibling.nodeValue:'')?escapeMark+wrapped:wrapped;}});
td.addRule('inlineFootnote',{filter:n=>n.nodeName==='SUP'&&n.hasAttribute('data-notemind-footnote'),replacement:(_,n)=>{let content='';try{content=decodeURIComponent(n.getAttribute('data-notemind-footnote')||'');}catch{}return '^['+content+']';}});
td.addRule('gfmFootnoteRef',{filter:n=>n.nodeName==='SUP'&&n.hasAttribute('data-footnote-label'),replacement:(_,n)=>'[^'+n.getAttribute('data-footnote-label')+']'});
td.addRule('gfmFootnotes',{filter:n=>n.nodeName==='SECTION'&&n.hasAttribute('data-generated-footnotes'),replacement:()=>''});
td.addRule('generatedFootnotes',{filter:n=>n.nodeName==='SECTION'&&n.classList.contains('notemind-footnotes'),replacement:()=>''});
td.addRule('calloutLabel',{filter:n=>n.nodeName==='SPAN'&&n.classList.contains('notemind-callout-label'),replacement:()=>''});
td.addRule('callout',{filter:n=>n.nodeName==='BLOCKQUOTE'&&n.hasAttribute('data-callout'),replacement:(content,n)=>{const body=content.trim(),quoted=body?body.split('\n').map(line=>line?'> '+line:'>').join('\n'):'> ';return '\n\n> [!'+n.getAttribute('data-callout')+']\n'+quoted+'\n\n';}});
td.addRule('pageBreak',{filter:n=>n.nodeType===1&&n.hasAttribute('data-page-break'),replacement:()=> '\n\n\\newpage\n\n'});
const graphicNode=n=>n.nodeType===1&&n.hasAttribute('data-graphic')&&n.hasAttribute('data-source'),graphicMarkdown=(_,n)=>'\n\n'+graphics.markdownOf(n)+'\n\n';td.addRule('graphic',{filter:graphicNode,replacement:graphicMarkdown});
// A graphic without any text is still a block, never blank.
const blankGraphic=td.rules.blankRule.replacement;td.rules.blankRule.replacement=(content,n)=>graphicNode(n)?graphicMarkdown(content,n):blankGraphic(content,n);
td.addRule('editorControls',{filter:n=>n.hasAttribute('data-editor-control'),replacement:()=>''});
// A code block with a kept run writes its fence, then the `output` fence (§4.18).
const keptOutput=n=>{if(n.nodeName!=='PRE'||n.firstChild?.nodeName!=='CODE')return null;for(const child of n.childNodes)if(child.nodeType===1&&child.hasAttribute('data-code-output')&&/^(ok|failed)$/.test(child.getAttribute('data-state')||'')&&/^-?\d{1,9}$/.test(child.getAttribute('data-exit')||''))return child;return null;};
const fenceFor=(text,char='`')=>{let size=3;for(const m of text.matchAll(new RegExp('^'+char+'{3,}','gm')))size=Math.max(size,m[0].length+1);return char.repeat(size);};
td.addRule('codeWithOutput',{filter:n=>!td.markdownMode&&!!keptOutput(n),replacement:(_,n,options)=>{const code=n.firstChild,language=((code.getAttribute('class')||'').match(/language-(\S+)/)||[null,''])[1],text=code.textContent,out=keptOutput(n),exit=Number(out.getAttribute('data-exit')),result=(out.querySelector('.code-output-text')?.textContent||'').replace(/\n$/,''),fence=fenceFor(text,(options.fence||'```').charAt(0)),outFence=fenceFor(result);return '\n\n'+fence+language+'\n'+text.replace(/\n$/,'')+'\n'+fence+'\n\n'+outFence+'output'+(exit===0?'':' exit='+exit)+'\n'+result+(result?'\n':'')+outFence+'\n\n';}});
td.addRule('stackedImageJoin',{
 filter:n=>n.nodeName==='SPAN'&&n.classList.contains('image-join-line')&&n.classList.contains('stacked'),
 replacement:content=>content.trim()?'\n\n'+content.trim()+'\n\n':''
});
td.addRule('attachment',{filter:n=>n.nodeName==='A'&&n.hasAttribute('data-attachment'),replacement:(_,n)=>'['+(n.getAttribute('data-title')||'Attachment').replace(/[\\[\]]/g,'\\$&')+']('+md.normalizeLink(n.getAttribute('data-attachment'))+')'});
td.addRule('tables',{filter:'table',replacement:(_,node)=>{const rows=Array.from(node.querySelectorAll('tr')).filter(row=>row.closest('table')===node).map(row=>Array.from(row.children).filter(n=>['TD','TH'].includes(n.nodeName)).map(n=>td.turndown(n.innerHTML).trim().replace(/ *\n/g,'<br>').replace(/\|/g,'\\|')));if(!rows.length)return '';const width=Math.max(...rows.map(r=>r.length));const line=row=>'| '+Array.from({length:width},(_,i)=>row[i]||'').join(' | ')+' |';return '\n\n'+[line(rows[0]),line(Array(width).fill('---')),...rows.slice(1).map(line)].join('\n')+'\n\n';}});
const linkOpen=md.renderer.rules.link_open || ((tokens,i,opts,env,self)=>self.renderToken(tokens,i,opts));
md.renderer.rules.link_open=(tokens,i,opts,env,self)=>{const t=tokens[i],given=t.attrGet('href'),href=resolveAssetName(given,env.assets,env.metadataAttachments?env.meta?.attachments:null)||given;if((Object.hasOwn(env.assets||{},href)&&env.assets[href]||env.metadataAttachments&&Object.hasOwn(env.meta?.attachments||{},href)&&env.meta.attachments[href])&&!mime(href)){const info=env.meta?.attachments?.[href]||{},title=info.title || tokens[i+1]?.content || href.split('/').pop();t.attrSet('data-attachment',href);t.attrSet('data-title',title);t.attrSet('contenteditable','false');t.attrSet('class','attachment-card');const thumbName=resolveAssetName(info.thumbnail,env.assets),thumb=thumbName!==null&&env.assets[thumbName],thumbUrl=thumb&&(env.imageUrl?env.imageUrl(thumbName,thumb,'image/png'):'data:image/png;base64,'+thumb),size=thumb&&env.imageSize?.(thumbName,thumb,'image/png'),dimensions=size?' width="'+size.width+'" height="'+size.height+'"':'';return linkOpen(tokens,i,opts,env,self)+(thumb?'<img alt="PDF preview" data-asset="'+md.utils.escapeHtml(thumbName)+'" src="'+md.utils.escapeHtml(thumbUrl)+'"'+dimensions+(env.imageUrl&&!env.eagerImages?' loading="lazy" decoding="async"':'')+'>':'')+'<span class="attachment-label">'+(info.pages?md.utils.escapeHtml(String(info.pages))+' pages · ':'');}return linkOpen(tokens,i,opts,env,self);};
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
function render(text,assets={},meta={},imageUrl,imageSize,{eagerImages=false,metadataAttachments=false,graphicTheme,graphicMaxWidth,omitInlineFootnotes=false,markdownMode=false}={}){return md.render(text,{assets,meta,imageUrl,imageSize,eagerImages,metadataAttachments,graphicTheme,graphicMaxWidth,omitInlineFootnotes,markdownMode});}
function toMarkdown(html){const parts=td.turndown(html).split(escapeMark);return parts.reduce((out,part)=>(/[!^]$/.test(out)?out.slice(0,-1)+'\\'+out.slice(-1):out)+part);}
// `metadata` is the Markdown metadata codec (docs/NM-FORMAT-v2.md §3-§4): the editor's source view and any web reader use it.
const markdownMode=require('../shared/markdown-mode-model.cjs')({md,td});
module.exports={textColour,markdownMode,render,toMarkdown,md,mime,imageDimensions,imageWidth,syntax,resolveAssetName,graphics,metadata:require('../archive/markdown-metadata.cjs')};
