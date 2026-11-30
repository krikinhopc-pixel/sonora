/* ============================================================
   SONORA — search.js
   Camada de catálogo.
   - Modo COMPLETO: backend local (/api/search) via yt-dlp => faixas inteiras.
   - Fallback: iTunes Search API (JSONP) => prévias de 30s.
   Track: { id, title, artist, album, art, dur(ms), preview, stream, source, url }
   ============================================================ */
(function () {
  "use strict";

  let cbId = 0;

  /* ---------- iTunes JSONP (fallback) ---------- */
  function jsonp(url) {
    return new Promise((resolve, reject) => {
      const name = "__sonora_cb_" + ++cbId;
      const script = document.createElement("script");
      let done = false;
      const timer = setTimeout(() => { if (done) return; done = true; cleanup(); reject(new Error("timeout iTunes")); }, 12000);
      function cleanup() { clearTimeout(timer); delete window[name]; script.remove(); }
      window[name] = (data) => { if (done) return; done = true; cleanup(); resolve(data); };
      script.onerror = () => { if (done) return; done = true; cleanup(); reject(new Error("erro de rede")); };
      script.src = url + (url.includes("?") ? "&" : "?") + "callback=" + name;
      document.head.appendChild(script);
    });
  }

  function bigArt(url, size) {
    if (!url) return "";
    return url.replace(/\/\d+x\d+bb\./, "/" + (size || 400) + "x" + (size || 400) + "bb.");
  }

  function normalize(item) {
    if (!item) return null;
    return {
      id: "it_" + (item.trackId || item.collectionId || item.artistId),
      title: item.trackName || item.collectionName || item.artistName || "Sem título",
      artist: item.artistName || "Desconhecido",
      album: item.collectionName || "",
      art: bigArt(item.artworkUrl100, 400),
      dur: item.trackTimeMillis || 0,
      preview: item.previewUrl || "",
      stream: "",
      source: "itunes",
      url: "",
    };
  }
  function normalizeArtist(item) {
    return { id: "ar_" + item.artistId, name: item.artistName, genre: item.primaryGenreName || "", source: "itunes" };
  }
  function normalizeAlbum(item) {
    return {
      id: "al_" + item.collectionId, title: item.collectionName, artist: item.artistName,
      art: bigArt(item.artworkUrl100, 400), year: (item.releaseDate || "").slice(0, 4), source: "itunes",
    };
  }

  const ITUNES = "https://itunes.apple.com";

  const YTM_BASE = location.protocol + "//" + location.hostname + ":8788";

  const Search = {
    backend: false,   // backend ytsearch (2o plano)
    ytm: false,       // backend YouTube Music (1o plano)
    account: false,   // conta Google logada no YTM
    ytmInfo: null,
    _detected: false,

    async ytmGet(path) {
      const r = await fetch(YTM_BASE + "/api/ytm" + path, { cache: "no-store" });
      const j = await r.json();
      if (j.error) throw new Error(j.error);
      // stream é relativo ao backend 8788, não à página 8787
      const fix = (t) => {
        if (t && typeof t.stream === "string" && t.stream.startsWith("/")) {
          t.stream = YTM_BASE + t.stream;
        }
        return t;
      };
      if (Array.isArray(j.results)) j.results.forEach(fix);
      if (Array.isArray(j.tracks)) j.tracks.forEach(fix);
      if (Array.isArray(j.songs)) j.songs.forEach(fix);
      if (Array.isArray(j.videos)) j.videos.forEach(fix);
      if (Array.isArray(j.latest)) j.latest.forEach(fix);
      if (j.sections) Object.values(j.sections).forEach((arr) => (arr || []).forEach(fix));
      return j;
    },

    /* pinga os backends uma vez */
    async detect() {
      if (this._detected) return this.ytm || this.backend;
      this._detected = true;
      const st = (window.Store && window.Store.state) || {};

      // YouTube Music (porta 8788)
      if (st.enableYtm !== false) {
        try {
          const j = await this.ytmGet("/health");
          if (j.ytmusic && j.ytdlp) {
            this.ytm = true;
            this.account = !!j.account;
            this.ytmInfo = j;
            return true;
          }
        } catch (e) { /* sem backend YTM */ }
      }

      // ytsearch genérico (porta 8787)
      if (st.enableYt !== false) {
        try {
          const r = await fetch("/api/health", { cache: "no-store" });
          if (r.ok) {
            const j = await r.json();
            this.backend = !!j.ytdlp;
          }
        } catch (e) { this.backend = false; }
      }
      return this.ytm || this.backend;
    },

    /* força uma nova detecção (usado pelas configurações) */
    async redetect() {
      this._detected = false;
      this.ytm = false;
      this.backend = false;
      this.account = false;
      this.ytmInfo = null;
      return this.detect();
    },

    /* busca no backend: faixas COMPLETAS */
    async ytSearch(term, limit) {
      const r = await fetch("/api/search?q=" + encodeURIComponent(term) + "&limit=" + (limit || 30));
      if (!r.ok) {
        let msg = "busca falhou";
        try { const j = await r.json(); if (j.error) msg = j.error; } catch (e) {}
        throw new Error(msg);
      }
      const data = await r.json();
      return (data.results || []).map((x) => ({
        id: "yt_" + x.id,
        title: x.title,
        artist: x.artist,
        album: "",
        art: x.thumb,
        dur: (x.duration || 0) * 1000,
        preview: "",
        stream: "/api/stream?id=" + encodeURIComponent(x.id),
        source: "yt",
        url: "",
      }));
    },

    /* API única usada pelo app */
    async query(term, kind, limit) {
      if (!term || !term.trim()) return [];
      if (this.ytm) {
        const k = kind === "artist" ? "artist" : kind === "album" ? "album" : "song";
        const j = await this.ytmGet("/search?q=" + encodeURIComponent(term) +
          "&limit=" + (limit || 30) + "&kind=" + k);
        return j.results || [];
      }
      if (this.backend) {
        // backend só entrega faixas completas; artistas/álbuns caem como músicas
        return this.ytSearch(term, limit);
      }
      // fallback iTunes (prévias)
      const params = new URLSearchParams({
        term: term.trim(), media: "music", limit: String(limit || 30), country: "US",
      });
      const entity = kind === "artist" ? "musicArtist" : kind === "album" ? "album" : "song";
      params.set("entity", entity);
      const data = await jsonp(ITUNES + "/search?" + params.toString());
      const results = data.results || [];
      if (kind === "artist") return results.map(normalizeArtist);
      if (kind === "album") return results.map(normalizeAlbum);
      return results.filter((r) => r.wrapperType === "track" && r.previewUrl).map(normalize);
    },

    /* detalhe de álbum (fallback iTunes) */
    async albumTracks(collectionId, artHint) {
      const id = String(collectionId).replace(/^al_/, "");
      const params = new URLSearchParams({ id, entity: "song", limit: "60", country: "US" });
      const data = await jsonp(ITUNES + "/lookup?" + params.toString());
      return (data.results || [])
        .filter((r) => r.wrapperType === "track" && r.previewUrl)
        .map((r) => { const t = normalize(r); if (!t.art && artHint) t.art = artHint; return t; });
    },

    /* detalhe de artista (fallback iTunes) */
    async artistTracks(artistId, artHint) {
      const id = String(artistId).replace(/^ar_/, "");
      const params = new URLSearchParams({ id, entity: "song", limit: "40", country: "US" });
      const data = await jsonp(ITUNES + "/lookup?" + params.toString());
      return (data.results || [])
        .filter((r) => r.wrapperType === "track" && r.previewUrl)
        .map((r) => { const t = normalize(r); if (!t.art && artHint) t.art = artHint; return t; });
    },

    /* ---------- YouTube Music ---------- */
    ytmHome()       { return this.ytmGet("/home"); },
    ytmCharts(country) { return this.ytmGet("/charts?country=" + encodeURIComponent(country || "BR")); },
    ytmPlaylists()  { return this.ytmGet("/playlists"); },
    ytmPlaylist(id) { return this.ytmGet("/playlist?id=" + encodeURIComponent(id)); },
    ytmAlbum(id)    { return this.ytmGet("/album?id=" + encodeURIComponent(id)); },
    ytmArtist(id)   { return this.ytmGet("/artist?id=" + encodeURIComponent(id)); },
    ytmArtistAll(id) { return this.ytmGet("/artist/tracks?id=" + encodeURIComponent(id)); },
    ytmRefresh()    { return this.ytmGet("/refresh?ts=" + Date.now()); },
    ytmSongs()      { return this.ytmGet("/library"); },
    ytmLiked()      { return this.ytmGet("/liked"); },
    ytmHistory()    { return this.ytmGet("/history"); },
    ytmAuth()       { return this.ytmGet("/auth/status"); },
    async ytmLogin() {
      // setup() é interativo no terminal do servidor; aqui só dispara e informa
      const r = await fetch(YTM_BASE + "/api/ytm/auth/start", { cache: "no-store" });
      const j = await r.json();
      if (j.error) throw new Error(j.error);
      return j;
    },
    async ytmLogout() { return this.ytmGet("/auth/status?action=logout"); },
  };

  window.Search = Search;
})();
