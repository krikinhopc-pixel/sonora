# ============================================================
# SONORA — ytmusic.py
# Ponte para o catálogo do YouTube Music via ytmusicapi.
# Busca global, biblioteca da conta, playlists, álbuns, artistas
# e stream de faixa completa via proxy local.
# Requer: pip install ytmusicapi yt-dlp
# ============================================================
import os
import re
import sys
import time
import json
import datetime
import threading
import subprocess
import urllib.parse
import urllib.request
import urllib.error
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

try:
    from ytmusicapi import YTMusic
except Exception:
    YTMusic = None

try:
    import yt_dlp
except Exception:
    yt_dlp = None

BASE = os.path.dirname(os.path.abspath(__file__))
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
      "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36")

if YTMusic is None:
    try:
        subprocess.run(
            [sys.executable, "-m", "pip", "install", "-q", "-U", "ytmusicapi"],
            check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=240,
        )
        from ytmusicapi import YTMusic
    except Exception:
        YTMusic = None

# ------------------ estado ------------------
_lock = threading.Lock()
_yt = None
_account_mode = False
_ytmusic_err = None

_proxy_cache = {}
_proxy_lock = threading.Lock()
PROXY_TTL = 3200

_thumb_cache = {}
_thumb_lock = threading.Lock()
THUMB_TTL = 6 * 3600


def account_mode():
    return _account_mode


def client():
    global _yt, _ytmusic_err
    with _lock:
        if _yt is not None:
            return _yt
        if YTMusic is None:
            raise RuntimeError("ytmusicapi nao instalado")
        auth = os.path.join(BASE, "browser.json")
        try:
            if os.path.isfile(auth):
                _yt = YTMusic(auth)
                _account_mode = True
            else:
                _yt = YTMusic()
                _account_mode = False
            _ytmusic_err = None
            return _yt
        except Exception as e:
            _ytmusic_err = str(e)
            try:
                _yt = YTMusic()
                _account_mode = False
                return _yt
            except Exception as e2:
                _ytmusic_err = str(e2)
                raise


def reset_client():
    global _yt, _account_mode, _ytmusic_err
    with _lock:
        _yt = None
        _account_mode = False
        _ytmusic_err = None


# ------------------ normalização ------------------
def thumb(video_id):
    return f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"


def _art(artwork):
    def up(u):
        return re.sub(r"w\d+-h\d+", "w400-h400", u) if u else ""
    if not artwork:
        return ""
    items = artwork if isinstance(artwork, list) else [artwork]
    # lista direta de imagens: [{url,width,height}, ...]
    if items and isinstance(items[0], dict) and items[0].get("url"):
        ordered = sorted(items, key=lambda x: (x.get("width") or 0), reverse=True)
        return up(ordered[0]["url"]) if ordered else ""
    for a in items:
        if not isinstance(a, dict):
            continue
        for img in a.get("thumbnails", []):
            u = img.get("url", "")
            if u:
                return up(u)
    return ""


def _name(artist):
    if isinstance(artist, dict):
        return artist.get("name", "")
    if isinstance(artist, list):
        return ", ".join(a.get("name", "") for a in artist if isinstance(a, dict))
    return ""


def track(item, source="ytm"):
    if not isinstance(item, dict):
        return None
    vid = item.get("videoId")
    if not vid:
        return None
    t = item.get("title") or ""
    if isinstance(t, list):
        t = "".join(x.get("text", "") for x in t if isinstance(x, dict))
    dur = int(item.get("duration_seconds") or 0)
    if not dur and item.get("lengthSeconds"):
        try:
            dur = int(item["lengthSeconds"])
        except (ValueError, TypeError):
            dur = 0
    art = _art(item.get("thumbnail") or item.get("artwork")) or thumb(vid)
    return {
        "id": "yt_" + vid,
        "title": str(t),
        "artist": _name(item.get("artists") or item.get("artist")),
        "album": (item.get("album") or {}).get("name", "") if isinstance(item.get("album"), dict) else "",
        "art": art,
        "dur": dur * 1000,
        "preview": "",
        "stream": "/api/ytm/stream?id=" + urllib.parse.quote(vid),
        "source": source,
        "url": "",
        "vid": vid,
        "views": item.get("views") or "",
        "year": item.get("year") or "",
    }


