const fs = require('node:fs'), path = require('node:path');

// Every file under `dir` whose name or content has one of the names, as UTF-8 or UTF-16LE. `skip`: folder names left out.
function found(dir, marks, skip = []) {
  const hits = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const file = path.join(dir, entry.name);
    if (marks.some(mark => entry.name.includes(mark))) hits.push(file);
    if (entry.isDirectory()) { if (!skip.includes(entry.name)) hits.push(...found(file, marks, skip)); continue; }
    if (!entry.isFile()) continue;
    let bytes;
    try { bytes = fs.readFileSync(file); } catch (error) { if (error.code === 'ENOENT') continue; throw error; }   // the app is running
    if (marks.some(mark => bytes.includes(mark) || bytes.includes(Buffer.from(mark, 'utf16le')))) hits.push(file);
  }
  return hits;
}

module.exports = {found};
