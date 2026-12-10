'use strict';
// Every child process started by tests, test helpers, fixture scripts, scripts/ and app code must pass
// windowsHide: true, so Windows never opens a console window for it (detached children need it most).
// A real exception carries `// windows-hide: not needed (<reason>)` on the line where the call starts.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const SELF = path.join('test', 'windows-hide-guard.test.cjs');
const NAMES = ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork'];
const NAME_RE = NAMES.join('|');
const SKIPPED_DIRS = new Set(['node_modules', 'vendor', '.git', 'generated', 'test-results', 'dist', 'out']);
const EXTENSIONS = /\.(cjs|js|mjs|ts|tsx|mts|cts)$/;

function sourceFiles() {
  const found = [];
  const walk = directory => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { if (!SKIPPED_DIRS.has(entry.name)) walk(full); continue; }
      const relative = path.relative(root, full);
      if (!EXTENSIONS.test(entry.name) || /-worker\.js$|^tablet-bundle\./.test(entry.name) || relative === SELF) continue;
      found.push(relative);
    }
  };
  for (const top of ['test', 'scripts', 'src']) if (fs.existsSync(path.join(root, top))) walk(path.join(root, top));
  return found;
}

// Index just past a string, template or comment that starts at i; i itself when none starts there.
function skipLiteral(text, i) {
  const c = text[i];
  if (c === '/' && text[i + 1] === '/') { const j = text.indexOf('\n', i); return j < 0 ? text.length : j; }
  if (c === '/' && text[i + 1] === '*') { const j = text.indexOf('*/', i + 2); return j < 0 ? text.length : j + 2; }
  if (c === "'" || c === '"') {
    let j = i + 1;
    for (; j < text.length && text[j] !== c; j++) if (text[j] === '\\') j++;
    return j + 1;
  }
  if (c === '`') {
    let depth = 0, j = i + 1;
    for (; j < text.length; j++) {
      if (text[j] === '\\') { j++; continue; }
      if (text[j] === '`' && !depth) break;
      if (text[j] === '$' && text[j + 1] === '{') { depth++; j++; } else if (text[j] === '}' && depth) depth--;
    }
    return j + 1;
  }
  return i;
}

// Text of the argument list that opens at text[open] === '(' through its closing parenthesis.
function argumentList(text, open) {
  let depth = 0;
  for (let i = open; i < text.length;) {
    const next = skipLiteral(text, i);
    if (next !== i) { i = next; continue; }
    if (text[i] === '(') depth++;
    else if (text[i] === ')' && --depth === 0) return text.slice(open, i + 1);
    i++;
  }
  return text.slice(open);
}

