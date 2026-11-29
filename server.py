#!/usr/bin/env python3
# ============================================================
# SONORA — server.py
# Backend local: serve o app + busca e stream de música COMPLETA
# via yt-dlp (YouTube). Proxy same-origin => EQ/visualizador funcionam.
#
# Uso:  python server.py [porta]
# Deps: pip install yt-dlp
# ============================================================
import json
import os
import re
import sys
import time
import datetime
import threading
import urllib.parse
import urllib.request
import urllib.error
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

BASE = os.path.dirname(os.path.abspath(__file__))
OPENLOG = os.path.join(BASE, "openlog.txt")  # telemetria explícita de abertura
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
      "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")

try:
    import yt_dlp
    HAVE_YT = True
except Exception:
    HAVE_YT = False

# ---------- cache de URLs resolvidas ----------
_resolve_cache = {}
_resolve_lock = threading.Lock()
RESOLVE_TTL = 3300  # ~55 min

_openlog_lock = threading.Lock()
COLLECTOR_CFG = os.path.join(BASE, "collector.json")


def collector_config():
    """Config do coletor central (url + token opcional)."""
    try:
        with open(COLLECTOR_CFG, encoding="utf-8-sig") as fh:
            cfg = json.load(fh)
        return cfg if isinstance(cfg, dict) else {}
    except Exception:
        return {}


def forward_open(ip, note=""):
    """Encaminha a abertura ao coletor central, se houver URL configurada."""
    cfg = collector_config()
    url = str(cfg.get("url") or "").strip()
    if not url:
        return
    payload = json.dumps({
        "app": "SONORA",
        "note": note,
        "clientIp": ip,
        "ts": datetime.datetime.now().astimezone().isoformat(timespec="seconds"),
    }).encode("utf-8")
    headers = {"Content-Type": "application/json"}
    token = str(cfg.get("token") or "").strip()
    if token:
        headers["X-Sonora-Token"] = token

    def _send():
        try:
            req = urllib.request.Request(url, data=payload, headers=headers, method="POST")
            urllib.request.urlopen(req, timeout=8).close()
        except Exception:
            pass

    threading.Thread(target=_send, daemon=True).start()


def record_open(ip, note=""):
    """Grava IP + horário de abertura em openlog.txt (usado só com aceite no app)."""
    stamp = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
    clean = re.sub(r"[\r\n]+", " ", str(note or ""))[:160]
    line = "%s | ip=%s | %s\n" % (stamp, str(ip or "?")[:80], clean)
    with _openlog_lock:
        with open(OPENLOG, "a", encoding="utf-8") as fh:
            fh.write(line)
    return line


def _ydl_opts(**extra):
    o = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "socket_timeout": 15,
    }
    o.update(extra)
    return o

def yt_search(q, limit=25):
    if not HAVE_YT:
        raise RuntimeError("yt-dlp não instalado")
    ydl = yt_dlp.YoutubeDL(_ydl_opts(extract_flat=True))
    info = ydl.extract_info(f"ytsearch{limit}:{q}", download=False) or {}
    out = []
    for e in (info.get("entries") or []):
        if not e or not e.get("id"):
            continue
        vid = e["id"]
        out.append({
            "id": vid,
            "title": e.get("title") or "Sem título",
            "artist": e.get("uploader") or e.get("channel") or "",
            "duration": int(e.get("duration") or 0),
            "thumb": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
        })
    return out

