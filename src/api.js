'use strict';

const axios = require('axios');
const https = require('https');

const BASE_API = 'https://api.rophim.stream/api/v1';
const STATIC_BASE = 'https://static.rophim.stream';
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w500';

// ── In-Memory Cache with TTL ──────────────────────────────────────────────────
const cache = new Map();
const CACHE_TTL_SHORT = 5 * 60 * 1000;   // 5 phút cho hot / search
const CACHE_TTL_LONG = 60 * 60 * 1000;  // 1 giờ cho detail / seasons

function getCached(key) {
  const item = cache.get(key);
  if (!item) return null;
  if (Date.now() > item.expiry) {
    cache.delete(key);
    return null;
  }
  return item.data;
}

function setCache(key, data, ttl = CACHE_TTL_SHORT) {
  cache.set(key, { data, expiry: Date.now() + ttl });
  // Giới hạn kích thước cache tránh tràn RAM
  if (cache.size > 1500) {
    const firstKey = cache.keys().next().value;
    cache.delete(firstKey);
  }
}

// ── High Performance HTTP Agent ───────────────────────────────────────────────
const httpsAgent = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 60000,
  maxSockets: 100,
  maxFreeSockets: 30,
  timeout: 15000
});

const apiClient = axios.create({
  baseURL: BASE_API,
  timeout: 15000,
  httpsAgent,
  headers: {
    'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36',
    'Referer': 'https://rophim.stream/',
    'Origin': 'https://rophim.stream',
    'Accept': 'application/json, text/plain, */*'
  }
});

/**
 * Thực thi HTTP GET với cơ chế tự động thử lại (Retry).
 */
async function apiGet(path, params = {}, cacheKey = null, ttl = CACHE_TTL_SHORT) {
  const key = cacheKey || `${path}:${JSON.stringify(params)}`;
  const cached = getCached(key);
  if (cached) return cached;

  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      const res = await apiClient.get(path, { params });
      if (res && res.data) {
        setCache(key, res.data, ttl);
        return res.data;
      }
    } catch (err) {
      lastErr = err;
      if (attempt === 1) {
        await new Promise(r => setTimeout(r, 400));
      }
    }
  }

  console.error(`[RoPhim API Error] GET ${path}:`, lastErr?.message);
  return null;
}

/**
 * Chuẩn hóa URL hình ảnh (Poster, Thumbnail, Backdrop).
 */
function normalizeImageUrl(path, size = '300-0') {
  if (!path || typeof path !== 'string') {
    return 'https://static.rophim.stream/images/poster-default.png';
  }
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return path;
  }
  if (path.length < 36 && path.startsWith('/')) {
    return `${TMDB_IMAGE_BASE}${path}`;
  }
  const cleanPath = path.replace(/^\/+/, '');
  return `${STATIC_BASE}/vimg/${size}/${cleanPath}`;
}

/**
 * Trích xuất Movie ID nguyên bản từ chuỗi ID hoặc Slug.
 * Ví dụ: "bao-dong-mayday.EgZK2KWx" -> "EgZK2KWx"
 *         "rophim:EgZK2KWx" -> "EgZK2KWx"
 */
function extractMovieId(input) {
  if (!input || typeof input !== 'string') return '';
  let clean = input.trim().replace(/^(series:|movie:|rophim:)+/i, '');
  // Nếu có dạng slug.movieId (ví dụ: lan-huong-nhu-co.AzVlNjg2)
  const dotParts = clean.split('.');
  if (dotParts.length > 1) {
    const candidate = dotParts[dotParts.length - 1];
    if (/^[a-zA-Z0-9_-]{6,16}$/.test(candidate)) {
      return candidate;
    }
  }
  // Nếu có dạng id:season:episode
  const colonParts = clean.split(':');
  if (colonParts.length > 0) {
    return colonParts[0];
  }
  return clean;
}

/**
 * Lấy danh sách phim Hot thịnh hành hiện tại.
 */
async function getHotMovies() {
  const data = await apiGet('/movie/hot', {}, 'api:movie:hot', CACHE_TTL_SHORT);
  if (data && data.result && Array.isArray(data.result)) {
    return data.result;
  }
  return [];
}

/**
 * Tìm kiếm phim theo từ khóa.
 */
async function searchMovies(keyword, limit = 20, page = 1, type = null) {
  if (!keyword || !keyword.trim()) return [];
  const params = {
    q: keyword.trim(),
    limit,
    page
  };
  if (type) params.type = type;
  const key = `search:${keyword}:${limit}:${page}:${type || ''}`;
  const data = await apiGet('/movie/filterV2', params, key, CACHE_TTL_SHORT);
  if (data && data.result && Array.isArray(data.result.items)) {
    return data.result.items;
  }
  if (data && Array.isArray(data.result)) {
    return data.result;
  }
  if (data && data.data && Array.isArray(data.data.items)) {
    return data.data.items;
  }
  if (data && Array.isArray(data.data)) {
    return data.data;
  }
  return [];
}

/**
 * Lọc phim theo loại (phim lẻ = 1, phim bộ = 2), thể loại, quốc gia, năm, cinema, category, genres.
 */
async function filterMovies(options = {}) {
  const params = {
    limit: options.limit || 20,
    page: options.page || 1,
    sort: options.sort || 'popular'
  };

  if (options.type) params.type = options.type;
  if (options.genre) params.genre = options.genre;
  if (options.genres) params.genres = options.genres;
  if (options.category) params.category = options.category;
  if (options.cinema !== undefined) params.cinema = options.cinema;
  if (options.is_shown_in_theater !== undefined) params.is_shown_in_theater = options.is_shown_in_theater;
  if (options.country) params.country = options.country;
  if (options.year) params.year = options.year;
  if (options.q) params.q = options.q;

  const key = `filter:${JSON.stringify(params)}`;
  const data = await apiGet('/movie/filterV2', params, key, CACHE_TTL_SHORT);
  if (data && data.result && Array.isArray(data.result.items)) {
    return data.result.items;
  }
  if (data && Array.isArray(data.result)) {
    return data.result;
  }
  if (data && data.data && Array.isArray(data.data.items)) {
    return data.data.items;
  }
  if (data && Array.isArray(data.data)) {
    return data.data;
  }
  return [];
}

/**
 * Lấy thông tin chi tiết một bộ phim.
 */
async function getMovieDetail(movieIdOrSlug) {
  const movieId = extractMovieId(movieIdOrSlug);
  if (!movieId) return null;

  const data = await apiGet(`/movie/detail/${movieId}`, {}, `detail:${movieId}`, CACHE_TTL_LONG);
  if (data && data.result) {
    return data.result;
  }
  return null;
}

/**
 * Lấy danh sách Season và Tập phim cho Phim bộ (Series).
 */
async function getMovieSeasons(movieIdOrSlug) {
  const movieId = extractMovieId(movieIdOrSlug);
  if (!movieId) return [];

  const data = await apiGet('/movie/seasons', { mId: movieId }, `seasons:${movieId}`, CACHE_TTL_LONG);
  if (data && data.result && Array.isArray(data.result)) {
    return data.result;
  }
  return [];
}

module.exports = {
  STATIC_BASE,
  apiGet,
  normalizeImageUrl,
  extractMovieId,
  getHotMovies,
  searchMovies,
  filterMovies,
  getMovieDetail,
  getMovieSeasons
};
