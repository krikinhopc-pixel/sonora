/* ============================================================
   SONORA — desktop/wallpaper.js
   Troca o papel de parede do Windows para a arte do SONORA e
   devolve o original quando o usuário desligar a opção.

   - Guarda o caminho original em desktop/wallpaper-original.json
   - Aplica via SystemParametersInfo(SPI_SETDESKWALLPAPER, 20)
   - Sem texto, sem IP, sem nada por cima: só a arte
   ============================================================ */
"use strict";

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");

const ROOT = path.join(__dirname, "..");
const ASSET = path.join(ROOT, "assets", "wallpaper.jpg");
const STATE = path.join(__dirname, "wallpaper-original.json");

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

/* ---------- API ---------- */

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
  if (!st.original || st.original === ASSET) {
    const cur = await currentWallpaper();
    writeState({ original: cur || "", applied: "", at: new Date().toISOString() });
  }
  await applyWallpaper(ASSET);
  const st2 = readState();
  st2.applied = ASSET;
  st2.enabled = true;
  delete st2.address;
  writeState(st2);
  return getState();
}

async function disable() {
  const st = readState();
  if (st.original && st.original !== ASSET) {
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
    enabled: !!st.enabled,
    original: st.original || "",
    applied: st.applied || "",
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

module.exports = { getState, set, enable, disable, currentWallpaper, restoreOnQuit };
