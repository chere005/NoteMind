// NoteMind graphic blocks: fenced code blocks whose info string names a graphic kind.
// The .md file keeps the fenced source; the rendered view shows only the graphic.
// A kind is {name, label, describe(model), parse(text), serialize(model), render(model, options) -> {svg,width,height}, css(theme), sample()}.
// The renderer's editor popups register themselves by name in notes-graphics.js.
'use strict';

const kinds = Object.create(null);
function register(kind) { kinds[kind.name] = kind; return kind; }
register(require('./timeline.cjs'));

const infoName = info => String(info || '').trim().split(/\s+/)[0].toLowerCase();
const kindOf = info => { const name = infoName(info); return Object.hasOwn(kinds, name) ? kinds[name] : null; };
// Print and Word: a graphic wider than this is drawn to fit a page (a horizontal timeline turns vertical).
const PAGE_WIDTH = 960;
const escapeHtml = value => String(value).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

// The shortest backtick fence longer than any backtick run that starts a line inside the block.
function fenceFor(content) {
 let longest = 0;
 for (const m of String(content).matchAll(/^ {0,3}(`{3,})/gm)) longest = Math.max(longest, m[1].length);
 return '`'.repeat(Math.max(3, longest + 1));
}
// Complete fenced Markdown for a block body.
function block(name, content, markup) {
 const text = String(content ?? ''), body = !text || text.endsWith('\n') ? text : text + '\n';
 const fence = markup && /^(`{3,}|~{3,})$/.test(markup) && !body.split('\n').some(line => line.trim().startsWith(markup)) ? markup : fenceFor(body);
 return fence + name + '\n' + body + fence;
}

// ---- `width: N`, the display width every graphic kind accepts in its header ----
// A header line `width: N` (whole CSS pixels, read clamped to WIDTH_MIN..WIDTH_MAX) is the frame the graphic is drawn in.
// A kind with layoutWidth (the timeline) lays itself out at that width with text at its normal size (never narrower than
// its minWidth); any other kind is scaled to it. Any other value is kept as written and listed as not read.
// The header is every line before the kind's first body line (kind.bodyStart); the key sits at the start of a line.
const WIDTH_MIN = 160, WIDTH_MAX = 2400;
const lineText = (kind, line) => kind.splitComment ? kind.splitComment(line) : { text: line.replace(/\s+$/, ''), comment: '' };
function widthLine(kind, content) {
 const lines = String(content ?? '').split('\n');
 for (let index = 0; index < lines.length; index++) {
  const line = lines[index];
  if (kind.bodyStart?.(line)) break;
  if (/^\s/.test(line)) continue;
  const { text, comment } = lineText(kind, line), m = text.match(/^(width\s*:\s?)(.*)$/i);
  if (m) return { index, line, prefix: m[1], value: m[2].trim(), comment, lines };
 }
 return null;
}
const readWidth = value => /^\d+$/.test(value) ? Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, Number(value))) : null;
// The saved width, or null for the drawing's natural width.
function widthOf(kind, content) { const found = kind && widthLine(kind, content); return found ? readWidth(found.value) : null; }
// The source with its width set to `width`, or removed for null. Only the width line changes; a new one goes after
// the kind's own header keys (or first), and a changed one keeps its key spelling and comment.
function withWidth(kind, content, width) {
 const text = String(content ?? ''), found = widthLine(kind, text);
 if (width === null || width === undefined || width === '') {
  if (!found) return text;
  found.lines.splice(found.index, 1);
  return found.lines.join('\n');
 }
 const value = Math.round(Number(width));
 if (!Number.isFinite(value)) throw Error('A width is a whole number of pixels.');
 const next = String(Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, value)));
 if (found) { found.lines[found.index] = found.prefix + next + found.comment; return found.lines.join('\n'); }
 const lines = text ? text.split('\n') : [], keys = (kind.headerKeys || []).map(key => key.toLowerCase());
 let at = 0;
 for (let index = 0; index < lines.length; index++) {
  if (kind.bodyStart?.(lines[index])) break;
  const key = !/^\s/.test(lines[index]) && lineText(kind, lines[index]).text.match(/^([A-Za-z][\w-]*)\s*:/);
  if (key && keys.includes(key[1].toLowerCase())) at = index + 1;
 }
 lines.splice(at, 0, 'width: ' + next);
 return lines.join('\n') + (text ? '' : '\n');
}
// The lines a kind could not read, plus a width line whose value is not a whole number.
function unread(kind, content) {
 let lines = [];
 try { lines = (kind.ignored ? kind.ignored(kind.parse(content)) : []).map(problem => String(problem.text ?? '')); } catch {}
 const found = widthLine(kind, content);
 if (found && readWidth(found.value) === null) lines.unshift(found.line);
 return lines;
}
// The opening <svg> tag's width and height attributes, set to a display size; the viewBox is untouched.
function sizedSvg(svg, width, height) {
 const end = svg.indexOf('>'), r = n => String(Math.round(n * 10) / 10);
 if (!svg.startsWith('<svg') || end < 0) return svg;
 let tag = svg.slice(0, end);
 for (const [name, value] of [['width', width], ['height', height]]) {
  const attr = new RegExp('\\s' + name + '="[^"]*"');
  tag = attr.test(tag) ? tag.replace(attr, ' ' + name + '="' + r(value) + '"') : tag + ' ' + name + '="' + r(value) + '"';
 }
 return tag + svg.slice(end);
}

function drawKind(kind, content, options = {}) {
 const model = kind.parse(content), width = widthOf(kind, content);
 if (!width) return kind.render(model, options);
 // A kind that lays itself out (layoutWidth: the timeline) draws in a frame that wide, text at its normal size;
 // print and Word cap it to the page.
 if (kind.layoutWidth) {
  const drawn = kind.render(model, { ...options, width: options.maxWidth > 0 ? Math.min(width, options.maxWidth) : width });
  return { ...drawn, sized: true };
 }
 // Any other kind is scaled: the viewBox stays, so its text scales with it.
 const drawn = kind.render(model, options);
 if (!(drawn.width > 0)) return drawn;
 const shown = options.maxWidth > 0 ? Math.min(options.maxWidth, width) : width, scale = options.scale || 1, height = drawn.height * shown / drawn.width;
 return { svg: sizedSvg(drawn.svg, shown * scale, height * scale), width: shown, height, natural: drawn.width, sized: true };
}
// The narrowest width a block can be given: the kind's own minimum for this content, at least WIDTH_MIN.
function minWidthOf(kind, content, options = {}) {
 let least = 0;
 try { least = kind?.minWidth ? kind.minWidth(kind.parse(content), options) : 0; } catch {}
 return Math.max(WIDTH_MIN, Math.min(WIDTH_MAX, Math.ceil(least) || 0));
}
function renderKind(kind, content, options = {}) {
 try { return drawKind(kind, content, options); } catch (error) {
  return { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="320" height="40" viewBox="0 0 320 40" role="img" aria-label="' + escapeHtml(kind.label) + '"><text x="12" y="25" font-size="13" fill="#d6336c">' + escapeHtml(kind.label + ' could not be drawn') + '</text></svg>', width: 320, height: 40 };
 }
}
// Whether a fence token ends with its closing fence. An unclosed ```timeline runs to the end of the document,
// so it is shown as ordinary code rather than hiding the rest of the note inside a graphic.
function closed(token, src) {
 if (!token.map || !token.markup) return true;
 const [start, end] = token.map, lines = String(src).split('\n');
 if (end - 1 <= start) return false;
 const last = String(lines[end - 1] ?? '').replace(/^(?:\s*>)*\s*/, '');
 return new RegExp('^' + (token.markup[0] === '~' ? '~' : '`') + '{' + token.markup.length + ',}\\s*$').test(last);
}
// The lines a kind could not read, which the graphic does not draw; listed under it so no text is hidden.
const NOTICE_LINES = 5, NOTICE_CHARS = 200;
function notice(kind, content) {
 const lines = unread(kind, content).map(line => line.trim());
 if (!lines.length) return '';
 const shown = lines.slice(0, NOTICE_LINES).map(line => '<code>' + escapeHtml(line.length > NOTICE_CHARS ? line.slice(0, NOTICE_CHARS) + '…' : line) + '</code>').join('');
 return '<div class="notemind-graphic-problems" title="Double-click to fix">' + (lines.length === 1 ? '1 line is not shown' : lines.length + ' lines are not shown') + ' (double-click to fix):' + shown + (lines.length > NOTICE_LINES ? '<span>…and ' + (lines.length - NOTICE_LINES) + ' more</span>' : '') + '</div>';
}
// The rendered view: the graphic only, not editable text. The source and the fence's exact info string ride along for saving.
function html(kind, content, markup = '```', options = {}, info = kind.name) {
 const drawn = renderKind(kind, content, options);
 let label = kind.label;
 try { label = kind.describe(kind.parse(content)); } catch {}
 // The block's frame is the graphic's own box. A wide one keeps its size and scrolls sideways, so its text stays
 // readable; one with a saved width is drawn at that width, but never wider than the editor (max-width: 100%).
 return '<div class="notemind-graphic" data-graphic="' + escapeHtml(kind.name) + '" data-info="' + escapeHtml(info) + '" data-fence="' + escapeHtml(markup) + '" data-source="' + escapeHtml(content) + '" contenteditable="false" role="figure" aria-label="' + escapeHtml(label) + '" title="Double-click to edit"' + (drawn.sized ? ' data-width="' + Math.round(drawn.width) + '"' : drawn.width > 960 ? ' data-wide=""' : '') + '>' + drawn.svg + notice(kind, content) + '</div>\n';
}
// The fence's info string as written (```timeline extra), or the kind's name for a new block.
function infoOf(node) {
 const info = node.getAttribute('data-info'), name = node.getAttribute('data-graphic') || '';
 return info && kindOf(info)?.name === name && !/[\r\n]/.test(info) ? info : name;
}
// The rendered element back to its fenced Markdown, from the stored source.
function markdownOf(node) {
 return block(infoOf(node), node.getAttribute('data-source') || '', node.getAttribute('data-fence') || '```');
}
// The standalone SVG file for a block, as written by Save as SVG.
function svgFile(name, content, options = {}) {
 const kind = kindOf(name);
 if (!kind) throw Error('Unknown graphic: ' + name);
 return '<?xml version="1.0" encoding="UTF-8"?>\n' + renderKind(kind, content, options).svg + '\n';
}

// The unread lines of all graphics of a text. `printed`: without those the notice under the graphic shows whole.
function unreadLines(md, text, { printed = false } = {}) {
 if (typeof text !== 'string' || !/`{3,}|~{3,}/.test(text)) return [];
 return md.parse(text, {}).filter(t => t.type === 'fence' && t.map && kindOf(t.info) && closed(t, text)).flatMap(t => {
  const lines = unread(kindOf(t.info), t.content).map(line => line.trim());
  return printed ? lines.filter((line, index) => index >= NOTICE_LINES || line.length > NOTICE_CHARS) : lines;
 });
}

// Word export: each graphic fence becomes a picture of its light-theme SVG. The live document is not changed.
function graphicsAsImages(md, doc, { scale = 2 } = {}) {
 if (!doc || typeof doc.text !== 'string' || !/`{3,}|~{3,}/.test(doc.text)) return doc;
 const tokens = md.parse(doc.text, {}), found = tokens.filter(t => t.type === 'fence' && t.map && kindOf(t.info) && closed(t, doc.text));
 if (!found.length) return doc;
 const lines = doc.text.split('\n'), assets = { ...doc.assets };
 let count = 0;
 for (const token of found.reverse()) {
  const kind = kindOf(token.info), [start, end] = token.map;
  let name;
  do name = 'assets/notemind-' + kind.name + '-' + (++count) + '.svg'; while (Object.hasOwn(assets, name));
  const svg = svgFile(kind.name, token.content, { theme: 'light', scale, maxWidth: PAGE_WIDTH });
  assets[name] = Buffer.from(svg, 'utf8').toString('base64');
  let alt = kind.label;
  try { alt = kind.describe(kind.parse(token.content)); } catch {}
  const first = lines[start], prefix = first.slice(0, Math.max(0, first.indexOf(token.markup)));
  lines.splice(start, end - start, prefix + '![' + alt.replace(/[\[\]\\]/g, '').replace(/\s+/g, ' ') + '](' + name + ')');
 }
 return { ...doc, text: lines.join('\n'), assets };
}

module.exports = { kinds, register, kindOf, infoName, fenceFor, block, html, markdownOf, infoOf, closed, notice, unread, PAGE_WIDTH, WIDTH_MIN, WIDTH_MAX, widthOf, minWidthOf, withWidth, sizedSvg, svgFile, renderKind, graphicsAsImages, unreadLines, escapeHtml };
