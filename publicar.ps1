# ============================================================
# SONORA - publicar.ps1
# Publica a versao atual no GitHub e gera update.json com a URL
# raw correta. Usa o gh ja autenticado nesta maquina; nao pede token.
#
# Uso:
#   powershell -ExecutionPolicy Bypass -File .\publicar.ps1
#   powershell -ExecutionPolicy Bypass -File .\publicar.ps1 -Repo sonora -Branch main
# ============================================================
param(
  [string]$Owner = "krikinhopc-pixel",
  [string]$Repo = "sonora",
  [string]$Branch = "main",
  [string]$Version = "",
  [switch]$Private
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

function Fail($msg) { Write-Host $msg -ForegroundColor Red; exit 1 }
function Need($cmd, $hint) {
  if (-not (Get-Command $cmd -ErrorAction SilentlyContinue)) { Fail "Falta '$cmd'. $hint" }
}

Need git "Instale o Git: https://git-scm.com/"
Need gh "Instale o GitHub CLI: https://cli.github.com/ e rode: gh auth login"
Need python "Instale o Python 3 e marque 'Add to PATH'."

gh auth status *> $null
if ($LASTEXITCODE -ne 0) { Fail "GitHub CLI sem login. Rode primeiro: gh auth login" }

$AuthUser = (gh api user -q .login).Trim()
if (-not $AuthUser) { Fail "Nao foi possivel ler o usuario do gh." }
if ($AuthUser -ne $Owner) {
  Write-Host "Aviso: gh logado como '$AuthUser', mas o repo sera publicado em '$Owner'." -ForegroundColor Yellow
  Write-Host "Se falhar, rode: gh auth login (com a conta $Owner)" -ForegroundColor Yellow
}
$FullRepo = "$Owner/$Repo"
$RawBase = "https://raw.githubusercontent.com/$FullRepo/$Branch/"

if (-not $Version) {
  try { $Version = (Get-Content "desktop\version.json" -Raw | ConvertFrom-Json).version }
  catch { Fail "desktop\version.json invalido. Defina -Version 1.1.0." }
}

Write-Host "Repositorio: $FullRepo" -ForegroundColor Cyan
Write-Host "Versao:      $Version" -ForegroundColor Cyan
Write-Host "Raw base:    $RawBase" -ForegroundColor Cyan

# 1) O app ja nasce sabendo onde atualizar
$default = '{ "manifestUrl": "' + $RawBase + 'update.json" }'
Set-Content -Path "desktop\update-default.json" -Value $default -Encoding UTF8

# 2) Manifesto com hash de cada arquivo ja apontando para a URL final
python make_update_manifest.py $RawBase $Version
if ($LASTEXITCODE -ne 0) { Fail "Falha ao gerar update.json." }

# 3) Git local
if (-not (Test-Path ".git")) {
  git init | Out-Null
  git checkout -b $Branch 2>$null | Out-Null
}
$email = (git config user.email) 2>$null
if (-not $email) { git config user.email "sonora@local" }
$name = (git config user.name) 2>$null
if (-not $name) { git config user.name "SONORA" }

git add -A
git commit -m "SONORA $Version" 2>$null
if ($LASTEXITCODE -ne 0) { Write-Host "Sem mudancas novas para commitar; seguindo com o push." -ForegroundColor DarkYellow }

# 4) Cria o repo se nao existir, senao usa o origin atual
gh repo view $FullRepo *> $null
if ($LASTEXITCODE -ne 0) {
  if ($Private) { $visibility = "--private" } else { $visibility = "--public" }
  gh repo create $FullRepo $visibility --source . --remote origin --push --branch $Branch
  if ($LASTEXITCODE -ne 0) { Fail "Falha ao criar/pushar o repositorio. Veja a mensagem acima." }
} else {
  $remote = (git remote get-url origin 2>$null)
  if (-not $remote) { git remote add origin "https://github.com/$FullRepo.git" }
  git push -u origin $Branch
  if ($LASTEXITCODE -ne 0) { Fail "Falha no push. Verifique permissoes do gh/git." }
}

# 5) Confirma que o manifesto esta publico
$manifestUrl = $RawBase + "update.json"
try {
  $resp = Invoke-WebRequest -Uri $manifestUrl -UseBasicParsing -TimeoutSec 20
  if ($resp.StatusCode -eq 200) {
    Write-Host ""
    Write-Host "OK - manifesto publicado:" -ForegroundColor Green
    Write-Host "  $manifestUrl" -ForegroundColor Green
    Write-Host ""
    Write-Host "Cole esta URL em Config -> Atualizacoes se quiser trocar manualmente." -ForegroundColor Gray
    Write-Host "Em ate ~1 min o GitHub raw propaga a nova versao." -ForegroundColor Gray
  } else {
    Write-Host "Publicado, mas o raw respondeu $($resp.StatusCode)." -ForegroundColor Yellow
  }
} catch {
  Write-Host "Publicado. O raw ainda pode levar alguns segundos para propagar." -ForegroundColor Yellow
  Write-Host "URL: $manifestUrl" -ForegroundColor Yellow
}
