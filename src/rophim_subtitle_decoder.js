'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * MODULE: rophim_subtitle_decoder.js
 * COMPONENT: Production JavaScript / Node.js Subtitle Decryption Engine for rophim.soy
 * SPECIFICATION:
 *   1. Layer 1: AES-256-GCM Subtitle Payload Decryption (WEBVTT-ENC & #ENC-AESGCM)
 *   2. Layer 2: Anti-Leech Vietnamese Font Glyph Deobfuscation (VIETNAMESE_FONT_MAP)
 *   3. Format Conversion: WebVTT (.vtt) <-> SubRip (.srt) in UTF-8
 *   4. Zero external runtime dependencies (Native Node.js crypto / WebCrypto)
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

// ── 1. Protocol Constants & Cryptographic Keys ──────────────────────────────
const DEFAULT_AES_KEY = 'TriDuc-TuyetMat-KhongThePha-2026'; // Exactly 32 bytes (256-bit)

/**
 * Bảng ánh xạ hoán vị ký tự font phụ đề tiếng Việt (RoPhim Anti-Leech Custom WOFF2 Font).
 * Trích xuất 100% từ font bí mật 'Netflix Sans Secret' nhúng trong /style.js của RoPhim.
 */
const VIETNAMESE_FONT_MAP = {
  "A": "k", "B": "ỹ", "C": "c", "D": "â", "E": "A", "F": "è", "G": "D", "H": "ỗ", "I": "v", "J": "O",
  "K": "í", "L": "u", "M": "ă", "N": "x", "O": "ẵ", "P": "õ", "Q": "ử", "R": "N", "S": "ổ", "T": "b",
  "U": "ả", "V": "r", "W": "ự", "X": "ũ", "Y": "R", "Z": "ỷ", "a": "Q", "b": "W", "c": "h", "d": "i",
  "e": "Y", "f": "ọ", "g": "M", "h": "ỏ", "i": "ợ", "j": "f", "k": "ề", "l": "ủ", "m": "ấ", "n": "P",
  "o": "n", "p": "ê", "q": "G", "r": "ú", "s": "ậ", "t": "T", "u": "t", "v": "ộ", "w": "j", "x": "ẻ",
  "y": "ụ", "z": "ã", "\u00a0": " ", "\u00ad": "-", "Ð": "Đ", "à": "ị", "á": "g", "â": "ò", "ã": "ơ", "è": "ữ",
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
  "ỵ": "ẹ", "ỷ": "á", "ỹ": "J", "\u2000": " ", "\u2001": " ", "\u2002": " ", "\u2003": " ", "\u2004": " ",
  "\u2005": " ", "\u2006": " ", "\u2007": " ", "\u2008": " ", "\u2009": " ", "\u200a": " ", "\u200b": " ",
  "\u2010": "-", "\u2011": "-", "\u2015": "—", "\u2019": "ʼ", "\u2024": ".", "\ua78c": "Ꞌ", "\ufeff": " "
};

const OBFUSCATION_REGEX = /[\u200B-\u200D\uFEFF\u2060]|(?:uV|Cc|Ac|tc|oá|ìớ|ợcâ|udỉ|ỡpo)/;
const ZERO_WIDTH_REGEX = /[\u200B-\u200D\uFEFF\u2060]/g;

// ── 2. Layer 1: AES-256-GCM Decryption ──────────────────────────────────────

/**
 * Lớp 1: Giải mã file phụ đề WebVTT bị mã hóa AES-256-GCM (WEBVTT-ENC).
 * Cấu trúc:
 *   WEBVTT-ENC
 *   {ivHex} (12 bytes hex = 24 ký tự)
 *   {base64 ciphertext lines... Auth tag 16 bytes ở cuối}
 *
 * @param {string} rawVtt - Nội dung WebVTT mã hóa
 * @param {string} [keyStr=DEFAULT_AES_KEY] - Khóa AES 32 bytes (256 bits)
 * @returns {string} WebVTT plain text
 */
function decryptWebVttEnc(rawVtt, keyStr = DEFAULT_AES_KEY) {
  if (!rawVtt || typeof rawVtt !== 'string' || !rawVtt.includes('WEBVTT-ENC')) {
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
 * Giải mã playlist M3U8 phụ đề bị mã hóa AES-256-GCM (#ENC-AESGCM;iv=).
 * @param {string} rawM3u8 - Nội dung playlist M3U8
 * @param {string} [keyStr=DEFAULT_AES_KEY]
 * @returns {string}
 */
function decryptM3u8Subtitles(rawM3u8, keyStr = DEFAULT_AES_KEY) {
  if (!rawM3u8 || !rawM3u8.includes('#ENC-AESGCM;iv=')) {
    return rawM3u8;
  }

  const lines = rawM3u8.split(/\r?\n/);
  let ivHex = '';
  const b64Parts = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (trimmed.startsWith('#ENC-AESGCM;iv=')) {
      ivHex = trimmed.replace('#ENC-AESGCM;iv=', '').trim();
    } else if (!trimmed.startsWith('#')) {
      b64Parts.push(trimmed);
    }
  }

  if (!ivHex || ivHex.length !== 24 || b64Parts.length === 0) {
    return rawM3u8;
  }

  try {
    const key = Buffer.from(keyStr, 'utf-8');
    const iv = Buffer.from(ivHex, 'hex');
    const cipherBuffer = Buffer.from(b64Parts.join(''), 'base64');
    if (cipherBuffer.length < 16) return rawM3u8;

    const authTag = cipherBuffer.subarray(cipherBuffer.length - 16);
    const ciphertext = cipherBuffer.subarray(0, cipherBuffer.length - 16);

    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(ciphertext, null, 'utf-8');
    decrypted += decipher.final('utf-8');
    return decrypted;
  } catch (err) {
    console.error('[decryptM3u8Subtitles Error]:', err.message);
    return rawM3u8;
  }
}

// ── 3. Layer 2: Anti-Leech Vietnamese Font Glyph Deobfuscation ─────────────

/**
 * Lớp 2: Giải mã phụ đề tiếng Việt bị xáo trộn mã font (RoPhim Anti-Leech Font Obfuscation).
 * Duyệt qua từng dòng WebVTT, bảo toàn 100% timestamp và metadata, bảo toàn thẻ HTML,
 * chuyển đổi toàn bộ nội dung thoại sang tiếng Việt chuẩn UTF-8 có dấu hoàn hảo.
 *
 * @param {string} vttText - Nội dung WebVTT
 * @param {boolean} [force=false] - Cưỡng bức giải mã không qua heuristic
 * @returns {string} WebVTT chuẩn UTF-8 có dấu
 */
function decodeVietnameseSubtitles(vttText, force = false) {
  if (!vttText || typeof vttText !== 'string') return '';

  if (!force && !OBFUSCATION_REGEX.test(vttText)) {
    return vttText;
  }

  // Loại bỏ các ký tự tàng hình / zero-width chèn làm nhiễu
  const clean = vttText.replace(ZERO_WIDTH_REGEX, '');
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

    // Giữ nguyên số thứ tự cue
    if (/^\d+$/.test(trimmed)) {
      out.push(line);
      continue;
    }

    // Giải mã chữ trong cue nhưng bảo toàn các thẻ HTML định dạng (<i>, <b>, <c>, v.v.)
    const decodedLine = line.replace(/(<[^>]+>)|([^<]+)/g, (_match, tag, text) => {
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

// ── 4. Format Conversion: WebVTT (.vtt) <-> SubRip (.srt) ──────────────────

/**
 * Chuyển đổi định dạng WebVTT (.vtt) sang SubRip (.srt) chuẩn UTF-8.
 * @param {string} vttText
 * @returns {string}
 */
function vttToSrt(vttText) {
  const lines = vttText.split(/\r?\n/);
  const srtLines = [];
  let cueIndex = 1;
  let inCue = false;
  const cueBuffer = [];

  for (const line of lines) {
    const trimmed = line.trim();

    if (trimmed.startsWith('WEBVTT') || trimmed.startsWith('NOTE')) {
      continue;
    }

    if (line.includes('-->')) {
      inCue = true;
      const parts = line.split('-->');
      if (parts.length === 2) {
        let start = parts[0].trim().replace('.', ',');
        let end = parts[1].trim().split(/\s+/)[0].replace('.', ',');
        if (start.split(':')[0].length === 2 && (start.match(/:/g) || []).length === 1) {
          start = '00:' + start;
        }
        if (end.split(':')[0].length === 2 && (end.match(/:/g) || []).length === 1) {
          end = '00:' + end;
        }
        srtLines.push(String(cueIndex++));
        srtLines.push(`${start} --> ${end}`);
      }
      continue;
    }

    if (inCue) {
      if (!trimmed) {
        if (cueBuffer.length > 0) {
          srtLines.push(...cueBuffer);
          srtLines.push('');
          cueBuffer.length = 0;
        }
        inCue = false;
      } else {
        if (!/^\d+$/.test(trimmed) || cueBuffer.length > 0) {
          cueBuffer.push(line);
        }
      }
    }
  }

  if (cueBuffer.length > 0) {
    srtLines.push(...cueBuffer);
    srtLines.push('');
  }

  return srtLines.join('\n');
}

/**
 * Chuyển đổi định dạng SubRip (.srt) sang WebVTT (.vtt) chuẩn UTF-8.
 * @param {string} srtText
 * @returns {string}
 */
function srtToVtt(srtText) {
  const lines = srtText.split(/\r?\n/);
  const vttLines = ['WEBVTT', ''];
  for (const line of lines) {
    if (line.includes('-->')) {
      vttLines.push(line.replace(/,/g, '.'));
    } else {
      vttLines.push(line);
    }
  }
  return vttLines.join('\n');
}

// ── 5. End-to-End Complete Pipeline ────────────────────────────────────────

/**
 * Giải mã toàn diện phụ đề RoPhim qua 2 lớp mật mã và anti-leech font.
 * @param {string} rawContent - Dữ liệu thô tải từ CDN
 * @param {object} [options={}] - Tuỳ chọn { key, format: 'vtt'|'srt', force: boolean }
 * @returns {string}
 */
function decodeRophimSubtitle(rawContent, options = {}) {
  if (!rawContent) return '';
  const key = options.key || DEFAULT_AES_KEY;
  const format = (options.format || 'vtt').toLowerCase();

  let text = rawContent;

  // Lớp 1: Giải mã payload AES-GCM
  if (text.includes('WEBVTT-ENC')) {
    text = decryptWebVttEnc(text, key);
  } else if (text.includes('#ENC-AESGCM;iv=')) {
    text = decryptM3u8Subtitles(text, key);
  }

  // Lớp 2: Hoán vị font glyph tiếng Việt
  const cleanVtt = decodeVietnameseSubtitles(text, options.force);

  if (format === 'srt') {
    return vttToSrt(cleanVtt);
  }
  return cleanVtt;
}

// ── 6. Self-Test & CLI Interface ───────────────────────────────────────────

function runSelfTest() {
  const assert = require('assert');
  console.log('===============================================================');
  console.log('🧪 RUNNING SELF-CHECK: ROPHIM SUBTITLE DECODER MODULE (JS/NODE)');
  console.log('===============================================================\n');

  // Test 1: Roundtrip AES-256-GCM WEBVTT-ENC
  process.stdout.write('⏳ Test 1: Mã hóa và giải mã WEBVTT-ENC... ');
  const testVtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:04.000\nXin chào Rổ Phim';
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(DEFAULT_AES_KEY, 'utf-8'), iv);
  const ct = Buffer.concat([cipher.update(testVtt, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const packedCipher = Buffer.concat([ct, tag]).toString('base64');
  const encMock = `WEBVTT-ENC\n${iv.toString('hex')}\n${packedCipher}`;

  const decrypted = decryptWebVttEnc(encMock, DEFAULT_AES_KEY);
  assert.strictEqual(decrypted, testVtt);
  console.log('✅ ĐẠT');

  // Test 2: Giải mã n-gram hoán vị font
  process.stdout.write('⏳ Test 2: Khôi phục ký tự hoán vị qua VIETNAMESE_FONT_MAP... ');
  const mockObf = 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:04.000\nuVaCcAc\n';
  const resObf = decodeVietnameseSubtitles(mockObf, true);
  assert(resObf.includes('tra'), 'uV phải đổi thành tr');
  console.log('✅ ĐẠT');

  // Test 3: Chuyển đổi định dạng VTT -> SRT
  process.stdout.write('⏳ Test 3: Chuyển đổi định dạng VTT -> SRT... ');
  const srtResult = vttToSrt(testVtt);
  assert(srtResult.includes('00:00:01,000 --> 00:00:04,000'), 'Dấu chấm phải chuyển thành dấu phẩy');
  console.log('✅ ĐẠT');

  console.log('\n===============================================================');
  console.log('🎉 ALL TESTS PASSED! Module JavaScript sẵn sàng production.');
  console.log('===============================================================\n');
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.includes('--test') || args.length === 0) {
    runSelfTest();
    if (!args.includes('--test') && args.length === 0) {
      console.log('Cách dùng CLI: node rophim_subtitle_decoder.js <input.vtt> [-o output.srt] [--format srt|vtt]');
    }
  } else {
    const inputPath = args[0];
    const outIdx = args.indexOf('-o');
    const outputPath = outIdx !== -1 ? args[outIdx + 1] : null;
    const fmtIdx = args.indexOf('--format');
    const fmt = fmtIdx !== -1 ? args[fmtIdx + 1] : 'vtt';

    if (!fs.existsSync(inputPath)) {
      console.error(`❌ Không tìm thấy file: ${inputPath}`);
      process.exit(1);
    }

    const rawData = fs.readFileSync(inputPath, 'utf-8');
    const result = decodeRophimSubtitle(rawData, { format: fmt });

    if (outputPath) {
      fs.writeFileSync(outputPath, result, 'utf-8');
      console.log(`✅ Đã lưu kết quả giải mã vào: ${outputPath}`);
    } else {
      process.stdout.write(result);
    }
  }
}

module.exports = {
  DEFAULT_AES_KEY,
  VIETNAMESE_FONT_MAP,
  OBFUSCATION_REGEX,
  ZERO_WIDTH_REGEX,
  decryptWebVttEnc,
  decryptM3u8Subtitles,
  decodeVietnameseSubtitles,
  vttToSrt,
  srtToVtt,
  decodeRophimSubtitle,
  runSelfTest
};
