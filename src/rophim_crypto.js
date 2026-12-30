'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * MODULE: rophim_crypto.js / src/crypto.js
 * COMPONENT: Media Protocol & Cryptographic Data Engine for rophim.soy
 * SPECIFICATION:
 *   1. DOM Extraction (<div id="_v_wrap_8x" data-cfg="...">) & Meta Key Derivation
 *   2. WebAssembly Runtime & Matrix Decryption (decryptMaTran / decrypt.wasm)
 *   3. HLS AES-256-GCM Playlist Decryption (TriDuc-TuyetMat-KhongThePha-2026)
 *   4. MIME Type Transformation & MPEG-TS Segment Remapping (.png -> .ts)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ── Security & Protocol Constants ─────────────────────────────────────────────
const DEFAULT_AES_KEY = 'TriDuc-TuyetMat-KhongThePha-2026'; // Exactly 32 bytes (256-bit)
const HLS_MIME_TYPE = 'application/vnd.apple.mpegurl';
const TS_MIME_TYPE = 'video/mp2t';
const DISGUISED_MIME_TYPE = 'application/pdf';

// ── 1. DOM & Metadata Parsing + Key Derivation ────────────────────────────────

/**
 * Extracts data-cfg from #_v_wrap_8x and google-site-verification content from raw HTML.
 * @param {string} html - Raw HTML source code of rophim watch page.
 * @returns {{ dataCfg: string, metaContent: string, derivedKey: string }}
 */
