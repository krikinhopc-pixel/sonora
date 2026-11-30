/* ============================================================
   SONORA — app.js
   Interface, roteamento de views, reprodução e ligação dos módulos.
   Depende de: store.js, search.js, engine.js (já carregados).
   ============================================================ */
(function () {
  "use strict";

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));

  /* ---------- refs ---------- */
  const audio = $("#audio");
  const views = {
    home: $("#view-home"),
    ytmusic: $("#view-ytmusic"),
    search: $("#view-search"),
    library: $("#view-library"),
    local: $("#view-local"),
    detail: $("#view-detail"),
  };

  /* ---------- estado de UI ---------- */
  const ui = {
    view: "home",
    searchKind: "song",
    ytmTab: "explore",
    libraryTab: "liked",
    detail: null, // { type, data }
    artistView: null,
    lastTerm: "",
    lastResults: [],
    editPlaylistId: null,
    addTracks: [],
    contextPlaylistId: null,
    paletteIndex: 0,
    paletteItems: [],
  };

  // faixas locais ficam só em memória (blob URLs morrem no reload)
  let localTracks = [];

  // QOL — estado transitório (não persistido)
  let sleepTimer = null;
  let sleepEndsAt = 0;
  let dragDepth = 0;
  let lastPositionWrite = 0;
  let resumeTarget = null;

  // Registry de faixas: o HTML não carrega JSON dentro de atributos.
  // Antes, um titulo com aspas (') quebrava data-track e o clique morria.
  const trackRegistry = new Map();
  let trackSeq = 0;
  function regTrack(t) {
    const key = "tk" + (++trackSeq);
    trackRegistry.set(key, t);
    return key;
  }

  /* ---------- utils ---------- */
  function playUrl(t) {
    if (!t) return "";
    return t.url || t.stream || t.preview || "";
  }

  function fmtTime(sec) {
    if (!sec || !isFinite(sec)) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return m + ":" + (s < 10 ? "0" : "") + s;
  }
  function fmtMs(ms) { return fmtTime((ms || 0) / 1000); }

  let toastTimer = null;
  function toast(msg) {
    if (Store.state.toasts === false) return;
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2200);
  }

  /* ---------- Discord Rich Presence (desktop) ---------- */
  let lastPresenceAt = 0;
  function presencePayload() {
    const t = Store.currentTrack();
    if (!t) return { title: "", artist: "", album: "", art: "", pos: 0, dur: 0, playing: false };
    const st = Store.state;
    return {
      title: t.title,
      artist: t.artist,
      album: t.album || "",
      art: st.discordShowArt === false ? "" : (t.art || ""),
      pos: st.discordShowTime === false ? 0 : Engine.currentTime * 1000,
      dur: (Engine.duration || t.dur || 0),
      playing: Engine.isPlaying(),
      showTime: st.discordShowTime !== false,
      onlyPlaying: !!st.discordOnlyPlaying,
    };
  }
  function pushPresence(force) {
    if (!window.sonora || !window.sonora.desktop) return;
    const now = Date.now();
    if (!force && now - lastPresenceAt < 1000) return;
    lastPresenceAt = now;
    try { window.sonora.sendPresence(presencePayload()); } catch (e) { /* desktop offline */ }
  }

  function renderDiscordStatus(s) {
    let text;
    if (s.error) text = "× " + s.error;
    else if (s.connected) text = "● conectado ao Discord · " + s.clientId;
    else if (s.configured) text = "○ ID salvo · aguardando o Discord desktop…";
    else text = "○ não configurado — cole o Application ID";
    [$("#discord-status"), $("#set-discord-status")].forEach((el) => {
      if (!el) return;
      el.classList.toggle("err", !!s.error);
      el.textContent = text;
    });
    const a = $("#discord-id"), b = $("#set-discord-id");
    if (a && s.clientId && !a.value) a.value = s.clientId;
    if (b && s.clientId && !b.value) b.value = s.clientId;
  }

  async function connectDiscord(id) {
    if (!/^\d{15,22}$/.test(id)) { toast("Application ID inválido"); return null; }
    toast("Conectando ao Discord…");
    try {
      const s = await window.sonora.setDiscordClientId(id);
      renderDiscordStatus(s);
      toast(s.error ? s.error : "Discord conectado");
      return s;
    } catch (e) { toast("Falha: " + e.message); return null; }
  }

  function wireDiscordUI() {
    if (!window.sonora || !window.sonora.desktop) return;
    $("#btn-discord").classList.remove("hidden");

    const modal = $("#discord-modal");
    const input = $("#discord-id");
    const open = () => { modal.classList.remove("hidden"); input.focus(); };
    const close = () => modal.classList.add("hidden");

    $("#btn-discord").addEventListener("click", open);
    $("#btn-discord-close").addEventListener("click", close);
    modal.addEventListener("click", (e) => { if (e.target === modal) close(); });

    window.sonora.getDiscordConfig().then((cfg) => {
      input.value = cfg.clientId || "";
      renderDiscordStatus(cfg);
    }).catch(() => {});
    window.sonora.onDiscordStatus(renderDiscordStatus);

    $("#btn-discord-save").addEventListener("click", () => connectDiscord(input.value.trim()));

    $("#btn-discord-copy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText(location.origin + "/icon.png");
        toast("Link do ícone copiado");
      } catch (e) { toast("Não foi possível copiar"); }
    });
  }

  const GENRES = [
    { name: "Pop", q: "pop hits", c: "linear-gradient(135deg,#ff5c7a,#ff9a5c)" },
    { name: "Hip-Hop", q: "hip hop", c: "linear-gradient(135deg,#7c5cff,#b45cff)" },
    { name: "Rock", q: "rock classics", c: "linear-gradient(135deg,#e2584a,#8a1f1f)" },
    { name: "Eletrônico", q: "electronic dance", c: "linear-gradient(135deg,#31e0b8,#1f8a9c)" },
    { name: "Metal", q: "metal", c: "linear-gradient(135deg,#4a5568,#1a1d24)" },
    { name: "Jazz", q: "jazz standards", c: "linear-gradient(135deg,#d9a441,#8a5a1f)" },
    { name: "Clássica", q: "classical piano", c: "linear-gradient(135deg,#8b93ad,#3a4152)" },
    { name: "Lo-fi", q: "lofi chill", c: "linear-gradient(135deg,#6c8bff,#3a4a9c)" },
    { name: "Samba", q: "samba brasil", c: "linear-gradient(135deg,#31c06a,#1f8a4a)" },
    { name: "MPB", q: "mpb brasileira", c: "linear-gradient(135deg,#ffb347,#c46a1f)" },
    { name: "Funk", q: "funk carioca", c: "linear-gradient(135deg,#ff5cb8,#8a1f6a)" },
    { name: "Blues", q: "blues", c: "linear-gradient(135deg,#4a7cff,#1f3a8a)" },
    { name: "Reggae", q: "reggae", c: "linear-gradient(135deg,#3ecf5c,#c4b41f)" },
    { name: "Country", q: "country", c: "linear-gradient(135deg,#c4903e,#6a451f)" },
    { name: "R&B", q: "rnb soul", c: "linear-gradient(135deg,#b45cff,#5c1f8a)" },
    { name: "Sertanejo", q: "sertanejo", c: "linear-gradient(135deg,#e2a04a,#8a5a1f)" },
  ];

  /* ============================================================
     SIDEBAR
     ============================================================ */
  function renderPlaylists() {
    const ul = $("#playlist-list");
    const pls = Store.state.playlists;
    if (!pls.length) {
      ul.innerHTML = `<li style="cursor:default;opacity:.6">Nenhuma playlist ainda</li>`;
      return;
    }
    ul.innerHTML = pls.map((p) => `
      <li data-playlist="${p.id}" title="${esc(p.name)}">
        <svg viewBox="0 0 24 24" style="width:16px;height:16px;flex:none"><path d="M4 6h12M4 12h12M4 18h8"/><circle cx="18" cy="16" r="3"/><path d="M21 16V8"/></svg>
        <span style="overflow:hidden;text-overflow:ellipsis">${esc(p.name)}</span>
        <span class="pl-count">${p.tracks.length}</span>
        <span class="pl-tools" data-plmenu="${p.id}">⋯</span>
      </li>`).join("");
  }

  function renderQueue() {
    const ul = $("#queue-list");
    const st = Store.state;
    if (!st.queue.length) {
      ul.innerHTML = `<li style="cursor:default;opacity:.6">Fila vazia</li>`;
      return;
    }
    ul.innerHTML = st.queue.map((t, i) => `
      <li data-qidx="${i}" class="${i === st.queueIndex ? "playing" : ""}" title="${esc(t.title)}">
        <span class="q-idx">${i === st.queueIndex ? "▶" : i + 1}</span>
        <span class="q-name">${esc(t.title)}</span>
      </li>`).join("");
  }

  /* ============================================================
     RENDER DE CARDS / TABELAS
     ============================================================ */
  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function card(track) {
    return `
      <div class="card" data-tid="${regTrack(track)}">
        <div class="card-art">
          ${track.art ? `<img src="${esc(track.art)}" loading="lazy" alt="">` : `<span style="font-size:34px;color:var(--muted)">♪</span>`}
          <div class="card-play"><svg viewBox="0 0 24 24"><path d="M7 4v16l13-8z"/></svg></div>
        </div>
        <div class="card-title">${esc(track.title)}</div>
        <div class="card-sub">${esc(track.artist)}</div>
      </div>`;
  }

  function trackRows(tracks, opts) {
    opts = opts || {};
    if (!tracks.length) return `<div class="empty-hint">${opts.empty || "Nada aqui."}</div>`;
    const cur = Store.currentTrack();
    const upcoming = Store.state.queue[Store.state.queueIndex + 1];
    const rows = tracks.map((t, i) => {
      const playing = cur && cur.id === t.id;
      const isNext = !!Store.state.playnext && !!upcoming && upcoming.id === t.id && !playing;
      const actions = opts.playlistId
        ? `<button class="tr-add" data-move="up" data-idx="${i}" title="Mover acima" ${i === 0 ? "disabled" : ""}>↑</button>
           <button class="tr-add" data-move="down" data-idx="${i}" title="Mover abaixo" ${i === tracks.length - 1 ? "disabled" : ""}>↓</button>
           <button class="tr-add danger" data-remove="${esc(t.id)}" title="Remover da playlist">−</button>`
        : `<button class="tr-add" data-addpl="${esc(t.id)}" title="Adicionar à playlist">＋</button>`;
      return `
      <tr data-tid="${regTrack(t)}" data-idx="${i}" class="${playing ? "playing" : ""}">
        <td class="tr-idx">${playing ? "▶" : i + 1}</td>
        <td class="tr-cover">${t.art ? `<img src="${esc(t.art)}" loading="lazy" alt="">` : `<div class="tr-cover-ph">♪</div>`}</td>
        <td><div class="tr-title">${esc(t.title)}${isNext ? `<span class="tr-next">a seguir</span>` : ""}</div><div class="tr-artist">${esc(t.artist)}</div></td>
        <td class="tr-dur">${t.dur ? fmtMs(t.dur) : (t.source === "local" ? "local" : "—")}</td>
        <td class="tr-act">${actions}</td>
      </tr>`;
    }).join("");

    return `
      <table class="track-table ${opts.playlistId ? "pl-table" : ""}">
        <thead><tr><th>#</th><th>Título</th><th>Artista</th><th style="text-align:right">Dur.</th><th></th></tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
  }

  /* ============================================================
     VIEWS
     ============================================================ */
  function showView(name) {
    ui.view = name;
    Object.entries(views).forEach(([k, node]) => node.classList.toggle("hidden", k !== name));
    $$(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === name));
    $("#views").scrollTop = 0;
  }

  function renderHome() {
    // gêneros
    $("#genre-grid").innerHTML = GENRES.map((g) => `
      <div class="genre-card" data-genre="${esc(g.q)}" data-name="${esc(g.name)}" style="background:${g.c}">
        <span>${esc(g.name)}</span>
      </div>`).join("");

    // recentes
    const recent = Store.state.recent;
    const rg = $("#recent-grid");
    if (recent.length) {
      rg.classList.remove("empty-hint");
      rg.innerHTML = recent.slice(0, 12).map(card).join("");
    } else {
      rg.classList.add("empty-hint");
      rg.innerHTML = "Nada ainda. Busque algo e dê play.";
    }

    // hora
    const h = new Date().getHours();
    $("#greeting-time").textContent = h < 12 ? "· bom dia" : h < 18 ? "· boa tarde" : "· boa noite";

    const today = new Date().toDateString();
    const played = (Store.state.playLog || []).filter((ts) => new Date(ts).toDateString() === today).length;
    $("#home-stat").textContent = played + (played === 1 ? " faixa hoje" : " faixas hoje");

    // destaques (uma busca leve)
    const fg = $("#featured-grid");
    if (!fg.dataset.loaded) {
      fg.innerHTML = `<div class="empty-hint">Carregando destaques…</div>`;
      Search.query("top hits", "song", 12).then((list) => {
        fg.dataset.loaded = "1";
        fg.innerHTML = list.length ? list.map(card).join("") : `<div class="empty-hint">Sem conexão com o catálogo.</div>`;
      }).catch(() => {
        fg.innerHTML = `<div class="empty-hint">Não foi possível carregar os destaques.</div>`;
      });
    }
  }

  /* ---------- YouTube Music ---------- */
  function ytmAccountUI() {
    const pill = $("#ytm-account-pill");
    if (!Search.ytm) {
      pill.textContent = "backend offline";
      $("#btn-ytm-login").classList.add("hidden");
      $("#btn-ytm-logout").classList.add("hidden");
      return;
    }
    pill.textContent = Search.account ? "● conectado" : "○ visitante";
    $("#btn-ytm-login").classList.toggle("hidden", Search.account);
    $("#btn-ytm-logout").classList.toggle("hidden", !Search.account);
    $("#ytm-sub").textContent = Search.account
      ? "Conta conectada: biblioteca, curtidas, histórico e playlists do seu YouTube Music."
      : "Busca global: qualquer faixa pública, completa, sem login. Entre na conta para ver sua biblioteca.";
  }

  async function renderYtm() {
    const body = $("#ytm-body");
    ytmAccountUI();
    body.innerHTML = `<div class="empty-hint">Carregando…</div>`;
    try {
      const tab = ui.ytmTab;
      if (tab === "explore") {
        const j = await Search.ytmHome();
        const sections = j.sections || {};
        const keys = Object.keys(sections).filter((k) => (sections[k] || []).length);
        if (!keys.length) { body.innerHTML = `<div class="empty-hint">Nada carregado do YouTube Music.</div>`; return; }
        body.innerHTML = keys.map((k) => `
          <div style="margin-bottom:8px">
            <h2 class="section-title" style="text-transform:capitalize">${esc(k)}</h2>
            <div class="card-grid">${sections[k].slice(0, 12).map(card).join("")}</div>
          </div>`).join("");
      } else if (tab === "charts") {
        const j = await Search.ytmCharts(Store.state.chartCountry || "BR");
        body.innerHTML = trackRows(j.tracks || [], { empty: "Paradas indisponíveis." });
      } else if (tab === "playlists") {
        if (!Search.account) { body.innerHTML = `<div class="empty-hint">Entre na conta para ver suas playlists.</div>`; return; }
        const j = await Search.ytmPlaylists();
        const pls = j.playlists || [];
        body.innerHTML = pls.length
          ? `<div class="card-grid">${pls.map((p) => `
              <div class="card" data-ytmplaylist="${esc(p.id)}">
                <div class="card-art">${p.art ? `<img src="${esc(p.art)}" loading="lazy">` : `<span style="font-size:32px;color:var(--muted)">♫</span>`}</div>
                <div class="card-title">${esc(p.name)}</div>
                <div class="card-sub">${p.count} faixa(s)</div>
              </div>`).join("")}</div>`
          : `<div class="empty-hint">Nenhuma playlist na conta.</div>`;
      } else {
        if (!Search.account) { body.innerHTML = `<div class="empty-hint">Entre na conta para ver ${esc(tab)}.</div>`; return; }
        const j = tab === "songs" ? await Search.ytmSongs()
                : tab === "liked" ? await Search.ytmLiked()
                : await Search.ytmHistory();
        body.innerHTML = trackRows(j.tracks || [], { empty: "Nada aqui ainda." });
      }
    } catch (e) {
      body.innerHTML = `<div class="empty-hint">Erro: ${esc(e.message)}</div>`;
    }
  }

  async function renderSearch(term) {
    const wrap = $("#search-results");
    wrap.innerHTML = `<div class="empty-hint">Buscando “${esc(term)}”…</div>`;
    try {
      const results = await Search.query(term, ui.searchKind, Number(Store.state.resultLimit) || 30);
      ui.lastTerm = term;
      ui.lastResults = results;
      if (!results.length) { wrap.innerHTML = `<div class="empty-hint">Nada encontrado para “${esc(term)}”.</div>`; return; }
      if (Search.ytm && ui.searchKind === "artist") {
        wrap.innerHTML = `<div class="card-grid">${results.map((a) => `
          <div class="card" data-artist="${esc(a.id)}" data-name="${esc(a.name)}" data-ytd="1">
            <div class="card-art" style="border-radius:50%">${a.art ? `<img src="${esc(a.art)}" loading="lazy">` : `<span style="font-size:30px;color:var(--muted)">${esc((a.name || "?")[0])}</span>`}</div>
            <div class="card-title">${esc(a.name)}</div>
            <div class="card-sub">${esc(a.subscribers || "Artista")}</div>
          </div>`).join("")}</div>`;
      } else if (Search.ytm && ui.searchKind === "album") {
        wrap.innerHTML = `<div class="card-grid">${results.map((a) => `
          <div class="card" data-album="${esc(a.id)}" data-ytd="1">
            <div class="card-art">${a.art ? `<img src="${esc(a.art)}" loading="lazy">` : "♪"}</div>
            <div class="card-title">${esc(a.title)}</div>
            <div class="card-sub">${esc(a.artist)} · ${esc(a.year)}</div>
          </div>`).join("")}</div>`;
      } else if (Search.ytm || Search.backend || ui.searchKind === "song") {
        wrap.innerHTML = trackRows(results, { empty: "Nada encontrado." });
      } else if (ui.searchKind === "artist") {
        wrap.innerHTML = `<div class="card-grid">${results.map((a) => `
          <div class="card" data-artist="${esc(a.id)}" data-name="${esc(a.name)}">
            <div class="card-art" style="border-radius:50%"><span style="font-size:30px;color:var(--muted)">${esc(a.name[0] || "?")}</span></div>
            <div class="card-title">${esc(a.name)}</div>
            <div class="card-sub">${esc(a.genre)}</div>
          </div>`).join("")}</div>`;
      } else {
        wrap.innerHTML = `<div class="card-grid">${results.map((a) => `
          <div class="card" data-album="${esc(a.id)}">
            <div class="card-art">${a.art ? `<img src="${esc(a.art)}" loading="lazy">` : "♪"}</div>
            <div class="card-title">${esc(a.title)}</div>
            <div class="card-sub">${esc(a.artist)} · ${esc(a.year)}</div>
          </div>`).join("")}</div>`;
      }
    } catch (e) {
      wrap.innerHTML = `<div class="empty-hint">Erro ao buscar: ${esc(e.message)}. Verifique sua conexão.</div>`;
    }
  }

  function renderLibrary() {
    const body = $("#library-body");
    const st = Store.state;
    if (ui.libraryTab === "liked") {
      body.innerHTML = trackRows(st.liked, { empty: "Nenhuma música curtida ainda. Toque o ♥ no player." });
    } else if (ui.libraryTab === "recent") {
      body.innerHTML = trackRows(st.recent, { empty: "Nada recente ainda." });
    } else {
      body.innerHTML = trackRows(localTracks, { empty: "Nenhum arquivo local carregado." });
    }
  }

  function renderLocal() {
    const body = $("#local-body");
    body.innerHTML = trackRows(localTracks, { empty: "Solte arquivos acima para tocar do seu disco." });
  }

  function viewsNumber(v) {
    const s = String(v || "").toLowerCase();
    const m = s.match(/([\d.,]+)\s*(mil|mi|m|k|bi|bilh)?/);
    if (!m) return 0;
    let n = parseFloat(m[1].replace(/\./g, "").replace(",", "."));
    if (isNaN(n)) return 0;
    const suf = m[2] || "";
    if (suf === "mil" || suf === "k") n *= 1e3;
    else if (suf === "mi" || suf === "m") n *= 1e6;
    else if (suf === "bi" || suf === "bilh") n *= 1e9;
    return n;
  }

  function sortTracks(list, mode) {
    const arr = list.slice();
    if (mode === "views") arr.sort((a, b) => viewsNumber(b.views) - viewsNumber(a.views));
    else if (mode === "year") arr.sort((a, b) => (parseInt(b.year, 10) || 0) - (parseInt(a.year, 10) || 0));
    else if (mode === "az") arr.sort((a, b) => String(a.title).localeCompare(String(b.title), "pt-BR"));
    return arr;
  }

  function artistTracksHTML(av) {
    if (av.tab === "albums" || av.tab === "singles") {
      const cards = av.tab === "albums" ? av.albums : av.singles;
      if (!cards.length) return `<div class="empty-hint">Nada aqui.</div>`;
      return `<div class="card-grid">${cards.map((a) => `
        <div class="card" data-album="${esc(a.id)}" data-ytd="1">
          <div class="card-art">${a.art ? `<img src="${esc(a.art)}" loading="lazy">` : "♪"}</div>
          <div class="card-title">${esc(a.title)}</div>
          <div class="card-sub">${esc(a.year || a.kind || "")}</div>
        </div>`).join("")}</div>`;
    }
    let list;
    if (av.tab === "all") list = av.all || [];
    else if (av.tab === "videos") list = av.videos || [];
    else list = av.songs || [];
    if (av.tab === "all" && !av.all) return `<div class="empty-hint">Carregando catálogo completo…</div>`;
    return `<div class="track-table-wrap">${trackRows(sortTracks(list, av.sort), { empty: "Nada encontrado." })}</div>`;
  }

  function renderArtistView() {
    const av = ui.artistView;
    if (!av) return;
    const info = av.info || {};
    const tabs = [
      ["popular", "Populares"],
      ["all", "Todas as músicas"],
      ["albums", "Álbuns"],
      ["singles", "Singles"],
      ["videos", "Vídeos"],
    ];
    const showSort = av.tab === "popular" || av.tab === "all" || av.tab === "videos";
    const body = $("#detail-body");
    body.innerHTML = `
      <div class="artist-hero">
        <div class="artist-photo">${info.art ? `<img src="${esc(info.art)}" alt="">` : "♪"}</div>
        <div class="artist-meta">
          <div class="muted" style="font-size:11px;letter-spacing:.16em;text-transform:uppercase">Artista</div>
          <div class="view-title" style="margin:6px 0 8px">${esc(info.name || "Artista")}</div>
          <div class="muted">${esc(info.subscribers || info.monthlyListeners || "")}</div>
          ${info.description ? `<p class="artist-bio">${esc(info.description)}</p>` : ""}
        </div>
      </div>
      <div class="artist-toolbar">
        <div class="tabs artist-tabs">${tabs.map(([k, label]) =>
          `<button class="tab${av.tab === k ? " active" : ""}" data-artist-tab="${k}">${label}</button>`).join("")}</div>
        ${showSort ? `<select id="artist-sort" class="artist-sort">
          <option value="views"${av.sort === "views" ? " selected" : ""}>Mais ouvidos</option>
          <option value="year"${av.sort === "year" ? " selected" : ""}>Mais recentes</option>
          <option value="az"${av.sort === "az" ? " selected" : ""}>A–Z</option>
        </select>` : ""}
      </div>
      ${artistTracksHTML(av)}`;
  }

  async function openDetail(type, data) {
    ui.detail = { type: type, data: data };
    showView("detail");
    const body = $("#detail-body");
    body.innerHTML = `<div class="empty-hint">Carregando…</div>`;

    try {
      let tracks = [];
      let header = "";

      if (Search.ytm && data.ytd) {
        if (type === "playlist") {
          const j = await Search.ytmPlaylist(data.id);
          tracks = j.tracks || [];
          header = `<div class="view-title" style="margin-bottom:6px">${esc(data.name || "Playlist")}</div>
            <div class="muted" style="margin-bottom:22px">${tracks.length} faixa(s) · YouTube Music</div>`;
        } else if (type === "album") {
          const j = await Search.ytmAlbum(data.id);
          tracks = j.tracks || [];
          header = `<div class="view-title" style="margin-bottom:22px">${esc(data.title || "Álbum")}</div>`;
        } else if (type === "artist") {
          const j = await Search.ytmArtist(data.id);
          ui.artistView = {
            info: j.info || {},
            songs: j.songs || [],
            albums: j.albums || [],
            singles: j.singles || [],
            videos: j.videos || [],
            all: null,
            tab: "popular",
            sort: "views",
          };
          renderArtistView();
          const aid = data.id;
          Search.ytmArtistAll(aid)
            .then((j) => {
              const av = ui.artistView;
              if (!av || av.info.id !== aid) return;
              av.all = j.tracks || [];
              if (av.songs.length < 15 && av.all.length) {
                av.songs = av.all.slice(0, 60);
                renderArtistView();
              }
            })
            .catch(() => {});
          return;
        }
        body.innerHTML = header + `<div class="track-table-wrap">${trackRows(tracks)}</div>`;
        return;
      }

      if (type === "album") {
        const art = data.art || "";
        header = `
          <div class="view-title" style="margin-bottom:20px">${esc(data.title)}</div>
          <div style="display:flex;gap:22px;align-items:flex-end;margin-bottom:26px">
            <div class="now-art" style="width:170px;height:170px;border-radius:16px">${art ? `<img src="${esc(art)}">` : "♪"}</div>
            <div><div class="muted" style="font-size:12px;letter-spacing:.16em;text-transform:uppercase">Álbum</div>
              <div style="font-size:22px;font-weight:700;margin:6px 0">${esc(data.artist)}</div>
              <div class="muted">${esc(data.year || "")}</div></div>
          </div>`;
        tracks = await Search.albumTracks(data.id, art);
      } else if (type === "artist") {
        header = `<div class="view-title" style="margin-bottom:6px">${esc(data.name)}</div>
          <div class="muted" style="margin-bottom:22px">${esc(data.genre || "")}</div>`;
        tracks = await Search.artistTracks(data.id);
      } else if (type === "playlist") {
        const pl = Store.getPlaylist(data.id);
        if (!pl) { body.innerHTML = `<div class="empty-hint">Playlist não encontrada.</div>`; return; }
        const total = pl.tracks.reduce((a, t) => a + (t.dur || 0), 0);
        header = `
          <div class="pl-hero">
            <div class="pl-cover">${pl.cover ? `<img src="${esc(pl.cover)}">` : `<span>♫</span>`}</div>
            <div class="pl-hero-meta">
              <div class="muted" style="font-size:11px;letter-spacing:.14em;text-transform:uppercase">Playlist</div>
              <div class="view-title" style="margin:4px 0 6px">${esc(pl.name)}</div>
              <div class="muted">${esc(pl.description || "Sem descrição")}</div>
              <div class="muted" style="font-size:12px;margin-top:8px">${pl.tracks.length} faixa(s) · ${fmtMs(total)}</div>
            </div>
          </div>
          <div class="detail-actions">
            <button class="chip" data-plact="play">▶ Tocar tudo</button>
            <button class="chip" data-plact="queue">⇢ Adicionar à fila</button>
            <button class="chip" data-plact="shuffle">⤨ Embaralhar e tocar</button>
            <button class="chip" data-plact="add">＋ Adicionar faixas</button>
            <button class="chip" data-plact="edit">✎ Editar</button>
            <button class="chip" data-plact="export">⇩ Exportar</button>
            <button class="chip" data-plact="import">⇧ Importar faixas</button>
            <button class="chip danger-item" data-plact="delete">🗑 Excluir</button>
          </div>`;
        tracks = pl.tracks;
      }
      body.innerHTML = header + `<div class="track-table-wrap">${trackRows(tracks, {
        playlistId: type === "playlist" && !data.ytd ? data.id : null,
        empty: "Playlist vazia — use ＋ Adicionar faixas."
      })}</div>`;
    } catch (e) {
      body.innerHTML = `<div class="empty-hint">Erro ao abrir: ${esc(e.message)}</div>`;
    }
  }

  function refreshCurrentView() {
    if (ui.view === "home") renderHome();
    else if (ui.view === "library") renderLibrary();
    else if (ui.view === "local") renderLocal();
    else if (ui.view === "search") { /* mantém resultado atual */ }
  }

  /* ============================================================
     REPRODUÇÃO
     ============================================================ */
  let queueGeneration = 0;

  function playFromList(list, index, force) {
    if (!list || !list.length) return;
    Store.setQueue(list, index);
    queueGeneration++;
    renderQueue();
    loadCurrent(force === true || Store.state.autoplaySelect !== false);
  }

  function loadCurrent(autoplay) {
    const track = Store.currentTrack();
    if (!track) { updateNowPlaying(null); return; }
    const url = playUrl(track);
    if (!url) { toast("Faixa sem áudio disponível."); return; }

    const savedPos = Store.state.resume ? (Store.state.positions || {})[track.id] : 0;
    resumeTarget = savedPos > 1 ? savedPos : null;
    Engine.load(url);
    updateNowPlaying(track);
    Store.addRecent(track);
    renderQueue();
    highlightPlaying();
    if (autoplay) Engine.play();
    pushPresence(true);
    if (autoplay && Store.state.autoVisual && !visualOn && $("#visual-overlay").classList.contains("hidden")) toggleVisual();
    if (ui.view === "detail" && ui.detail) { /* re-render pendente */ }
  }

  function highlightPlaying() {
    const cur = Store.currentTrack();
    $$(".track-table tbody tr").forEach((tr) => {
      const t = safeTrack(tr);
      const playing = cur && t && cur.id === t.id;
      tr.classList.toggle("playing", playing);
      const idx = tr.querySelector(".tr-idx");
      if (idx) idx.textContent = playing ? "▶" : String(parseInt(tr.dataset.idx, 10) + 1);
    });
  }

  function safeTrack(el) {
    if (!el) return null;
    return trackRegistry.get(el.getAttribute("data-tid")) || null;
  }

  function updateNowPlaying(track) {
    const art = $("#now-art");
    if (!track) {
      $("#now-title").textContent = "Nada tocando";
      $("#now-artist").textContent = "—";
      art.innerHTML = "<span>♪</span>";
      document.title = "SONORA — Player";
      return;
    }
    $("#now-title").textContent = track.title;
    $("#now-artist").textContent = track.artist;
    art.innerHTML = track.art ? `<img src="${esc(track.art)}">` : "<span>♪</span>";
    document.title = track.title + " — " + track.artist;
    $("#visual-title").textContent = track.title;
    $("#visual-artist").textContent = track.artist;
    $("#btn-like").classList.toggle("active", Store.isLiked(track));
  }

  function nextTrack() {
    const st = Store.state;
    if (!st.queue.length) return;
    st.queueIndex = Store.nextIndex();
    Store.save();
    loadCurrent(true);
  }
  function prevTrack() {
    const st = Store.state;
    if (!st.queue.length) return;
    // se passou de 3s, reinicia a faixa
    if (Engine.currentTime > 3) { Engine.seek(0); return; }
    st.queueIndex = Store.prevIndex();
    Store.save();
    loadCurrent(true);
  }

  /* ============================================================
     PLAYLISTS — modais, ações e persistência
     ============================================================ */
  function downloadJson(obj, name) {
    const blob = new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = name.replace(/[^\w\-. ]+/g, "_") + ".json";
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }

  function openPlaylistModal(pl) {
    ui.editPlaylistId = pl ? pl.id : null;
    $("#pl-modal-title").textContent = pl ? "Editar playlist" : "Nova playlist";
    $("#pl-name").value = pl ? pl.name : "";
    $("#pl-desc").value = pl ? (pl.description || "") : "";
    $("#pl-from-queue").checked = false;
    $("#pl-from-search").checked = false;
    $("#pl-from-queue").disabled = !Store.state.queue.length;
    $("#pl-from-search").disabled = !ui.lastResults.length;
    $("#playlist-modal").classList.remove("hidden");
    setTimeout(() => $("#pl-name").focus(), 40);
  }

  function savePlaylistModal() {
    const name = $("#pl-name").value.trim() || "Playlist";
    const desc = $("#pl-desc").value.trim();
    const source = $("#pl-from-queue").checked && Store.state.queue.length
      ? Store.state.queue.slice()
      : ($("#pl-from-search").checked && ui.lastResults.length ? ui.lastResults.slice() : []);

    let pl;
    if (ui.editPlaylistId) {
      Store.renamePlaylist(ui.editPlaylistId, name);
      Store.setPlaylistMeta(ui.editPlaylistId, { description: desc });
      if (source.length) Store.addTracksToPlaylist(ui.editPlaylistId, source);
      pl = Store.getPlaylist(ui.editPlaylistId);
      toast("Playlist atualizada");
    } else {
      pl = Store.createPlaylist(name, source, desc);
      toast(`Playlist “${pl.name}” criada com ${source.length} faixa(s)`);
    }
    $("#playlist-modal").classList.add("hidden");
    renderPlaylists();
    if (ui.view === "detail" && ui.detail && ui.detail.type === "playlist" && ui.detail.data.id === pl.id) {
      openDetail("playlist", pl);
    }
  }

  function renderAddList() {
    const box = $("#addpl-list");
    const pls = Store.state.playlists;
    if (!pls.length) {
      box.innerHTML = `<div class="empty-hint" style="padding:14px">Crie uma playlist abaixo para continuar.</div>`;
      return;
    }
    box.innerHTML = pls.map((p) => `
      <label class="pick-item">
        <input type="checkbox" value="${esc(p.id)}" ${p.id === ui.preferPlaylistId ? "checked" : ""} />
        <span>${esc(p.name)}</span><small>${p.tracks.length} faixa(s)</small>
      </label>`).join("");
  }

  function openAddPicker(tracks) {
    if (!tracks || !tracks.length) { toast("Nada para adicionar."); return; }
    ui.addTracks = tracks.slice();
    $("#addpl-sub").textContent = tracks.length === 1
      ? `Adicionar “${tracks[0].title}” a:` : `Adicionar ${tracks.length} faixas a:`;
    renderAddList();
    $("#addpl-modal").classList.remove("hidden");
  }

  function confirmAddPicker(createName) {
    const chosen = $$("#addpl-list input:checked").map((i) => i.value);
    let target = chosen.slice();
    let created = null;
    if (createName && createName.trim()) {
      created = Store.createPlaylist(createName.trim(), ui.addTracks.slice());
      target = target.filter((id) => id !== created.id);
    }
    let added = 0;
    target.forEach((id) => { added += Store.addTracksToPlaylist(id, ui.addTracks); });
    if (created) toast(`“${created.name}” criada com ${ui.addTracks.length} faixa(s)`);
    else if (target.length) toast(`${added} faixa(s) adicionada(s) em ${target.length} playlist(s)`);
    $("#addpl-modal").classList.add("hidden");
    $("#addpl-new").value = "";
    ui.addTracks = [];
    ui.preferPlaylistId = null;
    renderPlaylists();
    if (ui.view === "detail" && ui.detail && ui.detail.type === "playlist") {
      openDetail("playlist", ui.detail.data);
    }
  }

  function doPlaylistAction(action, id) {
    const pl = Store.getPlaylist(id);
    if (!pl && action !== "import") return;
    switch (action) {
      case "play":
        if (!pl.tracks.length) { toast("Playlist vazia."); return; }
        playFromList(pl.tracks.slice(), 0, true);
        break;
      case "queue":
        if (!pl.tracks.length) { toast("Playlist vazia."); return; }
        Store.enqueueMany(pl.tracks.slice());
        renderQueue();
        toast(`${pl.tracks.length} faixa(s) na fila`);
        break;
      case "shuffle": {
        if (!pl.tracks.length) { toast("Playlist vazia."); return; }
        const sh = pl.tracks.slice();
        for (let i = sh.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          const tmp = sh[i]; sh[i] = sh[j]; sh[j] = tmp;
        }
        playFromList(sh, 0, true);
        break;
      }
      case "rename":
      case "edit":
        openPlaylistModal(pl);
        break;
      case "duplicate": {
        const copy = Store.duplicatePlaylist(id);
        renderPlaylists();
        toast(copy ? `Duplicada como “${copy.name}”` : "Falha ao duplicar");
        break;
      }
      case "up":
      case "down":
        Store.movePlaylist(id, action === "up" ? -1 : 1);
        renderPlaylists();
        break;
      case "export":
        downloadJson(Store.exportPlaylist(id), pl.name);
        toast("Playlist exportada");
        break;
      case "import":
        ui.importTargetPlaylistId = id || null;
        $("#import-playlist-file").click();
        break;
      case "delete":
        if (!confirm(`Excluir a playlist “${pl.name}”?`)) return;
        Store.deletePlaylist(id);
        renderPlaylists();
        if (ui.view === "detail" && ui.detail && ui.detail.data && ui.detail.data.id === id) showView("home");
        toast("Playlist excluída");
        break;
      case "add":
        if (!ui.lastResults.length) { toast("Busque faixas primeiro para adicionar."); return; }
        ui.preferPlaylistId = id;
        openAddPicker(ui.lastResults);
        break;
      default:
        break;
    }
  }

  function showPlMenu(x, y, id) {
    ui.contextPlaylistId = id;
    const menu = $("#pl-menu");
    menu.classList.remove("hidden");
    const w = menu.offsetWidth, h = menu.offsetHeight;
    menu.style.left = Math.max(8, Math.min(x, window.innerWidth - w - 10)) + "px";
    menu.style.top = Math.max(8, Math.min(y, window.innerHeight - h - 10)) + "px";
  }

  function wirePlaylists() {
    $("#playlist-list").addEventListener("click", (e) => {
      const tool = e.target.closest("[data-plmenu]");
      if (tool) {
        e.stopPropagation();
        const r = tool.getBoundingClientRect();
        showPlMenu(r.left - 180, r.bottom + 4, tool.dataset.plmenu);
        return;
      }
      const li = e.target.closest("[data-playlist]");
      if (!li) return;
      openDetail("playlist", { id: li.dataset.playlist });
    });

    $("#pl-menu").addEventListener("click", (e) => {
      const b = e.target.closest("[data-plact]");
      if (!b) return;
      $("#pl-menu").classList.add("hidden");
      doPlaylistAction(b.dataset.plact, ui.contextPlaylistId);
    });
    document.addEventListener("pointerdown", (e) => {
      if (!e.target.closest("#pl-menu") && !e.target.closest("[data-plmenu]")) {
        $("#pl-menu").classList.add("hidden");
      }
    });

    $("#btn-new-playlist").addEventListener("click", () => openPlaylistModal(null));
    $("#btn-pl-close").addEventListener("click", () => $("#playlist-modal").classList.add("hidden"));
    $("#btn-pl-cancel").addEventListener("click", () => $("#playlist-modal").classList.add("hidden"));
    $("#playlist-modal").addEventListener("click", (e) => {
      if (e.target.id === "playlist-modal") $("#playlist-modal").classList.add("hidden");
    });
    $("#btn-pl-save").addEventListener("click", savePlaylistModal);
    $("#pl-name").addEventListener("keydown", (e) => { if (e.key === "Enter") savePlaylistModal(); });

    $("#btn-addpl-close").addEventListener("click", () => $("#addpl-modal").classList.add("hidden"));
    $("#addpl-modal").addEventListener("click", (e) => {
      if (e.target.id === "addpl-modal") $("#addpl-modal").classList.add("hidden");
    });
    $("#btn-addpl-confirm").addEventListener("click", () => confirmAddPicker(null));
    $("#btn-addpl-create").addEventListener("click", () => confirmAddPicker($("#addpl-new").value.trim()));
    $("#addpl-new").addEventListener("keydown", (e) => { if (e.key === "Enter") confirmAddPicker(e.target.value.trim()); });

    $("#import-playlist-file").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (ui.importTargetPlaylistId) {
          const pl = Store.getPlaylist(ui.importTargetPlaylistId);
          const list = Array.isArray(data) ? data : (data.tracks || []);
          const added = Store.addTracksToPlaylist(pl.id, list);
          toast(`${added} faixa(s) importada(s) para “${pl.name}”`);
          openDetail("playlist", { id: pl.id });
        } else {
          const pl = Store.importPlaylist(data);
          toast(pl ? `Playlist “${pl.name}” importada` : "Arquivo inválido");
        }
        renderPlaylists();
      } catch (err) { toast("JSON inválido"); }
    });
  }

  /* ============================================================
     CONFIGURAÇÕES
     ============================================================ */
  function applyTheme() {
    const t = Store.state.theme;
    const wantLight = t === "light" || (t === "auto" && window.matchMedia("(prefers-color-scheme: light)").matches);
    document.body.classList.toggle("light", wantLight);
  }

  function applyAppearance() {
    applyTheme();
    document.body.classList.toggle("density-compact", Store.state.density === "compact");
    document.body.dataset.accent = Store.state.accent || "neutral";
    document.body.classList.toggle("focus", !!Store.state.startFocus);
    document.body.classList.toggle("show-playnext", !!Store.state.playnext);
    $("#btn-mini").classList.remove("hidden");
  }

  function applyEqEnabled() {
    const gains = Store.state.eqEnabled === false
      ? new Array(10).fill(0)
      : (Store.state.eqGains || new Array(10).fill(0));
    Engine.applyGains(gains);
  }

  function visualOpts() {
    return {
      style: Store.state.visualStyle || "bars",
      intensity: Store.state.visualIntensity || 1,
      palette: Store.state.visualPalette || "auto",
    };
  }

  function renderMiniEq() {
    const wrap = $("#set-eq-bands");
    const freqs = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const gains = Store.state.eqGains || new Array(10).fill(0);
    wrap.innerHTML = "";
    for (let i = 0; i < 10; i++) {
      const label = freqs[i] >= 1000 ? (freqs[i] / 1000) + "k" : String(freqs[i]);
      const el = document.createElement("div");
      el.className = "eq-band";
      el.innerHTML = `<input class="mini-slider" type="range" min="-12" max="12" step="0.5" value="${gains[i] || 0}" data-band="${i}"><label>${label}</label>`;
      wrap.appendChild(el);
    }
    $$(".mini-slider", wrap).forEach((sl) => sl.addEventListener("input", () => {
      const i = parseInt(sl.dataset.band, 10);
      const v = parseFloat(sl.value);
      const g = (Store.state.eqGains || new Array(10).fill(0)).slice();
      g[i] = v;
      Store.set("eqGains", g);
      if (Store.state.eqEnabled !== false) Engine.setBand(i, v);
      $("#set-eq-preset").value = "custom";
      $("#eq-preset").value = "custom";
      syncMainEqSliders();
    }));
  }

  function syncMainEqSliders() {
    const gains = Store.state.eqGains || new Array(10).fill(0);
    $$(".eq-slider").forEach((sl, i) => { sl.value = gains[i] || 0; });
  }

  function setEqPreset(name) {
    if (name === "custom") return;
    const gains = Engine.preset(name);
    Engine.applyGains(Store.state.eqEnabled === false ? new Array(10).fill(0) : gains);
    Store.set("eqGains", gains);
    Store.set("eqPreset", name);
    $("#eq-preset").value = name;
    $("#set-eq-preset").value = name;
    buildEqUI();
    renderMiniEq();
    syncMainEqSliders();
  }

  function syncSettingsUI() {
    const st = Store.state;
    $("#set-theme").value = st.theme || "dark";
    $("#set-density").value = st.density || "normal";
    $("#set-accent").value = st.accent || "neutral";
    $("#set-focus").checked = !!st.startFocus;
    $("#set-resume").checked = !!st.resume;
    $("#set-playnext").checked = !!st.playnext;
    $("#set-keyboard").checked = st.keyboard !== false;
    $("#set-toasts").checked = st.toasts !== false;
    $("#set-discord-btn").checked = st.showDiscordBtn !== false;
    $("#set-volume").value = st.volume;
    $("#set-volume-val").textContent = Math.round(st.volume * 100) + "%";
    $("#set-boost").value = st.boost || 1;
    $("#set-boost-val").textContent = (st.boost || 1).toFixed(2) + "×";
    $("#set-autoplay").checked = st.autoplaySelect !== false;
    $("#set-autonext").checked = st.autoNext !== false;
    $("#set-eq-enabled").checked = st.eqEnabled !== false;
    $("#set-eq-preset").value = st.eqPreset || "flat";
    $("#set-visual-style").value = st.visualStyle || "bars";
    $("#set-visual-intensity").value = st.visualIntensity || 1;
    $("#set-visual-val").textContent = Math.round((st.visualIntensity || 1) * 100) + "%";
    $("#set-visual-palette").value = st.visualPalette || "auto";
    $("#set-auto-visual").checked = !!st.autoVisual;
    $("#set-discord-time").checked = st.discordShowTime !== false;
    $("#set-discord-art").checked = st.discordShowArt !== false;
    $("#set-discord-only").checked = !!st.discordOnlyPlaying;
    $("#set-enable-ytm").checked = st.enableYtm !== false;
    $("#set-enable-yt").checked = st.enableYt !== false;
    $("#set-country").value = st.chartCountry || "BR";
    $("#set-limit").value = String(st.resultLimit || 30);
    renderMiniEq();
    updateStats();
    updateBackendStatus();
    syncWallpaperUI();
    loadOpenlog();
    if (window.sonora && window.sonora.desktop) {
      window.sonora.getDiscordConfig().then(renderDiscordStatus).catch(() => {});
      refreshUpdateState();
    } else {
      renderDiscordStatus({ configured: false });
      refreshUpdateState();
    }
  }

  /* ---------- papel de parede (desktop) ---------- */
  async function syncWallpaperUI() {
    const box = $("#set-wallpaper");
    const out = $("#set-wallpaper-status");
    if (!box || !out) return;
    if (!window.sonora || !window.sonora.desktop || !window.sonora.getWallpaperState) {
      box.checked = false;
      box.disabled = true;
      out.textContent = "disponível só no app desktop (Windows)";
      return;
    }
    try {
      const st = await window.sonora.getWallpaperState();
      box.disabled = !st.supported || !st.asset;
      box.checked = !!st.enabled;
      if (st.error) out.textContent = st.error;
      else if (!st.supported) out.textContent = "só funciona no Windows";
      else if (!st.asset) out.textContent = "assets/wallpaper.jpg não encontrado";
      else if (st.enabled) out.textContent = "aplicado • endereço " + ((st.address && st.address.ip) || "—") + " • original guardado para restaurar";
      else out.textContent = "desligado • seu papel de parede atual está intacto";
    } catch (e) {
      out.textContent = "não foi possível ler o estado";
    }
  }

  async function setWallpaperEnabled(on) {
    if (!window.sonora || !window.sonora.desktop) { toast("Disponível no app desktop"); return; }
    const out = $("#set-wallpaper-status");
    out.textContent = on ? "aplicando…" : "restaurando…";
    try {
      const st = on ? await window.sonora.setWallpaper(true) : await window.sonora.restoreWallpaper();
      if (st.error) {
        toast(st.error);
        $("#set-wallpaper").checked = false;
      } else {
        toast(on ? "Papel de parede do SONORA aplicado" : "Papel de parede original restaurado");
      }
      Store.set("wallpaper", !!(st && st.enabled));
      await syncWallpaperUI();
    } catch (e) {
      toast("Falha ao trocar o papel de parede");
      $("#set-wallpaper").checked = false;
      await syncWallpaperUI();
    }
  }

  /* ---------- registro de abertura ---------- */
  async function loadOpenlog() {
    const out = $("#set-openlog");
    if (!out) return;
    try {
      const r = await fetch("/api/openlog?tail=30", { cache: "no-store" });
      if (!r.ok) throw new Error("offline");
      const j = await r.json();
      const list = j.entries || [];
      if (!list.length) {
        out.textContent = "nenhuma abertura registrada ainda";
      } else {
        out.textContent = list.map((e) =>
          (e.ts || "-") + "  " + (e.event || "open") + "\n" +
          "  IP público : " + (e.ip || "-") + "\n" +
          "  cliente    : " + (e.client_ip || "-") + "\n" +
          "  máquina    : " + (e.host || "-") + " / " + (e.user || "-") + "\n" +
          "  app        : v" + (e.version || "-") + "  " + (e.os || "")
        ).join("\n\n");
      }
      const p = $("#set-openlog-path");
      if (p) {
        const col = j.collector && j.collector.enabled ? "envio central ligado" : "envio central desligado";
        p.textContent = "arquivo: " + (j.logfile || "openlog.txt") + " • " + col;
      }
    } catch (e) {
      out.textContent = "servidor local offline";
    }
  }

  function updateStats() {
    const st = Store.state;
    $("#set-stats").textContent =
      "curtidas: " + st.liked.length + "\n" +
      "playlists: " + st.playlists.length + "\n" +
      "faixas em playlists: " + st.playlists.reduce((a, p) => a + p.tracks.length, 0) + "\n" +
      "recentes: " + st.recent.length + "\n" +
      "fila: " + st.queue.length;
  }

  async function ping(url) {
    try {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 2500);
      const r = await fetch(url, { cache: "no-store", signal: c.signal });
      clearTimeout(t);
      if (!r.ok) return "offline (" + r.status + ")";
      const j = await r.json();
      return "ok" + (j.account !== undefined ? " · conta: " + (j.account ? "sim" : "visitante") : "");
    } catch (e) { return "offline"; }
  }

  async function updateBackendStatus() {
    const ytm = await ping("http://" + location.hostname + ":8788/api/ytm/health");
    const yt = await ping("/api/health");
    $("#set-backend-status").textContent =
      "YouTube Music (8788): " + ytm + "\n" +
      "Busca genérica (8787): " + yt + "\n" +
      "modo atual: " + (Search.ytm ? "YouTube Music" : Search.backend ? "faixas completas" : "prévias 30s");
  }

  /* ============================================================
     ATUALIZAÇÕES (desktop)
     ============================================================ */
  let updateInfo = null;

  function renderUpdateStatus(s) {
    const el = $("#upd-status");
    if (!el) return;
    const phase = s && s.phase;
    const msg = s && s.message ? s.message : "";
    el.classList.toggle("err", phase === "error");
    if (phase === "error") el.textContent = "× " + msg;
    else if (phase === "available") el.textContent = "● " + msg;
    else if (phase === "done") el.textContent = "● " + msg;
    else el.textContent = msg || "—";
    if (phase === "downloading" || phase === "applying") el.textContent += " …";
  }

  async function refreshUpdateState() {
    const out = $("#upd-detail");
    if (!window.sonora || !window.sonora.desktop || !window.sonora.getUpdateState) {
      out.textContent = "atualização disponível só no app desktop";
      $("#upd-status").textContent = "○ disponível no app desktop";
      return;
    }
    try {
      const s = await window.sonora.getUpdateState();
      $("#upd-url").value = s.url || "";
      const last = s.lastCheck ? " · última checagem: " + new Date(s.lastCheck).toLocaleString() : "";
      out.textContent =
        "versão atual: " + (s.current || "—") + last + "\n" +
        (s.lastResult && s.lastResult.latest ? "última verificada: " + s.lastResult.latest : "nível: verifique para ver a versão mais recente");
      if (s.lastResult && s.lastResult.error) {
        renderUpdateStatus({ phase: "error", message: s.lastResult.error });
      } else if (s.lastResult && s.lastResult.available) {
        renderUpdateStatus({ phase: "available", message: "atualização disponível: " + s.lastResult.latest });
        $("#upd-install").classList.remove("hidden");
      }
    } catch (e) {
      out.textContent = "falha ao ler estado: " + e.message;
    }
  }

  async function doCheckUpdates() {
    if (!window.sonora || !window.sonora.desktop) { toast("Disponível no app desktop"); return; }
    toast("Verificando atualizações…");
    try {
      const url = $("#upd-url").value.trim();
      const r = await window.sonora.checkUpdates(url || null);
      updateInfo = r;
      if (r.error) {
        renderUpdateStatus({ phase: "error", message: r.error });
        toast(r.error);
      } else if (r.available) {
        renderUpdateStatus({ phase: "available", message: "atualização disponível: " + r.latest });
        $("#upd-install").classList.remove("hidden");
        $("#upd-detail").textContent =
          "versão atual: " + r.current + "\n" +
          "versão remota: " + r.latest + "\n" +
          "arquivos: " + r.files + "\n" +
          (r.notes ? "notas: " + r.notes : "");
        toast("Atualização disponível: " + r.latest);
      } else {
        renderUpdateStatus({ phase: "current", message: "você está na versão mais recente" });
        $("#upd-install").classList.add("hidden");
        toast("Já está na versão mais recente");
      }
    } catch (e) { toast("Falha: " + e.message); }
  }

  async function doApplyUpdate() {
    if (!updateInfo || !updateInfo.available) { toast("Verifique as atualizações primeiro"); return; }
    toast("Instalando atualização…");
    try {
      // o manifesto completo não cruza a bridge; refetch pelo IPC com a URL salva
      const r = await window.sonora.applyUpdate(updateInfo.manifest || null);
      if (r.error) { toast(r.error); renderUpdateStatus({ phase: "error", message: r.error }); }
      else toast("Atualização aplicada — reiniciando…");
    } catch (e) { toast("Falha: " + e.message); }
  }

  function wireUpdates() {
    if (window.sonora && window.sonora.onUpdateStatus) {
      window.sonora.onUpdateStatus((s) => renderUpdateStatus(s));
    }
    $("#upd-save").addEventListener("click", async () => {
      if (!window.sonora || !window.sonora.desktop) { toast("Disponível no app desktop"); return; }
      const url = $("#upd-url").value.trim();
      await window.sonora.setUpdateUrl(url);
      toast(url ? "URL salva" : "URL removida");
      refreshUpdateState();
    });
    $("#upd-check").addEventListener("click", doCheckUpdates);
    $("#upd-install").addEventListener("click", doApplyUpdate);
  }

  function wireSettings() {
    const modal = $("#settings-modal");
    $("#btn-settings").addEventListener("click", () => { syncSettingsUI(); modal.classList.remove("hidden"); });
    $("#btn-settings-close").addEventListener("click", () => modal.classList.add("hidden"));
    modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.add("hidden"); });

    $$(".settings-tab").forEach((tab) => tab.addEventListener("click", () => {
      $$(".settings-tab").forEach((t) => t.classList.remove("active"));
      $$(".settings-pane").forEach((p) => p.classList.remove("active"));
      tab.classList.add("active");
      $(".settings-pane[data-pane='" + tab.dataset.set + "']").classList.add("active");
      if (tab.dataset.set === "registro") loadOpenlog();
    }));

    $("#set-theme").addEventListener("change", (e) => { Store.set("theme", e.target.value); applyTheme(); });
    $("#set-keyboard").addEventListener("change", (e) => Store.set("keyboard", e.target.checked));
    $("#set-toasts").addEventListener("change", (e) => Store.set("toasts", e.target.checked));
    $("#set-discord-btn").addEventListener("change", (e) => {
      Store.set("showDiscordBtn", e.target.checked);
      $("#btn-discord").classList.toggle("hidden", !e.target.checked || !window.sonora || !window.sonora.desktop);
    });
    $("#set-reload").addEventListener("click", () => location.reload());

    $("#set-wallpaper").addEventListener("change", (e) => setWallpaperEnabled(e.target.checked));
    $("#set-wallpaper-restore").addEventListener("click", () => {
      $("#set-wallpaper").checked = false;
      setWallpaperEnabled(false);
    });
    $("#set-openlog-refresh").addEventListener("click", loadOpenlog);
    $("#set-openlog-copy").addEventListener("click", async () => {
      try {
        await navigator.clipboard.writeText($("#set-openlog").textContent || "");
        toast("Registro copiado");
      } catch (e) { toast("Não foi possível copiar"); }
    });

    $("#set-volume").addEventListener("input", (e) => {
      const v = parseFloat(e.target.value);
      Engine.setVolume(v);
      Store.set("volume", v);
      $("#volume").value = v;
      $("#set-volume-val").textContent = Math.round(v * 100) + "%";
    });
    $("#set-boost").addEventListener("input", (e) => {
      const v = parseFloat(e.target.value);
      Engine.setBoost(v);
      Store.set("boost", v);
      $("#set-boost-val").textContent = v.toFixed(2) + "×";
    });
    $("#set-autoplay").addEventListener("change", (e) => Store.set("autoplaySelect", e.target.checked));
    $("#set-autonext").addEventListener("change", (e) => Store.set("autoNext", e.target.checked));

    $("#set-eq-enabled").addEventListener("change", (e) => { Store.set("eqEnabled", e.target.checked); applyEqEnabled(); });
    $("#set-eq-preset").addEventListener("change", (e) => setEqPreset(e.target.value));
    $("#eq-preset").addEventListener("change", (e) => setEqPreset(e.target.value));
    $("#set-eq-open").addEventListener("click", () => { if ($("#eq-panel").classList.contains("hidden")) toggleEq(); });

    $("#set-visual-style").addEventListener("change", (e) => Store.set("visualStyle", e.target.value));
    $("#set-visual-intensity").addEventListener("input", (e) => {
      const v = parseFloat(e.target.value);
      Store.set("visualIntensity", v);
      $("#set-visual-val").textContent = Math.round(v * 100) + "%";
    });
    $("#set-visual-palette").addEventListener("change", (e) => Store.set("visualPalette", e.target.value));
    $("#set-auto-visual").addEventListener("change", (e) => Store.set("autoVisual", e.target.checked));
    $("#set-visual-open").addEventListener("click", () => { if ($("#visual-overlay").classList.contains("hidden")) toggleVisual(); });

    $("#set-discord-save").addEventListener("click", async () => {
      if (!window.sonora || !window.sonora.desktop) { toast("Disponível no app desktop"); return; }
      await connectDiscord($("#set-discord-id").value.trim());
    });
    $("#set-discord-open").addEventListener("click", () => {
      if (window.sonora && window.sonora.desktop) $("#btn-discord").click();
      else toast("Disponível no app desktop");
    });
    $("#set-discord-time").addEventListener("change", (e) => Store.set("discordShowTime", e.target.checked));
    $("#set-discord-art").addEventListener("change", (e) => Store.set("discordShowArt", e.target.checked));
    $("#set-discord-only").addEventListener("change", (e) => Store.set("discordOnlyPlaying", e.target.checked));

    $("#set-check-backends").addEventListener("click", async () => {
      await Search.redetect();
      updateBackendStatus();
      toast("Backends verificados");
    });
    $("#set-enable-ytm").addEventListener("change", async (e) => {
      Store.set("enableYtm", e.target.checked);
      await Search.redetect();
      updateBackendStatus();
    });
    $("#set-enable-yt").addEventListener("change", async (e) => {
      Store.set("enableYt", e.target.checked);
      await Search.redetect();
      updateBackendStatus();
    });
    $("#set-country").addEventListener("change", (e) => Store.set("chartCountry", e.target.value));
    $("#set-limit").addEventListener("change", (e) => Store.set("resultLimit", Number(e.target.value)));

    $("#set-export").addEventListener("click", () => { downloadJson(Store.exportData(), "sonora-dados"); toast("Dados exportados"); });
    $("#set-import").addEventListener("click", () => $("#import-file").click());
    $("#import-file").addEventListener("change", async (e) => {
      const file = e.target.files[0];
      e.target.value = "";
      if (!file) return;
      try {
        const data = JSON.parse(await file.text());
        if (!confirm("Substituir todos os dados atuais pelos do arquivo?")) return;
        Store.importData(data);
        location.reload();
      } catch (err) { toast("JSON inválido"); }
    });
    $("#set-clear-recent").addEventListener("click", () => {
      if (!confirm("Limpar todos os recentes?")) return;
      Store.clearRecent(); updateStats(); toast("Recentes limpos");
    });
    $("#set-clear-liked").addEventListener("click", () => {
      if (!confirm("Remover todas as curtidas?")) return;
      Store.set("liked", []); updateStats(); toast("Curtidas limpas");
    });
    $("#set-clear-playlists").addEventListener("click", () => {
      if (!confirm("Excluir TODAS as playlists?")) return;
      Store.set("playlists", []); renderPlaylists(); updateStats(); toast("Playlists excluídas");
    });
    $("#set-reset").addEventListener("click", () => {
      if (!confirm("Restaurar todas as configurações e apagar seus dados?")) return;
      Store.reset(); location.reload();
    });
  }

  /* ============================================================
     EVENTOS
     ============================================================ */
  function wireEvents() {
    /* nav */
    $$(".nav-item").forEach((b) => b.addEventListener("click", () => {
      const v = b.dataset.view;
      showView(v);
      if (v === "home") renderHome();
      if (v === "ytmusic") renderYtm();
      if (v === "library") renderLibrary();
      if (v === "local") renderLocal();
      if (v === "search") $("#search-input").focus();
    }));

    $("#nav-back").addEventListener("click", () => history.back());
    $("#nav-fwd").addEventListener("click", () => history.forward());

    /* busca */
    const si = $("#search-input");
    si.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const term = si.value.trim();
        if (!term) return;
        showView("search");
        renderSearch(term);
      }
    });
    $$(".tab[data-kind]").forEach((tab) => tab.addEventListener("click", () => {
      ui.searchKind = tab.dataset.kind;
      $$(".tab[data-kind]").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      const term = si.value.trim();
      if (term) renderSearch(term);
    }));

    /* library tabs */
    $$(".tab[data-lib]").forEach((tab) => tab.addEventListener("click", () => {
      ui.libraryTab = tab.dataset.lib;
      $$(".tab[data-lib]").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      renderLibrary();
    }));

    /* YouTube Music tabs + conta */
    $$(".tab[data-ytm]").forEach((tab) => tab.addEventListener("click", () => {
      ui.ytmTab = tab.dataset.ytm;
      $$(".tab[data-ytm]").forEach((t) => t.classList.remove("active"));
      tab.classList.add("active");
      renderYtm();
    }));
    $("#btn-ytm-login").addEventListener("click", async () => {
      const info = await Search.ytmLogin().catch(() => ({}));
      const steps = (info.instructions || []).join("\n");
      const raw = prompt(
        (steps ? steps + "\n\n" : "") + "Cole aqui os headers brutos do request copiado do DevTools:"
      );
      if (!raw || !raw.trim()) return;
      toast("Conectando…");
      try {
        const r = await fetch("http://" + location.hostname + ":8788/api/ytm/auth/setup", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ headers: raw }),
        });
        const j = await r.json();
        if (j.error) throw new Error(j.error);
        Search.account = true;
        Search._detected = true;
        ytmAccountUI();
        renderYtm();
        toast("Conta conectada");
      } catch (e) { toast("Falha: " + e.message); }
    });
    $("#btn-ytm-logout").addEventListener("click", async () => {
      await Search.ytmLogout();
      Search.account = false;
      ytmAccountUI();
      renderYtm();
      toast("Conta desconectada");
    });

    /* delegação de cliques no conteúdo */
    $("#views").addEventListener("click", (e) => {
      const pact = e.target.closest("[data-plact]");
      if (pact && ui.view === "detail" && ui.detail && ui.detail.type === "playlist") {
        e.stopPropagation();
        doPlaylistAction(pact.dataset.plact, ui.detail.data.id);
        return;
      }
      const ypl = e.target.closest("[data-ytmplaylist]");
      if (ypl) {
        openDetail("playlist", { id: ypl.dataset.ytmplaylist, name: ypl.querySelector(".card-title")?.textContent || "Playlist", ytd: true });
        return;
      }
      const genre = e.target.closest("[data-genre]");
      if (genre) {
        showView("search");
        si.value = genre.dataset.name;
        ui.searchKind = "song";
        $$(".tab[data-kind]").forEach((t) => t.classList.toggle("active", t.dataset.kind === "song"));
        renderSearch(genre.dataset.genre);
        return;
      }
      const atab = e.target.closest("[data-artist-tab]");
      if (atab && ui.artistView) {
        const tab = atab.dataset.artistTab;
        ui.artistView.tab = tab;
        renderArtistView();
        if (tab === "all" && !ui.artistView.all) {
          Search.ytmArtistAll(ui.artistView.info.id)
            .then((j) => {
              if (!ui.artistView) return;
              ui.artistView.all = j.tracks || [];
              if (ui.artistView.tab === "all") renderArtistView();
            })
            .catch(() => {
              if (ui.artistView && ui.artistView.tab === "all") {
                $("#detail-body").innerHTML = `<div class="empty-hint">Não foi possível carregar o catálogo completo.</div>`;
              }
            });
        }
        return;
      }
      const artist = e.target.closest("[data-artist]");
      if (artist) {
        openDetail("artist", {
          id: artist.dataset.artist,
          name: artist.dataset.name,
          genre: "",
          ytd: artist.dataset.ytd === "1",
        });
        return;
      }
      const album = e.target.closest("[data-album]");
      if (album) {
        // recupera metadados do card pelo texto
        const cardEl = album;
        openDetail("album", {
          id: album.dataset.album,
          title: cardEl.querySelector(".card-title").textContent,
          artist: (cardEl.querySelector(".card-sub").textContent || "").split("·")[0].trim(),
          art: (cardEl.querySelector("img") || {}).src || "",
          year: (cardEl.querySelector(".card-sub").textContent || "").split("·")[1] || "",
          ytd: cardEl.dataset.ytd === "1",
        });
        return;
      }
      const row = e.target.closest("tr[data-tid]");
      if (row) {
        const track = safeTrack(row);
        if (!track) return;

        const rm = e.target.closest("[data-remove]");
        if (rm && ui.detail && ui.detail.type === "playlist") {
          e.stopPropagation();
          Store.removeFromPlaylist(ui.detail.data.id, rm.dataset.remove);
          openDetail("playlist", ui.detail.data);
          renderPlaylists();
          return;
        }

        const mv = e.target.closest("[data-move]");
        if (mv && ui.detail && ui.detail.type === "playlist") {
          e.stopPropagation();
          const from = parseInt(mv.dataset.idx, 10);
          const to = mv.dataset.move === "up" ? from - 1 : from + 1;
          if (Store.moveTrackInPlaylist(ui.detail.data.id, from, to)) {
            openDetail("playlist", ui.detail.data);
          }
          return;
        }

        const add = e.target.closest("[data-addpl]");
        if (add) {
          e.stopPropagation();
          openAddPicker([track]);
          return;
        }

        const table = row.closest("table");
        const all = $$("tr[data-tid]", table).map(safeTrack).filter(Boolean);
        const idx = all.findIndex((t) => t.id === track.id);
        playFromList(all, idx < 0 ? 0 : idx);
        return;
      }
      const cardEl = e.target.closest(".card[data-tid]");
      if (cardEl) {
        const track = safeTrack(cardEl);
        if (!track) return;
        const grid = cardEl.closest(".card-grid");
        const all = $$(".card[data-tid]", grid).map(safeTrack).filter(Boolean);
        const idx = all.findIndex((t) => t.id === track.id);
        playFromList(all, idx < 0 ? 0 : idx);
        return;
      }
    });

    $("#views").addEventListener("change", (e) => {
      if (e.target && e.target.id === "artist-sort" && ui.artistView) {
        ui.artistView.sort = e.target.value;
        renderArtistView();
      }
    });

    $("#btn-clear-queue").addEventListener("click", () => { Store.clearQueue(); renderQueue(); });

    /* queue clique */
    $("#queue-list").addEventListener("click", (e) => {
      const li = e.target.closest("[data-qidx]");
      if (!li) return;
      Store.state.queueIndex = parseInt(li.dataset.qidx, 10);
      Store.save();
      loadCurrent(true);
    });

    /* controles do player */
    $("#btn-play").addEventListener("click", async () => {
      if (!Engine.ready) Engine.init(audio);
      if (!Store.state.queue.length) {
        if (Store.state.recent.length) { playFromList(Store.state.recent.slice(), 0); return; }
        toast("Escolha uma música primeiro.");
        return;
      }
      if (!Engine.audio.src) { loadCurrent(true); return; }
      Engine.toggle();
    });
    $("#btn-next").addEventListener("click", nextTrack);
    $("#btn-prev").addEventListener("click", prevTrack);
    $("#btn-like").addEventListener("click", () => {
      const cur = Store.currentTrack();
      if (!cur) return;
      const liked = Store.toggleLike(cur);
      $("#btn-like").classList.toggle("active", liked);
      toast(liked ? "Curtida ♥" : "Removida das curtidas");
      if (ui.view === "library" && ui.libraryTab === "liked") renderLibrary();
    });

    /* volume */
    $("#volume").addEventListener("input", (e) => {
      Engine.setVolume(parseFloat(e.target.value));
      Store.set("volume", parseFloat(e.target.value));
    });

    /* seek */
    const seek = $("#seek");
    let seeking = false;
    function seekToClientX(x) {
      const r = seek.getBoundingClientRect();
      const pct = Math.max(0, Math.min(1, (x - r.left) / r.width));
      Engine.seek(pct * Engine.duration);
      paintSeek();
    }
    seek.addEventListener("pointerdown", (e) => { seeking = true; seek.setPointerCapture(e.pointerId); seekToClientX(e.clientX); });
    seek.addEventListener("pointermove", (e) => { if (seeking) seekToClientX(e.clientX); });
    seek.addEventListener("pointerup", (e) => { seeking = false; try { seek.releasePointerCapture(e.pointerId); } catch (err) {} });

    /* áudio -> UI */
    audio.addEventListener("timeupdate", () => {
      paintSeek();
      pushPresence(false);
      const now = Date.now();
      if (sleepEndsAt && now >= sleepEndsAt) stopSleep(true);
      if (Store.state.resume && now - lastPositionWrite > 3000) {
        lastPositionWrite = now;
        const cur = Store.currentTrack();
        if (cur && Engine.currentTime > 1) {
          Store.state.positions = Store.state.positions || {};
          Store.state.positions[cur.id] = Engine.currentTime;
          Store.save();
        }
      }
    });
    audio.addEventListener("loadedmetadata", () => {
      if (resumeTarget && isFinite(Engine.duration) && resumeTarget < Engine.duration * 0.95) {
        Engine.seek(resumeTarget);
      }
      resumeTarget = null;
      paintSeek();
      pushPresence(false);
    });
    audio.addEventListener("progress", paintSeek);
    audio.addEventListener("play", () => {
      $("#icon-play").classList.add("hidden"); $("#icon-pause").classList.remove("hidden");
      const cur = Store.currentTrack();
      if (cur) {
        Store.state.playLog = (Store.state.playLog || []).concat(Date.now()).slice(-500);
        Store.save();
        if (ui.view === "home") $("#home-stat").textContent =
          (Store.state.playLog || []).filter((ts) => new Date(ts).toDateString() === new Date().toDateString()).length + " faixas hoje";
      }
      pushPresence(true);
    });
    audio.addEventListener("pause", () => {
      $("#icon-play").classList.remove("hidden"); $("#icon-pause").classList.add("hidden");
      pushPresence(true);
    });
    audio.addEventListener("error", () => { toast("Não foi possível reproduzir esta faixa."); });
    Engine.onEnded = nextTrack;

    /* shuffle */
    const sh = $("#btn-shuffle");
    sh.classList.toggle("active", Store.state.shuffle);
    sh.addEventListener("click", () => {
      Store.set("shuffle", !Store.state.shuffle);
      sh.classList.toggle("active", Store.state.shuffle);
      toast(Store.state.shuffle ? "Aleatório ligado" : "Aleatório desligado");
    });

    /* tema */
    $("#btn-theme").addEventListener("click", () => {
      const cur = Store.state.theme === "dark" ? "light" : "dark";
      Store.set("theme", cur);
      document.body.classList.toggle("light", cur === "light");
    });

    /* EQ */
    $("#btn-eq").addEventListener("click", toggleEq);
    $("#btn-eq2").addEventListener("click", toggleEq);
    $("#btn-eq-close").addEventListener("click", () => $("#eq-panel").classList.add("hidden"));

    /* visual */
    $("#btn-visual").addEventListener("click", toggleVisual);
    $("#btn-visual2").addEventListener("click", toggleVisual);
    $("#btn-visual-close").addEventListener("click", () => {
      $("#visual-overlay").classList.add("hidden");
      visualOn = false;
    });

    /* arquivos locais */
    const fileInput = $("#file-input");
    fileInput.addEventListener("change", (e) => addLocalFiles(e.target.files));
    const dz = $("#dropzone");
    ["dragenter", "dragover"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add("drag"); }));
    ["dragleave", "drop"].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove("drag"); }));
    dz.addEventListener("drop", (e) => { if (e.dataTransfer.files) addLocalFiles(e.dataTransfer.files); });

    /* teclado */
    document.addEventListener("keydown", (e) => {
      if (Store.state.keyboard === false) return;
      const tag = (e.target.tagName || "").toLowerCase();
      const typing = tag === "input" || tag === "textarea" || e.target.isContentEditable;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); return; }
      if (e.key === "Escape") {
        if (!closeTopModal() && document.body.classList.contains("mini")) toggleMini(false);
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "/" && !typing) { e.preventDefault(); $("#search-input").focus(); return; }
      if (typing) return;
      const key = e.key.toLowerCase();
      if (e.code === "Space") { e.preventDefault(); $("#btn-play").click(); }
      else if (e.key === "ArrowRight" && e.shiftKey) nextTrack();
      else if (e.key === "ArrowLeft" && e.shiftKey) prevTrack();
      else if (e.key === "ArrowRight") Engine.seek(Engine.currentTime + 5);
      else if (e.key === "ArrowLeft") Engine.seek(Engine.currentTime - 5);
      else if (e.key === "ArrowUp") { const v = Math.min(1, (parseFloat($("#volume").value) + 0.05)); $("#volume").value = v; Engine.setVolume(v); Store.set("volume", v); }
      else if (e.key === "ArrowDown") { const v = Math.max(0, (parseFloat($("#volume").value) - 0.05)); $("#volume").value = v; Engine.setVolume(v); Store.set("volume", v); }
      else if (key === "f") toggleFocus();
      else if (key === "l") $("#btn-like").click();
      else if (key === "m") muteToggle();
      else if (key === "v") { if ($("#visual-overlay").classList.contains("hidden")) toggleVisual(); }
      else if (e.key === "?") $("#shortcuts-modal").classList.remove("hidden");
    });
  }

  /* ============================================================
     EQUALIZADOR
     ============================================================ */
  function buildEqUI() {
    const wrap = $("#eq-bands");
    const bands = Engine.ready ? Engine.bandCount() : 10;
    const freqs = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
    const gains = Store.state.eqGains || new Array(10).fill(0);
    wrap.innerHTML = "";
    for (let i = 0; i < 10; i++) {
      const label = freqs[i] >= 1000 ? (freqs[i] / 1000) + "k" : freqs[i] + "";
      const band = document.createElement("div");
      band.className = "eq-band";
      band.innerHTML = `
        <input class="eq-slider" type="range" min="-12" max="12" step="0.5" value="${gains[i] || 0}" data-band="${i}">
        <label>${label}</label>`;
      wrap.appendChild(band);
    }
    $$(".eq-slider").forEach((sl) => sl.addEventListener("input", () => {
      const i = parseInt(sl.dataset.band, 10);
      const v = parseFloat(sl.value);
      Engine.setBand(i, v);
      const g = Store.state.eqGains.slice();
      g[i] = v;
      Store.set("eqGains", g);
      $("#eq-preset").value = "custom";
    }));
  }

  function toggleEq() {
    if (!Engine.ready) Engine.init(audio);
    const p = $("#eq-panel");
    p.classList.toggle("hidden");
    if (!p.classList.contains("hidden")) buildEqUI();
  }

  function wireEqPresets() {
    $("#eq-preset").addEventListener("change", (e) => {
      const name = e.target.value;
      if (name === "custom") return;
      const gains = Engine.preset(name);
      Engine.applyGains(gains);
      Store.set("eqGains", gains);
      Store.set("eqPreset", name);
      buildEqUI();
      // reflete nos sliders
      $$(".eq-slider").forEach((sl, i) => { sl.value = gains[i]; });
    });
    $("#btn-eq-reset").addEventListener("click", () => {
      Engine.applyGains(Engine.preset("flat"));
      Store.set("eqGains", Engine.preset("flat"));
      $("#eq-preset").value = "flat";
      buildEqUI();
    });
  }

  /* ============================================================
     VISUALIZADOR
     ============================================================ */
  let visualOn = false;
  let visualRAF = null;
  function toggleVisual() {
    if (!Engine.ready) Engine.init(audio);
    visualOn = !visualOn;
    $("#visual-overlay").classList.toggle("hidden", !visualOn);
    if (visualOn) {
      const canvas = $("#visual-canvas");
      const loop = () => {
        if (!visualOn) return;
        Engine.draw(canvas, visualOpts());
        visualRAF = requestAnimationFrame(loop);
      };
      loop();
    } else {
      cancelAnimationFrame(visualRAF);
    }
  }

  /* ============================================================
     SEEK PAINT
     ============================================================ */
  function paintSeek() {
    const dur = Engine.duration;
    const cur = Engine.currentTime;
    const buf = Engine.buffered;
    const pct = dur ? (cur / dur) * 100 : 0;
    const bpct = dur ? (buf / dur) * 100 : 0;
    $("#seek-fill").style.width = pct + "%";
    $("#seek-buffer").style.width = bpct + "%";
    $("#seek-knob").style.left = pct + "%";
    $("#time-cur").textContent = fmtTime(cur);
    $("#time-dur").textContent = fmtTime(dur);
  }

  /* ============================================================
     ARQUIVOS LOCAIS
     ============================================================ */
  function addLocalFiles(fileList) {
    const files = Array.from(fileList).filter((f) => f.type.startsWith("audio/") || /\.(mp3|flac|wav|m4a|ogg|aac|opus)$/i.test(f.name));
    if (!files.length) { toast("Nenhum arquivo de áudio válido."); return; }
    files.forEach((f) => {
      const url = URL.createObjectURL(f);
      const name = f.name.replace(/\.[^.]+$/, "");
      const track = {
        id: "loc_" + f.name + "_" + f.size,
        title: name,
        artist: "Arquivo local",
        album: "",
        art: "",
        dur: 0,
        preview: "",
        source: "local",
        url: url,
      };
      localTracks.push(track);
    });
    toast(files.length + " arquivo(s) adicionado(s)");
    if (ui.view === "local") renderLocal();
    if (ui.view === "library" && ui.libraryTab === "local") renderLibrary();
  }

  /* ============================================================
     QOL — paleta de comandos, sono, foco, mini player, drop global
     ============================================================ */
  function closeTopModal() {
    const order = ["palette-modal", "shortcuts-modal", "settings-modal", "discord-modal", "playlist-modal", "addpl-modal"];
    for (const id of order) {
      const el = $("#" + id);
      if (el && !el.classList.contains("hidden")) { el.classList.add("hidden"); return true; }
    }
    return false;
  }

  function toggleFocus(force) {
    const on = typeof force === "boolean" ? force : !document.body.classList.contains("focus");
    document.body.classList.toggle("focus", on);
    $("#btn-mini").classList.remove("hidden");
    toast(on ? "Modo foco ligado" : "Modo foco desligado");
  }

  function toggleMini(force) {
    const on = typeof force === "boolean" ? force : !document.body.classList.contains("mini");
    document.body.classList.toggle("mini", on);
    if (on) toast("Mini player — clique no ícone para voltar");
  }

  function muteToggle() {
    const v = parseFloat($("#volume").value) || 0;
    const next = v > 0 ? 0 : (Store.state.lastVolume || 0.8);
    if (v > 0) Store.set("lastVolume", v);
    $("#volume").value = next;
    $("#set-volume").value = next;
    $("#set-volume-val").textContent = Math.round(next * 100) + "%";
    Engine.setVolume(next);
    Store.set("volume", next);
  }

  function stopSleep(fired) {
    clearTimeout(sleepTimer);
    sleepTimer = null;
    sleepEndsAt = 0;
    $("#btn-sleep").classList.remove("armed");
    $("#sleep-label").textContent = "sleep";
    $("#sleep-menu").classList.add("hidden");
    if (fired) { Engine.pause(); toast("Temporizador encerrado — playback pausado"); }
  }

  function armSleep(minutes) {
    if (!minutes) { stopSleep(false); toast("Temporizador desligado"); return; }
    clearTimeout(sleepTimer);
    sleepEndsAt = Date.now() + minutes * 60000;
    sleepTimer = setTimeout(() => stopSleep(true), minutes * 60000);
    Store.set("sleepMinutes", minutes);
    $("#btn-sleep").classList.add("armed");
    $("#sleep-menu").classList.add("hidden");
    paintSleepLabel();
    toast("Vai parar em " + minutes + " min");
  }

  function paintSleepLabel() {
    if (!sleepEndsAt) { $("#sleep-label").textContent = "sleep"; return; }
    const left = Math.max(0, Math.ceil((sleepEndsAt - Date.now()) / 60000));
    $("#sleep-label").textContent = left + "m";
  }

  function goView(v) {
    showView(v);
    if (v === "home") renderHome();
    else if (v === "ytmusic") renderYtm();
    else if (v === "library") renderLibrary();
    else if (v === "local") renderLocal();
    else if (v === "search") $("#search-input").focus();
  }

  function openSettingsPane(name) {
    $("#btn-settings").click();
    $$(".settings-tab").forEach((t) => t.classList.toggle("active", t.dataset.set === name));
    $$(".settings-pane").forEach((p) => p.classList.toggle("active", p.dataset.pane === name));
  }

  function paletteCommands() {
    const typed = $("#palette-input").value.trim();
    const list = [];
    list.push(
      { icon: "⌂", label: "Ir para Início", hint: "view", run: () => goView("home") },
      { icon: "◉", label: "Abrir Catálogo", hint: "view", run: () => goView("ytmusic") },
      { icon: "⌕", label: "Abrir Busca", hint: "view", run: () => goView("search") },
      { icon: "♫", label: "Abrir Biblioteca", hint: "view", run: () => goView("library") },
      { icon: "▤", label: "Abrir Arquivos locais", hint: "view", run: () => goView("local") },
      { icon: "▶", label: Engine.isPlaying() ? "Pausar" : "Reproduzir", hint: "Espaço", run: () => $("#btn-play").click() },
      { icon: "⇥", label: "Próxima faixa", hint: "Shift+→", run: nextTrack },
      { icon: "⇤", label: "Faixa anterior", hint: "Shift+←", run: prevTrack },
      { icon: "♥", label: "Curtir faixa atual", hint: "L", run: () => $("#btn-like").click() },
      { icon: "≡", label: "Abrir equalizador", hint: "EQ", run: () => { if ($("#eq-panel").classList.contains("hidden")) toggleEq(); } },
      { icon: "∿", label: "Abrir visualizador", hint: "V", run: () => { if ($("#visual-overlay").classList.contains("hidden")) toggleVisual(); } },
      { icon: "▣", label: "Alternar modo foco", hint: "F", run: () => toggleFocus() },
      { icon: "▭", label: "Alternar mini player", hint: "mini", run: () => toggleMini() },
      { icon: "◑", label: "Adicionar ao playlist", hint: "fila", run: () => { const t = Store.currentTrack(); if (t) openAddPicker([t]); else toast("Nada tocando"); } },
      { icon: "⤨", label: "Alternar aleatório", hint: "shuffle", run: () => $("#btn-shuffle").click() },
      { icon: "×", label: "Limpar fila", hint: "queue", run: () => { Store.clearQueue(); renderQueue(); toast("Fila limpa"); } },
      { icon: "◐", label: "Alternar tema claro/escuro", hint: "tema", run: () => $("#btn-theme").click() },
      { icon: "☾", label: "Dormir em 15 min", hint: "sleep", run: () => armSleep(15) },
      { icon: "☾", label: "Dormir em 30 min", hint: "sleep", run: () => armSleep(30) },
      { icon: "☾", label: "Dormir em 60 min", hint: "sleep", run: () => armSleep(60) },
      { icon: "⊘", label: "Desligar temporizador", hint: "sleep", run: () => stopSleep(false) },
      { icon: "⚙", label: "Abrir configurações", hint: "settings", run: () => openSettingsPane("geral") },
      { icon: "↻", label: "Verificar atualizações", hint: "update", run: () => { openSettingsPane("atualizacoes"); doCheckUpdates(); } },
      { icon: "?", label: "Ver atalhos de teclado", hint: "ajuda", run: () => $("#shortcuts-modal").classList.remove("hidden") },
    );
    if (window.sonora && window.sonora.desktop && !$("#btn-discord").classList.contains("hidden")) {
      list.push({ icon: "◈", label: "Configurar Discord", hint: "RPC", run: () => $("#btn-discord").click() });
    }
    Store.state.playlists.slice(0, 8).forEach((p) => {
      list.push({ icon: "♫", label: "Playlist: " + p.name, hint: p.tracks.length + " faixas", run: () => openDetail("playlist", { id: p.id }) });
    });
    (Store.state.recent || []).slice(0, 6).forEach((t) => {
      list.push({ icon: "♪", label: t.title, hint: t.artist, run: () => playFromList([t], 0) });
    });
    if (typed) list.push({
      icon: "⌕", label: 'Buscar "' + typed + '"', hint: "catálogo",
      run: () => { showView("search"); $("#search-input").value = typed; ui.searchKind = "song"; renderSearch(typed); },
    });
    return list;
  }

  function renderPalette() {
    const term = $("#palette-input").value.trim().toLowerCase();
    let all = paletteCommands();
    if (term) all = all.filter((c) => (c.label + " " + (c.hint || "")).toLowerCase().includes(term));
    else all = all.slice(0, 14);
    ui.paletteItems = all.slice(0, 40);
    ui.paletteIndex = Math.min(ui.paletteIndex, Math.max(0, ui.paletteItems.length - 1));
    $("#palette-list").innerHTML = ui.paletteItems.length
      ? ui.paletteItems.map((c, i) => `
          <div class="palette-item ${i === ui.paletteIndex ? "selected" : ""}" data-pidx="${i}">
            <span class="pi-icon">${esc(c.icon || "·")}</span>
            <span class="pi-label">${esc(c.label)}</span>
            <span class="pi-hint">${esc(c.hint || "")}</span>
          </div>`).join("")
      : `<div class="palette-empty">Nada encontrado.</div>`;
  }

  function openPalette() {
    $("#palette-modal").classList.remove("hidden");
    $("#palette-input").value = "";
    ui.paletteIndex = 0;
    renderPalette();
    setTimeout(() => $("#palette-input").focus(), 30);
  }

  function runPalette(i) {
    const cmd = ui.paletteItems[i];
    $("#palette-modal").classList.add("hidden");
    if (cmd && typeof cmd.run === "function") cmd.run();
  }

  function wireQol() {
    $("#btn-palette").addEventListener("click", openPalette);
    $("#palette-modal").addEventListener("click", (e) => {
      if (e.target.id === "palette-modal") $("#palette-modal").classList.add("hidden");
    });
    $("#palette-input").addEventListener("input", () => { ui.paletteIndex = 0; renderPalette(); });
    $("#palette-list").addEventListener("click", (e) => {
      const item = e.target.closest("[data-pidx]");
      if (item) runPalette(parseInt(item.dataset.pidx, 10));
    });
    $("#palette-input").addEventListener("keydown", (e) => {
      if (e.key === "ArrowDown") { e.preventDefault(); ui.paletteIndex = Math.min(ui.paletteItems.length - 1, ui.paletteIndex + 1); renderPalette(); }
      else if (e.key === "ArrowUp") { e.preventDefault(); ui.paletteIndex = Math.max(0, ui.paletteIndex - 1); renderPalette(); }
      else if (e.key === "Enter") { e.preventDefault(); runPalette(ui.paletteIndex); }
      else if (e.key === "Escape") { e.preventDefault(); $("#palette-modal").classList.add("hidden"); }
    });

    $("#btn-shortcuts").addEventListener("click", () => $("#shortcuts-modal").classList.remove("hidden"));
    $("#btn-shortcuts-close").addEventListener("click", () => $("#shortcuts-modal").classList.add("hidden"));
    $("#shortcuts-modal").addEventListener("click", (e) => {
      if (e.target.id === "shortcuts-modal") $("#shortcuts-modal").classList.add("hidden");
    });

    $("#btn-focus").addEventListener("click", () => toggleFocus());
    $("#btn-mini").addEventListener("click", () => toggleMini());
    $("#now-art").addEventListener("click", () => { if ($("#visual-overlay").classList.contains("hidden")) toggleVisual(); });

    $("#btn-sleep").addEventListener("click", () => $("#sleep-menu").classList.toggle("hidden"));
    $("#sleep-menu").addEventListener("click", (e) => {
      const b = e.target.closest("[data-sleep]");
      if (b) armSleep(parseInt(b.dataset.sleep, 10));
    });
    document.addEventListener("pointerdown", (e) => {
      if (!e.target.closest("#sleep-menu") && !e.target.closest("#btn-sleep")) $("#sleep-menu").classList.add("hidden");
    });
    setInterval(paintSleepLabel, 15000);

    $("#status-pill").addEventListener("click", async () => {
      await Search.redetect();
      updateBackendStatus();
      toast("Backends verificados");
    });

    $("#set-density").addEventListener("change", (e) => { Store.set("density", e.target.value); applyAppearance(); });
    $("#set-accent").addEventListener("change", (e) => { Store.set("accent", e.target.value); applyAppearance(); });
    $("#set-focus").addEventListener("change", (e) => Store.set("startFocus", e.target.checked));
    $("#set-resume").addEventListener("change", (e) => Store.set("resume", e.target.checked));
    $("#set-playnext").addEventListener("change", (e) => {
      Store.set("playnext", e.target.checked);
      applyAppearance();
      if (ui.view === "home" || ui.view === "library" || ui.view === "local") refreshCurrentView();
    });

    const gd = $("#global-drop");
    document.addEventListener("dragenter", (e) => {
      if (!e.dataTransfer || !Array.from(e.dataTransfer.types || []).includes("Files")) return;
      e.preventDefault();
      dragDepth++;
      gd.classList.remove("hidden");
    });
    document.addEventListener("dragover", (e) => {
      if (gd.classList.contains("hidden")) return;
      e.preventDefault();
    });
    document.addEventListener("dragleave", () => {
      dragDepth = Math.max(0, dragDepth - 1);
      if (!dragDepth) gd.classList.add("hidden");
    });
    document.addEventListener("drop", (e) => {
      if (gd.classList.contains("hidden")) return;
      e.preventDefault();
      dragDepth = 0;
      gd.classList.add("hidden");
      if (e.target.closest("#dropzone")) return;
      if (e.dataTransfer && e.dataTransfer.files) {
        addLocalFiles(e.dataTransfer.files);
        goView("local");
      }
    });
  }

  /* ============================================================
     BOOT
     ============================================================ */
  async function boot() {
    // tema, densidade, acento e modo de partida
    applyAppearance();

    // detecta backend de música completa
    const full = await Search.detect();

    // volume
    Engine.init(audio);
    audio.volume = Store.state.volume;
    Engine.setVolume(Store.state.volume);
    Engine.setBoost(Store.state.boost || 1);
    $("#volume").value = Store.state.volume;

    // EQ salvo
    applyEqEnabled();

    renderPlaylists();
    renderQueue();
    renderHome();

    wireEvents();
    wireEqPresets();
    wirePlaylists();
    wireSettings();
    wireUpdates();
    wireQol();
    wireDiscordUI();
    if (Store.state.showDiscordBtn === false && window.sonora && window.sonora.desktop) {
      $("#btn-discord").classList.add("hidden");
    }
    setInterval(() => pushPresence(false), 5000);
    // catálogo sempre fresco na abertura: limpa cache do backend e recarrega os lançamentos
    if (Search.ytm) {
      Search.ytmRefresh()
        .then(() => { if (ui.view === "ytm") renderYtm(); })
        .catch(() => {});
    }

    // modo completo: esconde abas de artista/álbum (backend entrega faixas inteiras)
    if (full) {
      $$(".tab[data-kind]").forEach((t) => { if (t.dataset.kind !== "song") t.classList.add("hidden"); });
    }
    if (Search.ytm) {
      $("#status-pill").textContent = "YouTube Music";
      $("#status-pill").title = "Catálogo do YouTube Music — faixas completas";
      ytmAccountUI();
    } else if (full) {
      $("#status-pill").textContent = "completo";
      $("#status-pill").title = "Faixas completas via backend local";
    } else {
      $("#status-pill").textContent = "prévias";
      $("#status-pill").title = "Sem backend — prévias de 30s do iTunes";
    }

    // restaura faixa atual (metadata apenas; sem autoplay)
    const cur = Store.currentTrack();
    if (cur) {
      updateNowPlaying(cur);
      const url = playUrl(cur);
      if (url) {
        const saved = Store.state.resume ? (Store.state.positions || {})[cur.id] : 0;
        resumeTarget = saved > 1 ? saved : null;
        Engine.load(url);
      }
      $("#btn-like").classList.toggle("active", Store.isLiked(cur));
    }

    // aquece o motor de áudio no primeiro gesto
    const warm = () => { Engine.resume(); document.removeEventListener("pointerdown", warm); };
    document.addEventListener("pointerdown", warm);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
