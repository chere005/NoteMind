// NoteMind timeline graphic: the ```timeline fenced block (FORMAT.md, "Timeline blocks").
// parse() never throws: unknown keys are kept, bad dates and stray lines are reported in `problems`.
// render() returns one standalone SVG string; every piece of user text is escaped.
'use strict';

const PALETTE = {
 blue: ['#2d7dd2', '#5ea8f2'],
 green: ['#2f9e44', '#51cf66'],
 orange: ['#e8590c', '#ff922b'],
 red: ['#e03131', '#ff6b6b'],
 purple: ['#7048e8', '#9775fa'],
 teal: ['#0c8599', '#3bc9db'],
 gray: ['#868e96', '#adb5bd']
};
const COLORS = Object.keys(PALETTE);
const INK = { text: ['#1f2328', '#e6e7ea'], muted: ['#5f6670', '#a2a7b0'], rule: ['#c8ccd2', '#4a4e57'], today: ['#d6336c', '#f06595'] };
const HEADER_KEYS = ['title', 'layout', 'scale', 'today'];
const ENTRY_KEYS = ['note', 'color', 'icon'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const DATE = String.raw`\d{4}(?:-\d{1,2}(?:-\d{1,2}(?:[ T]\d{1,2}:\d{2})?)?)?`;
const ENTRY_LINE = new RegExp(String.raw`^-\s+(` + DATE + String.raw`(?:\s*\.\.\s*` + DATE + String.raw`)?)\s*(?::\s?(.*))?$`);
const LOOSE_ENTRY = /^-\s+([^:]*?)\s*(?::\s?(.*))?$/;
const KEY_LINE = /^([A-Za-z][\w-]*)\s*:\s?(.*)$/;

// `#` starts a comment at the start of a line or after whitespace, when a space or the line end follows it.
// `\#` is a literal #; "#22aa55" and "C#" are never comments.
function stripComment(line) {
 let out = '';
 for (let i = 0; i < line.length; i++) {
  const c = line[i];
  if (c === '\\' && line[i + 1] === '#') { out += '#'; i++; continue; }
  if (c === '#' && (i === 0 || /\s/.test(line[i - 1])) && (i + 1 === line.length || /\s/.test(line[i + 1]))) break;
  out += c;
 }
 return out.replace(/\s+$/, '');
}
const escapeValue = value => String(value).replace(/(^|\s)#(?=\s|$)/g, '$1\\#');
const oneLine = value => String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '').trim();

function daysIn(year, month) { return new Date(Date.UTC(year, month, 0)).getUTCDate(); }
// A date is YYYY, YYYY-MM or YYYY-MM-DD, optionally with HH:MM. Returns null when it is not one.
function parseDate(text) {
 const m = String(text).trim().match(/^(\d{4})(?:-(\d{1,2})(?:-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?)?)?$/);
 if (!m) return null;
 const year = +m[1], month = m[2] ? +m[2] : null, day = m[3] ? +m[3] : null, hour = m[4] ? +m[4] : null, minute = m[5] ? +m[5] : null;
 if (month !== null && (month < 1 || month > 12)) return null;
 if (day !== null && (day < 1 || day > daysIn(year, month))) return null;
 if (hour !== null && (hour > 23 || minute > 59)) return null;
 const precision = hour !== null ? 'minute' : day !== null ? 'day' : month !== null ? 'month' : 'year';
 const time = Date.UTC(year, (month || 1) - 1, day || 1, hour || 0, minute || 0);
 // The end of the period, so a range "2026-01 .. 2026-03" covers all of March.
 const until = precision === 'year' ? Date.UTC(year + 1, 0, 1) : precision === 'month' ? Date.UTC(year, month, 1) : precision === 'day' ? Date.UTC(year, month - 1, day + 1) : time + 60000;
 return { year, month, day, hour, minute, precision, time, until };
}
// Parses "DATE" or "DATE .. DATE". Returns {start,end?} or null.
function parseWhen(text) {
 const parts = String(text).split('..').map(s => s.trim());
 if (parts.length > 2 || !parts[0]) return null;
 const start = parseDate(parts[0]);
 if (!start) return null;
 if (parts.length === 1) return { start };
 const end = parseDate(parts[1]);
 if (!end) return null;
 return end.time < start.time ? { start: end, end: start } : { start, end };
}
function validDate(text) { return !!parseWhen(text); }

function parse(source) {
 const model = { title: '', layout: 'vertical', scale: 'even', today: false, extra: [], entries: [], problems: [] };
 let entry = null;
 const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
 lines.forEach((raw, index) => {
  const indented = /^\s/.test(raw), line = stripComment(raw).trim();
  if (!line) return;
  if (!indented && line.startsWith('-')) {
   const strict = line.match(ENTRY_LINE), loose = strict || line.match(LOOSE_ENTRY);
   const date = (loose ? loose[1] : line.slice(1)).trim(), title = oneLine(loose?.[2] ?? '');
   entry = { date, title, note: '', color: '', icon: '', extra: [] };
   if (!strict || !validDate(date)) model.problems.push({ line: index + 1, message: 'Unrecognised date "' + date + '"' });
   model.entries.push(entry);
   return;
  }
  const kv = line.match(KEY_LINE);
  if (entry && indented) {
   if (!kv) { entry.note = oneLine((entry.note ? entry.note + ' ' : '') + line); return; }
   const key = kv[1].toLowerCase(), value = oneLine(kv[2]);
   if (key === 'note') entry.note = value;
   else if (key === 'color' || key === 'colour') entry.color = value;
   else if (key === 'icon') entry.icon = Array.from(value).slice(0, 2).join('');
   else entry.extra.push([kv[1], kv[2].trim()]);
   return;
  }
  if (kv && !entry) {
   const key = kv[1].toLowerCase(), value = oneLine(kv[2]);
   if (key === 'title') model.title = value;
   else if (key === 'layout') model.layout = value.toLowerCase() === 'horizontal' ? 'horizontal' : 'vertical';
   else if (key === 'scale') model.scale = value.toLowerCase() === 'time' ? 'time' : 'even';
   else if (key === 'today') model.today = /^(true|yes|on|1)$/i.test(value);
   else model.extra.push([kv[1], kv[2].trim()]);
   return;
  }
  model.problems.push({ line: index + 1, message: 'Ignored line "' + line + '"' });
 });
 return model;
}

// Entries sorted by date; undated or invalid entries keep their order after the dated ones.
function sortEntries(entries) {
 return entries.map((entry, index) => ({ entry, index, when: parseWhen(entry.date) }))
  .sort((a, b) => (a.when ? 0 : 1) - (b.when ? 0 : 1) || (a.when && b.when ? a.when.start.time - b.when.start.time || (a.when.end ? 1 : 0) - (b.when.end ? 1 : 0) : 0) || a.index - b.index)
  .map(item => item.entry);
}

function serialize(model, { sort = true } = {}) {
 const out = [];
 if (oneLine(model.title)) out.push('title: ' + escapeValue(oneLine(model.title)));
 if (model.layout === 'horizontal') out.push('layout: horizontal');
 if (model.scale === 'time') out.push('scale: time');
 if (model.today) out.push('today: true');
 for (const [key, value] of model.extra || []) if (!HEADER_KEYS.includes(key.toLowerCase())) out.push(key + ': ' + value);
 for (const entry of sort ? sortEntries(model.entries || []) : model.entries || []) {
  const title = oneLine(entry.title);
  out.push('- ' + oneLine(entry.date) + (title ? ': ' + escapeValue(title) : ''));
  if (oneLine(entry.note)) out.push('  note: ' + escapeValue(oneLine(entry.note)));
  if (oneLine(entry.color)) out.push('  color: ' + oneLine(entry.color));
  if (oneLine(entry.icon)) out.push('  icon: ' + escapeValue(oneLine(entry.icon)));
  for (const [key, value] of entry.extra || []) if (!ENTRY_KEYS.includes(key.toLowerCase()) && key.toLowerCase() !== 'colour') out.push('  ' + key + ': ' + value);
 }
 return out.join('\n') + '\n';
}

// ---- Drawing -------------------------------------------------------------

// XML text: escapes markup characters and removes characters XML 1.0 forbids.
function esc(value) {
 return String(value).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}
// Approximate advance widths for a system sans-serif, slightly generous so text never overflows.
function charWidth(c) {
 const code = c.codePointAt(0);
 if (code > 0xffff || (code >= 0x2e80 && code <= 0xffdc) || (code >= 0x2600 && code <= 0x27bf)) return 1.05;
 if (' '.includes(c)) return 0.29;
 if ('iljI.,:;\'!|`'.includes(c)) return 0.3;
 if ('frt()[]{}-"/\\'.includes(c)) return 0.4;
 if ('mwMW@%'.includes(c)) return 0.9;
 if (/[A-Z]/.test(c)) return 0.68;
 if (/[0-9]/.test(c)) return 0.58;
 return 0.56;
}
function textWidth(text, size, bold = false) { let w = 0; for (const c of Array.from(text)) w += charWidth(c); return w * size * (bold ? 1.07 : 1); }
function ellipsize(text, width, size, bold) {
 if (textWidth(text, size, bold) <= width) return text;
 const chars = Array.from(text);
 while (chars.length && textWidth(chars.join('').trimEnd() + '…', size, bold) > width) chars.pop();
 return chars.join('').trimEnd() + '…';
}
// Greedy word wrap; long words break by character. At most `max` lines, the last one ellipsized.
function wrap(text, width, size, bold, max = 6) {
 const words = String(text).split(/\s+/).filter(Boolean), lines = [];
 let line = '';
 for (let word of words) {
  const next = line ? line + ' ' + word : word;
  if (textWidth(next, size, bold) <= width) { line = next; continue; }
  if (line) lines.push(line);
  line = '';
  while (textWidth(word, size, bold) > width) {
   const chars = Array.from(word);
   let take = chars.length;
   while (take > 1 && textWidth(chars.slice(0, take).join(''), size, bold) > width) take--;
   lines.push(chars.slice(0, take).join(''));
   word = chars.slice(take).join('');
  }
  line = word;
 }
 if (line) lines.push(line);
 if (lines.length > max) { const kept = lines.slice(0, max); kept[max - 1] = ellipsize(lines.slice(max - 1).join(' '), width, size, bold); if (!kept[max - 1].endsWith('…')) kept[max - 1] = ellipsize(kept[max - 1] + ' …', width, size, bold); return kept; }
 return lines;
}

function dateLabel(date) {
 if (date.precision === 'year') return String(date.year);
 if (date.precision === 'month') return MONTHS[date.month - 1] + ' ' + date.year;
 const day = date.day + ' ' + MONTHS[date.month - 1] + ' ' + date.year;
 return date.precision === 'minute' ? day + ' ' + String(date.hour).padStart(2, '0') + ':' + String(date.minute).padStart(2, '0') : day;
}
function whenLabel(when, raw) {
 if (!when) return raw || '?';
 if (!when.end) return dateLabel(when.start);
 const a = when.start, b = when.end;
 if (a.precision === 'month' && b.precision === 'month' && a.year === b.year) return MONTHS[a.month - 1] + ' – ' + MONTHS[b.month - 1] + ' ' + a.year;
 if (a.precision === 'day' && b.precision === 'day' && a.year === b.year && a.month === b.month) return a.day + ' – ' + b.day + ' ' + MONTHS[a.month - 1] + ' ' + a.year;
 return dateLabel(a) + ' – ' + dateLabel(b);
}
const isHex = value => /^#[0-9a-f]{6}$/i.test(value) || /^#[0-9a-f]{3}$/i.test(value);
function colorOf(name) {
 const value = String(name || '').trim().toLowerCase();
 if (Object.hasOwn(PALETTE, value)) return { cls: 'nmtl-' + value, fill: PALETTE[value][0] };
 if (value === 'grey') return { cls: 'nmtl-gray', fill: PALETTE.gray[0] };
 if (isHex(value)) return { cls: '', fill: value };
 return { cls: 'nmtl-blue', fill: PALETTE.blue[0] };
}

// The theme rules. `auto` follows prefers-color-scheme, so one file reads on light and dark pages.
function css(theme = 'auto') {
 const rules = i => Object.entries(INK).map(([name, pair]) => '.nmtl .nmtl-' + name + '{' + (name === 'rule' || name === 'today' ? 'stroke:' + pair[i] + ';' : '') + 'fill:' + (name === 'rule' ? 'none' : pair[i]) + '}').join('') + '.nmtl .nmtl-today-label{fill:' + INK.today[i] + '}.nmtl .nmtl-today{fill:none}'
  + COLORS.map(name => '.nmtl .nmtl-' + name + '{fill:' + PALETTE[name][i] + '}').join('');
 const base = '.nmtl text{font-family:' + FONT + '}';
 if (theme === 'light') return base + rules(0);
 if (theme === 'dark') return base + rules(1);
 return base + rules(0) + '@media (prefers-color-scheme: dark){' + rules(1) + '}';
}

function textEl(x, y, text, { size = 13, weight = 400, cls = 'nmtl-text', anchor = 'start', fill = INK.text[0], style = '' } = {}) {
 return '<text x="' + r(x) + '" y="' + r(y) + '" font-size="' + size + '"' + (weight !== 400 ? ' font-weight="' + weight + '"' : '') + (anchor !== 'start' ? ' text-anchor="' + anchor + '"' : '') + (style ? ' font-style="' + style + '"' : '') + ' class="' + cls + '" fill="' + fill + '">' + esc(text) + '</text>';
}
const r = n => String(Math.round(n * 10) / 10);
function marker(x, y, entry, color) {
 const fill = ' class="' + color.cls + '" fill="' + color.fill + '"';
 if (entry.icon) return '<circle cx="' + r(x) + '" cy="' + r(y) + '" r="11"' + fill + ' fill-opacity="0.2"/><text x="' + r(x) + '" y="' + r(y + 4.5) + '" font-size="13" text-anchor="middle" class="nmtl-text" fill="' + INK.text[0] + '">' + esc(entry.icon) + '</text>';
 return '<circle cx="' + r(x) + '" cy="' + r(y) + '" r="6"' + fill + '/>';
}

function prepare(model) {
 return sortEntries(model.entries || []).map(entry => ({ entry, when: parseWhen(entry.date), color: colorOf(entry.color) }));
}
function nowTime(now) {
 const d = now instanceof Date ? now : new Date(now ?? Date.now());
 return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
}
// Position of `t` among items positioned at pos[i] (by item.when.start.time); used by the even scale.
function interpolate(items, pos, t, before, after) {
 const dated = items.map((item, i) => [item.when?.start.time, pos[i]]).filter(([time]) => time !== undefined);
 if (!dated.length) return null;
 if (t < dated[0][0]) return dated[0][1] - before;
 for (let i = 0; i < dated.length - 1; i++) {
  const [ta, pa] = dated[i], [tb, pb] = dated[i + 1];
  if (t >= ta && t <= tb) return tb === ta ? pa : pa + (t - ta) / (tb - ta) * (pb - pa);
 }
 return dated.at(-1)[1] + after;
}

// How many dated entries come before today; the Today line gets its own gap there.
function todayIndex(items, today) { return today === null ? -1 : items.filter(item => item.when && item.when.start.time <= today).length; }

function svgDocument(width, height, body, { title, desc, theme, scale = 1 }) {
 return '<svg xmlns="http://www.w3.org/2000/svg" class="nmtl" width="' + r(width * scale) + '" height="' + r(height * scale) + '" viewBox="0 0 ' + r(width) + ' ' + r(height) + '" role="img" aria-label="' + esc(title) + '" font-family="' + esc(FONT) + '">'
  + '<title>' + esc(title) + '</title>' + (desc ? '<desc>' + esc(desc) + '</desc>' : '') + '<style>' + css(theme) + '</style>' + body + '</svg>';
}

function renderVertical(model, items, options) {
 const W = 640, pad = 24, dateRight = 140, axisX = 160, textX = 180, textW = W - pad - textX, gap = 20;
 const today = model.today ? nowTime(options.now) : null;
 let body = '', y = pad;
 if (model.title) {
  const lines = wrap(model.title, W - 2 * pad, 20, true, 3);
  lines.forEach((line, i) => { body += textEl(pad, y + 20 + i * 26, line, { size: 20, weight: 600 }); });
  y += lines.length * 26 + 16;
 }
 if (!items.length) {
  body += textEl(pad, y + 14, 'No entries yet', { size: 13, cls: 'nmtl-muted', fill: INK.muted[0], style: 'italic' });
  return { width: W, height: y + 14 + pad, body };
 }
 const blocks = items.map(item => {
  const titleLines = item.entry.title ? wrap(item.entry.title, textW, 15, true, 6) : [];
  const noteLines = item.entry.note ? wrap(item.entry.note, textW, 13, false, 8) : [];
  const dateLines = wrap(whenLabel(item.when, item.entry.date), dateRight - pad, 13, false, 3);
  const textH = (titleLines.length ? titleLines.length * 20 : 0) + (noteLines.length ? (titleLines.length ? 3 : 0) + noteLines.length * 18 : 0);
  return { titleLines, noteLines, dateLines, height: Math.max(textH, dateLines.length * 17, item.when?.end ? 36 : 20) };
 });
 const k = todayIndex(items, today), todayGap = 30;
 if (k === 0) y += todayGap;
 const top = [], extra = i => (i === k && k > 0 ? todayGap : 0);
 if (model.scale === 'time') {
  const times = items.map(item => item.when?.start.time).filter(t => t !== undefined), t0 = Math.min(...times), t1 = Math.max(...times, ...items.map(item => item.when?.end?.time ?? -Infinity));
  const span = Math.max(blocks.reduce((sum, b) => sum + b.height + gap, 0), items.length * 64);
  items.forEach((item, i) => {
   const natural = item.when && t1 > t0 ? y + (item.when.start.time - t0) / (t1 - t0) * span : y;
   const previous = i ? top[i - 1] + blocks[i - 1].height + gap + extra(i) : y;
   top.push(Math.max(natural + (i >= k && k > 0 ? todayGap : 0), previous));
  });
 } else items.forEach((_, i) => top.push(i ? top[i - 1] + blocks[i - 1].height + gap + extra(i) : y));
 const cy = top.map(t => t + 10), last = items.length - 1;
 let bottom = top[last] + blocks[last].height;
 const rangeEnd = items.map((item, i) => {
  if (!item.when?.end) return null;
  if (model.scale === 'time') {
   const t0 = items[0].when?.start.time, tEnd = item.when.end.time;
   // Find the y for the end time by interpolating between entry positions, or past the last one.
   const yEnd = interpolate(items, cy, tEnd, 0, 0);
   const lastTime = items.filter(x => x.when).at(-1)?.when.start.time;
   const beyond = tEnd > lastTime && lastTime > t0 ? cy[last] + (tEnd - lastTime) / (lastTime - t0) * (cy[last] - cy[0]) : null;
   return Math.max(cy[i] + 16, Math.min(beyond ?? yEnd ?? cy[i] + 16, cy[i] + 2000));
  }
  return cy[i] + Math.max(16, blocks[i].height - 8);
 });
 for (const end of rangeEnd) if (end !== null) bottom = Math.max(bottom, end + 6);
 // Axis, then range bars, then markers and text.
 body += '<line x1="' + axisX + '" y1="' + r(cy[0]) + '" x2="' + axisX + '" y2="' + r(Math.max(cy[last], bottom - 6)) + '" class="nmtl-rule" stroke="' + INK.rule[0] + '" stroke-width="2" stroke-linecap="round"/>';
 items.forEach((item, i) => {
  if (rangeEnd[i] === null) return;
  body += '<rect x="' + (axisX - 5) + '" y="' + r(cy[i] - 5) + '" width="10" height="' + r(rangeEnd[i] - cy[i] + 10) + '" rx="5" class="' + item.color.cls + '" fill="' + item.color.fill + '" fill-opacity="0.35"/>';
 });
 if (today !== null) {
  const dated = items.filter(item => item.when).length;
  const ty = k <= 0 ? top[0] - 12 : k >= dated ? top[dated - 1] + blocks[dated - 1].height + 24 : (top[k - 1] + blocks[k - 1].height + top[k]) / 2 + 7;
  if (dated) {
   bottom = Math.max(bottom, ty + 8);
   body += '<line x1="' + pad + '" y1="' + r(ty) + '" x2="' + (W - pad) + '" y2="' + r(ty) + '" class="nmtl-today" stroke="' + INK.today[0] + '" stroke-width="1.5" stroke-dasharray="5 4"/>'
    + textEl(pad, ty - 5, 'Today', { size: 11, weight: 600, cls: 'nmtl-today-label', fill: INK.today[0] });
  }
 }
 items.forEach((item, i) => {
  const b = blocks[i], t = top[i];
  body += '<g>' + marker(axisX, cy[i], item.entry, item.color);
  b.dateLines.forEach((line, k) => { body += textEl(dateRight, t + 15 + k * 17, line, { size: 13, anchor: 'end', cls: 'nmtl-muted', fill: INK.muted[0], style: item.when ? '' : 'italic' }); });
  b.titleLines.forEach((line, k) => { body += textEl(textX, t + 15 + k * 20, line, { size: 15, weight: 600 }); });
  const noteTop = t + (b.titleLines.length ? b.titleLines.length * 20 + 3 : 0);
  b.noteLines.forEach((line, k) => { body += textEl(textX, noteTop + 14 + k * 18, line, { size: 13, cls: 'nmtl-muted', fill: INK.muted[0] }); });
  body += '</g>';
 });
 return { width: W, height: Math.ceil(bottom + pad), body };
}

function renderHorizontal(model, items, options) {
 const pad = 24, slot = 150, today = model.today ? nowTime(options.now) : null, todayGap = 40;
 const n = items.length, k = todayIndex(items, today);
 let W = Math.max(720, pad * 2 + slot * n), y = pad, body = '';
 // Positions along the axis.
 let xs = [];
 if (model.scale === 'time' && n > 1) {
  const times = items.map(item => item.when?.start.time).filter(t => t !== undefined), t0 = Math.min(...times), t1 = Math.max(...times);
  const span = W - 2 * pad - slot;
  items.forEach((item, i) => {
   const natural = (item.when && t1 > t0 ? pad + slot / 2 + (item.when.start.time - t0) / (t1 - t0) * span : pad + slot / 2) + (i >= k && k >= 0 ? todayGap : 0);
   xs.push(Math.max(natural, i ? xs[i - 1] + slot * 0.55 + (i === k ? todayGap : 0) : natural));
  });
  W = Math.max(W, xs[n - 1] + slot / 2 + pad + (k >= n ? todayGap : 0));
 } else {
  W += k >= 0 ? todayGap : 0;
  const offset = (W - slot * n - (k >= 0 ? todayGap : 0)) / 2;
  xs = items.map((_, i) => offset + slot / 2 + i * slot + (i >= k && k >= 0 ? todayGap : 0));
 }
 const dated = items.filter(item => item.when).length;
 const todayX = k < 0 || !dated ? null : k === 0 ? xs[0] - slot / 2 - todayGap / 2 : k >= dated ? xs[dated - 1] + slot / 2 + todayGap / 2 : (xs[k - 1] + xs[k]) / 2;
 if (model.title) { body += textEl(pad, y + 20, ellipsize(model.title, W - 2 * pad, 20, true), { size: 20, weight: 600 }); y += 42; }
 if (!n) {
  body += textEl(pad, y + 14, 'No entries yet', { size: 13, cls: 'nmtl-muted', fill: INK.muted[0], style: 'italic' });
  return { width: W, height: y + 14 + pad, body };
 }
 // A label sits below its marker unless it would collide with a neighbour; then labels alternate above and below.
 const want = items.map(item => Math.max(textWidth(item.entry.title || '', 14, true), textWidth(item.entry.note || '', 12), textWidth(whenLabel(item.when, item.entry.date), 12)));
 const near = xs.map((x, i) => Math.min(i ? x - xs[i - 1] : Infinity, i < n - 1 ? xs[i + 1] - x : Infinity));
 const alternate = n > 1 && want.some((w, i) => w > near[i] - 16);
 const side = xs.map((_, i) => alternate && i % 2 === 0 ? 'above' : 'below');
 const room = xs.map((x, i) => {
  let d = Infinity;
  for (let j = 0; j < n; j++) if (j !== i && side[j] === side[i]) d = Math.min(d, Math.abs(xs[j] - x));
  if (todayX !== null) d = Math.min(d, 2 * (Math.abs(todayX - x) - 8));
  return Math.max(60, Math.min(260, d - 16));
 });
 const labels = items.map((item, i) => {
  const lines = [];
  const date = ellipsize(whenLabel(item.when, item.entry.date), room[i], 12);
  const title = item.entry.title ? ellipsize(item.entry.title, room[i], 14, true) : '';
  const note = item.entry.note ? ellipsize(item.entry.note, room[i], 12) : '';
  if (side[i] === 'below') { lines.push(['date', date]); if (title) lines.push(['title', title]); if (note) lines.push(['note', note]); }
  else { if (title) lines.push(['title', title]); if (note) lines.push(['note', note]); lines.push(['date', date]); }
  const height = lines.reduce((h, [kind]) => h + (kind === 'title' ? 19 : 16), 0);
  const width = Math.max(...lines.map(([kind, text]) => textWidth(text, kind === 'title' ? 14 : 12, kind === 'title')));
  return { lines, height, width, truncated: title !== (item.entry.title || '') || note !== (item.entry.note || '') };
 });
 const stem = 14, aboveH = Math.max(0, ...labels.filter((_, i) => side[i] === 'above').map(l => l.height));
 if (today !== null) y += 16;
 const axisY = y + (aboveH ? aboveH + stem + 4 : 0) + 12;
 const belowH = Math.max(0, ...labels.filter((_, i) => side[i] === 'below').map(l => l.height));
 let bottom = axisY + 12 + (belowH ? stem + belowH : 0);
 const rangeEnd = items.map((item, i) => {
  if (!item.when?.end) return null;
  if (model.scale === 'time' && n > 1) {
   const t0 = items.find(x => x.when)?.when.start.time, lastTime = items.filter(x => x.when).at(-1)?.when.start.time, tEnd = item.when.end.time;
   const inside = interpolate(items, xs, tEnd, 0, 0);
   const beyond = tEnd > lastTime && lastTime > t0 ? xs[n - 1] + (tEnd - lastTime) / (lastTime - t0) * (xs[n - 1] - xs[0]) : null;
   return Math.min(W - pad, Math.max(xs[i] + 18, beyond ?? inside));
  }
  return xs[i] + Math.min(slot * 0.4, 56);
 });
 const axisFrom = Math.min(xs[0], todayX ?? Infinity), axisTo = Math.max(xs[n - 1], todayX ?? -Infinity, ...rangeEnd.filter(v => v !== null));
 body += '<line x1="' + r(Math.max(pad, axisFrom - 20)) + '" y1="' + r(axisY) + '" x2="' + r(Math.min(W - pad, axisTo + 20)) + '" y2="' + r(axisY) + '" class="nmtl-rule" stroke="' + INK.rule[0] + '" stroke-width="2" stroke-linecap="round"/>';
 items.forEach((item, i) => {
  if (rangeEnd[i] === null) return;
  body += '<rect x="' + r(xs[i] - 5) + '" y="' + r(axisY - 5) + '" width="' + r(rangeEnd[i] - xs[i] + 10) + '" height="10" rx="5" class="' + item.color.cls + '" fill="' + item.color.fill + '" fill-opacity="0.35"/>';
 });
 if (today !== null) {
  if (todayX !== null) {
   const x = Math.max(pad, Math.min(W - pad, todayX));
   body += '<line x1="' + r(x) + '" y1="' + r(y + 2) + '" x2="' + r(x) + '" y2="' + r(bottom) + '" class="nmtl-today" stroke="' + INK.today[0] + '" stroke-width="1.5" stroke-dasharray="5 4"/>'
    + textEl(x, y - 2, 'Today', { size: 11, weight: 600, anchor: 'middle', cls: 'nmtl-today-label', fill: INK.today[0] });
  }
 }
 items.forEach((item, i) => {
  const label = labels[i], above = side[i] === 'above', x = xs[i];
  const cx = Math.max(pad + label.width / 2, Math.min(W - pad - label.width / 2, x));
  const tip = (item.entry.title || '') + (item.entry.note ? ' — ' + item.entry.note : '');
  body += '<g>' + (label.truncated ? '<title>' + esc(whenLabel(item.when, item.entry.date) + ': ' + tip) + '</title>' : '');
  body += '<line x1="' + r(x) + '" y1="' + r(above ? axisY - 9 : axisY + 9) + '" x2="' + r(x) + '" y2="' + r(above ? axisY - 9 - stem : axisY + 9 + stem) + '" class="nmtl-rule" stroke="' + INK.rule[0] + '" stroke-width="1"/>';
  body += marker(x, axisY, item.entry, item.color);
  let ly = above ? axisY - 9 - stem - 4 - label.height : axisY + 9 + stem + 2;
  for (const [kind, text] of label.lines) {
   const h = kind === 'title' ? 19 : 16;
   ly += h;
   body += kind === 'title' ? textEl(cx, ly - 4, text, { size: 14, weight: 600, anchor: 'middle' })
    : textEl(cx, ly - 4, text, { size: 12, anchor: 'middle', cls: 'nmtl-muted', fill: INK.muted[0], style: kind === 'date' && !item.when ? 'italic' : '' });
  }
  body += '</g>';
 });
 return { width: Math.ceil(W), height: Math.ceil(bottom + pad), body };
}

// options: theme 'auto' | 'light' | 'dark', now (Date or ms, for the Today marker), scale (output size multiplier).
function render(model, options = {}) {
 const items = prepare(model);
 const drawn = model.layout === 'horizontal' ? renderHorizontal(model, items, options) : renderVertical(model, items, options);
 const title = model.title ? 'Timeline: ' + model.title : 'Timeline';
 const desc = items.map(item => whenLabel(item.when, item.entry.date) + ': ' + (item.entry.title || '') + (item.entry.note ? ' (' + item.entry.note + ')' : '')).join('; ');
 return { svg: svgDocument(drawn.width, drawn.height, drawn.body, { title, desc, theme: options.theme || 'auto', scale: options.scale || 1 }), width: drawn.width, height: drawn.height };
}

function sample(now = new Date()) {
 const pad = n => String(n).padStart(2, '0'), day = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
 const before = new Date(now.getFullYear(), now.getMonth() - 1, Math.min(now.getDate(), daysIn(now.getFullYear(), now.getMonth() === 0 ? 12 : now.getMonth())));
 return { title: '', layout: 'vertical', scale: 'even', today: false, extra: [], problems: [], entries: [
  { date: day(before), title: 'Started', note: '', color: 'blue', icon: '', extra: [] },
  { date: day(now), title: 'Today', note: '', color: 'green', icon: '', extra: [] }
 ] };
}

const label = model => model.title ? 'Timeline: ' + model.title : 'Timeline';

module.exports = { name: 'timeline', label: 'Timeline', describe: label, parse, serialize, render, css, sample, sortEntries, parseDate, parseWhen, validDate, whenLabel, wrap, ellipsize, textWidth, esc, stripComment, COLORS, PALETTE };