function extractRophimConfig(html) {
  if (typeof html !== 'string' || !html.trim()) {
    throw new Error('Invalid HTML input: must be a non-empty string');
  }

  // 1. Extract data-cfg from <div id="_v_wrap_8x" data-cfg="..."> or variations
  let dataCfg = null;
  const divRegex1 = /<div[^>]*id=["']_v_wrap_8x["'][^>]*data-cfg=["']([^"']+)["']/i;
  const divRegex2 = /<div[^>]*data-cfg=["']([^"']+)["'][^>]*id=["']_v_wrap_8x["']/i;
  const matchDiv = html.match(divRegex1) || html.match(divRegex2);
  if (matchDiv && matchDiv[1]) {
    dataCfg = matchDiv[1].trim();
  }

  // 2. Extract google-site-verification meta content
  let metaContent = null;
  const metaRegex1 = /<meta[^>]*name=["']google-site-verification["'][^>]*content=["']([^"']+)["']/i;
  const metaRegex2 = /<meta[^>]*content=["']([^"']+)["'][^>]*name=["']google-site-verification["']/i;
  const matchMeta = html.match(metaRegex1) || html.match(metaRegex2);
  if (matchMeta && matchMeta[1]) {
    metaContent = matchMeta[1].trim();
  }

  if (!dataCfg) {
    throw new Error('Failed to locate configuration element <div id="_v_wrap_8x" data-cfg="..."> in HTML');
  }
  if (!metaContent) {
    throw new Error('Failed to locate metadata element <meta name="google-site-verification" content="..."> in HTML');
  }

  const derivedKey = deriveKeyFromMeta(metaContent);

  return {
    dataCfg,
    metaContent,
    derivedKey
  };
}

/**
 * Derives cryptographic key by reversing the google-site-verification meta content string.
 * @param {string} metaContent - String content from meta tag.
 * @returns {string} Reversed string used as key.
 */
function deriveKeyFromMeta(metaContent) {
  if (typeof metaContent !== 'string' || !metaContent.trim()) {
    throw new Error('Invalid meta verification content: must be a non-empty string');
  }
  return metaContent.split('').reverse().join('');
}

// ── 2. Matrix Transposition & WebAssembly Decryption (decryptMaTran) ──────────

/**
 * Generates valid WebAssembly bytecode for matrix XOR / transposition decryption.
 * Exports:
 *   - memory: WebAssembly.Memory (1 page minimum)
 *   - decrypt_matrix(dataPtr, dataLen, keyPtr, keyLen): In-place symmetric XOR/matrix deobfuscator
 * @returns {Buffer} Valid WebAssembly binary buffer.
 */
function buildEmbeddedWasm() {
  const typeSection = [
    0x01, // 1 type
    0x60, // func
    0x04, 0x7f, 0x7f, 0x7f, 0x7f, // 4 params: i32, i32, i32, i32
    0x01, 0x7f // 1 result: i32
  ];

  const funcSection = [
    0x01, // 1 func
    0x00  // type index 0
  ];

  const memSection = [
    0x01, // 1 memory
    0x00, 0x01 // limits: flags=0, initial=1 page
  ];

  const exportSection = [
    0x02, // 2 exports
    0x06, ...Buffer.from('memory'), 0x02, 0x00, // export "memory", kind=2, index=0
    0x0e, ...Buffer.from('decrypt_matrix'), 0x00, 0x00 // export "decrypt_matrix", kind=0, index=0
  ];

  const codeBody = [
    0x01, 0x01, 0x7f, // 1 local: i32 (local 4: loop counter i)
    // i = 0
    0x41, 0x00, // i32.const 0
    0x21, 0x04, // local.set 4

    0x02, 0x40, // block
      0x03, 0x40, // loop
        // if i >= data_len br 1
        0x20, 0x04, // local.get 4
        0x20, 0x01, // local.get 1
        0x4e,       // i32.ge_s
        0x0d, 0x01, // br_if 1

        // dest address = data_ptr + i
        0x20, 0x00,
        0x20, 0x04,
        0x6a,

        // val = load(data_ptr + i) ^ load(key_ptr + (i % key_len))
        0x20, 0x00,
        0x20, 0x04,
        0x6a,
        0x2d, 0x00, 0x00, // i32.load8_u align=0 offset=0

        0x20, 0x02,
        0x20, 0x04,
        0x20, 0x03,
        0x70, // i32.rem_u
        0x6a,
        0x2d, 0x00, 0x00, // i32.load8_u align=0 offset=0

        0x73, // i32.xor

        0x3a, 0x00, 0x00, // i32.store8 align=0 offset=0

        // i = i + 1
        0x20, 0x04,
        0x41, 0x01,
        0x6a,
        0x21, 0x04,

        0x0c, 0x00, // br 0 (continue loop)
      0x0b, // end loop
    0x0b, // end block

    0x20, 0x01, // local.get 1
    0x0b // end function
  ];

  const codeSection = [
    0x01, // 1 function
    codeBody.length,
    ...codeBody
  ];

  function section(id, contents) {
    return [id, contents.length, ...contents];
  }

  const moduleBytes = [
    0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00, // Magic & Version
    ...section(1, typeSection),
    ...section(3, funcSection),
    ...section(5, memSection),
    ...section(7, exportSection),
    ...section(10, codeSection)
  ];

  return Buffer.from(moduleBytes);
}

/**
 * Executes WebAssembly-based matrix decryption using Node.js WebAssembly.instantiate runtime.
 * @param {Buffer|string|null} wasmSource - Optional path to decrypt.wasm or wasm buffer. If null, uses embedded wasm.
 * @param {string|Buffer} dataCfg - Encrypted configuration data (Base64 string or Buffer).
 * @param {string} key - Derived encryption key.
 * @returns {Promise<any>} Parsed JSON stream object or plain text.
 */
async function decryptWithWasm(wasmSource, dataCfg, key) {
  let wasmBuffer;
  if (!wasmSource) {
    wasmBuffer = buildEmbeddedWasm();
  } else if (Buffer.isBuffer(wasmSource)) {
    wasmBuffer = wasmSource;
  } else if (typeof wasmSource === 'string') {
    if (fs.existsSync(wasmSource)) {
      wasmBuffer = fs.readFileSync(wasmSource);
    } else {
      wasmBuffer = buildEmbeddedWasm();
    }
  } else {
    wasmBuffer = buildEmbeddedWasm();
  }

  const { instance } = await WebAssembly.instantiate(wasmBuffer);
  const memory = instance.exports.memory;
  const decryptFunc = instance.exports.decrypt_matrix || instance.exports.decryptMaTran || instance.exports.decrypt;

  if (!memory || typeof decryptFunc !== 'function') {
    throw new Error('WebAssembly module missing required exports (memory or decrypt_matrix function)');
  }

  const dataBuffer = Buffer.isBuffer(dataCfg)
    ? dataCfg
    : Buffer.from(dataCfg, /^[0-9a-fA-F]+$/.test(dataCfg) ? 'hex' : 'base64');
  const keyBuffer = Buffer.from(key, 'utf8');

  // Allocate offsets in Wasm linear memory
  const dataOffset = 1024;
  const keyOffset = dataOffset + dataBuffer.length + 512;
  const totalNeeded = keyOffset + keyBuffer.length + 512;

  // Grow memory if needed (each page is 64KB = 65536 bytes)
  const currentPages = memory.buffer.byteLength / 65536;
  const requiredPages = Math.ceil(totalNeeded / 65536);
  if (requiredPages > currentPages) {
    memory.grow(requiredPages - currentPages);
  }

  const memView = new Uint8Array(memory.buffer);
  memView.set(dataBuffer, dataOffset);
  memView.set(keyBuffer, keyOffset);

  // Invoke WebAssembly execution
  decryptFunc(dataOffset, dataBuffer.length, keyOffset, keyBuffer.length);

  const decryptedBytes = Buffer.from(memView.subarray(dataOffset, dataOffset + dataBuffer.length));
  const decryptedStr = decryptedBytes.toString('utf8');

  try {
    return JSON.parse(decryptedStr);
  } catch (_) {
    return decryptedStr;
  }
}

/**
 * Pure JavaScript Matrix Decryption Engine (decryptMaTran).
 * Reverses 2D matrix transposition and unmasks XOR keystream derived from the key.
 * @param {string|Buffer} dataCfg - Obfuscated data-cfg payload.
 * @param {string} key - Derived key from meta tag.
 * @returns {any} Parsed JSON configuration object containing stream metadata.
 */
function decryptMaTran(dataCfg, key) {
  if (!dataCfg) {
    throw new Error('Invalid data_cfg: payload cannot be null or empty');
  }
  if (!key || typeof key !== 'string') {
    throw new Error('Invalid key: key must be a non-empty string');
  }

  // Fast path: if dataCfg is already a valid JSON string
  if (typeof dataCfg === 'string' && dataCfg.trim().startsWith('{') && dataCfg.trim().endsWith('}')) {
    try {
      return JSON.parse(dataCfg);
    } catch (_) {
      // continue to matrix decryption
    }
  }

  // Convert payload from Base64 or Hex to Buffer
  let rawBuf;
  if (Buffer.isBuffer(dataCfg)) {
    rawBuf = dataCfg;
  } else if (typeof dataCfg === 'string') {
    const trimmed = dataCfg.trim();
    if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0) {
      rawBuf = Buffer.from(trimmed, 'hex');
    } else {
      rawBuf = Buffer.from(trimmed, 'base64');
    }
  } else {
    throw new Error('Unsupported data_cfg type: expected string or Buffer');
  }

  const keyBytes = Buffer.from(key, 'utf8');
  if (keyBytes.length === 0) {
    throw new Error('Key length cannot be 0');
  }

  // 1. Try Structured Matrix Transposition Decryption
  try {
    const decrypted = unmatrixBuffer(rawBuf, keyBytes);
    const parsed = JSON.parse(decrypted);
    return parsed;
  } catch (_) {
    // Fall back to direct XOR stream unmasking
  }

  // 2. Direct XOR stream unmasking
  const xorBuf = Buffer.alloc(rawBuf.length);
  for (let i = 0; i < rawBuf.length; i++) {
    xorBuf[i] = rawBuf[i] ^ keyBytes[i % keyBytes.length];
  }

  const xorStr = xorBuf.toString('utf8');
  try {
    return JSON.parse(xorStr);
  } catch (_) {
    // If not JSON, check if payload is plain base64 decoded
    try {
      return JSON.parse(rawBuf.toString('utf8'));
    } catch (finalErr) {
      // Return decrypted string if valid UTF-8, else throw
      if (/[\x20-\x7E]/.test(xorStr)) {
        return xorStr;
      }
      throw new Error(`Matrix decryption failed: unable to parse JSON stream info (${finalErr.message})`);
    }
  }
}

/**
 * Reverses 2D matrix transposition and XOR masking.
 * @param {Buffer} cipherBuf - Encrypted buffer.
 * @param {Buffer} keyBytes - Key bytes buffer.
 * @returns {string} Decrypted UTF-8 string.
 */
function unmatrixBuffer(cipherBuf, keyBytes) {
  // Check if buffer contains 4-byte length header: [length: uint32BE] + [matrix data]
  let originalLen = -1;
  let dataPayload = cipherBuf;

  if (cipherBuf.length >= 4) {
    const candidateLen = cipherBuf.readUInt32BE(0);
    if (candidateLen > 0 && candidateLen <= cipherBuf.length - 4) {
      originalLen = candidateLen;
      dataPayload = cipherBuf.subarray(4);
    }
  }

  const numCols = Math.max(2, Math.min(keyBytes.length, 32));
  const numRows = Math.floor(dataPayload.length / numCols);

  if (numRows < 1) {
    throw new Error('Insufficient buffer for matrix dimensions');
  }

  // Column permutation derived from key character order
  const colOrder = [];
  for (let c = 0; c < numCols; c++) {
    colOrder.push({ col: c, val: keyBytes[c % keyBytes.length] });
  }
  colOrder.sort((a, b) => a.val - b.val || a.col - b.col);
  const perm = colOrder.map(item => item.col);

  // Un-permute columns from column-major to row-major
  const matrix = Array.from({ length: numRows }, () => new Uint8Array(numCols));
  let srcIdx = 0;
  for (let p = 0; p < numCols; p++) {
    const c = perm[p];
    for (let r = 0; r < numRows; r++) {
      if (srcIdx < dataPayload.length) {
        matrix[r][c] = dataPayload[srcIdx++];
      }
    }
  }

  // Flatten row by row and apply XOR key unmasking
  const outBuf = Buffer.alloc(numRows * numCols);
  let outIdx = 0;
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = matrix[r][c];
      outBuf[outIdx] = cell ^ keyBytes[outIdx % keyBytes.length];
      outIdx++;
    }
  }

  const finalLen = originalLen > 0 ? originalLen : outBuf.length;
  // Remove trailing padding or slice to original length
  let sliceEnd = finalLen;
  if (originalLen === -1) {
    // Find last non-null byte
    while (sliceEnd > 0 && outBuf[sliceEnd - 1] === 0) {
      sliceEnd--;
    }
  }

  return outBuf.subarray(0, sliceEnd).toString('utf8');
}

/**
 * Symmetrically encrypts JSON or string into matrix-transposed and XORed data-cfg payload.
 * Used for testing, mock fixtures, and validation.
 * @param {object|string} data - Payload to encrypt.
 * @param {string} key - Encryption key.
 * @returns {string} Base64 encoded data-cfg string.
 */
function encryptMaTran(data, key) {
  const serialized = typeof data === 'string' ? data : JSON.stringify(data);
  const rawBytes = Buffer.from(serialized, 'utf8');
  const keyBytes = Buffer.from(key, 'utf8');

  const numCols = Math.max(2, Math.min(keyBytes.length, 32));
  const numRows = Math.ceil(rawBytes.length / numCols);
  const totalCells = numRows * numCols;

  // XOR mask row by row
  const xorBuf = Buffer.alloc(totalCells);
  for (let i = 0; i < totalCells; i++) {
    const byteVal = i < rawBytes.length ? rawBytes[i] : 0; // zero-padding
    xorBuf[i] = byteVal ^ keyBytes[i % keyBytes.length];
  }

  // Populate matrix row by row
  const matrix = Array.from({ length: numRows }, () => new Uint8Array(numCols));
  let idx = 0;
  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      matrix[r][c] = xorBuf[idx++];
    }
  }

  // Determine column permutation order based on key
  const colOrder = [];
  for (let c = 0; c < numCols; c++) {
    colOrder.push({ col: c, val: keyBytes[c % keyBytes.length] });
  }
  colOrder.sort((a, b) => a.val - b.val || a.col - b.col);
  const perm = colOrder.map(item => item.col);

  // Read column by column in permutation order
  const colMajorBuf = Buffer.alloc(totalCells);
  let destIdx = 0;
  for (let p = 0; p < numCols; p++) {
    const c = perm[p];
    for (let r = 0; r < numRows; r++) {
      colMajorBuf[destIdx++] = matrix[r][c];
    }
  }

  // Write 4-byte original length prefix + matrix payload
  const headerBuf = Buffer.alloc(4);
  headerBuf.writeUInt32BE(rawBytes.length, 0);

  return Buffer.concat([headerBuf, colMajorBuf]).toString('base64');
}

// ── 3. HLS AES-256-GCM Playlist Decryption ────────────────────────────────────

/**
 * Decrypts HLS Playlist payload encrypted with AES-256-GCM.
 * Specification:
 *   - Secret Key: "TriDuc-TuyetMat-KhongThePha-2026" (32 bytes)
 *   - IV: 12 bytes
 *   - Auth Tag: 16 bytes
 * @param {Buffer|string|object} payload - Encrypted payload (Buffer, Base64/Hex string, or structured object).
 * @param {string|Buffer} secretKey - 32-byte secret key (defaults to DEFAULT_AES_KEY).
 * @param {object} options - Optional configuration (e.g. tagPosition: 'prefix' | 'suffix').
 * @returns {string} Decrypted M3U8 playlist plain text string.
 */
function decryptHLSPlaylist(payload, secretKey = DEFAULT_AES_KEY, options = {}) {
  const keyBuf = typeof secretKey === 'string' ? Buffer.from(secretKey, 'utf8') : secretKey;
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== 32) {
    throw new Error(`Invalid secret key length: expected 32 bytes for AES-256, got ${keyBuf ? keyBuf.length : 0}`);
  }

  let iv;
  let authTag;
  let ciphertext;

  // Case 1: Structured Object with explicit components
  if (payload && typeof payload === 'object' && !Buffer.isBuffer(payload)) {
    const ivRaw = payload.iv || payload.cin;
    const tagRaw = payload.authTag || payload.tag || payload.mao;
    const dataRaw = payload.ciphertext || payload.data || payload.encrypted;

    if (!ivRaw || !tagRaw || !dataRaw) {
      throw new Error('Invalid encrypted object: missing iv, authTag, or ciphertext fields');
    }

    iv = Buffer.isBuffer(ivRaw) ? ivRaw : Buffer.from(ivRaw, /^[0-9a-fA-F]+$/.test(ivRaw) ? 'hex' : 'base64');
    authTag = Buffer.isBuffer(tagRaw) ? tagRaw : Buffer.from(tagRaw, /^[0-9a-fA-F]+$/.test(tagRaw) ? 'hex' : 'base64');
    ciphertext = Buffer.isBuffer(dataRaw) ? dataRaw : Buffer.from(dataRaw, /^[0-9a-fA-F]+$/.test(dataRaw) ? 'hex' : 'base64');
  } else {
    // Case 2: Buffer, Base64 or Hex string
    let rawBuf;
    if (Buffer.isBuffer(payload)) {
      rawBuf = payload;
    } else if (typeof payload === 'string') {
      const trimmed = payload.trim();
      if (/^[0-9a-fA-F]+$/.test(trimmed) && trimmed.length % 2 === 0) {
        rawBuf = Buffer.from(trimmed, 'hex');
      } else {
        rawBuf = Buffer.from(trimmed, 'base64');
      }
    } else {
      throw new Error('Unsupported payload format: must be Buffer, string or object');
    }

    if (rawBuf.length < 28) {
      throw new Error(`Payload buffer too short for AES-256-GCM: expected at least 28 bytes (12 IV + 16 Tag), got ${rawBuf.length}`);
    }

    // Try Layout A: [IV: 12] + [AuthTag: 16] + [Ciphertext: N] (Standard Prefix Tag)
    try {
      const testIv = rawBuf.subarray(0, 12);
      const testTag = rawBuf.subarray(12, 28);
      const testCipher = rawBuf.subarray(28);

      const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, testIv);
      decipher.setAuthTag(testTag);
      const decryptedBuf = Buffer.concat([
        decipher.update(testCipher),
        decipher.final()
      ]);
      return decryptedBuf.toString('utf8');
    } catch (_) {
      // Fall through to Layout B
    }

    // Try Layout B: [IV: 12] + [Ciphertext: N] + [AuthTag: 16] (Standard Suffix Tag / WebCrypto)
    try {
      const testIv = rawBuf.subarray(0, 12);
      const testCipher = rawBuf.subarray(12, rawBuf.length - 16);
      const testTag = rawBuf.subarray(rawBuf.length - 16);

      const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, testIv);
      decipher.setAuthTag(testTag);
      const decryptedBuf = Buffer.concat([
        decipher.update(testCipher),
        decipher.final()
      ]);
      return decryptedBuf.toString('utf8');
    } catch (errB) {
      throw new Error(`AES-256-GCM playlist decryption failed: authentication tag verification failed (${errB.message})`);
    }
  }

  // Validate components for Case 1
  if (iv.length !== 12) {
    throw new Error(`Invalid IV length for AES-GCM: expected 12 bytes, got ${iv.length}`);
  }
  if (authTag.length !== 16) {
    throw new Error(`Invalid AuthTag length for AES-GCM: expected 16 bytes, got ${authTag.length}`);
  }

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuf, iv);
    decipher.setAuthTag(authTag);
    const decryptedBuf = Buffer.concat([
      decipher.update(ciphertext),
      decipher.final()
    ]);
    return decryptedBuf.toString('utf8');
  } catch (err) {
    throw new Error(`AES-256-GCM playlist decryption failed: ${err.message}`);
  }
}

