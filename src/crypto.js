'use strict';

const crypto = require('crypto');

/**
 * Khóa giải mã bí mật AES-GCM 256-bit được nhúng trong WebAssembly của RoPhim.
 */
const DEFAULT_AES_KEY = 'TriDuc-TuyetMat-KhongThePha-2026';

/**
 * Lớp 2: Giải mã cấu hình Ma trận `data-cfg` từ trang embed.
 * Thuật toán XOR Hexadecimal tương đương hàm decryptMaTran trong decrypt.wasm.
 *
 * @param {string} hexStr - Chuỗi hexadecimal từ thuộc tính data-cfg
 * @param {string} keyStr - Khóa trích xuất từ meta google-site-verification (đã đảo ngược)
 * @returns {string} Chuỗi JSON thô chứa cấu hình phim và master M3U8 link
 */
function hexXorDecrypt(hexStr, keyStr) {
  if (!hexStr || !keyStr) return '';
  let res = '';
  for (let i = 0; i < hexStr.length; i += 2) {
    const byteVal = parseInt(hexStr.substr(i, 2), 16);
    const keyChar = keyStr.charCodeAt(Math.floor(i / 2) % keyStr.length);
    res += String.fromCharCode(byteVal ^ keyChar);
  }
  return res;
}

/**
 * Lớp 3: Giải mã Playlist M3U8 (Master & Variants) bị mã hóa AES-256-GCM.
 * Định dạng file M3U8 bị mã hóa:
 *   #EXTM3U
 *   #ENC-AESGCM;iv={ivHex} (12 bytes hex)
 *   #EXT-X-B65:0-{lineCount}
 *   {base64 ciphertext lines... Auth tag 16 bytes ở cuối}
 *
 * @param {string} rawM3u8 - Nội dung file M3U8 thô nhận từ CDN
 * @param {string} [keyStr=DEFAULT_AES_KEY] - Khóa AES 32 bytes (256 bits)
 * @returns {string} Playlist M3U8 chuẩn sau khi giải mã
 */
function decryptAesGcmM3u8(rawM3u8, keyStr = DEFAULT_AES_KEY) {
  if (!rawM3u8 || typeof rawM3u8 !== 'string') {
    throw new Error('Dữ liệu M3U8 đầu vào không hợp lệ');
  }

  // Nếu file không bị mã hóa (đã là M3U8 chuẩn)
  if (!rawM3u8.includes('#ENC-AESGCM;iv=')) {
    return rawM3u8;
  }

  const lines = rawM3u8.split(/\r?\n/);
  let ivHex = '';
  const b64Parts = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#ENC-AESGCM;iv=')) {
      ivHex = line.replace('#ENC-AESGCM;iv=', '').trim();
    } else if (!line.startsWith('#')) {
      b64Parts.push(line);
    }
  }

  if (!ivHex || ivHex.length !== 24) {
    throw new Error(`IV AES-GCM không hợp lệ (yêu cầu 12 bytes hex = 24 ký tự): "${ivHex}"`);
  }

  if (b64Parts.length === 0) {
    throw new Error('Không tìm thấy dữ liệu ciphertext Base64 trong M3U8');
  }

  const key = Buffer.from(keyStr, 'utf-8');
  if (key.length !== 32) {
    throw new Error(`Độ dài khóa AES-256 phải là 32 bytes (nhận ${key.length} bytes)`);
  }

  const iv = Buffer.from(ivHex, 'hex');
  const cipherBuffer = Buffer.from(b64Parts.join(''), 'base64');

  if (cipherBuffer.length < 16) {
    throw new Error('Dữ liệu ciphertext quá ngắn, thiếu Authentication Tag');
  }

  // Trong định dạng Web Crypto API / RoPhim, 16 bytes cuối cùng là GCM Auth Tag
  const authTag = cipherBuffer.subarray(cipherBuffer.length - 16);
  const ciphertext = cipherBuffer.subarray(0, cipherBuffer.length - 16);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(ciphertext, null, 'utf-8');
  decrypted += decipher.final('utf-8');

  return decrypted;
}

