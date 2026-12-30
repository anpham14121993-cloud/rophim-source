'use strict';

const axios = require('axios');
const https = require('https');
const { hexXorDecrypt, decryptAesGcmM3u8 } = require('./crypto');
const { extractMovieId } = require('./api');

const BASE_API = 'https://api.rophim.stream/api/v1';
const CF_WORKER_URL = '';
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const httpsAgent = new https.Agent({
  keepAlive: false,
  timeout: 15000
});

// Cache master m3u8 URLs ngắn hạn (5 phút) để tránh fetch lại trang embed liên tục
const resolveCache = new Map();
const RESOLVE_TTL = 5 * 60 * 1000;

function getCachedResolve(key) {
  const item = resolveCache.get(key);
  if (!item) return null;
  if (Date.now() > item.expiry) {
    resolveCache.delete(key);
    return null;
  }
  return item.data;
}

function setCachedResolve(key, data) {
  resolveCache.set(key, { data, expiry: Date.now() + RESOLVE_TTL });
  if (resolveCache.size > 500) {
    const first = resolveCache.keys().next().value;
    resolveCache.delete(first);
  }
}

/**
 * Bước 1: Gọi API lấy Player Embed URL từ movie ID.
 * GET https://api.rophim.stream/api/v1/player/getLink?movie_id={movieId}
 */
async function getPlayerEmbedUrl(movieId, season = null, episode = null) {
  const cleanId = extractMovieId(movieId);
  if (!cleanId) throw new Error('Movie ID không hợp lệ');

  try {
    const res = await axios.get(`${BASE_API}/player/getLink`, {
      params: { movie_id: cleanId },
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': 'https://rophim.stream/',
        'Origin': 'https://rophim.stream',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'vi,en-US;q=0.9,en;q=0.8'
      },
      timeout: 12000
    });

    if (!res.data || !res.data.status || !res.data.result) {
      throw new Error(`API getLink thất bại với Movie ID: ${cleanId}`);
    }

    let embedUrl = res.data.result;
    const urlObj = new URL(embedUrl);
    urlObj.searchParams.set('version', '1');

    if (season !== null && episode !== null) {
      urlObj.searchParams.set('season', String(season));
      urlObj.searchParams.set('episode', String(episode));
    }

    return urlObj.toString();
  } catch (err) {
    console.error(`[Resolver Step 1 getPlayerEmbedUrl] cleanId=${cleanId} status=${err.response?.status}:`, err.message);
    throw err;
  }
}

/**
 * Bước 2: Tải Iframe Embed HTML và giải mã cấu hình `data-cfg`.
 */
async function fetchAndDecryptDataCfg(embedUrl) {
  try {
    const res = await axios.get(embedUrl, {
      headers: {
        'User-Agent': BROWSER_UA,
        'Referer': 'https://rophim.stream/',
        'Origin': 'https://rophim.stream',
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
        'Accept-Language': 'vi,en-US;q=0.9,en;q=0.8',
        'Sec-Fetch-Dest': 'iframe',
        'Sec-Fetch-Mode': 'navigate',
        'Sec-Fetch-Site': 'cross-site'
      },
      timeout: 15000
    });

    const html = res.data;
    if (typeof html !== 'string') {
      throw new Error('Embed response không phải HTML');
    }

    // 1. Trích xuất meta verification tag để lấy key
    const metaMatch = html.match(/name="google-site-verification"\s+content="([^"]+)"/);
    if (!metaMatch) {
      throw new Error('Không tìm thấy thẻ meta google-site-verification trên trang embed');
    }

    const parts = metaMatch[1].split('.');
    if (parts.length < 3) {
      throw new Error(`Cấu trúc token google-site-verification không hợp lệ: ${metaMatch[1]}`);
    }
    const key = parts[2].split('').reverse().join('');

    // 2. Trích xuất chuỗi data-cfg
    const cfgMatch = html.match(/id="_v_wrap_8x"\s+data-cfg="([^"]+)"/);
    if (!cfgMatch) {
      throw new Error('Không tìm thấy container _v_wrap_8x chứa data-cfg');
    }
    const dataCfg = cfgMatch[1];

    // 3. Giải mã ma trận bằng Hex XOR
    const decryptedJsonStr = hexXorDecrypt(dataCfg, key);
    try {
      const config = JSON.parse(decryptedJsonStr);
      if (res.headers && res.headers['set-cookie']) {
        config._cookies = res.headers['set-cookie'];
      }
      return config;
    } catch (err) {
      throw new Error(`Giải mã JSON data-cfg thất bại: ${err.message}`);
    }
  } catch (err) {
    console.error(`[Resolver Step 2 fetchAndDecryptDataCfg] url=${embedUrl} status=${err.response?.status}:`, err.message);
    throw err;
  }
}