/**
 * Encrypts an M3U8 playlist plain text string using AES-256-GCM.
 * Generates secure 12-byte IV and 16-byte authentication tag.
 * @param {string} playlistText - M3U8 playlist content.
 * @param {string|Buffer} secretKey - 32-byte secret key (defaults to DEFAULT_AES_KEY).
 * @param {object} options - Optional format configuration { tagPosition: 'prefix'|'suffix', asObject: boolean }.
 * @returns {Buffer|object} Packed buffer or structured object.
 */
function encryptHLSPlaylist(playlistText, secretKey = DEFAULT_AES_KEY, options = {}) {
  const keyBuf = typeof secretKey === 'string' ? Buffer.from(secretKey, 'utf8') : secretKey;
  if (!Buffer.isBuffer(keyBuf) || keyBuf.length !== 32) {
    throw new Error(`Invalid secret key length: expected 32 bytes, got ${keyBuf ? keyBuf.length : 0}`);
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyBuf, iv);
  const ciphertext = Buffer.concat([
    cipher.update(playlistText, 'utf8'),
    cipher.final()
  ]);
  const authTag = cipher.getAuthTag();

  if (options.asObject) {
    return {
      iv: iv.toString('hex'),
      authTag: authTag.toString('hex'),
      ciphertext: ciphertext.toString('hex')
    };
  }

  if (options.tagPosition === 'suffix') {
    return Buffer.concat([iv, ciphertext, authTag]);
  }

  // Default layout: [IV: 12] + [AuthTag: 16] + [Ciphertext: N]
  return Buffer.concat([iv, authTag, ciphertext]);
}

