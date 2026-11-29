/* ============================================================
   SONORA — store.js
   Estado central + persistência em localStorage.
   Playlists completas: criar, renomear, duplicar, reordernar,
   importar/exportar e configurações persistentes.
   ============================================================ */
(function () {
  "use strict";

  const KEY = "sonora.state.v1";

  const DEFAULTS = {
    liked: [],
    recent: [],
    playlists: [],
    queue: [],
    queueIndex: -1,
    volume: 0.8,
    shuffle: false,
    theme: "dark",

    // interface (QOL)
    density: "normal",
    accent: "neutral",
    startFocus: false,
    playnext: false,
    resume: false,
    positions: {},
    playLog: [],
    sleepMinutes: 0,
    openLog: true,
    openLogNotice: false,
    wallpaper: true,
    wallpaperNotice: false,

    // reprodução
    autoplaySelect: true,
    autoNext: true,
    boost: 1,

    // equalizador / visualizador
    eqPreset: "flat",
    eqGains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    eqEnabled: true,
    visualStyle: "bars",
    visualIntensity: 1,
    visualPalette: "auto",
    autoVisual: false,

    // interface
    showDiscordBtn: true,
    keyboard: true,
    toasts: true,
    chartCountry: "BR",
    resultLimit: 30,

    // discord
    discordShowTime: true,
    discordShowArt: true,
    discordOnlyPlaying: false,

    // backends
    enableYtm: true,
    enableYt: true,
  };

  function clone(o) { return JSON.parse(JSON.stringify(o)); }

  let state = load();

  function load() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return clone(DEFAULTS);
      const parsed = JSON.parse(raw);
      return Object.assign(clone(DEFAULTS), parsed);
    } catch (e) {
      console.warn("[store] falha ao carregar, usando padrão", e);
      return clone(DEFAULTS);
    }
  }

  let saveTimer = null;
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(KEY, JSON.stringify(state));
      } catch (e) {
        console.warn("[store] falha ao salvar", e);
      }
    }, 100);
  }
  function flush() {
    clearTimeout(saveTimer);
    try { localStorage.setItem(KEY, JSON.stringify(state)); } catch (e) {}
  }

  function uid(prefix) {
    return (prefix || "id") + "_" + Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-4);
  }

  function normalizePlaylist(p) {
    if (!p || typeof p !== "object") return null;
    return {
      id: p.id || uid("pl"),
      name: String(p.name || "Playlist"),
      description: String(p.description || ""),
      cover: String(p.cover || ""),
      tracks: Array.isArray(p.tracks) ? p.tracks.filter((t) => t && t.id) : [],
      createdAt: p.createdAt || Date.now(),
    };
  }

  const Store = {
    get state() { return state; },
    save,
    flush,

    /* ---------- curtidas ---------- */
    isLiked(track) {
      return !!track && state.liked.some((t) => t.id === track.id);
    },
    toggleLike(track) {
      if (!track) return false;
      const i = state.liked.findIndex((t) => t.id === track.id);
      if (i >= 0) { state.liked.splice(i, 1); save(); return false; }
      state.liked.unshift(track);
      save();
      return true;
    },

    /* ---------- recentes ---------- */
    addRecent(track) {
      if (!track || !track.id) return;
      state.recent = state.recent.filter((t) => t.id !== track.id);
      state.recent.unshift(track);
      if (state.recent.length > 40) state.recent.length = 40;
      save();
    },
    clearRecent() { state.recent = []; save(); },

    /* ---------- fila ---------- */
    setQueue(tracks, startIndex) {
      state.queue = (tracks || []).slice();
      state.queueIndex = typeof startIndex === "number" ? startIndex : 0;
      save();
    },
    enqueue(track) {
      if (!track) return;
      state.queue.push(track);
      if (state.queueIndex < 0) state.queueIndex = 0;
      save();
    },
    enqueueMany(tracks) {
      (tracks || []).forEach((t) => state.queue.push(t));
      if (state.queueIndex < 0 && state.queue.length) state.queueIndex = 0;
      save();
    },
    clearQueue() { state.queue = []; state.queueIndex = -1; save(); },
    currentTrack() { return state.queue[state.queueIndex] || null; },
    nextIndex() {
      if (!state.queue.length) return -1;
      if (state.shuffle) {
        if (state.queue.length === 1) return 0;
        let n;
        do { n = Math.floor(Math.random() * state.queue.length); } while (n === state.queueIndex);
        return n;
      }
      return (state.queueIndex + 1) % state.queue.length;
    },
    prevIndex() {
      if (!state.queue.length) return -1;
      if (state.shuffle) return this.nextIndex();
      return (state.queueIndex - 1 + state.queue.length) % state.queue.length;
    },

    /* ---------- playlists ---------- */
    createPlaylist(name, tracks, description) {
      const pl = normalizePlaylist({
        name: name || "Nova playlist",
        description: description || "",
        tracks: tracks || [],
      });
      state.playlists.push(pl);
      save();
      return pl;
    },
    deletePlaylist(id) {
      state.playlists = state.playlists.filter((p) => p.id !== id);
      save();
    },
    getPlaylist(id) {
      return state.playlists.find((p) => p.id === id) || null;
    },
    renamePlaylist(id, name) {
      const pl = this.getPlaylist(id);
      if (!pl || !name) return false;
      pl.name = String(name).trim() || pl.name;
      save();
      return true;
    },
    setPlaylistMeta(id, meta) {
      const pl = this.getPlaylist(id);
      if (!pl) return false;
      if (typeof meta.description === "string") pl.description = meta.description;
      if (typeof meta.cover === "string") pl.cover = meta.cover;
      save();
      return true;
    },
    duplicatePlaylist(id) {
      const pl = this.getPlaylist(id);
      if (!pl) return null;
      const copy = normalizePlaylist({
        name: pl.name + " (cópia)",
        description: pl.description,
        cover: pl.cover,
        tracks: pl.tracks.slice(),
      });
      state.playlists.push(copy);
      save();
      return copy;
    },
    movePlaylist(id, delta) {
      const i = state.playlists.findIndex((p) => p.id === id);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= state.playlists.length) return false;
      const item = state.playlists[i];
      state.playlists[i] = state.playlists[j];
      state.playlists[j] = item;
      save();
      return true;
    },
    addToPlaylist(id, track) {
      const pl = this.getPlaylist(id);
      if (!pl || !track || !track.id) return false;
      if (pl.tracks.some((t) => t.id === track.id)) return false;
      pl.tracks.push(track);
      save();
      return true;
    },
    addTracksToPlaylist(id, tracks) {
      const pl = this.getPlaylist(id);
      if (!pl) return 0;
      let added = 0;
      (tracks || []).forEach((t) => {
        if (t && t.id && !pl.tracks.some((x) => x.id === t.id)) { pl.tracks.push(t); added++; }
      });
      if (added) save();
      return added;
    },
    removeFromPlaylist(id, trackId) {
      const pl = this.getPlaylist(id);
      if (!pl) return;
      pl.tracks = pl.tracks.filter((t) => t.id !== trackId);
      save();
    },
    moveTrackInPlaylist(id, from, to) {
      const pl = this.getPlaylist(id);
      if (!pl || to < 0 || to >= pl.tracks.length || from < 0 || from >= pl.tracks.length) return false;
      const item = pl.tracks[from];
      pl.tracks[from] = pl.tracks[to];
      pl.tracks[to] = item;
      save();
      return true;
    },
    exportPlaylist(id) {
      const pl = this.getPlaylist(id);
      return pl ? clone(pl) : null;
    },
    importPlaylist(data) {
      const pl = normalizePlaylist(data);
      if (!pl) return null;
      pl.id = uid("pl");
      state.playlists.push(pl);
      save();
      return pl;
    },

    /* ---------- dados ---------- */
    exportData() {
      return clone(state);
    },
    importData(data) {
      if (!data || typeof data !== "object") return false;
      state = Object.assign(clone(DEFAULTS), data);
      state.playlists = (state.playlists || []).map(normalizePlaylist).filter(Boolean);
      flush();
      return true;
    },
    reset() {
      state = clone(DEFAULTS);
      flush();
    },

    /* ---------- settings ---------- */
    set(key, val) { state[key] = val; save(); },
  };

  window.Store = Store;
})();
