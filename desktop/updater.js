/* ============================================================
   SONORA — desktop/updater.js
   Atualização automática: manifesto remoto -> delta de arquivos
   com SHA-256 -> aplicação atômica -> relaunch. Config por amigo.
   ============================================================ */
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { app, ipcMain } = require("electron");

const ROOT = path.join(__dirname, "..");
const CONFIG = path.join(__dirname, "config.json");
const VERSION_FILE = path.join(__dirname, "version.json");

const PROTECTED = [
  "desktop/config.json",
  "browser.json",
  "desktop/package-lock.json",
  "collector.json",
  "openlog.txt",
  "desktop/wallpaper-original.json",
  "desktop/wallpaper-live.jpg",
];

let win = null;
let winGetter = null;
let checking = false;
let applying = false;
let state = {
  current: "1.0.0",
  url: "",
  lastCheck: 0,
  lastResult: null,
};

/* ---------- IO ---------- */
function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); }
  catch (e) { return fallback; }
}
function writeJson(file, obj) {
  try { fs.writeFileSync(file, JSON.stringify(obj, null, 2)); return true; }
  catch (e) { console.error("[update] write:", e.message); return false; }
}

function localVersion() {
  const v = readJson(VERSION_FILE, null);
  if (v && v.version) return String(v.version);
  const pkg = readJson(path.join(__dirname, "package.json"), {});
  return String(pkg.version || "1.0.0");
}

function loadConfig() {
  const cfg = readJson(CONFIG, {});
  const def = readJson(path.join(__dirname, "update-default.json"), {});
  state.current = localVersion();
  // prioridade: URL salva pelo usuário > URL padrão enviada no pacote
  state.url = String(cfg.updateUrl || def.manifestUrl || "");
  return cfg;
}
function saveConfig(patch) {
  const cfg = Object.assign(readJson(CONFIG, {}), patch || {});
  writeJson(CONFIG, cfg);
  return cfg;
}

function isProtected(rel) {
  const r = String(rel || "").replace(/\\/g, "/").replace(/^\/+/, "");
  return PROTECTED.indexOf(r) >= 0
    || r.indexOf("node_modules/") >= 0
    || r.indexOf("__pycache__") >= 0
    || /\.(sonora-tmp|tmp)$/i.test(r);
}

/* ---------- fetch ---------- */
function fetchBuffer(url, redirects) {
  redirects = typeof redirects === "number" ? redirects : 5;
  return new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(url); }
    catch (e) { return reject(new Error("URL inválida")); }
    const mod = parsed.protocol === "https:" ? https : http;
    // api.github.com exige User-Agent; Accept raw devolve o conteúdo do arquivo,
    // não o JSON base64 do endpoint de Contents. raw.githubusercontent fica em CDN.
    const isApi = parsed.hostname === "api.github.com";
    const headers = isApi
      ? { "user-agent": "sonora-updater", accept: "application/vnd.github.raw+json" }
      : { "user-agent": "sonora-updater" };
    const req = mod.get(parsed.href, { timeout: 20000, headers }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        if (redirects <= 0) return reject(new Error("many redirects"));
        const next = new URL(res.headers.location, parsed.href).href;
        return fetchBuffer(next, redirects - 1).then(resolve, reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error("HTTP " + res.statusCode));
      }
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve(Buffer.concat(chunks)));
      res.on("error", reject);
    });
    req.on("timeout", () => req.destroy(new Error("timeout")));
    req.on("error", reject);
  });
}

function sha(buf) { return crypto.createHash("sha256").update(buf).digest("hex"); }

function semver(v) {
  return String(v || "0").split(/[.\-+]/).slice(0, 3).map((n) => parseInt(n, 10) || 0);
}
function newer(remote, local) {
  const a = semver(remote), b = semver(local);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return false;
}

/* ---------- eventos para a UI ---------- */
function activeWindow() {
  if (typeof winGetter === "function") {
    try { return winGetter() || win; } catch (e) { return win; }
  }
  return win;
}

function emit(phase, message, extra) {
  const payload = Object.assign({ phase, message }, extra || {});
  const target = activeWindow();
  if (target && !target.isDestroyed()) target.webContents.send("update-status", payload);
  return payload;
}

