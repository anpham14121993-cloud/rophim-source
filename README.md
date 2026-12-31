# RoPhim Stremio Addon & Cloudflare Worker (Direct 4K)

Addon Stremio (v3 protocol) chạy 24/7 trên Cloudflare Workers: catalog, meta, stream, phụ đề và proxy giải mã HLS on-the-fly cho RoPhim (domain gốc `https://www.rophim.dev`).

- Worker entry: `cloudflare-worker/worker.js` (ES module, không cần dependency)
- Catalog đúng theo trang `www.rophim.dev`, gồm 2 catalog: **Phim Lẻ** (`rophim_movies`, type=1) và **Phim Bộ** (`rophim_series`, type=2)
- Lấy đủ server **Vietsub** (Phụ đề), **Lồng tiếng** và **Thuyết minh** (nếu nguồn có); ưu tiên hiển thị server Thuyết minh lên đầu danh sách luồng
- Chỉ gắn nhãn **4K Ultra HD** / **1080p Full HD** theo độ phân giải thực tế của biến thể nguồn (không gán nhãn 4K cho luồng 1080p); loại bỏ chất lượng dưới 1080p (720p, 480p, 360p...) khỏi master HLS ở cả Vietsub và Thuyết minh, chỉ giữ 1080p trở lên
- Hỗ trợ cả ID `rophim:...` và IMDb `tt...` (map qua Cinemeta + tìm kiếm RoPhim)
- Giải mã: URL obfuscation → DOM Hex XOR (`data-cfg`) → AES-256-GCM M3U8 (`#ENC-AESGCM`) → bóc 70 byte header PNG để lộ MPEG-TS
- Proxy segment có `Range`/`206`, CORS `*`, và whitelist domain chống SSRF
- Landing page `/`: hướng dẫn cài Stremio/Nuvio, lấy direct link và test phát HLS trên trình duyệt

## Endpoints chính

| Route | Mô tả |
| --- | --- |
| `/health` | Health check |
| `/manifest.json` | Stremio manifest |
| `/catalog/movie/rophim_movies.json` | Catalog Phim Lẻ (theo trang `/phim-le`) |
| `/catalog/series/rophim_series.json` | Catalog Phim Bộ (theo trang `/phim-bo`) |
| `/catalog/:type/:id/search=...&skip=...&genre=...json` | Tìm kiếm / lọc |
| `/meta/:type/:id.json` | Meta phim/bộ |
| `/stream/:type/:id.json` | Danh sách luồng: server Thuyết minh ưu tiên đầu, rồi Vietsub / Lồng tiếng (4K nếu có thật / 1080p / Auto HLS chỉ giữ 1080p trở lên) |
| `/subtitles/:type/:id.json` | Danh sách phụ đề |
| `/stream/play/:id/:season/:episode/:quality/playlist.m3u8?ver=1` | Direct playable M3U8 (`ver=1` Vietsub, `ver=2` Lồng tiếng, ...) |
| `/stream/m3u8/...`, `/stream/segment/...`, `/stream/audio/...`, `/stream/sub/...` | Proxy nội bộ cho HLS |
| `/stream/play/...` | Link phát trực tiếp, dùng được trong VLC, ExoPlayer, Kodi, IINA |
| `/:token/...` | Route Stremio có token |

## Cấu hình Secrets (bắt buộc với bản production)

Worker đọc cấu hình từ biến môi trường / secret:

| Biến | Ý nghĩa |
| --- | --- |
| `HMAC_SECRET` | Secret ký HMAC cho stream URL. **Cần đặt** để bật ký số anti-leech. Nếu để trống, addon vẫn chạy nhưng stream URL không được ký. |
| `MASTER_TOKEN` | Token bí mật tuỳ chọn: dùng cho route `/:token/...` và bypass scraper shield (query `?token=` hoặc header `x-addon-token`). Nếu rỗng, vẫn dùng bình thường không cần token. |

Không commit giá trị secret vào repo. Đặt bằng:

```bash
wrangler secret put HMAC_SECRET
wrangler secret put MASTER_TOKEN
```

## Deploy

```bash
npm install -g wrangler   # hoặc dùng npx wrangler
wrangler login
wrangler deploy
```

Hoặc deploy thủ công bằng Cloudflare API (multipart upload `cloudflare-worker/worker.js` kèm `metadata` chứa các binding `secret_text`).

Sau khi deploy, addon chạy tại `https://<worker-name>.<subdomain>.workers.dev`.

Cài vào Stremio: dùng URL `https://<worker-name>.<subdomain>.workers.dev/manifest.json` (hoặc `/<MASTER_TOKEN>/manifest.json`).

## Kiểm thử

```bash
node scripts/smoke-test.mjs https://<worker-name>.<subdomain>.workers.dev
```

Script kiểm tra lần lượt: health, manifest (đúng 2 catalog Phim Lẻ + Phim Bộ), catalog, search, meta, stream đủ server Vietsub + Lồng tiếng, chuỗi playback đầy đủ cho cả 2 server (master → variant → segment) và xác nhận magic bytes MPEG-TS `0x47` tại offset `0`, `188`, `376`; ngoài ra kiểm tra chặn SSRF và trang chủ.

## Cấu trúc thư mục

```
cloudflare-worker/worker.js   # Worker chính (ES module, self-contained)
wrangler.toml                 # Cấu hình deploy Cloudflare Workers
scripts/smoke-test.mjs        # Script kiểm thử end-to-end
index.js                      # Gateway Express (Vercel / Node local) dùng chung worker.fetch
server.py                     # Bản proxy Python tham khảo
src/                          # Module Node.js cũ (resolver, crypto, proxy, subtitle decoder...)
bin/cli.js                    # CLI lấy direct link
```

## Lưu ý

- Nếu một số nội dung (ví dụ vài tập phim bộ) trả `403` từ CDN nguồn `canthocdn.rophim.stream`, đó là chặn phía nguồn, không phải lỗi addon.
- Server Thuyết minh dùng CDN FPT Play (`vod.fptplay53.net`) chặn IP datacenter của Cloudflare Worker (`403`), nên addon tự `302` client tới master HLS gốc (CDN hỗ trợ CORS `*`, fMP4) để player phát trực tiếp trên thiết bị; server này vẫn có đủ 2 mục `1080p Full HD [Direct]` + `Auto HLS` và luôn được xếp trên server Vietsub.
- Danh sách stream (`/stream/...json`) trả `Cache-Control: no-store` để thứ tự ưu tiên server không bị client dùng bản cache cũ.
- Worker chỉ phân tích header/redirect/cookie/session và JS phía client công khai để chuẩn hoá luồng phát cho player tiêu chuẩn.

## License

MIT