/**
 * Kiểm tra xem Buffer có chứa chữ ký file ảnh PNG hay không.
 * PNG Magic Bytes: 89 50 4E 47 0D 0A 1A 0A
 *
 * @param {Buffer} buffer
 * @returns {boolean}
 */
function isPngHeader(buffer) {
  if (!buffer || buffer.length < 4) return false;
  return (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 && // P
    buffer[2] === 0x4e && // N
    buffer[3] === 0x47    // G
  );
}

/**
 * Lớp 4: Cắt bỏ 70 bytes Header PNG giả mạo để khôi phục Stream MPEG-TS nguyên bản.
 * Cấu trúc ngụy trang của RoPhim:
 * - Bytes 0..69 (70 bytes): Cấu trúc ảnh PNG 1x1 hợp lệ (Signature + IHDR + IDAT + IEND + CRC)
 *   Kết thúc bằng: 49 45 4E 44 AE 42 60 82 (IEND chunk)
 * - Byte 70 trở đi (offset 0x46): Sync byte 0x47 của MPEG-TS packet
 *
 * @param {Buffer} buffer - Dữ liệu chunk tải về từ CDN
 * @returns {Buffer} Dữ liệu MPEG-TS đã loại bỏ vỏ bọc ảnh
 */
function stripPngHeader(buffer) {
  if (!buffer || buffer.length < 70) return buffer;

  // Nếu đã là MPEG-TS hợp lệ (bắt đầu bằng Sync Byte 0x47)
  if (buffer[0] === 0x47) {
    return buffer;
  }

  // Kiểm tra nếu có PNG Header
  if (isPngHeader(buffer)) {
    // 1. Fast Path: Byte thứ 70 chính là 0x47 (chuẩn 100% video chunk của RoPhim)
    if (buffer.length > 70 && buffer[70] === 0x47) {
      return buffer.subarray(70);
    }

    // 2. Tìm kiếm chunk IEND (49 45 4E 44) + 4 bytes CRC
    const iendPattern = Buffer.from([0x49, 0x45, 0x4e, 0x44]);
    const iendIdx = buffer.indexOf(iendPattern);
    if (iendIdx !== -1) {
      const tsOffset = iendIdx + 4 + 4; // IEND(4) + CRC(4)
      if (buffer.length > tsOffset && buffer[tsOffset] === 0x47) {
        return buffer.subarray(tsOffset);
      }
    }

    // 3. Fallback: Quét tìm sync byte 0x47 có chu kỳ packet 188 bytes
    const maxScan = Math.min(buffer.length - 188, 512);
    for (let offset = 8; offset < maxScan; offset++) {
      if (buffer[offset] === 0x47 && buffer[offset + 188] === 0x47) {
        return buffer.subarray(offset);
      }
    }
  }

  return buffer;
}

/**
 * Lớp 5: Giải mã file phụ đề WebVTT bị mã hóa AES-256-GCM (WEBVTT-ENC).
 * Định dạng:
 *   WEBVTT-ENC
 *   {ivHex} (12 bytes hex = 24 ký tự)
 *   {base64 ciphertext lines... Auth tag 16 bytes ở cuối}
 *
 * @param {string} rawVtt - Nội dung file WebVTT bị mã hóa
 * @param {string} [keyStr=DEFAULT_AES_KEY] - Khóa AES 32 bytes (256 bits)
 * @returns {string} File WebVTT chuẩn UTF-8
 */
