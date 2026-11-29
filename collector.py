#!/usr/bin/env python3
# ============================================================
# SONORA — collector.py
# Coletor central: roda NO SEU PC e recebe os eventos de abertura
# enviados pelo SONORA em cada aparelho. Grava IP + horário em
# openlog.txt e mostra um painel em http://127.0.0.1:8791
#
# Uso:  python collector.py [porta]
# Para receber de outros PCs, exponha esta porta com um túnel
# (Cloudflare Tunnel / ngrok) e coloque a URL em collector.json.
# ============================================================
import datetime
import html
import json
import os
import re
import sys
import threading
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from urllib.parse import urlparse

BASE = os.path.dirname(os.path.abspath(__file__))
LOG = os.path.join(BASE, "openlog.txt")
TOKEN_FILE = os.path.join(BASE, "collector_token.txt")
MAX_LINES = 500

_lock = threading.Lock()


def _load():
    try:
        with open(LOG, encoding="utf-8") as fh:
            return fh.read().splitlines()[-MAX_LINES:]
    except OSError:
        return []


_lines = _load()


def _client_ip(handler):
    fwd = handler.headers.get("X-Forwarded-For") or handler.headers.get("X-Real-IP") or ""
    if fwd:
        return fwd.split(",")[0].strip()[:80]
    try:
        return str(handler.client_address[0])[:80]
    except Exception:
        return "?"


def _record(ip, note):
    stamp = datetime.datetime.now().astimezone().isoformat(timespec="seconds")
    clean = re.sub(r"[\r\n]+", " ", str(note or ""))[:160]
    line = "%s | ip=%s | %s" % (stamp, ip, clean)
    with _lock:
        with open(LOG, "a", encoding="utf-8") as fh:
            fh.write(line + "\n")
        _lines.append(line)
        del _lines[:-MAX_LINES]
    print("[abertura] " + line, flush=True)
    return line


DASHBOARD = """<!doctype html>
<html lang="pt-br"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>SONORA · aberturas</title>
<style>
:root{color-scheme:dark;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
body{margin:0;background:#0d0d10;color:#e9e9ee;padding:28px}
.wrap{max-width:960px;margin:0 auto}
h1{font-size:20px;font-weight:600;letter-spacing:.3px;margin:0 0 4px}
p{color:#8b8b96;font-size:13px;margin:0 0 22px}
table{width:100%;border-collapse:collapse;background:#15151a;border:1px solid #2a2a33;border-radius:12px;overflow:hidden}
th{text-align:left;font-size:11px;text-transform:uppercase;letter-spacing:.8px;color:#8b8b96;padding:12px 14px;border-bottom:1px solid #2a2a33}
td{padding:11px 14px;border-bottom:1px solid #212129;font-size:13px}
tr:last-child td{border-bottom:0}
.ip{font-family:ui-monospace,Consolas,monospace;color:#b9a7ff}
.toolbar{display:flex;gap:10px;margin-bottom:14px}
a{color:#b9a7ff;text-decoration:none;font-size:13px;border:1px solid #34343f;padding:7px 12px;border-radius:8px}
.empty{padding:30px;text-align:center;color:#6d6d78}
</style></head><body><div class="wrap">
<h1>SONORA · aberturas</h1>
<p>Atualiza sozinho a cada 5 segundos. Registros também salvos em openlog.txt.</p>
<div class="toolbar"><a href="/openlog.txt" download>baixar TXT</a><a href="/api/openlog">ver JSON</a></div>
<table><thead><tr><th>Data e hora</th><th>Endereço IP</th><th>Origem</th></tr></thead>
<tbody id="rows"><tr><td colspan="3" class="empty">carregando…</td></tr></tbody></table>
</div><script>
async function refresh(){
 try{
  const j=await (await fetch('/api/openlog',{cache:'no-store'})).json();
  const rows=(j.lines||[]).slice().reverse();
  document.getElementById('rows').innerHTML = rows.length
   ? rows.map(l=>{const p=l.split(' | ');const ip=(p[1]||'').replace('ip=','');
      return '<tr><td>'+esc(p[0]||'')+'</td><td class="ip">'+esc(ip)+'</td><td>'+esc(p[2]||'')+'</td></tr>';}).join('')
   : '<tr><td colspan="3" class="empty">nenhuma abertura registrada</td></tr>';
 }catch(e){document.getElementById('rows').innerHTML='<tr><td colspan="3" class="empty">coletor offline</td></tr>';}
}
function esc(s){return String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));}
refresh();setInterval(refresh,5000);
</script></body></html>"""


