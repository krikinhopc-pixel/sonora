/* ============================================================
   SONORA — desktop/main.js
   App Electron + Discord Rich Presence.
   Sobe os backends Python, abre a UI e publica faixa + minuto no Discord.
   ============================================================ */
const { app, BrowserWindow, ipcMain, Menu } = require("electron");
const { spawn } = require("child_process");
const net = require("net");
const fs = require("fs");
const path = require("path");
const RPC = require("discord-rpc");
const updater = require("./updater");
const wallpaper = require("./wallpaper");

app.setName("SONORA");

const ROOT = path.join(__dirname, "..");
const CONFIG = path.join(__dirname, "config.json");
const ICON = path.join(ROOT, "icon.ico");
const URL_APP = "http://127.0.0.1:8787";

const children = [];
let win = null;
let rpc = null;
let rpcClientId = "";
let rpcReady = false;
let lastPayload = "";
let lastSentAt = 0;

/* ---------- config ---------- */
function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(CONFIG, "utf8"));
  } catch (e) {
    return { clientId: "" };
  }
}
function writeConfig(patch) {
  try {
    const cfg = Object.assign(readConfig(), patch || {});
    fs.writeFileSync(CONFIG, JSON.stringify(cfg, null, 2));
  } catch (e) {
    console.error("[sonora] config:", e.message);
  }
}

/* ---------- helpers ---------- */
function fmt(ms) {
  const s = Math.max(0, Math.floor((ms || 0) / 1000));
  return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0");
}
function formatId(id) { return String(id || "").trim(); }
function validId(id) { return /^\d{15,22}$/.test(id); }

function status(extra) {
  const s = Object.assign({
    connected: rpcReady,
    clientId: rpcClientId,
    configured: validId(rpcClientId),
  }, extra || {});
  if (win && !win.isDestroyed()) win.webContents.send("discord-status", s);
  return s;
}

/* ---------- Discord RPC ---------- */
function connectRpc(id) {
  rpcClientId = formatId(id);
  if (rpc) {
    try { rpc.destroy(); } catch (e) {}
    rpc = null;
  }
  rpcReady = false;
  status();

  if (!validId(rpcClientId)) {
    status({ error: "Client ID inválido (15–22 dígitos)" });
    return;
  }

  try {
    RPC.register(rpcClientId);
    rpc = new RPC.Client({ transport: "ipc" });

    rpc.on("ready", () => {
      rpcReady = true;
      lastPayload = "";
      lastSentAt = 0;
      console.log("[sonora] Discord RPC pronto:", rpcClientId);
      status();
      // republish last known track, if any
      if (lastTrack) publish(lastTrack, true);
    });
    rpc.on("disconnected", () => {
      rpcReady = false;
      status({ error: "Discord desconectado" });
    });

    rpc.login({ clientId: rpcClientId }).catch((e) => {
      rpcReady = false;
      status({ error: "Falha ao conectar: " + (e && e.message ? e.message : String(e)) });
    });
  } catch (e) {
    status({ error: "Falha ao iniciar RPC: " + e.message });
  }
}

let lastTrack = null;
function publish(p, force) {
  if (!p) return;
  lastTrack = p;
  if (!rpcReady || !rpc) return;

  const now = Date.now();
  const key = JSON.stringify([p.title, p.artist, p.album, p.art, p.playing, Math.floor((p.pos || 0) / 1000), Math.floor((p.dur || 0) / 1000)]);
  // Discord limita atualizações; 5s é seguro e cobre o minuto exibido no texto
  if (!force && key === lastPayload && now - lastSentAt < 5000) return;
  if (!force && now - lastSentAt < 4500) return;

  const playing = !!p.playing;
  const pos = Math.max(0, p.pos || 0);
  const dur = Math.max(0, p.dur || 0);
  const activity = {
    details: String(p.title || "SONORA").slice(0, 128),
    state: playing
      ? String(p.artist || "Artista desconhecido").slice(0, 110) + "  •  " + fmt(pos) + " / " + fmt(dur)
      : "Pausado  •  " + fmt(pos) + " / " + fmt(dur),
    instance: true,
  };

  if (playing && dur > 0) {
    activity.timestamps = {
      start: Date.now() - pos,
      end: Date.now() + Math.max(1000, dur - pos),
    };
  } else if (playing) {
    activity.timestamps = { start: Date.now() - pos };
  }

  if (p.art && /^https?:\/\//i.test(p.art)) {
    activity.largeImageKey = p.art.slice(0, 900);
    activity.largeImageText = String(p.album || p.artist || "SONORA").slice(0, 128);
  }

  try {
    rpc.setActivity(activity).then(() => {
      lastPayload = key;
      lastSentAt = Date.now();
      status();
    }).catch((e) => {
      console.error("[sonora] setActivity:", e && e.message ? e.message : e);
    });
  } catch (e) {
    console.error("[sonora] setActivity:", e.message);
  }
}

