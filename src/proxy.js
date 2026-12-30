'use strict';

/**
 * ═══════════════════════════════════════════════════════════════════════════════
 * MODULE: proxy.js
 * COMPONENT: Cloudflare-Hardened Streaming Decryption Proxy Engine for rophim.soy
 * SPECIFICATION:
 *   1. Anti-SSRF Defense: Strict domain whitelist, IP rejection, metadata block
 *   2. Cloudflare Evasion: Full browser fingerprint & header spoofing (Error 1010 bypass)
 *   3. On-The-Fly M3U8 AES-256-GCM Decryption & Sub-playlist / Segment Remapping
 *   4. MPEG-TS Segment Streamer with Safe 70-Byte PNG Header Stripping
 *   5. RFC 7233 Byte-Range (HTTP 206 Partial Content) & CORS Compliance
 *   6. Origin Leak Defense: Strips sensitive Cloudflare & AWS S3 headers
 * ═══════════════════════════════════════════════════════════════════════════════
 */

const axios = require('axios');
const https = require('https');
const { decryptAesGcmM3u8, decryptWebVttEnc, stripPngHeader, decodeVietnameseSubtitles } = require('./crypto');
const { resolveMovieStreams } = require('./resolver');

const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const httpsAgent = new https.Agent({
  keepAlive: false,
  timeout: 15000
});

// Whitelist of legitimate RoPhim streaming CDN, image CDN and API domains
const ALLOWED_DOMAINS = [
  'canthocdn.rophim.stream',
  'static.rophim.stream',
  'api.rophim.stream',
  'rophim.stream',
  'rophim.soy',
  'www.rophim.soy',
  'image.tmdb.org'
];

// Blocklist for private/internal IP patterns, loopbacks, and cloud metadata
const BLOCKED_HOSTNAMES = new Set([
  'localhost',
  '127.0.0.1',
  '0.0.0.0',
  '169.254.169.254',
  'metadata.google.internal',
  'instance-data',
  '100.100.100.200',
  '[::1]',
  '[::]'
]);

/**
 * Validates if the target URL is within the strict whitelist and not targeting internal networks.
 * Protects against SSRF (CVE-2023-API7, CWE-918).
 * @param {string} urlStr - Target URL to evaluate.
 * @returns {boolean} True if strictly allowed, false otherwise.
 */
function isAllowedProxyDomain(urlStr) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  try {
    const u = new URL(urlStr);

    // 1. Enforce strict HTTP/HTTPS protocol
    if (u.protocol !== 'http:' && u.protocol !== 'https:') {
      return false;
    }

    // 2. Enforce standard ports (block port scanning: 22, 6379, 8080, etc.)
    if (u.port && u.port !== '80' && u.port !== '443') {
      return false;
    }

    const hostname = u.hostname.toLowerCase();
    if (!hostname) return false;

    // 3. Block loopback and cloud metadata hostnames
    if (BLOCKED_HOSTNAMES.has(hostname)) {
      return false;
    }

    // 4. Reject any raw IP address (IPv4, IPv6, hex, octal, decimal representations)
    if (/^(\d+|0x[0-9a-f]+|\d+\.\d+\.\d+\.\d+|\[.*\])$/i.test(hostname)) {
      return false;
    }

    // 5. Block Private RFC 1918 & Link-Local IPv4 ranges
    if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|169\.254\.|0\.)/.test(hostname)) {
      return false;
    }

    // 6. Match against trusted domain whitelist
    return ALLOWED_DOMAINS.some(domain => hostname === domain || hostname.endsWith(`.${domain}`));
  } catch (_) {
    return false;
  }
}

/**
 * Sanitizes headers to prevent CRLF injection (CWE-113).
 * @param {string} val - Input header value.
 * @returns {string} Sanitized single-line string.
 */
function sanitizeHeader(val) {
  if (!val || typeof val !== 'string') return '';
  return val.replace(/[\r\n]/g, '').trim().slice(0, 500);
}

/**
 * Builds Cloudflare-evasive upstream headers (bypassing Error 1010).
 * Supports both getUpstreamHeaders(targetUrl) and getUpstreamHeaders(req, targetUrl).
 * @param {object|string} reqOrTargetUrl - Incoming request object or target URL string.
 * @param {string} [optionalTargetUrl] - Target URL if req was passed as first arg.
 * @returns {object} Spoofed browser headers.
 */