function decryptWebVttEnc(rawVtt, keyStr = DEFAULT_AES_KEY) {
  if (!rawVtt || typeof rawVtt !== 'string') return '';
  if (!rawVtt.includes('WEBVTT-ENC')) {
    return rawVtt;
  }

  const lines = rawVtt.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const encIdx = lines.findIndex(l => l.startsWith('WEBVTT-ENC'));
  if (encIdx === -1 || encIdx + 2 >= lines.length) return rawVtt;

  const ivHex = lines[encIdx + 1];
  const b64 = lines.slice(encIdx + 2).join('');
  if (!ivHex || ivHex.length !== 24) return rawVtt;

  try {
    const key = Buffer.from(keyStr, 'utf-8');
    const iv = Buffer.from(ivHex, 'hex');
    const cipherBuffer = Buffer.from(b64, 'base64');
    if (cipherBuffer.length < 16) return rawVtt;

    const authTag = cipherBuffer.subarray(cipherBuffer.length - 16);
    const ciphertext = cipherBuffer.subarray(0, cipherBuffer.length - 16);

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(ciphertext, null, 'utf-8');
    decrypted += decipher.final('utf-8');
    return decrypted;
  } catch (err) {
    console.error('[decryptWebVttEnc Error]:', err.message);
    return rawVtt;
  }
}

/**
 * Bảng ánh xạ hoán vị ký tự font phụ đề tiếng Việt (RoPhim Anti-Leech Custom WOFF2 Font).
 * Được trích xuất chính xác 100% từ font bí mật 'Netflix Sans Secret' nhúng trong /style.js của RoPhim.
 */
const VIETNAMESE_FONT_MAP = {
  "A": "k", "B": "ỹ", "C": "c", "D": "â", "E": "A", "F": "è", "G": "D", "H": "ỗ", "I": "v", "J": "O",
  "K": "í", "L": "u", "M": "ă", "N": "x", "O": "ẵ", "P": "õ", "Q": "ử", "R": "N", "S": "ổ", "T": "b",
  "U": "ả", "V": "r", "W": "ự", "X": "ũ", "Y": "R", "Z": "ỷ", "a": "Q", "b": "W", "c": "h", "d": "i",
  "e": "Y", "f": "ọ", "g": "M", "h": "ỏ", "i": "ợ", "j": "f", "k": "ề", "l": "ủ", "m": "ấ", "n": "P",
  "o": "n", "p": "ê", "q": "G", "r": "ú", "s": "ậ", "t": "T", "u": "t", "v": "ộ", "w": "j", "x": "ẻ",
  "y": "ụ", "z": "ã", " ": " ", "­": "-", "Ð": "Đ", "à": "ị", "á": "g", "â": "ò", "ã": "ơ", "è": "ữ",
  "é": "đ", "ê": "ầ", "ì": "Đ", "í": "ằ", "ò": "e", "ó": "L", "ô": "ẳ", "õ": "ì", "ù": "S", "ú": "y",
  "ý": "ư", "ă": "ô", "Đ": "C", "đ": "X", "ĩ": "ẽ", "ũ": "ó", "Ɖ": "Đ", "ơ": "ể", "ư": "K", "ə": "ǝ",
  "ɡ": "g", "ˉ": "¯", "ˊ": "´", "ˋ": "`", ";": ";", "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H",
  "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Υ": "Y", "Χ": "X", "Ω": "Ω",
  "Ϊ": "Ï", "Ϋ": "Ÿ", "α": "ɑ", "ε": "ɛ", "ι": "ɩ", "μ": "µ", "Ѐ": "È", "Ё": "Ë", "Ѕ": "S", "І": "I",
  "Ї": "Ï", "Ј": "J", "А": "A", "Г": "Γ", "Е": "E", "М": "M", "Н": "H", "О": "O", "П": "Π", "Р": "P",
  "С": "C", "Т": "T", "Ф": "Φ", "Х": "X", "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y",
  "х": "x", "ѐ": "è", "ё": "ë", "ѕ": "s", "і": "i", "ї": "ï", "ј": "j", "Ү": "Y", "һ": "h", "Ӏ": "I",
  "ӏ": "l", "Ӕ": "Æ", "ӕ": "æ", "Ә": "Ə", "ә": "ǝ", "Ө": "Ɵ", "ө": "ɵ", "ӯ": "ȳ", "ạ": "ĩ", "ả": "m",
  "ấ": "ở", "ầ": "U", "ẩ": "s", "ẫ": "ỵ", "ậ": "é", "ắ": "ễ", "ằ": "B", "ẳ": "ắ", "ẵ": "a", "ặ": "I",
  "ẹ": "ứ", "ẻ": "H", "ẽ": "z", "ế": "ẫ", "ề": "E", "ể": "ỡ", "ễ": "à", "ệ": "F", "ỉ": "ệ", "ị": "V",
  "ọ": "ố", "ỏ": "ỳ", "ố": "Z", "ồ": "d", "ổ": "ế", "ỗ": "q", "ộ": "ẩ", "ớ": "ừ", "ờ": "ù", "ở": "ờ",
  "ỡ": "l", "ợ": "p", "ụ": "ý", "ủ": "w", "ứ": "ặ", "ừ": "ồ", "ử": "ớ", "ữ": "o", "ự": "ạ", "ỳ": "ỉ",
  "ỵ": "ẹ", "ỷ": "á", "ỹ": "J", " ": " ", " ": " ", " ": " ", " ": " ", " ": " ", " ": " ", " ": " ",
  " ": " ", " ": " ", " ": " ", " ": " ", "​": " ", "‐": "-", "‑": "-", "―": "—", "’": "ʼ", "․": ".",
  "ꞌ": "Ꞌ", "﻿": " "
};

