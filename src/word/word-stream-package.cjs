// Worker-only DOCX XML spools keep document-sized models out of the heap.
const fs = require("node:fs"), fsp = require("node:fs/promises"), path = require("node:path"), { createHash } = require("node:crypto");
const {md,resolveAssetName,imageWidth,textColour}=require("../document/document-renderer.cjs");
const {wordLayout,listIndent}=require("./word-layout.cjs");
const { exportWord } = require("../main/documents.cjs"), { readWordTemplate } = require("./word-template.cjs"), { streamMarkdown, calloutTitle, missingPicture, UNMARKED } = require("./word-markdown.cjs"), { shortList } = require("./word-file.cjs");
const CHUNK = 65536, MAX = 4294967295, identity = (s) => ["dev", "ino"].map((k) => String(s[k])).join(":"), stamp = (s) => ["dev", "ino", "size", "mtimeNs", "ctimeNs"].map((k) => String(s[k])).join(":");
class XMLSpool {
  constructor(owner, name) {
    this.owner = owner;
    this.file = path.join(owner.directory, name);
    this.fd = fs.openSync(this.file, "wx", 384);
    this.inode = identity(fs.fstatSync(this.fd, { bigint: true }));
    this.pending = [];
    this.characters = 0;
    this.bytes = 0;
    this.hash = createHash("sha256");
    owner.files.push(this);
  }
  write(value) {
    value = String(value);
    for (let at = 0; at < value.length; ) {
      let end = Math.min(value.length, at + 32768);
      if (end < value.length && value.charCodeAt(end - 1) >= 55296 && value.charCodeAt(end - 1) <= 56319) end--;
      const piece = value.slice(at, end);
      this.pending.push(piece);
      this.characters += piece.length;
      at = end;
      if (this.characters >= 32768) this.flush();
    }
  }
  flush() {
    if (!this.pending.length) return;
    const bytes = Buffer.from(this.pending.join(""));
    this.pending.length = 0;
    this.characters = 0;
    this.writeBytes(bytes);
  }
  writeBytes(bytes) {
    this.owner.check();
    if (this.bytes + bytes.length > MAX) throw Error("The Word XML exceeds the ZIP32 size limit.");
    let at = 0;
    while (at < bytes.length) {
      this.owner.check();
      const n = fs.writeSync(this.fd, bytes, at, bytes.length - at);
      if (!n) throw Error("Word XML write stopped.");
      at += n;
    }
    this.hash.update(bytes);
    this.bytes += bytes.length;
  }
  finish() {
    if (this.result) return this.result;
    this.flush();
    this.expected = stamp(fs.fstatSync(this.fd, { bigint: true }));
    fs.closeSync(this.fd);
    this.fd = null;
    this.result = { bytes: this.bytes, sha256: this.hash.digest("hex"), store: false, source: () => this.source() };
    return this.result;
  }
  assert() {
    const stat = fs.lstatSync(this.file, { bigint: true });
    if (stat.isSymbolicLink()) throw Error("Word XML spool changed.");
    this.assertStat(stat);
  }
  assertStat(stat) {
    if (!stat.isFile() || stamp(stat) !== this.expected) throw Error("Word XML spool changed.");
  }
  async *source() {
    this.assert();
    const handle = await fsp.open(this.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
    try {
      this.assertStat(await handle.stat({ bigint: true }));
      const bytes = Buffer.allocUnsafeSlow(CHUNK);
      let at = 0;
      while (at < this.bytes) {
        this.owner.check();
        const { bytesRead } = await handle.read(bytes, 0, Math.min(bytes.length, this.bytes - at), at);
        if (!bytesRead) throw Error("Word XML spool was truncated.");
        at += bytesRead;
        yield bytes.subarray(0, bytesRead);
      }
      this.assertStat(await handle.stat({ bigint: true }));
      this.assert();
    } finally {
      await handle.close();
    }
  }
  copyTo(other) {
    this.finish();
    this.assert();
    other.flush();
    const fd = fs.openSync(this.file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0)), bytes = Buffer.allocUnsafeSlow(CHUNK), hash = createHash("sha256");
    try {
      this.assertStat(fs.fstatSync(fd, { bigint: true }));
      let at = 0;
      while (at < this.bytes) {
        this.owner.check();
        const count = fs.readSync(fd, bytes, 0, Math.min(bytes.length, this.bytes - at), at);
        if (!count) throw Error("Word XML spool was truncated.");
        const part = bytes.subarray(0, count);
        hash.update(part);
        other.writeBytes(part);
        at += count;
      }
      this.assertStat(fs.fstatSync(fd, { bigint: true }));
      this.assert();
      if (hash.digest("hex") !== this.result.sha256) throw Error("Word XML source digest changed.");
    } finally {
      fs.closeSync(fd);
    }
  }
  remove() {
    if (this.removed) return;
    if (this.fd !== null) {
      fs.closeSync(this.fd);
      this.fd = null;
    }
    let stat;
    try {
      stat = fs.lstatSync(this.file, { bigint: true });
    } catch (error) {
      if (error.code === "ENOENT") {
        this.removed = true;
        return;
      }
      throw error;
    }
    if (!stat.isFile() || stat.isSymbolicLink() || identity(stat) !== this.inode) throw Error("Word XML temporary identity changed.");
    fs.unlinkSync(this.file);
    this.removed = true;
  }
}
// XML also has no place for U+FFFE and U+FFFF; some PDF viewers leave U+FFFE in copied text where a word was hyphenated.
function escaped(writer, value, attribute = false) {
  value = String(value);
  for (let at = 0; at < value.length; ) {
    let end = Math.min(value.length, at + 16384);
    if (end < value.length && value.charCodeAt(end - 1) >= 55296 && value.charCodeAt(end - 1) <= 56319) end--;
    let text = value.slice(at, end).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, "\uFFFD").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]);
    if (attribute) text = text.replace(/\n/g, "&#xA;").replace(/\r/g, "&#xD;").replace(/\t/g, "&#x9;");
    writer.write(text);
    at = end;
  }
}
function properties(style, hyperlink) {
  let xml = "";
  if (hyperlink) xml += '<w:rStyle w:val="Hyperlink"/>';
  if (style.bold) xml += "<w:b/><w:bCs/>";
  if (style.italics) xml += "<w:i/><w:iCs/>";
  if (style.strike) xml += "<w:strike/>";
  if (style.color) xml += '<w:color w:val="' + style.color + '"/>';
  if (style.highlight) xml += '<w:highlight w:val="yellow"/>';
  if (style.underline) xml += '<w:u w:val="single"/>';
  if (style.code) xml += '<w:rFonts w:ascii="Consolas" w:cs="Consolas" w:eastAsia="Consolas" w:hAnsi="Consolas"/><w:shd w:fill="F3F3F3" w:color="auto"/>';
  if (style.size) xml += '<w:sz w:val="' + style.size + '"/><w:szCs w:val="' + style.size + '"/>';
  return xml ? "<w:rPr>" + xml + "</w:rPr>" : "";
}
class RowBuffer {
  constructor(owner) {
    this.owner = owner;
    this.parts = [];
    this.length = 0;
    this.spool = null;
  }
  write(text) {
    if (this.spool) return this.spool.write(text);
    this.parts.push(text);
    this.length += text.length;
    if (this.length > CHUNK) this.spill();
  }
  spill() {
    if (this.spool) return this.spool;
    this.spool = new XMLSpool(this.owner, "row-" + ++this.owner.next + ".xml");
    for (const part of this.parts) this.spool.write(part);
    this.parts.length = 0;
    return this.spool;
  }
  // Leaves a place for what `replay` is given, right after everything written so far.
  hold() {
    if (this.head || this.spool) return;
    this.head = this.parts;
    this.parts = [];
    this.length = 0;
  }
  replay(writer, held) {
    if (this.head) {
      for (const part of this.head) writer.write(part);
      held?.(writer);
      this.head = null;
    }
    if (this.spool) {
      this.spool.copyTo(writer instanceof RowBuffer ? writer.spill() : writer);
      this.spool.remove();
    } else for (const part of this.parts) writer.write(part);
    this.parts.length = 0;
  }
}
function leftOutWarnings(pictures, notes) {
  const warnings = [];
  if (pictures.size) warnings.push("Not included as pictures, only their description and address: " + shortList([...pictures]) + ".");
  if (notes.length) warnings.push("Footnotes that nothing refers to were left out: " + shortList(notes) + ".");
  return warnings;
}
async function wordStreamPackage(doc, images, options, { spoolRoot, check = () => {
} } = {}) {
  if (typeof spoolRoot !== "string" || !path.isAbsolute(spoolRoot)) throw Error("Word XML requires a private spool folder.");
  const layout = wordLayout(options.pageSize);
  check();
  const directory = await fsp.mkdtemp(path.join(spoolRoot, "xml-")), rootStat = await fsp.lstat(directory, { bigint: true }), owner = { directory, files: [], next: 0, check }, release = async () => {
    let failure;
    for (const file of owner.files) try {
      file.remove();
    } catch (error) {
      failure ||= error;
    }
    try {
      const stat = await fsp.lstat(directory, { bigint: true });
      if (!stat.isDirectory() || stat.isSymbolicLink() || identity(stat) !== identity(rootStat)) throw Error("Word XML temporary folder changed.");
      await fsp.rmdir(directory);
    } catch (error) {
      if (error.code !== "ENOENT") failure ||= error;
    }
    if (failure) throw failure;
  };
  try {
    let paragraph2 = function(writer, { code = false, title = false } = {}) {
      writer.write("<w:p>");
      let props = "";
      if (cell) {
        if (alignment) props += '<w:jc w:val="' + alignment + '"/>';
      } else {
        if (!code && !title && heading) props += '<w:pStyle w:val="Heading' + heading + '"/><w:keepNext/><w:keepLines/>';
        else if (note) props += '<w:pStyle w:val="FootnoteText"/>';
        else if (!code && lists.length) props += '<w:pStyle w:val="ListParagraph"/>';
        if (title) props += "<w:keepNext/>";
        // Only an item's first paragraph takes the marker; what follows lines up under its text.
        const quote = quotes.length, list = code ? null : lists.at(-1), left = list?.marked ? listIndent(list.quote, lists.length, quote) : quote * 480;
        if (list && !list.marked) {
          props += '<w:numPr><w:ilvl w:val="' + Math.min(8, lists.length - 1) + '"/><w:numId w:val="' + list.id + '"/></w:numPr>';
          list.marked = true;
        }
        if (!code && quote) props += '<w:pBdr><w:left w:val="single" w:color="' + quotes.at(-1) + '" w:sz="12" w:space="12"/></w:pBdr>';
        if (!code && left) props += '<w:ind w:left="' + left + '"/>';
        if (code) props += '<w:shd w:fill="F3F3F3" w:color="auto"/>';
        if (!note) props += '<w:spacing w:after="' + (code ? 0 : 120) + '"/>';
      }
      if (props) writer.write("<w:pPr>" + props + "</w:pPr>");
      if (note && !cell) note.body.hold();
      paragraphs++;
    }, image2 = function(writer, name, alt, max = 560, link = null) {
      const assetName = resolveAssetName(name,images)||name, item = media.get(assetName);
      const preferred = imageWidth(doc.meta?.imageWidths?.[assetName]);
      const {width, height} = layout.fitImage(item.info, preferred, max);
      const cx = Math.round(width * 9525), cy = Math.round(height * 9525), id = ++drawing;
      if (note && !noteMedia.has(item.rid)) {
        noteMedia.add(item.rid);
        relate(item.rid, "image", "media/" + item.file);
      }
      if (link) writer.write('<w:hyperlink r:id="' + link + '" w:history="1">');
      writer.write('<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:effectExtent t="0" r="0" b="0" l="0"/><wp:docPr id="' + id + '" name="');
      escaped(writer, alt, true);
      writer.write('" descr="');
      escaped(writer, alt, true);
      writer.write('" title="');
      escaped(writer, alt, true);
      writer.write('"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="" descr=""/><pic:cNvPicPr><a:picLocks noChangeAspect="1" noChangeArrowheads="1"/></pic:cNvPicPr></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + item.rid + '" cstate="none"/><a:srcRect/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr bwMode="auto"><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>');
      if (link) writer.write("</w:hyperlink>");
    }, run2 = function(writer, style, text, link, br = false) {
      if (link) writer.write('<w:hyperlink r:id="' + link + '" w:history="1">');
      writer.write("<w:r>" + properties(style, link));
      if (br) writer.write("<w:br/>");
      else {
        writer.write('<w:t xml:space="preserve">');
        escaped(writer, text);
        writer.write("</w:t>");
      }
      writer.write("</w:r>");
      if (link) writer.write("</w:hyperlink>");
    }, inline2 = function(writer, tokens, from = 0) {
      let style = {}, link = null, at = 0;
      const stack = [];
      for (const token of tokens || []) {
        if (at++ < from) continue;
        check();
        const type = token.type;
        if (type === "nm_color_open") { stack.push(style); style = { ...style, color: textColour.lightHex(token.meta?.name).slice(1).toUpperCase() }; }
        else if (["mark_open", "u_open", "strong_open", "em_open", "s_open"].includes(type)) {
          stack.push(style);
          style = { ...style, [{ mark_open: "highlight", u_open: "underline", strong_open: "bold", em_open: "italics", s_open: "strike" }[type]]: true };
        } else if (["mark_close", "u_close", "strong_close", "em_close", "s_close", "nm_color_close"].includes(type)) style = stack.pop() || {};
        else if (type === "link_open") {
          const href = token.attrGet("href"), attachmentName=resolveAssetName(href,doc.meta?.attachments),attachment=attachmentName===null?undefined:doc.meta.attachments[attachmentName];
          if (attachment) {
            link = null;
            const thumbnail=resolveAssetName(attachment.thumbnail,images);
            if (thumbnail!==null&&media.has(thumbnail)) {
              image2(writer, thumbnail, "", 300);
              run2(writer, style, "", null, true);
            }
          } else {
            link = "rIdNmLink" + ++relation;
            relate(link, "hyperlink", href, true);
          }
        } else if (type === "link_close") link = null;
        else if (type === "text" || type === "code_inline") run2(writer, type === "code_inline" ? { ...style, code: true } : style, token.content, link);
        // A line end inside a paragraph is a space, as on the page and in the PDF; only a written break starts a new line.
        else if (type === "softbreak") run2(writer, style, " ", link);
        else if (type === "hardbreak") run2(writer, style, "", link, true);
        else if (type === "image") {
          const src = token.attrGet("src");
          if (media.has(resolveAssetName(src, images))) image2(writer, src, token.content, 560, link);
          else {
            const text = missingPicture(token);
            leftOut.add(text);
            run2(writer, style, text, link);
          }
        } else if (type === "footnote_ref") citeNote(writer, noteOf(token.meta.label));
        else if (type === "notemind_footnote_ref") {
          // Its own text is ordinary inline Markdown, without footnotes (docs/NM-FORMAT-v2.md §4.11).
          const content = md.parseInline(token.meta.content, { references: env.references, notemindFootnoteDepth: true })[0].children;
          if (note) {
            run2(writer, style, " (", link);
            inline2(writer, content);
            run2(writer, style, ")", link);
          } else {
            const inner = { body: new RowBuffer(owner), cites: [] };
            citeNote(writer, inner);
            enterNote(inner);
            paragraph2(inner.body);
            inline2(inner.body, content);
            inner.body.write("</w:p>");
            leaveNote();
          }
        }
        else if (type === "task_check") {
          const checked = token.meta.checked, symbol = checked ? "2612" : "2610";
          writer.write('<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="' + (checked ? 1 : 0) + '"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:sym w:char="' + symbol + '" w:font="MS Gothic"/></w:r></w:sdtContent></w:sdt>');
          run2(writer, style, " ", link);
        }
      }
    }, finishFirstRow2 = function() {
      const output = target();
      output.write('<w:tbl><w:tblPr><w:tblW w:type="pct" w:w="5000"/><w:tblBorders>');
      for (const side of ["top", "left", "bottom", "right", "insideH", "insideV"]) output.write("<w:" + side + ' w:val="single" w:color="auto" w:sz="4"/>');
      output.write("</w:tblBorders></w:tblPr><w:tblGrid>");
      const width = Math.round(layout.textWidth / Math.max(1, table.columns));
      for (let i = 0; i < table.columns; i++) output.write('<w:gridCol w:w="' + width + '"/>');
      output.write("</w:tblGrid>");
      table.first.replay(output);
      table.first = null;
    };
    // Word numbers its footnotes in reading order and takes none inside another. A note's text waits until its number is due and
    // every note it names is known; one named only by other notes goes with the first of them.
    const env = { markdownMode: !!options.markdownMode, notemindFootnotes: [] }, notes = [], labels = /* @__PURE__ */ new Map(), contexts = [], noteMedia = /* @__PURE__ */ new Set();
    let note = null, noteLinks = null, footnotes = null, written = 0;
    const target = () => note?.body || output, noteOf = (label) => {
      if (!labels.has(label)) labels.set(label, { label, cites: [] });
      return labels.get(label);
    }, relate = (id, kind, href, external = false) => {
      if (note && !noteLinks) {
        noteLinks = new XMLSpool(owner, "footnote-links.xml");
        noteLinks.write('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">');
      }
      const links = note ? noteLinks : relationships;
      links.write('<Relationship Id="' + id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + kind + '" Target="');
      escaped(links, href, true);
      links.write(external ? '" TargetMode="External"/>' : '"/>');
    }, markRun = (writer, xml, text) => {
      writer.write('<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr>' + xml);
      if (text !== undefined) {
        writer.write('<w:t xml:space="preserve">');
        escaped(writer, text);
        writer.write("</w:t>");
      }
      writer.write("</w:r>");
    }, citeNote = (writer, cited) => {
      if (note) {
        note.cites.push(cited);
        cited.named ||= !cited.number;
        markRun(writer, "", cited.number || "[" + cited.label + "]");
      } else if (cited.number) {
        // A second mark for the same note is Word's own cross-reference to the first.
        markRun(writer, '<w:fldChar w:fldCharType="begin"/>');
        markRun(writer, '<w:instrText xml:space="preserve"> NOTEREF _RefNmNote' + cited.number + ' \\f \\h </w:instrText>');
        markRun(writer, '<w:fldChar w:fldCharType="separate"/>');
        markRun(writer, "", cited.number);
        markRun(writer, '<w:fldChar w:fldCharType="end"/>');
      } else {
        const id = cited.number = notes.push(cited);
        writer.write('<w:bookmarkStart w:id="' + id + '" w:name="_RefNmNote' + id + '"/>');
        markRun(writer, '<w:footnoteReference w:id="' + id + '"/>');
        writer.write('<w:bookmarkEnd w:id="' + id + '"/>');
      }
    }, enterNote = (next) => {
      contexts.push({ note, lists, quotes, heading, cell, alignment, paragraphs });
      note = next;
      lists = [];
      quotes = [];
      heading = 0;
      cell = false;
      alignment = "";
    }, leaveNote = () => {
      note.done = true;
      note.body.spool?.finish();
      ({ note, lists, quotes, heading, cell, alignment, paragraphs } = contexts.pop());
      if (!note) writeNotes(false);
    }, writeNotes = (last) => {
      while (written < notes.length && (last || notes[written].done && !notes[written].cites.length)) {
        if (!footnotes) {
          footnotes = new XMLSpool(owner, "footnotes.xml");
          footnotes.write(footnoteBase.slice(0, footnoteBase.lastIndexOf("</w:footnotes>")));
        }
        const together = [notes[written]];
        notes[written++] = null;
        footnotes.write('<w:footnote w:id="' + written + '">');
        for (const item of together) {
          const mark = (writer) => {
            if (item.number) markRun(writer, "<w:footnoteRef/>");
            if (item.named) markRun(writer, "", "[" + item.label + "]");
            run2(writer, {}, " ", null);
          };
          if (!item.body.head) {
            footnotes.write('<w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>');
            mark(footnotes);
            footnotes.write("</w:p>");
          }
          item.body.replay(footnotes, mark);
          for (const cited of item.cites) if (!cited.number && !cited.placed) {
            cited.placed = true;
            together.push(cited);
          }
        }
        footnotes.write("</w:footnote>");
      }
    };
    var paragraph = paragraph2, image = image2, run = run2, inline = inline2, finishFirstRow = finishFirstRow2;
    const base = readWordTemplate(await exportWord({ text: "", title: doc.title, assets: {} }, {}, options)), document = base["word/document.xml"].toString(), body = document.indexOf("<w:body>") + 8, section = document.lastIndexOf("<w:sectPr>"), rels = base["word/_rels/document.xml.rels"].toString(), numbering = base["word/numbering.xml"].toString(), numbersAt = numbering.indexOf("<w:num ");
    const footnoteBase = base["word/footnotes.xml"].toString();
    if (body < 8 || section < body || numbersAt < 0 || !footnoteBase.includes("</w:footnotes>")) throw Error("Word template structure changed.");
    const output = new XMLSpool(owner, "document.xml"), relationships = new XMLSpool(owner, "relationships.xml"), abstracts = new XMLSpool(owner, "abstracts.xml"), numbers = new XMLSpool(owner, "numbers.xml");
    output.write(document.slice(0, body));
    relationships.write(rels.slice(0, rels.lastIndexOf("</Relationships>")));
    abstracts.write(numbering.slice(0, numbersAt));
    numbers.write(numbering.slice(numbersAt, numbering.lastIndexOf("</w:numbering>")));
    const media = /* @__PURE__ */ new Map(), resources = /* @__PURE__ */ new Map(), mediaEntries = [];
    const leftOut = /* @__PURE__ */ new Set();
    let relation = 0, drawing = 0, ordered = 1;
    for (const [name, image3] of Object.entries(images)) {
      const key = image3.type + ":" + image3.contentHash;
      let item = resources.get(key);
      if (!item) {
        const file = "notemind-" + (resources.size + 1) + "." + image3.type, rid = "rIdNmImage" + (resources.size + 1);
        item = { rid, file };
        resources.set(key, item);
        mediaEntries.push({ name: "word/media/" + file, image: name });
        relationships.write('<Relationship Id="' + rid + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/' + file + '"/>');
      }
      media.set(name, { ...item, info: image3 });
    }
    let heading = 0, cell = false, alignment = "", table = null;
    let lists = [], quotes = []; // A quote is the colour of its edge.
    let paragraphs = 0, tableEnd = -1;
    streamMarkdown(doc.text, (token) => {
      const type = token.type, writer = table?.first || target();
      // An item that is empty or starts with something other than text still shows its number or bullet, on a line of its own.
      if (lists.at(-1)?.marked === false && UNMARKED.test(type)) {
        paragraph2(writer);
        writer.write("</w:p>");
      }
      if (type === "heading_open") heading = Number(token.tag.slice(1));
      else if (type === "heading_close") heading = 0;
      else if (type === "blockquote_open") quotes.push("A0A0A0");
      else if (type === "blockquote_close") quotes.pop();
      else if (type === "list_item_open") lists.at(-1).marked = false;
      else if (type === "bullet_list_open") lists.push({ id: 1, quote: quotes.length });
      else if (type === "ordered_list_open") {
        const id = ++ordered, level = Math.min(8, lists.length), start = token.attrGet("start") === null ? 1 : Number(token.attrGet("start"));
        abstracts.write('<w:abstractNum w:abstractNumId="' + id + '" w15:restartNumberingAfterBreak="0"><w:multiLevelType w:val="hybridMultilevel"/><w:lvl w:ilvl="' + level + '"><w:start w:val="' + start + '"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%' + (level + 1) + '."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + 720 * (level + 1) + '" w:hanging="260"/></w:pPr></w:lvl></w:abstractNum>');
        numbers.write('<w:num w:numId="' + id + '"><w:abstractNumId w:val="' + id + '"/><w:lvlOverride w:ilvl="' + level + '"><w:startOverride w:val="' + start + '"/></w:lvlOverride></w:num>');
        lists.push({ id, quote: quotes.length });
      } else if (type === "bullet_list_close" || type === "ordered_list_close") lists.pop();
      else if (type === "inline") {
        const callout = calloutTitle(token.children);
        if (callout) {
          quotes[quotes.length - 1] = callout.colour;
          paragraph2(writer, { title: true });
          run2(writer, { bold: true, color: callout.colour }, callout.title, null);
          writer.write("</w:p>");
          if (callout.alone) return;
        }
        paragraph2(writer);
        inline2(writer, token.children, callout?.from);
        writer.write("</w:p>");
      } else if (type === "fence" || type === "code_block") {
        let code = token.content.trimEnd(), at = 0;
        for (; ; ) {
          const end = code.indexOf("\n", at), line = code.slice(at, end < 0 ? code.length : end);
          paragraph2(writer, { code: true });
          run2(writer, { code: true, size: 20 }, line, null);
          writer.write("</w:p>");
          if (end < 0) break;
          at = end + 1;
        }
      } else if (type === "footnote_reference_open") {
        // The first definition of a label wins, as the renderer has it; a later one is read and dropped.
        const known = noteOf(token.meta.label), next = known.body ? { cites: [] } : known;
        next.body = new RowBuffer(owner);
        enterNote(next);
      } else if (type === "footnote_reference_close") leaveNote();
      else if (type === "notemind_page_break") {
        if (!note) writer.write('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        paragraphs++;
      } else if (type === "hr") {
        writer.write('<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:color="AAAAAA" w:space="1" w:sz="4"/></w:pBdr></w:pPr></w:p>');
        paragraphs++;
      } else if (type === "table_open") {
        if (table) throw Error("Nested Word tables are unsupported.");
        // Word joins two tables with nothing between them into one.
        if (tableEnd === paragraphs && !note) writer.write("<w:p/>");
        table = { first: new RowBuffer(owner), columns: 0 };
      } else if (type === "tr_open") writer.write('<w:tr><w:trPr><w:tblHeader w:val="off"/></w:trPr>');
      else if (type === "th_open" || type === "td_open") {
        cell = true;
        alignment = /text-align:\s*(right|center)/i.exec(token.attrGet("style") || "")?.[1] || "";
        if (table.first) table.columns++;
        writer.write("<w:tc>");
      } else if (type === "th_close" || type === "td_close") {
        writer.write("</w:tc>");
        cell = false;
        alignment = "";
      } else if (type === "tr_close") {
        writer.write("</w:tr>");
        if (table.first) finishFirstRow2();
      } else if (type === "table_close") {
        // A footnote has to end in a paragraph.
        target().write("</w:tbl>" + (note ? "<w:p/>" : ""));
        table = null;
        if (!note) tableEnd = paragraphs;
      }
    }, { check, env, consumeInline: true });
    writeNotes(true);
    if (!paragraphs) output.write("<w:p/>");
    output.write(document.slice(section));
    relationships.write("</Relationships>");
    numbers.write("</w:numbering>");
    numbers.copyTo(abstracts);
    const replaced = /* @__PURE__ */ new Set(["word/document.xml", "word/_rels/document.xml.rels", "word/numbering.xml"]);
    if (footnotes) {
      footnotes.write("</w:footnotes>");
      replaced.add("word/footnotes.xml");
    }
    if (noteLinks) {
      noteLinks.write("</Relationships>");
      replaced.add("word/_rels/footnotes.xml.rels");
    }
    const entries = Object.entries(base).filter(([name]) => !replaced.has(name)).map(([name, data]) => ({ name, data, store: false }));
    entries.push({ name: "word/document.xml", ...output.finish() }, { name: "word/_rels/document.xml.rels", ...relationships.finish() }, { name: "word/numbering.xml", ...abstracts.finish() }, ...mediaEntries);
    if (footnotes) entries.push({ name: "word/footnotes.xml", ...footnotes.finish() });
    if (noteLinks) entries.push({ name: "word/_rels/footnotes.xml.rels", ...noteLinks.finish() });
    return { entries, images: resources.size, warnings: leftOutWarnings(leftOut, [...labels.values()].filter((item) => item.body && !item.number && !item.placed).map((item) => item.label)), metadataBytes: entries.filter((entry) => !entry.image).reduce((sum, entry) => sum + (entry.data !== void 0 ? entry.data.length : entry.bytes), 0), release };
  } catch (error) {
    try {
      await release();
    } catch (cleanup) {
      error.wordCleanupError = cleanup.message;
    }
    throw error;
  }
}
module.exports = { wordStreamPackage, XMLSpool, RowBuffer };