function getUpstreamHeaders(reqOrTargetUrl = {}, optionalTargetUrl = '') {
  let req = {};
  let targetUrl = '';

  if (typeof reqOrTargetUrl === 'string') {
    targetUrl = reqOrTargetUrl;
    req = {};
  } else if (reqOrTargetUrl && typeof reqOrTargetUrl === 'object') {
    req = reqOrTargetUrl;
    targetUrl = typeof optionalTargetUrl === 'string' && optionalTargetUrl
      ? optionalTargetUrl
      : (req.query && typeof req.query.url === 'string' ? req.query.url : '');
  }

  const customReferer = req.query && req.query.referer ? sanitizeHeader(req.query.referer) : null;
  
  let defaultReferer = 'https://api.rophim.stream/';
  if (targetUrl && typeof targetUrl === 'string' && targetUrl.includes('canthocdn.rophim.stream')) {
    defaultReferer = 'https://api.rophim.stream/player/embed';
  }

  const safeReferer = customReferer && customReferer.startsWith('http')
    ? customReferer
    : defaultReferer;

  const upstreamHeaders = {
    'User-Agent': BROWSER_UA,
    'Referer': safeReferer,
    'Origin': 'https://api.rophim.stream',
    'Accept': '*/*',
    'Accept-Language': 'vi,en-US;q=0.9,en;q=0.8',
    'Sec-Fetch-Dest': 'empty',
    'Sec-Fetch-Mode': 'cors',
    'Sec-Fetch-Site': 'cross-site'
  };

  if (req.headers && req.headers.range) {
    upstreamHeaders.Range = sanitizeHeader(req.headers.range);
  }

  return upstreamHeaders;
}

// Cache RAM cho segment gần đây (tối đa 40 segments, tránh tràn bộ nhớ)
const segmentCache = new Map();
const MAX_CACHED_SEGMENTS = 40;

function getCachedSegment(url) {
  return segmentCache.get(url) || null;
}

function setCachedSegment(url, buffer) {
  segmentCache.set(url, buffer);
  if (segmentCache.size > MAX_CACHED_SEGMENTS) {
    const firstKey = segmentCache.keys().next().value;
    segmentCache.delete(firstKey);
  }
}

/**
 * Xây dựng Targeted Mini-Master Playlist cho biến thể chất lượng mục tiêu (4K, 1080p...).
 * Đảm bảo 100% giữ lại toàn bộ luồng Audio (#EXT-X-MEDIA:TYPE=AUDIO) và Subtitles (#EXT-X-MEDIA:TYPE=SUBTITLES),
 * liên kết đúng Audio Group ID với thẻ #EXT-X-STREAM-INF của biến thể video mục tiêu.
 * Tương thích chuẩn mực HLS RFC 8216 với Apple AVPlayer (Nuvio iOS/macOS), ExoPlayer (Stremio), VLC, Kodi.
 */
function buildTargetedMasterPlaylist(decryptedMaster, rawMasterUrl, targetVariant, proxyBase) {
  const cleanBase = (proxyBase || '').replace(/\/+$/, '');
  const lines = (decryptedMaster || '').split(/\r?\n/);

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

      // Rewrite URI trong thẻ #EXT-X-MEDIA
      const rewrittenMedia = modifiedLine.replace(/URI="([^"]+)"/g, (match, uri) => {
        try {
          const abs = new URL(uri, rawMasterUrl).href;
          if (isAudio) {
            return `URI="${cleanBase}/stream/audio/playlist.m3u8?url=${encodeURIComponent(abs)}"`;
          }
          if (isSub) {
            return `URI="${cleanBase}/stream/sub/playlist.m3u8?url=${encodeURIComponent(abs)}"`;
          }
          return `URI="${cleanBase}/stream/sub/playlist.m3u8?url=${encodeURIComponent(abs)}"`;
        } catch (_) {
          return match;
        }
      });

      if (isAudio) {
        audioLines.push(rewrittenMedia);
      } else if (isSub) {
        // Đưa phụ đề tiếng Việt lên đầu danh sách phụ đề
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

      // So khớp với targetVariant bằng URL, hoặc resolution, hoặc bandwidth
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

  // Nếu không tìm thấy chính xác từ master, tạo một thẻ #EXT-X-STREAM-INF chuẩn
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

  // Đảm bảo thẻ #EXT-X-STREAM-INF có thuộc tính AUDIO="..." nếu có audio tracks
  if (audioLines.length > 0 && !foundStreamInf.infLine.includes('AUDIO=')) {
    const grpMatch = audioLines[0].match(/GROUP-ID="([^"]+)"/);
    if (grpMatch) {
      foundStreamInf.infLine = foundStreamInf.infLine.replace(/#EXT-X-STREAM-INF:/, `#EXT-X-STREAM-INF:AUDIO="${grpMatch[1]}",`);
    }
  }

  // Đảm bảo có SUBTITLES="..." nếu có subtitles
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
  out.push(`${cleanBase}/stream/m3u8/video.m3u8?url=${encodeURIComponent(foundStreamInf.url)}`);

  return out.join('\n');
}

