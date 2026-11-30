$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem

$src   = Split-Path -Parent $MyInvocation.MyCommand.Path
$stage = Join-Path $env:TEMP 'sonora-reembalar'
$out   = 'C:\Users\Kriki\OneDrive\Desktop\SONORA.zip'

if (Test-Path $stage) { Remove-Item $stage -Recurse -Force }
$app = Join-Path $stage 'music-app'
New-Item -ItemType Directory -Path $app -Force | Out-Null
Get-ChildItem -LiteralPath $src -Force | Copy-Item -Destination $app -Recurse -Force

# nada de credencial, log ou estado local dentro do pacote
foreach ($rel in @(
  'browser.json', 'SONORA.lnk', '__pycache__', 'openlog.txt', 'collector-hits.jsonl',
  'desktop\wallpaper-original.json', 'desktop\wallpaper-live.jpg',
  'desktop\config.json', 'collector.json'
)) {
  Remove-Item (Join-Path $app $rel) -Force -Recurse -ErrorAction SilentlyContinue
}

Set-Content -LiteralPath (Join-Path $app 'desktop\config.json') -Value '{}' -NoNewline -Encoding UTF8
Set-Content -LiteralPath (Join-Path $app 'collector.json') -Value "{`n  `"enabled`": false,`n  `"url`": `"`",`n  `"token`": `"`"`n}" -NoNewline -Encoding UTF8

if (Test-Path $out) { Remove-Item $out -Force }
[System.IO.Compression.ZipFile]::CreateFromDirectory(
  $stage, $out,
  [System.IO.Compression.CompressionLevel]::Optimal, $false
)

Write-Host "ZIP pronto: $out"
Write-Host "SHA256: $((Get-FileHash $out -Algorithm SHA256).Hash)"
