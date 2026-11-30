# -*- coding: utf-8 -*-
"""Gera update.json (manifesto de atualizacao) apontando para um base URL publico.

Uso:
  python make_update_manifest.py <BASE_URL> [VERSAO]

BASE_URL exemplo: https://api.github.com/repos/krikinhopc-pixel/sonora/contents/
VERSAO: lida de desktop/version.json se omitida.

Gera update.json na raiz com a lista de arquivos atualizaveis + SHA-256.
Exposure: publicar os MESMOS arquivos no BASE_URL e apontar o app para update.json.
"""
import hashlib
import json
import os
import sys

BASE = os.path.dirname(os.path.abspath(__file__))

FILES = [
    "index.html",
    "css/style.css",
    "js/store.js",
    "js/search.js",
    "js/engine.js",
    "js/app.js",
    "server.py",
    "ytmusic.py",
    "reembalar_zip.ps1",
    "REEMBALAR_ZIP.bat",
    "launch.vbs",
    "start.bat",
    "start-desktop.bat",
    "README.md",
    "PARA_AMIGOS.txt",
    "COMO_ATUALIZAR.md",
    "desktop/main.js",
    "desktop/preload.js",
    "desktop/updater.js",
    "desktop/wallpaper.js",
    "desktop/package.json",
    "desktop/version.json",
    "desktop/update-default.json",
    "assets/wallpaper.jpg",
    "make_icon.py",
    "make_wallpaper.py",
    "collector.py",
    "build_source_bundle.py",
    "make_update_manifest.py",
    "publicar.js",
    "publicar.ps1",
]

PROTECTED = {
    "desktop/config.json",
    "browser.json",
    "desktop/package-lock.json",
    "collector.json",
    "openlog.txt",
    "desktop/wallpaper-original.json",
    "desktop/wallpaper-live.jpg",
}


def version():
    try:
        with open(os.path.join(BASE, "desktop", "version.json"), "r", encoding="utf-8") as fh:
            return json.load(fh)["version"]
    except Exception:
        return "1.0.0"


def main():
    if len(sys.argv) < 2:
        print("Uso: python make_update_manifest.py <BASE_URL> [VERSAO]")
        sys.exit(1)

    base = sys.argv[1].rstrip("/") + "/"
    ver = sys.argv[2] if len(sys.argv) > 2 else version()

    files = []
    for rel in FILES:
        if rel in PROTECTED:
            continue
        p = os.path.join(BASE, rel.replace("/", os.sep))
        if not os.path.isfile(p):
            continue
        with open(p, "rb") as fh:
            raw = fh.read()
        url = base + "/".join(part.replace(" ", "%20") for part in rel.split("/"))
        if "api.github.com" in base:
            url += "?ref=main"
        files.append({
            "path": rel,
            "url": url,
            "sha256": hashlib.sha256(raw).hexdigest(),
        })

    manifest = {
        "version": ver,
        "notes": "Atualização automática SONORA",
        "force": False,
        "files": files,
    }
    out = os.path.join(BASE, "update.json")
    with open(out, "w", encoding="utf-8", newline="\n") as fh:
        json.dump(manifest, fh, ensure_ascii=False, indent=2)
        fh.write("\n")

    print("ARQUIVO:", out)
    print("VERSAO:", ver)
    print("ARQUIVOS:", len(files))
    print("BASE:", base)


if __name__ == "__main__":
    main()
