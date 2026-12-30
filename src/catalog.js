'use strict';

const axios = require('axios');
const { getHotMovies, searchMovies, filterMovies, normalizeImageUrl } = require('./api');

const TMDB_API_KEYS = [];
function getTmdbApiKey() {
  return TMDB_API_KEYS.length ? TMDB_API_KEYS[Math.floor(Math.random() * TMDB_API_KEYS.length)] : '';
}

/**
 * Bảng ánh xạ 11 thể loại chuẩn Stremio sang category slug & genre ID chính thức của RoPhim API.
 */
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

/**
 * Trích xuất URL Poster chính xác của phim từ đối tượng RoPhim.
 * Ưu tiên:
 * 1. m.images?.posters?.[0]?.path ghép với https://static.rophim.stream/vimg/300-0/
 * 2. m.thumb_url hoặc m.poster_url
 * 3. Fallbacks bổ sung: poster_path, poster, horizontal_posters
 */
function extractItemPoster(m) {
  if (!m) return 'https://static.rophim.stream/images/poster-default.png';
  if (typeof m === 'string') {
    if (m.startsWith('http://') || m.startsWith('https://')) return m;
    const clean = m.replace(/^\/+/, '');
    return `https://static.rophim.stream/vimg/300-0/${clean}`;
  }

  // 1. Trích xuất m.images?.posters?.[0]?.path (ghép với https://static.rophim.stream/vimg/300-0/)
  const posterPath = m.images?.posters?.[0]?.path;
  if (posterPath && typeof posterPath === 'string') {
    if (posterPath.startsWith('http://') || posterPath.startsWith('https://')) {
      return posterPath;
    }
    const cleanPath = posterPath.replace(/^\/+/, '');
    return `https://static.rophim.stream/vimg/300-0/${cleanPath}`;
  }

  // 2. Trích xuất m.thumb_url hoặc m.poster_url
  if (m.thumb_url && typeof m.thumb_url === 'string') {
    if (m.thumb_url.startsWith('http://') || m.thumb_url.startsWith('https://')) {
      return m.thumb_url;
    }
    return `https://static.rophim.stream/vimg/300-0/${m.thumb_url.replace(/^\/+/, '')}`;
  }

  if (m.poster_url && typeof m.poster_url === 'string') {
    if (m.poster_url.startsWith('http://') || m.poster_url.startsWith('https://')) {
      return m.poster_url;
    }
    return `https://static.rophim.stream/vimg/300-0/${m.poster_url.replace(/^\/+/, '')}`;
  }

  // 3. Fallbacks bổ sung: poster_path, poster, horizontal_posters, backdrops
  const fallback = m.poster_path || m.poster ||
    m.images?.horizontal_posters?.[0]?.path ||
    m.images?.backdrops?.[0]?.path ||
    (Array.isArray(m.posters) && m.posters[0]?.path) || '';

  if (fallback && typeof fallback === 'string') {
    if (fallback.startsWith('http://') || fallback.startsWith('https://')) {
      return fallback;
    }
    return `https://static.rophim.stream/vimg/300-0/${fallback.replace(/^\/+/, '')}`;
  }

  return 'https://static.rophim.stream/images/poster-default.png';
}

/**
 * Trích xuất URL Backdrop / Banner của phim.
 */
function extractItemBackdrop(item) {
  if (!item) return '';
  if (typeof item === 'string') {
    if (item.startsWith('http://') || item.startsWith('https://')) return item;
    return `https://static.rophim.stream/vimg/300-0/${item.replace(/^\/+/, '')}`;
  }
  const p = item.images?.horizontal_posters?.[0]?.path ||
    item.images?.backdrops?.[0]?.path ||
    item.backdrop_url ||
    item.backdrop_path ||
    item.backdrop ||
    (Array.isArray(item.backdrops) && item.backdrops[0]?.path) ||
    '';
  if (!p) return '';
  if (typeof p === 'string' && (p.startsWith('http://') || p.startsWith('https://'))) return p;
  return `https://static.rophim.stream/vimg/300-0/${String(p).replace(/^\/+/, '')}`;
}

/**
 * Chuyển đổi dữ liệu phim từ RoPhim API sang định dạng Stremio Meta Preview.
 * Đảm bảo 100% item có posterShape: "poster" và poster URL trỏ qua Image Proxy /poster?url=...
 */
function toStremioMetaPreview(item, baseUrl = '') {
  const isSeries = item.type === 2 || item.typeMovie === 'series';
  const type = isSeries ? 'series' : 'movie';
  const id = `rophim:${item.public_id || item._id}`;

  const rawPoster = extractItemPoster(item);
  const rawBanner = extractItemBackdrop(item);

  const cleanBase = (baseUrl || '').replace(/\/+$/, '');
  const poster = rawPoster
    ? (cleanBase ? `${cleanBase}/poster?url=${encodeURIComponent(rawPoster)}` : `/poster?url=${encodeURIComponent(rawPoster)}`)
    : '';
  const background = rawBanner
    ? (cleanBase ? `${cleanBase}/poster?url=${encodeURIComponent(rawBanner)}` : rawBanner)
    : '';

  let year = '';
  if (item.release_date && typeof item.release_date === 'string') {
    year = item.release_date.slice(0, 4);
  } else if (item.year) {
    year = String(item.year);
  }

  const genres = Array.isArray(item.genres)
    ? item.genres.map(g => (typeof g === 'object' ? g.name : g))
    : [];

  return {
    id,
    type,
    name: item.title || item.english_title || 'Không có tiêu đề',
    poster,
    posterShape: 'poster',
    background,
    description: item.overview || item.description || '',
    releaseInfo: year,
    genres,
    imdbRating: item.vote_average ? String(item.vote_average) : undefined
  };
}

