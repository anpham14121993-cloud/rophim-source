#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
RoPhim Universal Streaming Decryption Proxy Server (Python Edition - Hardened)
Phục vụ Direct Playable Stream cho VLC, ExoPlayer, Kodi, IINA, Stremio.
Bảo mật: Chống SSRF toàn diện, lọc domain whitelist, chặn IP loopback & cloud metadata.
"""

import sys
import os
import re
import json
import base64
import urllib.request
import urllib.parse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse, parse_qs, unquote
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

PORT = int(os.environ.get("PORT", 7091))
SECRET_KEY = b"TriDuc-TuyetMat-KhongThePha-2026"
BASE_API = "https://api.rophim.stream/api/v1"
BROWSER_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36"

# ── Whitelist & SSRF Protection ───────────────────────────────────────────────
ALLOWED_DOMAINS = [
    "canthocdn.rophim.stream",
    "api.rophim.stream",
    "rophim.stream",
    "rophim.soy",
    "www.rophim.soy"
]

BLOCKED_HOSTNAMES = {
    "localhost",
    "127.0.0.1",
    "0.0.0.0",
    "169.254.169.254",
    "metadata.google.internal",
    "instance-data",
    "100.100.100.200",
    "[::1]",
    "[::]"
}

def is_allowed_proxy_domain(url_str: str) -> bool:
    """
    Xác thực nghiêm ngặt URL mục tiêu chống Server-Side Request Forgery (SSRF).
    """
    if not url_str or not isinstance(url_str, str):
        return False
    try:
        u = urlparse(url_str)
        # 1. Chỉ chấp nhận giao thức HTTP/HTTPS
        if u.scheme not in ("http", "https"):
            return False

        # 2. Chỉ cho phép cổng chuẩn 80 / 443
        if u.port and u.port not in (80, 443):
            return False

        hostname = (u.hostname or "").lower()
        if not hostname:
            return False

        # 3. Chặn loopback và cloud metadata
        if hostname in BLOCKED_HOSTNAMES:
            return False

        # 4. Từ chối IP thô (IPv4, IPv6, số nguyên dword, hex, octal)
        if re.match(r"^(\d+|0x[0-9a-f]+|\d+\.\d+\.\d+\.\d+|\[.*\])$", hostname, re.IGNORECASE):
            return False

        # 5. Chặn dải IP nội bộ RFC 1918 & Link-Local
        if re.match(r"^(127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|169\.254\.|0\.)", hostname):
            return False

        # 6. So khớp với Whitelist tên miền
        for domain in ALLOWED_DOMAINS:
            if hostname == domain or hostname.endswith(f".{domain}"):
                return True
        return False
    except Exception:
        return False

def hex_xor_decrypt(hex_str: str, key_str: str) -> str:
    res = []
    key_len = len(key_str)
    for i in range(0, len(hex_str), 2):
        byte_val = int(hex_str[i:i+2], 16)
        key_char = ord(key_str[(i // 2) % key_len])
        res.append(chr(byte_val ^ key_char))
    return "".join(res)

def decrypt_aes_gcm_m3u8(raw_m3u8: str) -> str:
    if "#ENC-AESGCM;iv=" not in raw_m3u8:
        return raw_m3u8
    lines = raw_m3u8.splitlines()
    iv_hex = ""
    b64_parts = []
    for line in lines:
        s = line.strip()
        if s.startswith("#ENC-AESGCM;iv="):
            iv_hex = s.replace("#ENC-AESGCM;iv=", "").strip()
        elif not s.startswith("#") and len(s) > 0:
            b64_parts.append(s)
    if not iv_hex:
        raise ValueError("Missing IV in encrypted M3U8")
    iv = bytes.fromhex(iv_hex)
    ciphertext = base64.b64decode("".join(b64_parts))
    aesgcm = AESGCM(SECRET_KEY)
    return aesgcm.decrypt(iv, ciphertext, None).decode("utf-8")

def decrypt_webvtt_enc(raw_vtt: str, key: bytes = SECRET_KEY) -> str:
    if not raw_vtt or "WEBVTT-ENC" not in raw_vtt:
        return raw_vtt
    lines = [l.strip() for l in raw_vtt.splitlines() if l.strip()]
    try:
        enc_idx = next(i for i, l in enumerate(lines) if l.startswith("WEBVTT-ENC"))
        if enc_idx + 2 >= len(lines):
            return raw_vtt
        iv_hex = lines[enc_idx + 1]
        b64_cipher = "".join(lines[enc_idx + 2:])
        iv = bytes.fromhex(iv_hex)
        cipher_bytes = base64.b64decode(b64_cipher)
        aesgcm = AESGCM(key)
        decrypted = aesgcm.decrypt(iv, cipher_bytes, None)
        return decrypted.decode("utf-8")
    except Exception as e:
        print(f"[decrypt_webvtt_enc error]: {e}", file=sys.stderr)
        return raw_vtt

# Bảng ánh xạ hoán vị ký tự font phụ đề tiếng Việt (RoPhim Anti-Leech Custom WOFF2 Font)
VIETNAMESE_FONT_MAP = {
    "A": "k", "B": "ỹ", "C": "c", "D": "â", "E": "A", "F": "è", "G": "D", "H": "ỗ", "I": "v", "J": "O",
    "K": "í", "L": "u", "M": "ă", "N": "x", "O": "ẵ", "P": "õ", "Q": "ử", "R": "N", "S": "ổ", "T": "b",
    "U": "ả", "V": "r", "W": "ự", "X": "ũ", "Y": "R", "Z": "ỷ", "a": "Q", "b": "W", "c": "h", "d": "i",
    "e": "Y", "f": "ọ", "g": "M", "h": "ỏ", "i": "ợ", "j": "f", "k": "ề", "l": "ủ", "m": "ấ", "n": "P",
    "o": "n", "p": "ê", "q": "G", "r": "ú", "s": "ậ", "t": "T", "u": "t", "v": "ộ", "w": "j", "x": "ẻ",
    "y": "ụ", "z": "ã", "\xa0": " ", "\xad": "-", "Ð": "Đ", "à": "ị", "á": "g", "â": "ò", "ã": "ơ", "è": "ữ",
    "é": "đ", "ê": "ầ", "ì": "Đ", "í": "ằ", "ò": "e", "ó": "L", "ô": "ẳ", "õ": "ì", "ù": "S", "ú": "y",
    "ý": "ư", "ă": "ô", "Đ": "C", "đ": "X", "ĩ": "ẽ", "ũ": "ó", "Ɖ": "Đ", "ơ": "ể", "ư": "K", "ə": "ǝ",
    "ɡ": "g", "ˉ": "¯", "ˊ": "´", "ˋ": "`", ";": ";", "Α": "A", "Β": "B", "Ε": "E", "Ζ": "Z", "Η": "H",
    "Ι": "I", "Κ": "K", "Μ": "M", "Ν": "N", "Ο": "O", "Ρ": "P", "Τ": "T", "Υ": "Y", "Χ": "X", "Ω": "Ω",
    "Ϊ": "Ï", "Ϋ": "Ÿ", "α": "ɑ", "ε": "ɛ", "ι": "ɩ", "μ": "µ", "Ѐ": "È", "Ё": "Ë", "Ѕ": "S", "І": "I",
    "Ї": "Ï", "Ј": "J", "А": "A", "Г": "Γ", "Е": "E", "М": "M", "Н": "H", "О": "O", "П": "Π", "Р": "P",
    "С": "C", "Т": "T", "Ф": "Φ", "Х": "X", "а": "a", "е": "e", "о": "o", "р": "p", "с": "c", "у": "y",
    "х": "x", "ѐ": "è", "ё": "ë", "ѕ": "s", "і": "i", "ї": "ï", "ј": "j", "Ү": "Y", "һ": "h", "Ӏ": "I",
    "ӏ": "l", "Ӕ": "Æ", "ӕ": "æ", "Ә": "Ə", "ә": "ǝ", "Ө": "Ɵ", "ө": "ɵ", "ӯ": "ȳ", "ạ": "ĩ", "ả": "m",
    "ấ": "ở", "ầ": "U", "ẩ": "s", "ẫ": "ỵ", "ậ": "é", "ắ": "ễ", "ằ": "B", "ẳ": "ắ", "ẵ": "a", "ặ": "I",
    "ẹ": "ứ", "ẻ": "H", "ẽ": "z", "ế": "ẫ", "ề": "E", "ể": "ỡ", "ễ": "à", "ệ": "F", "ỉ": "ệ", "ị": "V",
    "ọ": "ố", "ỏ": "ỳ", "ố": "Z", "ồ": "d", "ổ": "ế", "ỗ": "q", "ộ": "ẩ", "ớ": "ừ", "ờ": "ù", "ở": "ờ",
    "ỡ": "l", "ợ": "p", "ụ": "ý", "ủ": "w", "ứ": "ặ", "ừ": "ồ", "ử": "ớ", "ữ": "o", "ự": "ạ", "ỳ": "ỉ",
    "ỵ": "ẹ", "ỷ": "á", "ỹ": "J", "\u2000": " ", "\u2001": " ", "\u2002": " ", "\u2003": " ", "\u2004": " ",
    "\u2005": " ", "\u2006": " ", "\u2007": " ", "\u2008": " ", "\u2009": " ", "\u200a": " ", "\u200b": " ",
    "‐": "-", "‑": "-", "―": "—", "’": "ʼ", "․": ".", "ꞌ": "Ꞌ", "\ufeff": " "
}

OBFUSCATION_REGEX = re.compile(r'[\u200B-\u200D\uFEFF\u2060]|(?:uV|Cc|Ac|tc|oá|ìớ|ợcâ|udỉ|ỡpo)')

def decode_vietnamese_subtitles(vtt_text: str) -> str:
    """
    Giải mã phụ đề tiếng Việt bị xáo trộn mã font (RoPhim Anti-Leech Font Obfuscation).
    Duyệt qua từng dòng WebVTT, giữ nguyên 100% timestamp và metadata, bảo toàn thẻ HTML,
    chuyển đổi toàn bộ nội dung thoại sang tiếng Việt chuẩn UTF-8 có dấu hoàn hảo.
    """
    if not vtt_text or not isinstance(vtt_text, str):
        return ""
    if not OBFUSCATION_REGEX.search(vtt_text):
        return vtt_text

    clean = re.sub(r'[\u200B-\u200D\uFEFF\u2060]', '', vtt_text)
    lines = clean.splitlines()
    out = []

    for line in lines:
        trimmed = line.strip()
        if not trimmed or trimmed.startswith("WEBVTT") or trimmed.startswith("NOTE") or "-->" in line:
            out.append(line)
            continue

        def repl(m):
            if m.group(1):
                return m.group(1)
            txt = m.group(2)
            if not txt:
                return ""
            return "".join(VIETNAMESE_FONT_MAP.get(c, c) for c in txt)

        decoded_line = re.sub(r'(<[^>]+>)|([^<]+)', repl, line)
        out.append(decoded_line)

    return "\n".join(out)


def strip_png_header(data: bytes) -> bytes:
    if len(data) < 70:
        return data
    if data[0] == 0x47:
        return data
    if data[:4] == b"\x89PNG":
        if len(data) > 70 and data[70] == 0x47:
            return data[70:]
        iend = data.find(b"IEND")
        if iend != -1 and len(data) > iend + 8 and data[iend + 8] == 0x47:
            return data[iend + 8:]
        for offset in range(8, min(len(data) - 188, 512)):
            if data[offset] == 0x47 and data[offset + 188] == 0x47:
                return data[offset:]
    return data

def rewrite_m3u8(content: str, base_url: str, proxy_base: str) -> str:
    lines = content.splitlines()
    out = []
    index = 1
    for line in lines:
        trimmed = line.strip()
        if not trimmed:
            out.append(line)
            continue
        if trimmed.startswith("#"):
            is_audio = "TYPE=AUDIO" in line
            is_sub = "TYPE=SUBTITLES" in line
            mod_line = line
            if is_sub:
                if 'LANGUAGE="vi"' in mod_line or 'NAME="Tiếng Việt' in mod_line or 'LANGUAGE="vie"' in mod_line:
                    mod_line = re.sub(r'DEFAULT=(YES|NO)', 'DEFAULT=YES', mod_line)
                    mod_line = re.sub(r'AUTOSELECT=(YES|NO)', 'AUTOSELECT=YES', mod_line)

            def repl_uri(m):
                nonlocal index
                uri = m.group(1)
                abs_url = urllib.parse.urljoin(base_url, uri)
                if is_audio:
                    return f'URI="{proxy_base}/stream/audio/playlist.m3u8?url={urllib.parse.quote(abs_url)}"'
                if is_sub or ".vtt" in abs_url:
                    return f'URI="{proxy_base}/stream/sub/subtitles.m3u8?url={urllib.parse.quote(abs_url)}"'
                if ".m3u8" in abs_url or "/pl/" in abs_url:
                    return f'URI="{proxy_base}/stream/m3u8/playlist.m3u8?url={urllib.parse.quote(abs_url)}"'
                seq = f"{index:04d}"
                index += 1
                return f'URI="{proxy_base}/stream/segment/{seq}.ts?url={urllib.parse.quote(abs_url)}"'

            rewritten = re.sub(r'URI="([^"]+)"', repl_uri, mod_line)
            out.append(rewritten)
        else:
            abs_url = urllib.parse.urljoin(base_url, trimmed)
            if ".vtt" in abs_url:
                out.append(f"{proxy_base}/stream/sub/subtitles.vtt?url={urllib.parse.quote(abs_url)}")
            elif ".m3u8" in abs_url or "/pl/" in abs_url:
                out.append(f"{proxy_base}/stream/m3u8/video.m3u8?url={urllib.parse.quote(abs_url)}")
            else:
                seq = f"{index:04d}"
                index += 1
                out.append(f"{proxy_base}/stream/segment/{seq}.ts?url={urllib.parse.quote(abs_url)}")
    return "\n".join(out)

def build_targeted_master_playlist(decrypted_master: str, master_url: str, target_variant: dict, proxy_base: str) -> str:
    lines = decrypted_master.splitlines()
    audio_lines = []
    sub_lines = []
    found_stream_inf = None
    version = "6"

    for idx, line in enumerate(lines):
        trimmed = line.strip()
        if not trimmed:
            continue
        if trimmed.startswith("#EXT-X-VERSION:"):
            version = trimmed.replace("#EXT-X-VERSION:", "").strip()
        elif trimmed.startswith("#EXT-X-MEDIA:"):
            is_audio = "TYPE=AUDIO" in trimmed
            is_sub = "TYPE=SUBTITLES" in trimmed
            mod_line = trimmed
            if is_sub:
                if 'LANGUAGE="vi"' in mod_line or 'NAME="Tiếng Việt' in mod_line:
                    mod_line = re.sub(r'DEFAULT=(YES|NO)', 'DEFAULT=YES', mod_line)
                    mod_line = re.sub(r'AUTOSELECT=(YES|NO)', 'AUTOSELECT=YES', mod_line)
                else:
                    mod_line = re.sub(r'DEFAULT=(YES|NO)', 'DEFAULT=NO', mod_line)
                    mod_line = re.sub(r'AUTOSELECT=(YES|NO)', 'AUTOSELECT=NO', mod_line)

            def repl_media(m):
                uri = m.group(1)
                abs_url = urllib.parse.urljoin(master_url, uri)
                if is_audio:
                    return f'URI="{proxy_base}/stream/audio/playlist.m3u8?url={urllib.parse.quote(abs_url)}"'
                if is_sub or ".vtt" in abs_url:
                    return f'URI="{proxy_base}/stream/sub/subtitles.m3u8?url={urllib.parse.quote(abs_url)}"'
                return f'URI="{proxy_base}/stream/m3u8/playlist.m3u8?url={urllib.parse.quote(abs_url)}"'

            rewritten = re.sub(r'URI="([^"]+)"', repl_media, mod_line)
            if is_audio:
                audio_lines.append(rewritten)
            elif is_sub:
                if 'LANGUAGE="vi"' in mod_line or 'NAME="Tiếng Việt' in mod_line:
                    sub_lines.insert(0, rewritten)
                else:
                    sub_lines.append(rewritten)
        elif trimmed.startswith("#EXT-X-STREAM-INF:"):
            next_line = lines[idx + 1].strip() if idx + 1 < len(lines) else ""
            next_abs = urllib.parse.urljoin(master_url, next_line)
            is_target = (target_variant.get("url") and (next_abs == target_variant["url"] or next_line == target_variant["url"])) or \
                        (target_variant.get("res") and f"RESOLUTION={target_variant['res']}" in trimmed) or \
                        (target_variant.get("bw") and f"BANDWIDTH={target_variant['bw']}" in trimmed)
            if is_target and not found_stream_inf:
                found_stream_inf = {"inf": trimmed, "url": next_abs or target_variant["url"]}

    if not found_stream_inf:
        bw = target_variant.get("bw", 10000000)
        res = target_variant.get("res", "3840x2160")
        inf = f"#EXT-X-STREAM-INF:BANDWIDTH={bw},RESOLUTION={res},CLOSED-CAPTIONS=NONE"
        found_stream_inf = {"inf": inf, "url": target_variant.get("url", "")}

    if audio_lines and "AUDIO=" not in found_stream_inf["inf"]:
        grp_m = re.search(r'GROUP-ID="([^"]+)"', audio_lines[0])
        if grp_m:
            found_stream_inf["inf"] = found_stream_inf["inf"].replace("#EXT-X-STREAM-INF:", f'#EXT-X-STREAM-INF:AUDIO="{grp_m.group(1)}",')

    if sub_lines and "SUBTITLES=" not in found_stream_inf["inf"]:
        sub_grp_m = re.search(r'GROUP-ID="([^"]+)"', sub_lines[0])
        if sub_grp_m:
            found_stream_inf["inf"] = found_stream_inf["inf"].replace("#EXT-X-STREAM-INF:", f'#EXT-X-STREAM-INF:SUBTITLES="{sub_grp_m.group(1)}",')

    out = [
        "#EXTM3U",
        f"#EXT-X-VERSION:{version}",
        "#EXT-X-INDEPENDENT-SEGMENTS"
    ]
    out.extend(audio_lines)
    out.extend(sub_lines)
    out.append(found_stream_inf["inf"])
    out.append(f"{proxy_base}/stream/m3u8/video.m3u8?url={urllib.parse.quote(found_stream_inf['url'])}")
    return "\n".join(out)

def resolve_rophim_master(movie_id: str, season=1, episode=1):
    # 1. Get embed link
    req_api = urllib.request.Request(
        f"{BASE_API}/player/getLink?movie_id={movie_id}",
        headers={"User-Agent": BROWSER_UA, "Referer": "https://rophim.stream/"}
    )
    with urllib.request.urlopen(req_api, timeout=12) as resp:
        api_data = json.loads(resp.read().decode("utf-8"))
    embed_url = api_data["result"]
    if "?" in embed_url:
        embed_url += f"&version=1&season={season}&episode={episode}"
    else:
        embed_url += f"?version=1&season={season}&episode={episode}"

    # 2. Fetch embed HTML & XOR decrypt
    req_embed = urllib.request.Request(
        embed_url,
        headers={"User-Agent": BROWSER_UA, "Referer": "https://rophim.stream/"}
    )
    with urllib.request.urlopen(req_embed, timeout=12) as resp:
        html = resp.read().decode("utf-8")

    meta_match = re.search(r'name="google-site-verification"\s+content="([^"]+)"', html)
    cfg_match = re.search(r'id="_v_wrap_8x"\s+data-cfg="([^"]+)"', html)
    if not meta_match or not cfg_match:
        raise ValueError("Could not find meta tag or data-cfg in embed page")

    key = meta_match.group(1).split(".")[2][::-1]
    cfg_json = hex_xor_decrypt(cfg_match.group(1), key)
    cfg = json.loads(cfg_json)

    master_url = cfg["episode"]["link"]

    # 3. Fetch master M3U8 & decrypt AES-GCM
    req_m3u8 = urllib.request.Request(
        master_url,
        headers={"User-Agent": BROWSER_UA, "Referer": "https://api.rophim.stream/"}
    )
    with urllib.request.urlopen(req_m3u8, timeout=15) as resp:
        raw_m3u8 = resp.read().decode("utf-8")

    decrypted = decrypt_aes_gcm_m3u8(raw_m3u8)
    return master_url, decrypted

class ProxyHandler(BaseHTTPRequestHandler):
    def send_cors_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, HEAD, OPTIONS")
        self.send_header("Access-Control-Expose-Headers", "Content-Length, Content-Range, Accept-Ranges")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_cors_headers()
        self.end_headers()

    def do_HEAD(self):
        self.do_GET()

    def do_GET(self):
        parsed = urlparse(self.path)
        qs = parse_qs(parsed.query)
        host = self.headers.get("Host", f"localhost:{PORT}")
        proxy_base = f"http://{host}"

        if parsed.path == "/health":
            self.send_response(200)
            self.send_cors_headers()
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(b'{"status":"ok","type":"python-proxy"}')
            return

        # Direct Stream Playable Link
        if parsed.path.startswith("/stream/play/") or parsed.path == "/direct":
            try:
                if parsed.path.startswith("/stream/play/"):
                    parts = parsed.path.strip("/").split("/")
                    m_id = parts[2]
                    ss = int(parts[3]) if len(parts) > 3 else 1
                    ep = int(parts[4]) if len(parts) > 4 else 1
                else:
                    m_id = qs.get("id", [""])[0]
                    ss = int(qs.get("season", [1])[0])
                    ep = int(qs.get("ep", [1])[0])

                quality = qs.get("quality", ["master"])[0].lower()

                if not m_id:
                    self.send_error(400, "Missing movie id")
                    return

                master_url, decrypted = resolve_rophim_master(m_id, ss, ep)

                target_variant_url = None
                if quality in ("4k", "1080p", "720p", "480p"):
                    variants = []
                    lines = decrypted.splitlines()
                    for idx, line in enumerate(lines):
                        if line.startswith("#EXT-X-STREAM-INF:"):
                            res_match = re.search(r"RESOLUTION=(\d+x\d+)", line)
                            bw_match = re.search(r"BANDWIDTH=(\d+)", line)
                            bw = int(bw_match.group(1)) if bw_match else 0
                            res = res_match.group(1) if res_match else ""
                            if idx + 1 < len(lines) and not lines[idx+1].startswith("#"):
                                var_url = urllib.parse.urljoin(master_url, lines[idx+1].strip())
                                variants.append({"bw": bw, "res": res, "url": var_url})
                    variants.sort(key=lambda v: v["bw"], reverse=True)

                    var_4k = next((v for v in variants if "3840" in v["res"] or "2160" in v["res"] or v["bw"] >= 8000000), None)
                    var_1080p = next((v for v in variants if ("1920" in v["res"] or "1080" in v["res"]) and v != var_4k), None)

                    if not var_4k:
                        if var_1080p:
                            var_4k = var_1080p
                            var_1080p = next((v for v in variants if "1280" in v["res"] or "720" in v["res"]), variants[1] if len(variants) > 1 else var_4k)
                        elif variants:
                            var_4k = variants[0]
                            var_1080p = variants[1] if len(variants) > 1 else variants[0]
                    elif not var_1080p:
                        var_1080p = next((v for v in variants if v != var_4k), variants[0] if variants else None)

                    target_var = None
                    if quality in ("4k", "4kuhd", "uhd", "2160p") and var_4k:
                        target_var = var_4k
                    elif quality in ("1080p", "1080pfhd", "fhd") and var_1080p:
                        target_var = var_1080p

                if target_var:
                    rewritten = build_targeted_master_playlist(decrypted, master_url, target_var, proxy_base)
                else:
                    rewritten = rewrite_m3u8(decrypted, master_url, proxy_base)

                self.send_response(200)
                self.send_cors_headers()
                self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                self.send_header("Cache-Control", "public, max-age=300")
                self.end_headers()
                self.wfile.write(rewritten.encode("utf-8"))
            except Exception as e:
                self.send_error(500, f"Resolver error: {e}")
            return

        # Audio Proxy (M3U8 Audio Rendition Playlist or Audio Segment .png/.ts)
        if parsed.path.startswith("/stream/audio"):
            target_url = qs.get("url", [""])[0]
            if not target_url:
                self.send_error(400, "Missing url parameter")
                return

            if not is_allowed_proxy_domain(target_url):
                self.send_error(403, "Forbidden proxy target domain (SSRF Protection)")
                return

            try:
                if ".m3u8" in target_url or "/pl/" in target_url:
                    req = urllib.request.Request(
                        target_url,
                        headers={"User-Agent": BROWSER_UA, "Referer": "https://api.rophim.stream/"}
                    )
                    with urllib.request.urlopen(req, timeout=15) as resp:
                        raw = resp.read().decode("utf-8")
                    dec = decrypt_aes_gcm_m3u8(raw) if "#ENC-AESGCM;iv=" in raw else raw
                    rewritten = rewrite_m3u8(dec, target_url, proxy_base)
                    self.send_response(200)
                    self.send_cors_headers()
                    self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                    self.send_header("Cache-Control", "public, max-age=3600")
                    self.end_headers()
                    self.wfile.write(rewritten.encode("utf-8"))
                    return

                req = urllib.request.Request(
                    target_url,
                    headers={"User-Agent": BROWSER_UA, "Referer": "https://api.rophim.stream/"}
                )
                with urllib.request.urlopen(req, timeout=20) as resp:
                    raw_data = resp.read()
                ts_data = strip_png_header(raw_data)
                self.send_response(200)
                self.send_cors_headers()
                self.send_header("Content-Type", "video/mp2t")
                self.send_header("Content-Length", str(len(ts_data)))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cache-Control", "public, max-age=86400")
                self.end_headers()
                self.wfile.write(ts_data)
            except Exception as e:
                self.send_error(502, f"Audio proxy error: {e}")
            return

        # Subtitle Proxy (WebVTT or Subtitle M3U8)
        if parsed.path.startswith("/stream/sub"):
            target_url = qs.get("url", [""])[0]
            fmt = qs.get("format", [""])[0].lower()
            if not target_url:
                self.send_error(400, "Missing url parameter")
                return

            if not is_allowed_proxy_domain(target_url):
                self.send_error(403, "Forbidden proxy target domain (SSRF Protection)")
                return

            try:
                req = urllib.request.Request(
                    target_url,
                    headers={"User-Agent": BROWSER_UA, "Referer": "https://api.rophim.stream/"}
                )
                with urllib.request.urlopen(req, timeout=15) as resp:
                    raw = resp.read().decode("utf-8")
                dec = decrypt_aes_gcm_m3u8(raw) if "#ENC-AESGCM;iv=" in raw else raw

                # Nếu format=vtt hoặc file vtt và nhận được m3u8 playlist -> bóc tách link .vtt
                if (fmt == "vtt" or ".vtt" in target_url) and "#EXTM3U" in dec:
                    lines = dec.splitlines()
                    for l in lines:
                        t = l.strip()
                        if t and not t.startswith("#"):
                            vtt_url = urllib.parse.urljoin(target_url, t)
                            if is_allowed_proxy_domain(vtt_url):
                                req_vtt = urllib.request.Request(
                                    vtt_url,
                                    headers={"User-Agent": BROWSER_UA, "Referer": "https://api.rophim.stream/"}
                                )
                                with urllib.request.urlopen(req_vtt, timeout=15) as vtt_resp:
                                    dec = vtt_resp.read().decode("utf-8")
                            break

                if "WEBVTT-ENC" in dec:
                    dec = decrypt_webvtt_enc(dec)

                self.send_response(200)
                self.send_cors_headers()
                if dec.startswith("WEBVTT") or fmt == "vtt" or ".vtt" in target_url:
                    dec = decode_vietnamese_subtitles(dec)
                    self.send_header("Content-Type", "text/vtt; charset=utf-8")
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(dec.encode("utf-8"))
                else:
                    rewritten = rewrite_m3u8(dec, target_url, proxy_base)
                    self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                    self.send_header("Cache-Control", "public, max-age=3600")
                    self.end_headers()
                    self.wfile.write(rewritten.encode("utf-8"))
            except Exception as e:
                self.send_error(502, f"Subtitle proxy error: {e}")
            return

        # M3U8 Playlist Proxy
        if parsed.path.startswith("/stream/m3u8"):
            target_url = qs.get("url", [""])[0]
            if not target_url:
                self.send_error(400, "Missing url parameter")
                return

            # Anti-SSRF Validation
            if not is_allowed_proxy_domain(target_url):
                self.send_error(403, "Forbidden proxy target domain (SSRF Protection)")
                return

            try:
                req = urllib.request.Request(
                    target_url,
                    headers={"User-Agent": BROWSER_UA, "Referer": "https://api.rophim.stream/"}
                )
                with urllib.request.urlopen(req, timeout=15) as resp:
                    raw = resp.read().decode("utf-8")
                dec = decrypt_aes_gcm_m3u8(raw) if "#ENC-AESGCM;iv=" in raw else raw

                self.send_response(200)
                self.send_cors_headers()
                if dec.startswith("WEBVTT") or ".vtt" in target_url:
                    self.send_header("Content-Type", "text/vtt; charset=utf-8")
                    self.send_header("Cache-Control", "public, max-age=86400")
                    self.end_headers()
                    self.wfile.write(dec.encode("utf-8"))
                else:
                    rewritten = rewrite_m3u8(dec, target_url, proxy_base)
                    self.send_header("Content-Type", "application/vnd.apple.mpegurl; charset=utf-8")
                    self.send_header("Cache-Control", "public, max-age=3600")
                    self.end_headers()
                    self.wfile.write(rewritten.encode("utf-8"))
            except Exception as e:
                self.send_error(502, f"Proxy error: {e}")
            return

        # Segment Video TS Proxy
        if parsed.path.startswith("/stream/segment"):
            target_url = qs.get("url", [""])[0]
            if not target_url:
                self.send_error(400, "Missing url parameter")
                return

            # Anti-SSRF Validation
            if not is_allowed_proxy_domain(target_url):
                self.send_error(403, "Forbidden proxy target domain (SSRF Protection)")
                return

            try:
                req = urllib.request.Request(
                    target_url,
                    headers={"User-Agent": BROWSER_UA, "Referer": "https://api.rophim.stream/"}
                )
                with urllib.request.urlopen(req, timeout=20) as resp:
                    raw_data = resp.read()
                ts_data = strip_png_header(raw_data)

                self.send_response(200)
                self.send_cors_headers()
                self.send_header("Content-Type", "video/mp2t")
                self.send_header("Content-Length", str(len(ts_data)))
                self.send_header("Accept-Ranges", "bytes")
                self.send_header("Cache-Control", "public, max-age=86400")
                self.end_headers()
                self.wfile.write(ts_data)
            except Exception as e:
                self.send_error(502, f"Segment proxy error: {e}")
            return

        self.send_error(404, "Not Found")

def run():
    server_address = ("0.0.0.0", PORT)
    httpd = ThreadingHTTPServer(server_address, ProxyHandler)
    print(f"🚀 [Python Proxy] Running at http://localhost:{PORT}")
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down server...")
        httpd.server_close()

if __name__ == "__main__":
    run()