/**
 * Viết lại nội dung file M3U8 để định tuyến các playlist con và segment qua Decryption Proxy.
 * Đảm bảo các phân đoạn có đuôi .ts để tương thích nghiêm ngặt với Apple AVPlayer (Nuvio iOS/macOS).
 * Hỗ trợ định tuyến riêng cho Audio (/stream/audio), Subtitles (/stream/sub), Video (/stream/m3u8).
 */
function rewriteM3u8Urls(content, baseUrl, proxyBase) {
  let plainContent = content;

  // Hỗ trợ giải mã trực tiếp nếu nhận nội dung mã hóa AES-GCM
  if (content && typeof content === 'string' && content.includes('#ENC-AESGCM;iv=')) {
    try {
      plainContent = decryptAesGcmM3u8(content);
    } catch (_) {}
  }

  const lines = plainContent.split(/\r?\n/);
  const out = [];
  const cleanBase = (proxyBase || '').replace(/\/+$/, '');
  let index = 1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      out.push(line);
      continue;
    }

    if (trimmed.startsWith('#')) {
      const isAudio = line.includes('TYPE=AUDIO');
      const isSub = line.includes('TYPE=SUBTITLES');
      let modifiedLine = line;

      // Ưu tiên phụ đề tiếng Việt: DEFAULT=YES, AUTOSELECT=YES, FORCED=NO, LANGUAGE="vi", NAME="Tiếng Việt"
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

      // Viết lại thuộc tính URI="..." trong #EXT-X-MEDIA hoặc #EXT-X-KEY
      const rewrittenLine = modifiedLine.replace(/URI="([^"]+)"/g, (match, uri) => {
        try {
          const abs = new URL(uri, baseUrl).href;
          if (isAudio) {
            return `URI="${cleanBase}/stream/audio/playlist.m3u8?url=${encodeURIComponent(abs)}"`;
          }
          if (isSub || abs.includes('.vtt')) {
            return `URI="${cleanBase}/stream/sub/playlist.m3u8?url=${encodeURIComponent(abs)}"`;
          }
          if (abs.includes('.m3u8') || abs.includes('/pl/')) {
            return `URI="${cleanBase}/stream/m3u8/playlist.m3u8?url=${encodeURIComponent(abs)}"`;
          }
          // Segment video / audio (.ts cho AVPlayer)
          const seq = String(index++).padStart(4, '0');
          return `URI="${cleanBase}/stream/segment/${seq}.ts?url=${encodeURIComponent(abs)}"`;
        } catch (_) {
          return match;
        }
      });
      out.push(rewrittenLine);
    } else {
      // Dòng URL của Variant Stream hoặc Segment TS/PNG/VTT
      try {
        const abs = new URL(trimmed, baseUrl).href;
        if (abs.includes('.vtt')) {
          out.push(`${cleanBase}/stream/sub/subtitles.vtt?url=${encodeURIComponent(abs)}`);
        } else if (abs.includes('.m3u8') || abs.includes('/pl/')) {
          out.push(`${cleanBase}/stream/m3u8/video.m3u8?url=${encodeURIComponent(abs)}`);
        } else {
          // Các chunk ngụy trang .png hoặc .ts -> rewrite sang định dạng .ts cho AVPlayer
          const seq = String(index++).padStart(4, '0');
          out.push(`${cleanBase}/stream/segment/${seq}.ts?url=${encodeURIComponent(abs)}`);
        }
      } catch (_) {
        out.push(line);
      }
    }
  }

  return out.join('\n');
}

// Alias cho test harness
const processAndRewriteM3u8 = rewriteM3u8Urls;

/**
 * Endpoint Proxy M3U8: Tải playlist từ CDN, giải mã AES-GCM on-the-fly và viết lại URLs.
 */
