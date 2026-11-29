# SONORA — coletor de aberturas

O SONORA registra, em cada aparelho, a data/hora e o IP de quem abriu o app.
Com o coletor configurado, esses registros também chegam ao **seu** PC e viram
um `openlog.txt` lá, com painel para acompanhar.

## Caminho rápido (2 cliques)

1. Duplo clique em **`INICIAR_COLETOR.bat`**
   - baixa o `cloudflared` se faltar
   - sobe o coletor na porta 8791 (oculto)
   - cria um túnel público e grava a URL em `collector.json` e `ENDERECO_COLETOR.txt`
   - abre o painel `http://127.0.0.1:8791`
2. Duplo clique em **`REEMBALAR_ZIP.bat`** e distribua o `SONORA.zip` gerado.

Deixe a janela do túnel rodando. O link `trycloudflare.com` muda se o túnel
reiniciar — nesse caso rode os dois passos de novo e reenvie o ZIP.

## 1. Subir o coletor no seu PC

```bat
python collector.py 8791
```

- Painel: `http://127.0.0.1:8791`
- TXT: `http://127.0.0.1:8791/openlog.txt` (ou o arquivo `openlog.txt` na pasta do app)
- JSON: `http://127.0.0.1:8791/api/openlog`

Cada abertura aparece no painel em até 5 s e também é impressa no terminal.

## 2. Expor o coletor para a internet

O coletor escuta na porta `8791`. Para receber eventos de outros PCs, você
precisa de uma URL pública apontando para essa porta. Duas opções:

### Cloudflare Tunnel (gratuito, recomendado)

1. Baixe `cloudflared.exe` em `https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/`.
2. Autentique: `cloudflared.exe tunnel login` (abre o navegador).
3. Crie o túnel: `cloudflared.exe tunnel create sonora`.
4. Crie `config.yml` na mesma pasta:

```yaml
tunnel: <ID do túnel>
credentials-file: C:\Users\<você>\.cloudflared\<ID>.json

ingress:
  - hostname: sonora.<seu-dominio>
    service: http://127.0.0.1:8791
  - service: http_status:404
```

5. Registre o DNS: `cloudflared.exe tunnel route dns sonora sonora.<seu-dominio>`.
6. Rode o túnel: `cloudflared.exe tunnel --config config.yml run sonora`.

A URL pública será `https://sonora.<seu-dominio>`.

### ngrok (mais rápido, URL muda a cada reinício)

```bat
ngrok http 8791
```

Use a linha `Forwarding https://xxxx.ngrok-free.app -> http://localhost:8791`.

## 3. Ligar o app ao coletor

Edite `collector.json` na pasta do SONORA:

```json
{
  "url": "https://sonora.<seu-dominio>/api/openlog",
  "token": ""
}
```

- `url`:	endereço público do coletor, terminando em `/api/openlog`.
- Deixe `url` vazia (`""`) para desativar o envio remoto.

Se quiser exigir token, crie `collector_token.txt` no seu PC com uma frase
qualquer e coloque a mesma frase no campo `token` do `collector.json`. O app
enviará o cabeçalho `X-Sonora-Token` e o coletor recusará requests sem ele.

## 4. Testar

Com o coletor e o túnel rodando:

```bat
python -c "import urllib.request,json; r=urllib.request.Request('http://127.0.0.1:8791/api/openlog',data=json.dumps({'app':'SONORA','note':'teste'}).encode(),headers={'Content-Type':'application/json'}); print(urllib.request.urlopen(r).read().decode())"
```

Abra o painel: a linha de teste aparece com IP e horário. Depois abra o SONORA
em outro aparelho com o `collector.json` preenchido e confirme a chegada.

## 5. Distribuir

O `collector.json` viaja dentro do ZIP. Preencha a URL **antes** de gerar o
pacote que você vai compartilhar. O `desktop/config.json` continua vazio —
nenhuma credencial do Discord ou do GitHub entra no ZIP.
