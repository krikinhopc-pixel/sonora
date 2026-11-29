# -*- coding: utf-8 -*-
"""Gera CODIGO_COMPLETO.md: todos os fontes do SONORA em um unico arquivo."""
import hashlib
import os

BASE = os.path.dirname(os.path.abspath(__file__))

FILES = [
    ("index.html", "html"),
    ("css/style.css", "css"),
    ("js/store.js", "javascript"),
    ("js/search.js", "javascript"),
    ("js/engine.js", "javascript"),
    ("js/app.js", "javascript"),
    ("server.py", "python"),
    ("ytmusic.py", "python"),
    ("collector.py", "python"),
    ("collector.json", "json"),
    ("COLETOR.md", "markdown"),
    ("iniciar_coletor.ps1", "powershell"),
    ("reembalar_zip.ps1", "powershell"),
    ("INICIAR_COLETOR.bat", "bat"),
    ("REEMBALAR_ZIP.bat", "bat"),
    ("make_icon.py", "python"),
    ("desktop/package.json", "json"),
    ("desktop/main.js", "javascript"),
    ("desktop/preload.js", "javascript"),
    ("desktop/wallpaper.js", "javascript"),
    ("desktop/updater.js", "javascript"),
    ("desktop/version.json", "json"),
    ("desktop/update-default.json", "json"),
    ("make_update_manifest.py", "python"),
    ("publicar.js", "javascript"),
    ("publicar.ps1", "powershell"),
    ("COMO_ATUALIZAR.md", "markdown"),
    ("launch.vbs", "vbscript"),
    ("start.bat", "bat"),
    ("start-desktop.bat", "bat"),
    ("README.md", "markdown"),
    ("PARA_AMIGOS.txt", "text"),
]

HEADER = """# SONORA — codigo completo e funcional

Este arquivo contem **todos os fontes** do SONORA, na ordem em que o app os carrega.
Copie cada bloco para o caminho indicado no titulo da secao, mantendo a estrutura
de pastas. Alternativamente, use a pasta `music-app` pronta (com `node_modules`,
`icon.png`, `icon.ico` e `SONORA.lnk`) — este arquivo existe para entrega do codigo-fonte.

## Estrutura

```
music-app/
+-- index.html
+-- css/style.css
+-- js/
|   +-- store.js      estado localStorage
|   +-- search.js     YouTube Music -> ytsearch -> iTunes
|   +-- engine.js     Web Audio: EQ 10 bandas + analyser
|   +-- app.js        views, player, login, Discord presence
+-- server.py         estaticos + API 8787
+-- ytmusic.py        YouTube Music 8788
+-- collector.py      coletor central (roda no seu PC, porta 8791)
+-- collector.json    URL/token do coletor (protegido na atualização)
+-- COLETOR.md        como expor o coletor e receber de outros PCs
+-- INICIAR_COLETOR.bat / REEMBALAR_ZIP.bat  ativacao em 2 cliques
+-- assets/
|   +-- wallpaper.jpg  foto usada como papel de parede (binario, fora deste MD)
+-- make_icon.py      gera icon.png / icon.ico
+-- desktop/
|   +-- package.json
|   +-- main.js       Electron + Discord RPC + backends
|   +-- preload.js    ponte IPC segura
|   +-- wallpaper.js  papel de parede + restauracao
|   +-- updater.js    atualização automática (SHA-256 + relaunch)
|   +-- version.json  versão local
|   +-- node_modules/ (gerado por npm install)
+-- launch.vbs         launcher oculto (wscript, sem cmd)
+-- start.bat
+-- start-desktop.bat
+-- make_update_manifest.py  gera update.json
+-- publicar.js              publica no GitHub (node, API pura)
+-- publicar.ps1             variante com git + gh
+-- COMO_ATUALIZAR.md        guia da atualização automática
+-- SONORA.lnk
+-- README.md
+-- PARA_AMIGOS.txt
```

## Executar

Duplo clique em `SONORA.lnk` ou `start-desktop.bat`. Na primeira vez o app instala
`yt-dlp`, `ytmusicapi` e o Electron. Requer Python 3, Node/npm e internet.
Manual: `python server.py 8787` + `python ytmusic.py 8788`, abra `http://localhost:8787`.

Para Discord: crie um Application em discord.com/developers/applications, cole o
Application ID no modal **Discord** do app desktop (rodapé da barra lateral) e deixe
o Discord desktop aberto. Cada pessoa usa o proprio ID.

---

"""


def main():
    chunks = [HEADER]
    manifest = []
    for rel, lang in FILES:
        path = os.path.join(BASE, rel)
        with open(path, "r", encoding="utf-8") as fh:
            src = fh.read()
        chunks.append("## `%s`\n\n```%s\n%s\n```\n\n" % (rel, lang, src.rstrip("\n")))
        manifest.append((rel, len(src.splitlines()), hashlib.sha256(src.encode("utf-8")).hexdigest()[:12]))
    out = os.path.join(BASE, "CODIGO_COMPLETO.md")
    with open(out, "w", encoding="utf-8", newline="\n") as fh:
        fh.write("".join(chunks))
    print("ARQUIVO:", out)
    print("BYTES:", os.path.getsize(out))
    print("SHA256:", hashlib.sha256(open(out, "rb").read()).hexdigest())
    print("--- manifest ---")
    for rel, lines, sha in manifest:
        print("%-24s %5d linhas  %s" % (rel, lines, sha))


if __name__ == "__main__":
    main()