async function handleM3u8Proxy(req, res, targetUrl, proxyBase) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (!targetUrl || typeof targetUrl !== 'string') {
    return res.status(400).send('Thiếu tham số url');
  }

  // 1. Anti-SSRF Validation
  if (!isAllowedProxyDomain(targetUrl)) {
    return res.status(403).send('Forbidden proxy target domain (SSRF Protection)');
  }

  try {
    const upstreamHeaders = getUpstreamHeaders(req, targetUrl);
    const response = await axios.get(targetUrl, {
      headers: upstreamHeaders,
      responseType: 'text',
      timeout: 15000,
      maxRedirects: 3,
      beforeRedirect: (options, { headers }) => {
        if (headers.location) {
          const resolved = new URL(headers.location, targetUrl).href;
          if (!isAllowedProxyDomain(resolved)) {
            throw new Error('Forbidden redirect target (SSRF Protection)');
          }
        }
      },
      httpsAgent
    });

    let m3u8Content = response.data;

    // 2. Kiểm tra nếu file bị mã hóa AES-GCM
    if (m3u8Content.includes('#ENC-AESGCM;iv=')) {
      m3u8Content = decryptAesGcmM3u8(m3u8Content);
    }

    // Nếu là WebVTT subtitle
    if (typeof m3u8Content === 'string' && (m3u8Content.startsWith('WEBVTT') || targetUrl.includes('.vtt'))) {
      res.removeHeader('server');
      res.removeHeader('cf-ray');
      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=86400');
      return res.send(m3u8Content);
    }

    // 3. Rewrite toàn bộ URLs trỏ về Streaming Decryption Proxy
    const rewritten = rewriteM3u8Urls(m3u8Content, targetUrl, proxyBase);

    // 4. Trả về MIME type HLS chuẩn và gỡ bỏ header máy chủ nhạy cảm
    res.removeHeader('server');
    res.removeHeader('cf-ray');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    return res.send(rewritten);
  } catch (err) {
    console.error(`[M3U8 Proxy Error] ${targetUrl}:`, err.message);
    return res.status(502).send(`Lỗi proxy M3U8: ${err.message}`);
  }
}

/**
 * Endpoint Proxy Video Segment: Tải chunk .png, cắt bỏ 70 bytes Header và trả về MPEG-TS chuẩn.
 * Hỗ trợ HTTP Range Requests cho tua và đệm video.
 */