/* ---------- checagem ---------- */
async function checkUpdates(url) {
  if (checking) return { error: "verificação em andamento" };
  checking = true;
  state.lastCheck = Date.now();
  try {
    const target = String(url || state.url || "").trim();
    if (!target) {
      const result = { error: "sem URL de atualização configurada", current: state.current };
      state.lastResult = result;
      emit("error", result.error);
      return result;
    }
    emit("checking", "verificando atualizações…");
    const buf = await fetchBuffer(target);
    let manifest;
    try { manifest = JSON.parse(buf.toString("utf8")); }
    catch (e) { throw new Error("manifesto inválido"); }
    if (!manifest || !manifest.version || !Array.isArray(manifest.files)) {
      throw new Error("manifesto sem version/files");
    }

    const result = {
      current: state.current,
      latest: String(manifest.version),
      available: newer(manifest.version, state.current),
      notes: String(manifest.notes || ""),
      files: manifest.files.length,
      force: manifest.force === true,
      manifest: manifest,
    };
    state.lastResult = result;
    emit(result.available ? "available" : "current",
      result.available ? "atualização disponível: " + result.latest : "você está na versão mais recente",
      { version: result.latest });
    return result;
  } catch (e) {
    const result = { error: String(e && e.message ? e.message : e), current: state.current };
    state.lastResult = result;
    emit("error", result.error);
    return result;
  } finally {
    checking = false;
  }
}

/* ---------- aplicação ---------- */
function ensureParent(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
}

async function applyUpdate(manifest) {
  if (applying) return { error: "atualização em andamento" };
  if (!manifest || !Array.isArray(manifest.files)) return { error: "manifesto inválido" };
  applying = true;
  const staging = path.join(os.tmpdir(), "sonora-update-" + Date.now());
  try {
    fs.mkdirSync(staging, { recursive: true });
    const list = manifest.files.filter((f) => f && f.path && !isProtected(f.path));
    emit("downloading", "baixando " + list.length + " arquivo(s)…", { total: list.length });

    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      const buf = await fetchBuffer(String(f.url || ""));
      if (f.sha256 && sha(buf) !== String(f.sha256).toLowerCase()) {
        throw new Error("hash divergente: " + f.path);
      }
      const dest = path.join(staging, f.path);
      ensureParent(dest);
      fs.writeFileSync(dest, buf);
      emit("progress", "baixado " + (i + 1) + "/" + list.length + " · " + f.path, {
        done: i + 1, total: list.length,
      });
    }

    emit("applying", "aplicando atualização…", { total: list.length });
    let applied = 0;
    for (let i = 0; i < list.length; i++) {
      const rel = list[i].path;
      const src = path.join(staging, rel);
      const dst = path.join(ROOT, rel);
      ensureParent(dst);
      try { fs.unlinkSync(dst); } catch (e) { /* não existia */ }
      fs.renameSync(src, dst);
      applied++;
    }

    if (manifest.version) writeJson(VERSION_FILE, { version: String(manifest.version) });
    state.current = String(manifest.version || state.current);
    state.lastResult = Object.assign({}, state.lastResult || {}, {
      applied: applied, version: state.current, available: false,
    });
    emit("done", "atualização aplicada — reiniciando…", { version: state.current });
    return { ok: true, applied: applied, version: state.current };
  } catch (e) {
    const msg = String(e && e.message ? e.message : e);
    emit("error", "falha: " + msg);
    return { error: msg };
  } finally {
    applying = false;
    try { fs.rmSync(staging, { recursive: true, force: true }); } catch (e) {}
  }
}

function scheduleRelaunch(delay) {
  setTimeout(() => {
    try { app.relaunch(); } catch (e) {}
    try { app.exit(0); } catch (e) {}
  }, typeof delay === "number" ? delay : 1200);
}

/* ---------- IPC ---------- */
function wire(getWindow) {
  winGetter = typeof getWindow === "function" ? getWindow : null;
  win = typeof getWindow === "object" ? getWindow : null;
  loadConfig();

  ipcMain.handle("get-update-state", () => {
    loadConfig();
    return {
      current: state.current,
      url: state.url,
      lastCheck: state.lastCheck,
      lastResult: publicResult(state.lastResult),
    };
  });

  ipcMain.handle("set-update-url", (e, url) => {
    saveConfig({ updateUrl: String(url || "").trim() });
    loadConfig();
    return { url: state.url, current: state.current };
  });

  ipcMain.handle("check-updates", async (e, url) => {
    const r = await checkUpdates(url);
    return publicResult(r);
  });

  ipcMain.handle("apply-update", async (e, manifest) => {
    const r = await applyUpdate(manifest);
    if (r.ok) scheduleRelaunch();
    return r;
  });
}

function publicResult(r) {
  if (!r) return null;
  return Object.assign({}, r);
}

function autoCheck(delay) {
  setTimeout(async () => {
    loadConfig();
    if (!state.url) return;
    const r = await checkUpdates(state.url);
    if (!publicResult(r).error && r.available && r.force) {
      emit("downloading", "atualização obrigatória — aplicando…");
      const applied = await applyUpdate(r.manifest);
      if (applied.ok) scheduleRelaunch();
    }
  }, typeof delay === "number" ? delay : 9000);
}

module.exports = { wire, autoCheck, emit, checkUpdates, applyUpdate, scheduleRelaunch };
