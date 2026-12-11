'use strict';
// Code completion for code blocks and code files. C and C++ ask clangd, Rust asks rust-analyzer (language servers over
// stdio, one per language, started on first use in a private scratch workspace and stopped when idle); Python asks a
// small helper that uses jedi when the chosen Python has it and the standard library otherwise. Every answer is a list
// of {label, insert, kind, detail, sort}; an engine that is missing or slow answers [] and the editor falls back to
// keywords and the document's own words.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { toolEnv, readEnvironments, macSdk } = require('./code-runner.cjs');

const win = process.platform === 'win32';
const IDLE_MS = 10 * 60 * 1000, LIMIT = 200;
// LSP CompletionItemKind → a short kind the popup shows.
const KINDS = { 1: 'text', 2: 'method', 3: 'function', 4: 'constructor', 5: 'field', 6: 'variable', 7: 'class', 8: 'interface', 9: 'module', 10: 'property', 11: 'unit', 12: 'value', 13: 'enum', 14: 'keyword', 15: 'snippet', 17: 'file', 20: 'member', 21: 'constant', 22: 'struct', 23: 'event', 24: 'operator', 25: 'type' };
const lineCol = (text, offset) => { const before = text.slice(0, offset), line = before.split('\n').length - 1; return { line, character: offset - (before.lastIndexOf('\n') + 1) }; };
// Snippet syntax out: ${1:x} → x, $1 → '', \$ → $.
const plain = text => String(text || '').replace(/\$\{\d+:([^}]*)\}/g, '$1').replace(/\$\{\d+\}|\$\d+/g, '').replace(/\\([$}\\])/g, '$1');

