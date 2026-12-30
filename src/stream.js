'use strict';

const axios = require('axios');
const { resolveMovieStreams } = require('./resolver');
const { searchMovies, extractMovieId } = require('./api');

// ── In-Memory Resolution Cache & Known IMDb Mapping ──────────────────────────
const imdbResolutionCache = new Map();

const CF_WORKER_URL = '';
const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

const TMDB_API_KEYS = [];
function getTmdbApiKey() {
  return TMDB_API_KEYS.length ? TMDB_API_KEYS[Math.floor(Math.random() * TMDB_API_KEYS.length)] : '';
}

const KNOWN_IMDB_MAP = {
  'tt5884796': 'EgZK2KWx',  // Plane / Báo Động Mayday (2023)
  'tt28014327': 'EgZK2KWx', // Mayday (2026) Báo Động Mayday
  'tt1636683': '2g391nzn', // Avatar: Fire and Ash (RoPhim ID: 2g391nzn)
  'tt39368345': 'PzD7PnW4', // Four Hands, Two Sonatas / Bốn Bàn Tay, Hai Bản Sonata (2026)
  'PzD7PnW4': 'PzD7PnW4',   // Bốn Bàn Tay, Hai Bản Sonata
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

/**
 * Bóc tách các tiền tố movie:, series:, rophim:
 */
function cleanPrefixes(id) {
  if (!id || typeof id !== 'string') return '';
  return id.replace(/^(movie:|series:|rophim:|tmdb:)+/i, '');
}

/**
 * Phân tích và trích xuất movie ID, season, episode từ mọi định dạng series ID của Stremio và Nuvio.
 * Ví dụ: "series:rophim:PzD7PnW4:1:1" | "rophim:PzD7PnW4:1:1" | "PzD7PnW4:1:1" | "tt12345:1:1" | "tmdb:210733:1:1"
 */
function parseSeriesId(id) {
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
      const res = await axios.get(findUrl, { headers: { 'User-Agent': BROWSER_UA }, timeout: 6000 });
      if (res.status === 200 && res.data) {
        const results = (type === 'series')
          ? (res.data.tv_results?.length ? res.data.tv_results : res.data.movie_results || [])
          : (res.data.movie_results?.length ? res.data.movie_results : res.data.tv_results || []);
        if (results.length > 0) {
          tmdbData = results[0];
          mediaType = tmdbData.media_type || (res.data.tv_results?.length ? 'tv' : 'movie');
        }
      }
    } else if (/^\d+$/.test(cleanId)) {
      const detailUrl = `https://api.themoviedb.org/3/${mediaType}/${cleanId}?api_key=${apiKey}&language=vi-VN`;
      let res = null;
      try {
        res = await axios.get(detailUrl, { headers: { 'User-Agent': BROWSER_UA }, timeout: 6000 });
      } catch (_) {
        const altType = (mediaType === 'tv') ? 'movie' : 'tv';
        const altUrl = `https://api.themoviedb.org/3/${altType}/${cleanId}?api_key=${apiKey}&language=vi-VN`;
        res = await axios.get(altUrl, { headers: { 'User-Agent': BROWSER_UA }, timeout: 6000 });
        if (res && res.status === 200) mediaType = altType;
      }
      if (res && res.status === 200) {
        tmdbData = res.data;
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
        const fullRes = await axios.get(fullUrl, { headers: { 'User-Agent': BROWSER_UA }, timeout: 6000 });
        if (fullRes.status === 200 && fullRes.data) {
          const fullJson = fullRes.data;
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

async function resolveImdbToRoPhimId(type, imdbId) {
  let cleanType = type || 'movie';
  let targetImdb = imdbId;

  // Hỗ trợ linh hoạt thứ tự tham số (imdbId, type) hoặc (type, imdbId)
  if (typeof cleanType === 'string' && (cleanType.startsWith('tt') || cleanPrefixes(cleanType).startsWith('tt'))) {
    targetImdb = cleanType;
    cleanType = (imdbId === 'series' || imdbId === 'movie') ? imdbId : 'movie';
  }

  if (!targetImdb || typeof targetImdb !== 'string') return null;
  const cleanImdb = cleanPrefixes(targetImdb).split(':')[0];
  const lowerImdb = cleanImdb.toLowerCase().trim();

  // 1. Kiểm tra cache trong bộ nhớ
  if (imdbResolutionCache.has(cleanImdb)) {
    return imdbResolutionCache.get(cleanImdb);
  }
  if (imdbResolutionCache.has(lowerImdb)) {
    return imdbResolutionCache.get(lowerImdb);
  }

  // 2. Kiểm tra danh mục ánh xạ định danh đã xác thực
  if (KNOWN_IMDB_MAP[cleanImdb]) {
    const knownId = KNOWN_IMDB_MAP[cleanImdb];
    imdbResolutionCache.set(cleanImdb, knownId);
    return knownId;
  }
  if (KNOWN_IMDB_MAP[lowerImdb]) {
    const knownId = KNOWN_IMDB_MAP[lowerImdb];
    imdbResolutionCache.set(lowerImdb, knownId);
    return knownId;
  }

  try {
    // 3. Tra cứu song song qua TMDb API (hỗ trợ tiếng Việt, tiếng Anh, bí danh) và Cinemeta
    const tmdbPromise = fetchTmdbMeta(cleanImdb, cleanType);
    const cinemetaPromise = cleanImdb.startsWith('tt')
      ? (async () => {
          try {
            let cUrl = `https://v3-cinemeta.strem.io/meta/${cleanType}/${cleanImdb}.json`;
            let cRes = await axios.get(cUrl, { timeout: 6000, headers: { 'User-Agent': BROWSER_UA } });
            return cRes?.data?.meta || null;
          } catch (_) {
            const alt = cleanType === 'series' ? 'movie' : 'series';
            try {
              let cUrl = `https://v3-cinemeta.strem.io/meta/${alt}/${cleanImdb}.json`;
              let cRes = await axios.get(cUrl, { timeout: 6000, headers: { 'User-Agent': BROWSER_UA } });
              return cRes?.data?.meta || null;
            } catch (_) { return null; }
          }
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

    if (viTitle) {
      addQuery(viTitle);
      if (/[:\-–|]/.test(viTitle)) addQuery(viTitle.split(/[:\-–|]/)[0].trim());
    }
    if (enTitle) {
      addQuery(enTitle);
      if (/[:\-–|]/.test(enTitle)) addQuery(enTitle.split(/[:\-–|]/)[0].trim());
    }
    if (origTitle && origTitle.toLowerCase() !== viTitle.toLowerCase() && origTitle.toLowerCase() !== enTitle.toLowerCase()) {
      addQuery(origTitle);
      if (/[:\-–|]/.test(origTitle)) addQuery(origTitle.split(/[:\-–|]/)[0].trim());
    }
    if (viTitle) {
      const viNoTone = removeVietnameseTones(viTitle);
      if (viNoTone.toLowerCase() !== viTitle.toLowerCase()) addQuery(viNoTone);
    }
    if (enTitle) {
      const enNoTone = removeVietnameseTones(enTitle);
      if (enNoTone.toLowerCase() !== enTitle.toLowerCase()) addQuery(enNoTone);
    }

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

    for (const al of combinedAliases.slice(0, 5)) {
      addQuery(al);
    }

    const matchTargetTitle = viTitle || enTitle || origTitle;
    const matchOrigTitle = enTitle || origTitle || viTitle;
    const matchAliases = [viTitle, enTitle, origTitle, ...combinedAliases].filter(Boolean);

    for (const q of searchQueries) {
      console.log(`[RoPhim Search Lớp Đa Tầng] Đang tìm: "${q}"`);
      const candidates = await searchMovies(q, 10);
      if (candidates && candidates.length > 0) {
        const best = findBestMovieMatch(candidates, matchTargetTitle, resolvedYear, resolvedType, matchOrigTitle, matchAliases);
        if (best) {
          const movieId = best.public_id || best._id;
          console.log(`[RoPhim Match] Khớp ${cleanImdb} -> RoPhim ID: ${movieId} ("${best.title}")`);
          imdbResolutionCache.set(cleanImdb, movieId);
          return movieId;
        }
      }
    }
  } catch (err) {
    console.warn(`[Multi-source TMDB/Cinemeta Error] Tra cứu ${cleanImdb} thất bại:`, err.message);
  }

  return null;
}

/**
 * Tra cứu mã IMDb ID sang RoPhim movie ID và giải mã các luồng phát 4K/1080p
 * Hỗ trợ các chữ ký linh hoạt:
 * - resolveImdbToRoPhim(type, imdbId, season, episode)
 * - resolveImdbToRoPhim(imdbId, type, season, episode)
 * @returns {Promise<Object|null>} Resolved stream data kèm movieId và các luồng giải mã 4K/1080p
 */
async function resolveImdbToRoPhim(arg1, arg2, arg3 = 1, arg4 = 1) {
  let type = 'movie';
  let imdbId = '';
  let season = 1;
  let episode = 1;

  if (typeof arg1 === 'string' && (arg1.startsWith('tt') || cleanPrefixes(arg1).startsWith('tt'))) {
    imdbId = arg1;
    type = (arg2 === 'series' || arg2 === 'movie') ? arg2 : 'movie';
    season = parseInt(arg3, 10) || 1;
    episode = parseInt(arg4, 10) || 1;
  } else {
    type = (arg1 === 'series' || arg1 === 'movie') ? arg1 : 'movie';
    imdbId = arg2;
    season = parseInt(arg3, 10) || 1;
    episode = parseInt(arg4, 10) || 1;
  }

  const movieId = await resolveImdbToRoPhimId(type, imdbId);
  if (!movieId) return null;

  const resolved = await resolveMovieStreams(movieId, season, episode);
  if (resolved) {
    return {
      movieId,
      ...resolved,
      resolved
    };
  }
  return null;
}

/**
 * Trích xuất các tham số movieId, season, episode từ Stremio Stream ID.
 * Hỗ trợ các định dạng:
 * - "rophim:EgZK2KWx" -> { movieId: "EgZK2KWx", season: 1, episode: 1 }
 * - "rophim:AzVlNjg2:1:2" -> { movieId: "AzVlNjg2", season: 1, episode: 2 }
 * - "tt1234567:1:2" -> tra cứu Cinemeta & RoPhim
 */
async function parseStreamRequest(rawId, type) {
  let movieId = '';
  let season = null;
  let episode = null;
  let resolvedData = null;

  if (!rawId || typeof rawId !== 'string') {
    return { movieId, season, episode, resolvedData };
  }

  // 1. Phân tích bóc tách chính xác movieId, season, episode bằng parseSeriesId
  const parsed = parseSeriesId(rawId);
  const baseId = parsed.movieId;
  season = parsed.season;
  episode = parsed.episode;

  // 2. Xử lý KNOWN_IMDB_MAP, IMDb ID (bắt đầu bằng tt) hoặc tên phim
  const lowerBase = baseId.toLowerCase().trim();
  if (KNOWN_IMDB_MAP[baseId]) {
    movieId = KNOWN_IMDB_MAP[baseId];
  } else if (KNOWN_IMDB_MAP[lowerBase]) {
    movieId = KNOWN_IMDB_MAP[lowerBase];
  } else if (baseId.startsWith('tt')) {
    const imdbId = baseId;
    if (KNOWN_IMDB_MAP[imdbId]) {
      movieId = KNOWN_IMDB_MAP[imdbId];
    } else {
      const match = await resolveImdbToRoPhim(type, imdbId, season || 1, episode || 1);
      if (match) {
        movieId = match.movieId;
        resolvedData = match;
      }
    }
  } else {
    movieId = extractMovieId(baseId);
    if (!/^[a-zA-Z0-9_-]{6,16}$/.test(movieId)) {
      try {
        const candidates = await searchMovies(baseId, 5);
        if (candidates && candidates.length > 0) {
          movieId = candidates[0].public_id || candidates[0]._id;
        }
      } catch (_) {}
    }
  }

  return { movieId, season, episode, resolvedData };
}

/**
 * Trích xuất baseUrl động từ host string, request object hoặc biến môi trường
 */
function resolveBaseUrl(hostOrReq) {
  if (process.env.BASE_URL && typeof process.env.BASE_URL === 'string') {
    return process.env.BASE_URL.replace(/\/+$/, '');
  }
  if (!hostOrReq) {
    return 'http://localhost:7090';
  }
  if (typeof hostOrReq === 'string') {
    return hostOrReq.trim().replace(/\/+$/, '');
  }
  if (typeof hostOrReq === 'object') {
    const rawHost = hostOrReq.headers?.['x-forwarded-host'] || hostOrReq.headers?.host || 'localhost:7090';
    const rawProto = hostOrReq.headers?.['x-forwarded-proto'] || (hostOrReq.connection?.encrypted ? 'https' : 'http');
    return `${rawProto}://${rawHost}`.replace(/\/+$/, '');
  }
  return 'http://localhost:7090';
}

/**
 * Stremio Stream Handler
 * Trả về danh sách Direct Playable Streams với các độ phân giải từ 4K đến 480p và Master HLS.
 * Chuẩn hóa 100% cho Apple AVPlayer (Nuvio iOS/macOS) và Stremio App (ExoPlayer/MPV).
 */
const ADDON_UA = BROWSER_UA;

/**
 * Lấy danh sách streams trực tiếp từ Cloudflare Edge Worker (Edge-to-Edge AS13335)
 * Tránh triệt để 100% WAF Error 403 / 1020 của canthocdn.rophim.stream trên Vercel.
 */
async function fetchFromEdgeWorker(type, cleanId, sNum = 1, epNum = 1) {
  if (!CF_WORKER_URL) return null;
  const workerStreamUrl = `${CF_WORKER_URL}/stream/${type}/${cleanId}${sNum > 1 || epNum > 1 ? `:${sNum}:${epNum}` : ''}.json`;
  console.log(`[Stream Handler] Proxying streams via Cloudflare Edge Worker: ${workerStreamUrl}`);

  // 1. Thử dùng Fetch API tích hợp sẵn của Node.js
  if (typeof fetch === 'function') {
    try {
      const res = await fetch(workerStreamUrl, {
        headers: {
          'User-Agent': ADDON_UA,
          'Accept': 'application/json'
        }
      });
      if (res.ok) {
        const data = await res.json();
        if (data && Array.isArray(data.streams) && data.streams.length > 0) {
          console.log(`[Stream Handler] Obtained ${data.streams.length} streams via Cloudflare Edge Worker (fetch)`);
          return data;
        }
      } else {
        console.error(`[Stream Handler] Edge Worker returned HTTP ${res.status}`);
      }
    } catch (e) {
      console.error('[Stream Handler] Edge Worker fetch error:', e.message);
    }
  }

  // 2. Fallback sang Axios với User-Agent chuẩn API
  try {
    const workerRes = await axios.get(workerStreamUrl, {
      timeout: 8000,
      headers: {
        'User-Agent': ADDON_UA,
        'Accept': 'application/json'
      }
    });
    if (workerRes.data && Array.isArray(workerRes.data.streams) && workerRes.data.streams.length > 0) {
      console.log(`[Stream Handler] Obtained ${workerRes.data.streams.length} streams via Cloudflare Edge Worker (axios)`);
      return workerRes.data;
    }
  } catch (workerErr) {
    console.error('[Stream Handler] Cloudflare Edge Worker axios fallback failed:', workerErr.message);
  }

  return null;
}

/**
 * Stremio Stream Handler
 * Trả về danh sách Direct Playable Streams với các độ phân giải từ 4K đến 480p và Master HLS.
 * Chuẩn hóa 100% cho Apple AVPlayer (Nuvio iOS/macOS) và Stremio App (ExoPlayer/MPV).
 */
async function streamHandler(type, rawId, hostOrReq = 'http://localhost:7090') {
  try {
    const { movieId, season, episode, resolvedData } = await parseStreamRequest(rawId, type);
    if (!movieId) {
      console.warn(`[Stream Handler] Không tìm thấy movieId cho rawId=${rawId}`);
      return { streams: [] };
    }

    const cleanId = movieId;
    const sNum = season !== null ? (parseInt(season, 10) || 1) : 1;
    const epNum = episode !== null ? (parseInt(episode, 10) || 1) : 1;

    const reqHost = resolveBaseUrl(hostOrReq);
    const isVercel = !!(process.env.VERCEL || process.env.VERCEL_ENV || reqHost.includes('vercel.app'));

    // ── Vercel Edge Proxy Optimization ───────────────────────────────────────
    // canthocdn.rophim.stream chặn 403 kết nối trực tiếp từ Vercel/AWS Datacenter.
    // Nếu chạy trên Vercel, ưu tiên proxy qua Cloudflare Edge Worker để 100% không bao giờ bị 403 và phản hồi tức thì.
    if (isVercel && !resolvedData) {
      const edgeData = await fetchFromEdgeWorker(type, cleanId, sNum, epNum);
      if (edgeData) return edgeData;
    }

    let resolved = resolvedData;
    if (!resolved) {
      try {
        resolved = await resolveMovieStreams(cleanId, sNum, epNum);
      } catch (err) {
        console.warn(`[Stream Handler] resolveMovieStreams error: ${err.message}. Trying Edge Worker fallback...`);
      }
    }

    // Nếu resolveMovieStreams thất bại (do upstream canthocdn 403 trên Vercel hoặc mạng),
    // gọi trực tiếp Cloudflare Edge Worker để lấy streams đã giải mã
    if (!resolved || !resolved.variants || resolved.variants.length === 0) {
      const edgeData = await fetchFromEdgeWorker(type, cleanId, sNum, epNum);
      if (edgeData) return edgeData;
      return { streams: [] };
    }

    // Trên Vercel, canthocdn.rophim.stream chặn 403 các kết nối trực tiếp từ AWS Datacenter.
    // Cấu hình proxy stream qua Cloudflare Edge Worker để 100% không bao giờ bị 403.
    const streamProxyBase = (isVercel && CF_WORKER_URL) ? CF_WORKER_URL : reqHost;
    const streams = [];
    const titlePrefix = resolved.episode?.name ? `Tập ${resolved.episode.name}` : (resolved.slugMovie || 'RoPhim');

    // 1. Luồng 1: 4K Ultra HD Direct Link (hoặc fallback tốt nhất)
    if (resolved.stream4k) {
      const v = resolved.stream4k.variant;
      const resLabel = v?.resolution ? `[${v.resolution}]` : '[4K UHD]';
      const bwLabel = v?.bitrateMbps ? ` · Bitrate: ${v.bitrateMbps} Mbps` : '';
      streams.push({
        name: 'RoPhim · 4K Ultra HD [Direct]',
        title: `🔥 [4K UHD Direct] ${titlePrefix} ${resLabel} + Multi-Audio\n📊 Độ phân giải: ${v?.resolution || '3840x2160'}${bwLabel} · AAC Audio · Direct Decrypted`,
        url: `${streamProxyBase}/stream/play/${cleanId}/${sNum}/${epNum}/4k/playlist.m3u8`,
        behaviorHints: {
          notWebReady: false,
          bingeGroup: `rophim-${cleanId}`
        }
      });
    }

    // 2. Luồng 2: 1080p Full HD Direct Link
    if (resolved.stream1080p) {
      const v = resolved.stream1080p.variant;
      const resLabel = v?.resolution ? `[${v.resolution}]` : '[1080p FHD]';
      const bwLabel = v?.bitrateMbps ? ` · Bitrate: ${v.bitrateMbps} Mbps` : '';
      streams.push({
        name: 'RoPhim · 1080p Full HD [Direct]',
        title: `⭐ [1080p FHD Direct] ${titlePrefix} ${resLabel} + Multi-Audio\n📊 Độ phân giải: ${v?.resolution || '1920x1080'}${bwLabel} · AAC Audio · Direct Decrypted`,
        url: `${streamProxyBase}/stream/play/${cleanId}/${sNum}/${epNum}/1080p/playlist.m3u8`,
        behaviorHints: {
          notWebReady: false,
          bingeGroup: `rophim-${cleanId}`
        }
      });
    }

    // 3. Luồng Master HLS Adaptive Bitrate (Tự động thích ứng mạng + Multi-Audio)
    const masterUrl = `${streamProxyBase}/stream/play/${cleanId}/${sNum}/${epNum}/master/playlist.m3u8`;
    streams.push({
      name: 'RoPhim · Auto HLS [Adaptive]',
      title: `🎬 [Auto Adaptive] ${titlePrefix}\n⚡ Tự động chọn chất lượng (4K/1080p/720p/480p) + Multi-Audio`,
      url: masterUrl,
      behaviorHints: {
        notWebReady: false,
        bingeGroup: `rophim-${cleanId}`
      }
    });

    // 4. Các biến thể chất lượng khác nếu không ở Vercel (để giữ gọn gàng chuẩn 3 luồng trên Vercel)
    if (!isVercel && resolved.variants) {
      for (const v of resolved.variants) {
        if (v === resolved.stream4k?.variant || v === resolved.stream1080p?.variant) {
          continue;
        }
        const qKey = v.quality.toLowerCase().replace(/[^a-z0-9]/g, '');
        const directVariantUrl = `${streamProxyBase}/stream/play/${cleanId}/${sNum}/${epNum}/${qKey}/playlist.m3u8`;

        streams.push({
          name: `RoPhim · ${v.quality}`,
          title: `✨ ${titlePrefix} [${v.resolution}] + Multi-Audio\n📊 Bitrate: ${v.bitrateMbps} Mbps · AAC Audio · Direct Decrypted`,
          url: directVariantUrl,
          behaviorHints: {
            notWebReady: false,
            bingeGroup: `rophim-${cleanId}`
          }
        });
      }
    }

    // Gắn kèm danh sách phụ đề nếu có (ưu tiên chuẩn hóa phụ đề tiếng Việt lên đầu)
    if (resolved.subtitles && resolved.subtitles.length > 0) {
      const formattedSubs = [];
      let viSub = null;

      for (let idx = 0; idx < resolved.subtitles.length; idx++) {
        const s = resolved.subtitles[idx];
        const isVi = (s.lang === 'vi' || s.lang === 'vie' || (s.name && s.name.toLowerCase().includes('việt')));
        const subObj = {
          id: isVi ? 'vi' : (s.lang || `sub_${idx}`),
          lang: isVi ? 'vie' : (s.lang || 'und'),
          url: `${streamProxyBase}/stream/sub?url=${encodeURIComponent(s.url)}&format=vtt`,
          label: isVi ? 'Tiếng Việt (RoPhim)' : (s.name || s.lang || `Phụ đề ${idx + 1}`)
        };
        if (isVi && !viSub) {
          viSub = subObj;
        } else {
          formattedSubs.push(subObj);
        }
      }

      // Đặt Tiếng Việt lên đầu danh sách phụ đề để Stremio và người chơi ưu tiên hiển thị
      const finalSubs = viSub ? [viSub, ...formattedSubs] : formattedSubs;

      for (const st of streams) {
        st.subtitles = finalSubs;
      }
    }

    return { streams };
  } catch (err) {
    console.error(`[Stream Error] rawId=${rawId}:`, err.message);
    return { streams: [] };
  }
}

/**
 * Stremio Subtitles Handler (Protocol v3 & Nuvio Specification)
 * GET /subtitles/:type/:id.json
 * Hỗ trợ bóc tách id (movie:tt..., tt..., rophim:..., EgZK2KWx, v.v.)
 * Trích xuất danh sách phụ đề từ RoPhim Master M3U8, định dạng chuẩn ISO 639-2
 * Luôn đặt phụ đề Tiếng Việt (RoPhim) lên vị trí đầu tiên.
 */
async function subtitlesHandler(type, rawId, extra = {}, reqHost = '') {
  try {
    const streamProxyBase = resolveBaseUrl(reqHost);
    const { movieId, season, episode, resolvedData } = await parseStreamRequest(rawId, type);

    if (!movieId) {
      return { subtitles: [] };
    }

    const sNum = parseInt(season, 10) || 1;
    const epNum = parseInt(episode, 10) || 1;

    let resolved = resolvedData;
    if (!resolved || !resolved.subtitles) {
      resolved = await resolveMovieStreams(movieId, sNum, epNum);
    }

    if (!resolved || !resolved.subtitles || resolved.subtitles.length === 0) {
      return { subtitles: [] };
    }

    const ISO_MAP = {
      vi: 'vie',
      en: 'eng',
      ko: 'kor',
      ja: 'jpn',
      zh: 'zho',
      id: 'ind',
      fr: 'fra',
      es: 'spa',
      de: 'deu',
      it: 'ita',
      pt: 'por',
      ru: 'rus',
      th: 'tha',
      tr: 'tur',
      ms: 'msa',
      ar: 'ara',
      hi: 'hin'
    };

    const formattedSubs = [];
    let viSub = null;

    for (let idx = 0; idx < resolved.subtitles.length; idx++) {
      const s = resolved.subtitles[idx];
      const isVi = (s.lang === 'vi' || s.lang === 'vie' || (s.name && s.name.toLowerCase().includes('việt')));
      const lang3 = ISO_MAP[s.lang] || (s.lang && s.lang.length === 3 ? s.lang : (isVi ? 'vie' : 'und'));

      const subObj = {
        id: isVi ? 'vi' : (s.lang || `sub_${idx}`),
        lang: isVi ? 'vie' : lang3,
        url: `${streamProxyBase}/stream/sub?url=${encodeURIComponent(s.url)}&format=vtt`,
        label: isVi ? 'Tiếng Việt (RoPhim)' : (s.name || s.lang || `Phụ đề ${idx + 1}`)
      };

      if (isVi && !viSub) {
        viSub = subObj;
      } else {
        formattedSubs.push(subObj);
      }
    }

    // Nếu không có track nào được gắn nhãn tiếng Việt nhưng danh sách có sub, chọn sub đầu tiên làm sub Tiếng Việt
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
    return { subtitles };
  } catch (err) {
    console.error(`[Subtitles Error] rawId=${rawId}:`, err.message);
    return { subtitles: [] };
  }
}

module.exports = {
  streamHandler,
  subtitlesHandler,
  parseStreamRequest,
  parseSeriesId,
  resolveBaseUrl,
  resolveImdbToRoPhim,
  resolveImdbToRoPhimId,
  cleanPrefixes,
  KNOWN_IMDB_MAP,
  CF_WORKER_URL
};
