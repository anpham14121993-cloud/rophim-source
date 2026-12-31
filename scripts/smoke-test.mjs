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

async function get(path, headers = {}) {
  const res = await fetch(BASE + path, { headers: { 'User-Agent': UA, ...headers } });
  const buf = new Uint8Array(await res.arrayBuffer());
  return { res, buf, text: new TextDecoder().decode(buf) };
}

async function resolvePlayback(playUrl) {
  let url = playUrl.startsWith('http') ? playUrl : BASE + playUrl;
  for (let depth = 0; depth < 5; depth++) {
    const { res, buf } = await get(url.replace(BASE, ''));
    if (res.status !== 200) return { ok: false, stage: 'm3u8', status: res.status, body: new TextDecoder().decode(buf.slice(0, 120)) };
    const txt = new TextDecoder().decode(buf);
    if (txt.includes('#EXT-X-STREAM-INF')) {
      const lines = txt.split('\n');
      const i = lines.findIndex(l => l.startsWith('#EXT-X-STREAM-INF'));
      const next = lines.slice(i + 1).find(l => l.trim() && !l.startsWith('#'));
      url = new URL(next.trim(), url).toString();
      continue;
    }
    const seg = txt.split('\n').find(l => l.trim() && !l.startsWith('#'));
    if (!seg) return { ok: false, stage: 'media', status: 200, body: txt.slice(0, 120) };
    const segUrl = new URL(seg.trim(), url).toString();
    const { res: sres, buf: sbuf } = await get(segUrl.replace(BASE, ''));
    if (sres.status !== 200) return { ok: false, stage: 'segment', status: sres.status, body: new TextDecoder().decode(sbuf.slice(0, 120)) };
    const ts = sbuf[0] === 0x47 && sbuf[188] === 0x47 && sbuf[376] === 0x47;
    const ftyp = sbuf[4] === 0x66 && sbuf[5] === 0x74 && sbuf[6] === 0x79 && sbuf[7] === 0x70;
    return { ok: ts || ftyp, stage: 'segment', status: 200, len: sbuf.length, ts, ftyp, b0: sbuf[0], b188: sbuf[188], b376: sbuf[376], ct: sres.headers.get('content-type'), cors: sres.headers.get('access-control-allow-origin') };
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