class LanguageServer {
  constructor({ command, args, workspace, file, languageId, setup }) { Object.assign(this, { command, args, workspace, file, languageId, setup }); this.pending = new Map(); this.seq = 0; this.version = 0; this.buffer = Buffer.alloc(0); this.ready = null; this.dead = false; }
  start() {
    if (this.ready) return this.ready;
    this.ready = (async () => {
      fs.mkdirSync(this.workspace, { recursive: true }); await this.setup?.(this.workspace);
      const child = spawn(this.command, this.args, { cwd: this.workspace, env: toolEnv(), windowsHide: true, stdio: ['pipe', 'pipe', process.env.NOTEMIND_COMPLETE_DEBUG ? 'inherit' : 'ignore'] });
      this.child = child;
      child.on('error', () => this.fail()); child.on('exit', () => this.fail());
      child.stdout.on('data', chunk => this.read(chunk)); child.stdin.on('error', () => this.fail());
      const root = pathToFileURL(this.workspace).href;
      await this.request('initialize', { processId: process.pid, rootUri: root, workspaceFolders: [{ uri: root, name: 'notemind' }],
        capabilities: { textDocument: { completion: { completionItem: { snippetSupport: false, documentationFormat: ['plaintext'] }, contextSupport: true }, synchronization: { didSave: false } }, workspace: { workspaceFolders: true } },
        initializationOptions: {} }, 30000);
      this.notify('initialized', {});
      this.uri = pathToFileURL(path.join(this.workspace, this.file)).href;
      return this;
    })();
    this.ready.catch(() => this.fail());
    return this.ready;
  }
  fail() { if (this.dead) return; this.dead = true; for (const { reject } of this.pending.values()) reject(Error('stopped')); this.pending.clear(); try { this.child?.kill(); } catch {} this.onDead?.(); }
  read(chunk) {
    this.buffer = Buffer.concat([this.buffer, chunk]);
    for (;;) {
      const head = this.buffer.indexOf('\r\n\r\n'); if (head < 0) return;
      const size = Number(/Content-Length:\s*(\d+)/i.exec(this.buffer.slice(0, head).toString())?.[1]); if (!Number.isFinite(size)) { this.buffer = Buffer.alloc(0); return; }
      if (this.buffer.length < head + 4 + size) return;
      const body = this.buffer.slice(head + 4, head + 4 + size).toString('utf8'); this.buffer = this.buffer.slice(head + 4 + size);
      let message; try { message = JSON.parse(body); } catch { continue; }
      if (message.id !== undefined && message.method) { this.send({ jsonrpc: '2.0', id: message.id, result: message.method === 'workspace/configuration' ? (message.params?.items || []).map(() => null) : null }); continue; }
      const waiting = this.pending.get(message.id); if (!waiting) continue;
      this.pending.delete(message.id); clearTimeout(waiting.timer);
      message.error ? waiting.reject(Error(message.error.message)) : waiting.resolve(message.result);
    }
  }
  send(message) { if (this.dead) return; const body = Buffer.from(JSON.stringify(message), 'utf8'); this.child.stdin.write('Content-Length: ' + body.length + '\r\n\r\n'); this.child.stdin.write(body); }
  request(method, params, ms = 4000) { const id = ++this.seq; return new Promise((resolve, reject) => { const timer = setTimeout(() => { this.pending.delete(id); this.notify('$/cancelRequest', { id }); reject(Error('timeout')); }, ms); this.pending.set(id, { resolve, reject, timer }); this.send({ jsonrpc: '2.0', id, method, params }); }); }
  notify(method, params) { this.send({ jsonrpc: '2.0', method, params }); }
  async complete(text, offset) {
    await this.start();
    if (this.dead) return [];
    if (!this.version) this.notify('textDocument/didOpen', { textDocument: { uri: this.uri, languageId: this.languageId, version: ++this.version, text } });
    else if (text !== this.text) this.notify('textDocument/didChange', { textDocument: { uri: this.uri, version: ++this.version }, contentChanges: [{ text }] });
    this.text = text;
    // A server answers nothing (or "incomplete") until it has read the file and its headers: ask again for a short while.
    let result, until = Date.now() + (this.warm ? 600 : 4000);
    for (;;) {
      result = await this.request('textDocument/completion', { textDocument: { uri: this.uri }, position: lineCol(text, offset), context: { triggerKind: 1 } });
      if ((Array.isArray(result) ? result : result?.items || []).length || Date.now() > until || this.dead) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    const items = Array.isArray(result) ? result : result?.items || [];
    if (items.length) this.warm = true;
    return items.slice(0, LIMIT * 2).map(item => {
      const edit = item.textEdit, insert = plain(edit?.newText ?? item.insertText ?? item.label);
      return { label: String(item.label || '').trim(), insert: insert.trim() ? insert : String(item.label || ''), kind: KINDS[item.kind] || 'text', detail: String(item.detail || '').trim().slice(0, 120), sort: item.sortText || item.label, filter: item.filterText || item.label };
    }).filter(item => item.label);
  }
  stop() { if (this.dead || !this.child) { this.dead = true; return; } this.request('shutdown', null, 1500).catch(() => {}).finally(() => { this.notify('exit', null); setTimeout(() => this.fail(), 500); }); }
}

const scratch = name => path.join(os.tmpdir(), 'notemind-complete-' + process.pid, name);
const servers = new Map(), idle = new Map();
function server(language) {
  let entry = servers.get(language);
  if (entry && !entry.dead) return entry;
  if (language === 'c' || language === 'cpp') {
    const sdk = process.platform === 'darwin' ? macSdk() : null;
    entry = new LanguageServer({ command: 'clangd', args: ['--log=error', '--header-insertion=never', '--completion-style=detailed', '--limit-results=' + LIMIT],
      workspace: scratch(language), file: language === 'c' ? 'block.c' : 'block.cpp', languageId: language,
      setup: dir => fs.writeFileSync(path.join(dir, 'compile_flags.txt'), [language === 'c' ? '-std=c17' : '-std=c++20', ...(language === 'c' ? ['-xc'] : ['-xc++']), ...(sdk ? ['-isysroot', sdk] : [])].join('\n') + '\n') });
  } else if (language === 'rust') {
    entry = new LanguageServer({ command: 'rust-analyzer', args: [], workspace: scratch('rust'), file: path.join('src', 'main.rs'), languageId: 'rust',
      setup: dir => { fs.mkdirSync(path.join(dir, 'src'), { recursive: true }); fs.writeFileSync(path.join(dir, 'Cargo.toml'), '[package]\nname = "block"\nversion = "0.1.0"\nedition = "2021"\n\n[dependencies]\n'); if (!fs.existsSync(path.join(dir, 'src', 'main.rs'))) fs.writeFileSync(path.join(dir, 'src', 'main.rs'), 'fn main() {}\n'); } });
  } else return null;
  entry.onDead = () => { if (servers.get(language) === entry) servers.delete(language); };
  servers.set(language, entry);
  return entry;
}

// Python: one helper process per chosen interpreter, one JSON line in and out per request.
const PY_HELPER = String.raw`
import sys, json, keyword, builtins, ast, importlib, re
try:
    import jedi
except Exception:
    jedi = None
KIND = {'module':'module','class':'class','instance':'variable','function':'function','param':'variable','path':'file','keyword':'keyword','property':'property','statement':'variable'}
def names(code):
    out = {}
    for m in re.finditer(r'[A-Za-z_][A-Za-z0-9_]*', code): out.setdefault(m.group(0), 'text')
    try:
        nodes = list(ast.walk(ast.parse(code)))
    except Exception:
        nodes = []
        for line in code.splitlines():
            if re.match(r'\s*(import|from)\s', line) or re.match(r'\s*(async\s+)?(def|class)\s', line):
                try: nodes += list(ast.walk(ast.parse(line.strip() + ('\n    pass' if line.rstrip().endswith(':') else ''))))
                except Exception: pass
    aliases = {}
    for node in nodes:
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)): out[node.name] = 'function'
        elif isinstance(node, ast.ClassDef): out[node.name] = 'class'
        elif isinstance(node, ast.Import):
            for a in node.names: aliases[a.asname or a.name.split('.')[0]] = a.name if a.asname else a.name.split('.')[0]; out[a.asname or a.name.split('.')[0]] = 'module'
        elif isinstance(node, ast.ImportFrom) and node.module:
            for a in node.names:
                if a.name != '*': out[a.asname or a.name] = 'variable'
    return out, aliases
def fallback(code, offset):
    before = code[:offset]
    m = re.search(r'([A-Za-z_][A-Za-z0-9_.]*)\.([A-Za-z0-9_]*)$', before)
    found, aliases = names(code[:offset - len(re.search(r'[A-Za-z0-9_]*$', before).group(0))] + code[offset:])
    if m:
        head = m.group(1).split('.')
        target = aliases.get(head[0])
        if not target: return []
        try:
            obj = importlib.import_module(target)
            for part in head[1:]: obj = getattr(obj, part)
        except Exception:
            return []
        out = []
        for n in dir(obj):
            if n.startswith('__'): continue
            v = getattr(obj, n, None)
            out.append({'label': n, 'kind': 'module' if type(v).__name__ == 'module' else 'class' if isinstance(v, type) else 'function' if callable(v) else 'variable', 'detail': ''})
        return out
    out = [{'label': n, 'kind': k, 'detail': ''} for n, k in found.items() if k != 'text']
    out += [{'label': n, 'kind': 'class' if isinstance(getattr(builtins, n), type) else 'function', 'detail': 'builtin'} for n in dir(builtins) if not n.startswith('_')]
    out += [{'label': k, 'kind': 'keyword', 'detail': ''} for k in keyword.kwlist]
    out += [{'label': n, 'kind': 'variable', 'detail': ''} for n, k in found.items() if k == 'text']
    return out
for line in sys.stdin:
    try:
        req = json.loads(line); code, offset = req['text'], req['offset']
        items = None
        if jedi is not None:
            before = code[:offset]; row = before.count('\n') + 1; col = len(before) - (before.rfind('\n') + 1)
            try:
                comps = jedi.Script(code, path=req.get('path') or None).complete(row, col)
                items = [{'label': c.name, 'kind': KIND.get(c.type, 'text'), 'detail': (c.module_name or '') if c.type == 'module' else ''} for c in comps[:400]]
            except Exception:
                items = None
        if items is None: items = fallback(code, offset)
        print(json.dumps({'id': req['id'], 'items': items, 'engine': 'jedi' if jedi is not None else 'python'}), flush=True)
    except Exception as e:
        print(json.dumps({'id': (req or {}).get('id'), 'items': [], 'error': str(e)}), flush=True)
`;
let python = null;
async function pythonHelper(userData) {
  const chosen = (await readEnvironments(userData)).python, command = chosen || (win ? 'python' : 'python3');
  if (python && !python.dead && python.command === command) return python;
  python?.child?.kill();
  const helper = { command, dead: false, seq: 0, pending: new Map(), rest: '' };
  try { helper.child = spawn(command, ['-I', '-u', '-c', PY_HELPER], { env: toolEnv(), windowsHide: true, cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'ignore'] }); }
  catch { helper.dead = true; return helper; }
  const fail = () => { helper.dead = true; for (const done of helper.pending.values()) done([]); helper.pending.clear(); };
  helper.child.on('error', fail); helper.child.on('exit', fail); helper.child.stdin.on('error', fail);
  helper.child.stdout.on('data', chunk => { helper.rest += chunk.toString(); let at; while ((at = helper.rest.indexOf('\n')) >= 0) { const line = helper.rest.slice(0, at); helper.rest = helper.rest.slice(at + 1); try { const reply = JSON.parse(line), done = helper.pending.get(reply.id); if (done) { helper.pending.delete(reply.id); done(reply.items || []); } } catch {} } });
  python = helper;
  return helper;
}
async function completePython(text, offset, userData) {
  const helper = await pythonHelper(userData);
  if (helper.dead) return [];
  const id = ++helper.seq;
  return new Promise(resolve => {
    const timer = setTimeout(() => { helper.pending.delete(id); resolve([]); }, 4000);
    helper.pending.set(id, items => { clearTimeout(timer); resolve(items); });
    helper.child.stdin.write(JSON.stringify({ id, text, offset }) + '\n');
  }).then(items => items.slice(0, LIMIT * 2).map(item => ({ label: String(item.label), insert: String(item.label), kind: item.kind || 'text', detail: String(item.detail || ''), sort: item.label, filter: item.label })));
}

