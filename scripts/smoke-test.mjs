#!/usr/bin/env node
/**
 * Smoke test end-to-end cho RoPhim Worker.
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
// 2. manifest
{
  const { res, text } = await get('/manifest.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('manifest', res.status === 200 && j.id && Array.isArray(j.catalogs) && j.resources?.includes('stream'), `id=${j.id} catalogs=${j.catalogs?.length}`);
}
// 3. catalog + search
{
  const { res, text } = await get('/catalog/movie/rophim_hot.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('catalog rophim_hot', res.status === 200 && Array.isArray(j.metas) && j.metas.length > 0, `metas=${j.metas?.length}`);
}
{
  const { res, text } = await get('/catalog/movie/rophim_hot/search=avatar.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('catalog search avatar', res.status === 200 && j.metas?.length > 0, `metas=${j.metas?.length}`);
}
// 4. meta + stream (movie)
let movieStreamUrl = null;
{
  const { res, text } = await get('/meta/movie/rophim:2g391nzn.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('meta movie', res.status === 200 && !!j.meta && j.meta.name?.length > 0, `name=${j.meta?.name}`);
}
{
  const { res, text } = await get('/stream/movie/rophim:2g391nzn.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('stream movie', res.status === 200 && j.streams?.length > 0, `streams=${j.streams?.length}`);
  if (j.streams?.[0]?.url) movieStreamUrl = j.streams[0].url;
}
// 5. playback full chain (movie)
if (movieStreamUrl) {
  const r = await resolvePlayback(movieStreamUrl);
  check('playback movie full chain', r.ok, JSON.stringify(r));
}
// 6. series meta + stream + playback
{
  const { res, text } = await get('/meta/series/rophim:9WwPKxzE.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('meta series', res.status === 200 && !!j.meta && j.meta.videos?.length > 0, `name=${j.meta?.name} videos=${j.meta?.videos?.length}`);
}
{
  const { res, text } = await get('/stream/series/rophim:9WwPKxzE:1:1.json');
  let j = {}; try { j = JSON.parse(text); } catch {}
  check('stream series', res.status === 200 && j.streams?.length > 0, `streams=${j.streams?.length}`);
  if (j.streams?.[0]?.url) {
    const r = await resolvePlayback(j.streams[0].url);
    check('playback series full chain', r.ok, JSON.stringify(r));
  }
}
// 7. subtitles
{
  const { res, text } = await get('/subtitles/movie/rophim:2g391nzn.json');
  let j = null; try { j = JSON.parse(text); } catch {}
  check('subtitles movie', res.status === 200 && j && Array.isArray(j.subtitles), `subtitles=${j?.subtitles?.length}`);
}
// 8. SSRF shield
{
  const { res } = await get('/stream/segment/0001.ts?url=' + encodeURIComponent('https://evil.example.com/x'));
  check('SSRF segment blocked', res.status === 403, `status=${res.status}`);
  const { res: res2 } = await get('/proxy/image?url=' + encodeURIComponent('http://127.0.0.1/secret'));
  check('SSRF image blocked', res2.status === 403, `status=${res2.status}`);
}
// 9. landing page
{
  const { res, text } = await get('/');
  check('landing page', res.status === 200 && text.includes('<html'), `bytes=${text.length}`);
}
console.log(`\nSUMMARY pass=${pass} fail=${fail}`);
process.exit(fail > 0 ? 1 : 0);