def read_body(handler):
    """Le o corpo mesmo quando vem chunked (proxy/tunel usa chunked)."""
    te = (handler.headers.get("Transfer-Encoding") or "").lower()
    if "chunked" in te:
        data = b""
        while True:
            line = handler.rfile.readline(65536).strip()
            if not line:
                break
            try:
                size = int(line.split(b";")[0], 16)
            except ValueError:
                break
            if size == 0:
                handler.rfile.readline(65536)
                break
            data += handler.rfile.read(size)
            handler.rfile.readline(65536)
        return data
    length = int(handler.headers.get("Content-Length") or 0)
    return handler.rfile.read(length) if length else b""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, *args):
        pass

    def handle_one_request(self):
        # conexao fechada pelo proxy/tunel nao deve gerar traceback
        try:
            super().handle_one_request()
        except (ConnectionResetError, BrokenPipeError, TimeoutError):
            self.close_connection = True

    def _send(self, code, ctype, body):
        self.close_connection = True
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Connection", "close")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Access-Control-Allow-Origin", "*")
        self.end_headers()
        try:
            self.wfile.write(body)
            self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            pass

    def _json(self, obj, code=200):
        self._send(code, "application/json; charset=utf-8",
                   json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def _page(self, text):
        self._send(200, "text/html; charset=utf-8", text.encode("utf-8"))

    def _txt(self, text):
        self._send(200, "text/plain; charset=utf-8", text.encode("utf-8"))

    def _authorized(self):
        try:
            with open(TOKEN_FILE, encoding="utf-8") as fh:
                need = fh.read().strip()
        except OSError:
            need = ""
        if not need:
            return True
        return (self.headers.get("X-Sonora-Token") or "").strip() == need

    def do_POST(self):
        if urlparse(self.path).path != "/api/openlog":
            return self._json({"error": "not found"}, 404)
        if not self._authorized():
            return self._json({"error": "unauthorized"}, 401)
        raw = read_body(self)
        try:
            data = json.loads(raw.decode("utf-8") or "{}")
        except Exception:
            data = {}
        note = data.get("note") or data.get("app") or "SONORA"
        line = _record(_client_ip(self), note)
        return self._json({"ok": True, "line": line, "total": len(_lines)})

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/openlog":
            if not self._authorized():
                return self._json({"error": "unauthorized"}, 401)
            with _lock:
                lines = list(_lines)
            return self._json({"ok": True, "lines": lines})
        if path in ("/", "/index.html"):
            return self._page(DASHBOARD)
        if path == "/openlog.txt":
            if not self._authorized():
                return self._json({"error": "unauthorized"}, 401)
            with _lock:
                text = "\n".join(_lines) + ("\n" if _lines else "")
            return self._txt(text)
        return self._json({"error": "not found"}, 404)


def main():
    host = os.environ.get("SONORA_COLLECTOR_HOST", "0.0.0.0")
    port = 8791
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            pass
    srv = ThreadingHTTPServer((host, port), Handler)
    srv.daemon_threads = True
    print("Coletor SONORA em http://%s:%d" % (host, port), flush=True)
    print("Arquivo: %s" % LOG, flush=True)
    if os.path.exists(TOKEN_FILE):
        print("Token: ativo (X-Sonora-Token)", flush=True)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        print("\ntchau", flush=True)
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
