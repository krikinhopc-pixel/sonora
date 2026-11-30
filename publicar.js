#!/usr/bin/env node
/* ============================================================
   SONORA — publicar.js
   Publica a versão atual em github.com/krikinhopc-pixel/sonora
   usando só a API do GitHub. Não precisa de git nem de gh.

   Uso:
     node publicar.js --token ghp_xxx
     node publicar.js                (lê %USERPROFILE%\.sonora-gh-token)
     node publicar.js --dry-run      (gera update.json, não envia)

   Token: GitHub → Settings → Developer settings → Personal access
   tokens → Tokens (classic) → Generate new token → marque "repo".
   O token fica em %USERPROFILE%\.sonora-gh-token, NUNCA no ZIP.
   ============================================================ */
"use strict";

const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");
const https = require("https");

const ROOT = __dirname;
const OWNER = "krikinhopc-pixel";
const REPO = "sonora";
const BRANCH = "main";
const API = "api.github.com";
// API de Contents em vez de raw.githubusercontent: o raw fica preso no CDN do GitHub
// por minutos depois de cada push; a API devolve o arquivo atual na hora.
const RAW = `https://api.github.com/repos/${OWNER}/${REPO}/contents/`;
const contentUrl = (rel) =>
  RAW + rel.split("/").map(encodeURIComponent).join("/") + `?ref=${BRANCH}`;

/* arquivos que o updater baixa (os mesmos do make_update_manifest.py) */
const FILES = [
  "index.html",
  "css/style.css",
  "js/store.js",
  "js/search.js",
  "js/engine.js",
  "js/app.js",
  "server.py",
  "ytmusic.py",
  "reembalar_zip.ps1",
  "REEMBALAR_ZIP.bat",
  "launch.vbs",
  "start.bat",
  "start-desktop.bat",
  "README.md",
  "PARA_AMIGOS.txt",
  "COMO_ATUALIZAR.md",
  "desktop/main.js",
  "desktop/preload.js",
  "desktop/updater.js",
  "desktop/wallpaper.js",
  "desktop/version.json",
  "desktop/update-default.json",
  "desktop/package.json",
  "assets/wallpaper.jpg",
  "make_icon.py",
  "make_wallpaper.py",
  "collector.py",
  "build_source_bundle.py",
  "make_update_manifest.py",
  "publicar.js",
  "publicar.ps1",
];

const PROTECTED = new Set([
  "desktop/config.json",
  "browser.json",
  "desktop/package-lock.json",
  "collector.json",
  "openlog.txt",
  "desktop/wallpaper-original.json",
  "desktop/wallpaper-live.jpg",
]);

/* ---------- args ---------- */
function arg(name, fallback) {
  const i = process.argv.indexOf("--" + name);
  if (i === -1) return fallback;
  const v = process.argv[i + 1];
  return v && !v.startsWith("--") ? v : true;
}
const DRY = arg("dry-run", false) === true;
const TOKEN_ARG = arg("token", "") || process.env.GITHUB_TOKEN || "";

function tokenFromFile() {
  const p = path.join(os.homedir(), ".sonora-gh-token");
  try { return fs.readFileSync(p, "utf8").trim(); } catch (e) { return ""; }
}

/* ---------- http ---------- */
function req(method, urlPath, body, token) {
  return new Promise((resolve, reject) => {
    const data = body ? Buffer.from(JSON.stringify(body)) : null;
    const headers = {
      "user-agent": "sonora-publisher",
      accept: "application/vnd.github+json",
    };
    if (token) headers.authorization = "Bearer " + token;
    if (data) {
      headers["content-type"] = "application/json";
      headers["content-length"] = data.length;
    }
    const r = https.request({ host: API, path: urlPath, method, headers, timeout: 30000 }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let json = null;
        try { json = JSON.parse(text); } catch (e) {}
        resolve({ status: res.statusCode, json, text });
      });
    });
    r.on("timeout", () => r.destroy(new Error("timeout na API do GitHub")));
    r.on("error", reject);
    if (data) r.write(data);
    r.end();
  });
}

function getRaw(urlPath) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlPath);
    https.get(u, {
      timeout: 20000,
      headers: { "user-agent": "sonora-publisher", accept: "application/vnd.github.raw+json" },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString("utf8") }));
    }).on("error", reject);
  });
}

const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");

/* ---------- manifesto ---------- */
function version() {
  try {
    return String(JSON.parse(fs.readFileSync(path.join(ROOT, "desktop", "version.json"), "utf8")).version);
  } catch (e) { return "1.0.0"; }
}