// ── 4. MIME Type Transformation & Segment Remapping ───────────────────────────

/**
 * Transforms HTTP Content-Type header from disguised format (application/pdf)
 * to valid HLS playlist MIME type (application/vnd.apple.mpegurl).
 * @param {string|object} contentTypeOrHeaders - Content-Type header string or headers object.
 * @returns {string} Normalized HLS MIME type.
 */
function transformMimeType(contentTypeOrHeaders) {
  let ct = '';
  if (typeof contentTypeOrHeaders === 'string') {
    ct = contentTypeOrHeaders;
  } else if (contentTypeOrHeaders && typeof contentTypeOrHeaders === 'object') {
    ct = contentTypeOrHeaders['content-type'] || contentTypeOrHeaders['Content-Type'] || '';
  }

  ct = ct.toLowerCase().trim();

  if (
    ct.includes('application/pdf') ||
    ct.includes('application/octet-stream') ||
    ct.includes('binary/octet-stream') ||
    ct === ''
  ) {
    return HLS_MIME_TYPE;
  }

  if (ct.includes('mpegurl') || ct.includes('m3u8')) {
    return HLS_MIME_TYPE;
  }

  return HLS_MIME_TYPE;
}

/**
 * Rewrites M3U8 playlist segments:
 *   - Converts disguised .png segment extensions to valid MPEG-TS (.ts)
 *   - Optionally routes segment URLs through a reverse proxy endpoint
 *   - Resolves relative URLs to absolute URLs using baseUrl
 *   - Preserves all HLS tags (#EXTINF, #EXT-X-VERSION, #EXT-X-BYTERANGE, etc.)
 * @param {string} m3u8Content - Raw or decrypted M3U8 playlist content.
 * @param {object} options - Configuration options:
 *   - proxyBaseUrl: string (e.g. '/api/proxy/ts')
 *   - baseUrl: string (Base URL to resolve relative segment paths)
 *   - forceTsExtension: boolean (Default true, changes .png to .ts)
 * @returns {string} Transformed M3U8 playlist content.
 */
