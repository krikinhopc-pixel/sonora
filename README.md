# SONORA — aplicativo desktop + YouTube Music + Discord

Player de música em Electron com catálogo do YouTube Music, áudio completo
(sem prévia de 30 s), playlists, equalizador, visualizador e Discord Rich
Presence mostrando faixa, artista e minuto atual.

## Abrir

Dê duplo clique em **`SONORA.lnk`** (ou `start-desktop.bat`).

- Na primeira execução instala `yt-dlp`, `ytmusicapi` e o Electron, se faltarem.
- Precisa de Python 3 e internet.
- Não abre janela de comando: instalações e backends rodam ocultos via `launch.vbs`.
- Backends: `server.py` na porta 8787 (estáticos + busca genérica) e
  `ytmusic.py` na 8788 (YouTube Music + proxy de áudio).

## Recursos

- Busca global no YouTube Music, explorar, charts, biblioteca da conta.
- Login opcional na conta do YouTube Music (curtidas, histórico, playlists).
- Fila, repetir, aleatório, seek, volume, boost.
- Equalizador de 10 bandas + presets, visualizador em barras / onda / anéis.
- Playlists locais: criar, editar, duplicar, reordenar, excluir, importar e
  exportar JSON, adicionar da busca/fila, mover faixas, tocar tudo, embaralhar.
- Configurações em abas: Geral, Interface, Áudio, Equalizador, Visualizador,
  Discord, Backends, Registro, Atualizações, Dados.
- Discord Rich Presence com capa, título, artista e tempo decorrido/total.
- Papel de parede do SONORA: a arte escura do app vira o fundo do Windows com o
  **endereço da máquina** (IP + host) impresso na imagem; ao desligar a opção o
  seu papel de parede original volta.
- Registro de abertura: cada abertura grava data, IP público, IP do cliente,
  host, usuário e versão em `openlog.txt` (visível em **Config → Registro**).
- Atualização automática por manifesto remoto (veja abaixo).

## Interface 1.2 — minimalista + QOL

- Paleta de comandos (`Ctrl+K` / `⌘K`): navegar, tocar, curtir, abrir playlists,
  trocar tema, armar o sono e buscar no catálogo sem sair do teclado.
- Atalhos: `Espaço` play/pausa, `Shift+←/→` faixa, `←/→` 5 s, `↑/↓` volume,
  `/` busca, `F` foco, `L` curtir, `M` mudo, `V` visualizador, `?` ajuda, `Esc` sai.
- Temporizador de sono no player (15 / 30 / 45 / 60 min) com contagem regressiva.
- Modo foco e mini player; retomada da posição por faixa e marcador “a seguir”.
- Tema, densidade e acento configuráveis; arrastar áudio para qualquer ponto da janela.
- Contador de faixas tocadas hoje na página Início.
- Busca de artistas: a aba **Artistas** mostra o perfil completo (foto, ouvintes,
  bio) com todas as músicas, álbuns, singles e vídeos, e filtros de ordenação
  **Mais ouvidos**, **Mais recentes** e **A–Z**.
- Catálogo sempre fresco: ao abrir, o app limpa o cache local do YouTube Music e
  recarrega os lançamentos mais recentes na aba **Explorar**.
- Atalho **SONORA** na pasta: criado automaticamente na primeira execução, sem
  janela de comando, apontando para `launch.vbs` com o ícone do app.

## Papel de parede

Em **Config → Geral → Papel de parede** você liga a arte do SONORA como fundo do
Windows. A imagem aplicada é composta na hora: a arte base
(`assets/wallpaper.jpg`) recebe o endereço da máquina — IP público (ou o IPv4
local quando não há rede) e `usuário@host` — em `desktop/wallpaper-live.jpg`.

- O caminho do seu papel de parede anterior fica em
  `desktop/wallpaper-original.json` e é restaurado ao desligar a opção ou fechar
  o app.
- Nada disso sai do seu computador; é tudo local, e o arquivo de estado pode ser
  apagado a qualquer momento.