def _tracks(items, source="ytm"):
    out = []
    for it in (items or []):
        if not isinstance(it, dict):
            continue
        if it.get("resultType") not in (None, "song", "video", "track"):
            continue
        t = track(it, source)
        if t:
            out.append(t)
    return out


def search(q, limit=25):
    return _tracks(client().search(q, limit=max(1, min(50, limit))))


def search_artists(q, limit=20):
    rows = client().search(q, filter="artists", limit=max(1, min(50, limit))) or []
    out = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        bid = r.get("browseId")
        if not bid:
            continue
        out.append({
            "id": bid,
            "name": r.get("artist") or r.get("title") or "",
            "art": _art(r.get("thumbnails") or r.get("thumbnail")),
            "subscribers": r.get("subscribers") or "",
            "source": "ytm",
        })
    return out


def search_albums(q, limit=20):
    rows = client().search(q, filter="albums", limit=max(1, min(50, limit))) or []
    out = []
    for r in rows:
        if not isinstance(r, dict):
            continue
        bid = r.get("browseId") or r.get("playlistId")
        if not bid:
            continue
        out.append({
            "id": bid,
            "title": r.get("title") or "Álbum",
            "artist": _name(r.get("artists")) or r.get("artist") or "",
            "art": _art(r.get("thumbnails") or r.get("thumbnail")),
            "year": r.get("year") or "",
            "source": "ytm",
        })
    return out


def _card(item, kind):
    if not isinstance(item, dict):
        return None
    bid = item.get("browseId") or item.get("playlistId")
    if not bid:
        return None
    return {
        "id": bid,
        "title": item.get("title") or ("Álbum" if kind == "album" else "Single"),
        "artist": _name(item.get("artists")) or item.get("artist") or "",
        "art": _art(item.get("thumbnails") or item.get("thumbnail")),
        "year": item.get("year") or "",
        "kind": kind,
    }


def _section_tracks(data, key):
    sec = data.get(key)
    if not isinstance(sec, dict):
        return []
    return _tracks(sec.get("results"), "ytm_artist")


def _section_cards(data, key, kind):
    sec = data.get(key)
    if not isinstance(sec, dict):
        return []
    out = []
    for it in (sec.get("results") or []):
        c = _card(it, kind)
        if c:
            out.append(c)
    return out


def artist_detail(artist_id):
    data = client().get_artist(artist_id) or {}
    return {
        "info": {
            "id": artist_id,
            "name": data.get("name", ""),
            "art": _art(data.get("thumbnails") or data.get("thumbnail")),
            "description": (data.get("description") or "")[:600],
            "subscribers": data.get("subscribers") or "",
            "monthlyListeners": data.get("monthlyListeners") or "",
        },
        "songs": _section_tracks(data, "songs"),
        "albums": _section_cards(data, "albums", "album"),
        "singles": _section_cards(data, "singles", "single"),
        "videos": _section_tracks(data, "videos"),
    }


_artist_all_cache = {}
_artist_all_lock = threading.Lock()
ARTIST_ALL_TTL = 900


def artist_all_tracks(artist_id):
    """Todas as músicas do artista: catálogo principal + faixas dos álbuns/singles."""
    now = time.time()
    with _artist_all_lock:
        hit = _artist_all_cache.get(artist_id)
        if hit and hit[1] > now:
            return hit[0]
    data = client().get_artist(artist_id) or {}
    out = []
    seen = set()

    def add(tracks):
        for t in tracks:
            if not t or not t.get("vid") or t["vid"] in seen:
                continue
            seen.add(t["vid"])
            out.append(t)

    add(_section_tracks(data, "songs"))
    cards = _section_cards(data, "albums", "album") + _section_cards(data, "singles", "single")
    for c in cards[:18]:
        try:
            album = client().get_album(c["id"]) or {}
            add(_tracks(album.get("tracks"), "ytm_artist"))
        except Exception:
            continue
    with _artist_all_lock:
        _artist_all_cache[artist_id] = (out, now + ARTIST_ALL_TTL)
    return out


