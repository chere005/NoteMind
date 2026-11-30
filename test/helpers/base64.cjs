'use strict';
// Uint8Array.fromBase64 for test runtimes that lack it (Node 24). The product
// runs in Electron, whose Chromium has the intrinsic; tests that exercise that
// path install this so the same assertions run under plain Node. It follows
// the TC39 proposal-arraybuffer-base64 FromBase64 algorithm: ASCII whitespace
// skipped, SyntaxError for bad characters or padding, the alphabet and
// lastChunkHandling options, overflow bits rejected only when 'strict'. Each
// call returns a fresh Uint8Array that owns its whole ArrayBuffer, as the
// intrinsic does. An existing intrinsic is never replaced.
const STANDARD = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
const VALUE = new Map([...STANDARD].map((char, at) => [char, at]));
const isWhitespace = char => char === '\t' || char === '\n' || char === '\f' || char === '\r' || char === ' ';
const skipWhitespace = (string, index) => {
  while (index < string.length && isWhitespace(string[index])) index++;
  return index;
};

function decodeChunk(chunk, throwOnExtraBits) {
  const length = chunk.length, padded = length === 2 ? chunk + 'AA' : length === 3 ? chunk + 'A' : chunk;
  const n = (VALUE.get(padded[0]) << 18) | (VALUE.get(padded[1]) << 12) | (VALUE.get(padded[2]) << 6) | VALUE.get(padded[3]);
  const bytes = [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  if (length === 2) {
    if (throwOnExtraBits && bytes[1] !== 0) throw new SyntaxError('Extra bits in the last base64 chunk.');
    return [bytes[0]];
  }
  if (length === 3) {
    if (throwOnExtraBits && bytes[2] !== 0) throw new SyntaxError('Extra bits in the last base64 chunk.');
    return [bytes[0], bytes[1]];
  }
  return bytes;
}

/** The decoded bytes of `string` (spec FromBase64 with no maxLength), or a thrown SyntaxError. */
function decodeBase64(string, alphabet, lastChunkHandling) {
  const bytes = [];
  let chunk = '', index = 0;
  const length = string.length;
  for (;;) {
    index = skipWhitespace(string, index);
    if (index === length) {
      if (chunk.length > 0) {
        if (lastChunkHandling === 'stop-before-partial') return bytes;
        if (lastChunkHandling === 'loose') {
          if (chunk.length === 1) throw new SyntaxError('Incomplete base64 chunk.');
          bytes.push(...decodeChunk(chunk, false));
        } else throw new SyntaxError('Missing base64 padding.');
      }
      return bytes;
    }
    let char = string[index];
    index++;
    if (char === '=') {
      if (chunk.length < 2) throw new SyntaxError('Unexpected base64 padding.');
      index = skipWhitespace(string, index);
      if (chunk.length === 2) {
        if (index === length) {
          if (lastChunkHandling === 'stop-before-partial') return bytes;
          throw new SyntaxError('Incomplete base64 padding.');
        }
        char = string[index];
        if (char === '=') index = skipWhitespace(string, index + 1);
      }
      if (index < length) throw new SyntaxError('Unexpected data after base64 padding.');
      bytes.push(...decodeChunk(chunk, lastChunkHandling === 'strict'));
      return bytes;
    }
    if (alphabet === 'base64url') {
      if (char === '+' || char === '/') throw new SyntaxError('Invalid base64url character.');
      if (char === '-') char = '+';
      else if (char === '_') char = '/';
    }
    if (!VALUE.has(char)) throw new SyntaxError('Invalid base64 character.');
    chunk += char;
    if (chunk.length === 4) {
      bytes.push(...decodeChunk(chunk, false));
      chunk = '';
    }
  }
}

function option(options, key, allowed, fallback) {
  const value = options[key];
  if (value === undefined) return fallback;
  if (!allowed.includes(value)) throw new TypeError('Invalid ' + key + ' option.');
  return value;
}

/** A spec-shaped fromBase64 whose results are instances of `Constructor`. */
function fromBase64For(Constructor) {
  return function fromBase64(string, options = undefined) {
    if (typeof string !== 'string') throw new TypeError('Uint8Array.fromBase64 expects a string.');
    if (options !== undefined && (options === null || (typeof options !== 'object' && typeof options !== 'function')))
      throw new TypeError('Uint8Array.fromBase64 options must be an object.');
    const given = options ?? {};
    const alphabet = option(given, 'alphabet', ['base64', 'base64url'], 'base64');
    const lastChunkHandling = option(given, 'lastChunkHandling', ['loose', 'strict', 'stop-before-partial'], 'loose');
    const decoded = decodeBase64(string, alphabet, lastChunkHandling), result = new Constructor(decoded.length);
    result.set(decoded);
    return result;
  };
}

/**
 * Installs fromBase64 on `Constructor` (default: this realm's Uint8Array; pass a vm context's
 * Uint8Array for code run there) when it has none. Returns true when it installed the polyfill.
 */
function installFromBase64(Constructor = Uint8Array) {
  if (typeof Constructor.fromBase64 === 'function') return false;
  Object.defineProperty(Constructor, 'fromBase64', {value: fromBase64For(Constructor), writable: true, configurable: true, enumerable: false});
  return true;
}

module.exports = {installFromBase64, fromBase64For, decodeBase64};
