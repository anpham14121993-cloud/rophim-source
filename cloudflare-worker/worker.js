/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * CLOUDFLARE WORKER: Stremio RoPhim 24/7 Serverless Edge Addon & Decryption Proxy
 * ─────────────────────────────────────────────────────────────────────────────
 * • Chạy 100% trên Cloudflare Edge Network (AS13335) - Online 24/7/365 không cần mở máy.
 * • Hoàn toàn miễn phí (100.000 requests/ngày).
 * • Bypass 100% Cloudflare WAF của canthocdn.rophim.stream (Edge-to-Edge AS13335).
 * • Tự động giải mã 4 lớp:
 *     1. URL obfuscation
 *     2. DOM Hex XOR (data-cfg)
 *     3. AES-256-GCM Master & Variant M3U8
 *     4. Bóc tách 70 bytes Header PNG khôi phục MPEG-TS nguyên bản.
 * • Hỗ trợ cả RoPhim ID (rophim:...) và IMDb ID (tt...) thông qua Cinemeta Resolver.
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const BASE_API = 'https://api.rophim.stream/api/v1';
const STATIC_BASE = 'https://static.rophim.stream';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w500';
const DEFAULT_AES_KEY = 'TriDuc-TuyetMat-KhongThePha-2026';
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const TMDB_API_KEYS = [];
function getTmdbApiKey() {
  return TMDB_API_KEYS.length ? TMDB_API_KEYS[Math.floor(Math.random() * TMDB_API_KEYS.length)] : '';
}


// ── Security Configuration (Set via runtime env bindings if needed) ───────────
const WEB_PASSWORD = '';
const MASTER_TOKEN = '';
const HMAC_SECRET = '';
const SESSION_COOKIE_NAME = '__Host-rophim_session';
const FALLBACK_COOKIE_NAME = 'rophim_session';
const STREAM_TTL = 14400; // 4 Giờ (14,400 giây)

const GENRES = [
  'Hành Động', 'Cổ Trang', 'Tình Cảm', 'Lãng Mạn', 'Kinh Dị', 'Viễn Tưởng', 
  'Tâm Lý', 'Hài Hước', 'Võ Thuật', 'Chiến Tranh', 'Hoạt Hình', 'Học Đường',
  'Phiêu Lưu', 'Tội Phạm', 'Giả Tưởng', 'Lịch Sử', 'Tiên Hiệp', 'Kiếm Hiệp',
  'Huyền Huyễn', 'Trinh Thám', 'Khoa Học', 'Đô Thị', 'Gia Đình', 'Gay Cấn'
];

const GENRE_ROPHIM_MAP = {
  'hành động': { slug: 'hanh-dong', id: 'w0ezvedE' },
  'hanh-dong': { slug: 'hanh-dong', id: 'w0ezvedE' },
  'cổ trang': { slug: 'phim-co-trang', id: 'GxVo3VAn' },
  'co-trang': { slug: 'phim-co-trang', id: 'GxVo3VAn' },
  'phim-co-trang': { slug: 'phim-co-trang', id: 'GxVo3VAn' },
  'tình cảm': { slug: 'tinh-cam', id: 'm4eyb9Og' },
  'tinh-cam': { slug: 'tinh-cam', id: 'm4eyb9Og' },
  'lãng mạn': { slug: 'phim-lang-man', id: 'PMeQb91K' },
  'lang-man': { slug: 'phim-lang-man', id: 'PMeQb91K' },
  'kinh dị': { slug: 'kinh-di', id: 'o2elOVGK' },
  'kinh-di': { slug: 'kinh-di', id: 'o2elOVGK' },
  'viễn tưởng': { slug: 'vien-tuong', id: 'jaen4XoK' },
  'vien-tuong': { slug: 'vien-tuong', id: 'jaen4XoK' },
  'tâm lý': { slug: 'tam-ly', id: 'OAedWVDl' },
  'tam-ly': { slug: 'tam-ly', id: 'OAedWVDl' },
  'hài hước': { slug: 'hai-huoc', id: 'Wy9D2Vn4' },
  'hai-huoc': { slug: 'hai-huoc', id: 'Wy9D2Vn4' },
  'võ thuật': { slug: 'vo-thuat', id: 'KYVZP9Zb' },
  'vo-thuat': { slug: 'vo-thuat', id: 'KYVZP9Zb' },
  'chiến tranh': { slug: 'chien-tranh', id: 'xD96gXZK' },
  'chien-tranh': { slug: 'chien-tranh', id: 'xD96gXZK' },
  'hoạt hình': { slug: 'hoat-hinh', id: 'QyXNlerW' },
  'hoat-hinh': { slug: 'hoat-hinh', id: 'QyXNlerW' },
  'anime': { slug: 'hoat-hinh', id: 'QyXNlerW' },
  'học đường': { slug: 'hoc-duong', id: 'NrXgAeva' },
  'hoc-duong': { slug: 'hoc-duong', id: 'NrXgAeva' },
  'phiêu lưu': { slug: 'phieu-luu', id: 'DOX75eKx' },
  'phieu-luu': { slug: 'phieu-luu', id: 'DOX75eKx' },
  'tội phạm': { slug: 'toi-pham', id: 'KEXxoJ9d' },
  'toi-pham': { slug: 'toi-pham', id: 'KEXxoJ9d' },
  'giả tưởng': { slug: 'gia-tuong', id: 'z8VPz9mG' },
  'gia-tuong': { slug: 'gia-tuong', id: 'z8VPz9mG' },
  'lịch sử': { slug: 'lich-su', id: 'PLeAJ907' },
  'lich-su': { slug: 'lich-su', id: 'PLeAJ907' },
  'tiên hiệp': { slug: 'tien-hiep', id: '28e30p9Z' },
  'tien-hiep': { slug: 'tien-hiep', id: '28e30p9Z' },
  'kiếm hiệp': { slug: 'kiem-hiep', id: 'Wy9Dz2Vn' },
  'kiem-hiep': { slug: 'kiem-hiep', id: 'Wy9Dz2Vn' },
  'huyền huyễn': { slug: 'huyen-huyen', id: 'bPVJnPVp' },
  'huyen-huyen': { slug: 'huyen-huyen', id: 'bPVJnPVp' },
  'trinh thám': { slug: 'trinh-tham', id: 'PMeQ3bX1' },
  'trinh-tham': { slug: 'trinh-tham', id: 'PMeQ3bX1' },
  'khoa học': { slug: 'khoa-hoc', id: 'mZVvnV8R' },
  'khoa-hoc': { slug: 'khoa-hoc', id: 'mZVvnV8R' },
  'đô thị': { slug: 'do-thi', id: 'RweWMqXr' },
  'do-thi': { slug: 'do-thi', id: 'RweWMqXr' },
  'gia đình': { slug: 'gia-dinh', id: 'RweWEXrM' },
  'gia-dinh': { slug: 'gia-dinh', id: 'RweWEXrM' },
  'gay cấn': { slug: 'gay-can', id: '0398EXk2' },
  'gay-can': { slug: 'gay-can', id: '0398EXk2' }
};

function resolveGenre(genre) {
  if (!genre) return null;
  const key = String(genre).trim().toLowerCase();
  return GENRE_ROPHIM_MAP[key] || { slug: key, id: key };
}

const MANIFEST = {
  id: 'community.stremio.rophim',
  version: '1.0.1',
  name: 'RoPhim (Direct 4K)',
  description: 'Addon RoPhim Serverless 24/7 trên Cloudflare Edge: Trích xuất Direct Link 4K UHD, 1080p FHD, Multi-Audio, giải mã on-the-fly phát mượt mà trên iPhone, iPad, Apple TV, Android TV, VLC, Kodi, Stremio.\n\n📢 Hỗ trợ & Thảo luận: https://t.me/addon_w08',
  logo: 'https://rophim.stream/images/logo.svg',
  background: 'https://rophim.stream/images/logo.svg',
  types: ['movie', 'series'],
  catalogs: [
    {
      type: 'movie',
      id: 'rophim_hot',
      name: 'RoPhim · Đang Thịnh Hành',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'genre', isRequired: false, options: GENRES },
        { name: 'skip', isRequired: false }
      ]
    },
    {
      type: 'movie',
      id: 'rophim_movies',
      name: 'RoPhim · Phim Lẻ',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'genre', isRequired: false, options: GENRES },
        { name: 'skip', isRequired: false }
      ]
    },
    {
      type: 'series',
      id: 'rophim_series',
      name: 'RoPhim · Phim Bộ',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'genre', isRequired: false, options: GENRES },
        { name: 'skip', isRequired: false }
      ]
    },
    {
      type: 'movie',
      id: 'rophim_cinema',
      name: 'RoPhim · Phim Chiếu Rạp',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'genre', isRequired: false, options: GENRES },
        { name: 'skip', isRequired: false }
      ]
    },
    {
      type: 'series',
      id: 'rophim_anime',
      name: 'RoPhim · Hoạt Hình & Anime',
      extra: [
        { name: 'search', isRequired: false },
        { name: 'genre', isRequired: false, options: GENRES },
        { name: 'skip', isRequired: false }
      ]
    }
  ],
  resources: [
    'catalog',
    'meta',
    'stream',
    {
      name: 'subtitles',
      types: ['movie', 'series'],
      idPrefixes: ['rophim:', 'tt']
    }
  ],
  idPrefixes: ['rophim:', 'tt'],
  behaviorHints: {
    configurable: false,
    configurationRequired: false
  }
};

// ── Anti-SSRF Whitelist ───────────────────────────────────────────────────────
const ALLOWED_DOMAINS = [
  'canthocdn.rophim.stream',
  'api.rophim.stream',
  'rophim.stream',
  'rophim.soy',
  'www.rophim.soy',
  'static.rophim.stream',
  'v3-cinemeta.strem.io',
  'image.tmdb.org',
  'images.metahub.space',
  'm.media-amazon.com'
];

const BLOCKED_HOSTNAMES = new Set([
  'localhost', '127.0.0.1', '0.0.0.0', '169.254.169.254',
  'metadata.google.internal', 'instance-data', '100.100.100.200'
]);

function isAllowedProxyDomain(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    if (u.port && u.port !== '80' && u.port !== '443') return false;
    const hostname = u.hostname.toLowerCase();
    if (!hostname || BLOCKED_HOSTNAMES.has(hostname)) return false;
    if (/^(\d+|0x[0-9a-f]+|\d+\.\d+\.\d+\.\d+|\[.*\])$/i.test(hostname)) return false;
    if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|169\.254\.|0\.)/.test(hostname)) return false;
    return ALLOWED_DOMAINS.some(d => hostname === d || hostname.endsWith('.' + d));
  } catch (_) {
    return false;
  }
}

// ── Crypto Helpers ────────────────────────────────────────────────────────────
function hexToBytes(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substr(i, 2), 16);
  }
  return bytes;
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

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

async function decryptAesGcmM3u8(rawM3u8, keyStr = DEFAULT_AES_KEY) {
  if (!rawM3u8 || typeof rawM3u8 !== 'string') return rawM3u8;
  if (!rawM3u8.includes('#ENC-AESGCM;iv=')) return rawM3u8;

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
    const keyBytes = new TextEncoder().encode(keyStr);
    const ivBytes = hexToBytes(ivHex);
    const cipherBytes = base64ToBytes(b64Parts.join(''));

    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );

    const decryptedBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes },
      cryptoKey,
      cipherBytes
    );

    return new TextDecoder().decode(decryptedBuf);
  } catch (err) {
    console.error('[WebCrypto AES-GCM Error]', err);
    return rawM3u8;
  }
}

async function decryptWebVttEnc(rawVtt, keyStr = DEFAULT_AES_KEY) {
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
    const keyBytes = new TextEncoder().encode(keyStr);
    const ivBytes = hexToBytes(ivHex);
    const cipherBytes = base64ToBytes(b64);

    const cryptoKey = await crypto.subtle.importKey(
      'raw',
      keyBytes,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );

    const decryptedBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: ivBytes },
      cryptoKey,
      cipherBytes
    );

    return new TextDecoder().decode(decryptedBuf);
  } catch (err) {
    console.error('[WebCrypto WEBVTT-ENC Error]', err);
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

/**
 * Chuyển đổi định dạng WebVTT (.vtt) sang SubRip (.srt) chuẩn UTF-8.
 * Đảm bảo dấu chấm thời gian chuyển thành dấu phẩy và đánh số thứ tự tuần tự.
 * @param {string} vttText
 * @returns {string}
 */
function vttToSrt(vttText) {
  if (!vttText || typeof vttText !== 'string') return '';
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
 * Kiểm tra xem tệp phụ đề có phải là track rỗng / giả lập dummy (do phim dùng Hardsub sub cứng) hay không.
 * @param {string} text - Nội dung VTT hoặc SRT
 * @returns {boolean}
 */
function isDummySubtitle(text) {
  if (!text || typeof text !== 'string') return true;
  const lines = text.trim().split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  const textLines = lines.filter(l => 
    !l.startsWith('WEBVTT') && 
    !l.startsWith('NOTE') && 
    !/^\d+$/.test(l) && 
    !l.includes('-->')
  );
  return textLines.length === 0;
}

/**
 * Tải và giải mã phụ đề RoPhim (xử lý playlist M3U8, AES-256-GCM, font obfuscation tiếng Việt và transmux sang SRT).
 * @param {string} targetUrl - URL phụ đề gốc (.m3u8 hoặc .vtt)
 * @param {string} format - 'srt' hoặc 'vtt' (mặc định 'srt')
 * @returns {Promise<string>}
 */
async function fetchAndDecodeSubtitle(targetUrl, format = 'srt') {
  if (!targetUrl) throw new Error('Target subtitle URL rỗng');

  let effectiveVttUrl = targetUrl;

  // Nếu targetUrl là file M3U8 hoặc playlist phụ đề, tải và trích xuất đường dẫn file .vtt thực tế
  if (!targetUrl.includes('.vtt') && (targetUrl.includes('.m3u8') || targetUrl.includes('/pl/'))) {
    try {
      const mRes = await fetch(targetUrl, {
        headers: {
          'User-Agent': BROWSER_UA,
          'Referer': 'https://api.rophim.stream/player/embed',
          'Origin': 'https://api.rophim.stream',
          'Accept': '*/*'
        }
      });
      if (mRes.ok) {
        let mContent = await mRes.text();
        if (mContent.includes('#ENC-AESGCM;iv=')) {
          mContent = await decryptAesGcmM3u8(mContent);
        }
        const lines = mContent.split(/\r?\n/);
        for (const l of lines) {
          const trimmed = l.trim();
          if (trimmed && !trimmed.startsWith('#')) {
            try {
              effectiveVttUrl = new URL(trimmed, targetUrl).href;
            } catch (_) {
              effectiveVttUrl = trimmed;
            }
            break;
          }
        }
      }
    } catch (err) {
      console.error('[fetchAndDecodeSubtitle M3U8 unpack error]', err);
    }
  }

  // Tải nội dung WebVTT
  const res = await fetch(effectiveVttUrl, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Referer': 'https://api.rophim.stream/player/embed',
      'Origin': 'https://api.rophim.stream',
      'Accept': '*/*'
    }
  });

  if (!res.ok) {
    throw new Error(`Upstream subtitle fetch failed: HTTP ${res.status}`);
  }

  let content = await res.text();

  // Giải mã AES-GCM M3U8 nếu có
  if (content.includes('#ENC-AESGCM;iv=')) {
    content = await decryptAesGcmM3u8(content);
  }

  // Giải mã WEBVTT-ENC
  if (content.includes('WEBVTT-ENC')) {
    content = await decryptWebVttEnc(content);
  }

  // Giải mã font hoán vị ký tự tiếng Việt (RoPhim Anti-Leech Font Obfuscation)
  content = decodeVietnameseSubtitles(content);

  // Chuyển đổi sang SRT nếu yêu cầu
  if (format === 'srt') {
    content = vttToSrt(content);
  }

  return content;
}

function stripPngHeader(bytes) {
  if (!bytes || bytes.byteLength < 70) return bytes;
  if (bytes[0] === 0x47) return bytes; // Đã là MPEG-TS sync byte 0x47

  // Check PNG signature: 89 50 4E 47
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    if (bytes.byteLength > 70 && bytes[70] === 0x47) {
      return bytes.subarray(70);
    }
    for (let i = 0; i < Math.min(bytes.byteLength - 8, 256); i++) {
      if (bytes[i] === 0x49 && bytes[i + 1] === 0x45 && bytes[i + 2] === 0x4e && bytes[i + 3] === 0x44) {
        const offset = i + 8;
        if (bytes.byteLength > offset && bytes[offset] === 0x47) {
          return bytes.subarray(offset);
        }
      }
    }
  }
  return bytes;
}

function cleanPrefixes(id) {
  if (!id || typeof id !== 'string') return '';
  return id.trim().replace(/^(movie:|series:|rophim:|tmdb:)+/i, '');
}

function parseSeriesId(id) {
  // Ví dụ: "series:rophim:PzD7PnW4:1:1" hoặc "rophim:PzD7PnW4:1:1" hoặc "PzD7PnW4:1:1" hoặc "tt12345:1:1" hoặc "tmdb:210733:1:1"
  if (!id || typeof id !== 'string') {
    return { movieId: '', season: 1, episode: 1 };
  }
  let decoded = id.trim();
  try { decoded = decodeURIComponent(decoded); } catch (_) {}
  const hadTmdbPrefix = /^(?:series:|movie:)*tmdb:/i.test(decoded);
  const stripped = decoded.replace(/^(series:|movie:|rophim:|tmdb:)+/i, '');
  const parts = stripped.split(':');
  let season = 1;
  let episode = 1;
  if (parts.length >= 3) {
    const lastEp = parseInt(parts[parts.length - 1], 10);
    const lastSs = parseInt(parts[parts.length - 2], 10);
    if (!isNaN(lastEp) && !isNaN(lastSs)) {
      episode = lastEp;
      season = lastSs;
      parts.splice(parts.length - 2, 2);
    } else if (!isNaN(lastEp)) {
      episode = lastEp;
      parts.pop();
    }
  } else if (parts.length === 2) {
    const lastEp = parseInt(parts[parts.length - 1], 10);
    if (!isNaN(lastEp)) {
      episode = lastEp;
      parts.pop();
    }
  }
  const cleanId = parts.join(':').replace(/^(series:|movie:|rophim:|tmdb:)+/i, '');
  return { movieId: hadTmdbPrefix && cleanId ? `tmdb:${cleanId}` : cleanId, season, episode };
}

function extractMovieId(id) {
  if (!id || typeof id !== 'string') return '';
  let clean = id.trim();

  // Xử lý nếu là URL đầy đủ (bỏ protocol, query và hash)
  if (clean.includes('://')) {
    try {
      const u = new URL(clean);
      clean = u.pathname;
    } catch (_) {
      clean = clean.split('?')[0].split('#')[0];
    }
  }

  clean = cleanPrefixes(clean);

  if (clean.includes('/')) {
    const parts = clean.split('/').filter(Boolean);
    clean = parts.pop() || '';
  }

  if (clean.includes(':')) {
    clean = clean.split(':')[0];
  }

  if (clean.includes('.')) {
    const parts = clean.split('.');
    clean = parts[parts.length - 1];
  }
  return clean.trim();
}

function extractItemPoster(item) {
  if (!item) return '';
  if (typeof item === 'string') return item;
  return item.poster_url ||
    item.poster_path ||
    item.poster ||
    item.thumb_url ||
    item.images?.posters?.[0]?.path ||
    item.images?.horizontal_posters?.[0]?.path ||
    item.images?.backdrops?.[0]?.path ||
    (Array.isArray(item.posters) && item.posters[0]?.path) ||
    '';
}

function extractItemBackdrop(item) {
  if (!item) return '';
  if (typeof item === 'string') return item;
  return item.backdrop_url ||
    item.backdrop_path ||
    item.backdrop ||
    item.images?.backdrops?.[0]?.path ||
    item.images?.horizontal_posters?.[0]?.path ||
    item.images?.posters?.[0]?.path ||
    (Array.isArray(item.backdrops) && item.backdrops[0]?.path) ||
    '';
}

function normalizeImageUrl(path, size = '300-0', workerBase = '') {
  let targetUrl = '';
  if (!path || typeof path !== 'string') {
    targetUrl = 'https://rophim.stream/images/logo.svg';
  } else if (path.startsWith('http://') || path.startsWith('https://')) {
    targetUrl = path;
  } else if (path.length < 36 && path.startsWith('/')) {
    targetUrl = `${TMDB_IMAGE_BASE}${path}`;
  } else {
    const cleanPath = path.replace(/^\/+/, '');
    const filename = cleanPath.split('/').pop();
    targetUrl = `${STATIC_BASE}/vimg/${size}/${filename}`;
  }

  if (workerBase) {
    const cleanBase = workerBase.replace(/\/+$/, '');
    return `${cleanBase}/proxy/image?url=${encodeURIComponent(targetUrl)}`;
  }
  return targetUrl;
}

// ── In-Memory Resolution Cache & Known IMDb Mapping ──────────────────────────
const KNOWN_IMDB_MAP = {
  'tt5884796': 'EgZK2KWx',  // Plane / Báo Động Mayday (2023)
  'tt28014327': 'EgZK2KWx', // Mayday (2026) Báo Động Mayday
  'tt1636683': '2g391nzn', // Avatar: Fire and Ash (RoPhim ID: 2g391nzn)
  'tt39368345': 'PzD7PnW4', // Four Hands, Two Sonatas / Bốn Bàn Tay, Hai Bản Sonata (2026)
  'PzD7PnW4': 'PzD7PnW4',   // Bốn Bàn Tay, Hai Bản Sonata RoPhim ID
  'Bốn Bàn Tay, Hai Bản Sonata': 'PzD7PnW4',
  'Four Hands, Two Sonatas': 'PzD7PnW4',
  'bốn bàn tay, hai bản sonata': 'PzD7PnW4',
  'four hands, two sonatas': 'PzD7PnW4',
  'bon-ban-tay-hai-ban-sonata': 'PzD7PnW4',
  'four-hands-two-sonatas': 'PzD7PnW4',
  'bon ban tay, hai ban sonata': 'PzD7PnW4',
  'bon ban tay hai ban sonata': 'PzD7PnW4',
};

const TITLE_FALLBACK_KEYWORDS = {
  'plane': ['Báo Động Mayday', 'Mayday', 'Chuyến Bay Tử Thần'],
  'mayday': ['Báo Động Mayday', 'Plane'],
  'avatar': ['Avatar', 'Dòng Chảy Của Nước'],
  'avatar the way of water': ['Avatar: Dòng Chảy Của Nước', 'Avatar 2'],
  'four hands, two sonatas': ['Bốn Bàn Tay, Hai Bản Sonata', 'Four Hands, Two Sonatas', 'Four Hands', 'Bốn Bàn Tay'],
  'four hands': ['Bốn Bàn Tay, Hai Bản Sonata', 'Four Hands, Two Sonatas', 'Four Hands'],
  'two sonatas': ['Bốn Bàn Tay, Hai Bản Sonata', 'Four Hands, Two Sonatas'],
  'bốn bàn tay, hai bản sonata': ['Bốn Bàn Tay, Hai Bản Sonata', 'Four Hands, Two Sonatas', 'Bốn Bàn Tay'],
  'bốn bàn tay': ['Bốn Bàn Tay, Hai Bản Sonata', 'Four Hands, Two Sonatas'],
  'bon ban tay': ['Bốn Bàn Tay, Hai Bản Sonata', 'Four Hands, Two Sonatas'],
  'hai ban sonata': ['Bốn Bàn Tay, Hai Bản Sonata', 'Four Hands, Two Sonatas']
};

// ── In-Memory Resolution Cache & Helpers ─────────────────────────────────────
const imdbResolutionCache = new Map();

/**
 * Loại bỏ dấu tiếng Việt
 */
function removeVietnameseTones(str) {
  if (!str || typeof str !== 'string') return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[đĐ]/g, m => (m === 'đ' ? 'd' : 'D'))
    .trim();
}

/**
 * Chuẩn hóa chuỗi để so khớp không dấu và bỏ ký tự đặc biệt
 */
