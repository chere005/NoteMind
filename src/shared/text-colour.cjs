'use strict';
// Text colour spans, docs/NM-FORMAT-v2.md §4.17: `[overdue]{color=red}`. One grammar for the reader (markdown-it rule), the writer
// (HTML to Markdown) and the exports. A span is only what the grammar says; everything else is ordinary text, shown as written.
const palette = require('./palette-data.cjs');
const NAMES = Object.freeze(Object.keys(palette.colors));
const BLOCK = /^\{[ \t]*color=(?:([A-Za-z]+)|"([A-Za-z]+)"|'([A-Za-z]+)')[ \t]*\}/;
// The palette name for a written value (any case), else null. `grey`, `colour`, hex and CSS names are not colours.
const nameOf = value => { const name = String(value ?? '').toLowerCase(); return NAMES.includes(name) ? name : null; };
const colour = (name, mode = 'light') => palette.colors[nameOf(name)]?.[mode] || null;
const lightHex = name => colour(name, 'light');
// Colour block at src[at]: {length, name} or null. The block is one line, so a newline never matches.
function block(src, at) {
  const match = BLOCK.exec(src.slice(at, at + 64));
  const name = match && nameOf(match[1] ?? match[2] ?? match[3]);
  return name ? { length: match[0].length, name } : null;
}
const escaped = (src, at) => { let count = 0; for (let i = at - 1; i >= 0 && src[i] === '\\'; i--) count++; return count % 2 === 1; };
// End of the code span opening at src[at] (a backtick run), or -1 when the run is literal.
function codeEnd(src, at, max) {
  let n = 0; while (src[at + n] === '`') n++;
  for (let from = at + n; from < max;) {
    const next = src.indexOf('`', from); if (next < 0 || next >= max) return -1;
    let m = 0; while (src[next + m] === '`') m++;
    if (m === n) return next + m;
    from = next + m;
  }
  return -1;
}
// Matching `]` for the `[` at open, balanced as in CommonMark link text; escapes and code spans are skipped. -1 when none on the line.
function closeBracket(src, open, max) {
  let depth = 0;
  for (let i = open; i < max; i++) {
    const c = src[i];
    if (c === '\n') return -1;
    if (c === '\\') { if (src[i + 1] === '\n') return -1; i++; continue; }
    if (c === '`') { const end = codeEnd(src, i, max); if (end > 0) i = end - 1; else while (src[i + 1] === '`') i++; continue; }
    if (c === '[') depth++; else if (c === ']' && --depth === 0) return i;
  }
  return -1;
}
// Positions of the unescaped characters of src[from,to) that are outside code spans.
function* plain(src, from, to) {
  for (let i = from; i < to; i++) {
    if (src[i] === '\\') { i++; continue; }
    if (src[i] === '`') { const end = codeEnd(src, i, to); if (end > 0) i = end - 1; else while (src[i + 1] === '`') i++; continue; }
    yield i;
  }
}
// A `[` directly preceded by an unescaped `!`, `^` or `]` is a picture, an inline footnote or `[a][b]`, never a span.
const blocked = (src, at) => { const before = src[at - 1]; return (before === '!' || before === '^' || before === ']') && !escaped(src, at - 1); };
// What could be a span at src[start] (a `[`) inside src[start,max), were it not for spans inside it. The result is match's.
function candidate(src, start, max) {
  if (src[start] !== '[' || blocked(src, start)) return null;
  const close = closeBracket(src, start, max);
  if (close < 0 || src[close + 1] !== '{') return null;
  const found = block(src, close + 1);
  if (!found || close + 1 + found.length > max) return null;
  const from = start + 1;
  if (!/\S/.test(src.slice(from, close)) || src[from] === '^') return null;
  for (const i of plain(src, from, close)) {
    const c = src[i];
    if (c === '!' && src[i + 1] === '[' || c === '^' && src[i + 1] === '[' || c === '[' && src[i + 1] === '^') return null;
    if (c === '<' && /^<br\s*\/?>/i.test(src.slice(i, i + 12))) return null;
  }
  return { start, open: start, close, end: close + 1 + found.length, name: found.name };
}
// The span starting at src[start] (a `[`) inside src[start,max): {start, open, close, end, name} or null. `end` is after the `}`.
function match(src, start = 0, max = src.length) {
  const span = candidate(src, start, max);
  // Colour spans do not nest: when the text holds a span, the outer brackets and block are text. A candidate inside is a span or holds one,
  // so looking at each once is enough; asking for a span in every one of them doubled the time with each level.
  if (span) for (const i of plain(src, start + 1, span.close)) if (src[i] === '[' && candidate(src, i, span.close)) return null;
  return span;
}
// Markdown for already written inline `content` coloured `name`: one span per line, whitespace left outside the brackets.
// Content a span cannot hold (a picture or footnote) stays uncoloured.
function wrap(content, name) {
  if (!nameOf(name)) return content;
  return content.split('\n').map(line => {
    const [, lead, text, trail] = /^(\s*)([\s\S]*?)(\s*)$/.exec(line);
    if (!text) return line;
    for (const i of plain(text, 0, text.length)) {
      const c = text[i];
      if (c === '!' && text[i + 1] === '[' || c === '^' && text[i + 1] === '[' || c === '[' && text[i + 1] === '^' || c === '<' && /^<br\s*\/?>/i.test(text.slice(i, i + 12))) return line;
    }
    return lead + '[' + text + ']{color=' + nameOf(name) + '}' + trail;
  }).join('\n');
}
module.exports = { NAMES, nameOf, colour, lightHex, match, wrap, block };