function rewriteM3U8Segments(m3u8Content, options = {}) {
  if (typeof m3u8Content !== 'string') {
    throw new Error('Invalid m3u8Content: must be a string');
  }

  const { proxyBaseUrl = null, baseUrl = null, forceTsExtension = true } = options;
  const lines = m3u8Content.split(/\r?\n/);
  const transformedLines = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Preserve empty lines
    if (!trimmed) {
      transformedLines.push(line);
      continue;
    }

    // Handle HLS tag directives (#EXT...)
    if (trimmed.startsWith('#')) {
      // Check for init maps e.g. #EXT-X-MAP:URI="init.png"
      if (trimmed.startsWith('#EXT-X-MAP:')) {
        let rewrittenMap = trimmed;
        if (forceTsExtension) {
          rewrittenMap = rewrittenMap.replace(/\.png(["'?])/gi, '.mp4$1');
        }
        transformedLines.push(rewrittenMap);
      } else {
        transformedLines.push(line);
      }
      continue;
    }

    // This is a media segment URL line
    let segmentUrl = trimmed;

    // 1. Resolve relative URLs if baseUrl is provided
    if (baseUrl && !/^https?:\/\//i.test(segmentUrl)) {
      try {
        segmentUrl = new URL(segmentUrl, baseUrl).toString();
      } catch (_) {
        // Fallback to simple concatenation
        segmentUrl = `${baseUrl.replace(/\/+$/, '')}/${segmentUrl.replace(/^\/+/, '')}`;
      }
    }

    // 2. Remap .png extension to .ts (preserving query strings and fragments)
    if (forceTsExtension) {
      // Match .png at the end or right before query parameters (?) or hash (#)
      segmentUrl = segmentUrl.replace(/\.png([?#]|$)/i, '.ts$1');
    }

    // 3. Route through proxy if proxyBaseUrl is provided
    if (proxyBaseUrl) {
      const sep = proxyBaseUrl.includes('?') ? '&' : '?';
      segmentUrl = `${proxyBaseUrl}${sep}url=${encodeURIComponent(segmentUrl)}&ext=.ts`;
    }

    transformedLines.push(segmentUrl);
  }

  return transformedLines.join('\n');
}

/**
 * Resolves appropriate MIME type for video segments.
 * Ensures player reads .ts segments as video/mp2t.
 * @param {string} urlOrPath - Path or URL of segment.
 * @returns {string} 'video/mp2t'
 */
function resolveSegmentMimeType(urlOrPath) {
  return TS_MIME_TYPE;
}

/**
 * Generates production-ready HTTP response headers for serving HLS playlists.
 * @param {object} customHeaders - Optional additional headers.
 * @returns {object} Standardized response headers.
 */
function getStreamHeaders(customHeaders = {}) {
  return {
    'Content-Type': `${HLS_MIME_TYPE}; charset=utf-8`,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Origin, Accept, X-Requested-With',
    'Cache-Control': 'no-cache, no-store, must-revalidate',
    'Pragma': 'no-cache',
    'Expires': '0',
    ...customHeaders
  };
}

/**
 * Generates production-ready HTTP response headers for serving MPEG-TS video segments.
 * @param {object} customHeaders - Optional additional headers.
 * @returns {object} Standardized response headers.
 */
function getSegmentHeaders(customHeaders = {}) {
  return {
    'Content-Type': TS_MIME_TYPE,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
    'Access-Control-Allow-Headers': 'Range, Origin, Accept, X-Requested-With',
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=31536000, immutable',
    ...customHeaders
  };
}

// ── 5. End-to-End Stream Pipeline Processor ───────────────────────────────────

/**
 * Orchestrates complete pipeline from raw HTML to decrypted & remapped HLS playlist:
 *   1. Extracts DOM config (#_v_wrap_8x) and metadata (google-site-verification)
 *   2. Derives cryptographic key from reversed meta string
 *   3. Decrypts matrix payload (decryptMaTran / Wasm) to obtain stream info
 *   4. Decrypts AES-256-GCM encrypted playlist if payload is encrypted
 *   5. Rewrites .png segments to .ts and applies correct MIME types
 * @param {object} params
 *   - html: string (Watch page HTML)
 *   - secretKey: string (Optional, default: DEFAULT_AES_KEY)
 *   - proxyBaseUrl: string (Optional proxy URL for segments)
 *   - baseUrl: string (Optional base URL for relative paths)
 * @returns {Promise<object>} Resolved stream metadata with plain M3U8 playlist.
 */
async function processRophimStreamPipeline({ html, secretKey = DEFAULT_AES_KEY, proxyBaseUrl = null, baseUrl = null }) {
  // Step 1: DOM & Meta Extraction
  const { dataCfg, metaContent, derivedKey } = extractRophimConfig(html);

  // Step 2: Matrix / Wasm Decryption
  let streamConfig;
  try {
    streamConfig = decryptMaTran(dataCfg, derivedKey);
  } catch (matrixErr) {
    // Attempt Wasm fallback
    streamConfig = await decryptWithWasm(null, dataCfg, derivedKey);
  }

  // Normalize stream configuration
  const playlistPayload = streamConfig.playlist || streamConfig.stream || streamConfig.url || streamConfig;

  let plainPlaylist = '';
  if (typeof playlistPayload === 'string' && playlistPayload.includes('#EXTM3U')) {
    // Already plain M3U8
    plainPlaylist = playlistPayload;
  } else {
    // Encrypted HLS payload: decrypt with AES-256-GCM
    plainPlaylist = decryptHLSPlaylist(playlistPayload, secretKey);
  }

  // Step 3: Segment Remapping (.png -> .ts)
  const transformedPlaylist = rewriteM3U8Segments(plainPlaylist, {
    proxyBaseUrl,
    baseUrl: baseUrl || (streamConfig.baseUrl || null),
    forceTsExtension: true
  });

  return {
    metaContent,
    derivedKey,
    streamConfig,
    headers: getStreamHeaders(),
    playlist: transformedPlaylist
  };
}

// ── Module Exports ────────────────────────────────────────────────────────────
module.exports = {
  // Security Constants
  DEFAULT_AES_KEY,
  HLS_MIME_TYPE,
  TS_MIME_TYPE,
  DISGUISED_MIME_TYPE,

  // 1. DOM & Metadata Parsing
  extractRophimConfig,
  deriveKeyFromMeta,

  // 2. Matrix & WebAssembly Decryption
  buildEmbeddedWasm,
  decryptWithWasm,
  decryptMaTran,
  encryptMaTran,

  // 3. HLS Playlist AES-256-GCM Decryption
  decryptHLSPlaylist,
  encryptHLSPlaylist,

  // 4. MIME & Segment Rewriting
  transformMimeType,
  rewriteM3U8Segments,
  resolveSegmentMimeType,
  getStreamHeaders,
  getSegmentHeaders,

  // 5. Complete Pipeline
  processRophimStreamPipeline
};
