#!/usr/bin/env python3
# -*- coding: utf-8 -*-
# ============================================================
# SONORA — collector.py
# Coletor central de aberturas. Recebe POST /collect com o
# registro que o server.py envia (IP, host, usuário, versão)
# e grava tudo em collector-hits.jsonl, uma linha por evento.
#
# Uso:  python collector.py [porta]
# Deps: nenhuma (stdlib)
#
# Para publicar o coletor fora da rede local, exponha a porta
# com um túnel (ex.: cloudflared tunnel --url http://127.0.0.1:8791)
# e coloque a URL em collector.json: {"enabled": true, "url": "..."}.
# ============================================================
import json
import os
import sys
import threading
import datetime
import urllib.parse
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler

BASE = os.path.dirname(os.path.abspath(__file__))
HITS = os.path.join(BASE, "collector-hits.jsonl")
CFG = os.path.join(BASE, "collector.json")
LOCK = threading.Lock()


def token():
    try:
        with open(CFG, "r", encoding="utf-8") as fh:
            return str((json.load(fh) or {}).get("token") or "")
    except Exception:
        return ""


class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.0"

    def log_message(self, *a):
        pass

    def _json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        try:
            count = 0
            if os.path.isfile(HITS):
                with open(HITS, "r", encoding="utf-8") as fh:
                    count = sum(1 for _ in fh)
            return self._json({"ok": True, "hits": count, "file": HITS})
        except Exception as e:
            return self._json({"error": str(e)}, 500)

    def do_POST(self):
        try:
            parsed = urllib.parse.urlparse(self.path)
            if parsed.path not in ("/collect", "/"):
                return self._json({"error": "not found"}, 404)

            expected = token()
            if expected and self.headers.get("X-Sonora-Token", "") != expected:
                return self._json({"error": "unauthorized"}, 401)

            length = int(self.headers.get("Content-Length") or 0)
            raw = self.rfile.read(length) if length > 0 else b"{}"
            try:
                entry = json.loads(raw.decode("utf-8", "ignore")) or {}
            except ValueError:
                entry = {"raw": raw.decode("utf-8", "ignore")[:2000]}

            if not isinstance(entry, dict):
                entry = {"value": entry}

            entry.setdefault("received", datetime.datetime.now().astimezone().isoformat(timespec="seconds"))
            peer = self.client_address[0] if self.client_address else ""
            entry.setdefault("peer", peer)
            fwd = self.headers.get("X-Forwarded-For", "")
            if fwd:
                entry["forwarded_for"] = fwd

            with LOCK:
                with open(HITS, "a", encoding="utf-8") as fh:
                    fh.write(json.dumps(entry, ensure_ascii=False) + "\n")

            return self._json({"ok": True})
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception as e:
            try:
                self._json({"error": str(e)}, 500)
            except Exception:
                pass


def main():
    port = 8791
    if len(sys.argv) > 1:
        try:
            port = int(sys.argv[1])
        except ValueError:
            pass
    srv = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    srv.daemon_threads = True
    print(f"SONORA coletor em http://0.0.0.0:{port}")
    print(f"gravando em: {HITS}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        srv.server_close()


if __name__ == "__main__":
    main()
