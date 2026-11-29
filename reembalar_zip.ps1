$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$src   = Split-Path -Parent $MyInvocation.MyCommand.Path
$stage = Join-Path $env:TEMP 'sonora-reembalar'
$out   = 'C:\Users\Kriki\OneDrive\Desktop\SONORA.zip'

$cfg = Get-Content (Join-Path $src 'collector.json') -Raw | ConvertFrom-Json
if (-not $cfg.url) {
  throw 'collector.json sem URL. Rode INICIAR_COLETOR.bat primeiro.'
}

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
$app = Join-Path $stage 'music-app'
New-Item -ItemType Directory -Path $app -Force | Out-Null
Get-ChildItem -LiteralPath $src -Force | Copy-Item -Destination $app -Recurse -Force

foreach ($rel in @('browser.json', 'openlog.txt', 'cloudflared.exe', 'tunnel.log', 'tunnel.err.log', 'ENDERECO_COLETOR.txt', 'SONORA.lnk')) {
  Remove-Item (Join-Path $app $rel) -Force -ErrorAction SilentlyContinue
}
Set-Content -LiteralPath (Join-Path $app 'desktop\config.json') -Value '{}' -NoNewline -Encoding UTF8

if (Test-Path $out) { Remove-Item $out -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stage, $out,
  [System.IO.Compression.CompressionLevel]::Optimal, $false
)

Write-Host "ZIP pronto: $out"
Write-Host "URL embutida: $($cfg.url)"
Write-Host "SHA256: $((Get-FileHash $out -Algorithm SHA256).Hash)"
