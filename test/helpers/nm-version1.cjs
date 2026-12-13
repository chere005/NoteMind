// A version 1 .nm as NoteMind 1.x wrote it, for tests: manifest.json (format 1, every entry's size and SHA-256) and document.md
// deflated, pictures stored, `extra` entries ([name, bytes]) deflated after them, `wrongDigest` names listed with a wrong SHA-256. Returns the archive's bytes.
const zlib = require('node:zlib');
const {createHash} = require('node:crypto');
function writeVersion1(text, assets, {id = 'note-v1', title = 'Note', kind = 'notepad', extra = [], wrongDigest = []} = {}) {
  const sha = bytes => createHash('sha256').update(bytes).digest('hex');
  const files = {'document.md': {bytes: Buffer.byteLength(text), sha256: sha(Buffer.from(text))}};
  for (const [name, bytes] of Object.entries(assets)) files[name] = {bytes: bytes.length, sha256: sha(bytes)};
  for (const [name, bytes] of extra) files[name] = {bytes: bytes.length, sha256: sha(bytes)};
  for (const name of wrongDigest) files[name].sha256 = '0'.repeat(64);
  const manifest = Buffer.from(JSON.stringify({format: 'notemind', version: 1, kind, id, title, created: '2026-01-01T00:00:00.000Z', meta: {attachments: {}, tags: [], pinned: false, collapsed: [], graphicsPanes: {}, markdownMetadata: 1}, modified: '2026-01-01T00:00:00.000Z', content: 'document.md', files}, null, 2));
  const entries = [['manifest.json', manifest, true], ['document.md', Buffer.from(text), true], ...Object.entries(assets).map(([name, bytes]) => [name, bytes, false]), ...extra.map(([name, bytes]) => [name, bytes, true])];
  const parts = [], central = []; let offset = 0;
  for (const [name, data, deflate] of entries) {
    const body = deflate ? zlib.deflateRawSync(data) : data, n = Buffer.from(name), h = Buffer.alloc(30), c = Buffer.alloc(46);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x800, 6); h.writeUInt16LE(deflate ? 8 : 0, 8); h.writeUInt32LE(0x00210000, 10);
    h.writeUInt32LE(zlib.crc32(data) >>> 0, 14); h.writeUInt32LE(body.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); h.copy(c, 6, 4, 30); c.writeUInt32LE(offset, 42);
    parts.push(h, n, body); central.push(c, n); offset += 30 + n.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, cd, end]);
}

module.exports = {writeVersion1};