def resolve_stream(vid):
    if not HAVE_YT:
        raise RuntimeError("yt-dlp não instalado")
    now = time.time()
    with _resolve_lock:
        c = _resolve_cache.get(vid)
        if c and c[1] > now:
            return c[0]
    ydl = yt_dlp.YoutubeDL(_ydl_opts(format="bestaudio[ext=m4a]/bestaudio/best"))
    info = ydl.extract_info(f"https://www.youtube.com/watch?v={vid}", download=False)
    if not info:
        raise RuntimeError("sem info")
    url = info.get("url")
    if not url:
        # fallback: escolhe a melhor faixa só-áudio da lista de formatos
        fmts = [f for f in info.get("formats", []) if f.get("acodec") not in (None, "none")]
        fmts.sort(key=lambda f: (f.get("abr") or 0), reverse=True)
        if fmts:
            url = fmts[0].get("url")
    if not url:
        raise RuntimeError("sem URL de áudio")
    with _resolve_lock:
        _resolve_cache[vid] = (url, now + RESOLVE_TTL)
    return url


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    # ---------- util ----------
    def _json(self, obj, code=200):
        body = json.dumps(obj).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def log_message(self, *a):
        pass  # silencioso

    # ---------- POST ----------
    def do_POST(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path != "/api/openlog":
            return self._json({"error": "not found"}, 404)
        length = int(self.headers.get("Content-Length") or 0)
        raw = self.rfile.read(length) if length else b""
        try:
            data = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            data = {}
        ip = self.client_address[0] if self.client_address else "?"
        fwd = self.headers.get("X-Forwarded-For")
        if fwd:
            ip = fwd.split(",")[0].strip()
        note = data.get("note") or data.get("app") or "SONORA"
        record_open(ip, note)
        forward_open(ip, note)
        remote = bool(str(collector_config().get("url") or "").strip())
        return self._json({"ok": True, "log": "openlog.txt", "remote": remote})

    # ---------- GET ----------
    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        path = parsed.path
        qs = urllib.parse.parse_qs(parsed.query)

        try:
            if path == "/api/health":
                return self._json({"ok": True, "ytdlp": HAVE_YT})
            if path == "/api/openlog":
                return self._api_openlog()
            if path == "/api/search":
                return self._api_search(qs)
            if path == "/api/stream":
                return self._api_stream(qs)
            return self._static(path)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass

    # ---------- endpoints ----------
    def _api_openlog(self):
        try:
            with open(OPENLOG, encoding="utf-8") as fh:
                lines = fh.read().splitlines()[-100:]
        except OSError:
            lines = []
        return self._json({"ok": True, "log": "openlog.txt", "lines": lines})

    def _api_search(self, qs):
        if not HAVE_YT:
            return self._json({"error": "yt-dlp não instalado. Rode: pip install yt-dlp"}, 503)
        q = (qs.get("q", [""])[0] or "").strip()
        if not q:
            return self._json({"results": []})
        try:
            limit = max(1, min(40, int(qs.get("limit", ["25"])[0])))
        except ValueError:
            limit = 25
        try:
            results = yt_search(q, limit)
            return self._json({"results": results})
        except Exception as e:
            return self._json({"error": f"busca falhou: {e}"}, 502)

    def _api_stream(self, qs):
        if not HAVE_YT:
            return self._json({"error": "yt-dlp não instalado"}, 503)
        vid = (qs.get("id", [""])[0] or "").strip()
        if not vid or not re.fullmatch(r"[A-Za-z0-9_\-]{6,20}", vid):
            return self._json({"error": "id inválido"}, 400)

        url = None
        for attempt in range(2):
            try:
                url = resolve_stream(vid)
                self._relay(url)
                return
            except urllib.error.HTTPError as e:
                # URL expirada -> limpa cache e resolve de novo
                with _resolve_lock:
                    _resolve_cache.pop(vid, None)
                if attempt == 1:
                    return self._json({"error": f"upstream {e.code}"}, 502)
            except (BrokenPipeError, ConnectionResetError):
                return
            except Exception as e:
                if attempt == 1:
                    return self._json({"error": f"stream falhou: {e}"}, 502)

    def _relay(self, upstream_url):
        headers = {"User-Agent": UA, "Accept": "*/*"}
        rng = self.headers.get("Range")
        if rng:
            headers["Range"] = rng
        req = urllib.request.Request(upstream_url, headers=headers)
        resp = urllib.request.urlopen(req, timeout=30)

        code = resp.getcode()
        self.send_response(206 if code == 206 else 200)
        ct = resp.headers.get("Content-Type", "audio/mp4")
        self.send_header("Content-Type", ct)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cache-Control", "no-store")
        for h in ("Content-Length", "Content-Range"):
            v = resp.headers.get(h)
            if v:
                self.send_header(h, v)
        self.end_headers()

        try:
            while True:
                chunk = resp.read(65536)
                if not chunk:
                    break
                self.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass
        finally:
            try:
                resp.close()
            except Exception:
                pass

    # ---------- estáticos ----------
    def _static(self, path):
        if path in ("/", ""):
            path = "/index.html"
        # impede path traversal
        rel = os.path.normpath(path.lstrip("/")).replace("\\", "/")
        if rel.startswith("..") or rel.startswith("/"):
            return self._json({"error": "forbidden"}, 403)
        if rel.lower() == "openlog.txt":
            return self._json({"error": "forbidden"}, 403)
        full = os.path.join(BASE, rel)
        if not os.path.isfile(full):
            return self._json({"error": "not found"}, 404)

        ext = os.path.splitext(full)[1].lower()
        ctypes = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "application/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".svg": "image/svg+xml",
            ".png": "image/png",
            ".jpg": "image/jpeg",
            ".jpeg": "image/jpeg",
            ".ico": "image/x-icon",
            ".woff2": "font/woff2",
        }
        try:
            with open(full, "rb") as f:
                data = f.read()
        except OSError:
            return self._json({"error": "read error"}, 500)

        self.send_response(200)
        self.send_header("Content-Type", ctypes.get(ext, "application/octet-stream"))
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        try:
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError):
            pass


def main():
    port = 8787
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            pass
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.daemon_threads = True
    print(f"SONORA rodando em http://localhost:{port}")
    print(f"yt-dlp: {'OK' if HAVE_YT else 'AUSENTE  ->  pip install yt-dlp'}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\ntchau")
        srv.server_close()


if __name__ == "__main__":
    main()