/* ---------- backends ---------- */
function portOpen(port, cb) {
  const s = net.createConnection({ host: "127.0.0.1", port });
  const done = (v) => { try { s.destroy(); } catch (e) {} cb(v); };
  s.setTimeout(700);
  s.once("connect", () => done(true));
  s.once("error", () => done(false));
  s.once("timeout", () => done(false));
}

function ensureBackends(done) {
  const jobs = [
    { port: 8787, script: "server.py" },
    { port: 8788, script: "ytmusic.py" },
  ];
  let remaining = jobs.length;
  jobs.forEach((j) => {
    portOpen(j.port, (open) => {
      if (!open) {
        try {
          const child = spawn("python", [j.script, String(j.port)], {
            cwd: ROOT,
            windowsHide: true,
            stdio: "ignore",
          });
          children.push(child);
        } catch (e) {
          console.error("[sonora] spawn", j.script, e.message);
        }
      }
      if (--remaining === 0) setTimeout(done, 900);
    });
  });
}

function loadApp(retries) {
  if (!win || win.isDestroyed()) return;
  win.loadURL(URL_APP).catch(() => {
    if (retries > 0) setTimeout(() => loadApp(retries - 1), 800);
  });
}

/* ---------- atalho na pasta ---------- */
function ensureShortcut() {
  const lnk = path.join(ROOT, "SONORA.lnk");
  const vbs = path.join(ROOT, "launch.vbs");
  const ico = path.join(ROOT, "icon.ico");
  if (!fs.existsSync(vbs)) return;
  const q = (s) => String(s).replace(/'/g, "''");
  const ps = [
    "$s=(New-Object -ComObject WScript.Shell).CreateShortcut('" + q(lnk) + "')",
    "$s.TargetPath='C:\\Windows\\System32\\wscript.exe'",
    "$s.Arguments='\"" + q(vbs) + "\"'",
    "$s.WorkingDirectory='" + q(ROOT) + "'",
    "$s.IconLocation='" + q(ico) + "'",
    "$s.Description='SONORA'",
    "$s.Save()",
  ].join("; ");
  try {
    require("child_process").execFile(
      "powershell",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", ps],
      { windowsHide: true },
      () => {}
    );
  } catch (e) { /* sem atalho, segue */ }
}

/* ---------- janela ---------- */
function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 940,
    minWidth: 1040,
    minHeight: 680,
    title: "SONORA",
    icon: ICON,
    backgroundColor: "#0a0b0f",
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  Menu.setApplicationMenu(null);
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => { win = null; });
  updater.wire(() => win);
  loadApp(12);
}

/* ---------- IPC ---------- */
ipcMain.handle("get-discord-config", () => {
  const cfg = readConfig();
  rpcClientId = formatId(cfg.clientId);
  return {
    clientId: rpcClientId,
    connected: rpcReady,
    configured: validId(rpcClientId),
  };
});

ipcMain.handle("set-discord-client-id", (e, id) => {
  writeConfig({ clientId: formatId(id) });
  connectRpc(id);
  return status();
});

ipcMain.on("discord-presence", (e, p) => publish(p, false));

/* ---------- papel de parede ---------- */
ipcMain.handle("get-wallpaper-state", () => wallpaper.getState());

ipcMain.handle("set-wallpaper", async (e, enabled) => {
  try {
    const st = await wallpaper.set(!!enabled);
    writeConfig({ wallpaper: !!enabled });
    return st;
  } catch (err) {
    writeConfig({ wallpaper: false });
    return Object.assign(wallpaper.getState(), { error: err.message });
  }
});

ipcMain.handle("restore-wallpaper", async () => {
  try {
    const st = await wallpaper.disable();
    writeConfig({ wallpaper: false });
    return st;
  } catch (err) {
    return Object.assign(wallpaper.getState(), { error: err.message });
  }
});

/* ---------- ciclo de vida ---------- */
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });

  app.whenReady().then(() => {
    ensureShortcut();
    ensureBackends(() => {
      createWindow();
      connectRpc(readConfig().clientId);
      if (readConfig().wallpaper !== false) {
        wallpaper.enable().catch((e) => console.error("[sonora] wallpaper:", e.message));
      }
      updater.autoCheck(9000);
    });
  });

  app.on("before-quit", () => {
    children.forEach((c) => { try { c.kill(); } catch (e) {} });
    if (rpc) { try { rpc.destroy(); } catch (e) {} }
    try { wallpaper.restoreOnQuit(); } catch (e) {}
  });

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
