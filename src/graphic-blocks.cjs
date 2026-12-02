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
// The rendered view: the graphic only, not editable text. The source rides along for saving.
function html(kind, content, markup = '```', options = {}) {
 const drawn = renderKind(kind, content, options);
 let label = kind.label;
 try { label = kind.describe(kind.parse(content)); } catch {}
 // A wide graphic keeps its size and scrolls sideways, so its text stays readable.
 return '<div class="notemind-graphic" data-graphic="' + escapeHtml(kind.name) + '" data-fence="' + escapeHtml(markup) + '" data-source="' + escapeHtml(content) + '" contenteditable="false" role="figure" aria-label="' + escapeHtml(label) + '" title="Double-click to edit"' + (drawn.width > 960 ? ' data-wide=""' : '') + '>' + drawn.svg + '</div>\n';
}
// The rendered element back to its fenced Markdown, from the stored source.
function markdownOf(node) {
 const name = node.getAttribute('data-graphic') || '', source = node.getAttribute('data-source') || '';
 return block(name, source, node.getAttribute('data-fence') || '```');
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
 const tokens = md.parse(doc.text, {}), found = tokens.filter(t => t.type === 'fence' && t.map && kindOf(t.info));
 if (!found.length) return doc;
 const lines = doc.text.split('\n'), assets = { ...doc.assets };
 let count = 0;
 for (const token of found.reverse()) {
  const kind = kindOf(token.info), [start, end] = token.map;
  let name;
  do name = 'assets/notemind-' + kind.name + '-' + (++count) + '.svg'; while (Object.hasOwn(assets, name));
  const svg = svgFile(kind.name, token.content, { theme: 'light', scale });
  assets[name] = Buffer.from(svg, 'utf8').toString('base64');
  let alt = kind.label;
  try { alt = kind.describe(kind.parse(token.content)); } catch {}
  const first = lines[start], prefix = first.slice(0, Math.max(0, first.indexOf(token.markup)));
  lines.splice(start, end - start, prefix + '![' + alt.replace(/[\[\]\\]/g, '').replace(/\s+/g, ' ') + '](' + name + ')');
 }
 return { ...doc, text: lines.join('\n'), assets };
}

module.exports = { kinds, register, kindOf, infoName, fenceFor, block, html, markdownOf, svgFile, renderKind, graphicsAsImages, escapeHtml };