/**
 * Bước 3: Tải Master M3U8 từ CDN và giải mã AES-256-GCM.
 */
async function fetchAndDecryptMasterM3u8(masterUrl, refererUrl, cookies = []) {
  let cleanId = '';
  if (refererUrl) {
    const idMatch = refererUrl.match(/[?&]id=([^&]+)/);
    if (idMatch) cleanId = idMatch[1];
  } else if (masterUrl) {
    const urlMatch = masterUrl.match(/[\/=]([A-Za-z0-9_-]{6,16})[\/.]/);
    if (urlMatch) cleanId = urlMatch[1];
  }

  const effectiveReferer = refererUrl || ('https://api.rophim.stream/player/embed?id=' + (cleanId || '') + '&version=1');
  const cookieStr = Array.isArray(cookies) && cookies.length > 0
    ? cookies.map(c => c.split(';')[0]).join('; ')
    : '';

  try {
    const headers = {
      'User-Agent': BROWSER_UA,
      'Referer': effectiveReferer,
      'Origin': 'https://api.rophim.stream',
      'Accept': '*/*',
      'Accept-Language': 'vi,en-US;q=0.9,en;q=0.8',
      'sec-ch-ua': '"Chromium";v="134", "Not:A-Brand";v="24", "Google Chrome";v="134"',
      'sec-ch-ua-mobile': '?0',
      'sec-ch-ua-platform': '"macOS"',
      'Sec-Fetch-Dest': 'empty',
      'Sec-Fetch-Mode': 'cors',
      'Sec-Fetch-Site': 'cross-site'
    };
    if (cookieStr) headers['Cookie'] = cookieStr;

    const res = await axios.get(masterUrl, {
      headers,
      responseType: 'text',
      timeout: 15000,
      httpsAgent
    });

    const rawM3u8 = res.data;
    const decryptedM3u8 = decryptAesGcmM3u8(rawM3u8);
    return decryptedM3u8;
  } catch (err) {
    console.warn(`[Resolver Step 3 fetchAndDecryptMasterM3u8] url=${masterUrl} status=${err.response?.status}: ${err.message}. Trying Cloudflare Edge Worker proxy...`);
    // Upstream WAF 403 bypass qua Cloudflare Edge Worker
    if (CF_WORKER_URL && (err.response?.status === 403 || err.message?.includes('403') || masterUrl.includes('canthocdn.rophim.stream'))) {
      try {
        const workerUrl = `${CF_WORKER_URL}/stream/m3u8?url=${encodeURIComponent(masterUrl)}`;
        let m3u8Data = null;
        if (typeof fetch === 'function') {
          const wRes = await fetch(workerUrl, { headers: { 'User-Agent': BROWSER_UA } });
          if (wRes.ok) m3u8Data = await wRes.text();
        }
        if (!m3u8Data) {
          const workerRes = await axios.get(workerUrl, {
            responseType: 'text',
            timeout: 10000,
            headers: { 'User-Agent': BROWSER_UA }
          });
          if (workerRes.status === 200 && workerRes.data) m3u8Data = workerRes.data;
        }
        if (m3u8Data) {
          console.log('[Resolver Step 3] Cloudflare Edge Worker proxy fetch succeeded (Bypassed 403)!');
          if (m3u8Data.includes('#ENC-AESGCM;iv=')) {
            m3u8Data = decryptAesGcmM3u8(m3u8Data);
          }
          return m3u8Data;
        }
      } catch (workerErr) {
        console.error('[Resolver Step 3] Cloudflare Edge Worker proxy also failed:', workerErr.message);
      }
    }
    throw err;
  }
}

