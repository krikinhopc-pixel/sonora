/* ============================================================
   SONORA — engine.js
   Grafo de áudio: <audio> -> EQ (10 bandas) -> gain -> analyser -> saída.
   Também expõe o render do visualizador.
   ============================================================ */
(function () {
  "use strict";

  const FREQS = [32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];

  const PRESETS = {
    flat:       [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    bass:       [7, 6, 4, 2, 0, 0, -1, 0, 1, 1],
    vocal:      [-1, -1, 0, 2, 4, 4, 3, 1, 0, -1],
    rock:       [5, 4, 2, 0, -1, 0, 2, 3, 4, 4],
    electronic: [6, 5, 3, 0, -1, 1, 2, 3, 4, 4],
  };

  const Engine = {
    ready: false,
    ctx: null,
    source: null,
    filters: [],
    master: null,
    analyser: null,
    audio: null,
    _playing: false,
    onEnded: null,
    _freqData: null,
    _timeData: null,
    boost: 1,

    init(audioEl) {
      if (this.ready) return;
      this.audio = audioEl;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      this.ctx = new Ctx();

      this.source = this.ctx.createMediaElementSource(audioEl);

      this.filters = FREQS.map((f) => {
        const bq = this.ctx.createBiquadFilter();
        bq.type = "peaking";
        bq.frequency.value = f;
        bq.Q.value = 1.0;
        bq.gain.value = 0;
        return bq;
      });

      this.master = this.ctx.createGain();
      this.master.gain.value = 1;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      this.analyser.smoothingTimeConstant = 0.82;
      this._freqData = new Uint8Array(this.analyser.frequencyBinCount);
      this._timeData = new Uint8Array(this.analyser.fftSize);

      // encadeia
      let node = this.source;
      this.filters.forEach((f) => { node.connect(f); node = f; });
      node.connect(this.master);
      this.master.connect(this.analyser);
      this.analyser.connect(this.ctx.destination);

      this.ready = true;

      audioEl.addEventListener("play", () => { this._playing = true; });
      audioEl.addEventListener("pause", () => { this._playing = false; });
      audioEl.addEventListener("ended", () => {
        this._playing = false;
        if (typeof this.onEnded === "function") this.onEnded();
      });
    },

    resume() {
      // navegadores suspendem o contexto até um gesto do usuário
      if (this.ctx && this.ctx.state === "suspended") this.ctx.resume();
    },

    load(url) {
      this.audio.src = url;
      this.audio.load();
    },

    async play() {
      if (!this.ready) return;
      this.resume();
      try { await this.audio.play(); }
      catch (e) { console.warn("[engine] play bloqueado:", e.message); }
    },

    pause() { this.audio.pause(); },
    isPlaying() { return this._playing; },

    toggle() {
      if (this.isPlaying()) this.pause();
      else this.play();
    },

    seek(t) { if (isFinite(t)) this.audio.currentTime = t; },
    get currentTime() { return this.audio.currentTime || 0; },
    get duration() { return this.audio.duration || 0; },
    get buffered() {
      const a = this.audio;
      if (!a.buffered.length) return 0;
      try { return a.buffered.end(a.buffered.length - 1); } catch (e) { return 0; }
    },

    setVolume(v) {
      const vol = Math.max(0, Math.min(1, v));
      this.audio.volume = vol;
      if (this.master) this.master.gain.value = vol * (this.boost || 1);
    },

    setBoost(v) {
      this.boost = Math.max(0.5, Math.min(3, Number(v) || 1));
      if (this.master) this.master.gain.value = this.audio.volume * this.boost;
    },

    /* ---------- EQ ---------- */
    bandCount() { return FREQS.length; },
    bandFreq(i) { return FREQS[i]; },
    setBand(i, db) {
      if (this.filters[i]) this.filters[i].gain.value = db;
    },
    applyGains(gains) {
      gains.forEach((g, i) => this.setBand(i, g));
    },
    preset(name) {
      return PRESETS[name] ? PRESETS[name].slice() : PRESETS.flat.slice();
    },

    /* ---------- visualizador ---------- */
    freqData() {
      if (!this.analyser) return this._freqData || new Uint8Array(0);
      this.analyser.getByteFrequencyData(this._freqData);
      return this._freqData;
    },

    draw(canvas, opts) {
      opts = opts || {};
      const style = opts.style || "bars";
      const power = Math.max(0.2, Number(opts.intensity) || 1);
      const palettes = {
        auto:   ["#31e0b8", "#7c5cff", "#ff5c7a"],
        purple: ["#b45cff", "#7c5cff", "#3a2a9c"],
        green:  ["#31e0b8", "#1f8a9c", "#0f4a52"],
        pink:   ["#ff5c7a", "#ff9a5c", "#7c2a55"],
      };
      const pal = palettes[opts.palette] || palettes.auto;

      const ctx2d = canvas.getContext("2d");
      const dpr = window.devicePixelRatio || 1;
      const W = canvas.clientWidth, H = canvas.clientHeight;
      if (canvas.width !== W * dpr || canvas.height !== H * dpr) {
        canvas.width = W * dpr;
        canvas.height = H * dpr;
      }
      ctx2d.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx2d.clearRect(0, 0, W, H);

      const grad = ctx2d.createLinearGradient(0, 0, W, H);
      grad.addColorStop(0, pal[0]);
      grad.addColorStop(0.5, pal[1]);
      grad.addColorStop(1, pal[2]);
      ctx2d.fillStyle = grad;
      ctx2d.strokeStyle = grad;
      ctx2d.shadowColor = pal[1];
      ctx2d.shadowBlur = 14 * power;

      const data = this.freqData();
      if (!data || !data.length) {
        const t = performance.now() / 700;
        for (let i = 0; i < 48; i++) {
          const h = ((Math.sin(t + i * 0.4) * 0.5 + 0.5) * H * 0.25 + 10) * power;
          const bw = W / 48 - 3;
          ctx2d.fillRect(i * (bw + 3), H / 2 - h / 2, bw, h);
        }
        return;
      }

      if (style === "wave") {
        if (!this._timeData) this._timeData = new Uint8Array(this.analyser.fftSize);
        this.analyser.getByteTimeDomainData(this._timeData);
        const td = this._timeData;
        ctx2d.lineWidth = 3;
        ctx2d.beginPath();
        for (let i = 0; i < td.length; i++) {
          const x = (i / (td.length - 1)) * W;
          const v = (td[i] - 128) / 128;
          const y = H / 2 + v * H * 0.42 * power;
          if (i === 0) ctx2d.moveTo(x, y); else ctx2d.lineTo(x, y);
        }
        ctx2d.stroke();
        return;
      }

      if (style === "rings") {
        const cx = W / 2, cy = H / 2;
        const base = Math.min(W, H) * 0.13;
        const rings = 5;
        ctx2d.lineWidth = Math.max(3, Math.min(W, H) * 0.012);
        for (let r = 0; r < rings; r++) {
          const idx = Math.floor((r / rings) * data.length * 0.6);
          const amp = (data[idx] || 0) / 255;
          const radius = base + r * (Math.min(W, H) * 0.075) + amp * 26 * power;
          ctx2d.beginPath();
          ctx2d.arc(cx, cy, radius, 0, Math.PI * 2);
          ctx2d.stroke();
        }
        return;
      }

      // barras (padrão)
      const bars = 96;
      const step = Math.max(1, Math.floor(data.length / bars));
      const gap = 2;
      const bw = (W - (bars - 1) * gap) / bars;
      for (let i = 0; i < bars; i++) {
        let v = 0;
        for (let j = 0; j < step; j++) v += data[i * step + j];
        v = v / step / 255;
        const h = Math.max(2, v * H * 0.9 * power);
        const x = i * (bw + gap);
        ctx2d.fillRect(x, H / 2 - h / 2, bw, h);
      }
    },
  };

  window.Engine = Engine;
})();