## Registro de abertura

`server.py` grava uma linha JSON por abertura em `openlog.txt`: data/hora, IP
público, IP do cliente, host, usuário, sistema e versão do app. A aba
**Config → Registro** mostra os últimos 30 registros e copia tudo.

O envio para um coletor central é **opcional e desligado por padrão**
(`collector.json` com `"enabled": false`). Para ligar, rode
`python collector.py 8791`, exponha a porta e preencha:

```json
{ "enabled": true, "url": "https://seu-coletor.example/collect", "token": "opcional" }
```

O `collector.json` do ZIP vai desligado e sem URL/token — nenhuma credencial
viaja no pacote.

## Discord

Cada pessoa usa o **próprio** Application ID:

1. discord.com/developers/applications → New Application → nome `SONORA`.
2. Copie o Application ID.
3. No SONORA, clique em **Discord** no rodapé da barra lateral, cole o ID e
   conecte. O Discord desktop precisa estar aberto.

O `desktop/config.json` do ZIP vai vazio de propósito — nenhuma credencial viaja
no pacote.

## Atualização automática

O app lê um `update.json` público ao abrir (e sob demanda em
**Config → Atualizações**). O manifesto lista cada arquivo com SHA-256; o app
baixa só o que mudou, valida o hash, aplica e reinicia.

Publicar uma versão nova, sem precisar de git nem de `gh`:

```powershell
node publicar.js --token SEU_TOKEN
```

O `publicar.js` cria o repositório `krikinhopc-pixel/sonora` se ainda não
existir, gera o `update.json`, envia os arquivos pela API do GitHub e confere o
raw. O token (escopo `repo`) é pedido uma vez e fica em
`%USERPROFILE%\.sonora-gh-token`, nunca no pacote.

Nunca são sobrescritos: `desktop/config.json` (Application ID), `browser.json`
(login do YouTube Music), `node_modules`, `package-lock.json`, playlists,
curtidas, fila e preferências.

Guia completo: **COMO_ATUALIZAR.md**.

## Estrutura

```
music-app/
+-- index.html
+-- css/style.css
+-- js/  store.js · search.js · engine.js · app.js
+-- desktop/
|   +-- main.js              Electron + Discord RPC + backends
|   +-- preload.js           ponte IPC segura
|   +-- updater.js           atualização automática (SHA-256 + relaunch)
|   +-- wallpaper.js         papel de parede + endereço da máquina
|   +-- version.json         versão local
|   +-- update-default.json  URL padrão do manifesto
|   +-- config.json          Application ID local (vazio no ZIP)
|   +-- node_modules/        gerado por npm install
+-- assets/wallpaper.jpg     arte base do papel de parede
+-- make_wallpaper.py        gera a arte base
+-- server.py                backend 8787 + openlog
+-- ytmusic.py               backend 8788 (YouTube Music)
+-- collector.py             coletor opcional de aberturas (8791)
+-- collector.json           configuração do coletor (desligado no ZIP)
+-- launch.vbs               abre sem janela de comando
+-- start-desktop.bat · start.bat · SONORA.lnk
+-- make_update_manifest.py  gera update.json (python)
+-- publicar.js              publica no GitHub (node, só API)
+-- publicar.ps1             alternativa com git + gh
+-- COMO_ATUALIZAR.md
+-- build_source_bundle.py   gera CODIGO_COMPLETO.md
+-- CODIGO_COMPLETO.md       todos os arquivos em um só documento
+-- README.md · PARA_AMIGOS.txt
```

## Problemas comuns

- **Nada abre:** confira Python 3 no PATH e internet na primeira execução.
- **Busca vazia:** algum backend caiu. Abra **Config → Backends** e use
  *Reiniciar backends*.
- **Discord não aparece:** Discord desktop aberto e Application ID salvo.
- **Faixa não toca:** o YouTube Music pode marcar a faixa como indisponível na
  região; tente outra versão do mesmo título.