/**
 * Bước 4: Phân tích Master Playlist để lấy danh sách chất lượng video và audio.
 */
function parseMasterPlaylist(decryptedMasterContent, masterBaseUrl) {
  const lines = decryptedMasterContent.split(/\r?\n/);
  const variants = [];
  const audios = [];
  const subtitles = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    // Stream Variant: #EXT-X-STREAM-INF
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

        // Xác định nhãn độ phân giải (4K, 1080p, 720p, 480p, 360p)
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
          else if (width >= 800 || height >= 450) qualityLabel = '480p SD';
          else qualityLabel = '360p';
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
    }

    // Media: Audio & Subtitles
    if (line.startsWith('#EXT-X-MEDIA:')) {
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

  // Sắp xếp các luồng theo độ phân giải / bitrate giảm dần (4K -> 1080p -> 720p...)
  variants.sort((a, b) => b.bandwidth - a.bandwidth);

  // Phân tách rõ ràng 2 luồng phát riêng biệt: 4K Ultra HD và 1080p Full HD
  // 1. Luồng 4K Ultra HD: variant có độ phân giải >= 2160p, 3840x..., hoặc bandwidth cao nhất tương ứng 4K
  let variant4k = variants.find(v => 
    (v.width >= 3800 || v.height >= 1600) ||
    (v.resolution && (v.resolution.startsWith('3840') || v.resolution.endsWith('2160'))) ||
    (v.quality && v.quality.includes('4K')) ||
    (v.bandwidth >= 8000000 && !v.quality?.includes('1080p'))
  ) || null;

  // 2. Luồng 1080p Full HD: variant 1080p hoặc độ phân giải 1920x1080
  let variant1080p = variants.find(v =>
    (v !== variant4k) && (
      (v.quality && v.quality.includes('1080p')) ||
      (v.width >= 1900 && v.width < 3800) ||
      (v.height >= 800 && v.height < 1600) ||
      (v.resolution && (v.resolution.startsWith('1920') || v.resolution.endsWith('1080')))
    )
  ) || null;

  // 3. Tự động fallback nếu phim cũ không có 4K:
  // Fallback variant chất lượng cao nhất hiện có (720p HD hoặc cao nhất) nhưng vẫn luôn ưu tiên
  // và đảm bảo 2 luồng rõ ràng riêng biệt cho người dùng chọn
  if (!variant4k) {
    if (variant1080p) {
      // Khi không có 4K nhưng có 1080p:
      // Luồng 1 dùng 1080p (chất lượng cao nhất hiện có)
      variant4k = variant1080p;
      // Luồng 2 fallback sang 720p HD (hoặc variant kế tiếp) để đảm bảo 2 luồng riêng biệt
      variant1080p = variants.find(v => v !== variant4k && (
        (v.quality && v.quality.includes('720p')) ||
        (v.width >= 1200 && v.width < 1900) ||
        (v.height >= 600 && v.height < 1000)
      )) || variants.find(v => v !== variant4k) || variants[0] || null;
    } else {
      // Khi không có cả 4K lẫn 1080p (phim cũ chất lượng 720p hoặc thấp hơn):
      variant4k = variants[0] || null;
      variant1080p = (variants.length > 1 ? variants[1] : variants[0]) || null;
    }
  } else if (!variant1080p) {
    // Có 4K nhưng không có variant 1080p chuẩn: lấy variant kế tiếp sau 4K
    variant1080p = variants.find(v => v !== variant4k) || variants[0] || null;
  }

  return { variants, audios, subtitles, variant4k, variant1080p };
}

