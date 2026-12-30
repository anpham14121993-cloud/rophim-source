# RoPhim Stremio Addon & Cloudflare Worker (Direct 4K)

Addon Stremio (v3 protocol) chạy 24/7 trên Cloudflare Workers: catalog, meta, stream, phụ đề và proxy giải mã HLS on-the-fly cho RoPhim.

- Worker entry: `cloudflare-worker/worker.js` (ES module, không cần dependency)
- Catalog riêng: `rophim_hot`, `rophim_movies`, `rophim_series`, `rophim_cinema`, `rophim_anime`
- Hỗ trợ cả ID `rophim:...` và IMDb `tt...` (map qua Cinemeta + tìm kiếm RoPhim)
- Giải mã: URL obfuscation → DOM Hex XOR (`data-cfg`) → AES-256-GCM M3U8 (`#ENC-AESGCM`) → bóc 70 byte header PNG để lộ MPEG-TS
- Proxy segment có `Range`/`206`, CORS `*`, và whitelist domain chống SSRF
- Web portal: landing page `/`, dashboard `/?admin=1`, trình tải phụ đề `/sub`

## Endpoints chính

| Route | Mô tả |
| --- | --- |
| `/health` | Health check |
| `/manifest.json` | Stremio manifest |
| `/catalog/:type/:id.json` | Catalog (`rophim_hot`, `rophim_movies`, `rophim_series`, `rophim_cinema`, `rophim_anime`) |
| `/catalog/:type/:id/search=...&skip=...&genre=...json` | Tìm kiếm / lọc |
| `/meta/:type/:id.json` | Meta phim/bộ |
| `/stream/:type/:id.json` | Danh sách luồng (4K / 1080p / Auto HLS) |
| `/subtitles/:type/:id.json` | Danh sách phụ đề |
| `/stream/play/:id/:season/:episode/:quality/playlist.m3u8` | Direct playable M3U8 |
| `/stream/m3u8/...`, `/stream/segment/...`, `/stream/audio/...`, `/stream/sub/...` | Proxy nội bộ cho HLS |
| `/stream/play/...` | Link phát trực tiếp, dùng được trong VLC, ExoPlayer, Kodi, IINA |
| `/:token/...` | Route Stremio có token |
| `/sub` | Web tải phụ đề (yêu cầu đăng nhập / key) |
| `/?admin=1` | Dashboard quản trị |

## Cấu hình Secrets (bắt buộc với bản production)

Worker đọc cấu hình từ biến môi trường / secret:

| Biến | Ý nghĩa |
| --- | --- |
| `HMAC_SECRET` | Secret ký HMAC cho stream URL / session cookie. **Cần đặt** để bật ký số anti-leech. Nếu để trống, addon vẫn chạy nhưng stream URL không được ký. |
| `MASTER_TOKEN` | Token quản trị (dùng cho route `/:token/...`, `/api/sign-stream`, `/sub?key=...`). Nếu rỗng, các chức năng này bị khoá. |
| `WEB_PASSWORD` | Mật khẩu đăng nhập dashboard `/?admin=1` và cổng tải phụ đề. Nếu rỗng, đăng nhập bị từ chối (mặc định an toàn). |

Không commit giá trị secret vào repo. Đặt bằng:

```bash
wrangler secret put HMAC_SECRET
wrangler secret put MASTER_TOKEN
wrangler secret put WEB_PASSWORD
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

Script kiểm tra lần lượt: health, manifest, catalog, search, meta, stream, chuỗi playback đầy đủ (master → variant → segment) và xác nhận magic bytes MPEG-TS `0x47` tại offset `0`, `188`, `376`; ngoài ra kiểm tra chặn SSRF và trang chủ.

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
- Worker chỉ phân tích header/redirect/cookie/session và JS phía client công khai để chuẩn hoá luồng phát cho player tiêu chuẩn.

## License

MIT
