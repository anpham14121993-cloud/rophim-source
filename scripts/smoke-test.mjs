#!/usr/bin/env node
/**
 * Smoke test end-to-end cho RoPhim Worker (www.rophim.dev).
 * Cách dùng: node scripts/smoke-test.mjs https://rophim.<subdomain>.workers.dev
 */
const BASE = (process.argv[2] || '').replace(/\/+$/, '');
if (!BASE) {
  console.error('Usage: node scripts/smoke-test.mjs https://<worker-url>');
  process.exit(1);
}
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';
let pass = 0, fail = 0;

function check(name, cond, extra = '') {
  if (cond) { pass++; console.log(`PASS ${name}${extra ? ' | ' + extra : ''}`); }
  else { fail++; console.log(`FAIL ${name}${extra ? ' | ' + extra : ''}`); }
}

async function get(pathOrUrl, headers = {}) {
  const target = pathOrUrl.startsWith('http') ? pathOrUrl : BASE + pathOrUrl;
  const res = await fetch(target, { headers: { 'User-Agent': UA, ...headers }, redirect: 'follow' });
  const buf = new Uint8Array(await res.arrayBuffer());
  return { res, buf, text: new TextDecoder().decode(buf) };
}

async function resolvePlayback(playUrl) {
  let url = playUrl.startsWith('http') ? playUrl : BASE + playUrl;
  for (let depth = 0; depth < 5; depth++) {
    const { res, buf } = await get(url);
    if (res.status !== 200) return { ok: false, stage: 'm3u8', status: res.status, body: new TextDecoder().decode(buf.slice(0, 120)) };
    const finalBase = res.url || url;
    const txt = new TextDecoder().decode(buf);
    if (txt.includes('#EXT-X-STREAM-INF')) {
      const lines = txt.split('\n');
      const i = lines.findIndex(l => l.startsWith('#EXT-X-STREAM-INF'));
      const next = lines.slice(i + 1).find(l => l.trim() && !l.startsWith('#'));
      url = new URL(next.trim(), finalBase).toString();
      continue;
    }
    const seg = txt.split('\n').find(l => l.trim() && !l.startsWith('#'));
    if (!seg) return { ok: false, stage: 'media', status: 200, body: txt.slice(0, 120) };
    const segUrl = new URL(seg.trim(), finalBase).toString();
    const { res: sres, buf: sbuf } = await get(segUrl);
    if (sres.status !== 200) return { ok: false, stage: 'segment', status: sres.status, body: new TextDecoder().decode(sbuf.slice(0, 120)) };
    const ts = sbuf[0] === 0x47 && sbuf[188] === 0x47 && sbuf[376] === 0x47;
    const box = new TextDecoder().decode(sbuf.slice(4, 8));
    const fmp4 = box === 'ftyp' || box === 'moof' || box === 'styp' || box === 'sidx';
    return { ok: ts || fmp4, stage: 'segment', status: 200, len: sbuf.length, ts, fmp4, box, b0: sbuf[0], b188: sbuf[188], b376: sbuf[376], ct: sres.headers.get('content-type'), cors: sres.headers.get('access-control-allow-origin') };
  }
  return { ok: false, stage: 'depth' };
}