async function handleSegmentProxy(req, res, targetUrl = null) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
  res.setHeader('Accept-Ranges', 'bytes');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const effectiveUrl = targetUrl || (Array.isArray(req.query?.url) ? req.query.url[0] : req.query?.url);

  if (!effectiveUrl || typeof effectiveUrl !== 'string') {
    return res.status(400).send('Thiếu tham số url');
  }

  // 1. Anti-SSRF Validation
  if (!isAllowedProxyDomain(effectiveUrl)) {
    return res.status(403).send('Forbidden proxy target domain (SSRF Protection)');
  }

  try {
    // 2. Lấy từ Cache RAM nếu có
    let tsBuffer = getCachedSegment(effectiveUrl);

    if (!tsBuffer) {
      // 3. Tải chunk từ CDN
      const upstreamHeaders = getUpstreamHeaders(req, effectiveUrl);

      const response = await axios.get(effectiveUrl, {
        headers: upstreamHeaders,
        responseType: 'arraybuffer',
        timeout: 20000,
        maxRedirects: 3,
        beforeRedirect: (options, { headers }) => {
          if (headers.location) {
            const resolved = new URL(headers.location, effectiveUrl).href;
            if (!isAllowedProxyDomain(resolved)) {
              throw new Error('Forbidden redirect target (SSRF Protection)');
            }
          }
        },
        httpsAgent
      });

      const rawBuffer = Buffer.from(response.data);

      // 4. Cắt bỏ 70 bytes header ảnh PNG để lộ Stream MPEG-TS
      tsBuffer = stripPngHeader(rawBuffer);

      // Lưu vào cache ngắn hạn
      setCachedSegment(effectiveUrl, tsBuffer);
    }

    const totalLen = tsBuffer.length;

    // 5. Xử lý HTTP Range Requests
    const rangeHeader = req.headers && req.headers.range ? sanitizeHeader(req.headers.range) : null;
    if (rangeHeader && rangeHeader.startsWith('bytes=')) {
      const parts = rangeHeader.replace(/bytes=/, '').split('-');
      const start = parseInt(parts[0], 10);
      const end = parts[1] ? parseInt(parts[1], 10) : totalLen - 1;

      if (start >= totalLen || end >= totalLen || start > end) {
        res.setHeader('Content-Range', `bytes */${totalLen}`);
        return res.status(416).send('Requested Range Not Satisfiable');
      }

      const chunk = tsBuffer.subarray(start, end + 1);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalLen}`);
      res.setHeader('Content-Length', chunk.length);
      res.setHeader('Content-Type', 'video/mp2t');

      // Gỡ bỏ header origin nhạy cảm
      res.removeHeader('server');
      res.removeHeader('x-amz-request-id');
      res.removeHeader('x-amz-id-2');
      res.removeHeader('x-amz-server-side-encryption');
      res.removeHeader('cf-ray');

      return res.end(chunk);
    }

    // 6. Trả về toàn bộ phân đoạn video MPEG-TS
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Content-Length', totalLen);
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

    // Gỡ bỏ header origin nhạy cảm
    res.removeHeader('server');
    res.removeHeader('x-amz-request-id');
    res.removeHeader('x-amz-id-2');
    res.removeHeader('x-amz-server-side-encryption');
    res.removeHeader('cf-ray');

    return res.end(tsBuffer);
  } catch (err) {
    console.error(`[Segment Proxy Error] ${effectiveUrl}:`, err.message);
    return res.status(502).send(`Lỗi proxy Segment: ${err.message}`);
  }
}

/**
 * Endpoint Proxy Audio: Tải audio playlist hoặc audio segment, giải mã/gọt header PNG và phục vụ stream.
 */
async function handleAudioProxy(req, res, targetUrl = null, proxyBase = '') {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const effectiveUrl = targetUrl || (Array.isArray(req.query?.url) ? req.query.url[0] : req.query?.url);

  if (!effectiveUrl || typeof effectiveUrl !== 'string') {
    return res.status(400).send('Thiếu tham số url');
  }

  if (!isAllowedProxyDomain(effectiveUrl)) {
    return res.status(403).send('Forbidden proxy target domain (SSRF Protection)');
  }

  // 1. Nếu là Audio Playlist M3U8
  if (effectiveUrl.includes('.m3u8') || effectiveUrl.includes('/pl/')) {
    return await handleM3u8Proxy(req, res, effectiveUrl, proxyBase);
  }

  // 2. Nếu là Audio Segment (.png, .ts, /seg/)
  return await handleSegmentProxy(req, res, effectiveUrl);
}

/**
 * Endpoint Proxy Subtitle: Tải WebVTT hoặc Subtitle M3U8 playlist và phục vụ phụ đề chuẩn UTF-8.
 */
async function handleSubProxy(req, res, targetUrl = null, proxyBase = '') {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const effectiveUrl = targetUrl || (Array.isArray(req.query?.url) ? req.query.url[0] : req.query?.url);
  const format = (req.query?.format || (req.path?.endsWith('.vtt') ? 'vtt' : '')).toLowerCase();

  if (!effectiveUrl || typeof effectiveUrl !== 'string') {
    return res.status(400).send('Thiếu tham số url');
  }

  if (!isAllowedProxyDomain(effectiveUrl)) {
    return res.status(403).send('Forbidden proxy target domain (SSRF Protection)');
  }

  try {
    const cleanBase = (proxyBase || '').replace(/\/+$/, '');
    const isPlaylistRequest = format !== 'vtt' && !req.path?.endsWith('.vtt') && !effectiveUrl.includes('.vtt') && (req.path?.includes('playlist.m3u8') || req.path?.includes('subtitles.m3u8') || effectiveUrl.includes('.m3u8') || effectiveUrl.includes('/pl/'));

    if (isPlaylistRequest) {
      let vttUrl = effectiveUrl;
      if (!effectiveUrl.includes('.vtt') && (effectiveUrl.includes('.m3u8') || effectiveUrl.includes('/pl/'))) {
        try {
          const upstreamHeaders = getUpstreamHeaders(req, effectiveUrl);
          const response = await axios.get(effectiveUrl, {
            headers: upstreamHeaders,
            responseType: 'text',
            timeout: 15000,
            httpsAgent
          });
          let content = response.data;
          if (typeof content === 'string' && content.includes('#ENC-AESGCM;iv=')) {
            content = decryptAesGcmM3u8(content);
          }
          const lines = content.split(/\r?\n/);
          for (const line of lines) {
            const trimmed = line.trim();
            if (trimmed && !trimmed.startsWith('#')) {
              try {
                vttUrl = new URL(trimmed, effectiveUrl).href;
              } catch (_) {
                vttUrl = trimmed;
              }
              break;
            }
          }
        } catch (e) {
          console.error('[Sub Proxy upstream m3u8 fetch error]', e.message);
        }
      }

      const vttRealUrl = vttUrl.startsWith('http') && !vttUrl.includes('/stream/sub/subtitles.vtt')
        ? `${cleanBase}/stream/sub/subtitles.vtt?url=${encodeURIComponent(vttUrl)}`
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

      res.removeHeader('server');
      res.removeHeader('cf-ray');
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      return res.send(playlistContent);
    }

    const upstreamHeaders = getUpstreamHeaders(req, effectiveUrl);
    const response = await axios.get(effectiveUrl, {
      headers: upstreamHeaders,
      responseType: 'text',
      timeout: 15000,
      httpsAgent
    });

    let content = response.data;
    if (typeof content === 'string' && content.includes('#ENC-AESGCM;iv=')) {
      content = decryptAesGcmM3u8(content);
    }

    // Nếu nhận được playlist M3U8 (từ Master playlist), giải mã và tải file WebVTT bên trong
    if (typeof content === 'string' && content.includes('#EXTM3U')) {
      const lines = content.split(/\r?\n/);
      let vttUrl = null;
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed && !trimmed.startsWith('#')) {
          try {
            vttUrl = new URL(trimmed, effectiveUrl).href;
          } catch (_) {
            vttUrl = trimmed;
          }
          break;
        }
      }

      if (vttUrl && isAllowedProxyDomain(vttUrl)) {
        const vttHeaders = getUpstreamHeaders(req, vttUrl);
        const vttResponse = await axios.get(vttUrl, {
          headers: vttHeaders,
          responseType: 'text',
          timeout: 15000,
          httpsAgent
        });
        content = vttResponse.data;
      }
    }

    res.removeHeader('server');
    res.removeHeader('cf-ray');

    // Nếu file WebVTT bị mã hóa WEBVTT-ENC
    if (typeof content === 'string' && content.includes('WEBVTT-ENC')) {
      content = decryptWebVttEnc(content);
    }

    // Giải mã font hoán vị ký tự tiếng Việt (RoPhim Anti-Leech Font Obfuscation)
    if (typeof content === 'string' && (content.startsWith('WEBVTT') || format === 'vtt')) {
      content = decodeVietnameseSubtitles(content);
    }

    // Trả về nội dung WebVTT chuẩn UTF-8
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=86400, stale-while-revalidate=86400');
    return res.send(content);
  } catch (err) {
    console.error(`[Sub Proxy Error] ${effectiveUrl}:`, err.message);
    return res.status(502).send(`Lỗi proxy Subtitle: ${err.message}`);
  }
}

/**
 * Endpoint Direct Stream Playable Link:
 * http://localhost:PORT/stream/play/:movieId/:season/:episode/:quality/playlist.m3u8 (Apple AVPlayer / Nuvio)
 * http://localhost:PORT/stream/play/:movieId/:season?/:episode?
 * http://localhost:PORT/direct?id=...&season=...&ep=...&quality=...
 *
 * Cung cấp Direct Link phát ngay lập tức trên Apple AVPlayer (Nuvio iOS/macOS), VLC, ExoPlayer, IINA, Kodi.
 */
async function handleDirectPlay(req, res, optMovieId = null, optSeason = null, optEpisode = null, optQuality = null, optProxyBase = null) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  let movieId = optMovieId || req.params?.movieId || req.query?.id;
  let season = optSeason !== null && optSeason !== undefined ? optSeason : (req.params?.season || req.query?.season || req.query?.ss);
  let episode = optEpisode !== null && optEpisode !== undefined ? optEpisode : (req.params?.episode || req.query?.episode || req.query?.ep);
  let quality = optQuality || req.params?.quality || req.query?.quality || 'master';

  let proxyBase = '';
  if (optProxyBase !== null && optProxyBase !== undefined) {
    proxyBase = optProxyBase;
  } else if (process.env.BASE_URL) {
    proxyBase = process.env.BASE_URL.replace(/\/+$/, '');
  } else if (req.headers) {
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:7090';
    const rawProto = req.headers['x-forwarded-proto'] || (req.connection?.encrypted ? 'https' : 'http');
    proxyBase = `${rawProto}://${rawHost}`.replace(/\/+$/, '');
  }

  if (!movieId) {
    return res.status(400).json({ error: 'Thiếu tham số movieId hoặc id' });
  }

  try {
    const { extractMovieId } = require('./api');
    movieId = extractMovieId(movieId);
    if (movieId && movieId.startsWith('tt')) {
      const { resolveImdbToRoPhimId } = require('./stream');
      const resolvedId = await resolveImdbToRoPhimId('movie', movieId);
      if (resolvedId) movieId = resolvedId;
    }
    const sNum = season ? parseInt(season, 10) : 1;
    const epNum = episode ? parseInt(episode, 10) : 1;

    const streamData = await resolveMovieStreams(movieId, sNum, epNum);
    const qLower = String(quality || 'master').toLowerCase().trim();

    // 1. Luồng 4K Ultra HD (quality=4k)
    if (qLower === '4k' || qLower === '4kuhd' || qLower === 'uhd' || qLower === '2160p') {
      const targetVariant = streamData.stream4k?.variant || streamData.variant4k || streamData.variants[0];
      if (targetVariant && targetVariant.url) {
        const miniMaster = buildTargetedMasterPlaylist(streamData.decryptedMaster, streamData.rawMasterUrl, targetVariant, proxyBase);
        res.removeHeader('server');
        res.removeHeader('cf-ray');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
        return res.send(miniMaster);
      }
    }

    // 2. Luồng 1080p Full HD (quality=1080p)
    if (qLower === '1080p' || qLower === '1080pfhd' || qLower === 'fhd') {
      const targetVariant = streamData.stream1080p?.variant || streamData.variant1080p || streamData.variants.find(v => 
        (v.quality && v.quality.includes('1080p')) || (v.width >= 1900 && v.width < 3800)
      ) || streamData.variants[1] || streamData.variants[0];
      if (targetVariant && targetVariant.url) {
        const miniMaster = buildTargetedMasterPlaylist(streamData.decryptedMaster, streamData.rawMasterUrl, targetVariant, proxyBase);
        res.removeHeader('server');
        res.removeHeader('cf-ray');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
        return res.send(miniMaster);
      }
    }

    // 3. Nếu chọn chất lượng variant cụ thể khác (720p, 480p...)
    if (qLower !== 'master' && qLower !== 'auto') {
      const cleaned = qLower.replace(/[^a-z0-9]/g, '');
      const match = streamData.variants.find(v => {
        const vq = v.quality.toLowerCase().replace(/[^a-z0-9]/g, '');
        return vq.includes(cleaned) || (v.resolution && v.resolution.includes(cleaned));
      });
      if (match && match.url) {
        const miniMaster = buildTargetedMasterPlaylist(streamData.decryptedMaster, streamData.rawMasterUrl, match, proxyBase);
        res.removeHeader('server');
        res.removeHeader('cf-ray');
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
        return res.send(miniMaster);
      }
    }

    // 4. Mặc định: Phục vụ Master M3U8 với Adaptive Bitrate và Multi-Audio
    const rewrittenMaster = rewriteM3u8Urls(streamData.decryptedMaster, streamData.rawMasterUrl, proxyBase);
    res.removeHeader('server');
    res.removeHeader('cf-ray');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300, stale-while-revalidate=600');
    return res.send(rewrittenMaster);
  } catch (err) {
    console.error(`[Direct Play Error] Movie: ${movieId} S${season || 1}E${episode || 1}:`, err.message);
    return res.status(500).json({
      error: 'Không thể giải mã luồng video',
      message: err.message,
      movieId,
      season,
      episode
    });
  }
}

