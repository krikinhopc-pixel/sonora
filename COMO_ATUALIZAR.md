# SONORA — atualização automática

O app consulta um manifesto público (`update.json`) ao abrir e compara versões.
Se houver versão nova, baixa só os arquivos que mudaram, valida o SHA-256 de
cada um, aplica e reinicia sozinho. Ninguém fica preso ao ZIP antigo.

Repositório alvo: `krikinhopc-pixel/sonora` (branch `main`).

## 1. Publicar — um comando, sem git e sem gh

Só precisa de Node (já vem com o app) e de um token do GitHub:

1. github.com/settings/tokens → **Generate new token (classic)** → marque
   **`repo`** → gere e copie.
2. Na pasta do app:

```powershell
node publicar.js --token SEU_TOKEN
```

O que ele faz:

1. lê `desktop/version.json` e gera `update.json` com o SHA-256 de cada arquivo;
2. confirma o token em `/user`;
3. cria o repositório `krikinhopc-pixel/sonora` se não existir (público);
4. envia cada arquivo pela API de Contents, com `update.json` por último;
5. consulta o raw e confirma a versão publicada.

Para não repetir o token, salve uma vez:

```powershell
Set-Content "$env:USERPROFILE\.sonora-gh-token" "SEU_TOKEN" -NoNewline
node publicar.js
```

Conferir sem enviar nada:

```powershell
node publicar.js --dry-run
```

**Alternativa** se você instalar git + GitHub CLI: `publicar.ps1` faz o mesmo
com commit e push.

## 2. Configurar nos apps dos amigos

O ZIP já vai com `desktop/update-default.json` apontando para:

```
https://api.github.com/repos/krikinhopc-pixel/sonora/contents/update.json?ref=main
```

A URL usa a API de Contents, não `raw.githubusercontent.com`: o raw fica preso no
CDN do GitHub por vários minutos após cada publicação e deixaria os amigos na
versão antiga. A API devolve o arquivo atual na hora.

Então o app nasce sabendo onde procurar — ninguém cola nada. Se quiser trocar
manualmente: **Config → Atualizações** → cole a URL → **Salvar** →
**Verificar agora**.

Quando houver versão nova aparecem **Instalar agora** e o status com a versão
remota. Aplicar baixa o delta, valida hash e reinicia.

## 3. Atualização obrigatória (opcional)

No `update.json` publicado, troque:

```
"force": false
```

por `"force": true`. Com isso o app aplica e reinicia sozinho ao abrir, sem
clique.

## 4. Cada versão nova

1. Aumente `desktop/version.json` (ex.: `1.2.0`).
2. Rode `node publicar.js --token SEU_TOKEN` (ou `node publicar.js` com o token
   salvo).
3. Pronto: quem abrir o SONORA recebe a versão nova.

O app só mostra atualização quando `remoto > local`, comparando os três
primeiros números da versão.

## O que NUNCA é sobrescrito

- `desktop/config.json` — Application ID do Discord de cada pessoa;
- `browser.json` — credenciais do YouTube Music de quem fez login;
- `desktop/node_modules`, `desktop/package-lock.json`;
- `__pycache__`, `*.pyc`, arquivos temporários.

Playlists, curtidas, fila e preferências vivem no `localStorage` do Electron e
também ficam intactas.

## Sem URL configurada

Se `update-default.json` estiver vazio e ninguém colar uma URL, o status mostra
"sem URL de atualização configurada" e o app funciona normalmente, só sem
atualizar.

## Problemas

- **401 na publicação:** token inválido ou sem escopo `repo`. Gere outro.
- **403 ao criar repositório:** o token não pertence a `krikinhopc-pixel`.
  Use um token dessa conta.
- **"HTTP 403" ao verificar:** a URL precisa ser a da API de Contents, com
  `?ref=main`. O updater já envia `User-Agent` e `Accept: raw`.
- **"hash divergente":** algum arquivo mudou no meio do envio. Rode
  `node publicar.js` de novo.
- **rate limit da API:** sem token são 60 requisições/hora por IP; uma
  verificação gasta ~26. Se exceder, espere ou rode verificações com mais
  intervalo.
