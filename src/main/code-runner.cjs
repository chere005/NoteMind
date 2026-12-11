// Runs a saved code Notepad: Python as a script, C, C++ and Rust compiled into a private temporary folder, then run in the
// file's own folder. One run at a time; Stop ends the compile or the program. Each language's command comes from the code
// environments (userData/code-environments.json, chosen in Code Environments…) or, unset, the usual name on PATH.
const { spawn } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const win = process.platform === 'win32';
/** Each language: the file extensions it runs, the commands tried in order, and how a toolchain is installed. */
const LANGUAGES = Object.freeze([
  { id: 'python', label: 'Python', exts: ['.py'], commands: win ? ['py', 'python'] : ['python3', 'python'], versionArgs: cmd => cmd === 'py' ? ['-3', '--version'] : ['--version'],
    install: { url: 'https://www.python.org/downloads/', label: 'Get Python…' } },
  { id: 'c', label: 'C', exts: ['.c'], commands: win ? ['clang', 'gcc', 'cl'] : ['cc', 'clang', 'gcc'], versionArgs: () => ['--version'],
    install: process.platform === 'darwin' ? { xcode: true, label: 'Install Command Line Tools…' } : { url: win ? 'https://github.com/llvm/llvm-project/releases' : 'https://gcc.gnu.org/install/', label: 'Get a C compiler…' } },
  { id: 'cpp', label: 'C++', exts: ['.cpp', '.cc', '.cxx'], commands: win ? ['clang++', 'g++'] : ['c++', 'clang++', 'g++'], versionArgs: () => ['--version'],
    install: process.platform === 'darwin' ? { xcode: true, label: 'Install Command Line Tools…' } : { url: win ? 'https://github.com/llvm/llvm-project/releases' : 'https://gcc.gnu.org/install/', label: 'Get a C++ compiler…' } },
  { id: 'rust', label: 'Rust', exts: ['.rs'], commands: ['rustc'], versionArgs: () => ['--version'],
    install: { url: 'https://rustup.rs/', label: 'Get Rust (rustup)…' } },
]);
/** Every code file NoteMind opens as a text Notepad (headers open and save but do not run). */
const CODE_EXTENSIONS = Object.freeze(['.py', '.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh', '.rs']);
const languageOf = file => LANGUAGES.find(lang => lang.exts.includes(path.extname(String(file || '')).toLowerCase())) || null;

// Programs started from the app get the login shell's usual tool folders too (an app launched from the Dock has a short PATH).
function toolEnv() {
  const home = os.homedir(), extra = win ? [path.join(home, '.cargo', 'bin')] : ['/opt/homebrew/bin', '/usr/local/bin', path.join(home, '.cargo', 'bin'), '/usr/bin', '/bin'];
  const parts = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  for (const dir of extra) if (!parts.includes(dir)) parts.push(dir);
  const env = { ...process.env, PATH: parts.join(path.delimiter) };
  // macOS: build against the SDK that belongs to the selected developer tools. A newer Command Line Tools SDK than the
  // active Xcode's linker understands otherwise fails every link ("tapi error: malformed file").
  if (process.platform === 'darwin' && !env.SDKROOT) { const sdk = macSdk(); if (sdk) env.SDKROOT = sdk; }
  return env;
}
let sdkPath;
function macSdk() {
  if (sdkPath !== undefined) return sdkPath;
  try { sdkPath = require('node:child_process').execFileSync('xcrun', ['--sdk', 'macosx', '--show-sdk-path'], { encoding: 'utf8', timeout: 8000, stdio: ['ignore', 'pipe', 'ignore'] }).trim() || null; }
  catch { sdkPath = null; }
  return sdkPath;
}