/**
 * Image Proxy Handler: Chuyển tiếp và bypass Cloudflare Hotlink Protection (HTTP 403 Forbidden).
 * Nhận req.query.url, kiểm tra domain hợp lệ qua isAllowedProxyDomain (chống SSRF).
 * Gửi axios request tới upstream với headers Referer, Origin của www.rophim.soy và iPhone User-Agent.
 * Trả về stream binary ảnh với Content-Type của upstream và Cache-Control: public, max-age=604800.
 */
async function handlePosterProxy(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', '*');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  const rawUrl = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
  if (!rawUrl || typeof rawUrl !== 'string') {
    return res.status(400).send('Missing "url" query parameter');
  }

  const targetUrl = rawUrl.trim();

  // Kiểm tra domain hợp lệ chống SSRF (CVE-2023-API7, CWE-918)
  if (!isAllowedProxyDomain(targetUrl)) {
    return res.status(403).send('Forbidden: Target domain not permitted');
  }

  try {
    const upstreamHeaders = {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      'Referer': 'https://rophim.stream/',
      'Origin': 'https://rophim.stream',
      'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8'
    };

    if (req.method === 'HEAD') {
      const headRes = await axios.head(targetUrl, {
        headers: upstreamHeaders,
        timeout: 10000,
        validateStatus: (s) => s < 400
      });
      res.setHeader('Content-Type', headRes.headers['content-type'] || 'image/jpeg');
      res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=604800');
      if (headRes.headers['content-length']) {
        res.setHeader('Content-Length', headRes.headers['content-length']);
      }
      return res.status(200).end();
    }

    const response = await axios.get(targetUrl, {
      responseType: 'stream',
      headers: upstreamHeaders,
      timeout: 10000,
      validateStatus: (status) => status < 400
    });

    const contentType = response.headers['content-type'] || 'image/jpeg';
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'public, max-age=604800, s-maxage=604800');
    if (response.headers['content-length']) {
      res.setHeader('Content-Length', response.headers['content-length']);
    }

    // Gỡ bỏ header nhạy cảm từ origin/Cloudflare
    res.removeHeader('server');
    res.removeHeader('cf-ray');
    res.removeHeader('x-amz-request-id');

    response.data.on('error', (err) => {
      console.error(`[Poster Proxy Stream Error] ${targetUrl}:`, err.message);
      if (!res.headersSent) {
        res.status(502).end();
      } else {
        res.end();
      }
    });

    return response.data.pipe(res);
  } catch (err) {
    console.error(`[Poster Proxy Error] ${targetUrl}:`, err.message);
    const status = err.response && err.response.status ? err.response.status : 502;
    return res.status(status).send(`Failed to proxy image: ${err.message}`);
  }
}