/**
 * Resolver Tổng hợp hoàn chỉnh: Nhận Movie ID (và Tập) -> Trả về cấu trúc Stream đầy đủ.
 */
async function resolveMovieStreams(movieId, season = null, episode = null) {
  const cleanId = extractMovieId(movieId);
  const cacheKey = `${cleanId}:s${season || 1}:e${episode || 1}`;
  const cached = getCachedResolve(cacheKey);
  if (cached) return cached;

  // 1. Lấy embed URL
  const embedUrl = await getPlayerEmbedUrl(cleanId, season, episode);

  // 2. Tải embed và giải mã data-cfg
  const cfg = await fetchAndDecryptDataCfg(embedUrl);
  if (!cfg.episode || !cfg.episode.link) {
    throw new Error('Config không chứa link M3U8 của tập phim');
  }

  const rawMasterUrl = cfg.episode.link;

  // 3. Tải và giải mã Master M3U8
  const decryptedMaster = await fetchAndDecryptMasterM3u8(rawMasterUrl, embedUrl, cfg._cookies || []);

  // 4. Bóc tách các Variant Streams & phân tách 2 luồng phát 4K UHD và 1080p Full HD
  const parsed = parseMasterPlaylist(decryptedMaster, rawMasterUrl);

  const sNum = season !== null ? (parseInt(season, 10) || 1) : 1;
  const epNum = episode !== null ? (parseInt(episode, 10) || 1) : 1;

  // Luồng 1: 4K Ultra HD (Tên hiển thị: "RoPhim · 4K Ultra HD [Direct]")
  const stream4k = {
    name: 'RoPhim · 4K Ultra HD [Direct]',
    title: parsed.variant4k
      ? `🔥 [4K Ultra HD] ${parsed.variant4k.resolution || '4K UHD'} · ${parsed.variant4k.bitrateMbps || ''} Mbps · Direct Decrypted`
      : '🔥 RoPhim · 4K Ultra HD [Direct]',
    quality: '4k',
    url: `/stream/play/${cleanId}/${sNum}/${epNum}?quality=4k`,
    directUrl: `/stream/play/${cleanId}/${sNum}/${epNum}?quality=4k`,
    variant: parsed.variant4k
  };

  // Luồng 2: 1080p Full HD (Tên hiển thị: "RoPhim · 1080p Full HD [Direct]")
  const stream1080p = {
    name: 'RoPhim · 1080p Full HD [Direct]',
    title: parsed.variant1080p
      ? `⭐ [1080p Full HD] ${parsed.variant1080p.resolution || '1080p FHD'} · ${parsed.variant1080p.bitrateMbps || ''} Mbps · Direct Decrypted`
      : '⭐ RoPhim · 1080p Full HD [Direct]',
    quality: '1080p',
    url: `/stream/play/${cleanId}/${sNum}/${epNum}?quality=1080p`,
    directUrl: `/stream/play/${cleanId}/${sNum}/${epNum}?quality=1080p`,
    variant: parsed.variant1080p
  };

  const result = {
    movieId: cleanId,
    typeMovie: cfg.typeMovie || (season !== null ? 'series' : 'single'),
    slugMovie: cfg.slugMovie || '',
    episode: cfg.episode,
    rawMasterUrl,
    decryptedMaster,
    variants: parsed.variants,
    audios: parsed.audios,
    subtitles: parsed.subtitles,
    variant4k: parsed.variant4k,
    variant1080p: parsed.variant1080p,
    stream4k,
    stream1080p,
    directStreams: [stream4k, stream1080p]
  };

  setCachedResolve(cacheKey, result);
  return result;
}

module.exports = {
  getPlayerEmbedUrl,
  fetchAndDecryptDataCfg,
  fetchAndDecryptMasterM3u8,
  parseMasterPlaylist,
  resolveMovieStreams
};