let running = null;
function stopCode() {
  if (!running) return;
  if (win) spawn('taskkill', ['/pid', String(running.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  else running.kill();
}

/** Runs one command to its end; `missing` when the command does not exist. Output streams to `onOutput`. */
function exec(command, args, cwd, onOutput, { capture = 1000000 } = {}) {
  return new Promise(resolve => {
    let output = '', failed = false, child;
    try { child = spawn(command, args, { cwd, windowsHide: true, env: toolEnv() }); }
    catch (error) { resolve({ output: error.message, code: null, missing: error.code === 'ENOENT' }); return; }
    running = child;
    const add = data => { const text = data.toString(); output += text; onOutput(text); if (output.length > capture) output = output.slice(-capture); };
    child.stdout.on('data', add); child.stderr.on('data', add);
    child.on('error', error => { failed = true; if (running === child) running = null; resolve({ output: error.message, code: null, missing: error.code === 'ENOENT' }); });
    child.on('close', code => { if (running === child) running = null; if (!failed) resolve({ output, code, missing: false }); });
  });
}

async function readEnvironments(userData) {
  const out = {};
  if (!userData) return out;
  try { Object.assign(out, JSON.parse(await fs.readFile(path.join(userData, 'code-environments.json'), 'utf8'))); } catch {}
  if (!out.python) { try { const old = JSON.parse(await fs.readFile(path.join(userData, 'python.json'), 'utf8')).executable; if (typeof old === 'string' && old) out.python = old; } catch {} }
  for (const key of Object.keys(out)) if (typeof out[key] !== 'string' || !out[key]) delete out[key];
  return out;
}
async function writeEnvironment(userData, id, executable) {
  if (!LANGUAGES.some(lang => lang.id === id)) throw Error('Unknown language.');
  const current = await readEnvironments(userData);
  if (executable) current[id] = executable; else delete current[id];
  const file = path.join(userData, 'code-environments.json'), temp = file + '.' + process.pid + '.tmp';
  await fs.writeFile(temp, JSON.stringify(current, null, 2)); await fs.rename(temp, file);
  if (id === 'python') { if (executable) await fs.writeFile(path.join(userData, 'python.json'), JSON.stringify({ executable })); else await fs.rm(path.join(userData, 'python.json'), { force: true }); }
  return current;
}

/** What each language would use: its command, the version it reports, and whether it was chosen by hand. */
async function detect(userData) {
  const chosen = await readEnvironments(userData), cwd = os.tmpdir();
  return Promise.all(LANGUAGES.map(async lang => {
    const tries = chosen[lang.id] ? [chosen[lang.id]] : lang.commands;
    for (const command of tries) {
      const result = await exec(command, lang.versionArgs(path.basename(command)), cwd, () => {}, { capture: 4000 });
      if (result.missing) continue;
      const version = (result.output.split(/\r?\n/).find(line => line.trim()) || '').trim().slice(0, 120);
      return { id: lang.id, label: lang.label, command, version, found: result.code === 0 || !!version, custom: !!chosen[lang.id], install: lang.install, exts: lang.exts };
    }
    return { id: lang.id, label: lang.label, command: tries[0], version: '', found: false, custom: !!chosen[lang.id], install: lang.install, exts: lang.exts };
  }));
}

/** Runs a saved file by its extension. Returns {output, code, language}; code null when nothing could start. */
async function runCode(file, { userData, onOutput = () => {}, cwd = null } = {}) {
  const lang = languageOf(file);
  if (!file || !lang) throw Error('Save the document as a .py, .c, .cpp or .rs file before running it.');
  if (running) throw Error('Code is already running. Stop it before starting another.');
  const chosen = (await readEnvironments(userData))[lang.id], dir = cwd || path.dirname(file);
  if (lang.id === 'python') {
    const commands = chosen ? [[chosen, ['-u', file]]] : win ? [['py', ['-3', '-u', file]], ['python', ['-u', file]]] : [['python3', ['-u', file]], ['python', ['-u', file]]];
    for (const [command, args] of commands) { const result = await exec(command, args, dir, onOutput); if (!result.missing) return { output: result.output, code: result.code, language: lang.id }; }
    return { output: 'Python was not found. Set it up in File → Run → Code Environments….', code: null, language: lang.id };
  }
  const build = await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-run-'));
  try {
    const program = path.join(build, 'program' + (win ? '.exe' : ''));
    const argsFor = command => lang.id === 'rust' ? [file, '--edition=2021', '-o', program]
      : path.basename(command).toLowerCase().replace(/\.exe$/, '') === 'cl' ? [file, '/nologo', '/Fe:' + program, '/Fo:' + build + path.sep]
      : lang.id === 'cpp' ? ['-std=c++20', '-g', '-Wall', file, '-o', program] : ['-std=c17', '-g', '-Wall', file, '-o', program, '-lm'];
    let compiled = null;
    for (const command of chosen ? [chosen] : lang.commands) {
      const result = await exec(command, argsFor(command), dir, onOutput);
      if (result.missing) continue;
      compiled = result; break;
    }
    if (!compiled) return { output: lang.label + ' compiler was not found. Set it up in File → Run → Code Environments….', code: null, language: lang.id };
    if (compiled.code !== 0) return { output: compiled.output + '\n[Build failed]', code: compiled.code, language: lang.id };
    const ran = await exec(program, [], dir, onOutput);
    return { output: compiled.output + ran.output, code: ran.code, language: lang.id };
  } finally {
    await fs.rm(build, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }).catch(() => {});
  }
}

/** Runs a code block's text: written to a private temporary file, run in `cwd` (the note's folder) or the temporary one. */
const SNIPPET_EXT = Object.freeze({ python: '.py', c: '.c', cpp: '.cpp', rust: '.rs' });
async function runSnippet(language, text, { userData, onOutput = () => {}, cwd = null } = {}) {
  const ext = SNIPPET_EXT[language];
  if (!ext) throw Error('Only Python, C, C++ and Rust blocks run.');
  if (typeof text !== 'string' || text.length > 2 * 1024 * 1024) throw Error('This code block is too large to run.');
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'notemind-block-'));
  try {
    const file = path.join(dir, (language === 'rust' ? 'main' : 'block') + ext);
    await fs.writeFile(file, text.endsWith('\n') ? text : text + '\n');
    let workDir = dir;
    if (cwd) { try { if ((await fs.stat(cwd)).isDirectory()) workDir = cwd; } catch {} }
    return await runCode(file, { userData, onOutput, cwd: workDir });
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 }).catch(() => {}); }
}

module.exports = { macSdk, runSnippet, SNIPPET_EXT, LANGUAGES, CODE_EXTENSIONS, languageOf, runCode, stopCode, detect, readEnvironments, writeEnvironment, toolEnv };