def latest_releases(limit=20):
    """Lançamentos mais recentes do YouTube Music (sempre consulta ao vivo)."""
    out = []
    try:
        exp = client().get_explore() or {}
    except Exception:
        exp = {}
    for it in (exp.get("new_releases") or [])[:14]:
        pid = it.get("audioPlaylistId") or it.get("playlistId")
        if pid:
            out += _playlist_songs(pid, 8)
        elif isinstance(it, dict) and it.get("videoId"):
            t = track(it)
            if t:
                out.append(t)
        if len(out) >= limit:
            break
    if not out:
        y = str(datetime.date.today().year)
        try:
            out = [t for t in search("lançamentos " + y, 20)]
        except Exception:
            out = []
    # mais novo primeiro (o YTM já devolve nessa ordem; mantém e corta)
    return out[:limit]


def refresh_catalog():
    """Limpa caches locais para a próxima consulta vir fresca do YouTube."""
    with _proxy_lock:
        _proxy_cache.clear()
    with _thumb_lock:
        _thumb_cache.clear()
    with _artist_all_lock:
        _artist_all_cache.clear()
    return True


def library_songs(limit=200):
    if not account_mode():
        raise RuntimeError("entre na conta para ver a biblioteca")
    return _tracks(client().get_library_songs(limit=limit, validate_responses=False))


def liked_songs(limit=200):
    if not account_mode():
        raise RuntimeError("entre na conta para ver as curtidas")
    return _tracks(client().get_liked_songs(limit=limit))


def history(limit=60):
    if not account_mode():
        raise RuntimeError("entre na conta para ver o historico")
    return _tracks(client().get_history(limit=limit))


def playlists():
    if not account_mode():
        raise RuntimeError("entre na conta para ver playlists")
    pls = client().get_library_playlists(limit=200) or []
    return [{
        "id": p.get("playlistId", ""),
        "name": p.get("title", ""),
        "count": int(p.get("songCount") or 0),
        "art": _art(p.get("thumbnail") or p.get("artwork")),
    } for p in pls]


def playlist_tracks(plid, limit=500):
    data = client().get_playlist(plid, limit=limit) or {}
    return _tracks(data.get("tracks"))


def album_tracks(album_id):
    data = client().get_album(album_id) or {}
    return _tracks(data.get("tracks"), "ytm_album")


def artist_info(artist_id):
    data = client().get_artist(artist_id) or {}
    return {
        "name": data.get("name", ""),
        "art": _art(data.get("thumbnails") or data.get("thumbnail")),
        "description": (data.get("description") or "")[:600],
    }


def artist_tracks(artist_id):
    data = client().get_artist(artist_id) or {}
    songs = (data.get("songs") or {}).get("results", [])[:40]
    return _tracks(songs, "ytm_artist")


def _playlist_songs(pid, limit=20):
    try:
        data = client().get_playlist(pid, limit=limit) or {}
        return _tracks(data.get("tracks"))[:limit]
    except Exception:
        return []


def home():
    """Exploração: lançamentos recentes + home + humor/gêneros, ao vivo."""
    out = {}
    y = client()

    # lançamentos mais recentes primeiro
    try:
        recent = latest_releases(20)
        if recent:
            out["Lançamentos recentes"] = recent
    except Exception:
        pass

    # seções da home (faixas avulsas)
    try:
        for sec in (y.get_home() or [])[:6]:
            items = [it for it in (sec.get("contents") or []) if it.get("videoId")]
            if items:
                out[sec.get("title") or "Destaques"] = _tracks(items)[:14]
    except Exception:
        pass

    # lançamentos e tendências (playlists de álbum -> faixas)
    try:
        exp = y.get_explore() or {}
        for key in ("new_releases", "trending"):
            songs = []
            for it in (exp.get(key) or [])[:8]:
                pid = it.get("audioPlaylistId") or it.get("playlistId")
                if pid:
                    songs += _playlist_songs(pid, 10)
                elif it.get("videoId"):
                    t = track(it)
                    if t:
                        songs.append(t)
            if songs:
                out[key.replace("_", " ").title()] = songs[:20]
    except Exception:
        pass

    # humores e gêneros (busca por nome cobre todo o catálogo)
    try:
        cats = y.get_mood_categories() or {}
        picked = []
        for arr in cats.values():
            for m in (arr or []):
                if m.get("title"):
                    picked.append(m["title"])
                if len(picked) >= 12:
                    break
            if len(picked) >= 12:
                break
        for name in picked:
            try:
                songs = search(name, 12)
                if songs:
                    out[name] = songs
            except Exception:
                pass
    except Exception:
        pass

    return out