const OBFUSCATION_REGEX = /[\u200B-\u200D\uFEFF\u2060]|(?:uV|Cc|Ac|tc|oá|ìớ|ợcâ|udỉ|ỡpo)/;

/**
 * Lớp 6: Giải mã phụ đề tiếng Việt bị xáo trộn mã font (RoPhim Anti-Leech Font Obfuscation).
 * Duyệt qua từng dòng WebVTT, bảo toàn 100% timestamp và metadata, bảo toàn thẻ HTML,
 * chuyển đổi toàn bộ nội dung thoại sang tiếng Việt chuẩn UTF-8 có dấu hoàn hảo.
 *
 * @param {string} vttText - Nội dung WebVTT thô
 * @returns {string} WebVTT chuẩn UTF-8 có dấu
 */
function decodeVietnameseSubtitles(vttText) {
  if (!vttText || typeof vttText !== 'string') return '';

  // Kiểm tra nhanh: nếu không có dấu hiệu hoán vị thì giữ nguyên
  if (!OBFUSCATION_REGEX.test(vttText)) {
    return vttText;
  }

  // Loại bỏ các ký tự tàng hình / zero-width chèn làm nhiễu
  const clean = vttText.replace(/[\u200B-\u200D\uFEFF\u2060]/g, '');
  const lines = clean.split(/\r?\n/);
  const out = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    // Giữ nguyên header WebVTT, NOTE, timestamp cue, và dòng trống
    if (!trimmed || trimmed.startsWith('WEBVTT') || trimmed.startsWith('NOTE') || line.includes('-->')) {
      out.push(line);
      continue;
    }

    // Giải mã chữ trong cue nhưng bảo toàn các thẻ HTML định dạng (<i>, <b>, <c>, v.v.)
    const decodedLine = line.replace(/(<[^>]+>)|([^<]+)/g, (match, tag, text) => {
      if (tag) return tag;
      if (!text) return '';
      let res = '';
      for (let j = 0; j < text.length; j++) {
        const char = text[j];
        res += VIETNAMESE_FONT_MAP[char] || char;
      }
      return res;
    });

    out.push(decodedLine);
  }

  return out.join('\n');
}

const rophimCrypto = require('./rophim_crypto');

module.exports = {
  ...rophimCrypto,
  DEFAULT_AES_KEY,
  VIETNAMESE_FONT_MAP,
  decodeVietnameseSubtitles,
  hexXorDecrypt,
  decryptAesGcmM3u8,
  decryptWebVttEnc,
  stripPngHeader,
  isPngHeader
};