/** Completions at `offset` in `text`, a whole block or file in `language` (python, c, cpp, rust). */
async function complete(language, text, offset, { userData } = {}) {
  if (typeof text !== 'string' || !Number.isInteger(offset) || offset < 0 || offset > text.length || text.length > 2_000_000) return [];
  try {
    if (language === 'python') return await completePython(text, offset, userData);
    const entry = server(language); if (!entry) return [];
    clearTimeout(idle.get(language)); idle.set(language, setTimeout(() => { entry.stop(); servers.delete(language); }, IDLE_MS));
    return await entry.complete(text, offset);
  } catch (error) { if (process.env.NOTEMIND_COMPLETE_DEBUG) console.error('complete', language, error); return []; }
}
// What completes each language here: {python|c|cpp|rust: {engine, ready, install}}. `install` names a one-step fix.
function quiet(command, args) { return new Promise(resolve => { let out = '', child; try { child = spawn(command, args, { env: toolEnv(), windowsHide: true, cwd: os.tmpdir() }); } catch { resolve(null); return; } const timer = setTimeout(() => { child.kill(); resolve(null); }, 15000); child.stdout.on('data', d => { out += d; }); child.stderr.on('data', d => { out += d; }); child.on('error', () => { clearTimeout(timer); resolve(null); }); child.on('close', code => { clearTimeout(timer); resolve({ code, out: out.trim() }); }); }); }
async function engines({ userData } = {}) {
  const py = (await readEnvironments(userData)).python || (win ? 'python' : 'python3');
  const [jedi, clangd, ra, rustup] = await Promise.all([quiet(py, ['-I', '-c', 'import jedi;print(jedi.__version__)']), quiet('clangd', ['--version']), quiet('rust-analyzer', ['--version']), quiet('rustup', ['--version'])]);
  const clang = clangd?.code === 0 ? { engine: (clangd.out.split('\n')[0] || 'clangd').replace(/\s*\(.*$/, ''), ready: true } : { engine: 'keywords and names in the code (clangd not found)', ready: false };
  return {
    python: jedi?.code === 0 ? { engine: 'jedi ' + jedi.out.split('\n')[0], ready: true } : { engine: 'standard library and names in the code (add jedi to this Python for more)', ready: true },
    c: clang, cpp: clang,
    rust: ra?.code === 0 ? { engine: ra.out.split('\n')[0].replace(/\s*\(.*$/, ''), ready: true } : { engine: 'keywords and names in the code', ready: false, install: rustup?.code === 0 ? 'rust-analyzer' : null },
  };
}
/** Adds rust-analyzer to the Rust toolchain (rustup component add); resolves with the command's output. */
async function installEngine(name) {
  if (name !== 'rust-analyzer') throw Error('Unknown completion engine.');
  const result = await quiet('rustup', ['component', 'add', 'rust-analyzer']);
  if (!result || result.code !== 0) throw Error((result?.out || 'rustup could not add rust-analyzer.').slice(-400));
  servers.get('rust')?.stop(); servers.delete('rust');
  return result.out;
}
function stopAll() {
  for (const entry of servers.values()) entry.stop(); servers.clear();
  for (const timer of idle.values()) clearTimeout(timer); idle.clear();
  python?.child?.kill(); python = null;
  try { fs.rmSync(path.join(os.tmpdir(), 'notemind-complete-' + process.pid), { recursive: true, force: true }); } catch {}
}

module.exports = { complete, engines, installEngine, stopAll, plain, lineCol, LanguageServer };