function buildManifest() {
  const ver = version();
  const files = [];
  for (const rel of FILES) {
    if (PROTECTED.has(rel)) continue;
    const abs = path.join(ROOT, rel.split("/").join(path.sep));
    if (!fs.existsSync(abs)) continue;
    const raw = fs.readFileSync(abs);
    files.push({ path: rel, url: contentUrl(rel), sha256: sha256(raw) });
  }
  const manifest = {
    version: ver,
    notes: "Atualização automática SONORA",
    force: false,
    files,
  };
  fs.writeFileSync(path.join(ROOT, "update.json"), JSON.stringify(manifest, null, 2) + "\n", "utf8");
  return manifest;
}

/* ---------- upload ---------- */
async function ensureRepo(token) {
  const check = await req("GET", `/repos/${OWNER}/${REPO}`, null, token);
  if (check.status === 200) return "existente";
  if (check.status !== 404) throw new Error(`GET repo → ${check.status} ${check.json && check.json.message}`);
  const created = await req("POST", "/user/repos", {
    name: REPO,
    private: false,
    auto_init: true,
  }, token);
  if (created.status !== 201 && created.status !== 200) {
    throw new Error(`criar repo → ${created.status} ${created.json && created.json.message}`);
  }
  return "criado";
}

async function putFile(token, rel, raw, message) {
  const apiPath = `/repos/${OWNER}/${REPO}/contents/${rel.split("/").map(encodeURIComponent).join("/")}`;
  const content = raw.toString("base64");

  for (let attempt = 0; attempt < 2; attempt++) {
    const cur = await req("GET", `${apiPath}?ref=${BRANCH}`, null, token);
    const sha = cur.status === 200 && cur.json ? cur.json.sha : undefined;
    const body = { message, content, branch: BRANCH };
    if (sha) body.sha = sha;
    const up = await req("PUT", apiPath, body, token);
    if (up.status === 200 || up.status === 201) return { ok: true, created: up.status === 201 };
    if (up.status === 409 || up.status === 422) continue; // sha mudou, refaz
    throw new Error(`${rel} → ${up.status} ${up.json && up.json.message}`);
  }
  throw new Error(`${rel} → conflito persistente`);
}

/* ---------- run ---------- */
(async () => {
  const manifest = buildManifest();
  console.log("versao   :", manifest.version);
  console.log("arquivos :", manifest.files.length);
  console.log("base     :", RAW);
  console.log("update   :", path.join(ROOT, "update.json"));

  if (DRY) {
    console.log("\n--dry-run: manifesto gerado, nada enviado.");
    return;
  }

  const token = TOKEN_ARG || tokenFromFile();
  if (!token) {
    console.error("\nFalta o token. Crie em https://github.com/settings/tokens (escopo 'repo')");
    console.error("e rode:  node publicar.js --token SEU_TOKEN");
    console.error("ou salve o token em:", path.join(os.homedir(), ".sonora-gh-token"));
    process.exit(1);
  }

  const who = await req("GET", "/user", null, token);
  if (who.status !== 200) {
    console.error(`Token invalido (${who.status}). Gere outro em https://github.com/settings/tokens`);
    process.exit(1);
  }
  console.log("conta    :", who.json.login);
  if (who.json.login.toLowerCase() !== OWNER.toLowerCase()) {
    console.log(`aviso    : token pertence a ${who.json.login}; o push vai para ${OWNER}/${REPO} (precisa ser dono ou ter acesso)`);
  }

  const state = await ensureRepo(token);
  console.log("repo     :", `${OWNER}/${REPO} (${state})`);

  const message = `SONORA ${manifest.version}`;
  const payload = FILES
    .filter((f) => !PROTECTED.has(f) && fs.existsSync(path.join(ROOT, f.split("/").join(path.sep))))
    .map((f) => ({ rel: f, raw: fs.readFileSync(path.join(ROOT, f.split("/").join(path.sep))) }));
  payload.push({ rel: "update.json", raw: fs.readFileSync(path.join(ROOT, "update.json")) });

  let done = 0;
  for (const item of payload) {
    const r = await putFile(token, item.rel, item.raw, message);
    done++;
    console.log(`  [${done}/${payload.length}] ${r.created ? "novo " : "atual"} ${item.rel}`);
  }

  console.log("\nverificando o raw…");
  for (let i = 0; i < 24; i++) {
    const probe = await getRaw(contentUrl("update.json") + "&nocache=" + Date.now());
    if (probe.status === 200) {
      try {
        const m = JSON.parse(probe.body);
        if (String(m.version) === String(manifest.version)) {
          console.log("OK - manifesto publicado:", contentUrl("update.json"));
          console.log("versao remota           :", m.version);
          console.log("arquivos no manifesto   :", m.files.length);
          return;
        }
        console.log(`raw ainda em ${m.version}, esperando ${manifest.version}…`);
      } catch (e) {
        console.log("raw respondeu, mas ainda não é o JSON novo; aguardando cache…");
      }
    }
    await new Promise((r) => setTimeout(r, 5000));
  }
  console.log("Publicado. Confira:", contentUrl("update.json"));
})().catch((e) => {
  console.error("\nfalhou:", e.message);
  process.exit(1);
});
