// Word-only semantic Markdown stream reuses rules with a compact block ledger.
const { md, mime, resolveAssetName } = require("../document/document-renderer.cjs");
const {parseInline, linkifyTokens, joinText, releaseInline} = require("./word-inline.cjs");
const {APP_TEXT_BYTES}=require('../document/document-text-limit.cjs'), palette = require("../shared/palette-data.cjs");
const PAGE = 8192, MAX_TEXT = 16 * 1024 * 1024;
class BlockSink {
  constructor(check) {
    this.check = check;
    this.pages = [];
    this.count = 0;
    this.pending = null;
    this.consume = null;
    this.work = 0;
    this.last = [];
    this.info = { level: 0, type: "", hidden: false };
    const target = [];
    this.tokens = new Proxy(target, { get: (_target, key) => {
      if (key === "length") return this.count;
      if (key === "push") return (token) => this.push(token);
      if (typeof key === "string" && /^\d+$/.test(key)) {
        const index = Number(key), value = this.pages[Math.floor(index / PAGE)]?.[index % PAGE] || 0;
        this.info.level = value >>> 1;
        this.info.type = value & 1 ? "paragraph_open" : "";
        return this.info;
      }
      return Reflect.get(target, key);
    } });
  }
  flush() {
    if (!this.pending) return;
    const token = this.pending;
    this.pending = null;
    if (this.consume) this.consume(token, this.last);
    this.last.push(token.type);
    if (this.last.length > 2) this.last.shift();
  }
  push(token) {
    this.flush();
    const page = Math.floor(this.count / PAGE);
    this.pages[page] ||= new Uint16Array(PAGE);
    this.pages[page][this.count % PAGE] = token.level << 1 | (token.type === "paragraph_open" ? 1 : 0);
    this.count++;
    this.pending = token;
    if (++this.work % 4096 === 0) this.check();
    return this.count;
  }
  reset(consume) {
    this.flush();
    this.count = 0;
    this.pending = null;
    this.consume = consume;
    this.last.length = 0;
    this.work = 0;
  }
  get typedBytes() {
    return this.pages.length * PAGE * 2;
  }
}
function streamMarkdown(text, onToken, { check = () => {
}, onStats, env = {}, inlineThreshold = 32768, consumeInline = false, byteLength = value => Buffer.byteLength(value), maximumTextBytes = MAX_TEXT } = {}) {
  if (!Number.isSafeInteger(maximumTextBytes) || maximumTextBytes < 1 || maximumTextBytes > APP_TEXT_BYTES) throw Error("Invalid Markdown text-byte limit.");
  const bytes=typeof text === "string" ? byteLength(text) : NaN;
  if (typeof text !== "string" || !Number.isSafeInteger(bytes) || bytes < 0 || bytes > maximumTextBytes) throw Error("Invalid Word export text.");
  if (typeof onToken !== "function") throw TypeError("Word token consumer is required.");
  check();
  const coreRules = md.core.ruler.__rules__;
  if (!Array.isArray(coreRules) || typeof md.block.State !== "function") throw Error("The Word Markdown parser is unavailable.");
  const active = (name) => coreRules.find((rule) => rule.name === name && !rule.enabled === false)?.fn, normalizer = coreRules.find((rule) => rule.name === "normalize")?.fn;
  if (typeof normalizer !== "function") throw Error("The Word Markdown normalizer is unavailable.");
  const core = new md.core.State(text, md, env);
  normalizer(core);
  const sink = new BlockSink(check), state = new md.block.State(core.src, md, env, sink.tokens);
  md.block.tokenize(state, 0, state.lineMax);
  sink.flush();
  check();
  // The renderer's callout rule reads a whole quote; here it gets the quote's first text, which decides whether it is one.
  const callouts = active("notemind_callouts"); let unread = 0;
  const readCallout = (token) => {
    const quote = new core.Token("blockquote_open", "blockquote", 1), end = new core.Token("blockquote_close", "blockquote", -1), scope = new md.core.State("", md, env);
    scope.tokens = [quote, token, end];
    callouts?.(scope);
  };
  const inlineRules = coreRules.filter((rule) => rule.enabled && !["normalize", "block", "strip_references", "inline", "tasks", "footnote_tail"].includes(rule.name));
  sink.reset((token, previous) => {
    if (token.type === "reference_definition") return;
    if (token.type === "blockquote_open") unread++;
    else if (token.type === "blockquote_close" && unread) unread--;
    try {
    if (token.type === "inline") {
      if (token.content.length >= inlineThreshold) token.children = parseInline(token.content, md, env, {check});
      else { token.children = []; md.inline.parse(token.content, md, env, token.children); }
      if (unread) { unread = 0; readCallout(token); }
      if (previous[previous.length - 1] === "paragraph_open" && previous[previous.length - 2] === "list_item_open") {
        const first = token.children[0];
        if (first?.type === "text" && /^\[[ xX]\] /.test(first.content)) {
          const checked = first.content[1].toLowerCase() === "x";
          first.content = first.content.slice(4);
          const task = new core.Token("task_check", "input", 0);
          task.meta = { checked };
          token.children.unshift(task);
        }
      }
      const inline = new md.core.State("", md, env);
      inline.tokens = [token];
      for (const rule of inlineRules) { if (rule.name === 'linkify' && linkifyTokens(token.children, token.content, md, check)) continue; if (rule.name === 'text_join' && joinText(token.children, {normalize: true, check})) continue; rule.fn(inline); }
    }
    onToken(token);
    } finally { if (consumeInline && token.type === 'inline') releaseInline(token.children); }
  });
  Object.assign(state, { line: 0, level: 0, tight: false, blkIndent: 0, listIndent: -1, parentType: "root" });
  md.block.tokenize(state, 0, state.lineMax);
  sink.flush();
  check();
  onStats?.({ blockTokens: sink.count, blockLedgerBytes: sink.typedBytes, sourceLines: state.lineMax });
}
function imageNamesAtLimit(doc, options, maximumTextBytes) {
  if (typeof doc?.text !== "string" || Buffer.byteLength(doc.text) > maximumTextBytes) throw Error("Invalid Word export text.");
  if (!Object.keys(doc.assets || {}).length) return [];
  const names = /* @__PURE__ */ new Set();
  streamMarkdown(doc.text, (token) => {
    for (const item of token.children || []) {
      const name = resolveAssetName(item.attrGet?.(item.type === "image" ? "src" : item.type === "link_open" ? "href" : ""),doc.assets,doc.meta?.attachments);
      if (item.type === "image" && name!==null && mime(name) && Object.hasOwn(doc.assets || {}, name)) names.add(name);
      if (item.type === "link_open") {
        const thumb = resolveAssetName(doc.meta?.attachments?.[name]?.thumbnail,doc.assets);
        if (thumb && mime(thumb) && Object.hasOwn(doc.assets || {}, thumb)) names.add(thumb);
      }
    }
  }, {...options, maximumTextBytes, consumeInline: true});
  return [...names];
}
// A callout's first paragraph holds its title, then the text that starts at `from` (none when the marker stands alone).
function calloutTitle(children) {
  if (children[0]?.type !== "notemind_callout_label") return null;
  const title = children[0].meta.text, colour = /^(Warning|Caution)$/.test(title) ? palette.colors.red : palette.roles.accent;
  let from = 1;
  while (from < children.length && (["softbreak", "hardbreak"].includes(children[from].type) || children[from].type === "text" && !children[from].content)) from++;
  return { title, colour: colour.light.slice(1).toUpperCase(), from, alone: from === children.length };
}
// A picture Word cannot take (a web address, a missing or damaged file) leaves its description and address. Nothing is ever fetched.
function missingPicture(token) {
  const source = String(token.attrGet("src") || ""), address = /^data:/i.test(source) ? source.slice(0, source.search(/[;,]|$/)) : md.normalizeLinkText(source);
  return (token.content.trim() || "Image") + (address ? " (" + address + ")" : "");
}
function imageNames(doc, options) { return imageNamesAtLimit(doc, options, MAX_TEXT); }
function appImageNames(doc, options) { return imageNamesAtLimit(doc, options, APP_TEXT_BYTES); }
module.exports = { streamMarkdown, calloutTitle, missingPicture, imageNames, appImageNames, BlockSink };
