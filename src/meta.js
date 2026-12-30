'use strict';

const { getMovieDetail, getMovieSeasons, extractMovieId, normalizeImageUrl } = require('./api');
const { resolveImdbToRoPhimId, cleanPrefixes, KNOWN_IMDB_MAP } = require('./stream');
const { extractItemPoster, extractItemBackdrop } = require('./catalog');

/**
 * Chuyển đổi chi tiết phim RoPhim thành Stremio Meta Object hoàn chỉnh.
 * Hỗ trợ cả định danh RoPhim ("rophim:ID") và định danh IMDb ("tt...").
 */
async function metaHandler(type, rawId, baseUrl = '') {
  try {
    let movieId = '';
    const cleanId = cleanPrefixes(rawId);
    const lowerId = cleanId ? cleanId.toLowerCase().trim() : '';
    const isImdb = cleanId && cleanId.startsWith('tt');

    if (KNOWN_IMDB_MAP[cleanId]) {
      movieId = KNOWN_IMDB_MAP[cleanId];
    } else if (KNOWN_IMDB_MAP[lowerId]) {
      movieId = KNOWN_IMDB_MAP[lowerId];
    } else if (isImdb) {
      movieId = await resolveImdbToRoPhimId(type, cleanId);
      if (!movieId) {
        return { meta: null };
      }
    } else {
      movieId = extractMovieId(cleanId);
    }

    if (!movieId) return { meta: null };

    const detail = await getMovieDetail(movieId);
    if (!detail) return { meta: null };

    const isSeries = detail.type === 2 || detail.typeMovie === 'series' || type === 'series';
    const finalType = isSeries ? 'series' : 'movie';
    const stremioId = isImdb ? cleanId : (rawId && rawId.startsWith('rophim:') ? rawId : `rophim:${movieId}`);

    const rawPoster = extractItemPoster(detail);
    const rawBanner = extractItemBackdrop(detail);

    const cleanBase = (baseUrl || '').replace(/\/+$/, '');
    const poster = rawPoster
      ? (cleanBase ? `${cleanBase}/poster?url=${encodeURIComponent(rawPoster)}` : rawPoster)
      : '';
    const background = rawBanner
      ? (cleanBase ? `${cleanBase}/poster?url=${encodeURIComponent(rawBanner)}` : rawBanner)
      : '';

    let year = '';
    if (detail.release_date) {
      year = String(detail.release_date).slice(0, 4);
    } else if (detail.year) {
      year = String(detail.year);
    }

    const genres = Array.isArray(detail.genres)
      ? detail.genres.map(g => (typeof g === 'object' ? g.name : g))
      : [];

    const meta = {
      id: stremioId,
      type: finalType,
      name: detail.title || detail.english_title || 'Không có tiêu đề',
      english_title: detail.english_title,
      poster,
      posterShape: 'poster',
      background,
      logo: 'https://rophim.stream/images/logo.svg',
      description: detail.overview || '',
      releaseInfo: year,
      genres,
      imdbRating: detail.vote_average ? String(detail.vote_average) : undefined,
      runtime: detail.runtime ? `${detail.runtime} min` : undefined
    };

    // Nếu là phim bộ: Lấy danh sách mùa và tập
    if (isSeries) {
      let seasonsData = [];
      try {
        seasonsData = await getMovieSeasons(movieId);
      } catch (sErr) {
        console.warn(`[getMovieSeasons Warning] movieId=${movieId}:`, sErr.message);
      }
      const videos = [];

      if (Array.isArray(seasonsData) && seasonsData.length > 0) {
        for (const season of seasonsData) {
          const sNum = season.season_number || 1;
          const eps = season.episodes || [];

          for (const ep of eps) {
            const epNum = ep.episode_number || 1;
            const videoId = isImdb ? `${cleanId.split(':')[0]}:${sNum}:${epNum}` : `rophim:${movieId}:${sNum}:${epNum}`;
            const rawName = (ep.name || '').replace(/[\u00A0\s]+/g, ' ').trim();
            let epTitle = `Tập ${epNum}`;
            if (rawName && !/^episode\s*\d+$/i.test(rawName)) {
              epTitle = rawName.replace(/^episode\s*/i, 'Tập ');
            }

            let releasedIso = undefined;
            if (ep.air_date) {
              try {
                const parts = String(ep.air_date).split('-');
                if (parts.length === 3 && parts[2].length === 4) {
                  const d = new Date(`${parts[2]}-${parts[1]}-${parts[0]}T00:00:00.000Z`);
                  if (!isNaN(d.getTime())) releasedIso = d.toISOString();
                } else {
                  const d = new Date(ep.air_date);
                  if (!isNaN(d.getTime())) releasedIso = d.toISOString();
                }
              } catch (_) {}
            }

            const epThumb = ep.image_path
              ? (cleanBase && ep.image_path.startsWith('http') ? `${cleanBase}/poster?url=${encodeURIComponent(ep.image_path)}` : ep.image_path)
              : undefined;

            videos.push({
              id: videoId,
              title: epTitle,
              season: sNum,
              episode: epNum,
              released: releasedIso,
              thumbnail: epThumb
            });
          }
        }
      }

      // Fallback dự phòng nếu seasonsData không có tập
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

      // Sắp xếp tập theo thứ tự season -> episode
      videos.sort((a, b) => a.season - b.season || a.episode - b.episode);
      meta.videos = videos;
    }

    return { meta };
  } catch (err) {
    console.error(`[Meta Error] rawId=${rawId}:`, err.message);
    return { meta: null };
  }
}

module.exports = {
  metaHandler
};
