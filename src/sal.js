/* Salamander Grand Piano V3 (Yamaha C5, Alexander Holm, CC BY 3.0)
   Die Samples liegen fest im Website-Projekt: sounds/salamander-grand-piano/samples/ (480 Dateien, 30 Tonhöhen x 16 Anschlagsstufen).
   Benennung: <Ton><Oktave>v<Stufe 1-16>.mp3, z. B. A0v1.mp3, D#3v12.mp3 (aus den Original-Dateien des Salamander Grand Piano V3 umgewandelt).
   Die Samples liegen im Abstand kleiner Terzen (A, C, D#, F#) und werden per Tonhöhenverschiebung auf die Zwischentöne gelegt.

   Laden: Beim Start wird nur manifest.json (wenige KB) geholt. Samples werden bedarfsgerecht geladen:
   nur die Tonhöhen/Stufen, die das Stück braucht, nach Reihenfolge des ersten Einsatzes. Jede Datei wird
   im Cache Storage des Browsers abgelegt (kein zweiter Download) und danach als dekodierter Puffer im Speicher gehalten. */
(function (g) {
  const PC = { 0: 'C', 3: 'D#', 6: 'F#', 9: 'A' };
  const KC = []; for (let m = 21; m <= 108; m++) if (PC[m % 12]) KC.push(m);
  const kcName = m => PC[m % 12] + (Math.floor(m / 12) - 1);
  const EXT = ['wav', 'flac', 'ogg', 'mp3'];
  const PAT = /^([A-G]#?)(\d)v(\d+)\.(wav|flac|ogg|mp3)$/i;
  const nearestKc = m => { let b = KC[0], d = 1e9; for (const k of KC) { const x = Math.abs(k - m); if (x < d || (x === d && k < b)) { d = x; b = k; } } return b; };
  // Anschlagsstufen exakt wie in der Original-SFZ-Datei (MIDI-Velocity 1-127 -> Stufe 1-16)
  const VEL_HI = [26, 34, 36, 43, 46, 50, 56, 64, 72, 80, 88, 96, 104, 112, 120, 127];
  const VEL_LO = VEL_HI.map((h, i) => (i ? VEL_HI[i - 1] + 1 : 1));
  const v127 = v => Math.max(1, Math.min(127, Math.round(Math.max(0, Math.min(1, v)) * 127)));
  const layerFor = v => { const x = v127(v); for (let i = 0; i < 16; i++) if (x <= VEL_HI[i]) return i + 1; return 16; };
  // Feinanpassung innerhalb einer Stufe: weicher Pegelverlauf statt hörbarer Sprünge an den Stufengrenzen
  const trimGain = (v, layer) => { const x = v127(v), c = (VEL_LO[layer - 1] + VEL_HI[layer - 1]) / 2; return Math.max(0.88, Math.min(1.14, Math.pow(x / c, 0.45))); };
  const CACHE_PREFIX = 'notenfall-salamander-';

  g.makeSalamander = function (opt) {
    const base = opt.base || 'sounds/salamander-grand-piano/';
    let cacheName = CACHE_PREFIX + '1';
    const maxSec = opt.maxSec || 16;           // pro Sample im Speicher (Rest wird weich ausgeblendet)
    const st = { state: 'idle', avail: null, paths: null, available: null, bufs: new Map(), jobs: new Map(), total: 0, done: 0, found: 0, waiters: [], active: {}, detecting: null };
    const say = (s, info) => { if (opt.onStatus) opt.onStatus(s, info || {}); };

    // Prüft einmal, ob die Samples im Projekt liegen (manifest.json, erzeugt von tools/convert-samples.py)
    function detect() {
      if (st.detecting) return st.detecting;
      st.detecting = (async () => {
        try {
          const r = await fetch(base + 'manifest.json', { cache: 'no-cache' });
          if (r.ok) {
            const m = await r.json();
            if (m && m.files && Object.keys(m.files).length) {
              st.paths = m.files; st.avail = new Set(Object.keys(m.files)); st.available = true;
              cacheName = CACHE_PREFIX + (m.version || '1');
              // alte Cache-Versionen aufräumen
              try { (await caches.keys()).filter(k => k.startsWith(CACHE_PREFIX) && k !== cacheName).forEach(k => caches.delete(k)); } catch (_) {}
              return true;
            }
          }
        } catch (_) { /* kein Manifest */ }
        st.available = false; return false;
      })();
      return st.detecting;
    }
    const hasAvail = () => st.avail && st.avail.size > 0;
    // Zu einer gewünschten Stufe die nächstliegende vorhandene wählen
    function resolveLayer(kc, layer) {
      if (!hasAvail()) return layer;
      const n = kcName(kc);
      for (let d = 0; d < 16; d++) for (const l of [layer - d, layer + d]) { if (l >= 1 && l <= 16 && st.avail.has(n + 'v' + l)) return l; }
      return layer;
    }
    async function fetchBuf(url) {
      let cache = null;
      try { cache = await caches.open(cacheName); const hit = await cache.match(url); if (hit) return await hit.arrayBuffer(); } catch (_) { cache = null; }
      const r = await fetch(url);
      if (!r.ok) return null;
      if (cache) { try { await cache.put(url, r.clone()); } catch (_) { /* Speicher voll: egal */ } }
      return await r.arrayBuffer();
    }
    async function bytes(name) {
      try { return st.paths && st.paths[name] ? await fetchBuf(base + st.paths[name].split('/').map(encodeURIComponent).join('/')) : null; }
      catch (_) { return null; }
    }
    function trim(ctx, b) {
      const n = Math.min(b.length, Math.floor(maxSec * b.sampleRate));
      const out = ctx.createBuffer(b.numberOfChannels, n, b.sampleRate), fade = Math.floor(0.6 * b.sampleRate);
      for (let c = 0; c < b.numberOfChannels; c++) {
        const s = b.getChannelData(c), d = out.getChannelData(c); d.set(s.subarray(0, n));
        if (n < b.length) for (let i = 0; i < fade && i < n; i++) d[n - 1 - i] *= i / fade;
      }
      return out;
    }
    function load(ctx, kc, layer) {
      const key = kc + '|' + layer;
      if (st.bufs.has(key)) return Promise.resolve(st.bufs.get(key));
      if (st.jobs.has(key)) return st.jobs.get(key);
      const p = (async () => {
        const raw = await bytes(kcName(kc) + 'v' + layer);
        if (!raw) { st.bufs.set(key, null); return null; }
        try {
          const dec = await ctx.decodeAudioData(raw);
          const b = trim(ctx, dec); st.bufs.set(key, b); st.found++; return b;
        } catch (e) { st.bufs.set(key, null); return null; }
      })().finally(() => { st.jobs.delete(key); });
      st.jobs.set(key, p); return p;
    }
    const finish = () => { const w = st.waiters.splice(0); w.forEach(f => f()); };

    // Alle für das Stück nötigen Samples vorladen (3 parallel); dabei nichts doppelt laden
    async function preload(ctx, midis, vels) {
      if (!ctx) return;
      if (st.available === null) await detect();
      if (!st.available) { st.state = 'missing'; say('missing'); finish(); return; }
      const kcs = [...new Set(midis.map(nearestKc))].sort((a, b) => a - b);
      const todo = [], seen = new Set();
      kcs.forEach(k => [...new Set(vels.map(layerFor))].forEach(l0 => {
        const l = resolveLayer(k, l0), key = k + '|' + l;
        if (!st.bufs.has(key) && !seen.has(key)) { seen.add(key); todo.push([k, l]); }
      }));
      st.total += todo.length;
      if (!todo.length) { st.state = st.found ? 'ready' : st.state === 'loading' ? 'loading' : 'missing'; say(st.state, { found: st.found }); finish(); return; }
      st.state = 'loading'; say('loading', { done: st.done, total: st.total });
      let i = 0;
      // Fehlt eine Stufe, wird die nächstliegende vorhandene geladen (z. B. wenn nur eine Anschlagsstufe im Projekt liegt)
      const loadAny = async (k, l) => {
        for (let d = 0; d < 16; d++) for (const l2 of d ? [l - d, l + d] : [l]) {
          if (l2 < 1 || l2 > 16) continue;
          const b = await load(ctx, k, l2); if (b) return b;
          if (st.found === 0 && d >= 15) return null;
        }
        return null;
      };
      const worker = async () => {
        while (i < todo.length) {
          const [k, l] = todo[i++];
          const b = await loadAny(k, l);
          if (!b && st.found === 0) { i = todo.length; }   // gar keine Samples vorhanden: sofort aufgeben (Ersatzklang)
          st.done++; say('loading', { done: st.done, total: st.total });
        }
      };
      await Promise.all([worker(), worker(), worker()]);
      st.state = st.found ? 'ready' : 'missing';
      say(st.state, { found: st.found });
      finish();
    }
    function pick(kc, layer) {
      for (let d = 0; d < 16; d++) for (const l of [layer - d, layer + d]) { if (l < 1 || l > 16) continue; const b = st.bufs.get(kc + '|' + l); if (b) return b; }
      return null;
    }
    function play(ctx, dest, send, midi, when, dur, vel) {
      const kc = nearestKc(midi), l0 = layerFor(vel), layer = resolveLayer(kc, l0), b = pick(kc, layer);
      if (!b) { const key = kc + '|' + layer; if (st.available && !st.bufs.has(key) && !st.jobs.has(key) && st.state !== 'missing') load(ctx, kc, layer); return false; }
      const src = ctx.createBufferSource(); src.buffer = b;
      // winzige zufällige Variation (±2 Cent, ±1,5 % Pegel), damit gleiche Töne nicht maschinenhaft identisch klingen
      const rate = Math.pow(2, (midi - kc) / 12 + (Math.random() - 0.5) * 4 / 1200); src.playbackRate.value = rate;
      const G = 0.9 * trimGain(vel, layer) * (1 + (Math.random() - 0.5) * 0.03);
      const gn = ctx.createGain(); gn.gain.value = G;
      src.connect(gn); gn.connect(dest); if (send) gn.connect(send);
      // gleicher Ton wird neu angeschlagen: der alte wird gedämpft
      const old = st.active[midi]; if (old) { try { old.gain.setTargetAtTime(0.0001, Math.max(ctx.currentTime, when - 0.01), 0.03); } catch (_) {} }
      st.active[midi] = gn;
      const tau = midi < 48 ? 0.34 : midi < 72 ? 0.22 : 0.13;
      const rel = when + Math.max(dur, 0.12);
      gn.gain.setValueAtTime(G, rel); gn.gain.setTargetAtTime(0.0001, rel, tau);
      src.start(when); src.stop(Math.min(rel + tau * 8, when + b.duration / rate + 0.05));
      src.onended = () => { try { gn.disconnect(); } catch (_) {} if (st.active[midi] === gn) delete st.active[midi]; };
      return true;
    }
    return {
      KC, kcName,
      state: () => st.state,
      ready: () => st.state === 'ready',
      loading: () => st.state === 'loading',
      whenReady: () => (st.state === 'loading' ? new Promise(r => st.waiters.push(r)) : Promise.resolve()),
      preload, play, detect, available: () => st.available,
      reset() { st.bufs.clear(); st.found = 0; st.done = 0; st.total = 0; st.state = 'idle'; },
      layerFor, layers: () => ({ lo: VEL_LO, hi: VEL_HI }),
      stats: () => ({ found: st.found, total: st.total, done: st.done })
    };
  };
})(window);