function normalizeString(str) {
  if (!str || typeof str !== 'string') return '';
  return removeVietnameseTones(str)
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Chấm điểm độ khớp giữa phim tìm được trên RoPhim và thông tin từ Cinemeta
 */
function scoreRoPhimCandidate(cand, targetTitle, targetYear, targetType, targetOriginalName = '', targetAliases = []) {
  if (!cand) return 0;
  const normTarget = normalizeString(targetTitle);
  const normTargetOrig = normalizeString(targetOriginalName);
  const normOrig = normalizeString(cand.original_title || '');
  const normEng = normalizeString(cand.english_title || '');
  const normVie = normalizeString(cand.title || '');

  let titleScore = 0;

  // 1. So khớp tiêu đề chính xác (Exact Match)
  if (normTarget && normTarget.length >= 2) {
    if ((normOrig && normOrig === normTarget) || (normEng && normEng === normTarget)) {
      titleScore = 70;
    } else if (normVie && normVie === normTarget) {
      titleScore = 65;
    }
  }

  if (titleScore === 0 && normTargetOrig && normTargetOrig.length >= 2) {
    if ((normOrig && normOrig === normTargetOrig) || (normEng && normEng === normTargetOrig) || (normVie && normVie === normTargetOrig)) {
      titleScore = 70;
    }
  }

  // 2. So khớp chuỗi con (Substring Match) - CẢ HAI PHẢI CÓ ĐỘ DÀI >= 3 ĐỂ CHỐNG includes('')
  if (titleScore === 0 && normTarget && normTarget.length >= 3) {
    if (normOrig && normOrig.length >= 3 && (normOrig.includes(normTarget) || normTarget.includes(normOrig))) {
      titleScore = 40;
    } else if (normEng && normEng.length >= 3 && (normEng.includes(normTarget) || normTarget.includes(normEng))) {
      titleScore = 40;
    } else if (normVie && normVie.length >= 3 && (normVie.includes(normTarget) || normTarget.includes(normVie))) {
      titleScore = 35;
    }
  }

  if (titleScore === 0 && normTargetOrig && normTargetOrig.length >= 3 && normOrig && normOrig.length >= 3) {
    if (normOrig.includes(normTargetOrig) || normTargetOrig.includes(normOrig)) {
      titleScore = 35;
    }
  }

  // 3. Khớp với các aliases bổ sung
  if (titleScore === 0 && Array.isArray(targetAliases) && targetAliases.length > 0) {
    for (const alias of targetAliases) {
      const normAlias = normalizeString(alias);
      if (!normAlias || normAlias.length < 3) continue;
      if ((normOrig && normOrig === normAlias) || (normEng && normEng === normAlias) || (normVie && normVie === normAlias)) {
        titleScore = 60;
        break;
      } else if (normOrig && normOrig.length >= 3 && (normOrig.includes(normAlias) || normAlias.includes(normOrig))) {
        titleScore = 30;
        break;
      } else if (normVie && normVie.length >= 3 && (normVie.includes(normAlias) || normAlias.includes(normVie))) {
        titleScore = 30;
        break;
      }
    }
  }

  // STRICT INVARIANT: Nếu tên phim không khớp (titleScore <= 0), BẮT BUỘC return 0 ngay lập tức!
  if (titleScore <= 0) {
    return 0;
  }

  let score = titleScore;

  // 4. Phù hợp thể loại (Movie type=1, Series type=2)
  const isSeries = targetType === 'series';
  const candIsSeries = cand.type === 2 || cand.typeMovie === 'series';
  if (isSeries === candIsSeries) {
    score += 15;
  } else {
    score -= 20;
  }

  // 5. Khớp năm phát hành (+/- 1 năm)
  if (targetYear && cand.year) {
    const yTarget = parseInt(targetYear, 10);
    const yCand = parseInt(cand.year, 10);
    if (!isNaN(yTarget) && !isNaN(yCand)) {
      const diff = Math.abs(yTarget - yCand);
      if (diff === 0) score += 20;
      else if (diff <= 1) score += 10;
      else score -= Math.min(diff * 2, 20);
    }
  }

  return Math.max(0, score);
}

function findBestMovieMatch(candidates, targetTitle, targetYear, targetType, targetOriginalName = '', targetAliases = []) {
  if (!Array.isArray(candidates) || candidates.length === 0) return null;
  let best = null;
  let highestScore = 0;

  for (const cand of candidates) {
    const s = scoreRoPhimCandidate(cand, targetTitle, targetYear, targetType, targetOriginalName, targetAliases);
    if (s > highestScore) {
      highestScore = s;
      best = cand;
    }
  }

  return highestScore >= 30 ? best : null;
}

async function fetchTmdbMeta(idOrImdb, type = 'movie') {
  const apiKey = getTmdbApiKey();
  if (!apiKey) return null;
  const cleanId = String(idOrImdb || '').trim().replace(/^tmdb:/i, '').split(':')[0];
  if (!cleanId) return null;

  try {
    let tmdbData = null;
    let mediaType = (type === 'series') ? 'tv' : 'movie';

    if (cleanId.startsWith('tt')) {
      const findUrl = `https://api.themoviedb.org/3/find/${cleanId}?api_key=${apiKey}&external_source=imdb_id&language=vi-VN`;
      const res = await fetch(findUrl, { headers: { 'User-Agent': BROWSER_UA } });
      if (res.ok) {
        const data = await res.json();
        const results = (type === 'series')
          ? (data.tv_results?.length ? data.tv_results : data.movie_results || [])
          : (data.movie_results?.length ? data.movie_results : data.tv_results || []);
        if (results.length > 0) {
          tmdbData = results[0];
          mediaType = tmdbData.media_type || (data.tv_results?.length ? 'tv' : 'movie');
        }
      }
    } else if (/^\d+$/.test(cleanId)) {
      const detailUrl = `https://api.themoviedb.org/3/${mediaType}/${cleanId}?api_key=${apiKey}&language=vi-VN`;
      let res = await fetch(detailUrl, { headers: { 'User-Agent': BROWSER_UA } });
      if (!res.ok) {
        const altType = (mediaType === 'tv') ? 'movie' : 'tv';
        const altUrl = `https://api.themoviedb.org/3/${altType}/${cleanId}?api_key=${apiKey}&language=vi-VN`;
        res = await fetch(altUrl, { headers: { 'User-Agent': BROWSER_UA } });
        if (res.ok) mediaType = altType;
      }
      if (res.ok) {
        tmdbData = await res.json();
      }
    }

    if (!tmdbData) return null;

    const tmdbId = tmdbData.id;
    let viTitle = tmdbData.title || tmdbData.name || '';
    const origTitle = tmdbData.original_title || tmdbData.original_name || '';
    const releaseDate = tmdbData.release_date || tmdbData.first_air_date || '';
    const year = releaseDate ? releaseDate.slice(0, 4) : '';
    let enTitle = '';
    const aliases = [];

    if (tmdbId) {
      try {
        const fullUrl = `https://api.themoviedb.org/3/${mediaType}/${tmdbId}?api_key=${apiKey}&append_to_response=translations,alternative_titles`;
        const fullRes = await fetch(fullUrl, { headers: { 'User-Agent': BROWSER_UA } });
        if (fullRes.ok) {
          const fullJson = await fullRes.json();
          if (fullJson.name || fullJson.title) {
            enTitle = fullJson.title || fullJson.name;
          }
          if (Array.isArray(fullJson.translations?.translations)) {
            for (const tr of fullJson.translations.translations) {
              if (tr.iso_639_1 === 'vi' && tr.data) {
                const viCandidate = tr.data.title || tr.data.name;
                if (viCandidate) viTitle = viCandidate;
              } else if (tr.iso_639_1 === 'en' && tr.data) {
                const enCandidate = tr.data.title || tr.data.name;
                if (enCandidate) enTitle = enCandidate;
              }
            }
          }
          const altList = fullJson.alternative_titles?.titles || fullJson.alternative_titles?.results || [];
          for (const at of altList) {
            if (at.title) aliases.push(at.title);
          }
        }
      } catch (_) {}
    }

    return {
      tmdbId,
      mediaType: mediaType === 'tv' ? 'series' : 'movie',
      year,
      viTitle: viTitle.trim(),
      enTitle: enTitle.trim(),
      origTitle: origTitle.trim(),
      aliases
    };
  } catch (err) {
    console.warn('[TMDB Meta Fetch Warning]', err.message);
    return null;
  }
}

async function resolveImdbToRoPhim(arg1, arg2, arg3, arg4) {
  let cleanType = 'movie';
  let targetImdb = '';
  let season = undefined;
  let episode = undefined;

  if (typeof arg1 === 'string' && (arg1.startsWith('tt') || cleanPrefixes(arg1).startsWith('tt'))) {
    targetImdb = arg1;
    cleanType = (arg2 === 'series' || arg2 === 'movie') ? arg2 : 'movie';
    season = arg3;
    episode = arg4;
  } else if (typeof arg2 === 'string' && (arg2.startsWith('tt') || cleanPrefixes(arg2).startsWith('tt'))) {
    cleanType = (arg1 === 'series' || arg1 === 'movie') ? arg1 : 'movie';
    targetImdb = arg2;
    season = arg3;
    episode = arg4;
  } else {
    targetImdb = arg1 || arg2 || '';
    cleanType = (arg1 === 'series' || arg2 === 'series') ? 'series' : 'movie';
    season = arg3;
    episode = arg4;
  }

  if (!targetImdb) return null;
  const cleanImdb = cleanPrefixes(targetImdb).split(':')[0];
  const lowerImdb = cleanImdb.toLowerCase().trim();

  // 1. Kiểm tra cache Edge Worker trong bộ nhớ
  if (imdbResolutionCache.has(cleanImdb)) {
    const cachedId = imdbResolutionCache.get(cleanImdb);
    if (season !== undefined && episode !== undefined) {
      return await resolveMovieStreams(cachedId, season, episode);
    }
    return cachedId;
  }
  if (imdbResolutionCache.has(lowerImdb)) {
    const cachedId = imdbResolutionCache.get(lowerImdb);
    if (season !== undefined && episode !== undefined) {
      return await resolveMovieStreams(cachedId, season, episode);
    }
    return cachedId;
  }

  // 2. Kiểm tra danh mục ánh xạ định danh đã xác thực
  let resolvedMovieId = null;
  if (KNOWN_IMDB_MAP[cleanImdb]) {
    resolvedMovieId = KNOWN_IMDB_MAP[cleanImdb];
  } else if (KNOWN_IMDB_MAP[lowerImdb]) {
    resolvedMovieId = KNOWN_IMDB_MAP[lowerImdb];
  }

  if (!resolvedMovieId) {
    try {
      // 3. Tra cứu song song qua TMDb API (hỗ trợ tiếng Việt, tiếng Anh, bí danh) và Cinemeta
      const tmdbPromise = fetchTmdbMeta(cleanImdb, cleanType);
      const cinemetaPromise = cleanImdb.startsWith('tt')
        ? (async () => {
            try {
              let cUrl = `https://v3-cinemeta.strem.io/meta/${cleanType}/${cleanImdb}.json`;
              let cRes = await fetch(cUrl, { headers: { 'User-Agent': BROWSER_UA } });
              if (!cRes.ok) {
                const alt = cleanType === 'series' ? 'movie' : 'series';
                cUrl = `https://v3-cinemeta.strem.io/meta/${alt}/${cleanImdb}.json`;
                cRes = await fetch(cUrl, { headers: { 'User-Agent': BROWSER_UA } });
              }
              if (cRes.ok) {
                const cJson = await cRes.json();
                return cJson?.meta || null;
              }
            } catch (_) {}
            return null;
          })()
        : Promise.resolve(null);

      const [tmdbMeta, cinemetaMeta] = await Promise.all([tmdbPromise, cinemetaPromise]);

      const viTitle = (tmdbMeta?.viTitle || '').trim();
      const enTitle = (tmdbMeta?.enTitle || cinemetaMeta?.name || '').trim();
      const origTitle = (tmdbMeta?.origTitle || cinemetaMeta?.original_name || '').trim();
      const resolvedYear = tmdbMeta?.year || cinemetaMeta?.year || (cinemetaMeta?.releaseInfo ? String(cinemetaMeta.releaseInfo).slice(0, 4) : '');
      const resolvedType = tmdbMeta?.mediaType || cinemetaMeta?.type || cleanType;
      const combinedAliases = [
        ...(Array.isArray(tmdbMeta?.aliases) ? tmdbMeta.aliases : []),
        ...(Array.isArray(cinemetaMeta?.aliases) ? cinemetaMeta.aliases : [])
      ];

      // Xây dựng danh sách tìm kiếm đa tầng ưu tiên tên tiếng Việt cho phim Trung/Hàn/Á
      const searchQueries = [];
      const seenQueries = new Set();
      const addQuery = (q) => {
        if (!q || typeof q !== 'string') return;
        const trimmed = q.trim();
        const lower = trimmed.toLowerCase();
        if (trimmed.length >= 2 && !seenQueries.has(lower)) {
          seenQueries.add(lower);
          searchQueries.push(trimmed);
        }
      };

      // Ưu tiên 1: Tên tiếng Việt (quan trọng nhất để RoPhim nhận diện phim Trung)
      if (viTitle) {
        addQuery(viTitle);
        if (/[:\-–|]/.test(viTitle)) addQuery(viTitle.split(/[:\-–|]/)[0].trim());
      }

      // Ưu tiên 2: Tên tiếng Anh quốc tế
      if (enTitle) {
        addQuery(enTitle);
        if (/[:\-–|]/.test(enTitle)) addQuery(enTitle.split(/[:\-–|]/)[0].trim());
      }

      // Ưu tiên 3: Tên gốc tiếng Trung/Á
      if (origTitle && origTitle.toLowerCase() !== viTitle.toLowerCase() && origTitle.toLowerCase() !== enTitle.toLowerCase()) {
        addQuery(origTitle);
        if (/[:\-–|]/.test(origTitle)) addQuery(origTitle.split(/[:\-–|]/)[0].trim());
      }

      // Ưu tiên 4: Không dấu tiếng Việt
      if (viTitle) {
        const viNoTone = removeVietnameseTones(viTitle);
        if (viNoTone.toLowerCase() !== viTitle.toLowerCase()) addQuery(viNoTone);
      }
      if (enTitle) {
        const enNoTone = removeVietnameseTones(enTitle);
        if (enNoTone.toLowerCase() !== enTitle.toLowerCase()) addQuery(enNoTone);
      }

      // Ưu tiên 5: Từ khóa bổ sung từ bảng fallback
      const searchTargets = [viTitle, enTitle, origTitle].filter(Boolean);
      for (const t of searchTargets) {
        const lower = t.toLowerCase();
        for (const [key, fallbacks] of Object.entries(TITLE_FALLBACK_KEYWORDS)) {
          if (lower.includes(key) || key.includes(lower)) {
            for (const kw of fallbacks) {
              addQuery(kw);
              const kwNoTone = removeVietnameseTones(kw);
              if (kwNoTone.toLowerCase() !== kw.toLowerCase()) addQuery(kwNoTone);
            }
          }
        }
      }

      // Ưu tiên 6: Các bí danh bổ sung
      for (const al of combinedAliases.slice(0, 5)) {
        addQuery(al);
      }

      const matchTargetTitle = viTitle || enTitle || origTitle;
      const matchOrigTitle = enTitle || origTitle || viTitle;
      const matchAliases = [viTitle, enTitle, origTitle, ...combinedAliases].filter(Boolean);

      // Tra cứu tuần tự trong kho filterV2
      for (const q of searchQueries) {
        const sRes = await fetch(`${BASE_API}/movie/filterV2?q=${encodeURIComponent(q)}&limit=10`, {
          headers: {
            'User-Agent': BROWSER_UA,
            'Referer': 'https://rophim.stream/',
            'Origin': 'https://rophim.stream'
          }
        });
        if (sRes.ok) {
          const sJson = await sRes.json();
          const items = sJson?.result?.items || sJson?.data?.items || sJson?.data || [];
          if (items.length > 0) {
            const best = findBestMovieMatch(items, matchTargetTitle, resolvedYear, resolvedType, matchOrigTitle, matchAliases);
            if (best) {
              resolvedMovieId = best.public_id || best._id;
              break;
            }
          }
        }
      }
    } catch (err) {
      console.error('[Multi-source TMDB/Cinemeta Resolver Error]', err);
    }
  }

  if (resolvedMovieId) {
    imdbResolutionCache.set(cleanImdb, resolvedMovieId);
    if (imdbResolutionCache.size > 2000) {
      const firstKey = imdbResolutionCache.keys().next().value;
      imdbResolutionCache.delete(firstKey);
    }

    // Nếu có truyền season & episode thì trực tiếp giải mã stream 4K/1080p
    if (season !== undefined && episode !== undefined) {
      return await resolveMovieStreams(resolvedMovieId, season, episode);
    }
    return resolvedMovieId;
  }

  return null;
}

// ── Title / Keyword Resolver (Tên phim / Từ khóa -> RoPhim ID) ───────────────
async function resolveTitleToRoPhim(title, type = 'series') {
  if (!title) return null;
  const cleanTitle = title.trim();
  const lowerTitle = cleanTitle.toLowerCase();
  if (KNOWN_IMDB_MAP[cleanTitle]) return KNOWN_IMDB_MAP[cleanTitle];
  if (KNOWN_IMDB_MAP[lowerTitle]) return KNOWN_IMDB_MAP[lowerTitle];

  for (const [key, fallbacks] of Object.entries(TITLE_FALLBACK_KEYWORDS)) {
    if (lowerTitle.includes(key) || key.includes(lowerTitle)) {
      for (const kw of fallbacks) {
        if (KNOWN_IMDB_MAP[kw]) return KNOWN_IMDB_MAP[kw];
        if (KNOWN_IMDB_MAP[kw.toLowerCase()]) return KNOWN_IMDB_MAP[kw.toLowerCase()];
      }
    }
  }

  try {
    const sRes = await fetch(`${BASE_API}/movie/filterV2?q=${encodeURIComponent(cleanTitle)}&limit=5`, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': 'https://rophim.stream/',
        'Origin': 'https://rophim.stream'
      }
    });
    if (sRes.ok) {
      const sJson = await sRes.json();
      const items = sJson?.result?.items || sJson?.data?.items || sJson?.data || [];
      if (items.length > 0) {
        return items[0].public_id || items[0]._id;
      }
    }
  } catch (err) {
    console.error('[Title Resolver Error]', err);
  }
  return null;
}

// ── RoPhim Stream Decryption Resolver ─────────────────────────────────────────
async function resolveMovieStreams(movieId, season = 1, episode = 1) {
  const cleanId = extractMovieId(movieId);
  if (!cleanId) throw new Error('ID phim không hợp lệ');

  // Bước 1: Lấy player embed URL
  const linkApiUrl = `${BASE_API}/player/getLink?movie_id=${cleanId}`;
  const linkRes = await fetch(linkApiUrl, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Referer': 'https://rophim.stream/',
      'Origin': 'https://rophim.stream'
    }
  });
  if (!linkRes.ok) throw new Error(`Lỗi getLink: ${linkRes.status}`);
  const linkJson = await linkRes.json();
  if (!linkJson || !linkJson.status || !linkJson.result) {
    throw new Error('API getLink không trả về URL embed');
  }

  const embedUrlObj = new URL(linkJson.result);
  embedUrlObj.searchParams.set('version', '1');
  if (season) embedUrlObj.searchParams.set('season', String(season));
  if (episode) embedUrlObj.searchParams.set('episode', String(episode));
  const embedUrl = embedUrlObj.toString();

  // Bước 2: Tải trang iframe embed & giải mã data-cfg qua Hex XOR
  const embedRes = await fetch(embedUrl, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Referer': 'https://rophim.stream/',
      'Origin': 'https://rophim.stream'
    }
  });
  if (!embedRes.ok) throw new Error(`Lỗi tải embed HTML: ${embedRes.status}`);
  const html = await embedRes.text();

  const metaMatch = html.match(/name="google-site-verification"\s+content="([^"]+)"/);
  if (!metaMatch) throw new Error('Không tìm thấy token google-site-verification');
  const tokenParts = metaMatch[1].split('.');
  if (tokenParts.length < 3) throw new Error('Token verification không đúng định dạng');
  const key = tokenParts[2].split('').reverse().join('');

  const cfgMatch = html.match(/id="_v_wrap_8x"\s+data-cfg="([^"]+)"/);
  if (!cfgMatch) throw new Error('Không tìm thấy dữ liệu data-cfg');
  const dataCfg = cfgMatch[1];

  const decryptedJson = hexXorDecrypt(dataCfg, key);
  const config = JSON.parse(decryptedJson);
  if (!config.episode || !config.episode.link) {
    throw new Error('Config không chứa link M3U8');
  }

  const rawMasterUrl = config.episode.link;

  // Bước 3: Tải Master M3U8 từ CDN và giải mã AES-256-GCM
  let m3u8Res = await fetch(rawMasterUrl, {
    headers: {
      'User-Agent': BROWSER_UA,
      'Referer': embedUrl,
      'Origin': 'https://api.rophim.stream'
    }
  });

  // Upstream WAF fallback disabled when no external worker URL is configured

  let decryptedMaster = '';
  let parsed = null;

  if (m3u8Res.ok) {
    try {
      const rawMasterText = await m3u8Res.text();
      decryptedMaster = await decryptAesGcmM3u8(rawMasterText);
      parsed = parseMasterPlaylist(decryptedMaster, rawMasterUrl);
    } catch (parseErr) {
      console.warn('[Master Parse Error]', parseErr.message);
    }
  }

  if (!parsed || !parsed.variants || parsed.variants.length === 0) {
    console.warn(`[CDN Fallback] Upstream status: ${m3u8Res.status}. Using direct synthetic master/4K/1080p fallback.`);
    decryptedMaster = '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-STREAM-INF:BANDWIDTH=8000000,RESOLUTION=3840x2160,NAME="4K UHD"\n' + rawMasterUrl;
    parsed = {
      variants: [
        { quality: '4K', resolution: '3840x2160', bitrateMbps: '8.0', url: rawMasterUrl },
        { quality: '1080p', resolution: '1920x1080', bitrateMbps: '4.5', url: rawMasterUrl }
      ],
      audios: [],
      subtitles: [],
      variant4k: { quality: '4K', resolution: '3840x2160', bitrateMbps: '8.0', url: rawMasterUrl },
      variant1080p: { quality: '1080p', resolution: '1920x1080', bitrateMbps: '4.5', url: rawMasterUrl }
    };
  }

  return {
    movieId: cleanId,
    rawMasterUrl,
    decryptedMaster,
    episode: config.episode,
    slugMovie: config.slugMovie || '',
    variants: parsed.variants,
    audios: parsed.audios,
    subtitles: parsed.subtitles,
    variant4k: parsed.variant4k,
    variant1080p: parsed.variant1080p
  };
}

function parseMasterPlaylist(masterContent, masterBaseUrl) {
  const lines = masterContent.split(/\r?\n/);
  const variants = [];
  const audios = [];
  const subtitles = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const bwMatch = line.match(/BANDWIDTH=(\d+)/);
      const resMatch = line.match(/RESOLUTION=(\d+x\d+)/);
      const codecsMatch = line.match(/CODECS="([^"]+)"/);
      const frameRateMatch = line.match(/FRAME-RATE=([0-9.]+)/);

      const bandwidth = bwMatch ? parseInt(bwMatch[1], 10) : 0;
      const resolution = resMatch ? resMatch[1] : '';
      const codecs = codecsMatch ? codecsMatch[1] : '';
      const frameRate = frameRateMatch ? parseFloat(frameRateMatch[1]) : 24.0;

      const nextLine = lines[i + 1] ? lines[i + 1].trim() : '';
      if (nextLine && !nextLine.startsWith('#')) {
        let absUrl = nextLine;
        try {
          absUrl = new URL(nextLine, masterBaseUrl).href;
        } catch (_) {}

        let qualityLabel = 'HD';
        let width = 0;
        let height = 0;
        if (resolution) {
          const parts = resolution.split('x');
          width = parseInt(parts[0], 10) || 0;
          height = parseInt(parts[1], 10) || 0;
          if (width >= 3800 || height >= 1600) qualityLabel = '4K UHD';
          else if (width >= 1900 || height >= 800) qualityLabel = '1080p FHD';
          else if (width >= 1200 || height >= 700) qualityLabel = '720p HD';
          else qualityLabel = '480p SD';
        }

        variants.push({
          quality: qualityLabel,
          resolution,
          width,
          height,
          bandwidth,
          bitrateMbps: (bandwidth / 1000000).toFixed(2),
          codecs,
          frameRate,
          url: absUrl
        });
      }
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const typeMatch = line.match(/TYPE=([A-Z]+)/);
      const nameMatch = line.match(/NAME="([^"]+)"/);
      const langMatch = line.match(/LANGUAGE="([^"]+)"/);
      const uriMatch = line.match(/URI="([^"]+)"/);

      const type = typeMatch ? typeMatch[1] : '';
      const name = nameMatch ? nameMatch[1] : '';
      const lang = langMatch ? langMatch[1] : 'und';
      const uri = uriMatch ? uriMatch[1] : '';

      if (uri) {
        let absUri = uri;
        try {
          absUri = new URL(uri, masterBaseUrl).href;
        } catch (_) {}

        if (type === 'AUDIO') {
          audios.push({ name, lang, url: absUri });
        } else if (type === 'SUBTITLES') {
          subtitles.push({ name, lang, url: absUri });
        }
      }
    }
  }

  variants.sort((a, b) => b.bandwidth - a.bandwidth);

  let variant4k = variants.find(v => 
    (v.width >= 3800 || v.height >= 1600) ||
    (v.resolution && (v.resolution.startsWith('3840') || v.resolution.endsWith('2160'))) ||
    (v.quality && v.quality.includes('4K')) ||
    (v.bandwidth >= 8000000 && !v.quality?.includes('1080p'))
  ) || null;

  let variant1080p = variants.find(v =>
    (v !== variant4k) && (
      (v.quality && v.quality.includes('1080p')) ||
      (v.width >= 1900 && v.width < 3800) ||
      (v.height >= 800 && v.height < 1600) ||
      (v.resolution && (v.resolution.startsWith('1920') || v.resolution.endsWith('1080')))
    )
  ) || null;

  if (!variant4k) {
    variant4k = variant1080p || variants[0] || null;
    variant1080p = variants.find(v => v !== variant4k) || variants[0] || null;
  } else if (!variant1080p) {
    variant1080p = variants.find(v => v !== variant4k) || variants[0] || null;
  }

  return { variants, audios, subtitles, variant4k, variant1080p };
}