def top_charts(country="BR"):
    """Paradas: as 'videos' do get_charts são playlists de chart."""
    try:
        data = client().get_charts(country=country) or {}
    except Exception:
        data = client().get_charts(country="US") or {}
    songs = []
    for it in (data.get("videos") or [])[:6]:
        pid = it.get("playlistId") or it.get("audioPlaylistId")
        if pid:
            songs += _playlist_songs(pid, 25)
        elif it.get("videoId"):
            t = track(it)
            if t:
                songs.append(t)
    return songs[:50]


# ------------------ stream ------------------
def resolve_stream(vid):
    now = time.time()
    with _proxy_lock:
        c = _proxy_cache.get(vid)
        if c and c[1] > now:
            return c[0]
    if yt_dlp is None:
        raise RuntimeError("yt-dlp nao instalado")
    ydl = yt_dlp.YoutubeDL({
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "noplaylist": True,
        "socket_timeout": 15,
        "format": "bestaudio[ext=m4a]/bestaudio/best",
    })
    info = ydl.extract_info(f"https://www.youtube.com/watch?v={vid}", download=False)
    url = (info or {}).get("url")
    if not url:
        fmts = [f for f in (info or {}).get("formats", []) if f.get("acodec") not in (None, "none")]
        fmts.sort(key=lambda f: (f.get("abr") or 0), reverse=True)
        if fmts:
            url = fmts[0].get("url")
    if not url:
        raise RuntimeError("sem URL de audio")
    with _proxy_lock:
        _proxy_cache[vid] = (url, now + PROXY_TTL)
    return url


def thumb_proxy(vid):
    now = time.time()
    with _thumb_lock:
        c = _thumb_cache.get(vid)
        if c and c[1] > now:
            return c[0], c[2]
    url = thumb(vid)
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=15) as r:
            data = r.read()
            ct = r.headers.get("Content-Type", "image/jpeg")
    except Exception:
        data = b""
        ct = "image/jpeg"
    with _thumb_lock:
        _thumb_cache[vid] = (data, now + THUMB_TTL, ct)
    return data, ct


