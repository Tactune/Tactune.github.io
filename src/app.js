(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  /* ---------------- Zustand ---------------- */
  const S = {
    notes: [], bpm: 100, L: 4, key: 0, title: '', pos: 0, start: 0, end: 1, playing: false,
    showNames: true, showR: true, showL: true, vol: 0.8, next: 0, fx: 0, maxDur: 1, imp: null, demo: true
  };
  const SHARP_N = ['C', 'Cis', 'D', 'Dis', 'E', 'F', 'Fis', 'G', 'Gis', 'A', 'Ais', 'H'];
  const FLAT_N = ['C', 'Des', 'D', 'Es', 'E', 'F', 'Ges', 'G', 'As', 'A', 'B', 'H'];
  const MAJ = ['Ces', 'Ges', 'Des', 'As', 'Es', 'B', 'F', 'C', 'G', 'D', 'A', 'E', 'H', 'Fis', 'Cis'];
  const MIN = ['as', 'es', 'b', 'f', 'c', 'g', 'd', 'a', 'e', 'h', 'fis', 'cis', 'gis', 'dis', 'ais'];
  const pcName = (m, k) => (k < 0 ? FLAT_N : SHARP_N)[((m % 12) + 12) % 12];
  const isBlack = m => [1, 3, 6, 8, 10].includes(((m % 12) + 12) % 12);
  const LOOK = 3.2; // Sekunden Vorschau

  /* ---------------- Klang ---------------- */
  const SAL = window.makeSalamander ? window.makeSalamander({ base: 'sounds/salamander-grand-piano/', onStatus: (s, i) => salStatus(s, i) }) : null;
  const Snd = {
    ctx: null,
    init() {
      if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      const c = this.ctx = new AC();
      this.master = c.createGain(); this.master.gain.value = S.vol;
      const comp = c.createDynamicsCompressor(); comp.threshold.value = -16; comp.ratio.value = 3.5; comp.attack.value = 0.004; comp.release.value = 0.25;
      this.bus = c.createGain(); this.bus.gain.value = 1;
      const conv = c.createConvolver(), len = Math.floor(c.sampleRate * 1.7), buf = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2); }
      conv.buffer = buf;
      const wet = c.createGain(); wet.gain.value = 0.16;
      this.bus.connect(this.master); this.bus.connect(conv); conv.connect(wet); wet.connect(this.master);
      this.master.connect(comp); comp.connect(c.destination);
      const nb = c.createBuffer(1, Math.floor(c.sampleRate * 0.05), c.sampleRate), nd = nb.getChannelData(0);
      for (let i = 0; i < nd.length; i++) nd[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / nd.length, 2);
      this.noise = nb;
      this.initGrand(c);
      if (c.state === 'suspended') c.resume();
    },
    initGrand(c) {
      // Flügel: eigener Bus mit Korpus-Resonanz und Saal-Nachhall
      const gb = this.gbus = c.createGain(); gb.gain.value = 1;
      const body = c.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 280; body.Q.value = 0.9; body.gain.value = 2.5;
      const air = c.createBiquadFilter(); air.type = 'highshelf'; air.frequency.value = 6500; air.gain.value = -3;
      gb.connect(body); body.connect(air); air.connect(this.master);
      const len = Math.floor(c.sampleRate * 2.6), buf = c.createBuffer(2, len, c.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = buf.getChannelData(ch); let lp = 0;
        for (let i = 0; i < len; i++) {
          const t = i / c.sampleRate, env = Math.exp(-t * 2.6) * (1 - Math.exp(-t * 90));
          lp += ((Math.random() * 2 - 1) - lp) * (0.55 - 0.45 * Math.min(1, t / 1.2)); // dunkler werdender Nachhall
          d[i] = lp * env;
        }
        [0.011, 0.019, 0.031, 0.047].forEach((dt, j) => { const k = Math.floor(dt * c.sampleRate) + ch * 7; if (k < len) d[k] += (j % 2 ? -1 : 1) * 0.35 / (1 + j); });
      }
      const cv2 = c.createConvolver(); cv2.buffer = buf;
      const wet = c.createGain(); wet.gain.value = 0.26;
      air.connect(cv2); cv2.connect(wet); wet.connect(this.master);
      // Ausgang für die Salamander-Samples: trocken plus dezenter Raum
      this.salOut = c.createGain(); this.salOut.gain.value = 0.7;
      // Schutz nur für den Konzertflügel: Begrenzer + weiche Sättigung, damit große Akkorde bei hoher Anschlagsstärke nicht übersteuern
      const lim = c.createDynamicsCompressor(); lim.threshold.value = -5; lim.knee.value = 8; lim.ratio.value = 6; lim.attack.value = 0.005; lim.release.value = 0.2;
      const sat = c.createWaveShaper(), cur = new Float32Array(2049); for (let i = 0; i < 2049; i++) { const x = (i / 1024 - 1) * 2; cur[i] = Math.tanh(x) / Math.tanh(2) * 0.97; } sat.curve = cur;
      this.salOut.connect(lim); lim.connect(sat); sat.connect(this.master);
      this.salSend = c.createGain(); this.salSend.gain.value = 0.16; this.salSend.connect(cv2);
    },
    grand(m, when, dur, vel) {
      const c = this.ctx; if (!c) return;
      vel = Math.min(1, vel || 0.8);
      const f = 440 * Math.pow(2, (m - 69) / 12);
      const B = 0.00004 * Math.exp((m - 21) * 0.045);              // Inharmonizität der Saite
      const peak = 0.23 * (0.45 + vel * 0.75) * (m < 48 ? 1.25 : m > 88 ? 0.7 : 1);
      const out = c.createGain();
      const pan = c.createStereoPanner ? c.createStereoPanner() : null;
      if (pan) { pan.pan.value = clamp((m - 64) / 55, -0.6, 0.6); out.connect(pan); pan.connect(this.gbus); } else out.connect(this.gbus);
      const lp = c.createBiquadFilter(); lp.type = 'lowpass'; lp.Q.value = 0.3;
      lp.frequency.value = Math.min(16000, f * (3 + vel * 9) + 1200);
      lp.connect(out);
      const sus = Math.max(dur, 0.12), rel = when + sus + 0.05;
      const t60 = clamp(9 - (m - 21) * 0.085, 1.2, 9);              // Ausklang: tiefe Töne klingen lange
      out.gain.setValueAtTime(1, when);
      out.gain.setValueAtTime(1, rel);
      out.gain.setTargetAtTime(0.0001, rel, m < 50 ? 0.28 : m < 80 ? 0.17 : 0.1); // Dämpfer
      const stopAt = rel + 1.6;
      const hammer = 8;                                             // Anschlagpunkt 1/8 der Saite
      const nP = Math.min(16, Math.floor(9500 / f));
      const detune = [0, 0.9, -1.1];                                // Chor aus 3 Saiten (cent) für Schwebung
      const strings = m < 36 ? 1 : m < 48 ? 2 : 3;
      for (let s = 0; s < strings; s++) {
        const cents = detune[s] * (0.6 + vel * 0.4);
        const sg = c.createGain(); sg.gain.value = 1 / Math.sqrt(strings); sg.connect(lp);
        for (let k = 1; k <= nP; k++) {
          if (s > 0 && k > 6) break;                                // Schwebung nur in den unteren Teiltönen
          const fk = f * k * Math.sqrt(1 + B * k * k) * Math.pow(2, cents / 1200);
          if (fk > 12000) break;
          let amp = Math.abs(Math.sin(Math.PI * k / hammer)) / Math.pow(k, 0.85 + (1 - vel) * 0.9);
          if (k === 1) amp *= 0.9;
          if (amp < 0.004) continue;
          const o = c.createOscillator(), g = c.createGain();
          o.type = 'sine'; o.frequency.value = fk;
          const tau = t60 / (6.9 * (1 + 0.38 * (k - 1)));           // höhere Teiltöne klingen schneller ab
          const a0 = amp * peak;
          g.gain.setValueAtTime(0.0001, when);
          g.gain.linearRampToValueAtTime(a0, when + 0.003);
          g.gain.setTargetAtTime(a0 * 0.34, when + 0.003, Math.min(0.35, tau * 0.12) + 0.04); // schneller Vorklang
          g.gain.setTargetAtTime(0.0001, when + 0.4, tau);                                    // langer Ausklang
          o.connect(g); g.connect(sg); o.start(when); o.stop(stopAt);
        }
      }
      // Hammer: Filzgeräusch und tiefer Anschlagsknall
      const ns = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain();
      ns.buffer = this.noise; bp.type = 'bandpass'; bp.frequency.value = Math.min(4200, 600 + f * 2.2); bp.Q.value = 0.7;
      ng.gain.value = 0.5 * peak * vel * vel; ns.connect(bp); bp.connect(ng); ng.connect(out); ns.start(when);
      const th = c.createOscillator(), tg = c.createGain();
      th.type = 'sine'; th.frequency.setValueAtTime(Math.max(70, f * 0.5), when); th.frequency.exponentialRampToValueAtTime(55, when + 0.06);
      tg.gain.setValueAtTime(0.0001, when); tg.gain.linearRampToValueAtTime(0.16 * peak * vel, when + 0.002); tg.gain.exponentialRampToValueAtTime(0.0001, when + 0.09);
      th.connect(tg); tg.connect(out); th.start(when); th.stop(when + 0.12);
    },
    setVol(v) { if (this.master) this.master.gain.value = v; },
    mode: 'std',
    note(m, when, dur, vel) {
      if (this.mode !== 'grand') return this.noteStd(m, when, dur, vel);
      // Konzertflügel: Salamander-Samples, solange sie fehlen der synthetische Flügel als Rückfall
      if (SAL && SAL.state() !== 'missing' && SAL.play(this.ctx, this.salOut, this.salSend, m, when, dur, vel || 0.8)) return;
      this.grand(m, when, dur, vel);
    },
    noteStd(m, when, dur, vel) {
      const c = this.ctx; if (!c) return;
      vel = vel || 0.8;
      const f = 440 * Math.pow(2, (m - 69) / 12);
      const out = c.createGain(), lp = c.createBiquadFilter();
      lp.type = 'lowpass'; lp.frequency.value = Math.min(14000, f * 5 + 1500 + vel * 2500); lp.Q.value = 0.2;
      out.connect(lp); lp.connect(this.bus);
      const base = Math.max(0.6, 3.4 - (m - 21) * 0.03);
      const amps = [1, 0.58, 0.34, 0.2, 0.11, 0.06];
      const peak = 0.2 * vel * (m < 48 ? 1.2 : m > 84 ? 0.75 : 1);
      const rel = when + Math.max(dur, 0.14);
      out.gain.setValueAtTime(0.0001, when); out.gain.linearRampToValueAtTime(1, when + 0.005);
      out.gain.setValueAtTime(1, rel); out.gain.setTargetAtTime(0.0001, rel, 0.11);
      const stopAt = rel + 0.9;
      for (let k = 0; k < amps.length; k++) {
        if (f * (k + 1) > 9000) break;
        const o = c.createOscillator(), g = c.createGain();
        o.type = 'sine'; o.frequency.value = f * (k + 1) * Math.sqrt(1 + 0.00012 * (k + 1) * (k + 1));
        g.gain.setValueAtTime(amps[k] * peak, when);
        g.gain.exponentialRampToValueAtTime(0.0001, when + base / (1 + 0.9 * k));
        o.connect(g); g.connect(out); o.start(when); o.stop(Math.min(stopAt, when + base / (1 + 0.9 * k) + 0.1));
      }
      const ns = c.createBufferSource(), bp = c.createBiquadFilter(), ng = c.createGain();
      ns.buffer = this.noise; bp.type = 'bandpass'; bp.frequency.value = Math.min(5000, f * 3 + 800); bp.Q.value = 0.8;
      ng.gain.value = 0.35 * peak * vel; ns.connect(bp); bp.connect(ng); ng.connect(out); ns.start(when);
    }
  };

  /* ---------------- Tastatur-Geometrie ---------------- */
  const cv = $('cv'), ctx = cv.getContext('2d'), stage = $('stage');
  let W = 300, H = 300, DPR = 1;
  const kb = { lo: 48, hi: 84, whites: 0, ww: 20, off: 0, top: 200, h: 100, bh: 60, keys: {}, gradW: null, gradB: null };
  const HAND = { R: { base: '#ff9a62', hi: '#ffd2a3', glow: 'rgba(255,154,98,.75)' }, L: { base: '#46d1cb', hi: '#a8f0ec', glow: 'rgba(70,209,203,.75)' } };

  function computeRange() {
    let lo = 48, hi = 84;
    if (S.notes.length) { lo = Math.min(...S.notes.map(n => n.midi)) - 1; hi = Math.max(...S.notes.map(n => n.midi)) + 1; }
    lo = clamp(lo, 21, 108); hi = clamp(hi, 21, 108);
    while (isBlack(lo) && lo > 21) lo--; while (isBlack(hi) && hi < 108) hi++;
    const cnt = () => { let n = 0; for (let m = lo; m <= hi; m++) if (!isBlack(m)) n++; return n; };
    let guard = 0;
    while (cnt() < 22 && guard++ < 200) {
      if (lo > 21) { lo--; while (isBlack(lo) && lo > 21) lo--; }
      if (cnt() >= 22) break;
      if (hi < 108) { hi++; while (isBlack(hi) && hi < 108) hi++; }
      if (lo <= 21 && hi >= 108) break;
    }
    kb.lo = lo; kb.hi = hi;
  }
  function layout() {
    let n = 0; for (let m = kb.lo; m <= kb.hi; m++) if (!isBlack(m)) n++;
    kb.whites = n;
    kb.ww = Math.min(58, W / n); kb.off = (W - kb.ww * n) / 2;
    kb.h = clamp(kb.ww * 4.6, 92, H * 0.3); kb.top = H - kb.h; kb.bh = kb.h * 0.62;
    const bw = kb.ww * 0.62; kb.keys = {};
    let wi = 0;
    for (let m = kb.lo; m <= kb.hi; m++) {
      if (!isBlack(m)) { kb.keys[m] = { x: kb.off + wi * kb.ww, w: kb.ww, black: false }; wi++; }
      else kb.keys[m] = { x: kb.off + wi * kb.ww - bw / 2, w: bw, black: true };
    }
    let g = ctx.createLinearGradient(0, kb.top, 0, H); g.addColorStop(0, '#fbf7ef'); g.addColorStop(0.75, '#ece5d7'); g.addColorStop(1, '#cfc6b4'); kb.gradW = g;
    g = ctx.createLinearGradient(0, kb.top, 0, kb.top + kb.bh); g.addColorStop(0, '#3a3542'); g.addColorStop(0.85, '#15121a'); g.addColorStop(1, '#2a2530'); kb.gradB = g;
    kb.bg = ctx.createLinearGradient(0, 0, 0, kb.top); kb.bg.addColorStop(0, '#0f0d14'); kb.bg.addColorStop(1, '#1a1522');
  }
  function resize() {
    const r = stage.getBoundingClientRect();
    DPR = Math.min(2.5, window.devicePixelRatio || 1);
    W = Math.max(120, Math.round(r.width)); H = Math.max(160, Math.round(r.height));
    cv.width = W * DPR; cv.height = H * DPR; cv.style.width = W + 'px'; cv.style.height = H + 'px';
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    layout();
  }

  /* ---------------- Stück laden ---------------- */
  function lowerBound(t) { let a = 0, b = S.notes.length; while (a < b) { const m = (a + b) >> 1; if (S.notes[m].t < t) a = m + 1; else b = m; } return a; }
  function setPiece(p) {
    S.notes = p.notes.map(n => ({ midi: n.midi, t: n.t, d: n.d, hand: n.hand })).sort((a, b) => a.t - b.t || a.midi - b.midi);
    S.bpm = clamp(Math.round(p.bpm || 100), 30, 240); S.L = p.L || 4; S.key = p.key || 0; S.title = p.title || 'Ohne Titel';
    S.maxDur = S.notes.reduce((m, n) => Math.max(m, n.d), 1);
    const first = S.notes.length ? S.notes[0].t : 0, last = S.notes.reduce((m, n) => Math.max(m, n.t + n.d), 0);
    S.start = first - 4; S.end = last + 1; S.pos = S.start; S.next = 0; S.fx = 0; parts.length = 0;
    pause(); computeRange(); layout(); syncUI(true); salPreload();
  }

  /* ---------------- Wiedergabe ---------------- */
  const parts = []; const manual = {};
  function seekTo(p) {
    S.pos = clamp(p, S.start, S.end);
    S.next = S.fx = lowerBound(S.pos - 1e-6); parts.length = 0;
  }
  function play() {
    Snd.init();
    if (SAL && Snd.mode === 'grand' && SAL.loading()) { S.waitSal = true; syncUI(); SAL.whenReady().then(() => { S.waitSal = false; startPlay(); }); return; }
    startPlay();
  }
  function startPlay() {
    if (S.pos >= S.end - 0.01) seekTo(S.start);
    S.playing = true; S.demo = false; $('tip').hidden = true; syncUI();
  }
  function pause() { S.playing = false; syncUI(); }
  const visible = n => (n.hand === 'L' ? S.showL : S.showR);

  function spawn(n) {
    const k = kb.keys[n.midi]; if (!k) return;
    const col = HAND[n.hand] || HAND.R;
    for (let i = 0; i < 7; i++) parts.push({ x: k.x + k.w / 2, y: kb.top, vx: (Math.random() - 0.5) * 70, vy: -30 - Math.random() * 90, life: 0.5 + Math.random() * 0.4, age: 0, c: col.hi });
    if (parts.length > 160) parts.splice(0, parts.length - 160);
  }

  let last = performance.now(), lastUi = 0;
  function frame(ts) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (ts - last) / 1000); last = ts;
    if (S.playing) {
      S.pos += dt * S.bpm / 60;
      const ahead = 0.14 * S.bpm / 60;
      while (S.next < S.notes.length && S.notes[S.next].t <= S.pos + ahead) {
        const n = S.notes[S.next++];
        if (visible(n) && Snd.ctx) Snd.note(n.midi, Snd.ctx.currentTime + Math.max(0, (n.t - S.pos) * 60 / S.bpm), n.d * 60 / S.bpm * 0.96, 0.75 + (n.hand === 'R' ? 0.05 : 0));
      }
      while (S.fx < S.notes.length && S.notes[S.fx].t <= S.pos) { const n = S.notes[S.fx++]; if (visible(n)) spawn(n); }
      if (S.pos >= S.end) { S.pos = S.end; pause(); }
    }
    for (let i = parts.length - 1; i >= 0; i--) { const q = parts[i]; q.age += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 260 * dt; if (q.age > q.life) parts.splice(i, 1); }
    draw();
    if (ts - lastUi > 90) { lastUi = ts; syncProgress(); }
  }

  /* ---------------- Zeichnen ---------------- */
  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function draw() {
    ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
    ctx.fillStyle = kb.bg || '#120f18'; ctx.fillRect(0, 0, W, H);
    const pps = kb.top / LOOK, ppb = pps * 60 / S.bpm; // Pixel pro Sekunde / Schlag
    // Oktavraster
    ctx.lineWidth = 1;
    for (let m = kb.lo; m <= kb.hi; m++) {
      const k = kb.keys[m]; if (!k || k.black) continue;
      const pc = m % 12;
      if (pc === 0 || pc === 5) { ctx.strokeStyle = pc === 0 ? 'rgba(255,255,255,.075)' : 'rgba(255,255,255,.035)'; ctx.beginPath(); ctx.moveTo(Math.round(k.x) + .5, 0); ctx.lineTo(Math.round(k.x) + .5, kb.top); ctx.stroke(); }
    }
    // Takt- und Schlaglinien (am ersten Ton ausgerichtet)
    const b0 = S.start + 4, Lb = Math.max(1, Math.round(S.L));
    for (let kk = Math.ceil(S.pos - b0); ; kk++) {
      const y = kb.top - (b0 + kk - S.pos) * ppb;
      if (y < 0) break;
      if (y > kb.top) continue;
      const strong = ((kk % Lb) + Lb) % Lb === 0;
      ctx.strokeStyle = strong ? 'rgba(233,184,107,.20)' : 'rgba(255,255,255,.045)'; ctx.beginPath(); ctx.moveTo(0, Math.round(y) + .5); ctx.lineTo(W, Math.round(y) + .5); ctx.stroke();
    }
    // Blöcke
    const pressed = {};
    const i0 = lowerBound(S.pos - S.maxDur - 0.01);
    const winEnd = S.pos + LOOK * S.bpm / 60 + 0.5;
    for (let i = i0; i < S.notes.length; i++) {
      const n = S.notes[i]; if (n.t > winEnd) break;
      if (!visible(n)) continue;
      const k = kb.keys[n.midi]; if (!k) continue;
      const yb = kb.top - (n.t - S.pos) * ppb, yt = kb.top - (n.t + n.d - S.pos) * ppb;
      if (yb < 0 || yt > kb.top) continue;
      const active = n.t <= S.pos && n.t + n.d > S.pos;
      if (active) pressed[n.midi] = n.hand;
      const y0 = Math.max(-4, yt), y1 = Math.min(kb.top, yb);
      if (y1 - y0 < 2) continue;
      const bx = k.x + (k.black ? 1 : 1.5), bw = k.w - (k.black ? 2 : 3), col = HAND[n.hand] || HAND.R;
      const gap = 2.5;
      ctx.save();
      if (active) { ctx.shadowColor = col.glow; ctx.shadowBlur = 18; }
      const g = ctx.createLinearGradient(0, y0, 0, y1);
      g.addColorStop(0, col.hi); g.addColorStop(0.18, col.base); g.addColorStop(1, col.base);
      ctx.fillStyle = g; rr(bx, y0, bw, Math.max(3, y1 - y0 - gap), Math.min(7, bw / 2)); ctx.fill();
      ctx.restore();
      if (k.black) { ctx.strokeStyle = 'rgba(15,12,20,.55)'; ctx.lineWidth = 1.2; rr(bx, y0, bw, Math.max(3, y1 - y0 - gap), Math.min(7, bw / 2)); ctx.stroke(); }
      if (S.showNames && bw >= 20 && y1 - y0 >= 22) {
        ctx.fillStyle = 'rgba(25,14,10,.82)'; ctx.font = '600 ' + clamp(Math.round(bw * 0.42), 10, 14) + 'px Sora, system-ui, sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(pcName(n.midi, S.key), bx + bw / 2, y1 - gap - 6);
      }
    }
    // Auftreffzone
    const hg = ctx.createLinearGradient(0, kb.top - 26, 0, kb.top); hg.addColorStop(0, 'rgba(233,184,107,0)'); hg.addColorStop(1, 'rgba(233,184,107,.13)');
    ctx.fillStyle = hg; ctx.fillRect(0, kb.top - 26, W, 26);
    // Filz & Klaviatur
    ctx.fillStyle = '#2a1114'; ctx.fillRect(0, kb.top - 2, W, 6);
    ctx.fillStyle = 'rgba(233,184,107,.55)'; ctx.fillRect(0, kb.top - 3, W, 1.5);
    const now = performance.now();
    for (const m in manual) if (manual[m] < now) delete manual[m];
    for (let m = kb.lo; m <= kb.hi; m++) {
      const k = kb.keys[m]; if (!k || k.black) continue;
      const hand = pressed[m] || (manual[m] ? 'R' : null), c = hand ? HAND[hand] : null;
      const dy = hand ? 2 : 0;
      ctx.fillStyle = c ? (() => { const g = ctx.createLinearGradient(0, kb.top, 0, H); g.addColorStop(0, c.hi); g.addColorStop(1, c.base); return g; })() : kb.gradW;
      rr(k.x + 0.75, kb.top + 3 + dy, k.w - 1.5, kb.h - 3 - dy, 5); ctx.fill();
      if (S.showNames && k.w >= 17) {
        ctx.fillStyle = hand ? 'rgba(40,16,8,.9)' : 'rgba(40,34,48,.62)'; ctx.font = '600 ' + clamp(Math.round(k.w * 0.34), 9, 13) + 'px Sora, system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
        ctx.fillText(pcName(m, S.key) + (m % 12 === 0 ? (Math.floor(m / 12) - 1) : ''), k.x + k.w / 2, H - 9);
      }
    }
    for (let m = kb.lo; m <= kb.hi; m++) {
      const k = kb.keys[m]; if (!k || !k.black) continue;
      const hand = pressed[m] || (manual[m] ? 'R' : null), c = hand ? HAND[hand] : null;
      if (c) { const g = ctx.createLinearGradient(0, kb.top, 0, kb.top + kb.bh); g.addColorStop(0, c.base); g.addColorStop(1, '#3a2a30'); ctx.fillStyle = g; } else ctx.fillStyle = kb.gradB;
      rr(k.x, kb.top + 3, k.w, kb.bh - (hand ? 3 : 0), 4); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.09)'; ctx.fillRect(k.x + 2, kb.top + 4, k.w - 4, 2);
    }
    // Funken
    for (const q of parts) { const a = 1 - q.age / q.life; ctx.globalAlpha = a; ctx.fillStyle = q.c; ctx.beginPath(); ctx.arc(q.x, q.y, 1.8 + 1.4 * a, 0, 6.3); ctx.fill(); }
    ctx.globalAlpha = 1;
  }

  /* ---------------- Oberfläche ---------------- */
  const fmt = sec => { sec = Math.max(0, Math.round(sec)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };
  let uiCache = {};
  function syncProgress() {
    const total = S.end - S.start, v = total > 0 ? Math.round((S.pos - S.start) / total * 1000) : 0;
    if (uiCache.v !== v) { $('seek').value = v; $('seek').style.setProperty('--p', (v / 10) + '%'); uiCache.v = v; }
    const a = fmt((S.pos - S.start - 4) * 60 / S.bpm), b = fmt((S.end - S.start - 5) * 60 / S.bpm);
    if (uiCache.a !== a) { $('tNow').textContent = a; uiCache.a = a; }
    if (uiCache.b !== b) { $('tEnd').textContent = b; uiCache.b = b; }
  }
  function syncUI(full) {
    $('btnPlay').classList.toggle('is-playing', S.playing);
    $('btnPlay').setAttribute('aria-label', S.playing ? 'Pause' : 'Abspielen');
    $('bigPlay').hidden = S.playing;
    $('bpmVal').textContent = S.bpm;
    $('tgNames').classList.toggle('on', S.showNames); $('tgR').classList.toggle('on', S.showR); $('tgL').classList.toggle('on', S.showL);
    $('tgNames').setAttribute('aria-pressed', S.showNames); $('tgR').setAttribute('aria-pressed', S.showR); $('tgL').setAttribute('aria-pressed', S.showL);
    if (full) {
      $('pieceTitle').textContent = S.title;
      $('pieceMeta').textContent = S.notes.length + ' Noten · ' + (S.key === 0 ? 'ohne Vorzeichen' : Math.abs(S.key) + (S.key > 0 ? ' ♯' : ' ♭')) + ' · ' + MAJ[S.key + 7] + '-Dur';
      $('tip').hidden = !S.demo;
      $('btnReview').hidden = !S.imp;
      uiCache = {};
    }
    syncProgress();
  }
  $('btnPlay').onclick = $('bigPlay').onclick = () => (S.playing ? pause() : play());
  $('btnRestart').onclick = () => { Snd.init(); seekTo(S.start); syncProgress(); };
  $('seek').oninput = e => { seekTo(S.start + (e.target.value / 1000) * (S.end - S.start)); syncProgress(); };
  const setBpm = v => { S.bpm = clamp(Math.round(v), 30, 240); $('bpmVal').textContent = S.bpm; };
  $('bpmDown').onclick = () => setBpm(S.bpm - 5); $('bpmUp').onclick = () => setBpm(S.bpm + 5);
  $('tgNames').onclick = () => { S.showNames = !S.showNames; syncUI(); };
  $('tgR').onclick = () => { S.showR = !S.showR; syncUI(); };
  $('tgL').onclick = () => { S.showL = !S.showL; syncUI(); };
  $('selSound').onchange = e => { Snd.mode = e.target.value; Snd.init(); salPreload(true); if (Snd.ctx) Snd.note(60, Snd.ctx.currentTime + 0.02, 0.9, 0.8); };
  /* Salamander: Vorladen, Status, Ordnerwahl */
  function salPreload(force) {
    if (!SAL || Snd.mode !== 'grand' || !Snd.ctx) { salStatus(null); return; }
    if (SAL.state() === 'missing' && !force) return;
    if (force && SAL.state() === 'missing') SAL.reset();
    SAL.preload(Snd.ctx, [...new Set(S.notes.map(n => n.midi))].concat([60]), [0.8]);
  }
  function salStatus(s, i) {
    const el = document.getElementById('salStat'); if (!el) return;
    const sh = Snd.mode === 'grand';
    clearTimeout(salStatus.t);
    if (!sh || s === 'idle' || s === 'missing' || !s) { el.hidden = true; return; }   // fehlende Samples: still auf den Ersatzklang ausweichen
    el.hidden = false;
    const bar = el.querySelector('i'), txt = el.querySelector('b');
    if (s === 'loading') { bar.style.width = Math.round(100 * i.done / Math.max(1, i.total)) + '%'; txt.textContent = 'Flügel lädt ' + i.done + '/' + i.total; el.classList.add('busy'); }
    else if (s === 'ready') { bar.style.width = '100%'; txt.textContent = 'Flügel bereit'; el.classList.remove('busy'); salStatus.t = setTimeout(() => { el.hidden = true; }, 2200); }
  }
  if (SAL) SAL.detect();
  if (SAL && $('btnCredits')) { $('btnCredits').onclick = () => { openModal('stCredits'); }; $('creditsBack').onclick = () => showStep('stPick'); }
  $('vol').oninput = e => { S.vol = +e.target.value; Snd.setVol(S.vol); };

  // Klaviatur anspielen
  const held = {};
  function keyAt(x, y) {
    if (y < kb.top) return null;
    for (let m = kb.lo; m <= kb.hi; m++) { const k = kb.keys[m]; if (k.black && x >= k.x && x <= k.x + k.w && y < kb.top + kb.bh) return m; }
    for (let m = kb.lo; m <= kb.hi; m++) { const k = kb.keys[m]; if (!k.black && x >= k.x && x <= k.x + k.w) return m; }
    return null;
  }
  cv.addEventListener('pointerdown', e => {
    const r = cv.getBoundingClientRect(), m = keyAt(e.clientX - r.left, e.clientY - r.top);
    if (m == null) return;
    Snd.init(); Snd.note(m, Snd.ctx.currentTime, 0.7, 0.8); manual[m] = performance.now() + 380; e.preventDefault();
  });
  window.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0', '_'].includes(e.key)) { e.preventDefault(); return; }
    if ($('modal').hidden === false) { if (e.key === 'Escape') closeModal(); return; }
    if (e.code === 'Space' && !/INPUT|BUTTON/.test(document.activeElement.tagName)) { e.preventDefault(); S.playing ? pause() : play(); }
    else if (e.key === 'ArrowRight') { seekTo(S.pos + 2); syncProgress(); }
    else if (e.key === 'ArrowLeft') { seekTo(S.pos - 2); syncProgress(); }
  });
  window.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault(); }, { passive: false });
  ['gesturestart', 'gesturechange', 'gestureend'].forEach(t => document.addEventListener(t, e => e.preventDefault()));
  document.addEventListener('dblclick', e => e.preventDefault());

  /* ---------------- Demo ---------------- */
  function demoPiece() {
    const N = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const p = (s, o) => (o + 1) * 12 + N[s];
    const mel = [
      ['E', 1], ['E', 1], ['F', 1], ['G', 1], ['G', 1], ['F', 1], ['E', 1], ['D', 1],
      ['C', 1], ['C', 1], ['D', 1], ['E', 1], ['E', 1.5], ['D', .5], ['D', 2],
      ['E', 1], ['E', 1], ['F', 1], ['G', 1], ['G', 1], ['F', 1], ['E', 1], ['D', 1],
      ['C', 1], ['C', 1], ['D', 1], ['E', 1], ['D', 1.5], ['C', .5], ['C', 2],
      ['D', 1], ['D', 1], ['E', 1], ['C', 1], ['D', 1], ['E', .5], ['F', .5], ['E', 1], ['C', 1],
      ['D', 1], ['E', .5], ['F', .5], ['E', 1], ['D', 1], ['C', 1], ['D', 1], ['G', 2],
      ['E', 1], ['E', 1], ['F', 1], ['G', 1], ['G', 1], ['F', 1], ['E', 1], ['D', 1],
      ['C', 1], ['C', 1], ['D', 1], ['E', 1], ['D', 1.5], ['C', .5], ['C', 2]
    ];
    const notes = []; let t = 0;
    mel.forEach(([s, d]) => { notes.push({ midi: p(s, s === 'G' && d === 2 && t > 40 && t < 44 ? 3 : 4), t, d: d * 0.96, hand: 'R' }); t += d; });
    // linke Hand: Grundton + Quinte je halbe Takte
    const chords = ['C', 'C', 'G', 'C', 'C', 'C', 'G', 'C', 'G', 'C', 'G', 'C', 'C', 'G', 'C', 'C', 'C', 'G', 'C', 'C'];
    const root = { C: [p('C', 3), p('G', 3)], G: [p('G', 2), p('D', 3)] };
    const bars = Math.round(t / 4);
    const seq = ['C', 'G', 'C', 'G', 'C', 'G', 'C', 'G', 'G', 'C', 'G', 'C', 'C', 'G', 'C', 'C'];
    const prog = ['C', 'C', 'C', 'G', 'C', 'G', 'C', 'G', 'G', 'C', 'G', 'C', 'C', 'G', 'C', 'C'];
    for (let b = 0; b < bars; b++) {
      const c = prog[b % prog.length], r = root[c];
      [0, 2].forEach(o => r.forEach(m => notes.push({ midi: m, t: b * 4 + o, d: 1.9, hand: 'L' })));
    }
    return { notes, bpm: 96, L: 4, key: 0, title: 'Freude schöner Götterfunken (Demo)' };
  }

  /* ---------------- Import ---------------- */
  const modal = $('modal');
  function showStep(id) { ['stPick', 'stBusy', 'stReview', 'stCredits'].forEach(i => { const e = $(i); if (e) e.hidden = i !== id; }); modal.classList.toggle('wide', id === 'stReview'); }
  function openModal(step) { modal.hidden = false; showStep(step || 'stPick'); if (step === 'stReview') requestAnimationFrame(drawReview); }
  function closeModal() { modal.hidden = true; }
  $('btnOpen').onclick = () => { $('pickErr').textContent = ''; openModal('stPick'); };
  $('btnReview').onclick = () => { if (S.imp) { openModal('stReview'); } };
  $('mClose').onclick = closeModal;
  modal.addEventListener('pointerdown', e => { if (e.target === modal) closeModal(); });
  $('btnDemo').onclick = () => { S.imp = null; S.demo = true; setPiece(demoPiece()); closeModal(); };
  const fileIn = $('file');
  fileIn.onchange = () => { if (fileIn.files[0]) handleFile(fileIn.files[0]); fileIn.value = ''; };
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) handleFile(f); });
  window.addEventListener('dragover', e => e.preventDefault()); window.addEventListener('drop', e => { e.preventDefault(); if (e.target !== drop && !drop.contains(e.target)) { const f = e.dataTransfer.files[0]; if (f) { openModal('stBusy'); handleFile(f); } } });

  function busy(title, text, p) { showStep('stBusy'); $('busyTitle').textContent = title; $('busyText').textContent = text || ''; $('busyBar').style.width = Math.round((p || 0) * 100) + '%'; }
  const tick = () => new Promise(r => setTimeout(r, 12));
  const baseName = n => n.replace(/\.[^.]+$/, '');

  async function handleFile(f) {
    const name = f.name.toLowerCase();
    try {
      $('pickErr').textContent = '';
      if (/\.(mid|midi)$/.test(name)) { busy('MIDI wird gelesen', f.name, 0.4); await tick(); finishExact(NotenIO.parseMIDI(await f.arrayBuffer()), f.name); }
      else if (/\.(musicxml|xml)$/.test(name)) { busy('MusicXML wird gelesen', f.name, 0.4); await tick(); finishExact(NotenIO.parseMusicXML(await f.text()), f.name); }
      else if (/\.mxl$/.test(name)) { busy('MusicXML wird gelesen', f.name, 0.4); await tick(); finishExact(await NotenIO.parseMXL(await f.arrayBuffer()), f.name); }
      else if (f.type === 'application/pdf' || /\.pdf$/.test(name)) await recognizePdf(f);
      else if (/^image\//.test(f.type) || /\.(png|jpe?g|webp|gif|bmp)$/.test(name)) await recognizeImage(f);
      else throw new Error('Diesen Dateityp kenne ich nicht. Nutze PDF, Bild, MusicXML (.musicxml, .xml, .mxl) oder MIDI (.mid).');
    } catch (err) {
      console.error(err);
      $('pickErr').textContent = err.message || String(err); showStep('stPick');
    }
  }
  function finishExact(r, fname) {
    if (!r.notes.length) throw new Error('In der Datei wurden keine Noten gefunden.');
    S.imp = null; r.title = r.title || baseName(fname); setPiece(r); closeModal();
  }

  function canvasData(c) { return c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height); }
  function makeThumb(c) {
    const k = Math.min(1, 1500 / Math.max(c.width, c.height)), t = document.createElement('canvas');
    t.width = Math.round(c.width * k); t.height = Math.round(c.height * k);
    const x = t.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, t.width, t.height);
    return { thumb: t, k };
  }
  async function analyzeCanvas(c) {
    const pg = OMR.analyzePage(canvasData(c));
    const th = makeThumb(c); pg.thumb = th.thumb; pg.k = th.k; return pg;
  }

  async function recognizePdf(f) {
    if (!window.pdfjsLib) throw new Error('Der PDF-Leser konnte nicht geladen werden. Prüfe die Internetverbindung und lade die Seite neu.');
    busy('PDF wird geöffnet', f.name, 0.02); await tick();
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()), isEvalSupported: false }).promise;
    const n = Math.min(pdf.numPages, 30), pages = [];
    for (let i = 1; i <= n; i++) {
      busy('Noten werden erkannt', 'Seite ' + i + ' von ' + n, (i - 1) / n); await tick();
      const page = await pdf.getPage(i);
      const render = async scale => {
        let vp = page.getViewport({ scale });
        const maxPx = 16e6, px = vp.width * vp.height; if (px > maxPx) vp = page.getViewport({ scale: scale * Math.sqrt(maxPx / px) });
        const c = document.createElement('canvas'); c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
        await page.render({ canvasContext: x, viewport: vp }).promise; return c;
      };
      let c = await render(1.6);
      const s = OMR.probe(canvasData(c));
      let best = null; const cands = [];
      if (s > 0) {
        // Mehrere Auflösungen probieren und die plausibelste Erkennung behalten
        for (const target of [10.5, 12, 14, 16, 18.5, 21, 23]) {
          const want = target / s;
          const cc = await render(clamp(1.6 * want, 1, 6)); await tick();
          const pg = await analyzeCanvas(cc);
          let sc = 1e9, cnt = 0;
          if (pg.staves.length) { const r = OMR.assemble([pg], {}); cnt = r.notes.length; sc = r.anom / Math.max(1, r.nv) - cnt * 0.01; }
          if (pg.staves.length) cands.push({ pg, sc });
          if (!best || sc < best.sc) best = { pg, sc };
        }
        // Pro Takt und Notenzeile das Ergebnis nehmen, das mehrere Auflösungen gemeinsam erkennen
        if (cands.length > 1) { try { cands.sort((a, b) => a.sc - b.sc); best = { pg: OMR.mergePages(cands.map(q => q.pg)), sc: cands[0].sc }; } catch (e) { console.warn('Zusammenführen fehlgeschlagen', e); } }
      } else best = { pg: await analyzeCanvas(await render(3)), sc: 0 };
      pages.push(best.pg);
      page.cleanup();
    }
    finishRecognize(pages, baseName(f.name));
  }
  async function recognizeImage(f) {
    busy('Noten werden erkannt', f.name, 0.2); await tick();
    const bmp = await createImageBitmap(f);
    let c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    let x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(bmp, 0, 0);
    const s = OMR.probe(canvasData(c));
    const scaled = k => { const c2 = document.createElement('canvas'); c2.width = Math.round(c.width * k); c2.height = Math.round(c.height * k);
      const x2 = c2.getContext('2d', { willReadFrequently: true }); x2.imageSmoothingQuality = 'high'; x2.drawImage(c, 0, 0, c2.width, c2.height); return c2; };
    const cands = [];
    if (s > 0) {
      for (const target of [10.5, 12, 14, 16, 18.5, 21, 23]) {
        const k = clamp(target / s, 0.3, 5); await tick();
        const pg = await analyzeCanvas(Math.abs(k - 1) < 0.02 ? c : scaled(k));
        if (pg.staves.length) { const r = OMR.assemble([pg], {}); cands.push({ pg, sc: r.anom / Math.max(1, r.nv) - r.notes.length * 0.01 }); }
      }
    }
    if (!cands.length) { finishRecognize([await analyzeCanvas(c)], baseName(f.name)); return; }
    cands.sort((a, b) => a.sc - b.sc);
    let pg = cands[0].pg;
    if (cands.length > 1) { try { pg = OMR.mergePages(cands.map(q => q.pg)); } catch (e) { console.warn('Zusammenführen fehlgeschlagen', e); } }
    finishRecognize([pg], baseName(f.name));
  }
  function finishRecognize(pages, title) {
    if (!pages.some(p => p.staves.length)) throw new Error('Ich konnte keine Notenzeilen finden. Bei Fotos und Scans hilft ein gerades, kontrastreiches Bild. Mit MusicXML oder MIDI klappt es immer.');
    S.imp = { pages, title, opts: { key: null, clef: {}, deleted: new Set(), L: null }, bpm: 100, pg: 0, res: null };
    recompute(); buildReviewControls(); openModal('stReview');
  }

  /* ---------------- Prüfen ---------------- */
  const rv = $('rv'), rctx = rv.getContext('2d');
  let rvLayout = { sc: 1, ox: 0, oy: 0 };
  function recompute() {
    const I = S.imp; if (!I) return;
    I.res = OMR.assemble(I.pages, I.opts);
    $('revStats').textContent = I.res.notes.length + ' Noten · ' + I.res.measures + ' Takte · ' + I.res.L + ' Schläge pro Takt';
    $('revKeyAuto').textContent = 'erkannt: ' + keyLabel(I.res.key);
    if (!modal.hidden) drawReview();
  }
  function keyLabel(k) { return (k === 0 ? 'keine Vorzeichen' : Math.abs(k) + (k > 0 ? ' ♯' : ' ♭')) + ' · ' + MAJ[k + 7] + '-Dur / ' + MIN[k + 7] + '-Moll'; }
  function buildReviewControls() {
    const sel = $('selKey'); sel.innerHTML = '';
    const o = document.createElement('option'); o.value = 'auto'; o.textContent = 'Automatisch erkennen'; sel.appendChild(o);
    for (let k = -7; k <= 7; k++) { const e = document.createElement('option'); e.value = k; e.textContent = keyLabel(k); sel.appendChild(e); }
    sel.value = 'auto';
    const sl = $('selL'); sl.innerHTML = '<option value="auto">Automatisch</option>' + [2, 3, 4, 5, 6].map(v => '<option value="' + v + '">' + v + ' Schläge</option>').join('');
    $('revBpm').value = S.imp.bpm; $('revBpmVal').textContent = S.imp.bpm; S.imp.pg = 0;
  }
  $('selKey').onchange = e => { S.imp.opts.key = e.target.value === 'auto' ? null : +e.target.value; recompute(); };
  $('selL').onchange = e => { S.imp.opts.L = e.target.value === 'auto' ? null : +e.target.value; recompute(); };
  $('revBpm').oninput = e => { S.imp.bpm = +e.target.value; $('revBpmVal').textContent = e.target.value; };
  $('pgPrev').onclick = () => { S.imp.pg = Math.max(0, S.imp.pg - 1); drawReview(); };
  $('pgNext').onclick = () => { S.imp.pg = Math.min(S.imp.pages.length - 1, S.imp.pg + 1); drawReview(); };
  $('revBack').onclick = () => { showStep('stPick'); };
  $('revApply').onclick = () => {
    const I = S.imp; recompute();
    setPiece({ notes: I.res.notes, bpm: I.bpm, L: I.res.L, key: I.res.key, title: I.title });
    S.demo = false; syncUI(true); closeModal();
  };
  $('revReset').onclick = () => { const I = S.imp; I.opts = { key: null, clef: {}, deleted: new Set(), L: null }; $('selKey').value = 'auto'; $('selL').value = 'auto'; recompute(); };

  function drawReview() {
    const I = S.imp; if (!I || modal.hidden || $('stReview').hidden) return;
    const box = rv.parentElement.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const cw = Math.max(80, Math.round(box.width)), ch = Math.max(80, Math.round(box.height));
    rv.width = cw * dpr; rv.height = ch * dpr; rv.style.width = cw + 'px'; rv.style.height = ch + 'px';
    rctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pg = I.pages[I.pg], t = pg.thumb;
    const sc = Math.min(cw / t.width, ch / t.height), ox = (cw - t.width * sc) / 2, oy = (ch - t.height * sc) / 2;
    rvLayout = { sc, ox, oy };
    rctx.fillStyle = '#fff'; rctx.fillRect(ox, oy, t.width * sc, t.height * sc);
    rctx.drawImage(t, ox, oy, t.width * sc, t.height * sc);
    const f = pg.k * sc;
    $('pgLabel').textContent = 'Seite ' + (I.pg + 1) + ' / ' + I.pages.length;
    $('pgPrev').disabled = I.pg === 0; $('pgNext').disabled = I.pg === I.pages.length - 1; $('pgNav').hidden = I.pages.length < 2;
    pg.staves.forEach(st => {
      const cl = (I.opts.clef[st.id]) || st.clef || 'treble';
      const x = ox + st.left * f, y = oy + (st.y[0] - 2.3 * st.s) * f;
      rctx.font = '600 ' + clamp(Math.round(st.s * f * 1.15), 10, 14) + 'px Sora, system-ui, sans-serif';
      const label = (cl === 'bass' ? 'Bassschlüssel' : 'Violinschlüssel') + ' ⇄';
      const tw = rctx.measureText(label).width + 14;
      rctx.fillStyle = cl === 'bass' ? 'rgba(70,209,203,.95)' : 'rgba(255,154,98,.95)'; rr2(rctx, x, y - 10, tw, 20, 10); rctx.fill();
      rctx.fillStyle = '#1b0f0a'; rctx.textAlign = 'left'; rctx.textBaseline = 'middle'; rctx.fillText(label, x + 7, y);
      st.__chip = { x, y: y - 10, w: tw, h: 20 };
      const dels = I.opts.deleted;
      st.heads.forEach(hd => {
        const gone = dels.has(st.page + ':' + hd.id);
        const hx = ox + hd.x * f, hy = oy + hd.y * f, r = Math.max(5, st.s * f * 0.62);
        const hand = (cl === 'bass') ? 'L' : 'R', col = hand === 'L' ? '70,209,203' : '255,154,98';
        rctx.beginPath(); rctx.ellipse(hx, hy, r * 1.1, r, 0, 0, 6.3);
        rctx.fillStyle = gone ? 'rgba(120,120,130,.35)' : 'rgba(' + col + ',.38)'; rctx.fill();
        rctx.lineWidth = 1.6; rctx.strokeStyle = gone ? 'rgba(90,90,100,.9)' : 'rgb(' + col + ')'; rctx.stroke();
        if (gone) { rctx.beginPath(); rctx.moveTo(hx - r, hy - r); rctx.lineTo(hx + r, hy + r); rctx.moveTo(hx + r, hy - r); rctx.lineTo(hx - r, hy + r); rctx.stroke(); }
        else if (hd.midi != null && st.s * f >= 7) {
          rctx.font = '700 ' + clamp(Math.round(st.s * f * 0.95), 9, 13) + 'px Sora, system-ui, sans-serif';
          rctx.fillStyle = '#10131a'; const nm = pcName(hd.midi, I.res.key), w2 = rctx.measureText(nm).width + 6;
          const ty = hy - r - 9; rctx.fillStyle = 'rgba(255,255,255,.92)'; rr2(rctx, hx - w2 / 2, ty - 7, w2, 14, 6); rctx.fill();
          rctx.fillStyle = '#18141e'; rctx.textAlign = 'center'; rctx.textBaseline = 'middle'; rctx.fillText(nm, hx, ty);
        }
      });
    });
  }
  function rr2(c, x, y, w, h, r) { c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r); c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath(); }
  rv.addEventListener('pointerdown', e => {
    const I = S.imp; if (!I) return;
    const r = rv.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top;
    const pg = I.pages[I.pg], f = pg.k * rvLayout.sc;
    for (const st of pg.staves) {
      const c = st.__chip;
      if (c && px >= c.x && px <= c.x + c.w && py >= c.y && py <= c.y + c.h) {
        const cur = I.opts.clef[st.id] || st.clef || 'treble'; I.opts.clef[st.id] = cur === 'bass' ? 'treble' : 'bass'; recompute(); return;
      }
    }
    let best = null, bd = 1e9;
    for (const st of pg.staves) for (const hd of st.heads) {
      const hx = rvLayout.ox + hd.x * f, hy = rvLayout.oy + hd.y * f, d = Math.hypot(px - hx, py - hy);
      if (d < bd && d <= Math.max(10, st.s * f * 1.0)) { bd = d; best = { st, hd }; }
    }
    if (best) { const id = best.st.page + ':' + best.hd.id; if (I.opts.deleted.has(id)) I.opts.deleted.delete(id); else I.opts.deleted.add(id); recompute(); }
  });
  window.addEventListener('resize', () => { resize(); if (!modal.hidden) drawReview(); });

  /* ---------------- Start ---------------- */
  if (window.pdfjsLib) {
    try {
      if (window['pdfjs-dist/build/pdf.worker']) window.pdfjsWorker = window['pdfjs-dist/build/pdf.worker'];
      pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    } catch (e) { /* ignorieren */ }
  }
  resize();
  setPiece(demoPiece());
  window.__notenfall = { S, OMR, setPiece, play, pause, seekTo, handleFile, SAL, Snd };
  requestAnimationFrame(frame);
})();