// 1. health
{
  const { res, text } = await get('/health');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('health', res.status === 200 && j.status === 'ok', `status=${res.status}`);
}
// 2. manifest: đúng 2 catalog (phim lẻ + phim bộ)
{
  const { res, text } = await get('/manifest.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  const cats = Array.isArray(j.catalogs) ? j.catalogs : [];
  const ok = res.status === 200 && cats.length === 2 &&
    cats.some(c => c.type === 'movie' && c.id === 'rophim_movies') &&
    cats.some(c => c.type === 'series' && c.id === 'rophim_series') &&
    j.resources?.includes('stream');
  check('manifest', ok, `id=${j.id} catalogs=${cats.map(c => c.type + ':' + c.id).join(',')}`);
}
// 3. catalog + search (2 catalog: phim lẻ & phim bộ)
{
  const { res, text } = await get('/catalog/movie/rophim_movies.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  const metas = j.metas || [];
  check('catalog phim lẻ', res.status === 200 && metas.length > 0 && metas.every(m => m.type === 'movie'), `metas=${metas.length} first=${metas[0]?.name}`);
}
{
  const { res, text } = await get('/catalog/series/rophim_series.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  const metas = j.metas || [];
  check('catalog phim bộ', res.status === 200 && metas.length > 0 && metas.every(m => m.type === 'series'), `metas=${metas.length} first=${metas[0]?.name}`);
}
{
  const { res, text } = await get('/catalog/movie/rophim_movies/search=avatar.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('catalog search avatar', res.status === 200 && j.metas?.length > 0, `metas=${j.metas?.length}`);
}
// 4. meta + stream + playback (movie có cả Vietsub & Lồng tiếng)
{
  const { res, text } = await get('/meta/movie/rophim:2g390jzn.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('meta movie', res.status === 200 && !!j.meta && j.meta.name?.length > 0, `name=${j.meta?.name}`);
}
{
  const { res, text } = await get('/stream/movie/rophim:2g390jzn.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  const names = (j.streams || []).map(s => s.name);
  const hasVietsub = names.some(n => n.includes('Vietsub'));
  const hasLongTieng = names.some(n => n.includes('Lồng tiếng'));
  check('stream movie đủ server Vietsub + Lồng tiếng', res.status === 200 && hasVietsub && hasLongTieng, `streams=${j.streams?.length} [${names.join(' | ')}]`);
  // Phim này nguồn tối đa 1920x1080: không được gắn nhãn 4K, không có luồng 720p
  check('không gắn nhãn 4K/720p sai cho phim nguồn 1080p',
    res.status === 200 && names.some(n => n.includes('1080p Full HD')) &&
    !names.some(n => n.includes('4K')) && !names.some(n => n.includes('720p')),
    `names=[${names.join(' | ')}]`);
  for (const [label, needle] of [['Vietsub', 'Vietsub'], ['Lồng tiếng', 'Lồng tiếng']]) {
    const target = (j.streams || []).find(s => s.name.includes(needle) && s.name.includes('Auto HLS')) ||
                   (j.streams || []).find(s => s.name.includes(needle));
    if (!target?.url) { check(`playback movie ${label}`, false, 'no stream'); continue; }
    const r = await resolvePlayback(target.url);
    check(`playback movie ${label} full chain`, r.ok, JSON.stringify(r));
  }
}
// 5. series meta + stream + playback cả 2 server
{
  const { res, text } = await get('/meta/series/rophim:9W9qrLWZ.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('meta series', res.status === 200 && !!j.meta && j.meta.videos?.length > 0, `name=${j.meta?.name} videos=${j.meta?.videos?.length}`);
}
{
  const { res, text } = await get('/stream/series/rophim:9W9qrLWZ:1:1.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  const names = (j.streams || []).map(s => s.name);
  const hasVietsub = names.some(n => n.includes('Vietsub'));
  const hasLongTieng = names.some(n => n.includes('Lồng tiếng'));
  check('stream series đủ server Vietsub + Lồng tiếng', res.status === 200 && hasVietsub && hasLongTieng, `streams=${j.streams?.length}`);
  for (const [label, needle] of [['Vietsub', 'Vietsub'], ['Lồng tiếng', 'Lồng tiếng']]) {
    const target = (j.streams || []).find(s => s.name.includes(needle) && s.name.includes('Auto HLS')) ||
                   (j.streams || []).find(s => s.name.includes(needle));
    if (!target?.url) { check(`playback series ${label}`, false, 'no stream'); continue; }
    const r = await resolvePlayback(target.url);
    check(`playback series ${label} full chain`, r.ok, JSON.stringify(r));
  }
}
// 5a. Master HLS chỉ giữ 1080p trở lên: bỏ 720p/480p (áp dụng cho cả Vietsub ver=1 và Lồng tiếng ver=2)
for (const [label, ver] of [['Vietsub', 1], ['Lồng tiếng', 2]]) {
  const { res, text } = await get(`/stream/play/2g390jzn/1/1/master/playlist.m3u8?ver=${ver}`);
  const has1080 = text.includes('RESOLUTION=1920x1080');
  const has480 = text.includes('RESOLUTION=848x480');
  const has720 = text.includes('RESOLUTION=1280x720');
  const streamInfCount = (text.match(/#EXT-X-STREAM-INF:/g) || []).length;
  check(`master ${label} chỉ còn 1080p trở lên (bỏ 720p/480p)`,
    res.status === 200 && has1080 && !has480 && !has720 && streamInfCount === 1,
    `status=${res.status} 1080=${has1080} 480=${has480} 720=${has720} variants=${streamInfCount}`);
}
// 5b. regression: server Thuyết minh ưu tiên đầu danh sách + CDN FPT Play (chặn IP Worker 403) redirect tới master gốc và phát được fMP4
{
  const { res, text } = await get('/stream/movie/rophim:QgEaokgY.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  const names = (j.streams || []).map(s => s.name);
  const firstIsTm = names.length > 0 && names[0].includes('Thuyết minh');
  const cc = res.headers.get('cache-control') || '';
  check('ưu tiên server Thuyết minh lên đầu danh sách', res.status === 200 && firstIsTm,
    `first=${names[0] || 'none'} total=${names.length} cache=${cc}`);
  check('stream list không bị cache cũ', cc.includes('no-store'), `cache-control=${cc}`);
  const tmAuto = (j.streams || []).find(s => s.name.includes('Thuyết minh') && s.name.includes('Auto HLS'));
  if (tmAuto?.url) {
    const m = await get(tmAuto.url);
    const has720 = m.text.includes('RESOLUTION=1280x720');
    const has480 = m.text.includes('x480');
    const has1080 = m.text.includes('1920x1080');
    check('master Thuyết minh chỉ giữ 1080p trở lên (bỏ 720p/480p)',
      m.res.status === 200 && m.text.includes('#EXTM3U') && has1080 && !has720 && !has480,
      `status=${m.res.status} 1080=${has1080} 720=${has720} 480=${has480}`);
  } else {
    check('master Thuyết minh chỉ giữ 1080p trở lên (bỏ 720p/480p)', false, 'no TM Auto HLS stream');
  }
}
{
  const { res, text } = await get('/stream/series/rophim:7WBEn6g6:1:1.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  const names = (j.streams || []).map(s => s.name);
  const tm = (j.streams || []).find(s => s.name.includes('Thuyết minh') && s.name.includes('Auto HLS')) ||
             (j.streams || []).find(s => s.name.includes('Thuyết minh'));
  const firstIsTm = names.length > 0 && names[0].includes('Thuyết minh');
  const tm1080 = names.some(n => n.includes('Thuyết minh') && n.includes('1080p Full HD'));
  check('stream Nhất Âu Xuân có server Thuyết minh đứng đầu + mục 1080p',
    res.status === 200 && !!tm && firstIsTm && tm1080,
    `streams=${j.streams?.length} [${names.join(' | ')}]`);
  if (tm?.url) {
    const r = await resolvePlayback(tm.url);
    check('playback Nhất Âu Xuân Thuyết minh (FPT CDN redirect → fMP4)', r.ok, JSON.stringify(r));
  } else {
    check('playback Nhất Âu Xuân Thuyết minh (FPT CDN redirect → fMP4)', false, 'no stream');
  }
}
// 6. subtitles
{
  const { res, text } = await get('/subtitles/movie/rophim:2g390jzn.json');
  let j = null; try { j = JSON.parse(text); } catch {}
  check('subtitles movie', res.status === 200 && j && Array.isArray(j.subtitles), `subtitles=${j?.subtitles?.length}`);
}
// 7. SSRF shield
{
  const { res } = await get('/stream/segment/0001.ts?url=' + encodeURIComponent('https://evil.example.com/x'));
  check('SSRF segment blocked', res.status === 403, `status=${res.status}`);
  const { res: res2 } = await get('/proxy/image?url=' + encodeURIComponent('http://127.0.0.1/secret'));
  check('SSRF image blocked', res2.status === 403, `status=${res2.status}`);
}
// 8. landing page
{
  const { res, text } = await get('/');
  check('landing page', res.status === 200 && text.includes('<html'), `bytes=${text.length}`);
}
console.log(`\nSUMMARY pass=${pass} fail=${fail}`);
process.exit(fail > 0 ? 1 : 0);
