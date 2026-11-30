/* ============================================================
   SONORA — desktop/wallpaper.js
   Troca o papel de parede do Windows para a arte do SONORA e
   devolve o original quando o usuário desligar a opção.

   - Guarda o caminho original em desktop/wallpaper-original.json
   - Aplica via SystemParametersInfoW(SPI_SETDESKWALLPAPER, 20)
   - Funciona em Windows 10/11, sem dependência nativa
   ============================================================ */
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFile } = require("child_process");

const ROOT = path.join(__dirname, "..");
const ASSET = path.join(ROOT, "assets", "wallpaper.jpg");
const LIVE = path.join(__dirname, "wallpaper-live.jpg");
const STATE = path.join(__dirname, "wallpaper-original.json");
const OPENLOG = path.join(ROOT, "openlog.txt");

/* ---------- helpers ---------- */

function assetExists() {
  try {
    return fs.statSync(ASSET).isFile();
  } catch (e) {
    return false;
  }
}

function readState() {
  try {
    const raw = JSON.parse(fs.readFileSync(STATE, "utf8"));
    return raw && typeof raw === "object" ? raw : {};
  } catch (e) {
    return {};
  }
}

function writeState(obj) {
  try {
    fs.writeFileSync(STATE, JSON.stringify(obj, null, 2));
  } catch (e) {
    console.error("[sonora] wallpaper state:", e.message);
  }
}

function ps(script) {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, timeout: 15000 },
      (err, stdout) => {
        if (err) return reject(err);
        resolve(String(stdout || "").trim());
      }
    );
  });
}

/* ---------- P/Invoke em PowerShell ---------- */

const PS_APPLY = (file) => `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SonoraWallpaper {
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  public static extern int SystemParametersInfo(int uAction, int uParam, string lpvParam, int fuWinIni);
}
"@
$r = [SonoraWallpaper]::SystemParametersInfo(20, 0, '${file.replace(/'/g, "''")}', 3)
if ($r -eq 0) { Write-Output "FAIL" } else { Write-Output "OK" }
`;

const PS_CURRENT = `
Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class SonoraWallpaperGet {
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  public static extern int SystemParametersInfo(int uAction, int uParam, StringBuilder lpvParam, int fuWinIni);
}
"@
$sb = New-Object System.Text.StringBuilder 1024
[void][SonoraWallpaperGet]::SystemParametersInfo(0x0073, 1024, $sb, 0)
Write-Output $sb.ToString()
`;

/* ---------- endereço da máquina ---------- */

function localAddress() {
  const ifaces = os.networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const it of ifaces[name] || []) {
      if (it.family === "IPv4" && !it.internal) return it.address;
    }
  }
  return "127.0.0.1";
}

function readAddress() {
  let pub = "";
  let host = "";
  let user = "";
  try {
    const raw = fs.readFileSync(OPENLOG, "utf8").trim().split(/\r?\n/);
    const last = JSON.parse(raw[raw.length - 1]);
    pub = String(last.ip || "");
    host = String(last.host || "");
    user = String(last.user || "");
  } catch (e) { /* sem registro ainda */ }
  const ip = pub || localAddress();
  const h = host || os.hostname();
  const u = user || os.userInfo().username || "";
  return { ip, host: h, user: u, label: (u ? u + "@" : "") + h };
}

function sanitize(s) {
  return String(s || "").replace(/[^0-9A-Za-z ._@:\-\/]/g, "").slice(0, 96);
}

/* ---------- composição com o endereço ---------- */

function renderLive() {
  if (!assetExists()) throw new Error("assets/wallpaper.jpg não existe");
  const a = readAddress();
  const when = new Date().toLocaleString("pt-BR");
  const line1 = sanitize(a.ip);
  const line2 = sanitize(a.label);
  const line3 = sanitize(when);

  const script = `
Add-Type -AssemblyName System.Drawing
$src = [System.Drawing.Image]::FromFile('${ASSET.replace(/'/g, "''")}')
$w = $src.Width; $h = $src.Height
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.DrawImage($src, 0, 0, $w, $h)
$fam = New-Object System.Drawing.FontFamily('Segoe UI')
$f1 = New-Object System.Drawing.Font($fam, 30, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$f2 = New-Object System.Drawing.Font($fam, 18, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$f3 = New-Object System.Drawing.Font($fam, 15, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$b1 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(205, 232, 226, 255))
$b2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(135, 160, 200, 235))
$b3 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(95, 150, 170, 200))
$g.DrawString('${line1}', $f1, $b1, 138, $h - 96)
$g.DrawString('${line2}', $f2, $b2, 140, $h - 58)
$g.DrawString('${line3}', $f3, $b3, 141, $h - 34)
$bmp.Save('${LIVE.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Jpeg)
$g.Dispose(); $bmp.Dispose(); $src.Dispose()
Write-Output 'OK'
`;

  return ps(script).then((res) => {
    if (res !== "OK") throw new Error("falha ao montar o wallpaper");
    return LIVE;
  });
}



async function currentWallpaper() {
  try {
    const out = await ps(PS_CURRENT);
    return out && out !== "" ? out : "";
  } catch (e) {
    return "";
  }
}

async function applyWallpaper(file) {
  if (!file || !fs.existsSync(file)) throw new Error("papel de parede não encontrado");
  const res = await ps(PS_APPLY(file));
  if (res !== "OK") throw new Error("Windows recusou a troca de papel de parede");
  return true;
}

async function enable() {
  if (!assetExists()) throw new Error("assets/wallpaper.jpg não existe");
  const st = readState();
  if (!st.original || st.original === ASSET || st.original === LIVE) {
    const cur = await currentWallpaper();
    writeState({ original: cur || "", applied: "", at: new Date().toISOString() });
  }
  const file = await renderLive();
  await applyWallpaper(file);
  const st2 = readState();
  st2.applied = file;
  st2.enabled = true;
  st2.address = readAddress();
  writeState(st2);
  return getState();
}

async function disable() {
  const st = readState();
  if (st.original && st.original !== ASSET && st.original !== LIVE) {
    try {
      await applyWallpaper(st.original);
    } catch (e) {
      /* se o original sumiu, o Windows fica com o atual */
    }
  }
  st.enabled = false;
  st.applied = "";
  writeState(st);
  return getState();
}

function getState() {
  const st = readState();
  return {
    supported: process.platform === "win32",
    asset: assetExists(),
    assetPath: ASSET,
    livePath: LIVE,
    enabled: !!st.enabled,
    original: st.original || "",
    applied: st.applied || "",
    address: st.address || readAddress(),
  };
}

async function set(enabled) {
  if (process.platform !== "win32") throw new Error("só no Windows");
  return enabled ? enable() : disable();
}

async function restoreOnQuit() {
  const st = readState();
  if (!st.enabled) return;
  try {
    if (st.original && st.original !== ASSET) await applyWallpaper(st.original);
  } catch (e) { /* silencioso */ }
  st.enabled = false;
  st.applied = "";
  writeState(st);
}

module.exports = { getState, set, enable, disable, currentWallpaper, renderLive, readAddress, restoreOnQuit };