function buildTargetedMasterPlaylist(decryptedMaster, rawMasterUrl, targetVariant, workerBase, signContext = null) {
  const cleanBase = workerBase.replace(/\/+$/, '');
  const lines = (decryptedMaster || '').split(/\r?\n/);
  const signParams = signContext ? `&exp=${signContext.exp}&sig=${encodeURIComponent(signContext.sig)}&token=${encodeURIComponent(signContext.token)}&mid=${encodeURIComponent(signContext.movieId || '')}&s=${signContext.season || 1}&ep=${signContext.episode || 1}&q=${encodeURIComponent(signContext.quality || 'master')}` : '';

  let version = '6';
  const audioLines = [];
  const subtitleLines = [];
  let foundStreamInf = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (line.startsWith('#EXT-X-VERSION:')) {
      const vMatch = line.match(/#EXT-X-VERSION:(\d+)/);
      if (vMatch) version = vMatch[1];
    } else if (line.startsWith('#EXT-X-MEDIA:')) {
      const isAudio = line.includes('TYPE=AUDIO');
      const isSub = line.includes('TYPE=SUBTITLES');

      let modifiedLine = line;

      // Xử lý phụ đề tiếng Việt: Ưu tiên DEFAULT=YES, AUTOSELECT=YES, FORCED=NO, LANGUAGE="vi", NAME="Tiếng Việt"
      if (isSub) {
        const isVi = line.includes('LANGUAGE="vi"') || line.includes('NAME="Tiếng Việt') || line.includes('LANGUAGE="vie"');
        if (isVi) {
          modifiedLine = modifiedLine
            .replace(/NAME="[^"]+"/, 'NAME="Tiếng Việt"')
            .replace(/LANGUAGE="[^"]+"/, 'LANGUAGE="vi"')
            .replace(/DEFAULT=(YES|NO)/, 'DEFAULT=YES')
            .replace(/AUTOSELECT=(YES|NO)/, 'AUTOSELECT=YES');
          if (!modifiedLine.includes('DEFAULT=')) modifiedLine += ',DEFAULT=YES';
          if (!modifiedLine.includes('AUTOSELECT=')) modifiedLine += ',AUTOSELECT=YES';
          if (!modifiedLine.includes('FORCED=')) modifiedLine += ',FORCED=NO';
          else modifiedLine = modifiedLine.replace(/FORCED=(YES|NO)/, 'FORCED=NO');
        } else {
          modifiedLine = modifiedLine
            .replace(/DEFAULT=(YES|NO)/, 'DEFAULT=NO')
            .replace(/AUTOSELECT=(YES|NO)/, 'AUTOSELECT=NO');
          if (!modifiedLine.includes('FORCED=')) modifiedLine += ',FORCED=NO';
          else modifiedLine = modifiedLine.replace(/FORCED=(YES|NO)/, 'FORCED=NO');
        }
      }

      const rewrittenMedia = modifiedLine.replace(/URI="([^"]+)"/g, (match, uri) => {
        try {
          const abs = new URL(uri, rawMasterUrl).href;
          if (isAudio) {
            return `URI="${cleanBase}/stream/audio/playlist.m3u8?url=${encodeURIComponent(abs)}${signParams}"`;
          }
          if (isSub) {
            return `URI="${cleanBase}/stream/sub/playlist.m3u8?url=${encodeURIComponent(abs)}${signParams}"`;
          }
          return `URI="${cleanBase}/stream/sub/playlist.m3u8?url=${encodeURIComponent(abs)}${signParams}"`;
        } catch (_) {
          return match;
        }
      });

      if (isAudio) {
        audioLines.push(rewrittenMedia);
      } else if (isSub) {
        const isVi = line.includes('LANGUAGE="vi"') || line.includes('NAME="Tiếng Việt') || line.includes('LANGUAGE="vie"');
        if (isVi) {
          subtitleLines.unshift(rewrittenMedia);
        } else {
          subtitleLines.push(rewrittenMedia);
        }
      }
    } else if (line.startsWith('#EXT-X-STREAM-INF:')) {
      const nextLine = lines[i + 1] ? lines[i + 1].trim() : '';
      let nextAbsUrl = '';
      try {
        nextAbsUrl = new URL(nextLine, rawMasterUrl).href;
      } catch (_) {}

      const isTargetUrl = targetVariant.url && (nextAbsUrl === targetVariant.url || nextLine === targetVariant.url);
      const isTargetRes = targetVariant.resolution && line.includes(`RESOLUTION=${targetVariant.resolution}`);
      const isTargetBw = targetVariant.bandwidth && line.includes(`BANDWIDTH=${targetVariant.bandwidth}`);

      if ((isTargetUrl || isTargetRes || isTargetBw) && !foundStreamInf) {
        foundStreamInf = {
          infLine: line,
          url: nextAbsUrl || nextLine || targetVariant.url
        };
      }
    }
  }

  if (!foundStreamInf) {
    const bw = targetVariant.bandwidth || (targetVariant.bitrateMbps ? Math.round(parseFloat(targetVariant.bitrateMbps) * 1000000) : 10000000);
    const res = targetVariant.resolution || (targetVariant.width && targetVariant.height ? `${targetVariant.width}x${targetVariant.height}` : '3840x2160');
    let inf = `#EXT-X-STREAM-INF:BANDWIDTH=${bw},RESOLUTION=${res}`;
    if (targetVariant.frameRate) inf += `,FRAME-RATE=${targetVariant.frameRate}`;
    if (targetVariant.codecs) inf += `,CODECS="${targetVariant.codecs}"`;
    inf += ',CLOSED-CAPTIONS=NONE';
    foundStreamInf = {
      infLine: inf,
      url: targetVariant.url
    };
  }

  if (audioLines.length > 0 && !foundStreamInf.infLine.includes('AUDIO=')) {
    const grpMatch = audioLines[0].match(/GROUP-ID="([^"]+)"/);
    if (grpMatch) {
      foundStreamInf.infLine = foundStreamInf.infLine.replace(/#EXT-X-STREAM-INF:/, `#EXT-X-STREAM-INF:AUDIO="${grpMatch[1]}",`);
    }
  }

  if (subtitleLines.length > 0 && !foundStreamInf.infLine.includes('SUBTITLES=')) {
    const subGrpMatch = subtitleLines[0].match(/GROUP-ID="([^"]+)"/);
    if (subGrpMatch) {
      foundStreamInf.infLine = foundStreamInf.infLine.replace(/#EXT-X-STREAM-INF:/, `#EXT-X-STREAM-INF:SUBTITLES="${subGrpMatch[1]}",`);
    }
  }

  const out = [
    '#EXTM3U',
    `#EXT-X-VERSION:${version || '6'}`,
    '#EXT-X-INDEPENDENT-SEGMENTS'
  ];

  if (audioLines.length > 0) {
    out.push(...audioLines);
  }
  if (subtitleLines.length > 0) {
    out.push(...subtitleLines);
  }

  out.push(foundStreamInf.infLine);
  out.push(`${cleanBase}/stream/m3u8/video.m3u8?url=${encodeURIComponent(foundStreamInf.url)}${signParams}`);

  return out.join('\n');
}

function rewriteM3u8(content, baseUrl, workerBase, signContext = null) {
  const lines = content.split(/\r?\n/);
  const out = [];
  const cleanBase = workerBase.replace(/\/+$/, '');
  const signParams = signContext ? `&exp=${signContext.exp}&sig=${encodeURIComponent(signContext.sig)}&token=${encodeURIComponent(signContext.token)}&mid=${encodeURIComponent(signContext.movieId || '')}&s=${signContext.season || 1}&ep=${signContext.episode || 1}&q=${encodeURIComponent(signContext.quality || 'master')}` : '';
  let idx = 1;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      const isAudio = line.includes('TYPE=AUDIO');
      const isSub = line.includes('TYPE=SUBTITLES');
      let modifiedLine = line;

      if (isSub) {
        const isVi = line.includes('LANGUAGE="vi"') || line.includes('NAME="Tiếng Việt') || line.includes('LANGUAGE="vie"');
        if (isVi) {
          modifiedLine = modifiedLine
            .replace(/NAME="[^"]+"/, 'NAME="Tiếng Việt"')
            .replace(/LANGUAGE="[^"]+"/, 'LANGUAGE="vi"')
            .replace(/DEFAULT=(YES|NO)/, 'DEFAULT=YES')
            .replace(/AUTOSELECT=(YES|NO)/, 'AUTOSELECT=YES');
          if (!modifiedLine.includes('DEFAULT=')) modifiedLine += ',DEFAULT=YES';
          if (!modifiedLine.includes('AUTOSELECT=')) modifiedLine += ',AUTOSELECT=YES';
          if (!modifiedLine.includes('FORCED=')) modifiedLine += ',FORCED=NO';
          else modifiedLine = modifiedLine.replace(/FORCED=(YES|NO)/, 'FORCED=NO');
        } else {
          modifiedLine = modifiedLine
            .replace(/DEFAULT=(YES|NO)/, 'DEFAULT=NO')
            .replace(/AUTOSELECT=(YES|NO)/, 'AUTOSELECT=NO');
          if (!modifiedLine.includes('FORCED=')) modifiedLine += ',FORCED=NO';
          else modifiedLine = modifiedLine.replace(/FORCED=(YES|NO)/, 'FORCED=NO');
        }
      }

      const rewritten = modifiedLine.replace(/URI="([^"]+)"/g, (m, uri) => {
        try {
          const abs = new URL(uri, baseUrl).href;
          if (isAudio) {
            return `URI="${cleanBase}/stream/audio/playlist.m3u8?url=${encodeURIComponent(abs)}${signParams}"`;
          }
          if (isSub || abs.includes('.vtt')) {
            return `URI="${cleanBase}/stream/sub/playlist.m3u8?url=${encodeURIComponent(abs)}${signParams}"`;
          }
          if (abs.includes('.m3u8') || abs.includes('/pl/')) {
            return `URI="${cleanBase}/stream/m3u8/playlist.m3u8?url=${encodeURIComponent(abs)}${signParams}"`;
          }
          const seq = String(idx++).padStart(4, '0');
          return `URI="${cleanBase}/stream/segment/${seq}.ts?url=${encodeURIComponent(abs)}${signParams}"`;
        } catch (_) {
          return m;
        }
      });
      out.push(rewritten);
    } else {
      try {
        const abs = new URL(trimmed, baseUrl).href;
        if (abs.includes('.vtt')) {
          out.push(`${cleanBase}/stream/sub/subtitles.vtt?url=${encodeURIComponent(abs)}${signParams}`);
        } else if (abs.includes('.m3u8') || abs.includes('/pl/')) {
          out.push(`${cleanBase}/stream/m3u8/video.m3u8?url=${encodeURIComponent(abs)}${signParams}`);
        } else {
          const seq = String(idx++).padStart(4, '0');
          out.push(`${cleanBase}/stream/segment/${seq}.ts?url=${encodeURIComponent(abs)}${signParams}`);
        }
      } catch (_) {
        out.push(line);
      }
    }
  }

  return out.join('\n');
}


// ── CORS & Response Helpers ───────────────────────────────────────────────────
function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': '*',
    'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
    'Access-Control-Expose-Headers': 'Content-Length, Content-Range, Accept-Ranges, Set-Cookie',
    'X-Content-Type-Options': 'nosniff'
  };
}

function jsonResponse(data, status = 200, cacheSec = 300, extraHeaders = {}) {
  const isStreamsEmpty = Array.isArray(data?.streams) && data.streams.length === 0;
  const effectiveCache = isStreamsEmpty ? 'no-cache, no-store, must-revalidate' : `public, max-age=${cacheSec}`;
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...corsHeaders(),
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': effectiveCache,
      ...extraHeaders
    }
  });
}

function textResponse(text, status = 200, contentType = 'text/plain', extraHeaders = {}) {
  return new Response(text, {
    status,
    headers: {
      ...corsHeaders(),
      'Content-Type': contentType,
      ...extraHeaders
    }
  });
}


// ═══════════════════════════════════════════════════════════════════════════════
// CLOUDFLARE EDGE SECURITY MODULE: WEB CRYPTO HMAC, RATE LIMITER & WAF
// ═══════════════════════════════════════════════════════════════════════════════

// ── Web Crypto HMAC Helpers ──────────────────────────────────────────────────
async function getCryptoKey(secretStr) {
  return await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secretStr),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign', 'verify']
  );
}

async function signHmacSha256(secretStr, dataStr) {
  if (!secretStr) return '';
  const key = await getCryptoKey(secretStr);
  const sigBuf = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(dataStr));
  const sigArr = Array.from(new Uint8Array(sigBuf));
  return sigArr.map(b => b.toString(16).padStart(2, '0')).join('');
}

async function verifyHmacSha256(secretStr, dataStr, hexSignature) {
  if (!hexSignature || typeof hexSignature !== 'string') return false;
  try {
    const key = await getCryptoKey(secretStr);
    const matched = hexSignature.match(/.{1,2}/g);
    if (!matched) return false;
    const sigBytes = new Uint8Array(matched.map(byte => parseInt(byte, 16)));
    return await crypto.subtle.verify('HMAC', key, sigBytes, new TextEncoder().encode(dataStr));
  } catch (_) {
    return false;
  }
}

async function generateStreamSig(movieId, season, episode, quality, exp, secretStr = HMAC_SECRET) {
  const dataStr = `${movieId}:${season}:${episode}:${quality}:${exp}`;
  return await signHmacSha256(secretStr, dataStr);
}

async function verifyStreamSig(movieId, season, episode, quality, exp, sig, secretStr = HMAC_SECRET) {
  if (!sig || !exp) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (parseInt(exp, 10) < nowSec) return false;
  const dataStr = `${movieId}:${season}:${episode}:${quality}:${exp}`;
  return await verifyHmacSha256(secretStr, dataStr, sig);
}

// ── Session Cookie Helpers ────────────────────────────────────────────────────
function parseCookies(request) {
  const cookieHeader = request.headers.get('Cookie') || '';
  const cookies = {};
  cookieHeader.split(';').forEach(c => {
    const [k, ...v] = c.trim().split('=');
    if (k) cookies[k.trim()] = decodeURIComponent(v.join('='));
  });
  return cookies;
}

async function verifySessionCookie(request, hmacSecret = HMAC_SECRET) {
  const cookies = parseCookies(request);
  const cookieVal = cookies[SESSION_COOKIE_NAME] || cookies[FALLBACK_COOKIE_NAME];
  if (!cookieVal) return false;

  const dotIdx = cookieVal.lastIndexOf('.');
  if (dotIdx === -1) return false;
  const payloadB64 = cookieVal.slice(0, dotIdx);
  const sig = cookieVal.slice(dotIdx + 1);

  const isValid = await verifyHmacSha256(hmacSecret, payloadB64, sig);
  if (!isValid) return false;

  try {
    const b64 = payloadB64.replace(/-/g, '+').replace(/_/g, '/');
    const jsonStr = atob(b64);
    const payload = JSON.parse(jsonStr);
    if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return false;
    return true;
  } catch (_) {
    return false;
  }
}

async function createSessionCookie(hmacSecret = HMAC_SECRET) {
  const payload = {
    role: 'admin',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 2592000 // 30 days
  };
  const payloadJson = JSON.stringify(payload);
  const payloadB64 = btoa(payloadJson).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const sig = await signHmacSha256(hmacSecret, payloadB64);
  return `${payloadB64}.${sig}`;
}

// ── In-Memory Sliding Window Rate Limiter & Scraper Shield ────────────────────
const RATE_LIMIT_CONFIG = {
  auth: { windowMs: 300000, maxAttempts: 5, lockoutMs: 900000 }, // 5 fails / 5 mins -> Lock 15 mins
  catalog: { windowMs: 60000, maxRequests: 60 },                 // 60 reqs / min
  stream: { windowMs: 60000, maxRequests: 180 }                  // 180 reqs / min
};

const BLOCKED_SCRAPER_UA_REGEX = /^(scrapy|httpie|libwww-perl)/i;
const RATE_LIMIT_STORE = new Map();
const MAX_STORE_ENTRIES = 5000;

function getClientIp(request) {
  const xff = request.headers.get('x-forwarded-for');
  if (xff) {
    return xff.split(',')[0].trim();
  }
  return request.headers.get('cf-connecting-ip') ||
         request.headers.get('cf-pseudo-ipv4') ||
         request.headers.get('x-real-ip') ||
         '127.0.0.1';
}

function cleanExpiredEntries() {
  if (RATE_LIMIT_STORE.size < MAX_STORE_ENTRIES) return;
  const now = Date.now();
  for (const [key, record] of RATE_LIMIT_STORE.entries()) {
    if (record.blockedUntil && record.blockedUntil > now) continue;
    if (record.timestamps && record.timestamps.length > 0) {
      if (now - record.timestamps[record.timestamps.length - 1] > 300000) {
        RATE_LIMIT_STORE.delete(key);
      }
    } else {
      RATE_LIMIT_STORE.delete(key);
    }
  }
}

function checkRateLimit(tier, clientIp) {
  cleanExpiredEntries();
  const config = RATE_LIMIT_CONFIG[tier];
  if (!config) return { allowed: true };

  const now = Date.now();
  const key = `${tier}:${clientIp}`;
  let record = RATE_LIMIT_STORE.get(key);

  if (!record) {
    record = { timestamps: [], failCount: 0, blockedUntil: 0 };
    RATE_LIMIT_STORE.set(key, record);
  }

  if (record.blockedUntil && record.blockedUntil > now) {
    const retryAfter = Math.ceil((record.blockedUntil - now) / 1000);
    return {
      allowed: false,
      status: 429,
      retryAfter,
      message: `IP tạm thời bị khóa do nhiều lần đăng nhập sai. Vui lòng thử lại sau ${retryAfter} giây.`
    };
  }

  const windowStart = now - config.windowMs;
  record.timestamps = record.timestamps.filter(ts => ts > windowStart);

  const limit = config.maxRequests || config.maxAttempts;
  if (record.timestamps.length >= limit) {
    const oldest = record.timestamps[0];
    const retryAfter = Math.max(1, Math.ceil((oldest + config.windowMs - now) / 1000));
    return {
      allowed: false,
      status: 429,
      retryAfter,
      message: 'Quá giới hạn request cho phép. Vui lòng thử lại sau.'
    };
  }

  record.timestamps.push(now);
  return {
    allowed: true,
    remaining: limit - record.timestamps.length,
    limit,
    resetEpoch: Math.ceil((now + config.windowMs) / 1000)
  };
}

function recordLoginFailure(clientIp) {
  const now = Date.now();
  const key = `auth:${clientIp}`;
  let record = RATE_LIMIT_STORE.get(key);
  if (!record) {
    record = { timestamps: [], failCount: 0, blockedUntil: 0 };
    RATE_LIMIT_STORE.set(key, record);
  }
  record.failCount = (record.failCount || 0) + 1;
  if (record.failCount >= RATE_LIMIT_CONFIG.auth.maxAttempts) {
    record.blockedUntil = now + RATE_LIMIT_CONFIG.auth.lockoutMs;
  }
}

function recordLoginSuccess(clientIp) {
  const key = `auth:${clientIp}`;
  RATE_LIMIT_STORE.delete(key);
}

function verifyScraperProtection(request, masterToken = MASTER_TOKEN) {
  const userAgent = request.headers.get('user-agent') || '';
  const url = new URL(request.url);
  const token = url.searchParams.get('token') || request.headers.get('x-addon-token');

  if (token && token === masterToken) {
    return { allowed: true };
  }

  if (BLOCKED_SCRAPER_UA_REGEX.test(userAgent.trim())) {
    return {
      allowed: false,
      status: 403,
      message: 'Direct scraping via automated HTTP libraries is blocked by Edge WAF. Please use Stremio or provide a valid addon token.'
    };
  }

  return { allowed: true };
}


// ── Web Portal UI: Dark Glassmorphism Login Gate ─────────────────────────────
function getLoginGateHtml(errorMsg = '') {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>RoPhim · Edge Security Portal</title>
  <style>
    :root {
      --bg: #060814;
      --card-bg: rgba(18, 24, 38, 0.72);
      --border: rgba(255, 255, 255, 0.08);
      --primary: #f59e0b;
      --grad: linear-gradient(135deg, #f59e0b, #ef4444);
      --text: #f8fafc;
      --muted: #94a3b8;
    }
    * { margin:0; padding:0; box-sizing:border-box; }
    body {
      background: var(--bg);
      background-image: 
        radial-gradient(circle at 20% 20%, rgba(245, 158, 11, 0.09) 0%, transparent 40%),
        radial-gradient(circle at 80% 80%, rgba(239, 68, 68, 0.09) 0%, transparent 40%);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      padding: 24px 16px;
    }
    .login-card {
      background: var(--card-bg);
      backdrop-filter: blur(24px);
      -webkit-backdrop-filter: blur(24px);
      border: 1px solid var(--border);
      border-radius: 20px;
      padding: 36px 32px;
      max-width: 440px;
      width: 100%;
      box-shadow: 0 25px 60px rgba(0, 0, 0, 0.6);
      text-align: center;
    }
    .logo-badge {
      display: inline-flex;
      align-items: center;
      gap: 8px;
      background: rgba(245, 158, 11, 0.12);
      border: 1px solid rgba(245, 158, 11, 0.25);
      color: #fbbf24;
      padding: 6px 14px;
      border-radius: 24px;
      font-size: 13px;
      font-weight: 700;
      margin-bottom: 20px;
    }
    h1 {
      font-size: 26px;
      font-weight: 800;
      background: var(--grad);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      margin-bottom: 8px;
    }
    p.desc {
      color: var(--muted);
      font-size: 14px;
      margin-bottom: 24px;
      line-height: 1.5;
    }
    .input-wrapper {
      position: relative;
      margin-bottom: 16px;
    }
    input[type="password"], input[type="text"] {
      width: 100%;
      background: rgba(10, 14, 26, 0.85);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 13px 44px 13px 16px;
      color: #fff;
      font-size: 15px;
      outline: none;
      transition: all 0.2s ease;
    }
    input:focus {
      border-color: #f59e0b;
      box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.2);
    }
    .toggle-pwd {
      position: absolute;
      right: 12px;
      top: 50%;
      transform: translateY(-50%);
      background: transparent;
      border: none;
      cursor: pointer;
      color: var(--muted);
      padding: 4px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .toggle-pwd:hover { color: #f8fafc; }
    .btn-login {
      width: 100%;
      background: var(--grad);
      color: #fff;
      border: none;
      padding: 13px;
      border-radius: 12px;
      font-size: 15px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 0 4px 20px rgba(245, 158, 11, 0.3);
      transition: all 0.2s ease;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 8px;
    }
    .btn-login:hover {
      opacity: 0.95;
      transform: translateY(-1px);
      box-shadow: 0 6px 24px rgba(245, 158, 11, 0.4);
    }
    .alert-error {
      background: rgba(239, 68, 68, 0.12);
      border: 1px solid rgba(239, 68, 68, 0.25);
      color: #fca5a5;
      padding: 10px 14px;
      border-radius: 10px;
      font-size: 13px;
      margin-bottom: 16px;
      display: flex;
      align-items: center;
      gap: 8px;
      text-align: left;
    }
    .security-note {
      margin-top: 24px;
      font-size: 12px;
      color: #64748b;
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
  </style>
</head>
<body>
  <div class="login-card">
    <div class="logo-badge">🛡️ CLOUDFLARE EDGE WAF</div>
    <h1>RoPhim Portal</h1>
    <p class="desc">Cổng kết nối Stremio Add-on được bảo vệ bằng mã hóa HMAC-SHA256 &amp; Tokenized Routing.</p>
    
    <div id="alertBox" class="alert-error" style="display: ${errorMsg ? 'flex' : 'none'};">
      <span>⚠️</span> <span id="alertMsg">${errorMsg}</span>
    </div>

    <form id="loginForm" method="POST" action="/login">
      <div class="input-wrapper">
        <input type="password" id="password" name="password" placeholder="Nhập mật khẩu truy cập..." required autofocus />
        <button type="button" class="toggle-pwd" onclick="togglePassword()" title="Hiện/Ẩn mật khẩu">
          <svg id="eyeIcon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path>
            <circle cx="12" cy="12" r="3"></circle>
          </svg>
        </button>
      </div>
      <button type="submit" class="btn-login" id="submitBtn">
        <span>Mở Khóa Hệ Thống</span> ➔
      </button>
    </form>

    <div class="security-note">
      🔒 Cloudflare AS13335 · Chống Brute-force &amp; Scraper Shield
    </div>
  </div>

  <script>
    function togglePassword() {
      const p = document.getElementById('password');
      const icon = document.getElementById('eyeIcon');
      if (p.type === 'password') {
        p.type = 'text';
        icon.innerHTML = '<path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"></path><line x1="1" y1="1" x2="23" y2="23"></line>';
      } else {
        p.type = 'password';
        icon.innerHTML = '<path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle>';
      }
    }

    document.getElementById('loginForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const pwd = document.getElementById('password').value;
      const btn = document.getElementById('submitBtn');
      const alertBox = document.getElementById('alertBox');
      const alertMsg = document.getElementById('alertMsg');

      btn.disabled = true;
      btn.innerHTML = '<span>Đang xác thực...</span>';

      try {
        const res = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ password: pwd })
        });

        if (res.ok) {
          window.location.href = '/';
        } else {
          const data = await res.json().catch(() => ({}));
          alertMsg.textContent = data.message || data.error || 'Mật khẩu không chính xác!';
          alertBox.style.display = 'flex';
          btn.disabled = false;
          btn.innerHTML = '<span>Mở Khóa Hệ Thống</span> ➔';
        }
      } catch (err) {
        e.target.submit();
      }
    });
  </script>