// Same length as `text`, with the inside of strings, templates and comments blanked (newlines kept).
function mask(text) {
  let out = '';
  for (let i = 0; i < text.length;) {
    const next = skipLiteral(text, i);
    if (next === i) { out += text[i++]; continue; }
    const piece = text.slice(i, next);
    out += /^['"`]/.test(piece) ? piece[0] + piece.slice(1, -1).replace(/[^\n]/g, ' ') + piece.slice(-1) : piece.replace(/[^\n]/g, ' ');
    i = next;
  }
  return out;
}

function boundNames(text) {
  const direct = new Set(), modules = new Set();
  const moduleRe = /(?:'|")(?:node:)?child_process(?:'|")/.source;
  for (const m of text.matchAll(new RegExp(`\\{([\\w$\\s,:]*)\\}\\s*=\\s*require\\(${moduleRe}\\)`, 'g'))) addList(m[1]);
  for (const m of text.matchAll(new RegExp(`import\\s*(?:type\\s*)?\\{([\\w$\\s,:]*)\\}\\s*from\\s*${moduleRe}`, 'g'))) addList(m[1]);
  for (const m of text.matchAll(new RegExp(`([\\w$]+)\\s*=\\s*require\\(${moduleRe}\\)`, 'g'))) modules.add(m[1]);
  for (const m of text.matchAll(new RegExp(`import\\s*\\*\\s*as\\s+([\\w$]+)\\s+from\\s*${moduleRe}`, 'g'))) modules.add(m[1]);
  for (const m of text.matchAll(new RegExp(`import\\s+([\\w$]+)\\s+from\\s*${moduleRe}`, 'g'))) modules.add(m[1]);
  // Aliases: `exec = cp.execFileSync` (also as a parameter default) and `exec = promisify(execFile)`.
  for (const m of text.matchAll(new RegExp(`([\\w$]+)\\s*=\\s*(?:[\\w$]+\\.)?(?:${NAME_RE})\\b(?!\\s*\\()`, 'g'))) {
    if (/=\s*[\w$]+\.[\w$]+$/.test(m[0]) ? modules.has(/=\s*([\w$]+)\./.exec(m[0])[1]) : direct.has(/=\s*([\w$]+)$/.exec(m[0])[1])) direct.add(m[1]);
  }
  for (const m of text.matchAll(/([\w$]+)\s*=\s*(?:util\.)?promisify\(\s*([\w$.]+)\s*\)/g)) {
    const inner = m[2].split('.').pop();
    if (direct.has(inner) || NAMES.includes(inner) && (m[2].includes('.') ? modules.has(m[2].split('.')[0]) : direct.has(inner))) direct.add(m[1]);
  }
  return { direct, modules };
  function addList(list) {
    for (const part of list.split(',')) {
      const name = part.trim().replace(/^type\s+/, '').split(/\s+as\s+|:/).pop().trim();
      if (name) direct.add(name);
    }
  }
}

// Every child-process call in `text`: { line, name, args, hidden, excepted }.
function childProcessCalls(text) {
  if (!/child_process/.test(text)) return [];
  const original = text;
  text = mask(text);
  const { direct, modules } = boundNames(original);
  const calls = [], seen = new Set();
  const add = (index, open, name) => {
    if (seen.has(open)) return;
    seen.add(open);
    const args = argumentList(text, open);
    const lineStart = text.lastIndexOf('\n', index) + 1, lineEnd = text.indexOf('\n', index);
    const line = original.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
    calls.push({
      line: text.slice(0, index).split('\n').length, name, args,
      hidden: /windowsHide\s*:\s*(?:true|!0)|[{,]\s*windowsHide\s*[,}]/.test(args),
      excepted: /\/\/\s*windows-hide:\s*not needed\s*\(\s*\S[^)]*\)/.test(line),
    });
  };
  const escape = name => name.replace(/\$/g, '\\$$');
  const bareNames = [...direct].map(escape).join('|') || '(?!)';
  for (const m of text.matchAll(new RegExp(`(?<![\\w$.])(${bareNames})\\s*\\(`, 'g'))) {
    const before = text.slice(Math.max(0, m.index - 12), m.index);
    if (!/(?:function|\.\.\.)\s*$/.test(before)) add(m.index, m.index + m[0].length - 1, m[1]);
  }
  for (const m of text.matchAll(new RegExp(`([\\w$]+)\\s*\\.\\s*(${NAME_RE})\\s*\\(`, 'g'))) {
    if (modules.has(m[1])) add(m.index, m.index + m[0].length - 1, m[2]);
  }
  for (const m of text.matchAll(new RegExp(`require\\((?:'|")(?:node:)?child_process(?:'|")\\)\\s*\\.\\s*(${NAME_RE})\\s*\\(`, 'g'))) {
    add(m.index, m.index + m[0].length - 1, m[1]);
  }
  // `(0, cp.spawn)(...)` in a bundle and `promisify(execFile)(...)`.
  for (const m of text.matchAll(new RegExp(`(?:\\(\\s*0\\s*,\\s*[\\w$]+\\s*\\.\\s*(${NAME_RE})\\s*\\)|promisify\\(\\s*(?:[\\w$]+\\.)?(${NAME_RE})\\s*\\))\\s*\\(`, 'g'))) {
    add(m.index, m.index + m[0].length - 1, m[1] || m[2]);
  }
  return calls.sort((a, b) => a.line - b.line);
}

test('the guard recognises hidden, unhidden and excepted child-process calls', () => {
  const sample = [
    "const cp = require('node:child_process'), { spawn, execFileSync: run } = require('node:child_process');",
    "cp.spawnSync('a', [], { windowsHide: true, stdio: 'ignore' });",
    "cp.spawnSync('b', [], { stdio: 'ignore' });",
    "spawn('c', ['x)'], { cwd: `${'}'}`, windowsHide: true });",
    "run('d', [(1)], { env: {} });",
    "cp.execFile('e', [], {}, () => {}); // windows-hide: not needed (Mac-only fixture)",
    "const { promisify } = require('node:util'); const exec = promisify(cp.execFile);",
    "exec('f', ['-v']);",
    "// spawn('commented', [])",
    "const text = 'spawn(\"quoted\")'; fork('g', [], { windowsHide: false });",
  ].join('\n');
  const found = childProcessCalls(sample).map(c => `${c.line}:${c.name}:${c.hidden ? 'hidden' : c.excepted ? 'excepted' : 'bare'}`);
  assert.deepEqual(found, ['2:spawnSync:hidden', '3:spawnSync:bare', '4:spawn:hidden', '5:run:bare', '6:execFile:excepted', '8:exec:bare']);
  assert.equal(childProcessCalls("const f = () => spawn('x');").length, 0, 'a file that never loads child_process has no child-process calls');
});

test('every child process in test/, scripts/ and src/ asks Windows to hide its window', () => {
  const files = sourceFiles();
  assert.ok(files.length > 100, 'the scan found the source tree');
  const bare = [];
  let total = 0;
  for (const file of files) {
    for (const call of childProcessCalls(fs.readFileSync(path.join(root, file), 'utf8'))) {
      total++;
      if (!call.hidden && !call.excepted) bare.push(`${file}:${call.line} ${call.name}${call.args.slice(0, 60).replace(/\s+/g, ' ')}`);
    }
  }
  assert.ok(total > 100, 'the scan found the child-process calls');
  assert.deepEqual(bare, [], 'add windowsHide: true to these calls (or "// windows-hide: not needed (<reason>)" on the call line)');
});

test('the shipped pen bundle starts its helper with windowsHide', () => {
  const bundle = fs.readFileSync(path.join(root, 'src', 'generated', 'pen-bundle.cjs'), 'utf8');
  const spawns = [...bundle.matchAll(/spawn\)\(/g)];
  assert.ok(spawns.length >= 3, 'the bundle spawns the pen helpers');
  for (const m of spawns) assert.match(argumentList(bundle, m.index + m[0].length - 1), /windowsHide:!0|windowsHide:true/);
});
