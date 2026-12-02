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

function renderKind(kind, content, options = {}) {
 try { return kind.render(kind.parse(content), options); } catch (error) {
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
function notice(kind, content) {
 let lines = [];
 try { lines = (kind.ignored ? kind.ignored(kind.parse(content)) : []).map(problem => String(problem.text ?? '').trim()); } catch {}
 if (!lines.length) return '';
 const shown = lines.slice(0, 5).map(line => '<code>' + escapeHtml(line.length > 200 ? line.slice(0, 200) + '…' : line) + '</code>').join('');
 return '<div class="notemind-graphic-problems" title="Double-click to fix">' + (lines.length === 1 ? '1 line is not shown' : lines.length + ' lines are not shown') + ' (double-click to fix):' + shown + (lines.length > 5 ? '<span>…and ' + (lines.length - 5) + ' more</span>' : '') + '</div>';
}
// The rendered view: the graphic only, not editable text. The source and the fence's exact info string ride along for saving.
function html(kind, content, markup = '```', options = {}, info = kind.name) {
 const drawn = renderKind(kind, content, options);
 let label = kind.label;
 try { label = kind.describe(kind.parse(content)); } catch {}
 // A wide graphic keeps its size and scrolls sideways, so its text stays readable.
 return '<div class="notemind-graphic" data-graphic="' + escapeHtml(kind.name) + '" data-info="' + escapeHtml(info) + '" data-fence="' + escapeHtml(markup) + '" data-source="' + escapeHtml(content) + '" contenteditable="false" role="figure" aria-label="' + escapeHtml(label) + '" title="Double-click to edit"' + (drawn.width > 960 ? ' data-wide=""' : '') + '>' + drawn.svg + notice(kind, content) + '</div>\n';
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

module.exports = { kinds, register, kindOf, infoName, fenceFor, block, html, markdownOf, infoOf, closed, notice, PAGE_WIDTH, svgFile, renderKind, graphicsAsImages, escapeHtml };
