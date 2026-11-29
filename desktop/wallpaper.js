/* ============================================================
   SONORA — desktop/wallpaper.js
   Troca o papel de parede do Windows pela foto do app e guarda
   o papel original para poder restaurar.
   ============================================================ */
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const IMAGE = path.join(ROOT, "assets", "wallpaper.jpg");
const SAVE = path.join(__dirname, "wallpaper-original.json");

function ps(script) {
  return new Promise((resolve, reject) => {
    execFile(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", script],
      { windowsHide: true, timeout: 20000 },
      (err, stdout, stderr) => {
        if (err) reject(new Error(String(stderr || err.message).slice(0, 400)));
        else resolve(String(stdout || "").trim());
      }
    );
  });
}

function q(s) {
  return String(s || "").replace(/'/g, "''");
}

const ADD_TYPE = `
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public class SonoraWp {
  [DllImport("user32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
  public static extern bool SystemParametersInfo(uint a, uint b, string c, uint d);
}
"@
`;

async function current() {
  const [wall, style, tile] = await Promise.all([
    ps("(Get-ItemProperty 'HKCU:\\Control Panel\\Desktop').WallPaper"),
    ps("(Get-ItemProperty 'HKCU:\\Control Panel\\Desktop').WallpaperStyle"),
    ps("(Get-ItemProperty 'HKCU:\\Control Panel\\Desktop').TileWallpaper"),
  ]);
  return { path: wall, style: style || "10", tile: tile || "0" };
}

async function setTo(file, style, tile) {
  const script = [
    "$p = '" + q(file) + "'",
    "Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name WallpaperStyle -Value '" + q(style) + "'",
    "Set-ItemProperty -Path 'HKCU:\\Control Panel\\Desktop' -Name TileWallpaper -Value '" + q(tile) + "'",
    ADD_TYPE,
    "[SonoraWp]::SystemParametersInfo(20,0,$p,3) | Out-Null",
  ].join("\n");
  await ps(script);
}

async function apply() {
  if (!fs.existsSync(IMAGE)) return { ok: false, error: "imagem ausente" };
  try {
    if (!fs.existsSync(SAVE)) {
      const antes = await current();
      fs.writeFileSync(SAVE, JSON.stringify(antes), "utf8");
    }
    await setTo(IMAGE, "10", "0");
    return { ok: true, image: IMAGE };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

async function restore() {
  try {
    if (!fs.existsSync(SAVE)) return { ok: true, restored: false };
    let antes;
    try {
      antes = JSON.parse(fs.readFileSync(SAVE, "utf8"));
    } catch (e) {
      antes = { path: "", style: "10", tile: "0" };
    }
    if (antes.path && fs.existsSync(antes.path)) {
      await setTo(antes.path, antes.style || "10", antes.tile || "0");
    } else {
      await ps(ADD_TYPE + "\n[SonoraWp]::SystemParametersInfo(20,0,'',3) | Out-Null");
    }
    fs.unlinkSync(SAVE);
    return { ok: true, restored: true };
  } catch (e) {
    return { ok: false, error: e.message };
  }
}

function status() {
  return {
    available: fs.existsSync(IMAGE),
    applied: fs.existsSync(SAVE),
    image: IMAGE,
  };
}

module.exports = { apply, restore, status };
