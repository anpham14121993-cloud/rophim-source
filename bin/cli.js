#!/usr/bin/env node
'use strict';

const { spawn, exec } = require('child_process');
const http = require('http');
const { extractMovieId } = require('../src/api');
const { resolveMovieStreams } = require('../src/resolver');

const args = process.argv.slice(2);

function printHelp() {
  console.log(`
===============================================================
🎬  RoPhim Universal Local Stream Proxy & Direct Link CLI
===============================================================

Cú pháp:
  rophim-direct <Movie_URL_hoặc_ID> [Tập] [Tùy chọn]

Ví dụ:
  # Lấy Direct Playable Link cho phim Báo Động Mayday (Phim lẻ)
  npx stremio-rophim EgZK2KWx
  npx stremio-rophim https://www.rophim.soy/xem-phim/bao-dong-mayday.EgZK2KWx

  # Lấy Direct Playable Link cho phim bộ Lan Hương Như Cố (Tập 2)
  npx stremio-rophim AzVlNjg2 2

  # Lấy Direct Link và tự động mở bằng VLC / IINA trên macOS
  npx stremio-rophim EgZK2KWx --vlc
  npx stremio-rophim AzVlNjg2 2 --iina

Tùy chọn:
  --quality=<4k|1080p|720p|master>  Chất lượng phát (Mặc định: master)
  --port=<PORT>                      Cổng Server Proxy (Mặc định: 7090)
  --vlc                              Tự động mở stream trên VLC Player
  --iina                             Tự động mở stream trên IINA Player (macOS)
  --help, -h                         Hiển thị bảng hướng dẫn này
===============================================================
`);
}

if (args.length === 0 || args.includes('--help') || args.includes('-h')) {
  printHelp();
  process.exit(0);
}

// Parse arguments
let rawTarget = '';
let episode = 1;
let quality = 'master';
let port = 7090;
let openWithVlc = false;
let openWithIina = false;

for (const arg of args) {
  if (arg.startsWith('--quality=')) {
    quality = arg.split('=')[1].toLowerCase();
  } else if (arg.startsWith('--port=')) {
    port = parseInt(arg.split('=')[1], 10) || 7090;
  } else if (arg === '--vlc') {
    openWithVlc = true;
  } else if (arg === '--iina') {
    openWithIina = true;
  } else if (/^\d+$/.test(arg)) {
    episode = parseInt(arg, 10);
  } else if (!rawTarget) {
    rawTarget = arg;
  }
}

if (!rawTarget) {
  console.error('❌ Vui lòng cung cấp URL hoặc Movie ID!');
  printHelp();
  process.exit(1);
}

const movieId = extractMovieId(rawTarget);
console.log(`\n🔍 Đang giải mã nguồn phim: ID="${movieId}", Tập=${episode}, Chất lượng="${quality}"...`);

// Kiểm tra xem server proxy đã chạy chưa
function checkServerRunning(p) {
  return new Promise((resolve) => {
    const req = http.get(`http://localhost:${p}/health`, { timeout: 1000 }, (res) => {
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
  });
}

async function main() {
  const isRunning = await checkServerRunning(port);
  if (!isRunning) {
    console.log(`⚡ Server Decryption Proxy chưa chạy trên cổng ${port}. Đang khởi chạy daemon...`);
    const serverProcess = spawn('node', [require('path').join(__dirname, '../index.js')], {
      env: { ...process.env, PORT: String(port) },
      detached: true,
      stdio: 'ignore'
    });
    serverProcess.unref();
    // Đợi server sẵn sàng
    await new Promise((r) => setTimeout(r, 1200));
  }

  try {
    const streamData = await resolveMovieStreams(movieId, 1, episode);
    console.log(`✅ Giải mã 4 lớp thành công: "${streamData.slugMovie || movieId}"`);
    console.log(`📊 Các chất lượng phát hiện:`);
    for (const v of streamData.variants) {
      console.log(`   - ${v.quality.padEnd(10)}: ${v.resolution} (${v.bitrateMbps} Mbps)`);
    }

    const directUrl = `http://localhost:${port}/stream/play/${movieId}/1/${episode}?quality=${quality}`;
    console.log(`\n===============================================================`);
    console.log(`🎉 DIRECT PLAYABLE HLS STREAM LINK:`);
    console.log(`👉 ${directUrl}`);
    console.log(`===============================================================`);
    console.log(`\n💡 Bạn có thể dán link trên trực tiếp vào VLC (Media -> Open Network Stream), IINA, ExoPlayer, hoặc Kodi!\n`);

    if (openWithVlc) {
      console.log('🚀 Đang mở VLC...');
      exec(`open -a VLC "${directUrl}" || vlc "${directUrl}"`);
    } else if (openWithIina) {
      console.log('🚀 Đang mở IINA...');
      exec(`open -a IINA "${directUrl}" || iina "${directUrl}"`);
    }
  } catch (err) {
    console.error(`❌ Lỗi giải mã phim:`, err.message);
    process.exit(1);
  }
}

main();
