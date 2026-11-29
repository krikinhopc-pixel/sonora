param([int]$Porta = 8791)
$ErrorActionPreference = 'Stop'

$root    = Split-Path -Parent $MyInvocation.MyCommand.Path
$exe     = Join-Path $root 'cloudflared.exe'
$log     = Join-Path $root 'tunnel.log'
$errlog  = Join-Path $root 'tunnel.err.log'
$cfgfile = Join-Path $root 'collector.json'
$txtfile = Join-Path $root 'ENDERECO_COLETOR.txt'

if (-not (Test-Path $exe)) {
  Write-Host 'baixando cloudflared...'
  Invoke-WebRequest `
    -Uri 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' `
    -OutFile $exe -UseBasicParsing
}

$ouvindo = Get-NetTCPConnection -LocalPort $Porta -State Listen -ErrorAction SilentlyContinue
if (-not $ouvindo) {
  Start-Process -FilePath 'python' -ArgumentList @("`"$root\collector.py`"", "$Porta") -WindowStyle Hidden
  Write-Host 'coletor iniciado na porta $Porta'
} else {
  Write-Host 'coletor ja estava ativo na porta $Porta'
}

Remove-Item $log, $errlog -Force -ErrorAction SilentlyContinue
Start-Process -FilePath $exe `
  -ArgumentList @('tunnel', '--url', "http://127.0.0.1:$Porta") `
  -PassThru -WindowStyle Hidden `
  -RedirectStandardOutput $log -RedirectStandardError $errlog | Out-Null

Write-Host 'abrindo tunel...'
$url = $null
for ($i = 0; $i -lt 60; $i++) {
  Start-Sleep -Milliseconds 500
  $txt = ''
  foreach ($f in @($log, $errlog)) {
    if (Test-Path $f) { $txt += (Get-Content $f -Raw -ErrorAction SilentlyContinue) }
  }
  $m = [regex]::Match($txt, 'https://[a-z0-9-]+\.trycloudflare\.com')
  if ($m.Success) { $url = $m.Value; break }
}

if (-not $url) {
  Write-Host 'NAO consegui capturar a URL. Rode manualmente: cloudflared.exe tunnel --url http://127.0.0.1:8791'
  exit 1
}

$endpoint = "$url/api/openlog"
@{ url = $endpoint; token = '' } | ConvertTo-Json | Set-Content -Path $cfgfile -Encoding UTF8
$endpoint | Set-Content -Path $txtfile -Encoding UTF8

Write-Host ''
Write-Host "ENDERECO: $endpoint"
Write-Host "PAINEL:   http://127.0.0.1:$Porta"
Write-Host "TXT:      http://127.0.0.1:$Porta/openlog.txt"
Write-Host ''
Write-Host 'collector.json atualizado. Agora rode REEMBALAR_ZIP.bat e distribua o ZIP novo.'
Start-Process "http://127.0.0.1:$Porta"