# ------------------ HTTP ------------------
class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        p = urllib.parse.urlparse(self.path)
        q = urllib.parse.parse_qs(p.query)
        try:
            if p.path == "/api/ytm/health":
                return self._json({
                    "ok": True, "ytmusic": YTMusic is not None, "ytdlp": yt_dlp is not None,
                    "account": account_mode(), "error": _ytmusic_err,
                })
            if p.path == "/api/ytm/auth/start":
                return self._auth_start()
            if p.path == "/api/ytm/auth/status":
                if q.get("action", [""])[0] == "logout":
                    auth = os.path.join(BASE, "browser.json")
                    try:
                        if os.path.isfile(auth):
                            os.remove(auth)
                    except OSError:
                        pass
                    reset_client()
                    return self._json({"ok": True, "account": False})
                return self._json({"account": account_mode()})
            if p.path == "/api/ytm/search":
                kind = (q.get("kind", [""])[0] or "").lower()
                limit = int(q.get("limit", ["25"])[0])
                term = q.get("q", [""])[0]
                if kind == "artist":
                    return self._json({"results": search_artists(term, limit)})
                if kind == "album":
                    return self._json({"results": search_albums(term, limit)})
                return self._json({"results": search(term, limit)})
            if p.path == "/api/ytm/refresh":
                refresh_catalog()
                try:
                    latest = latest_releases(20)
                except Exception:
                    latest = []
                return self._json({"ok": True, "latest": latest})
            if p.path == "/api/ytm/library":
                return self._wrap(library_songs)
            if p.path == "/api/ytm/liked":
                return self._wrap(liked_songs)
            if p.path == "/api/ytm/history":
                return self._wrap(history)
            if p.path == "/api/ytm/playlists":
                return self._json({"playlists": playlists()})
            if p.path == "/api/ytm/playlist":
                return self._json({"tracks": playlist_tracks(q.get("id", [""])[0])})
            if p.path == "/api/ytm/album":
                return self._json({"tracks": album_tracks(q.get("id", [""])[0])})
            if p.path == "/api/ytm/artist":
                return self._json(artist_detail(q.get("id", [""])[0]))
            if p.path == "/api/ytm/artist/tracks":
                return self._json({"tracks": artist_all_tracks(q.get("id", [""])[0])})
            if p.path == "/api/ytm/home":
                return self._json({"sections": home()})
            if p.path == "/api/ytm/charts":
                return self._json({"tracks": top_charts(q.get("country", ["BR"])[0])})
            if p.path == "/api/ytm/thumb":
                data, ct = thumb_proxy(q.get("id", [""])[0])
                self.send_response(200)
                self.send_header("Content-Type", ct)
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "public, max-age=86400")
                self.end_headers()
                self.wfile.write(data)
                return
            if p.path == "/api/ytm/stream":
                return self._stream(q.get("id", [""])[0])
            return self._json({"error": "not found"}, 404)
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            self._json({"error": str(e)}, 502)

    def do_POST(self):
        p = urllib.parse.urlparse(self.path)
        if p.path != "/api/ytm/auth/setup":
            return self._json({"error": "not found"}, 404)
        try:
            length = int(self.headers.get("Content-Length", "0"))
            data = json.loads(self.rfile.read(length).decode("utf-8"))
            raw = (data.get("headers") or "").strip()
            if not raw:
                return self._json({"error": "headers vazios"}, 400)
            if YTMusic is None:
                return self._json({"error": "ytmusicapi nao instalado"}, 503)
            path = YTMusic.setup(filepath=os.path.join(BASE, "browser.json"), headers_raw=raw)
            reset_client()
            return self._json({"ok": True, "path": path, "account": account_mode()})
        except Exception as e:
            return self._json({"error": str(e)}, 502)

    def _wrap(self, fn):
        try:
            return self._json({"tracks": fn()})
        except Exception as e:
            return self._json({"error": str(e)}, 502)

    def _auth_start(self):
        if YTMusic is None:
            return self._json({"error": "ytmusicapi nao instalado"}, 503)
        return self._json({
            "ok": False,
            "instructions": [
                "1. Abra https://music.youtube.com no Chrome e entre na conta.",
                "2. F12 -> Network -> recarregue -> clique num request para music.youtube.com.",
                "3. Botao direito -> Copy -> Copy request headers.",
                "4. Cole o texto no campo que aparece no app.",
            ],
        })

    def _stream(self, vid):
        if not vid or not re.fullmatch(r"[A-Za-z0-9_\-]{6,20}", vid):
            return self._json({"error": "id invalido"}, 400)
        for attempt in range(2):
            try:
                url = resolve_stream(vid)
                self._relay(url)
                return
            except urllib.error.HTTPError as e:
                with _proxy_lock:
                    _proxy_cache.pop(vid, None)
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
        self.send_header("Content-Type", resp.headers.get("Content-Type", "audio/mp4"))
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


def main():
    port = 8788
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            pass
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    srv.daemon_threads = True
    print(f"SONORA YouTube Music em http://localhost:{port}")
    print(f"ytmusicapi: {'OK' if YTMusic else 'AUSENTE'} | yt-dlp: {'OK' if yt_dlp else 'AUSENTE'}")
    print(f"conta: {'logada' if account_mode() else 'anonima (busca global)'}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.server_close()


if __name__ == "__main__":
    main()