/**
 * Stremio Catalog Handler
 * Lấy danh sách phim theo danh mục (Hot, Phim Lẻ, Phim Bộ, Phim Chiếu Rạp, Hoạt Hình & Anime)
 * Hỗ trợ phân trang vô tận (Infinite Scroll) thông qua skip/page, tìm kiếm search và lọc theo genre.
 */
async function catalogHandler(type, id, extra = {}, baseUrl = '') {
  try {
    const search = extra.search ? String(extra.search).trim() : '';
    const genre = extra.genre ? String(extra.genre).trim() : '';
    const skip = parseInt(extra.skip, 10) || 0;
    const page = Math.floor(skip / 20) + 1;
    const genreInfo = resolveGenre(genre);

    let items = [];

    if (search) {
      // Xác định loại nếu tìm kiếm trong catalog cụ thể
      let searchType = null;
      if (type === 'movie' || id === 'rophim_movies' || id === 'rophim_cinema') {
        searchType = 1;
      } else if (type === 'series' || id === 'rophim_series' || id === 'rophim_anime') {
        searchType = 2;
      }
      items = await searchMovies(search, 20, page, searchType);
      if (searchType === 1) {
        items = items.filter(i => i.type === 1 || i.typeMovie === 'single');
      } else if (searchType === 2) {
        items = items.filter(i => i.type === 2 || i.typeMovie === 'series');
      }

      if ((!items || items.length === 0) && search) {
        try {
          const apiKey = getTmdbApiKey();
          if (apiKey) {
          const tmdbSearchType = (type === 'series' || id === 'rophim_series' || id === 'rophim_anime') ? 'tv' : 'multi';
          const tmdbSearchUrl = `https://api.themoviedb.org/3/search/${tmdbSearchType}?api_key=${apiKey}&query=${encodeURIComponent(search)}&language=vi-VN`;
          const tRes = await axios.get(tmdbSearchUrl, { timeout: 6000 });
          const tResults = Array.isArray(tRes.data?.results) ? tRes.data.results : [];
          const candidateTitles = [];
          for (const r of tResults.slice(0, 4)) {
            const viName = (r.title || r.name || '').trim();
            const origName = (r.original_title || r.original_name || '').trim();
            if (viName && !candidateTitles.includes(viName)) candidateTitles.push(viName);
            if (origName && origName !== viName && !candidateTitles.includes(origName)) candidateTitles.push(origName);
          }

          for (const ct of candidateTitles) {
            const fbItems = await searchMovies(ct, 20, 1, searchType);
            if (Array.isArray(fbItems) && fbItems.length > 0) {
              items = searchType === 1
                ? fbItems.filter(i => i.type === 1 || i.typeMovie === 'single')
                : (searchType === 2 ? fbItems.filter(i => i.type === 2 || i.typeMovie === 'series') : fbItems);
              if (items.length > 0) break;
            }
          }
          }
        } catch (tmdbErr) {
          console.warn('[Catalog TMDB Fallback Warning]', tmdbErr.message);
        }
      }
    } else if (id === 'rophim_hot') {
      if (genreInfo) {
        items = await filterMovies({
          category: genreInfo.slug,
          genres: genreInfo.id,
          sort: 'view',
          page,
          limit: 20
        });
      } else if (page === 1) {
        items = await getHotMovies();
        if (!items || items.length === 0) {
          items = await filterMovies({ sort: 'view', page: 1, limit: 20 });
        }
      } else {
        items = await filterMovies({ sort: 'view', page, limit: 20 });
      }
    } else if (id === 'rophim_cinema') {
      items = await filterMovies({
        is_shown_in_theater: 1,
        category: genreInfo?.slug,
        genres: genreInfo?.id,
        page,
        limit: 20
      });
    } else if (id === 'rophim_anime') {
      items = await filterMovies({
        genres: genreInfo?.id || 'QyXNlerW',
        page,
        limit: 20
      });
    } else if (id === 'rophim_series' || type === 'series') {
      items = await filterMovies({
        type: 2,
        category: genreInfo?.slug,
        genres: genreInfo?.id,
        page,
        limit: 20
      });
    } else {
      // rophim_movies hoặc mặc định phim lẻ:
      items = await filterMovies({
        type: 1,
        category: genreInfo?.slug,
        genres: genreInfo?.id,
        page,
        limit: 20
      });
    }

    const metas = (items || []).map(i => toStremioMetaPreview(i, baseUrl));
    return { metas };
  } catch (err) {
    console.error(`[Catalog Error] type=${type}, id=${id}:`, err.message);
    return { metas: [] };
  }
}

module.exports = {
  catalogHandler,
  toStremioMetaPreview,
  extractItemPoster,
  extractItemBackdrop,
  resolveGenre,
  GENRE_ROPHIM_MAP
};