/**
 * Đăng ký tất cả các streaming proxy routes vào Express app
 */
function registerProxyRoutes(app, getHostFn = null) {
  const getBase = (req) => {
    if (typeof getHostFn === 'function') return getHostFn(req);
    const rawHost = req.headers['x-forwarded-host'] || req.headers.host || 'localhost:7090';
    const rawProto = req.headers['x-forwarded-proto'] || (req.connection?.encrypted ? 'https' : 'http');
    return `${rawProto}://${rawHost}`.replace(/\/+$/, '');
  };

  // 0. Poster Proxy Routes
  app.get('/poster', handlePosterProxy);
  app.head('/poster', handlePosterProxy);

  // 1. Direct Play M3U8 Routes (.m3u8 ending for AVPlayer/Nuvio + backward compatibility)
  app.get([
    '/stream/play/:movieId/:season/:episode/:quality/playlist.m3u8',
    '/stream/play/:movieId/:season/:episode/playlist.m3u8',
    '/stream/play/:movieId/playlist.m3u8',
    '/stream/play/:movieId/:season?/:episode?',
    '/direct'
  ], async (req, res) => {
    await handleDirectPlay(req, res, null, null, null, null, getBase(req));
  });

  // 2. Segment TS Proxy Routes (.ts ending for AVPlayer/Nuvio + backward compatibility)
  app.get([
    '/stream/segment/:seq.ts',
    '/stream/segment/:filename',
    '/stream/segment'
  ], async (req, res) => {
    await handleSegmentProxy(req, res);
  });

  app.head([
    '/stream/segment/:seq.ts',
    '/stream/segment/:filename',
    '/stream/segment'
  ], async (req, res) => {
    await handleSegmentProxy(req, res);
  });

  // 3. M3U8 Proxy Routes
  app.get(['/stream/m3u8', '/stream/m3u8/:filename'], async (req, res) => {
    const targetUrl = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
    await handleM3u8Proxy(req, res, targetUrl, getBase(req));
  });
  app.head(['/stream/m3u8', '/stream/m3u8/:filename'], async (req, res) => {
    const targetUrl = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
    await handleM3u8Proxy(req, res, targetUrl, getBase(req));
  });

  // 4. Audio Proxy Routes
  app.get([
    '/stream/audio',
    '/stream/audio/:filename',
    '/stream/audio/playlist.m3u8'
  ], async (req, res) => {
    const targetUrl = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
    await handleAudioProxy(req, res, targetUrl, getBase(req));
  });
  app.head([
    '/stream/audio',
    '/stream/audio/:filename',
    '/stream/audio/playlist.m3u8'
  ], async (req, res) => {
    const targetUrl = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
    await handleAudioProxy(req, res, targetUrl, getBase(req));
  });

  // 5. Subtitle Proxy Routes
  app.get([
    '/stream/sub',
    '/stream/sub/:filename',
    '/stream/subtitles',
    '/stream/subtitles/:filename'
  ], async (req, res) => {
    const targetUrl = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
    await handleSubProxy(req, res, targetUrl, getBase(req));
  });
  app.head([
    '/stream/sub',
    '/stream/sub/:filename',
    '/stream/subtitles',
    '/stream/subtitles/:filename'
  ], async (req, res) => {
    const targetUrl = Array.isArray(req.query.url) ? req.query.url[0] : req.query.url;
    await handleSubProxy(req, res, targetUrl, getBase(req));
  });
}

module.exports = {
  ALLOWED_DOMAINS,
  BLOCKED_HOSTNAMES,
  isAllowedProxyDomain,
  sanitizeHeader,
  getUpstreamHeaders,
  stripPngHeader,
  rewriteM3u8Urls,
  processAndRewriteM3u8,
  buildTargetedMasterPlaylist,
  handleM3u8Proxy,
  handleAudioProxy,
  handleSubProxy,
  decodeVietnameseSubtitles,
  handleSegmentProxy,
  handleSegmentTsProxy: handleSegmentProxy,
  handleDirectPlay,
  handlePosterProxy,
  registerProxyRoutes
};