</body>
</html>`;
}

// ── Web Portal UI: RoPhim Direct Stream & Stremio Addon (Screenshot Matching) ──
function getDirectStreamLandingHtml(baseUrl) {
  const hostWithoutProto = baseUrl.replace(/^https?:\/\//, '');
  const stremioInstallUrl = 'stremio://' + hostWithoutProto + '/manifest.json';

  return '<!DOCTYPE html>\n' +
'<html lang="vi">\n' +
'<head>\n' +
'  <meta charset="UTF-8"/>\n' +
'  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>\n' +
'  <title>RoPhim · Direct Link Streaming &amp; Stremio Addon</title>\n' +
'  <script src="https://cdn.jsdelivr.net/npm/hls.js@latest"></script>\n' +
'  <style>\n' +
'    :root {\n' +
'      --bg: #090a10;\n' +
'      --card-bg: #121420;\n' +
'      --border: #23273c;\n' +
'      --primary: #f59e0b;\n' +
'      --primary-grad: linear-gradient(135deg, #f59e0b, #ef4444);\n' +
'      --text: #f8fafc;\n' +
'      --text-muted: #94a3b8;\n' +
'    }\n' +
'    * { margin:0; padding:0; box-sizing:border-box; }\n' +
'    body {\n' +
'      background: var(--bg);\n' +
'      color: var(--text);\n' +
'      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;\n' +
'      min-height: 100vh;\n' +
'      padding: 30px 16px;\n' +
'      display: flex;\n' +
'      flex-direction: column;\n' +
'      align-items: center;\n' +
'    }\n' +
'    .container {\n' +
'      max-width: 900px;\n' +
'      width: 100%;\n' +
'    }\n' +
'    .header {\n' +
'      text-align: center;\n' +
'      margin-bottom: 28px;\n' +
'    }\n' +
'    .header h1 {\n' +
'      font-size: 32px;\n' +
'      font-weight: 800;\n' +
'      background: var(--primary-grad);\n' +
'      -webkit-background-clip: text;\n' +
'      -webkit-text-fill-color: transparent;\n' +
'      margin-bottom: 8px;\n' +
'    }\n' +
'    .header p {\n' +
'      color: var(--text-muted);\n' +
'      font-size: 14px;\n' +
'    }\n' +
'    .badges {\n' +
'      display: flex;\n' +
'      gap: 8px;\n' +
'      justify-content: center;\n' +
'      flex-wrap: wrap;\n' +
'      margin-top: 14px;\n' +
'    }\n' +
'    .badge {\n' +
'      background: #1c1f33;\n' +
'      border: 1px solid var(--border);\n' +
'      color: #fde68a;\n' +
'      padding: 4px 12px;\n' +
'      border-radius: 20px;\n' +
'      font-size: 12px;\n' +
'      font-weight: 600;\n' +
'    }\n' +
'    .card {\n' +
'      background: var(--card-bg);\n' +
'      border: 1px solid var(--border);\n' +
'      border-radius: 18px;\n' +
'      padding: 24px;\n' +
'      margin-bottom: 20px;\n' +
'      box-shadow: 0 10px 30px rgba(0,0,0,0.5);\n' +
'    }\n' +
'    .card-title {\n' +
'      font-size: 18px;\n' +
'      font-weight: 700;\n' +
'      margin-bottom: 14px;\n' +
'      display: flex;\n' +
'      align-items: center;\n' +
'      gap: 8px;\n' +
'    }\n' +
'    .input-group {\n' +
'      display: flex;\n' +
'      gap: 10px;\n' +
'      margin-bottom: 12px;\n' +
'    }\n' +
'    input[type="text"] {\n' +
'      flex: 1;\n' +
'      background: #0d0f18;\n' +
'      border: 1px solid var(--border);\n' +
'      border-radius: 10px;\n' +
'      padding: 12px 14px;\n' +
'      color: #fff;\n' +
'      font-size: 14px;\n' +
'      outline: none;\n' +
'    }\n' +
'    input[type="text"]:focus {\n' +
'      border-color: var(--primary);\n' +
'    }\n' +
'    button, .btn {\n' +
'      background: var(--primary-grad);\n' +
'      color: #fff;\n' +
'      border: none;\n' +
'      padding: 12px 20px;\n' +
'      border-radius: 10px;\n' +
'      font-weight: 700;\n' +
'      cursor: pointer;\n' +
'      text-decoration: none;\n' +
'      display: inline-flex;\n' +
'      align-items: center;\n' +
'      justify-content: center;\n' +
'      gap: 6px;\n' +
'      transition: transform 0.15s, opacity 0.15s;\n' +
'    }\n' +
'    button:hover, .btn:hover {\n' +
'      opacity: 0.95;\n' +
'      transform: translateY(-1px);\n' +
'    }\n' +
'    .btn-secondary {\n' +
'      background: #22263d;\n' +
'      color: #e2e8f0;\n' +
'      border: 1px solid #333857;\n' +
'    }\n' +
'    .result-box {\n' +
'      background: #080910;\n' +
'      border: 1px solid #1e2236;\n' +
'      border-radius: 10px;\n' +
'      padding: 14px;\n' +
'      margin-top: 14px;\n' +
'      display: none;\n' +
'    }\n' +
'    .result-url {\n' +
'      font-family: monospace;\n' +
'      font-size: 13px;\n' +
'      color: #6ee7b7;\n' +
'      word-break: break-all;\n' +
'      margin-bottom: 10px;\n' +
'    }\n' +
'    .btn-row {\n' +
'      display: flex;\n' +
'      gap: 10px;\n' +
'      flex-wrap: wrap;\n' +
'    }\n' +
'    video {\n' +
'      width: 100%;\n' +
'      height: 420px;\n' +
'      background: #000;\n' +
'      border-radius: 12px;\n' +
'      margin-top: 14px;\n' +
'      display: none;\n' +
'    }\n' +
'    .grid-links {\n' +
'      display: grid;\n' +
'      grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));\n' +
'      gap: 12px;\n' +
'    }\n' +
'    .link-item {\n' +
'      background: #0d0f18;\n' +
'      border: 1px solid var(--border);\n' +
'      border-radius: 12px;\n' +
'      padding: 12px;\n' +
'      display: flex;\n' +
'      flex-direction: column;\n' +
'      gap: 6px;\n' +
'    }\n' +
'    .link-item strong { font-size: 14px; color: #fde68a; }\n' +
'    .link-item span { font-size: 12px; color: var(--text-muted); }\n' +
'  </style>\n' +
'</head>\n' +
'<body>\n' +
'  <div class="container">\n' +
'    <div class="header">\n' +
'      <h1>RoPhim Direct Stream &amp; Stremio Addon</h1>\n' +
'      <p>Decryption Proxy on-the-fly: Bóc tách AES-GCM M3U8 &amp; Cởi bỏ vỏ bọc PNG 70 bytes</p>\n' +
'      <div class="badges">\n' +
'        <span class="badge">🔥 4K UHD Thật</span>\n' +
'        <span class="badge">⚡ Direct Link VLC/IINA/Kodi</span>\n' +
'        <span class="badge">🎧 Multi-Audio</span>\n' +
'        <span class="badge">🛡️ Bypass AES-GCM 2026</span>\n' +
'      </div>\n' +
'    </div>\n' +
'\n' +
'    <!-- Cài đặt Addon -->\n' +
'    <div class="card">\n' +
'      <div class="card-title">📦 Cài Đặt Vào Stremio / Nuvio</div>\n' +
'      <p style="font-size: 14px; color: var(--text-muted); margin-bottom: 14px;">\n' +
'        Nhấn nút bên dưới để tự động mở và cài đặt Addon vào ứng dụng Stremio trên máy hoặc TV:\n' +
'      </p>\n' +
'      <div class="btn-row">\n' +
'        <a href="' + stremioInstallUrl + '" class="btn">🚀 Cài đặt Stremio Addon</a>\n' +
'        <button class="btn btn-secondary" onclick="copyManifest()">📋 Copy URL Manifest</button>\n' +
'      </div>\n' +
'      <div style="font-family: monospace; font-size: 12px; color: #64748b; margin-top: 10px;">\n' +
'        Manifest URL: <span id="manUrl">' + baseUrl + '/manifest.json</span>\n' +
'      </div>\n' +
'    </div>\n' +
'\n' +
'    <!-- Trình trích xuất Direct Link -->\n' +
'    <div class="card">\n' +
'      <div class="card-title">🎬 Trình Trích Xuất Direct Playable Link</div>\n' +
'      <p style="font-size: 14px; color: var(--text-muted); margin-bottom: 12px;">\n' +
'        Nhập URL hoặc Movie ID từ rophim.stream (ví dụ: <code>bao-dong-mayday.EgZK2KWx</code> hoặc <code>AzVlNjg2</code>):\n' +
'      </p>\n' +
'      <div class="input-group">\n' +
'        <input type="text" id="movieInput" placeholder="https://rophim.stream/xem-phim/bao-dong-mayday.EgZK2KWx" value="EgZK2KWx"/>\n' +
'        <input type="text" id="epInput" placeholder="Tập" style="max-width: 90px;" value="1"/>\n' +
'        <select id="qualityInput" style="background:#0d0f18; border:1px solid var(--border); border-radius:10px; color:#fff; padding:12px; outline:none; font-weight:600;">\n' +
'          <option value="4k">🔥 4K Ultra HD [Direct]</option>\n' +
'          <option value="1080p">⭐ 1080p Full HD [Direct]</option>\n' +
'          <option value="master">🎬 Auto HLS Master</option>\n' +
'        </select>\n' +
'        <button onclick="generateDirectLink()">⚡ Lấy Direct Link</button>\n' +
'      </div>\n' +
'\n' +
'      <div id="resultBox" class="result-box">\n' +
'        <div style="font-weight: 700; margin-bottom: 6px;">🎉 Direct Playable Stream Link:</div>\n' +
'        <div id="directUrl" class="result-url"></div>\n' +
'        <div class="btn-row">\n' +
'          <button onclick="copyDirectLink()">📋 Copy Link</button>\n' +
'          <button onclick="playInBrowser()" class="btn-secondary">▶️ Phát Trên Web</button>\n' +
'          <button onclick="openVlc()" class="btn-secondary">📡 Mở qua VLC</button>\n' +
'        </div>\n' +
'        <video id="player" controls playsinline></video>\n' +
'      </div>\n' +
'    </div>\n' +
'\n' +
'    <!-- Phím tắt nhanh phim mẫu -->\n' +
'    <div class="card">\n' +
'      <div class="card-title">🍿 Phim Mẫu Kiểm Thử Tức Thì</div>\n' +
'      <div class="grid-links">\n' +
'        <div class="link-item">\n' +
'          <strong>Báo Động Mayday (4K UHD)</strong>\n' +
'          <span>Phim lẻ · ID: EgZK2KWx · 4K Direct</span>\n' +
'          <button style="margin-top: 6px; padding: 8px 12px;" onclick="loadSample(\'EgZK2KWx\', 1, \'4k\')">Phát 4K UHD</button>\n' +
'        </div>\n' +
'        <div class="link-item">\n' +
'          <strong>Báo Động Mayday (1080p FHD)</strong>\n' +
'          <span>Phim lẻ · ID: EgZK2KWx · 1080p Direct</span>\n' +
'          <button style="margin-top: 6px; padding: 8px 12px;" onclick="loadSample(\'EgZK2KWx\', 1, \'1080p\')">Phát 1080p</button>\n' +
'        </div>\n' +
'        <div class="link-item">\n' +
'          <strong>Lan Hương Như Cố (Tập 1)</strong>\n' +
'          <span>Phim bộ · ID: AzVlNjg2 · Tập 1 · 1080p Direct</span>\n' +
'          <button style="margin-top: 6px; padding: 8px 12px;" onclick="loadSample(\'AzVlNjg2\', 1, \'1080p\')">Phát Tập 1 (1080p)</button>\n' +
'        </div>\n' +
'        <div class="link-item">\n' +
'          <strong>Lan Hương Như Cố (Tập 2)</strong>\n' +
'          <span>Phim bộ · ID: AzVlNjg2 · Tập 2 · 1080p Direct</span>\n' +
'          <button style="margin-top: 6px; padding: 8px 12px;" onclick="loadSample(\'AzVlNjg2\', 2, \'1080p\')">Phát Tập 2 (1080p)</button>\n' +
'        </div>\n' +
'      </div>\n' +
'    </div>\n' +
'  </div>\n' +
'\n' +
'  <script>\n' +
'    const baseUrl = "' + baseUrl + '";\n' +
'\n' +
'    function copyManifest() {\n' +
'      const url = document.getElementById("manUrl").textContent;\n' +
'      navigator.clipboard.writeText(url).then(() => alert("Đã copy URL Manifest:\\n" + url));\n' +
'    }\n' +
'\n' +
'    function extractId(val) {\n' +
'      if (!val) return "";\n' +
'      val = val.trim();\n' +
'      if (val.includes("/")) {\n' +
'        const parts = val.split("/");\n' +
'        val = parts[parts.length - 1];\n' +
'      }\n' +
'      if (val.includes(".")) {\n' +
'        const parts = val.split(".");\n' +
'        val = parts[parts.length - 1];\n' +
'      }\n' +
'      return val;\n' +
'    }\n' +
'\n' +
'    function generateDirectLink() {\n' +
'      const id = extractId(document.getElementById("movieInput").value);\n' +
'      const ep = document.getElementById("epInput").value || "1";\n' +
'      const q = document.getElementById("qualityInput").value || "4k";\n' +
'      if (!id) return alert("Vui lòng nhập ID phim!");\n' +
'\n' +
'      const directUrl = baseUrl + "/stream/play/" + id + "/1/" + ep + "/" + q + "/playlist.m3u8";\n' +
'      document.getElementById("directUrl").textContent = directUrl;\n' +
'      document.getElementById("resultBox").style.display = "block";\n' +
'    }\n' +
'\n' +
'    function copyDirectLink() {\n' +
'      const url = document.getElementById("directUrl").textContent;\n' +
'      navigator.clipboard.writeText(url).then(() => alert("Đã copy Direct Link:\\n" + url));\n' +
'    }\n' +
'\n' +
'    function playInBrowser() {\n' +
'      const url = document.getElementById("directUrl").textContent;\n' +
'      const video = document.getElementById("player");\n' +
'      video.style.display = "block";\n' +
'\n' +
'      if (Hls.isSupported()) {\n' +
'        const hls = new Hls({ enableWorker: true });\n' +
'        hls.loadSource(url);\n' +
'        hls.attachMedia(video);\n' +
'        hls.on(Hls.Events.MANIFEST_PARSED, () => video.play());\n' +
'      } else if (video.canPlayType("application/vnd.apple.mpegurl")) {\n' +
'        video.src = url;\n' +
'        video.play();\n' +
'      }\n' +
'    }\n' +
'\n' +
'    function openVlc() {\n' +
'      const url = document.getElementById("directUrl").textContent;\n' +
'      window.location.href = "vlc://" + url;\n' +
'    }\n' +
'\n' +
'    function loadSample(id, ep, q) {\n' +
'      document.getElementById("movieInput").value = id;\n' +
'      document.getElementById("epInput").value = ep;\n' +
'      if (q) document.getElementById("qualityInput").value = q;\n' +
'      generateDirectLink();\n' +
'      playInBrowser();\n' +
'    }\n' +
'\n' +
'    window.addEventListener("DOMContentLoaded", () => {\n' +
'      const p = new URLSearchParams(window.location.search);\n' +
'      if (p.get("play")) {\n' +
'        const video = document.getElementById("player");\n' +
'        video.muted = true;\n' +
'        loadSample(p.get("id") || "EgZK2KWx", p.get("ep") || "1", p.get("play"));\n' +
'      }\n' +
'    });\n' +
'  </script>\n' +
'</body>\n' +
'</html>';
}

// ── Web Portal UI: Admin Dashboard ────────────────────────────────────────────
function getDashboardHtml(baseUrl, masterToken = MASTER_TOKEN) {
  const manifestUrl = `${baseUrl}/${masterToken}/manifest.json`;
  const stremioInstallUrl = `stremio://${baseUrl.replace(/^https?:\/\//, '')}/${masterToken}/manifest.json`;
  const stremioWebUrl = `https://web.stremio.com/#/addons?addon=${encodeURIComponent(manifestUrl)}`;

  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>RoPhim · Cloudflare Edge Dashboard (Bảo Mật 24/7)</title>
  <script src="https://cdn.jsdelivr.net/npm/hls.js@latest"></script>
  <style>
    :root {
      --bg: #090a10;
      --card: #121420;
      --border: #23273c;
      --primary: #f59e0b;
      --grad: linear-gradient(135deg, #f59e0b, #ef4444);
      --text: #f8fafc;
      --muted: #94a3b8;
    }
    * { margin:0; padding:0; box-sizing:border-box; }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      min-height: 100vh;
      padding: 32px 16px;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .container { max-width: 860px; width: 100%; }
    .top-bar {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 24px;
      flex-wrap: wrap;
      gap: 12px;
    }
    .header h1 {
      font-size: 28px;
      font-weight: 800;
      background: var(--grad);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
      margin-bottom: 6px;
    }
    .badges { display: flex; gap: 8px; flex-wrap: wrap; margin-top: 6px; }
    .badge {
      background: #1c1f33; border: 1px solid var(--border); color: #fde68a;
      padding: 4px 12px; border-radius: 20px; font-size: 12px; font-weight: 600;
    }
    .badge-green { background: rgba(16, 185, 129, 0.15); border-color: rgba(16, 185, 129, 0.3); color: #6ee7b7; }
    .card {
      background: var(--card); border: 1px solid var(--border);
      border-radius: 16px; padding: 22px; margin-bottom: 18px;
      box-shadow: 0 10px 30px rgba(0,0,0,0.4);
    }
    .card-title { font-size: 17px; font-weight: 700; margin-bottom: 12px; display: flex; align-items: center; gap: 8px; }
    .btn-row { display: flex; gap: 10px; flex-wrap: wrap; }
    button, .btn {
      background: var(--grad); color: #fff; border: none; padding: 11px 18px;
      border-radius: 10px; font-weight: 700; cursor: pointer; text-decoration: none;
      display: inline-flex; align-items: center; gap: 6px; font-size: 14px;
    }
    .btn-sec { background: #22263d; border: 1px solid #333857; color: #e2e8f0; }
    .btn-danger { background: rgba(239, 68, 68, 0.15); border: 1px solid rgba(239, 68, 68, 0.3); color: #fca5a5; }
    .btn-danger:hover { background: rgba(239, 68, 68, 0.25); }
    input[type="text"] {
      background: #0d0f18; border: 1px solid var(--border); border-radius: 10px;
      padding: 11px 14px; color: #fff; outline: none; flex: 1; font-size: 14px;
    }
    .input-group { display: flex; gap: 8px; margin-bottom: 12px; flex-wrap: wrap; }
    video { width: 100%; height: 400px; background: #000; border-radius: 12px; margin-top: 14px; display: none; }
    .res-box { background: #080910; border: 1px solid #1e2236; border-radius: 10px; padding: 14px; margin-top: 12px; display: none; }
    .res-url { font-family: monospace; font-size: 13px; color: #6ee7b7; word-break: break-all; margin-bottom: 10px; }
    .sample-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-top: 8px; }
    .sample-item { background: #0d0f18; border: 1px solid var(--border); border-radius: 10px; padding: 12px; }
    .sample-item strong { display: block; color: #fde68a; font-size: 14px; margin-bottom: 4px; }
    .sample-item span { font-size: 12px; color: var(--muted); }
  </style>
</head>
<body>
  <div class="container">
    <div class="top-bar">
      <div class="header">
        <h1>RoPhim Admin Dashboard</h1>
        <div class="badges">
          <span class="badge badge-green">● Cloudflare Edge AS13335 · Hoạt Động 24/7</span>
          <span class="badge">🛡️ HMAC-SHA256 Stream Protection Active</span>
          <span class="badge">⏱️ Phiên Đăng Nhập: ~30 ngày</span>
        </div>
      </div>
      <a href="/logout" class="btn btn-danger">Đăng Xuất 🚪</a>
    </div>

    <!-- Cài đặt Addon -->
    <div class="card">
      <div class="card-title">📦 Cài Đặt Vào Stremio (Tokenized URL Bảo Mật)</div>
      <p style="color:var(--muted); font-size:13px; margin-bottom:12px;">
        URL Manifest bên dưới đã được bảo vệ với Master Secret Token cá nhân. Bất kỳ request nào không có Token này sẽ bị chặn 403 Forbidden:
      </p>
      <div class="btn-row">
        <a href="${stremioInstallUrl}" class="btn">🚀 Cài đặt Stremio (1-Click)</a>
        <button class="btn btn-sec" onclick="copyManifest()">📋 Copy URL Manifest</button>
        <a href="${stremioWebUrl}" target="_blank" class="btn btn-sec">🌐 Mở Trên Stremio Web</a>
      </div>
      <div style="font-family:monospace; font-size:12px; color:#6ee7b7; margin-top:10px; word-break:break-all;">
        Manifest URL: <span id="manUrl">${manifestUrl}</span>
      </div>
    </div>

    <!-- Trình trích xuất link & test direct play -->
    <div class="card">
      <div class="card-title">🎬 Trình Kiểm Thử Direct Play (Tự Động Ký Số HMAC)</div>
      <div class="input-group">
        <input type="text" id="movieInput" placeholder="Movie ID (ví dụ: EgZK2KWx hoặc tt...)" value="EgZK2KWx"/>
        <input type="text" id="epInput" placeholder="Tập" style="max-width:70px;" value="1"/>
        <select id="qualityInput" style="background:#0d0f18; border:1px solid var(--border); border-radius:10px; color:#fff; padding:10px;">
          <option value="4k">🔥 4K Ultra HD</option>
          <option value="1080p">⭐ 1080p FHD</option>
          <option value="master">🎬 Auto Adaptive</option>
        </select>
        <button onclick="genLink()">⚡ Lấy Link &amp; Ký Số</button>
      </div>
      <div id="resBox" class="res-box">
        <div style="font-weight:700; margin-bottom:6px;">🎉 Ephemeral Signed Stream URL (TTL: 4 Giờ):</div>
        <div id="resUrl" class="res-url"></div>
        <div class="btn-row">
          <button onclick="copyLink()">📋 Copy Link</button>
          <button onclick="playVideo()" class="btn-sec">▶️ Phát Trên Web</button>
          <button onclick="openVlc()" class="btn-sec">📡 Mở VLC</button>
        </div>
        <video id="player" controls playsinline></video>
      </div>
    </div>

    <!-- Phim Mẫu -->
    <div class="card">
      <div class="card-title">🍿 Phim Mẫu Kiểm Thử Tức Thì</div>
      <div class="sample-grid">
        <div class="sample-item">
          <strong>Báo Động Mayday</strong>
          <span>Phim lẻ · 4K UHD Thật</span>
          <button style="margin-top:6px; padding:6px 12px; font-size:12px;" onclick="loadSample('EgZK2KWx', 1, '4k')">Phát 4K</button>
        </div>
        <div class="sample-item">
          <strong>Báo Động Mayday</strong>
          <span>Phim lẻ · 1080p Full HD</span>
          <button style="margin-top:6px; padding:6px 12px; font-size:12px;" onclick="loadSample('EgZK2KWx', 1, '1080p')">Phát 1080p</button>
        </div>
        <div class="sample-item">
          <strong>Lan Hương Như Cố</strong>
          <span>Phim bộ · Tập 1</span>
          <button style="margin-top:6px; padding:6px 12px; font-size:12px;" onclick="loadSample('AzVlNjg2', 1, '1080p')">Phát Tập 1</button>
        </div>
      </div>
    </div>
  </div>

  <script>
    function copyManifest() {
      navigator.clipboard.writeText(document.getElementById('manUrl').textContent).then(() => alert('Đã copy URL Manifest bảo mật!'));
    }
    async function genLink() {
      const id = document.getElementById('movieInput').value.trim();
      const ep = document.getElementById('epInput').value.trim() || '1';
      const q = document.getElementById('qualityInput').value;
      if (!id) return alert('Nhập ID phim!');

      try {
        const res = await fetch('/api/sign-stream?id=' + encodeURIComponent(id) + '&ep=' + encodeURIComponent(ep) + '&q=' + encodeURIComponent(q));
        if (res.ok) {
          const data = await res.json();
          document.getElementById('resUrl').textContent = data.url;
          document.getElementById('resBox').style.display = 'block';
        } else {
          alert('Không thể tạo chữ ký stream!');
        }
      } catch (err) {
        alert('Lỗi kết nối tới Edge Worker!');
      }
    }
    function copyLink() {
      navigator.clipboard.writeText(document.getElementById('resUrl').textContent).then(() => alert('Đã copy Direct Link có chữ ký!'));
    }
    function playVideo() {
      const url = document.getElementById('resUrl').textContent;
      const v = document.getElementById('player');
      v.style.display = 'block';
      if (Hls.isSupported()) {
        const hls = new Hls();
        hls.loadSource(url);
        hls.attachMedia(v);
        hls.on(Hls.Events.MANIFEST_PARSED, () => v.play());
      } else if (v.canPlayType('application/vnd.apple.mpegurl')) {
        v.src = url;
        v.play();
      }
    }
    function openVlc() {
      window.location.href = 'vlc://' + document.getElementById('resUrl').textContent;
    }
    async function loadSample(id, ep, q) {
      document.getElementById('movieInput').value = id;
      document.getElementById('epInput').value = ep;
      document.getElementById('qualityInput').value = q;
      await genLink();
      playVideo();
    }
  </script>
</body>
</html>`;
}


// ── Web Portal UI: Subtitle Downloader Auth Gate ──────────────────────────────
function getSubAuthGateHtml(baseUrl) {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title>RoPhim · Xác Thực Khóa Phụ Đề</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: #07080c;
      color: #e2e8f0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 1.5rem;
    }
    .auth-card {
      background: #0f121d;
      border: 1px solid #1b2234;
      border-radius: 1.25rem;
      padding: 2.5rem 2rem;
      max-width: 440px;
      width: 100%;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.7);
      text-align: center;
    }
    .auth-icon {
      font-size: 3rem;
      margin-bottom: 1rem;
      display: inline-block;
    }
    h1 {
      font-size: 1.5rem;
      font-weight: 700;
      color: #fff;
      margin-bottom: 0.5rem;
    }
    p {
      color: #94a3b8;
      font-size: 0.925rem;
      line-height: 1.5;
      margin-bottom: 1.75rem;
    }
    .input-group {
      position: relative;
      margin-bottom: 1.25rem;
      text-align: left;
    }
    label {
      display: block;
      font-size: 0.8rem;
      font-weight: 600;
      color: #cbd5e1;
      margin-bottom: 0.5rem;
      text-transform: uppercase;
      letter-spacing: 0.05em;
    }
    input {
      width: 100%;
      background: #07080c;
      border: 1px solid #2d3748;
      border-radius: 0.75rem;
      padding: 0.85rem 1rem;
      color: #fff;
      font-size: 0.95rem;
      outline: none;
      transition: all 0.2s;
    }
    input:focus {
      border-color: #3b82f6;
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.2);
    }
    .btn-submit {
      width: 100%;
      background: linear-gradient(135deg, #3b82f6 0%, #1d4ed8 100%);
      color: #fff;
      border: none;
      border-radius: 0.75rem;
      padding: 0.85rem 1rem;
      font-size: 1rem;
      font-weight: 600;
      cursor: pointer;
      transition: opacity 0.2s, transform 0.1s;
    }
    .btn-submit:hover { opacity: 0.95; }
    .btn-submit:active { transform: scale(0.98); }
    .auth-hint {
      margin-top: 1.5rem;
      font-size: 0.825rem;
      color: #64748b;
      line-height: 1.5;
    }
    .error-msg {
      color: #ef4444;
      font-size: 0.85rem;
      margin-top: 0.5rem;
      display: none;
    }
  </style>
</head>
<body>
  <div class="auth-card">
    <div class="auth-icon">🔐</div>
    <h1>RoPhim Subtitle Portal</h1>
    <p>Trang tải phụ đề tiếng Việt chuẩn UTF-8 (.SRT) được bảo vệ bằng Secret Key.</p>
    <div class="input-group">
      <label for="keyInput">Secret Key Truy Cập</label>
      <input type="password" id="keyInput" placeholder="Nhập Secret Key..." autocomplete="current-password" autofocus />
      <div id="errMsg" class="error-msg">Secret Key không chính xác. Vui lòng thử lại!</div>
    </div>
    <button class="btn-submit" id="btnSubmit" onclick="verifyKey()">Truy Cập</button>
    <div class="auth-hint">
      💡 Mẹo: Huynh đài có thể lưu link <code>/sub?key=...</code> để vào thẳng lần sau mà không cần gõ key.
    </div>
  </div>
  <script>
    const saved = localStorage.getItem('rophim_sub_key');
    if (saved) {
      window.location.replace('${baseUrl}/sub?key=' + encodeURIComponent(saved));
    }

    async function verifyKey() {
      const key = document.getElementById('keyInput').value.trim();
      const btn = document.getElementById('btnSubmit');
      const err = document.getElementById('errMsg');
      if (!key) return;
      btn.disabled = true;
      btn.textContent = 'Đang kiểm tra...';
      err.style.display = 'none';

      try {
        const res = await fetch('${baseUrl}/api/sub/verify-key?key=' + encodeURIComponent(key));
        const data = await res.json();
        if (data.valid) {
          localStorage.setItem('rophim_sub_key', key);
          window.location.replace('${baseUrl}/sub?key=' + encodeURIComponent(key));
        } else {
          err.style.display = 'block';
          btn.disabled = false;
          btn.textContent = 'Truy Cập';
        }
      } catch (e) {
        err.textContent = 'Lỗi kết nối. Vui lòng thử lại!';
        err.style.display = 'block';
        btn.disabled = false;
        btn.textContent = 'Truy Cập';
      }
    }

    document.getElementById('keyInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') verifyKey();
    });
  </script>
</body>
</html>`;
}


// ── Web Portal UI: RoPhim Subtitle Downloader Main Web App ───────────────────
function getSubDownloaderHtml(baseUrl, masterToken = MASTER_TOKEN) {
  return `<!DOCTYPE html>
<html lang="vi">
<head>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0, maximum-scale=1.0, user-scalable=no"/>
  <title>RoPhim · Tải Phụ Đề Chuẩn SRT (Vietsub UTF-8)</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --bg: #07080c;
      --card-bg: #0f121d;
      --card-hover: #141926;
      --border: #1b2234;
      --border-focus: #3b82f6;
      --text: #f8fafc;
      --text-muted: #94a3b8;
      --accent: #3b82f6;
      --accent-hover: #2563eb;
      --success: #10b981;
      --success-bg: rgba(16, 185, 129, 0.15);
      --danger: #ef4444;
      --radius: 1rem;
    }
    body {
      background: var(--bg);
      color: var(--text);
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
      min-height: 100vh;
      display: flex;
      flex-direction: column;
      line-height: 1.5;
      -webkit-font-smoothing: antialiased;
    }
    header {
      background: rgba(15, 18, 29, 0.8);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border);
      padding: 0.875rem 1.5rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
      position: sticky;
      top: 0;
      z-index: 50;
    }
    .brand {
      display: flex;
      align-items: center;
      gap: 0.625rem;
      text-decoration: none;
      color: var(--text);
    }
    .brand-icon {
      font-size: 1.5rem;
    }
    .brand-text {
      font-size: 1.05rem;
      font-weight: 700;
      letter-spacing: -0.02em;
    }
    .brand-tag {
      background: rgba(59, 130, 246, 0.15);
      color: #60a5fa;
      border: 1px solid rgba(59, 130, 246, 0.3);
      padding: 0.15rem 0.5rem;
      border-radius: 9999px;
      font-size: 0.7rem;
      font-weight: 600;
    }
    .header-actions {
      display: flex;
      align-items: center;
      gap: 0.75rem;
    }
    .btn-ghost {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--text-muted);
      border-radius: 0.5rem;
      padding: 0.35rem 0.75rem;
      font-size: 0.8rem;
      cursor: pointer;
      transition: all 0.2s;
    }
    .btn-ghost:hover {
      border-color: #475569;
      color: var(--text);
    }
    main {
      flex: 1;
      max-width: 900px;
      width: 100%;
      margin: 0 auto;
      padding: 2rem 1.25rem 4rem;
    }
    .hero {
      text-align: center;
      margin-bottom: 2rem;
    }
    .hero h1 {
      font-size: 2rem;
      font-weight: 800;
      letter-spacing: -0.03em;
      margin-bottom: 0.5rem;
      background: linear-gradient(135deg, #fff 40%, #94a3b8 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .hero p {
      color: var(--text-muted);
      font-size: 0.95rem;
      max-width: 600px;
      margin: 0 auto;
    }
    .search-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 1.5rem;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.5);
      margin-bottom: 1.75rem;
    }
    .input-wrapper {
      display: flex;
      gap: 0.625rem;
      position: relative;
    }
    .search-input {
      flex: 1;
      background: #07080c;
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding: 0.875rem 1.125rem;
      color: var(--text);
      font-size: 1rem;
      outline: none;
      transition: all 0.2s;
    }
    .search-input:focus {
      border-color: var(--border-focus);
      box-shadow: 0 0 0 3px rgba(59, 130, 246, 0.2);
    }
    .btn-paste {
      background: #1e2436;
      color: #cbd5e1;
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding: 0 1rem;
      font-size: 0.85rem;
      font-weight: 600;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.35rem;
      transition: all 0.2s;
      white-space: nowrap;
    }
    .btn-paste:hover {
      background: #283149;
      color: #fff;
    }
    .btn-search {
      background: linear-gradient(135deg, var(--accent) 0%, var(--accent-hover) 100%);
      color: #fff;
      border: none;
      border-radius: 0.75rem;
      padding: 0 1.5rem;
      font-size: 1rem;
      font-weight: 700;
      cursor: pointer;
      display: flex;
      align-items: center;
      gap: 0.5rem;
      transition: all 0.2s;
      white-space: nowrap;
    }
    .btn-search:hover {
      opacity: 0.95;
      transform: translateY(-1px);
    }
    .btn-search:active {
      transform: translateY(0);
    }
    .btn-search:disabled {
      opacity: 0.6;
      cursor: not-allowed;
      transform: none;
    }
    .chips-group {
      display: flex;
      align-items: center;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-top: 1rem;
    }
    .chip-label {
      font-size: 0.8rem;
      color: var(--text-muted);
    }
    .chip {
      background: #141926;
      border: 1px solid var(--border);
      border-radius: 9999px;
      padding: 0.25rem 0.75rem;
      font-size: 0.775rem;
      color: #cbd5e1;
      cursor: pointer;
      transition: all 0.15s;
    }
    .chip:hover {
      background: #1e2538;
      border-color: #3b82f6;
      color: #fff;
    }
    .alert-box {
      background: rgba(239, 68, 68, 0.12);
      border: 1px solid rgba(239, 68, 68, 0.3);
      color: #fca5a5;
      border-radius: 0.75rem;
      padding: 0.875rem 1rem;
      font-size: 0.9rem;
      margin-bottom: 1.5rem;
      display: none;
      align-items: center;
      gap: 0.5rem;
    }
    .skeleton-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 1.5rem;
      display: none;
      animation: pulse 1.5s infinite;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; }
      50% { opacity: 0.5; }
    }
    .movie-card {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 1.5rem;
      display: none;
      gap: 1.5rem;
      box-shadow: 0 10px 30px -5px rgba(0, 0, 0, 0.6);
      margin-bottom: 1.75rem;
    }
    .movie-poster-box {
      width: 140px;
      flex-shrink: 0;
    }
    .movie-poster {
      width: 100%;
      aspect-ratio: 2/3;
      object-fit: cover;
      border-radius: 0.75rem;
      border: 1px solid var(--border);
      background: #141926;
    }
    .movie-info {
      flex: 1;
      display: flex;
      flex-direction: column;
    }
    .movie-title {
      font-size: 1.45rem;
      font-weight: 700;
      color: #fff;
      margin-bottom: 0.25rem;
    }
    .movie-sub-title {
      color: var(--text-muted);
      font-size: 0.95rem;
      margin-bottom: 0.875rem;
    }
    .badges-row {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      margin-bottom: 1.25rem;
    }
    .badge {
      background: #181f30;
      border: 1px solid var(--border);
      color: #cbd5e1;
      border-radius: 0.375rem;
      padding: 0.2rem 0.55rem;
      font-size: 0.75rem;
      font-weight: 600;
    }
    .badge-accent {
      background: rgba(59, 130, 246, 0.2);
      border-color: rgba(59, 130, 246, 0.4);
      color: #60a5fa;
    }
    .movie-actions {
      margin-top: auto;
      display: flex;
      flex-wrap: wrap;
      gap: 0.625rem;
    }
    .btn-action {
      background: var(--accent);
      color: #fff;
      border: none;
      border-radius: 0.625rem;
      padding: 0.625rem 1.125rem;
      font-size: 0.875rem;
      font-weight: 600;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 0.45rem;
      text-decoration: none;
      transition: all 0.2s;
    }
    .btn-action:hover {
      background: var(--accent-hover);
      transform: translateY(-1px);
    }
    .btn-action-green {
      background: linear-gradient(135deg, #10b981 0%, #059669 100%);
    }
    .btn-action-green:hover {
      opacity: 0.95;
    }
    .btn-action-outline {
      background: transparent;
      border: 1px solid var(--border);
      color: #cbd5e1;
    }
    .btn-action-outline:hover {
      background: #1a2236;
      color: #fff;
      border-color: #475569;
    }
    .series-section {
      background: var(--card-bg);
      border: 1px solid var(--border);
      border-radius: var(--radius);
      padding: 1.5rem;
      display: none;
    }
    .series-header {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-bottom: 1.25rem;
    }
    .series-header h3 {
      font-size: 1.15rem;
      font-weight: 700;
      color: #fff;
    }
    .episodes-grid {
      display: grid;
      grid-template-columns: repeat(auto-fill, minmax(135px, 1fr));
      gap: 0.75rem;
    }
    .ep-card {
      background: #090b12;
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding: 0.875rem 0.75rem;
      display: flex;
      flex-direction: column;
      gap: 0.625rem;
      text-align: center;
      transition: all 0.2s;
    }
    .ep-card:hover {
      border-color: #3b82f6;
      background: #0e121d;
      transform: translateY(-2px);
    }
    .ep-title {
      font-size: 0.9rem;
      font-weight: 700;
      color: #fff;
    }
    .ep-actions {
      display: flex;
      gap: 0.35rem;
    }
    .btn-ep-download {
      flex: 1;
      background: rgba(59, 130, 246, 0.15);
      border: 1px solid rgba(59, 130, 246, 0.35);
      color: #60a5fa;
      border-radius: 0.5rem;
      padding: 0.4rem 0.25rem;
      font-size: 0.775rem;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.2rem;
      transition: all 0.15s;
    }
    .btn-ep-download:hover {
      background: var(--accent);
      color: #fff;
      border-color: var(--accent);
    }
    .btn-ep-preview {
      background: transparent;
      border: 1px solid var(--border);
      color: var(--text-muted);
      border-radius: 0.5rem;
      padding: 0.4rem 0.5rem;
      font-size: 0.775rem;
      cursor: pointer;
      transition: all 0.15s;
    }
    .btn-ep-preview:hover {
      background: #1e2436;
      color: #fff;
    }
    .modal-overlay {
      position: fixed;
      inset: 0;
      background: rgba(0, 0, 0, 0.8);
      backdrop-filter: blur(8px);
      -webkit-backdrop-filter: blur(8px);
      display: none;
      align-items: center;
      justify-content: center;
      padding: 1.25rem;
      z-index: 100;
    }
    .modal-content {
      background: #0f121d;
      border: 1px solid var(--border);
      border-radius: 1.25rem;
      max-width: 680px;
      width: 100%;
      max-height: 85vh;
      display: flex;
      flex-direction: column;
      box-shadow: 0 25px 50px -12px rgba(0, 0, 0, 0.8);
    }
    .modal-header {
      padding: 1.25rem 1.5rem;
      border-bottom: 1px solid var(--border);
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .modal-header h3 {
      font-size: 1.1rem;
      font-weight: 700;
      color: #fff;
    }
    .btn-close {
      background: transparent;
      border: none;
      color: var(--text-muted);
      font-size: 1.5rem;
      cursor: pointer;
      line-height: 1;
    }
    .btn-close:hover { color: #fff; }
    .modal-body {
      flex: 1;
      padding: 1.25rem 1.5rem;
      overflow-y: auto;
    }
    .preview-box {
      background: #07080c;
      border: 1px solid var(--border);
      border-radius: 0.75rem;
      padding: 1rem;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 0.85rem;
      color: #cbd5e1;
      white-space: pre-wrap;
      word-break: break-word;
      line-height: 1.6;
      max-height: 50vh;
      overflow-y: auto;
    }
    .modal-footer {
      padding: 1rem 1.5rem;
      border-top: 1px solid var(--border);
      display: flex;
      justify-content: flex-end;
      gap: 0.75rem;
    }
    .toast {
      position: fixed;
      bottom: 2rem;
      left: 50%;
      transform: translateX(-50%) translateY(100px);
      background: #1e2436;
      border: 1px solid #3b82f6;
      color: #fff;
      padding: 0.65rem 1.25rem;
      border-radius: 9999px;
      font-size: 0.875rem;
      font-weight: 600;
      box-shadow: 0 10px 25px -5px rgba(0, 0, 0, 0.7);
      transition: transform 0.3s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.3s;
      opacity: 0;
      pointer-events: none;
      z-index: 200;
    }
    .toast.show {
      transform: translateX(-50%) translateY(0);
      opacity: 1;
    }
    @media (max-width: 640px) {
      .input-wrapper { flex-direction: column; }
      .btn-search, .btn-paste { padding: 0.75rem; justify-content: center; }
      .movie-card { flex-direction: column; align-items: center; text-align: center; }
      .movie-poster-box { width: 160px; }
      .badges-row { justify-content: center; }
      .movie-actions { justify-content: center; }
      .episodes-grid { grid-template-columns: repeat(3, 1fr); gap: 0.5rem; }
    }
  </style>
</head>
<body>
  <header>
    <a href="${baseUrl}/sub" class="brand">
      <span class="brand-icon">🎬</span>
      <span class="brand-text">RoPhim Sub Downloader</span>
      <span class="brand-tag">Edge 24/7</span>
    </a>
    <div class="header-actions">
      <button class="btn-ghost" onclick="changeKey()">🔑 Đổi Key</button>
    </div>
  </header>

  <main>
    <div class="hero">
      <h1>Tải Phụ Đề RoPhim Chuẩn SRT</h1>
      <p>Tự động giải mã AES-256-GCM và khử hoán vị font tiếng Việt UTF-8 nguyên bản 100%.</p>
    </div>

    <div class="search-card">
      <div class="input-wrapper">
        <input type="text" id="searchInput" class="search-input" placeholder="Dán ID RoPhim (vd: PzD7PnW4, EgZK2KWx), link rophim.stream, hoặc IMDb tt..." autofocus />
        <button class="btn-paste" onclick="pasteFromClipboard()">📋 Dán</button>
        <button class="btn-search" id="btnSearch" onclick="searchMovie()">
          <span id="searchIcon">🔍</span>
          <span id="searchText">Tìm Phim & Lấy Sub</span>
        </button>
      </div>
      <div class="chips-group">
        <span class="chip-label">Gợi ý mẫu:</span>
        <button class="chip" onclick="fillInput('EgZK2KWx')">Avatar 2 (EgZK2KWx)</button>
        <button class="chip" onclick="fillInput('PzD7PnW4')">Bốn Bàn Tay (PzD7PnW4)</button>
        <button class="chip" onclick="fillInput('tt5884796')">IMDb (tt5884796)</button>
      </div>
    </div>

    <div id="alertBox" class="alert-box">
      <span>⚠️</span>
      <span id="alertMsg">Có lỗi xảy ra</span>
    </div>

    <div id="skeletonCard" class="skeleton-card">
      <div style="height: 180px; background: #141926; border-radius: 0.75rem;"></div>
    </div>

    <div id="movieCard" class="movie-card">
      <div class="movie-poster-box">
        <img id="moviePoster" class="movie-poster" src="" alt="Poster" />
      </div>
      <div class="movie-info">
        <h2 id="movieTitle" class="movie-title">Tên Phim</h2>
        <div id="movieSubTitle" class="movie-sub-title">Original Title</div>
        <div class="badges-row">
          <span id="badgeYear" class="badge">2026</span>
          <span id="badgeType" class="badge badge-accent">Phim Lẻ</span>
          <span id="badgeEps" class="badge" style="display: none;">1 Tập</span>
        </div>
        <div id="movieActions" class="movie-actions">
          <!-- Các nút tải phim lẻ được render ở đây -->
        </div>
      </div>
    </div>

    <div id="seriesSection" class="series-section">
      <div class="series-header">
        <h3>Danh Sách Các Tập</h3>
        <span id="seriesCount" style="color: var(--text-muted); font-size: 0.85rem;">0 tập</span>
      </div>
      <div id="episodesGrid" class="episodes-grid">
        <!-- Grid các tập phim bộ -->
      </div>
    </div>
  </main>

  <div id="previewModal" class="modal-overlay" onclick="closeModalOnBackdrop(event)">
    <div class="modal-content">
      <div class="modal-header">
        <h3 id="modalTitle">Xem Trước Phụ Đề</h3>
        <button class="btn-close" onclick="closePreviewModal()">&times;</button>
      </div>
      <div class="modal-body">
        <div id="previewContent" class="preview-box">Đang tải nội dung...</div>
      </div>
      <div class="modal-footer">
        <button class="btn-action btn-action-outline" onclick="copyPreviewText()">📋 Sao Chép</button>
        <a id="modalDownloadBtn" class="btn-action btn-action-green" href="#" download>📥 Tải File (.SRT)</a>
        <button class="btn-ghost" onclick="closePreviewModal()">Đóng</button>
      </div>
    </div>
  </div>

  <div id="toast" class="toast">Đã sao chép!</div>

  <script>
    const BASE_URL = (typeof window !== 'undefined' && window.location.origin) ? window.location.origin : '${baseUrl}';
    let currentKey = '';
    let currentMovie = null;

    function cleanInputId(raw) {
      if (!raw || typeof raw !== 'string') return '';
      let s = raw.trim();
      if (s.includes('://')) {
        try {
          const u = new URL(s);
          s = u.pathname;
        } catch (_) {
          s = s.split('?')[0].split('#')[0];
        }
      }
      s = s.replace(/^(movie:|series:|rophim:|tmdb:)+/i, '');
      if (s.includes('/')) {
        const parts = s.split('/').filter(Boolean);
        s = parts.pop() || '';
      }
      if (s.includes(':')) s = s.split(':')[0];
      if (s.includes('.')) {
        const parts = s.split('.');
        s = parts[parts.length - 1];
      }
      return s.trim();
    }

    // Khởi tạo key
    function initKey() {
      const urlParams = new URLSearchParams(window.location.search);
      const urlKey = urlParams.get('key') || urlParams.get('token');
      if (urlKey) {
        currentKey = urlKey;
        try { localStorage.setItem('rophim_sub_key', urlKey); } catch (_) {}
      } else {
        try {
          currentKey = localStorage.getItem('rophim_sub_key') || '${masterToken}';
        } catch (_) {
          currentKey = '${masterToken}';
        }
      }
    }
    initKey();

    function changeKey() {
      const newKey = prompt('Nhập Secret Key mới:', currentKey);
      if (newKey !== null && newKey.trim() !== '') {
        currentKey = newKey.trim();
        try { localStorage.setItem('rophim_sub_key', currentKey); } catch (_) {}
        window.location.href = BASE_URL + '/sub?key=' + encodeURIComponent(currentKey);
      }
    }

    function showToast(msg) {
      const t = document.getElementById('toast');
      t.textContent = msg;
      t.classList.add('show');
      setTimeout(() => t.classList.remove('show'), 2500);
    }

    function fillInput(val) {
      document.getElementById('searchInput').value = val;
      searchMovie();
    }

    async function pasteFromClipboard() {
      try {
        const text = await navigator.clipboard.readText();
        if (text) {
          document.getElementById('searchInput').value = text.trim();
          searchMovie();
        }
      } catch (err) {
        showToast('Vui lòng cấp quyền dán từ clipboard hoặc dán thủ công');
      }
    }

    function showAlert(msg) {
      const b = document.getElementById('alertBox');
      const m = document.getElementById('alertMsg');
      m.textContent = msg;
      b.style.display = 'flex';
      document.getElementById('skeletonCard').style.display = 'none';
      document.getElementById('movieCard').style.display = 'none';
      document.getElementById('seriesSection').style.display = 'none';
    }

    function hideAlert() {
      document.getElementById('alertBox').style.display = 'none';
    }

    async function searchMovie() {
      const rawQuery = document.getElementById('searchInput').value.trim();
      const query = cleanInputId(rawQuery);
      if (!query) {
        showAlert('Vui lòng nhập ID phim, URL RoPhim, hoặc IMDb ID!');
        return;
      }

      hideAlert();
      const btn = document.getElementById('btnSearch');
      const text = document.getElementById('searchText');
      const icon = document.getElementById('searchIcon');
      btn.disabled = true;
      text.textContent = 'Đang phân tích...';
      icon.textContent = '⏳';

      document.getElementById('skeletonCard').style.display = 'block';
      document.getElementById('movieCard').style.display = 'none';
      document.getElementById('seriesSection').style.display = 'none';

      try {
        const res = await fetch(BASE_URL + '/api/sub/info?id=' + encodeURIComponent(query) + '&token=' + encodeURIComponent(currentKey));
        const data = await res.json();

        if (!res.ok || !data.success || !data.movie) {
          showAlert(data.error || 'Không tìm thấy phim trên RoPhim!');
          return;
        }

        renderMovie(data.movie);
      } catch (err) {
        showAlert('Lỗi kết nối khi tra cứu: ' + err.message);
      } finally {
        btn.disabled = false;
        text.textContent = 'Tìm Phim & Lấy Sub';
        icon.textContent = '🔍';
        document.getElementById('skeletonCard').style.display = 'none';
      }
    }

    function renderMovie(movie) {
      currentMovie = movie;
      document.getElementById('movieTitle').textContent = movie.title;
      document.getElementById('movieSubTitle').textContent = movie.original_title || movie.english_title || '';
      document.getElementById('badgeYear').textContent = movie.year || 'N/A';
      document.getElementById('badgeType').textContent = movie.isSeries ? 'Phim Bộ' : 'Phim Lẻ';

      const poster = document.getElementById('moviePoster');
      if (movie.poster) {
        poster.src = movie.poster;
        poster.style.display = 'block';
      } else {
        poster.style.display = 'none';
      }

      document.getElementById('movieCard').style.display = 'flex';

      const actions = document.getElementById('movieActions');
      actions.innerHTML = '';

      if (!movie.isSeries) {
        // Phim lẻ: Hiện nút tải Vietsub .SRT và .VTT
        const srtDownloadUrl = BASE_URL + '/api/sub/download?id=' + encodeURIComponent(movie.id) + '&format=srt&token=' + encodeURIComponent(currentKey);
        const vttDownloadUrl = BASE_URL + '/api/sub/download?id=' + encodeURIComponent(movie.id) + '&format=vtt&token=' + encodeURIComponent(currentKey);

        actions.innerHTML = \`
          <a class="btn-action btn-action-green" href="\${srtDownloadUrl}" download>
            <span>📥</span> Tải Vietsub (.SRT)
          </a>
          <a class="btn-action btn-action-outline" href="\${vttDownloadUrl}" download>
            <span>📄</span> Tải .VTT
          </a>
          <button class="btn-action btn-action-outline" onclick="previewSub('\${movie.id}', 1, 1, '\${escapeHtml(movie.title)}')">
            <span>👁</span> Xem Trước
          </button>
          <button class="btn-action btn-action-outline" onclick="copySubText('\${movie.id}', 1, 1)">
            <span>📋</span> Sao Chép SRT
          </button>
        \`;
        document.getElementById('seriesSection').style.display = 'none';
      } else {
        // Phim bộ: Hiện số tập và Grid các tập
        const eps = movie.episodes || [];
        document.getElementById('badgeEps').textContent = eps.length + ' Tập';
        document.getElementById('badgeEps').style.display = 'inline-block';
        document.getElementById('seriesCount').textContent = eps.length + ' tập';

        actions.innerHTML = \`
          <span style="font-size: 0.9rem; color: var(--text-muted); align-self: center;">
            Chọn tập bên dưới để tải file .srt tương ứng:
          </span>
        \`;

        const grid = document.getElementById('episodesGrid');
        grid.innerHTML = '';

        eps.forEach(ep => {
          const epNum = ep.episode || 1;
          const sNum = ep.season || 1;
          const srtUrl = BASE_URL + '/api/sub/download?id=' + encodeURIComponent(movie.id) + '&season=' + sNum + '&episode=' + epNum + '&format=srt&token=' + encodeURIComponent(currentKey);

          const card = document.createElement('div');
          card.className = 'ep-card';
          card.innerHTML = \`
            <div class="ep-title">\${escapeHtml(ep.title || 'Tập ' + epNum)}</div>
            <div class="ep-actions">
              <a class="btn-ep-download" href="\${srtUrl}" download title="Tải file SRT tập này">
                <span>📥</span> .SRT
              </a>
              <button class="btn-ep-preview" onclick="previewSub('\${movie.id}', \${sNum}, \${epNum}, '\${escapeHtml(movie.title)} - \${escapeHtml(ep.title)}')">
                👁
              </button>
            </div>
          \`;
          grid.appendChild(card);
        });

        document.getElementById('seriesSection').style.display = 'block';
      }
    }

    async function previewSub(movieId, season, episode, label) {
      document.getElementById('modalTitle').textContent = 'Xem Trước Phụ Đề · ' + label;
      document.getElementById('previewContent').textContent = 'Đang tải và giải mã phụ đề...';
      const downloadBtn = document.getElementById('modalDownloadBtn');
      const downloadUrl = BASE_URL + '/api/sub/download?id=' + encodeURIComponent(movieId) + '&season=' + season + '&episode=' + episode + '&format=srt&token=' + encodeURIComponent(currentKey);
      downloadBtn.href = downloadUrl;
      downloadBtn.style.opacity = '1';
      downloadBtn.innerHTML = '<span>📥</span> Tải File Vietsub (.SRT)';
      document.getElementById('previewModal').style.display = 'flex';

      try {
        const res = await fetch(BASE_URL + '/api/sub/preview?id=' + encodeURIComponent(movieId) + '&season=' + season + '&episode=' + episode + '&token=' + encodeURIComponent(currentKey));
        const data = await res.json();
        if (data.success && data.preview) {
          if (data.isHardsub) {
            document.getElementById('previewContent').textContent = data.preview;
            downloadBtn.style.opacity = '0.6';
            downloadBtn.innerHTML = '<span>⚠️</span> Phim Sub Cứng';
          } else {
            downloadBtn.style.opacity = '1';
            downloadBtn.innerHTML = '<span>📥</span> Tải File Vietsub (.SRT)';
            document.getElementById('previewContent').textContent = data.preview + (data.totalLines > 100 ? '\\n\\n... (Đã cắt bớt để xem trước - Tải file để xem trọn vẹn ' + data.totalLines + ' dòng) ...' : '');
          }
        } else {
          document.getElementById('previewContent').textContent = data.error || 'Không tìm thấy nội dung phụ đề cho tập này.';
        }
      } catch (err) {
        document.getElementById('previewContent').textContent = 'Lỗi tải preview: ' + err.message;
      }
    }

    async function copySubText(movieId, season, episode) {
      showToast('Đang tải nội dung phụ đề...');
      try {
        const res = await fetch(BASE_URL + '/api/sub/download?id=' + encodeURIComponent(movieId) + '&season=' + season + '&episode=' + episode + '&format=srt&token=' + encodeURIComponent(currentKey));
        if (res.ok) {
          const text = await res.text();
          await navigator.clipboard.writeText(text);
          showToast('✅ Đã sao chép toàn bộ phụ đề SRT vào bộ nhớ tạm!');
        } else {
          showToast('❌ Lỗi tải nội dung phụ đề');
        }
      } catch (err) {
        showToast('❌ Không thể sao chép: ' + err.message);
      }
    }

    function copyPreviewText() {
      const text = document.getElementById('previewContent').textContent;
      navigator.clipboard.writeText(text).then(() => {
        showToast('✅ Đã sao chép nội dung xem trước!');
      });
    }

    function closePreviewModal() {
      document.getElementById('previewModal').style.display = 'none';
    }

    function closeModalOnBackdrop(e) {
      if (e.target.id === 'previewModal') closePreviewModal();
    }

    function escapeHtml(str) {
      if (!str) return '';
      return String(str).replace(/[&<>"']/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[m]));
    }

    document.getElementById('searchInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') searchMovie();
    });
  </script>
</body>
</html>`;
}


// ── Cloudflare Worker Main Fetch Router ───────────────────────────────────────
export default {
  async fetch(request, env = {}, ctx = {}) {
    const url = new URL(request.url);
    const host = (request.headers.get('x-forwarded-host') || url.host || '').toLowerCase();

    const proto = request.headers.get('x-forwarded-proto') || (url.protocol ? url.protocol.replace(':', '') : 'https');
    const workerBase = env.BASE_URL || `${proto}://${host}`;
    const clientIp = getClientIp(request);
    const masterToken = env.MASTER_TOKEN || '';
    const hmacSecret = env.HMAC_SECRET || '';
    const webPassword = env.WEB_PASSWORD || '';

    // 0. CORS Preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    const path = url.pathname;

    // 1. Health Check (Public)
    if (path === '/health') {
      return jsonResponse({
        status: 'ok',
        runtime: 'cloudflare-workers-edge',
        platform: 'AS13335',
        streamProtection: 'active',
        rateLimiter: 'active',
        authPortal: 'active'
      });
    }

    // 2. Scraper Shield: Chặn scraper bot trên web portal nếu không có token hoặc session
    if (path !== '/' && path !== '/health' && path !== '/api/login' && path !== '/login' && path !== '/logout' && path !== '/api/logout' && !path.startsWith('/sub') && !path.startsWith('/api/sub/')) {
      const scraperCheck = verifyScraperProtection(request, masterToken);
      if (!scraperCheck.allowed) {
        return jsonResponse({
          error: 'Access Denied',
          code: 'ERR_BLOCKED_SCRAPER',
          message: scraperCheck.message
        }, 403);
      }
    }

    // 3. Web Login Gate: POST /api/login & POST /login
    if (path === '/api/login' || path === '/login') {
      if (request.method === 'POST') {
        const rateCheck = checkRateLimit('auth', clientIp);
        if (!rateCheck.allowed) {
          return jsonResponse({
            error: 'Too Many Requests',
            code: 'ERR_RATE_LIMIT_EXCEEDED',
            message: rateCheck.message,
            retryAfter: rateCheck.retryAfter
          }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
        }

        let inputPassword = '';
        const cType = request.headers.get('content-type') || '';
        if (cType.includes('application/json')) {
          try {
            const body = await request.json();
            inputPassword = body.password || '';
          } catch (_) {}
        } else {
          try {
            const form = await request.formData();
            inputPassword = form.get('password') || '';
          } catch (_) {}
        }

        if (webPassword && inputPassword === webPassword) {
          recordLoginSuccess(clientIp);
          const cookieVal = await createSessionCookie(hmacSecret);
          const isHttps = url.protocol === 'https:';
          const headers = new Headers(corsHeaders());
          if (isHttps) {
            headers.append('Set-Cookie', `${SESSION_COOKIE_NAME}=${cookieVal}; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`);
          }
          headers.append('Set-Cookie', `${FALLBACK_COOKIE_NAME}=${cookieVal}; Path=/; Max-Age=2592000; HttpOnly;${isHttps ? ' Secure;' : ''} SameSite=Strict`);

          if (cType.includes('application/json') || path === '/api/login') {
            headers.set('Content-Type', 'application/json; charset=utf-8');
            return new Response(JSON.stringify({
              success: true,
              message: 'Đăng nhập thành công',
              token: masterToken
            }), {
              status: 200,
              headers
            });
          } else {
            headers.set('Location', '/');
            return new Response(null, {
              status: 302,
              headers
            });
          }
        } else {
          recordLoginFailure(clientIp);
          if (cType.includes('application/json') || path === '/api/login') {
            return jsonResponse({
              error: 'Sai mật khẩu truy cập',
              code: 'ERR_INVALID_PASSWORD'
            }, 401);
          } else {
            return new Response(null, {
              status: 302,
              headers: {
                'Location': '/?error=1'
              }
            });
          }
        }
      }
    }

    // 4. Web Logout: GET /logout & POST /api/logout
    if (path === '/logout' || path === '/api/logout') {
      const headers = new Headers(corsHeaders());
      headers.append('Set-Cookie', `${SESSION_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Strict`);
      headers.append('Set-Cookie', `${FALLBACK_COOKIE_NAME}=; Path=/; Max-Age=0; HttpOnly; SameSite=Strict`);
      if (request.method === 'POST' || path === '/api/logout') {
        headers.set('Content-Type', 'application/json; charset=utf-8');
        return new Response(JSON.stringify({ success: true, message: 'Đã đăng xuất' }), {
          status: 200,
          headers
        });
      } else {
        headers.set('Location', '/');
        return new Response(null, {
          status: 302,
          headers
        });
      }
    }

    // 4.5. RoPhim Subtitle Downloader Web UI & API
    if (path === '/sub' || path === '/subtitles-downloader' || path === '/subtitles') {
      const queryKey = url.searchParams.get('key') || url.searchParams.get('token');
      const isCookieAuthed = await verifySessionCookie(request, hmacSecret);
      const isKeyAuthed = (queryKey === masterToken) || (queryKey === webPassword);

      if (isCookieAuthed || isKeyAuthed) {
        return new Response(getSubDownloaderHtml(workerBase, masterToken), {
          headers: {
            ...corsHeaders(),
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store, no-cache, must-revalidate'
          }
        });
      }

      return new Response(getSubAuthGateHtml(workerBase), {
        headers: {
          ...corsHeaders(),
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store, no-cache, must-revalidate'
        }
      });
    }

    if (path === '/api/sub/verify-key') {
      const key = url.searchParams.get('key') || url.searchParams.get('token');
      const isValid = (key === masterToken) || (key === webPassword) || (await verifySessionCookie(request, hmacSecret));
      return jsonResponse({ valid: Boolean(isValid) });
    }

    if (path === '/api/sub/info') {
      const key = url.searchParams.get('key') || url.searchParams.get('token') || request.headers.get('x-addon-token');
      const isAuthed = (key === masterToken) || (key === webPassword) || (await verifySessionCookie(request, hmacSecret));
      if (!isAuthed) {
        return jsonResponse({ error: 'Unauthorized: Secret Key không hợp lệ', code: 'ERR_UNAUTHORIZED' }, 401);
      }

      const rawId = url.searchParams.get('id') || '';
      if (!rawId) return jsonResponse({ error: 'Thiếu tham số id phim' }, 400);

      let cleanId = cleanPrefixes(rawId);
      cleanId = extractMovieId(cleanId);

      let targetId = cleanId;
      if (cleanId.startsWith('tt')) {
        const mapped = await resolveImdbToRoPhim(cleanId);
        if (mapped) targetId = mapped;
        else return jsonResponse({ error: `Không tìm thấy phim tương ứng với IMDb ${cleanId} trên RoPhim` }, 404);
      } else if (!/^[a-zA-Z0-9_-]{6,16}$/.test(cleanId)) {
        const mapped = await resolveTitleToRoPhim(cleanId);
        if (mapped) targetId = mapped;
      }

      const movieId = extractMovieId(targetId);
      if (!movieId) return jsonResponse({ error: 'ID phim không hợp lệ' }, 400);

      try {
        const detailRes = await fetch(`${BASE_API}/movie/detail/${movieId}`, {
          headers: {
            'User-Agent': BROWSER_UA,
            'Referer': 'https://rophim.stream/',
            'Origin': 'https://rophim.stream'
          }
        });
        if (!detailRes.ok) return jsonResponse({ error: `Lỗi tải chi tiết phim từ RoPhim: HTTP ${detailRes.status}` }, detailRes.status);
        const detailJson = await detailRes.json();
        const detail = detailJson.data || detailJson.result || detailJson;

        const isSeries = detail.type === 2 || detail.typeMovie === 'series';
        const episodes = [];

        if (isSeries) {
          try {
            const seasonsRes = await fetch(`${BASE_API}/movie/seasons?mId=${movieId}`, {
              headers: {
                'User-Agent': BROWSER_UA,
                'Referer': 'https://rophim.stream/',
                'Origin': 'https://rophim.stream'
              }
            });
            if (seasonsRes.ok) {
              const sJson = await seasonsRes.json();
              const seasons = sJson.result || sJson.data || [];
              if (Array.isArray(seasons) && seasons.length > 0) {
                for (const s of seasons) {
                  const sNum = s.season_number || 1;
                  for (const ep of (s.episodes || [])) {
                    const epNum = ep.episode_number || 1;
                    const rawName = (ep.name || '').replace(/[\u00A0\s]+/g, ' ').trim();
                    let epTitle = `Tập ${epNum}`;
                    if (rawName && !/^episode\s*\d+$/i.test(rawName)) {
                      epTitle = rawName.replace(/^episode\s*/i, 'Tập ');
                    }
                    episodes.push({
                      season: sNum,
                      episode: epNum,
                      title: epTitle
                    });
                  }
                }
              }
            }
          } catch (e) {
            console.warn('[Seasons Fetch in Sub Info Error]', e);
          }

          if (episodes.length === 0) {
            const total = parseInt(detail.total_episodes, 10) || 1;
            for (let ep = 1; ep <= total; ep++) {
              episodes.push({ season: 1, episode: ep, title: `Tập ${ep}` });
            }
          }
        }

        const poster = normalizeImageUrl(extractItemPoster(detail), '300-0', workerBase);
        return jsonResponse({
          success: true,
          movie: {
            id: movieId,
            title: detail.title || detail.english_title || 'Không có tiêu đề',
            english_title: detail.english_title || '',
            original_title: detail.original_title || '',
            year: detail.release_date ? String(detail.release_date).slice(0, 4) : (detail.year || ''),
            poster: poster || '',
            type: isSeries ? 'series' : 'movie',
            isSeries,
            episodes
          }
        });
      } catch (err) {
        return jsonResponse({ error: `Lỗi xử lý info: ${err.message}` }, 500);
      }
    }

    if (path === '/api/sub/download') {
      const key = url.searchParams.get('key') || url.searchParams.get('token') || request.headers.get('x-addon-token');
      const isAuthed = (key === masterToken) || (key === webPassword) || (await verifySessionCookie(request, hmacSecret));
      if (!isAuthed) {
        return textResponse('Unauthorized: Secret Key không hợp lệ', 401);
      }

      const rawId = url.searchParams.get('id') || '';
      const season = parseInt(url.searchParams.get('season') || url.searchParams.get('s') || '1', 10) || 1;
      const episode = parseInt(url.searchParams.get('episode') || url.searchParams.get('ep') || '1', 10) || 1;
      const format = (url.searchParams.get('format') || 'srt').toLowerCase();

      const cleanId = extractMovieId(rawId);
      if (!cleanId) return textResponse('ID phim không hợp lệ', 400);

      try {
        const resolved = await resolveMovieStreams(cleanId, season, episode);
        if (!resolved || !resolved.subtitles || resolved.subtitles.length === 0) {
          return textResponse(`Không tìm thấy phụ đề cho phim ${cleanId} (S${season}E${episode}) trên RoPhim`, 404);
        }

        let subTrack = resolved.subtitles.find(s => 
          s.lang === 'vi' || s.lang === 'vie' || (s.name && s.name.toLowerCase().includes('việt'))
        );
        if (!subTrack) subTrack = resolved.subtitles[0];

        const cleanSub = await fetchAndDecodeSubtitle(subTrack.url, format);
        const isHardsub = isDummySubtitle(cleanSub);
        let finalContent = cleanSub;
        if (isHardsub) {
          finalContent = format === 'vtt'
            ? 'WEBVTT\n\n1\n00:00:00.000 --> 00:00:10.000\n[CẢNH BÁO: Phim này là SUB CỨNG nhúng trực tiếp vào video, RoPhim không có phụ đề rời .srt]\n'
            : '1\n00:00:00,000 --> 00:00:10,000\n[CẢNH BÁO: Phim này là SUB CỨNG nhúng trực tiếp vào video, RoPhim không có phụ đề rời .srt]\n';
        }

        const movieSlug = (resolved.slugMovie || cleanId || 'phim').replace(/[^a-zA-Z0-9_-]/g, '_');
        const ext = format === 'vtt' ? 'vtt' : 'srt';
        const filename = (resolved.episode && (season > 1 || episode > 1))
          ? `${movieSlug}_S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}.${ext}`
          : `${movieSlug}.${ext}`;

        return new Response(finalContent, {
          headers: {
            ...corsHeaders(),
            'Content-Type': format === 'vtt' ? 'text/vtt; charset=utf-8' : 'application/x-subrip; charset=utf-8',
            'Content-Disposition': `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
            'Cache-Control': 'public, max-age=86400'
          }
        });
      } catch (err) {
        return textResponse(`Lỗi tải phụ đề: ${err.message}`, 500);
      }
    }

    if (path === '/api/sub/preview') {
      const key = url.searchParams.get('key') || url.searchParams.get('token') || request.headers.get('x-addon-token');
      const isAuthed = (key === masterToken) || (key === webPassword) || (await verifySessionCookie(request, hmacSecret));
      if (!isAuthed) {
        return jsonResponse({ error: 'Unauthorized: Secret Key không hợp lệ' }, 401);
      }

      const rawId = url.searchParams.get('id') || '';
      const season = parseInt(url.searchParams.get('season') || '1', 10) || 1;
      const episode = parseInt(url.searchParams.get('episode') || '1', 10) || 1;
      const cleanId = extractMovieId(rawId);
      if (!cleanId) return jsonResponse({ error: 'ID phim không hợp lệ' }, 400);

      try {
        const resolved = await resolveMovieStreams(cleanId, season, episode);
        if (!resolved || !resolved.subtitles || resolved.subtitles.length === 0) {
          return jsonResponse({ error: 'Không tìm thấy phụ đề trên RoPhim' }, 404);
        }

        let subTrack = resolved.subtitles.find(s => 
          s.lang === 'vi' || s.lang === 'vie' || (s.name && s.name.toLowerCase().includes('việt'))
        );
        if (!subTrack) subTrack = resolved.subtitles[0];

        const cleanSrt = await fetchAndDecodeSubtitle(subTrack.url, 'srt');
        const isHardsub = isDummySubtitle(cleanSrt);
        if (isHardsub) {
          return jsonResponse({
            success: true,
            isHardsub: true,
            trackName: (subTrack.name || subTrack.lang || 'Tiếng Việt') + ' (Sub Cứng)',
            preview: '⚠️ CẢNH BÁO: Phim này dùng SUB CỨNG (Hardsub nhúng trực tiếp vào video)!\nRoPhim không lưu trữ tệp phụ đề mềm (.srt) rời cho phim này (track giữ chỗ rỗng 0 dòng thoại).',
            totalLines: 0
          });
        }

        const lines = cleanSrt.split('\n');
        const previewText = lines.slice(0, 100).join('\n');

        return jsonResponse({
          success: true,
          isHardsub: false,
          trackName: subTrack.name || subTrack.lang || 'Tiếng Việt',
          preview: previewText,
          totalLines: lines.length
        });
      } catch (err) {
        return jsonResponse({ error: `Lỗi lấy preview: ${err.message}` }, 500);
      }
    }

    // 5. Root Route: RoPhim Direct Stream & Stremio Addon (Screenshot Matching)
    if (path === '/' || path === '') {
      if (url.searchParams.get('admin') === '1' || url.searchParams.get('dashboard') === '1') {
        const isAuthed = await verifySessionCookie(request, hmacSecret);
        if (isAuthed) {
          return new Response(getDashboardHtml(workerBase, masterToken), {
            headers: {
              ...corsHeaders(),
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store, no-cache, must-revalidate'
            }
          });
        } else {
          const hasError = url.searchParams.get('error') === '1';
          return new Response(getLoginGateHtml(hasError ? 'Mật khẩu không chính xác. Vui lòng thử lại!' : ''), {
            headers: {
              ...corsHeaders(),
              'Content-Type': 'text/html; charset=utf-8',
              'Cache-Control': 'no-store, no-cache, must-revalidate'
            }
          });
        }
      }
      return new Response(getDirectStreamLandingHtml(workerBase), {
        headers: {
          ...corsHeaders(),
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'public, max-age=3600'
        }
      });
    }

    // 5.5. Admin Helper API: Ký số stream link kiểm thử Direct Play
    if (path === '/api/sign-stream') {
      const isAuthed = (await verifySessionCookie(request, hmacSecret)) || (url.searchParams.get('token') === masterToken);
      if (!isAuthed) {
        return jsonResponse({ error: 'Unauthorized: Session cookie hoặc Master Token hợp lệ được yêu cầu' }, 401);
      }
      const id = url.searchParams.get('id') || 'EgZK2KWx';
      const ep = parseInt(url.searchParams.get('ep') || '1', 10) || 1;
      const s = parseInt(url.searchParams.get('s') || '1', 10) || 1;
      const q = (url.searchParams.get('q') || '4k').toLowerCase();
      const cleanId = extractMovieId(id);
      const exp = Math.floor(Date.now() / 1000) + STREAM_TTL;
      const sig = await generateStreamSig(cleanId, s, ep, q, exp, hmacSecret);
      const signedUrl = `${workerBase}/stream/play/${cleanId}/${s}/${ep}/${q}/playlist.m3u8?exp=${exp}&sig=${sig}&token=${masterToken}`;
      return jsonResponse({ url: signedUrl, exp, sig });
    }

    // 6 & 7. Stremio Add-on Routing (Hỗ trợ cả Public Route lẫn Tokenized Route /:token/...)
    let activeSubPath = null;
    let reqToken = null;
    const tokenMatch = path.match(/^\/([^\/]+)(\/.*)$/);
    if (tokenMatch) {
      const potentialToken = tokenMatch[1];
      const subPath = tokenMatch[2];

      const isStremioRoute = (
        subPath === '/manifest.json' || subPath === '/manifest' ||
        subPath.startsWith('/catalog/') ||
        subPath.startsWith('/meta/') ||
        (subPath.startsWith('/stream/') && subPath.endsWith('.json')) ||
        subPath.startsWith('/subtitles/') ||
        subPath.startsWith('/poster') || subPath.startsWith('/image') || subPath.startsWith('/proxy/image')
      );

      if (isStremioRoute) {
        reqToken = potentialToken;
        activeSubPath = subPath;
      }
    }

    if (!activeSubPath) {
      const isPublicStremio = (
        path === '/manifest.json' || path === '/manifest' ||
        path.startsWith('/catalog/') ||
        path.startsWith('/meta/') ||
        (path.startsWith('/stream/') && path.endsWith('.json')) ||
        path.startsWith('/subtitles/') ||
        path.startsWith('/poster') || path.startsWith('/image') || path.startsWith('/proxy/image')
      );
      if (isPublicStremio) {
        activeSubPath = path;
      }
    }

    // ── Xử lý các Route Stremio Đã Được Xác Thực Token ───────────────────────
    if (activeSubPath) {
      // 7.1. Manifest
      if (activeSubPath === '/manifest.json' || activeSubPath === '/manifest') {
        return jsonResponse(MANIFEST, 200, 86400);
      }

      // 7.2. Poster Proxy kèm token
      if (activeSubPath.startsWith('/poster') || activeSubPath.startsWith('/image') || activeSubPath.startsWith('/proxy/image')) {
        const targetUrl = url.searchParams.get('url');
        if (!targetUrl) return textResponse('Missing url parameter', 400);
        if (!isAllowedProxyDomain(targetUrl)) {
          return textResponse('Target URL không hợp lệ hoặc bị chặn bởi SSRF Shield (SSRF Protection)', 403);
        }
        return await handlePosterProxy(request, targetUrl);
      }

      // 7.3. Catalog (/catalog/:type/:id.json hoặc /catalog/:type/:id/:extra.json)
      if (activeSubPath.startsWith('/catalog/')) {
        const rateCheck = checkRateLimit('catalog', clientIp);
        if (!rateCheck.allowed) {
          return jsonResponse({
            error: 'Too Many Requests',
            code: 'ERR_RATE_LIMIT_EXCEEDED',
            message: rateCheck.message,
            retryAfter: rateCheck.retryAfter
          }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
        }

        const parts = activeSubPath.replace(/^\/catalog\//, '').replace(/\.json$/i, '').split('/');
        const type = parts[0] || 'movie';
        const catId = parts[1] || 'rophim_hot';
        const extraStr = parts[2] || '';

        const searchParams = new URLSearchParams(extraStr.replace(/\+/g, '%20'));
        const searchQuery = searchParams.get('search') || url.searchParams.get('search');
        const genre = searchParams.get('genre') || url.searchParams.get('genre');
        const skip = parseInt(searchParams.get('skip') || url.searchParams.get('skip') || '0', 10);
        const page = Math.floor(skip / 20) + 1;

        try {
          let apiUrl = '';
          let sType = '';
          const genreInfo = resolveGenre(genre);
          const genreParams = genreInfo ? `&category=${encodeURIComponent(genreInfo.slug)}&genres=${encodeURIComponent(genreInfo.id)}` : '';

          if (searchQuery) {
            if (type === 'movie' || catId === 'rophim_movies' || catId === 'rophim_cinema') {
              sType = '&type=1';
            } else if (type === 'series' || catId === 'rophim_series' || catId === 'rophim_anime') {
              sType = '&type=2';
            }
            apiUrl = `${BASE_API}/movie/filterV2?q=${encodeURIComponent(searchQuery)}&page=${page}&limit=20${sType}${genreParams}`;
          } else if (catId === 'rophim_hot') {
            if (genreParams) {
              apiUrl = `${BASE_API}/movie/filterV2?sort=view&page=${page}&limit=20${genreParams}`;
            } else if (page === 1) {
              apiUrl = `${BASE_API}/movie/hot?page=1`;
            } else {
              apiUrl = `${BASE_API}/movie/filterV2?sort=view&page=${page}&limit=20`;
            }
          } else if (catId === 'rophim_cinema') {
            apiUrl = `${BASE_API}/movie/filterV2?is_shown_in_theater=1&page=${page}&limit=20${genreParams}`;
          } else if (catId === 'rophim_anime') {
            apiUrl = `${BASE_API}/movie/filterV2?genres=${genreInfo ? encodeURIComponent(genreInfo.id) : 'QyXNlerW'}&page=${page}&limit=20`;
          } else if (catId === 'rophim_series' || type === 'series') {
            apiUrl = `${BASE_API}/movie/filterV2?type=2&page=${page}&limit=20${genreParams}`;
          } else {
            apiUrl = `${BASE_API}/movie/filterV2?type=1&page=${page}&limit=20${genreParams}`;
          }

          const res = await fetch(apiUrl, {
            headers: {
              'User-Agent': BROWSER_UA,
              'Referer': 'https://rophim.stream/',
              'Origin': 'https://rophim.stream'
            }
          });

          if (!res.ok) return jsonResponse({ metas: [] });
          const data = await res.json();
          let items = [];
          if (Array.isArray(data.result?.items)) items = data.result.items;
          else if (Array.isArray(data.data?.items)) items = data.data.items;
          else if (Array.isArray(data.result)) items = data.result;
          else if (Array.isArray(data.data)) items = data.data;
          else if (Array.isArray(data)) items = data;

          if (items.length === 0 && searchQuery) {
            try {
              const apiKey = getTmdbApiKey();
              if (apiKey) {
              const tmdbSearchType = (type === 'series' || catId === 'rophim_series' || catId === 'rophim_anime') ? 'tv' : 'multi';
              const tmdbSearchUrl = `https://api.themoviedb.org/3/search/${tmdbSearchType}?api_key=${apiKey}&query=${encodeURIComponent(searchQuery)}&language=vi-VN`;
              const tRes = await fetch(tmdbSearchUrl, { headers: { 'User-Agent': BROWSER_UA } });
              if (tRes.ok) {
                const tJson = await tRes.json();
                const tResults = Array.isArray(tJson?.results) ? tJson.results : [];
                const candidateTitles = [];
                for (const r of tResults.slice(0, 4)) {
                  const viName = (r.title || r.name || '').trim();
                  const origName = (r.original_title || r.original_name || '').trim();
                  if (viName && !candidateTitles.includes(viName)) candidateTitles.push(viName);
                  if (origName && origName !== viName && !candidateTitles.includes(origName)) candidateTitles.push(origName);
                }

                for (const ct of candidateTitles) {
                  const fbUrl = `${BASE_API}/movie/filterV2?q=${encodeURIComponent(ct)}&page=1&limit=20${sType}${genreParams}`;
                  const fbRes = await fetch(fbUrl, {
                    headers: {
                      'User-Agent': BROWSER_UA,
                      'Referer': 'https://rophim.stream/',
                      'Origin': 'https://rophim.stream'
                    }
                  });
                  if (fbRes.ok) {
                    const fbJson = await fbRes.json();
                    const fbItems = fbJson?.result?.items || fbJson?.data?.items || fbJson?.data || [];
                    if (Array.isArray(fbItems) && fbItems.length > 0) {
                      items = fbItems;
                      break;
                    }
                  }
                }
              }
              }
            } catch (tmdbErr) {
              console.warn('[Catalog TMDB Fallback Error]', tmdbErr.message);
            }
          }

          const origin = url.origin || workerBase;
          const posterPrefix = `${origin}/poster?url=`;
          const metas = items.map(m => {
            const movieId = m.public_id || m._id;
            const isSeries = m.type === 2 || m.typeMovie === 'series' || type === 'series' || catId === 'rophim_series' || catId === 'rophim_anime';
            const rawPoster = normalizeImageUrl(extractItemPoster(m), '300-0');
            const rawBackdrop = normalizeImageUrl(extractItemBackdrop(m), '1280-0');

            return {
              id: `rophim:${movieId}`,
              type: isSeries ? 'series' : 'movie',
              name: m.title || m.english_title || 'Không có tiêu đề',
              poster: rawPoster ? `${posterPrefix}${encodeURIComponent(rawPoster)}` : '',
              posterShape: 'poster',
              background: rawBackdrop ? `${posterPrefix}${encodeURIComponent(rawBackdrop)}` : undefined,
              description: m.overview || '',
              releaseInfo: m.release_date ? String(m.release_date).slice(0, 4) : (m.year ? String(m.year) : ''),
              genres: Array.isArray(m.genres) ? m.genres.map(g => (typeof g === 'object' ? g.name : g)) : []
            };
          });

          return jsonResponse({ metas }, 200, 1800);
        } catch (err) {
          console.error('[Catalog Error]', err);
          return jsonResponse({ metas: [] });
        }
      }

      // 7.4. Meta (/meta/:type/:id.json)
      if (activeSubPath.startsWith('/meta/')) {
        const rateCheck = checkRateLimit('catalog', clientIp);
        if (!rateCheck.allowed) {
          return jsonResponse({
            error: 'Too Many Requests',
            code: 'ERR_RATE_LIMIT_EXCEEDED',
            message: rateCheck.message,
            retryAfter: rateCheck.retryAfter
          }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
        }

        const parts = activeSubPath.replace(/^\/meta\//, '').replace(/\.json$/i, '').split('/');
        const type = parts[0] || 'movie';
        const rawId = parts[1] || '';

        let cleanId = cleanPrefixes(rawId);
        try { cleanId = decodeURIComponent(cleanId); } catch (_) {}
        const lowerId = cleanId.toLowerCase().trim();
        const isImdb = cleanId.startsWith('tt');
        let targetId = cleanId;

        if (KNOWN_IMDB_MAP[cleanId]) {
          targetId = KNOWN_IMDB_MAP[cleanId];
        } else if (KNOWN_IMDB_MAP[lowerId]) {
          targetId = KNOWN_IMDB_MAP[lowerId];
        } else if (isImdb) {
          const imdbId = cleanId.split(':')[0];
          const mapped = await resolveImdbToRoPhim(imdbId, type);
          if (mapped) targetId = mapped;
          else return jsonResponse({ meta: null });
        } else if (!/^[a-zA-Z0-9_-]{6,16}$/.test(cleanId)) {
          const mapped = await resolveTitleToRoPhim(cleanId, type);
          if (mapped) targetId = mapped;
        }

        const movieId = extractMovieId(targetId);
        if (!movieId) return jsonResponse({ meta: null });

        try {
          const detailRes = await fetch(`${BASE_API}/movie/detail/${movieId}`, {
            headers: {
              'User-Agent': BROWSER_UA,
              'Referer': 'https://rophim.stream/',
              'Origin': 'https://rophim.stream'
            }
          });
          if (!detailRes.ok) return jsonResponse({ meta: null });
          const detailJson = await detailRes.json();
          const detail = detailJson.data || detailJson.result || detailJson;

          const isSeries = detail.type === 2 || detail.typeMovie === 'series' || type === 'series';
          const metaId = isImdb ? cleanId.split(':')[0] : (rawId.startsWith('rophim:') ? rawId : `rophim:${movieId}`);
          const origin = url.origin || workerBase;
          const posterPrefix = `${origin}/poster?url=`;
          const rawPoster = normalizeImageUrl(extractItemPoster(detail), '300-0');
          const rawBackdrop = normalizeImageUrl(extractItemBackdrop(detail), '1280-0');
          const meta = {
            id: metaId,
            type: isSeries ? 'series' : 'movie',
            name: detail.title || detail.english_title || 'Không có tiêu đề',
            poster: rawPoster ? `${posterPrefix}${encodeURIComponent(rawPoster)}` : '',
            posterShape: 'poster',
            background: rawBackdrop ? `${posterPrefix}${encodeURIComponent(rawBackdrop)}` : undefined,
            description: detail.overview || '',
            releaseInfo: detail.release_date ? String(detail.release_date).slice(0, 4) : '',
            genres: Array.isArray(detail.genres) ? detail.genres.map(g => (typeof g === 'object' ? g.name : g)) : []
          };

          if (isSeries) {
            const videos = [];
            try {
              const seasonsRes = await fetch(`${BASE_API}/movie/seasons?mId=${movieId}`, {
                headers: {
                  'User-Agent': BROWSER_UA,
                  'Referer': 'https://rophim.stream/',
                  'Origin': 'https://rophim.stream'
                }
              });
              if (seasonsRes.ok) {
                const sJson = await seasonsRes.json();
                const seasons = sJson.result || sJson.data || [];
                if (Array.isArray(seasons) && seasons.length > 0) {
                  for (const s of seasons) {
                    const sNum = s.season_number || 1;
                    for (const ep of (s.episodes || [])) {
                      const epNum = ep.episode_number || 1;
                      const videoId = isImdb ? `${cleanId.split(':')[0]}:${sNum}:${epNum}` : `rophim:${movieId}:${sNum}:${epNum}`;
                      const rawName = (ep.name || '').replace(/[\u00A0\s]+/g, ' ').trim();
                      let epTitle = `Tập ${epNum}`;
                      if (rawName && !/^episode\s*\d+$/i.test(rawName)) {
                        epTitle = rawName.replace(/^episode\s*/i, 'Tập ');
                      }
                      videos.push({
                        id: videoId,
                        title: epTitle,
                        season: sNum,
                        episode: epNum,
                        released: ep.air_date ? String(ep.air_date) : undefined,
                        thumbnail: ep.image_path ? (ep.image_path.startsWith('http') ? `${posterPrefix}${encodeURIComponent(ep.image_path)}` : normalizeImageUrl(ep.image_path, '300-0', origin)) : undefined
                      });
                    }
                  }
                }
              }
            } catch (err) {
              console.warn('[Seasons Fetch Error]', err);
            }

            if (videos.length === 0) {
              if (detail.latest_episode && typeof detail.latest_episode === 'object' && Object.keys(detail.latest_episode).length > 0) {
                for (const [sKey, maxEp] of Object.entries(detail.latest_episode)) {
                  const sNum = parseInt(sKey, 10) || 1;
                  const count = parseInt(maxEp, 10) || 1;
                  for (let ep = 1; ep <= count; ep++) {
                    const videoId = isImdb ? `${cleanId.split(':')[0]}:${sNum}:${ep}` : `rophim:${movieId}:${sNum}:${ep}`;
                    videos.push({
                      id: videoId,
                      title: `Tập ${ep}`,
                      season: sNum,
                      episode: ep
                    });
                  }
                }
              } else if (detail.total_episodes && parseInt(detail.total_episodes, 10) > 0) {
                const total = parseInt(detail.total_episodes, 10);
                const sNum = parseInt(detail.latest_season, 10) || 1;
                for (let ep = 1; ep <= total; ep++) {
                  const videoId = isImdb ? `${cleanId.split(':')[0]}:${sNum}:${ep}` : `rophim:${movieId}:${sNum}:${ep}`;
                  videos.push({
                    id: videoId,
                    title: `Tập ${ep}`,
                    season: sNum,
                    episode: ep
                  });
                }
              } else {
                const videoId = isImdb ? `${cleanId.split(':')[0]}:1:1` : `rophim:${movieId}:1:1`;
                videos.push({
                  id: videoId,
                  title: 'Tập 1',
                  season: 1,
                  episode: 1
                });
              }
            }

            videos.sort((a, b) => a.season - b.season || a.episode - b.episode);
            meta.videos = videos;
          }

          return jsonResponse({ meta }, 200, 3600);
        } catch (err) {
          console.error('[Meta Error]', err);
          return jsonResponse({ meta: null });
        }
      }

      // 7.5. Stream Resolver (/stream/:type/:id.json) — Gắn Chữ Ký Số HMAC Ngắn Hạn (Anti-Leech)
      if (activeSubPath.startsWith('/stream/') && activeSubPath.endsWith('.json')) {
        const rateCheck = checkRateLimit('stream', clientIp);
        if (!rateCheck.allowed) {
          return jsonResponse({
            error: 'Too Many Requests',
            code: 'ERR_RATE_LIMIT_EXCEEDED',
            message: rateCheck.message,
            retryAfter: rateCheck.retryAfter
          }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
        }

        const parts = activeSubPath.replace(/^\/stream\//, '').replace(/\.json$/i, '').split('/');
        const type = parts[0] || 'movie';
        let rawId = parts.length > 2 && !parts[1].includes(':')
          ? parts.slice(1).join(':')
          : (parts[1] || '');

        try { rawId = decodeURIComponent(rawId); } catch (_) {}

        const parsed = parseSeriesId(rawId);
        const season = parsed.season;
        const episode = parsed.episode;
        const baseId = parsed.movieId;

        let resolvedMovieId = baseId;
        const lowerBase = baseId.toLowerCase().trim();
        const isImdb = lowerBase.startsWith('tt');
        const isTmdb = lowerBase.startsWith('tmdb:') || /^\d+$/.test(lowerBase);

        if (KNOWN_IMDB_MAP[baseId]) {
          resolvedMovieId = KNOWN_IMDB_MAP[baseId];
        } else if (KNOWN_IMDB_MAP[lowerBase]) {
          resolvedMovieId = KNOWN_IMDB_MAP[lowerBase];
        } else if (isImdb || isTmdb) {
          const mapped = await resolveImdbToRoPhim(baseId, type);
          if (mapped) resolvedMovieId = mapped;
          else return jsonResponse({ streams: [] });
        } else if (!/^[a-zA-Z0-9_-]{6,16}$/.test(baseId)) {
          const mapped = await resolveTitleToRoPhim(baseId, type);
          if (mapped) resolvedMovieId = mapped;
        }

        const movieId = extractMovieId(resolvedMovieId);
        if (!movieId) return jsonResponse({ streams: [] });

        try {
          const resolved = await resolveMovieStreams(movieId, season, episode);
          const streams = [];
          const titlePrefix = resolved.episode?.name ? `Tập ${resolved.episode.name}` : (resolved.slugMovie || 'RoPhim');

          // Sinh chữ ký số tạm thời (TTL 4 giờ = 14,400s)
          const exp = Math.floor(Date.now() / 1000) + STREAM_TTL;
          const sig4k = resolved.variant4k ? await generateStreamSig(movieId, season, episode, '4k', exp, hmacSecret) : null;
          const sig1080p = resolved.variant1080p ? await generateStreamSig(movieId, season, episode, '1080p', exp, hmacSecret) : null;
          const sigMaster = await generateStreamSig(movieId, season, episode, 'master', exp, hmacSecret);

          // Luồng 1: 4K Ultra HD
          if (resolved.variant4k) {
            const v = resolved.variant4k;
            const playUrl = reqToken
              ? `${workerBase}/stream/play/${movieId}/${season}/${episode}/4k/playlist.m3u8?exp=${exp}&sig=${sig4k}&token=${reqToken}`
              : `${workerBase}/stream/play/${movieId}/${season}/${episode}/4k/playlist.m3u8`;
            streams.push({
              name: 'RoPhim · 4K Ultra HD [Direct]',
              title: `🔥 [4K UHD Direct] ${titlePrefix} [${v.resolution || '4K'}] + Multi-Audio\n📊 Bitrate: ${v.bitrateMbps || ''} Mbps · AAC Audio · Direct Decrypted`,
              url: playUrl,
              behaviorHints: { notWebReady: false, bingeGroup: `rophim-${movieId}` }
            });
          }

          // Luồng 2: 1080p Full HD
          if (resolved.variant1080p) {
            const v = resolved.variant1080p;
            const playUrl = reqToken
              ? `${workerBase}/stream/play/${movieId}/${season}/${episode}/1080p/playlist.m3u8?exp=${exp}&sig=${sig1080p}&token=${reqToken}`
              : `${workerBase}/stream/play/${movieId}/${season}/${episode}/1080p/playlist.m3u8`;
            streams.push({
              name: 'RoPhim · 1080p Full HD [Direct]',
              title: `⭐ [1080p FHD Direct] ${titlePrefix} [${v.resolution || '1080p'}] + Multi-Audio\n📊 Bitrate: ${v.bitrateMbps || ''} Mbps · AAC Audio · Direct Decrypted`,
              url: playUrl,
              behaviorHints: { notWebReady: false, bingeGroup: `rophim-${movieId}` }
            });
          }

          // Luồng 3: Auto HLS [Adaptive]
          const masterPlayUrl = reqToken
            ? `${workerBase}/stream/play/${movieId}/${season}/${episode}/master/playlist.m3u8?exp=${exp}&sig=${sigMaster}&token=${reqToken}`
            : `${workerBase}/stream/play/${movieId}/${season}/${episode}/master/playlist.m3u8`;
          streams.push({
            name: 'RoPhim · Auto HLS [Adaptive]',
            title: `🎬 [Auto Adaptive] ${titlePrefix}\n⚡ Tự động chọn chất lượng (4K/1080p/720p/480p) + Multi-Audio`,
            url: masterPlayUrl,
            behaviorHints: { notWebReady: false, bingeGroup: `rophim-${movieId}` }
          });

          // Gắn kèm danh sách phụ đề có chữ ký bảo vệ
          if (resolved.subtitles && resolved.subtitles.length > 0) {
            const formattedSubs = [];
            let viSub = null;
            const subSignParams = reqToken ? `&exp=${exp}&sig=${sigMaster}&token=${reqToken}&mid=${movieId}&s=${season}&ep=${episode}&q=master` : '';

            for (let idx = 0; idx < resolved.subtitles.length; idx++) {
              const s = resolved.subtitles[idx];
              const isVi = (s.lang === 'vi' || s.lang === 'vie' || (s.name && s.name.toLowerCase().includes('việt')));
              const subObj = {
                id: isVi ? 'vi' : (s.lang || `sub_${idx}`),
                lang: isVi ? 'vie' : (s.lang || 'und'),
                url: `${workerBase}/stream/sub?url=${encodeURIComponent(s.url)}&format=vtt${subSignParams}`,
                label: isVi ? 'Tiếng Việt (RoPhim)' : (s.name || s.lang || `Phụ đề ${idx + 1}`)
              };
              if (isVi && !viSub) {
                viSub = subObj;
              } else {
                formattedSubs.push(subObj);
              }
            }

            const finalSubs = viSub ? [viSub, ...formattedSubs] : formattedSubs;
            for (const st of streams) {
              st.subtitles = finalSubs;
            }
          }

          return jsonResponse({ streams }, 200, 600);
        } catch (err) {
          console.error('[Stream Handler Error]', err.message);
          return jsonResponse({ streams: [] });
        }
      }

      // 7.6. Stremio Subtitles (/subtitles/:type/:id.json)
      if (activeSubPath.startsWith('/subtitles/')) {
        const rateCheck = checkRateLimit('catalog', clientIp);
        if (!rateCheck.allowed) {
          return jsonResponse({
            error: 'Too Many Requests',
            code: 'ERR_RATE_LIMIT_EXCEEDED',
            message: rateCheck.message,
            retryAfter: rateCheck.retryAfter
          }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
        }

        const parts = activeSubPath.replace(/^\/subtitles\//, '').replace(/\.json$/i, '').split('/');
        const type = parts[0] || 'movie';
        let rawId = parts[1] || '';
        try { rawId = decodeURIComponent(rawId); } catch (_) {}

        const parsed = parseSeriesId(rawId);
        const season = parsed.season;
        const episode = parsed.episode;
        const baseId = parsed.movieId;
        const isImdb = baseId.startsWith('tt');

        let resolvedMovieId = baseId;
        if (isImdb) {
          const mapped = await resolveImdbToRoPhim(baseId, type);
          if (mapped) resolvedMovieId = mapped;
          else return jsonResponse({ subtitles: [] });
        }

        const movieId = extractMovieId(resolvedMovieId);
        if (!movieId) return jsonResponse({ subtitles: [] });

        try {
          const resolved = await resolveMovieStreams(movieId, season, episode);
          if (!resolved || !resolved.subtitles || resolved.subtitles.length === 0) {
            return jsonResponse({ subtitles: [] });
          }

          const ISO_MAP = {
            vi: 'vie', en: 'eng', ko: 'kor', ja: 'jpn', zh: 'zho', id: 'ind',
            fr: 'fra', es: 'spa', de: 'deu', it: 'ita', pt: 'por', ru: 'rus',
            th: 'tha', tr: 'tur', ms: 'msa', ar: 'ara', hi: 'hin'
          };

          const subExp = Math.floor(Date.now() / 1000) + STREAM_TTL;
          const subSig = await generateStreamSig(movieId, season, episode, 'master', subExp, hmacSecret);
          const subSignParams = `&exp=${subExp}&sig=${subSig}&token=${masterToken}&mid=${movieId}&s=${season}&ep=${episode}&q=master`;

          const formattedSubs = [];
          let viSub = null;

          for (let idx = 0; idx < resolved.subtitles.length; idx++) {
            const s = resolved.subtitles[idx];
            const isVi = (s.lang === 'vi' || s.lang === 'vie' || (s.name && s.name.toLowerCase().includes('việt')));
            const lang3 = ISO_MAP[s.lang] || (s.lang && s.lang.length === 3 ? s.lang : (isVi ? 'vie' : 'und'));

            const subObj = {
              id: isVi ? 'vi' : (s.lang || `sub_${idx}`),
              lang: isVi ? 'vie' : lang3,
              url: `${workerBase}/stream/sub?url=${encodeURIComponent(s.url)}&format=vtt${subSignParams}`,
              label: isVi ? 'Tiếng Việt (RoPhim)' : (s.name || s.lang || `Phụ đề ${idx + 1}`)
            };

            if (isVi && !viSub) {
              viSub = subObj;
            } else {
              formattedSubs.push(subObj);
            }
          }

          if (!viSub && formattedSubs.length > 0) {
            viSub = {
              ...formattedSubs[0],
              id: 'vi',
              lang: 'vie',
              label: 'Tiếng Việt (RoPhim)'
            };
            formattedSubs.shift();
          }

          const subtitles = viSub ? [viSub, ...formattedSubs] : formattedSubs;
          return jsonResponse({ subtitles }, 200, 3600);
        } catch (err) {
          console.error('[Subtitles Handler Error]', err);
          return jsonResponse({ subtitles: [] });
        }
      }
    }

    // ── 8. Protected Playback & Streaming Routes (Yêu Cầu Chữ Ký Số Hợp Lệ) ──────
    // 8.1. Direct Playable M3U8 (/stream/play/:movieId/:season/:episode/:quality/playlist.m3u8)
    if (path.startsWith('/stream/play/')) {
      const rateCheck = checkRateLimit('stream', clientIp);
      if (!rateCheck.allowed) {
        return jsonResponse({
          error: 'Too Many Requests',
          code: 'ERR_RATE_LIMIT_EXCEEDED',
          message: rateCheck.message,
          retryAfter: rateCheck.retryAfter
        }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
      }

      const parts = path.replace(/^\/stream\/play\//, '').replace(/\/playlist\.m3u8$/i, '').split('/');
      let movieId = cleanPrefixes(parts[0]);
      let season = parseInt(parts[1] || '1', 10) || 1;
      let episode = parseInt(parts[2] || '1', 10) || 1;
      let quality = (parts[3] || url.searchParams.get('quality') || 'master').toLowerCase();

      const exp = url.searchParams.get('exp');
      const sig = url.searchParams.get('sig');
      const reqToken = url.searchParams.get('token');

      // Xác thực chữ ký số HMAC nếu có (direct play không bắt buộc)
      if (sig && exp) {
        const isValid = await verifyStreamSig(movieId, season, episode, quality, exp, sig, hmacSecret);
        if (!isValid && reqToken !== masterToken) {
          return jsonResponse({ error: 'Forbidden: Invalid or Expired Stream Signature' }, 403);
        }
      }

      if (movieId.startsWith('tt')) {
        const mapped = await resolveImdbToRoPhim(movieId, 'movie');
        if (mapped) movieId = mapped;
      }
      movieId = extractMovieId(movieId);

      try {
        const streamData = await resolveMovieStreams(movieId, season, episode);
        const signContext = { exp, sig, token: masterToken, movieId, season, episode, quality };

        if (quality === '4k' || quality === 'uhd' || quality === '2160p') {
          const target = streamData.variant4k || streamData.variants[0];
          if (target && target.url) {
            const miniMaster = buildTargetedMasterPlaylist(streamData.decryptedMaster, streamData.rawMasterUrl, target, workerBase, signContext);
            return new Response(miniMaster, {
              headers: {
                ...corsHeaders(),
                'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
                'Cache-Control': 'public, max-age=300'
              }
            });
          }
        }

        if (quality === '1080p' || quality === 'fhd') {
          const target = streamData.variant1080p || streamData.variants[1] || streamData.variants[0];
          if (target && target.url) {
            const miniMaster = buildTargetedMasterPlaylist(streamData.decryptedMaster, streamData.rawMasterUrl, target, workerBase, signContext);
            return new Response(miniMaster, {
              headers: {
                ...corsHeaders(),
                'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
                'Cache-Control': 'public, max-age=300'
              }
            });
          }
        }

        if (quality !== 'master' && quality !== 'auto') {
          const cleaned = quality.replace(/[^a-z0-9]/g, '');
          const match = streamData.variants.find(v => {
            const vq = v.quality.toLowerCase().replace(/[^a-z0-9]/g, '');
            return vq.includes(cleaned) || (v.resolution && v.resolution.includes(cleaned));
          });
          if (match && match.url) {
            const miniMaster = buildTargetedMasterPlaylist(streamData.decryptedMaster, streamData.rawMasterUrl, match, workerBase, signContext);
            return new Response(miniMaster, {
              headers: {
                ...corsHeaders(),
                'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
                'Cache-Control': 'public, max-age=300'
              }
            });
          }
        }

        // Mặc định: Master HLS
        const rewrittenMaster = rewriteM3u8(streamData.decryptedMaster, streamData.rawMasterUrl, workerBase, signContext);
        return new Response(rewrittenMaster, {
          headers: {
            ...corsHeaders(),
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Cache-Control': 'public, max-age=300'
          }
        });
      } catch (err) {
        return textResponse(`Lỗi Direct Play: ${err.message}`, 500);
      }
    }

    // 8.2. M3U8 Sub-playlist Proxy (/stream/m3u8?url=...)
    if (path === '/stream/m3u8' || path.startsWith('/stream/m3u8/')) {
      const rateCheck = checkRateLimit('stream', clientIp);
      if (!rateCheck.allowed) {
        return jsonResponse({
          error: 'Too Many Requests',
          code: 'ERR_RATE_LIMIT_EXCEEDED',
          message: rateCheck.message,
          retryAfter: rateCheck.retryAfter
        }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
      }

      const targetUrl = url.searchParams.get('url');
      if (!targetUrl) {
        return textResponse('Missing "url" query parameter', 400);
      }
      if (!isAllowedProxyDomain(targetUrl)) {
        return textResponse('Target URL không hợp lệ hoặc bị chặn bởi SSRF Shield (SSRF Protection)', 403);
      }

      const exp = url.searchParams.get('exp');
      const sig = url.searchParams.get('sig');
      const reqToken = url.searchParams.get('token');
      const mid = url.searchParams.get('mid') || '';
      const s = parseInt(url.searchParams.get('s') || '1', 10) || 1;
      const ep = parseInt(url.searchParams.get('ep') || '1', 10) || 1;
      const q = url.searchParams.get('q') || 'master';

      if (sig && exp) {
        const isValid = await verifyStreamSig(mid, s, ep, q, exp, sig, hmacSecret);
        if (!isValid && reqToken !== masterToken) {
          return jsonResponse({ error: 'Forbidden: Invalid or Expired Stream Signature' }, 403);
        }
      }

      const signContext = { exp, sig, token: masterToken, movieId: mid, season: s, episode: ep, quality: q };
      return await handleM3u8Proxy(targetUrl, workerBase, signContext);
    }

    // 8.3. Segment TS Stripping Proxy (/stream/segment/:seq.ts?url=...)
    if (path.startsWith('/stream/segment')) {
      const rateCheck = checkRateLimit('stream', clientIp);
      if (!rateCheck.allowed) {
        return jsonResponse({
          error: 'Too Many Requests',
          code: 'ERR_RATE_LIMIT_EXCEEDED',
          message: rateCheck.message,
          retryAfter: rateCheck.retryAfter
        }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
      }

      const targetUrl = url.searchParams.get('url');
      if (!targetUrl) {
        return textResponse('Missing "url" query parameter', 400);
      }
      if (!isAllowedProxyDomain(targetUrl)) {
        return textResponse('Segment URL không hợp lệ hoặc bị chặn bởi SSRF Shield (SSRF Protection)', 403);
      }

      const exp = url.searchParams.get('exp');
      const sig = url.searchParams.get('sig');
      const reqToken = url.searchParams.get('token');
      const mid = url.searchParams.get('mid') || '';
      const s = parseInt(url.searchParams.get('s') || '1', 10) || 1;
      const ep = parseInt(url.searchParams.get('ep') || '1', 10) || 1;
      const q = url.searchParams.get('q') || 'master';

      if (sig && exp) {
        const isValid = await verifyStreamSig(mid, s, ep, q, exp, sig, hmacSecret);
        if (!isValid && reqToken !== masterToken) {
          return jsonResponse({ error: 'Forbidden: Invalid or Expired Stream Signature' }, 403);
        }
      }

      return await handleSegmentProxy(request, targetUrl);
    }

    // 8.4. Audio Proxy (/stream/audio?url=...)
    if (path === '/stream/audio' || path.startsWith('/stream/audio/')) {
      const rateCheck = checkRateLimit('stream', clientIp);
      if (!rateCheck.allowed) {
        return jsonResponse({
          error: 'Too Many Requests',
          code: 'ERR_RATE_LIMIT_EXCEEDED',
          message: rateCheck.message,
          retryAfter: rateCheck.retryAfter
        }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
      }

      const targetUrl = url.searchParams.get('url');
      if (!targetUrl) {
        return textResponse('Missing "url" query parameter', 400);
      }
      if (!isAllowedProxyDomain(targetUrl)) {
        return textResponse('Target Audio URL không hợp lệ hoặc bị chặn bởi SSRF Shield (SSRF Protection)', 403);
      }

      const exp = url.searchParams.get('exp');
      const sig = url.searchParams.get('sig');
      const reqToken = url.searchParams.get('token');
      const mid = url.searchParams.get('mid') || '';
      const s = parseInt(url.searchParams.get('s') || '1', 10) || 1;
      const ep = parseInt(url.searchParams.get('ep') || '1', 10) || 1;
      const q = url.searchParams.get('q') || 'master';

      if (sig && exp) {
        const isValid = await verifyStreamSig(mid, s, ep, q, exp, sig, hmacSecret);
        if (!isValid && reqToken !== masterToken) {
          return jsonResponse({ error: 'Forbidden: Invalid or Expired Stream Signature' }, 403);
        }
      }

      const signContext = { exp, sig, token: masterToken, movieId: mid, season: s, episode: ep, quality: q };
      return await handleAudioProxy(request, targetUrl, workerBase, signContext);
    }

    // 8.5. Subtitle Proxy (/stream/sub?url=... or /stream/sub/playlist.m3u8?url=...)
    if (path === '/stream/sub' || path.startsWith('/stream/sub/')) {
      const rateCheck = checkRateLimit('stream', clientIp);
      if (!rateCheck.allowed) {
        return jsonResponse({
          error: 'Too Many Requests',
          code: 'ERR_RATE_LIMIT_EXCEEDED',
          message: rateCheck.message,
          retryAfter: rateCheck.retryAfter
        }, 429, 0, { 'Retry-After': String(rateCheck.retryAfter) });
      }

      const targetUrl = url.searchParams.get('url');
      if (!targetUrl) {
        return textResponse('Missing "url" query parameter', 400);
      }
      if (!isAllowedProxyDomain(targetUrl)) {
        return textResponse('Target Subtitle URL không hợp lệ hoặc bị chặn bởi SSRF Shield (SSRF Protection)', 403);
      }

      const exp = url.searchParams.get('exp');
      const sig = url.searchParams.get('sig');
      const reqToken = url.searchParams.get('token');
      const mid = url.searchParams.get('mid') || '';
      const s = parseInt(url.searchParams.get('s') || '1', 10) || 1;
      const ep = parseInt(url.searchParams.get('ep') || '1', 10) || 1;
      const q = url.searchParams.get('q') || 'master';

      if (sig && exp) {
        const isValid = await verifyStreamSig(mid, s, ep, q, exp, sig, hmacSecret);
        if (!isValid && reqToken !== masterToken) {
          return jsonResponse({ error: 'Forbidden: Invalid or Expired Stream Signature' }, 403);
        }
      }

      const signContext = { exp, sig, token: masterToken, movieId: mid, season: s, episode: ep, quality: q };
      return await handleSubProxy(request, path, targetUrl, workerBase, signContext);
    }

    // 8.6. Poster Proxy Fallback (/proxy/image?url=... or /poster?url=...)
    if (path === '/proxy/image' || path === '/poster' || path === '/image') {
      const targetUrl = url.searchParams.get('url');
      if (!targetUrl) return textResponse('Missing url parameter', 400);
      if (!isAllowedProxyDomain(targetUrl)) {
        return textResponse('Target Image URL không hợp lệ hoặc bị chặn bởi SSRF Shield (SSRF Protection)', 403);
      }
      return await handlePosterProxy(request, targetUrl);
    }

    return textResponse('Not Found', 404);
  }
};


// ── Handler: Poster & Image Proxy with iOS ATS & CDN Referer Spoofing ────────
async function handlePosterProxy(request, targetUrl) {
  try {
    const upstreamHeaders = {
      'User-Agent': BROWSER_UA,
      'Referer': 'https://rophim.stream/',
      'Origin': 'https://rophim.stream',
      'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
    };

    const res = await fetch(targetUrl, {
      method: request.method === 'HEAD' ? 'HEAD' : 'GET',
      headers: upstreamHeaders
    });

    if (!res.ok) {
      return textResponse(`Upstream poster fetch failed: ${res.status}`, res.status);
    }

    const contentType = res.headers.get('content-type') || 'image/jpeg';
    const outHeaders = {
      ...corsHeaders(),
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=604800, s-maxage=604800, stale-while-revalidate=86400'
    };

    if (request.method === 'HEAD') {
      return new Response(null, { status: 200, headers: outHeaders });
    }

    const imageBuf = await res.arrayBuffer();
    outHeaders['Content-Length'] = String(imageBuf.byteLength);

    return new Response(imageBuf, { status: 200, headers: outHeaders });
  } catch (err) {
    return textResponse(`Lỗi proxy Poster: ${err.message}`, 502);
  }
}

async function handleImageProxy(request, targetUrl) {
  return handlePosterProxy(request, targetUrl);
}

// ── Handler: M3U8 Proxy with AES-GCM Decryption & URL Rewriting ───────────────
async function handleM3u8Proxy(targetUrl, workerBase, signContext = null) {
  try {
    const effectiveReferer = signContext?.movieId
      ? `https://api.rophim.stream/player/embed?id=${encodeURIComponent(signContext.movieId)}&version=1`
      : 'https://api.rophim.stream/player/embed';
    let res = await fetch(targetUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': effectiveReferer,
        'Origin': 'https://api.rophim.stream',
        'Accept': '*/*'
      }
    });

    if (!res.ok) return textResponse(`Upstream error: ${res.status}`, res.status);
    let m3u8 = await res.text();
    if (m3u8.includes('#ENC-AESGCM;iv=')) {
      m3u8 = await decryptAesGcmM3u8(m3u8);
    }

    if (m3u8.startsWith('WEBVTT') || targetUrl.includes('.vtt')) {
      return new Response(m3u8, {
        headers: {
          ...corsHeaders(),
          'Content-Type': 'text/vtt; charset=utf-8',
          'Cache-Control': 'public, max-age=86400, stale-while-revalidate=86400'
        }
      });
    }

    const rewritten = rewriteM3u8(m3u8, targetUrl, workerBase, signContext);
    return new Response(rewritten, {
      headers: {
        ...corsHeaders(),
        'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
        'Cache-Control': 'public, max-age=300'
      }
    });
  } catch (err) {
    return textResponse(`Lỗi proxy M3U8: ${err.message}`, 502);
  }
}

// ── Handler: Audio Proxy (Playlist or Segment) ──────────────────────────────
async function handleAudioProxy(request, targetUrl, workerBase, signContext = null) {
  if (targetUrl.includes('.m3u8') || targetUrl.includes('/pl/')) {
    return await handleM3u8Proxy(targetUrl, workerBase, signContext);
  }
  return await handleSegmentProxy(request, targetUrl);
}

// ── Handler: Subtitle Proxy (Apple RFC 8216 Media Playlist & WebVTT) ─────────
async function handleSubProxy(request, path, targetUrl, workerBase, signContext = null) {
  try {
    const cleanBase = workerBase.replace(/\/+$/, '');
    const reqUrl = new URL(request.url);
    const format = (reqUrl.searchParams.get('format') || (path.endsWith('.vtt') ? 'vtt' : '')).toLowerCase();
    const isPlaylistRequest = format !== 'vtt' && !path.endsWith('.vtt') && !targetUrl.includes('.vtt') && (path.includes('playlist.m3u8') || path.includes('subtitles.m3u8') || targetUrl.includes('.m3u8') || targetUrl.includes('/pl/'));
    const signParams = signContext ? `&exp=${signContext.exp}&sig=${encodeURIComponent(signContext.sig)}&token=${encodeURIComponent(signContext.token)}&mid=${encodeURIComponent(signContext.movieId || '')}&s=${signContext.season || 1}&ep=${signContext.episode || 1}&q=${encodeURIComponent(signContext.quality || 'master')}` : '';

    if (isPlaylistRequest) {
      let vttUrl = targetUrl;
      if (!targetUrl.includes('.vtt') && (targetUrl.includes('.m3u8') || targetUrl.includes('/pl/'))) {
        try {
          const res = await fetch(targetUrl, {
            headers: {
              'User-Agent': BROWSER_UA,
              'Referer': 'https://api.rophim.stream/player/embed',
              'Origin': 'https://api.rophim.stream',
              'Accept': '*/*'
            }
          });
          if (res.ok) {
            let content = await res.text();
            if (content.includes('#ENC-AESGCM;iv=')) {
              content = await decryptAesGcmM3u8(content);
            }
            const lines = content.split(/\r?\n/);
            for (const l of lines) {
              const trimmed = l.trim();
              if (trimmed && !trimmed.startsWith('#')) {
                try {
                  vttUrl = new URL(trimmed, targetUrl).href;
                } catch (_) {
                  vttUrl = trimmed;
                }
                break;
              }
            }
          }
        } catch (e) {
          console.error('[Sub Proxy upstream m3u8 fetch error]', e);
        }
      }

      // Đảm bảo URL trỏ tới file .vtt đi qua sub proxy để có header Content-Type text/vtt chuẩn cho Apple AVPlayer
      const vttRealUrl = vttUrl.startsWith('http') && !vttUrl.includes('/stream/sub/subtitles.vtt')
        ? `${cleanBase}/stream/sub/subtitles.vtt?url=${encodeURIComponent(vttUrl)}${signParams}`
        : vttUrl;

      const playlistContent = [
        '#EXTM3U',
        '#EXT-X-VERSION:6',
        '#EXT-X-TARGETDURATION:7200',
        '#EXT-X-MEDIA-SEQUENCE:0',
        '#EXT-X-PLAYLIST-TYPE:VOD',
        '#EXTINF:7200.0,',
        vttRealUrl,
        '#EXT-X-ENDLIST'
      ].join('\n') + '\n';

      return new Response(playlistContent, {
        headers: {
          ...corsHeaders(),
          'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
          'Cache-Control': 'public, max-age=3600'
        }
      });
    }

    // Nếu format=vtt và targetUrl là file M3U8 -> bóc tách link .vtt
    let effectiveVttUrl = targetUrl;
    if (format === 'vtt' && !targetUrl.includes('.vtt') && (targetUrl.includes('.m3u8') || targetUrl.includes('/pl/'))) {
      try {
        const m3u8Res = await fetch(targetUrl, {
          headers: {
            'User-Agent': BROWSER_UA,
            'Referer': 'https://api.rophim.stream/player/embed',
            'Origin': 'https://api.rophim.stream',
            'Accept': '*/*'
          }
        });
        if (m3u8Res.ok) {
          let m3u8Content = await m3u8Res.text();
          if (m3u8Content.includes('#ENC-AESGCM;iv=')) {
            m3u8Content = await decryptAesGcmM3u8(m3u8Content);
          }
          const lines = m3u8Content.split(/\r?\n/);
          for (const l of lines) {
            const trimmed = l.trim();
            if (trimmed && !trimmed.startsWith('#')) {
              try {
                effectiveVttUrl = new URL(trimmed, targetUrl).href;
              } catch (_) {
                effectiveVttUrl = trimmed;
              }
              break;
            }
          }
        }
      } catch (err) {
        console.error('[Sub Proxy M3U8 unpack error]', err);
      }
    }

    // Tải nội dung WebVTT
    const res = await fetch(effectiveVttUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': 'https://api.rophim.stream/player/embed',
        'Origin': 'https://api.rophim.stream',
        'Accept': '*/*'
      }
    });

    if (!res.ok) return textResponse(`Upstream subtitle error: ${res.status}`, res.status);
    let content = await res.text();
    if (content.includes('#ENC-AESGCM;iv=')) {
      content = await decryptAesGcmM3u8(content);
    }

    // Giải mã WEBVTT-ENC
    if (content.includes('WEBVTT-ENC')) {
      content = await decryptWebVttEnc(content);
    }

    // Giải mã font hoán vị ký tự tiếng Việt (RoPhim Anti-Leech Font Obfuscation)
    if (typeof content === 'string' && (content.startsWith('WEBVTT') || format === 'vtt' || format === 'srt')) {
      content = decodeVietnameseSubtitles(content);
    }

    if (format === 'srt') {
      content = vttToSrt(content);
      return new Response(content, {
        headers: {
          ...corsHeaders(),
          'Content-Type': 'application/x-subrip; charset=utf-8',
          'Content-Disposition': 'attachment; filename="subtitles.srt"',
          'Cache-Control': 'public, max-age=86400, stale-while-revalidate=86400'
        }
      });
    }

    return new Response(content, {
      headers: {
        ...corsHeaders(),
        'Content-Type': 'text/vtt; charset=utf-8',
        'Cache-Control': 'public, max-age=86400, stale-while-revalidate=86400'
      }
    });
  } catch (err) {
    return textResponse(`Lỗi proxy Subtitle: ${err.message}`, 502);
  }
}

// ── Handler: Segment Proxy with 70-Byte PNG Stripping & Range Requests ────────
async function handleSegmentProxy(request, targetUrl) {
  try {
    const upstreamHeaders = {
      'User-Agent': BROWSER_UA,
      'Referer': 'https://api.rophim.stream/player/embed',
      'Origin': 'https://api.rophim.stream',
      'Accept': '*/*'
    };

    let res = await fetch(targetUrl, { headers: upstreamHeaders });
    if (!res.ok) return textResponse(`Segment fetch failed: ${res.status}`, res.status);

    const rawBuf = await res.arrayBuffer();
    const rawBytes = new Uint8Array(rawBuf);

    // Cắt bỏ 70 bytes header ảnh PNG nếu có để lộ MPEG-TS chuẩn
    const tsBytes = stripPngHeader(rawBytes);
    const totalLen = tsBytes.byteLength;

    // Xử lý HTTP Range Requests chuẩn xác cho AVPlayer (macOS/iOS) & Nuvio
    const rangeHeader = request.headers.get('Range') || request.headers.get('range');
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const parts = rangeHeader.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : totalLen - 1;

      if (!isNaN(start) && (start >= totalLen || end >= totalLen || start > end)) {
        return new Response(null, {
          status: 416,
          headers: {
            ...corsHeaders(),
            'Content-Range': `bytes */${totalLen}`
          }
        });
      }

      const validStart = isNaN(start) ? 0 : start;
      const validEnd = isNaN(end) ? totalLen - 1 : end;
      const chunk = tsBytes.subarray(validStart, validEnd + 1);

      return new Response(chunk, {
        status: 206,
        headers: {
          ...corsHeaders(),
          'Content-Type': 'video/mp2t',
          'Content-Length': String(chunk.byteLength),
          'Content-Range': `bytes ${validStart}-${validEnd}/${totalLen}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'public, max-age=31536000, immutable'
        }
      });
    }

    return new Response(tsBytes, {
      status: 200,
      headers: {
        ...corsHeaders(),
        'Content-Type': 'video/mp2t',
        'Content-Length': String(totalLen),
        'Accept-Ranges': 'bytes',
        'Cache-Control': 'public, max-age=31536000, immutable'
      }
    });
  } catch (err) {
    return textResponse(`Lỗi proxy Segment: ${err.message}`, 502);
  }
}
