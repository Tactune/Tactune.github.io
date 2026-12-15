/* Notenfall – Notenerkennung (OMR) im Browser.
   analyzePage(ImageData) -> Seitenanalyse; assemble(pages, opts) -> Noten mit Zeitpunkten. */
(function (global) {
  'use strict';

  const LET = [0, 2, 4, 5, 7, 9, 11];
  const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6];
  const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3];
  const median = a => { const b = a.slice().sort((x, y) => x - y); return b[b.length >> 1]; };

  /* ---------- Binarisierung (Otsu) ---------- */
  function binarize(img) {
    const { data, width: w, height: h } = img;
    const n = w * h, g = new Uint8Array(n), hist = new Int32Array(256);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const v = (data[j] * 299 + data[j + 1] * 587 + data[j + 2] * 114) / 1000 | 0;
      g[i] = v; hist[v]++;
    }
    let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
    let sumB = 0, wB = 0, best = -1, thr = 128;
    for (let t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      const wF = n - wB; if (!wF) break;
      sumB += t * hist[t];
      const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
      if (v > best) { best = v; thr = t; }
    }
    thr = Math.min(thr, 190);
    const bin = new Uint8Array(n);
    for (let i = 0; i < n; i++) bin[i] = g[i] <= thr ? 1 : 0;
    return { w, h, bin };
  }

  /* ---------- Notenlinien finden ---------- */
  function findStaves(B) {
    const { w, h, bin } = B;
    const rows = new Int32Array(h);
    let mx = 0;
    for (let y = 0; y < h; y++) {
      let c = 0; const o = y * w;
      for (let x = 0; x < w; x++) c += bin[o + x];
      rows[y] = c; if (c > mx) mx = c;
    }
    if (mx < w * 0.15) return [];
    const thr = mx * 0.4;
    let lines = [];
    for (let y = 0; y < h;) {
      if (rows[y] > thr) {
        const a = y;
        while (y < h && (rows[y] > thr || (y + 1 < h && rows[y + 1] > thr))) y++;
        lines.push({ a, b: y - 1, c: (a + y - 1) / 2 });
      } else y++;
    }
    const merged = [];
    for (const l of lines) {
      const p = merged[merged.length - 1];
      if (p && l.c - p.c <= 2.5) { p.b = l.b; p.c = (p.a + p.b) / 2; } else merged.push(l);
    }
    lines = merged;
    const staves = [];
    for (let i = 0; i + 4 < lines.length;) {
      const d = [1, 2, 3, 4].map(k => lines[i + k].c - lines[i + k - 1].c);
      const mean = (d[0] + d[1] + d[2] + d[3]) / 4;
      if (mean >= 5 && d.every(v => Math.abs(v - mean) <= 0.2 * mean + 1)) {
        const L = lines.slice(i, i + 5);
        const st = { lines: L, y: L.map(l => l.c), s: mean, t: L.reduce((a, l) => a + (l.b - l.a + 1), 0) / 5 };
        // horizontale Ausdehnung auf der mittleren Linie
        const yy = Math.round(L[2].c); let left = -1, right = -1, gap = 0;
        const maxGap = Math.round(mean * 1.5);
        let runStart = -1, best = { a: 0, b: -1 };
        for (let x = 0; x < w; x++) {
          if (bin[yy * w + x]) { if (runStart < 0) runStart = x; gap = 0; if (x - runStart > best.b - best.a) best = { a: runStart, b: x }; }
          else if (runStart >= 0) { gap++; if (gap > maxGap) { runStart = -1; gap = 0; } }
        }
        left = best.a; right = best.b;
        // Ränder verfeinern: erst dort, wo alle fünf Linien ein Stück lang durchgehen (Klammer/Akkolade ausschließen)
        const rowsY = L.map(l => Math.round(l.c)), need = Math.max(3, Math.round(0.6 * mean));
        const okAt = x => { for (const y of rowsY) if (!bin[y * w + x]) return false; return true; };
        let l2 = left; for (; l2 + need < right; l2++) { let good = true; for (let k = 0; k <= need; k++) if (!okAt(l2 + k)) { good = false; break; } if (good) break; }
        let r2 = right; for (; r2 - need > l2; r2--) { let good = true; for (let k = 0; k <= need; k++) if (!okAt(r2 - k)) { good = false; break; } if (good) break; }
        left = l2; right = r2;
        if (right - left > mean * 6) { st.left = left; st.right = right; staves.push(st); }
        i += 5;
      } else i++;
    }
    return staves;
  }

  /* ---------- Notenlinien entfernen ---------- */
  function cleanStaffLines(B, staves) {
    const { w, h, bin } = B;
    const out = Uint8Array.from(bin);
    for (const st of staves) {
      const tol = Math.max(1, Math.round(st.s * 0.1));
      for (const L of st.lines) {
        const a = L.a, b = L.b;
        for (let x = st.left; x <= st.right; x++) {
          let ink = false;
          for (let y = a; y <= b; y++) if (bin[y * w + x]) { ink = true; break; }
          if (!ink) continue;
          let up = 0; for (let y = a - 1; y >= 0 && bin[y * w + x] && up <= tol + 1; y--) up++;
          let dn = 0; for (let y = b + 1; y < h && bin[y * w + x] && dn <= tol + 1; y++) dn++;
          if (up + dn <= tol) {
            for (let y = a; y <= b; y++) out[y * w + x] = 0;
            for (let k = 1; k <= up; k++) out[(a - k) * w + x] = 0;
            for (let k = 1; k <= dn; k++) out[(b + k) * w + x] = 0;
          }
        }
      }
    }
    return out;
  }

  /* ---------- Distanztransformation (3-4 Chamfer) ---------- */
  function distTransform(C, w, h) {
    const INF = 60000, d = new Uint16Array(w * h);
    for (let i = 0; i < w * h; i++) d[i] = C[i] ? INF : 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x; let v = d[i]; if (!v) continue;
      if (x > 0) { v = Math.min(v, d[i - 1] + 3); if (y > 0) v = Math.min(v, d[i - w - 1] + 4); }
      if (y > 0) { v = Math.min(v, d[i - w] + 3); if (x < w - 1) v = Math.min(v, d[i - w + 1] + 4); }
      if (x === 0 || y === 0) v = Math.min(v, 3);
      d[i] = v;
    }
    for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
      const i = y * w + x; let v = d[i]; if (!v) continue;
      if (x < w - 1) { v = Math.min(v, d[i + 1] + 3); if (y < h - 1) v = Math.min(v, d[i + w + 1] + 4); }
      if (y < h - 1) { v = Math.min(v, d[i + w] + 3); if (x > 0) v = Math.min(v, d[i + w - 1] + 4); }
      if (x === w - 1 || y === h - 1) v = Math.min(v, 3);
      d[i] = v;
    }
    return d;
  }

  /* ---------- Löcher (hohle Notenköpfe) ---------- */
  function findHoles(C, w, h, maxArea) {
    const vis = new Uint8Array(w * h), q = new Int32Array(w * h);
    let qh = 0, qt = 0;
    const push = i => { if (!C[i] && !vis[i]) { vis[i] = 1; q[qt++] = i; } };
    for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
    for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
    const drain = () => {
      while (qh < qt) {
        const i = q[qh++], x = i % w;
        if (x > 0) push(i - 1); if (x < w - 1) push(i + 1);
        if (i >= w) push(i - w); if (i < w * (h - 1)) push(i + w);
      }
    };
    drain();
    const holes = [];
    for (let i = 0; i < w * h; i++) {
      if (C[i] || vis[i]) continue;
      qh = qt = 0; vis[i] = 1; q[qt++] = i;
      let area = 0, sx = 0, sy = 0, x0 = w, x1 = 0, y0 = h, y1 = 0;
      while (qh < qt) {
        const j = q[qh++], x = j % w, y = (j - x) / w;
        area++; sx += x; sy += y;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0) push(j - 1); if (x < w - 1) push(j + 1);
        if (y > 0) push(j - w); if (y < h - 1) push(j + w);
      }
      holes.push({ area, cx: sx / area, cy: sy / area, x0, x1, y0, y1 });
    }
    return holes;
  }

  /* ---------- Hilfen ---------- */
  function vrun(C, w, h, x, y0, dir, maxLen, startTol) {
    let y = y0, k = 0;
    if (x < 0 || x >= w) return { len: 0, end: y0 };
    while (k <= startTol && y >= 0 && y < h && !C[y * w + x]) { y += dir; k++; }
    if (k > startTol || y < 0 || y >= h) return { len: 0, end: y0 };
    const start = y; let miss = 0, end = y, n = 0;
    while (y >= 0 && y < h && n < maxLen) {
      if (C[y * w + x]) { end = y; miss = 0; } else { miss++; if (miss > 1) break; }
      y += dir; n++;
    }
    return { len: Math.abs(end - start), end };
  }
  function inkFrac(C, w, h, x0, y0, x1, y1) {
    x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
    x1 = Math.min(w - 1, Math.round(x1)); y1 = Math.min(h - 1, Math.round(y1));
    let n = 0, c = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { n++; c += C[y * w + x]; }
    return n ? c / n : 0;
  }

  /* Anzahl Balken/Fähnchen am Hals */
  function countBeams(C, w, h, stemX, tip, dir, s) {
    let best = 0;
    for (const off of [0.5, 0.75, 1.0, -0.5, -0.75, -1.0]) {
      const x = Math.round(stemX + off * s);
      let groups = 0, inInk = false, len = 0;
      const span = Math.round(2.1 * s);
      for (let k = 0; k <= span; k++) {
        const y = tip - dir * k;
        const v = y >= 0 && y < h && x >= 0 && x < w && C[y * w + x];
        if (v) { len++; if (!inInk) { inInk = true; } }
        else if (inInk) { if (len >= Math.max(2, 0.1 * s)) groups++; inInk = false; len = 0; }
      }
      if (inInk && len >= Math.max(2, 0.1 * s)) groups++;
      if (groups > best) best = groups;
    }
    return Math.min(best, 3);
  }

  /* Versetzungszeichen links vom Kopf */
  function accidentalFor(C, w, h, hd, s, all) {
    // Zweiter-Cluster: ein Nachbarkopf direkt links schiebt das Vorzeichen weiter nach links
    const nb = all && all.some(o => o !== hd && hd.x - o.x > 0.6 * s && hd.x - o.x < 1.6 * s && Math.abs(o.y - hd.y) < 1.3 * s);
    const reach = nb ? 4.4 : 2.7, lim = nb ? 3.8 : 2.1;
    const xa = Math.round(hd.x - reach * s), xb = Math.round(hd.x - 0.55 * s);
    const ya = Math.round(hd.y - 2.1 * s), yb = Math.round(hd.y + 2.1 * s);
    const strokes = [];
    let cur = null;
    for (let x = Math.max(0, xa); x <= xb; x++) {
      let found = null;
      let y = ya;
      while (y <= yb) {
        if (C[y * w + x]) {
          const s0 = y; while (y <= yb && C[y * w + x]) y++;
          const e0 = y - 1, len = e0 - s0 + 1;
          if (len >= 1.9 * s && len <= 3.7 * s && s0 > ya + 1 && e0 < yb - 1) { found = { s0, e0 }; break; }
        } else y++;
      }
      if (found) {
        if (cur && x - cur.xe <= 1) { cur.xe = x; cur.s0.push(found.s0); cur.e0.push(found.e0); }
        else { cur = { xs: x, xe: x, s0: [found.s0], e0: [found.e0] }; strokes.push(cur); }
      }
    }
    if (!strokes.length) return null;
    const m = a => a.reduce((p, q) => p + q, 0) / a.length;
    const S = strokes.map(g => ({ x: (g.xs + g.xe) / 2, top: m(g.s0), bot: m(g.e0), cy: (m(g.s0) + m(g.e0)) / 2 }));
    const S1 = S[S.length - 1];
    if (hd.x - S1.x > lim * s || hd.x - S1.x < 0.75 * s) return null;
    const S0 = S.length > 1 ? S[S.length - 2] : null;
    if (S0 && S1.x - S0.x <= 0.95 * s && S1.x - S0.x >= 0.25 * s) {
      const cy = (S0.cy + S1.cy) / 2;
      if (Math.abs(cy - hd.y) > 0.9 * s) return null;
      if (S0.cy < S1.cy - 0.18 * s) return 'n';
      return '#';
    }
    if (S1.bot > hd.y + 0.05 * s && S1.bot < hd.y + 1.4 * s) return 'b';
    return null;
  }

  /* ---------- Schlüssel, Vorzeichen, Taktangabe am Zeilenanfang ---------- */
  function analyzePreamble(C, w, h, st, heads) {
    const s = st.s, y0 = st.y[0], y4 = st.y[4];
    const ra = Math.max(0, Math.round(y0 - 2.0 * s)), rb = Math.min(h - 1, Math.round(y4 + 2.0 * s));
    const x0 = st.left, x1 = st.right;
    const colInk = [];
    for (let x = x0; x <= x1; x++) {
      let v = 0; for (let y = ra; y <= rb; y++) if (C[y * w + x]) { v = 1; break; }
      colInk.push(v);
    }
    const segs = []; const gapMax = Math.max(1, Math.round(0.2 * s));
    let cur = null;
    for (let i = 0; i < colInk.length; i++) {
      if (colInk[i]) { if (cur && i - cur.b <= gapMax + 1) cur.b = i; else { cur = { a: i, b: i }; segs.push(cur); } }
    }
    segs.forEach(g => { g.a += x0; g.b += x0; });
    const wa = Math.max(0, Math.round(y0 - 2.6 * s)), wb = Math.min(h - 1, Math.round(y4 + 2.6 * s));
    const info = sg => {
      const runs = []; let maxRun = 0;
      for (let x = sg.a; x <= sg.b; x++) {
        let best = 0, y = wa;
        while (y <= wb) { if (C[y * w + x]) { const s0 = y; while (y <= wb && C[y * w + x]) y++; best = Math.max(best, y - s0); } else y++; }
        runs.push(best); if (best > maxRun) maxRun = best;
      }
      const strokes = []; let g = null;
      runs.forEach((r, i) => {
        if (r >= 2.3 * s && r <= 3.7 * s) { if (g && i - g.e <= 1) g.e = i; else { g = { b: i, e: i }; strokes.push(g); } }
      });
      return { maxRun, strokes: strokes.map(q => sg.a + (q.b + q.e) / 2) };
    };
    let end = x0, seenClef = false, clef = null, clefOpen = false, clefExt = null; const keyStrokes = [];
    for (const sg of segs) {
      const wd = sg.b - sg.a + 1;
      if (seenClef && heads.some(hd => hd.x >= sg.a - 1 && hd.x <= sg.b + 1 && hd.y > y0 - 4 * s && hd.y < y4 + 4 * s)) break;
      const inf = info(sg);
      if (!seenClef) {
        if (wd <= 0.4 * s && inf.maxRun >= 3.6 * s) { end = sg.b; continue; }
        if (wd >= 1.4 * s) {
          // Höhe des Schlüssels
          let top = h, bot = 0;
          const ta = Math.max(0, Math.round(y0 - 4 * s)), tb = Math.min(h - 1, Math.round(y4 + 4 * s));
          for (let x = sg.a; x <= sg.b; x++) for (let y = ta; y <= tb; y++) if (C[y * w + x]) { if (y < top) top = y; if (y > bot) bot = y; }
          clefExt = [+((y0 - top) / s).toFixed(2), +((bot - y4) / s).toFixed(2), +(wd / s).toFixed(2), +((bot - top) / s).toFixed(2)];
          clef = (y0 - top) >= 0.8 * s ? 'treble' : 'bass';
          seenClef = true; end = sg.b; clefOpen = clef === 'bass';
          if (wd > 3.6 * s) {
            const rest = { a: sg.a + Math.round(3.0 * s), b: sg.b };
            const ri = info(rest);
            keyStrokes.push(...ri.strokes);
          }
          continue;
        }
        break;
      }
      if (clefOpen && wd <= 0.75 * s && inf.maxRun < 2.3 * s && sg.a - end <= 0.9 * s) { end = sg.b; continue; }  // Punkte des Bassschlüssels
      if (sg.a - end > 2.2 * s) break;
      clefOpen = false;
      {
        // Taktangabe: Ziffern füllen (fast) die ganze Notenzeilenhöhe
        let top = h, bot = 0;
        for (let x = sg.a; x <= sg.b; x++) for (let y = Math.round(y0 - 0.8 * s); y <= Math.round(y4 + 0.8 * s); y++) if (C[y * w + x]) { if (y < top) top = y; if (y > bot) bot = y; }
        if (global.OMR_DEBUG) (global.OMR_DEBUG.ts = global.OMR_DEBUG.ts || []).push([sg.a, sg.b, +(wd / s).toFixed(2), +((bot - top) / s).toFixed(2), heads.filter(hd => hd.x >= sg.a - 1 && hd.x <= sg.b + 1).length]);
        if (wd >= 0.9 * s && wd <= 3.2 * s && bot - top >= 3.4 * s && inf.strokes.length < 2 && !heads.some(hd => hd.x >= sg.a - 1 && hd.x <= sg.b + 1)) { end = sg.b; continue; }
      }
      if (inf.strokes.length >= 1 && inf.maxRun < 3.7 * s && wd <= 6 * s && (inf.strokes.length >= 2 || wd <= 1.25 * s)) { keyStrokes.push(...inf.strokes); end = sg.b; continue; }
      break;
    }
    let pairs = 0, singles = 0;
    keyStrokes.sort((a, b) => a - b);
    for (let i = 0; i < keyStrokes.length;) {
      if (i + 1 < keyStrokes.length && keyStrokes[i + 1] - keyStrokes[i] <= 0.85 * s) { pairs++; i += 2; } else { singles++; i++; }
    }
    let key = 0;
    if (pairs > 0 && pairs >= singles) key = Math.min(7, pairs);
    else if (singles > 0) key = -Math.min(7, singles);
    if (global.OMR_DEBUG) (global.OMR_DEBUG.pre = global.OMR_DEBUG.pre || []).push({ segs: segs.map(g => [g.a, g.b]), end, clef, key, pairs, singles, ks: keyStrokes, clefExt });
    return { end, clef, key };
  }

  /* ---------- Seite analysieren ---------- */
  function analyzePage(img) {
    const B = binarize(img); const { w, h } = B;
    const staves = findStaves(B);
    if (!staves.length) return { w, h, staves: [], systems: [], s: 0 };
    const C = cleanStaffLines(B, staves);
    const sMed = median(staves.map(q => q.s));
    if (global.OMR_DEBUG) { global.OMR_DEBUG.C = C; global.OMR_DEBUG.B = B.bin; global.OMR_DEBUG.w = w; }
    const D = distTransform(C, w, h);

    /* gefüllte Köpfe */
    const T = Math.round(0.36 * sMed * 3);
    const seen = new Uint8Array(w * h), stack = new Int32Array(w * h);
    const cand = [];
    for (const st of staves) {
      const ya = Math.max(0, Math.round(st.y[0] - 4.3 * st.s)), yb = Math.min(h - 1, Math.round(st.y[4] + 4.3 * st.s));
      for (let y = ya; y <= yb; y++) for (let x = st.left; x <= st.right; x++) {
        const i = y * w + x;
        if (seen[i] || D[i] < T) continue;
        let sp = 0, n = 0, sx = 0, sy = 0, bx0 = x, bx1 = x, by0 = y, by1 = y;
        stack[sp++] = i; seen[i] = 1;
        while (sp) {
          const j = stack[--sp], jx = j % w, jy = (j - jx) / w;
          n++; sx += jx; sy += jy;
          if (jx < bx0) bx0 = jx; if (jx > bx1) bx1 = jx; if (jy < by0) by0 = jy; if (jy > by1) by1 = jy;
          const nb = [jx > 0 ? j - 1 : -1, jx < w - 1 ? j + 1 : -1, jy > 0 ? j - w : -1, jy < h - 1 ? j + w : -1];
          for (const k of nb) if (k >= 0 && !seen[k] && D[k] >= T) { seen[k] = 1; stack[sp++] = k; }
        }
        if (bx1 - bx0 <= 1.1 * sMed && by1 - by0 <= 1.1 * sMed) cand.push({ x: sx / n, y: sy / n, hollow: false });
      }
    }
    /* hohle Köpfe */
    const dbg = [];
    for (const IM of [C, B.bin]) {
    const colRun = (x, y) => {
      let best = 0;
      for (let dy = -2; dy <= 2; dy++) {
        const yy = Math.round(y) + dy;
        if (x < 0 || x >= w || yy < 0 || yy >= h || !IM[yy * w + x]) continue;
        let a = yy, b = yy;
        while (a > 0 && IM[(a - 1) * w + x]) a--;
        while (b < h - 1 && IM[(b + 1) * w + x]) b++;
        if (b - a + 1 > best) best = b - a + 1;
      }
      return best;
    };
    for (const ho of findHoles(IM, w, h)) {
      const bw = ho.x1 - ho.x0 + 1, bh = ho.y1 - ho.y0 + 1;
      if (ho.area < 0.1 * sMed * sMed || ho.area > 0.65 * sMed * sMed) continue;
      if (bw < 0.5 * sMed || bw > 1.1 * sMed || bh < 0.2 * sMed || bh > 1.0 * sMed) continue;
      const fillR = ho.area / (bw * bh);
      if (fillR < 0.5 || fillR > 0.88) continue;
      let ok = 0, bigTk = 0; const tot = 32, thick = 1.5;
      let thickSum = 0;
      for (let k = 0; k < tot; k++) {
        const a = k * 2 * Math.PI / tot, ca = Math.cos(a), sa = Math.sin(a);
        let r = 0, hit = false;
        for (; r < 0.9 * sMed; r += 0.5) {
          const px = Math.round(ho.cx + ca * r), py = Math.round(ho.cy + sa * r);
          if (px < 0 || px >= w || py < 0 || py >= h) break;
          if (IM[py * w + px]) { hit = true; break; }
        }
        if (!hit) continue;
        let good = true, tk = 0;
        for (let q2 = 0; q2 < 0.7 * sMed; q2 += 0.5) {
          const px = Math.round(ho.cx + ca * (r + q2)), py = Math.round(ho.cy + sa * (r + q2));
          if (px < 0 || px >= w || py < 0 || py >= h || !IM[py * w + px]) break;
          tk = q2;
        }
        if (tk + 0.5 < thick) good = false;
        thickSum += tk; if (tk > 0.5 * sMed) bigTk++;
        if (good) ok++;
      }
      // Kreuz/Auflösungszeichen: lange Striche links UND rechts
      let L = 0, R = 0;
      for (let dx = 0.12 * sMed; dx <= 0.75 * sMed; dx += 1) {
        L = Math.max(L, colRun(Math.round(ho.cx - dx), ho.cy)); R = Math.max(R, colRun(Math.round(ho.cx + dx), ho.cy));
      }
      const info = { x: Math.round(ho.cx), y: Math.round(ho.cy), bw, bh, ok, L: Math.round(L / sMed * 10) / 10, R: Math.round(R / sMed * 10) / 10 };
      dbg.push(info);
      let aligned = false, farRight = false;
      for (const st of staves) if (ho.cx >= st.left && ho.cx <= st.right && ho.cy > st.y[0] - 5 * st.s && ho.cy < st.y[4] + 5 * st.s && ho.cx > st.left + 7.5 * st.s) farRight = true;
      for (const st of staves) {
        if (ho.cx < st.left || ho.cx > st.right) continue;
        const g = (st.y[4] - ho.cy) / (st.s / 2);
        if (Math.abs(g - Math.round(g)) <= 0.3 && Math.abs(g - 4) <= 12) { aligned = true; break; }
      }
      // Ringdichte: um das Loch herum muss in allen Richtungen dichte Tinte liegen (Notenkopf), nicht nur eine dünne Linie (Fähnchen)
      let rn = 0, rc = 0, onLineFlag = false;
      {
        let onLine = false;
        for (const st of staves) { if (ho.cx < st.left || ho.cx > st.right) continue; const g = (st.y[4] - ho.cy) / (st.s / 2); if (Math.abs(g - Math.round(g)) <= 0.3 && Math.round(g) % 2 === 0) { onLine = true; onLineFlag = true; } }
        const rxo = bw / 2 + 0.22 * sMed, ryo = bh / 2 + 0.2 * sMed, rxi = bw / 2 + 0.5, ryi = bh / 2 + 0.5;
        for (let yy = Math.floor(ho.cy - ryo); yy <= Math.ceil(ho.cy + ryo); yy++) for (let xx = Math.floor(ho.cx - rxo); xx <= Math.ceil(ho.cx + rxo); xx++) {
          if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue;
          const ex = (xx - ho.cx) / rxo, ey = (yy - ho.cy) / ryo; if (ex * ex + ey * ey > 1) continue;
          const ix = (xx - ho.cx) / rxi, iy = (yy - ho.cy) / ryi; if (ix * ix + iy * iy < 1) continue;
          rn++; rc += (C[yy * w + xx] || (onLine && B.bin[yy * w + xx])) ? 1 : 0;
        }
      }
      ho.onLine = onLineFlag;
      const ringFrac = rn ? rc / rn : 0;
      info.ringFrac = +ringFrac.toFixed(2);
      info.fillR = +fillR.toFixed(2); info.bigTk = bigTk; info.tkAvg = +(thickSum / tot / sMed).toFixed(2); info.aligned = aligned;
      if (aligned && bigTk <= (ringFrac >= 0.88 && farRight && ((Math.max(L, R) >= 2.5 * sMed && Math.min(L, R) <= 2.2 * sMed) || (ringFrac >= 0.9 && Math.max(L, R) < 1.5 * sMed)) ? 10 : 3) && ringFrac >= (ho.onLine && Math.min(L, R) <= 1.0 * sMed && Math.max(L, R) <= 4.2 * sMed ? 0.5 : 0.8) && ok / tot >= 0.8 && !(L >= (ringFrac >= 0.88 ? 2.4 : 1.9) * sMed && R >= (ringFrac >= 0.88 ? 2.4 : 1.9) * sMed)) cand.push({ x: ho.cx, y: ho.cy, hollow: true });
      if (!aligned && farRight && bh <= 0.45 * sMed && bw >= 0.6 * sMed && ringFrac >= 0.88 && Math.max(L, R) >= 2.5 * sMed) {
        for (const st of staves) {
          if (ho.cx < st.left || ho.cx > st.right) continue;
          const g = (st.y[4] - ho.cy) / (st.s / 2);
          if ((g > -1.3 && g < 9.3) || g < -9 || g > 17) continue;
          for (const e of [Math.floor(g), Math.ceil(g)]) {
            if (e % 2 !== 0 || Math.abs(e - g) > 1.3) continue;
            if (e >= 0 && e <= 8) continue;
            const ly = Math.round(st.y[4] - e * (st.s / 2));
            let hit = 0, tot = 0;
            for (let xx = Math.round(ho.cx - 0.7 * sMed); xx <= Math.round(ho.cx + 0.7 * sMed); xx++) { tot++; for (let dy = -1; dy <= 1; dy++) if (B.bin[(ly + dy) * w + xx]) { hit++; break; } }
            if (hit / tot >= 0.8) { cand.push({ x: ho.cx, y: ly, hollow: true }); break; }
          }
        }
      }
    }
    }
    if (global.OMR_DEBUG) global.OMR_DEBUG.holes = dbg;
    /* Köpfen Zeilen zuordnen */
    for (const st of staves) st.heads = [];
    for (const c of cand) {
      let bestSt = null, bd = 1e9;
      for (const st of staves) {
        if (c.x < st.left - 2 || c.x > st.right + 2) continue;
        const d = c.y < st.y[0] ? st.y[0] - c.y : c.y > st.y[4] ? c.y - st.y[4] : 0;
        if (d <= 4.2 * st.s && d < bd) { bd = d; bestSt = st; }
      }
      if (bestSt) bestSt.heads.push(c);
    }
    for (const st of staves) {
      const dedup = [];
      for (const c of st.heads) { if (!dedup.some(o => Math.abs(o.x - c.x) < 0.45 * st.s && Math.abs(o.y - c.y) < 0.45 * st.s)) dedup.push(c); }
      st.heads = dedup;
    }

    /* pro Zeile Details */
    staves.forEach((st, si) => {
      const s = st.s;
      const pre = analyzePreamble(C, w, h, st, st.heads);
      st.preEnd = pre.end; st.clef = pre.clef; st.keyDetected = pre.key;
      st.heads = st.heads.filter(c => c.x > pre.end + 0.3 * s).sort((a, b) => a.x - b.x || a.y - b.y);
      /* Köpfe außerhalb des Systems brauchen eine Hilfslinie */
      st.heads = st.heads.filter(hd => {
        const stp = Math.round((st.y[4] - hd.y) / (s / 2));
        if (stp > -2 && stp < 10) return true;
        const L = stp <= -2 ? (stp % 2 === 0 ? stp : stp + 1) : (stp % 2 === 0 ? stp : stp - 1);
        const ly = Math.round(st.y[4] - L * (s / 2));
        let hit = 0, tot = 0;
        for (let x = Math.round(hd.x - 0.6 * s); x <= Math.round(hd.x + 0.6 * s); x++) {
          tot++;
          let ok = false;
          for (let dy = -1; dy <= 1 && !ok; dy++) { const k = (ly + dy) * w + x; if (C[k] || B.bin[k]) ok = true; }
          if (ok) hit++;
        }
        return hit / tot >= 0.7;
      });
      st.heads.forEach((hd, hi) => {
        hd.id = si + '.' + hi; hd.staff = si;
        hd.step = Math.round((st.y[4] - hd.y) / (s / 2));
        // Hals
        let best = { len: 0 };
        for (const side of [1, -1]) {
          for (let dx = Math.round(0.35 * s); dx <= Math.round(0.88 * s); dx++) {
            const x = Math.round(hd.x + side * dx);
            for (const dir of [-1, 1]) {
              const r = vrun(C, w, h, x, Math.round(hd.y), dir, Math.round(6.5 * s), Math.round(0.5 * s));
              if (r.len > best.len) best = { len: r.len, x, dir, end: r.end };
            }
          }
        }
        hd.stem = best.len >= 2.0 * s;
        if (hd.stem) {
          hd.dir = best.dir; hd.stemX = best.x; hd.tip = best.end;
          hd.beams = countBeams(C, w, h, best.x, best.end, best.dir, s);
        } else { hd.dir = 0; hd.beams = 0; }
        // Dauer
        let d;
        if (hd.hollow) d = hd.stem ? 2 : 4;
        else if (!hd.stem) d = 1;
        else d = [1, 0.5, 0.25, 0.125][Math.min(hd.beams, 3)];
        // Punkt
        let dot = false;
        outer: for (const dxm of [1.0, 1.15, 1.3, 1.5]) for (const dyy of [0, -0.5 * s]) {
          const dxc = hd.x + dxm * s, dyc = hd.y + dyy, r = Math.max(1, 0.11 * s);
          const inner = inkFrac(C, w, h, dxc - r, dyc - r, dxc + r, dyc + r);
          if (global.OMR_DEBUG) (global.OMR_DEBUG.dots = global.OMR_DEBUG.dots || []).push([hd.id, dxm, Math.round(dyy), +inner.toFixed(2)]);
          if (inner >= 0.7) {
            const R = r + 0.25 * s;
            const bigA = (2 * Math.round(R) + 1) * (2 * Math.round(R) + 1), inA = (2 * Math.round(r) + 1) * (2 * Math.round(r) + 1);
            const big = inkFrac(C, w, h, dxc - R, dyc - R, dxc + R, dyc + R) * bigA, inn = inner * inA;
            if ((big - inn) / (bigA - inA) <= 0.25) { dot = true; break outer; }
          }
        }
        hd.dot = dot; hd.dur = d * (dot ? 1.5 : 1);
        hd.acc = accidentalFor(C, w, h, hd, s, st.heads);
      });

      /* Haltebögen: Bogen zwischen zwei gleich hohen Köpfen */
      st.heads.forEach((A, ai) => {
        const Bh = st.heads.slice(ai + 1).find(q => q.step === A.step && q.x - A.x > 1.5 * s);
        if (!Bh) return;
        const gap = Bh.x - A.x;
        if (gap > 16 * s) return;
        if (st.heads.some(q => q !== A && q !== Bh && q.x > A.x + 0.6 * s && q.x < Bh.x - 0.6 * s)) return;
        const xa = Math.round(A.x + 0.9 * s), xb = Math.round(Bh.x - 0.9 * s);
        if (xb - xa < 4) return;
        for (const sg of [1, -1]) {
          let cols = 0, tot = 0, prev = null, smooth = true;
          for (let x = xa; x <= xb; x++) {
            tot++;
            for (let k = 0.45; k <= 2.0; k += 0.05) {
              const y = Math.round(A.y + sg * k * s);
              if (y >= 0 && y < h && C[y * w + x]) {
                cols++;
                if (prev !== null && Math.abs(y - prev) > 0.35 * s) smooth = false;
                prev = y; break;
              }
            }
          }
          if (cols / tot >= 0.9 && smooth) { A.tieNext = Bh.id; Bh.tiePrev = A.id; break; }
        }
      });

      /* Pausen */
      st.rests = [];
      const ya = Math.round(st.y[0] - 0.3 * s), yb = Math.round(st.y[4] + 0.3 * s);
      const seen2 = new Uint8Array((st.right - st.left + 1) * (yb - ya + 1));
      const sw = st.right - st.left + 1;
      for (let y = ya; y <= yb; y++) for (let x = Math.round(pre.end + 0.5 * s); x <= st.right; x++) {
        if (!C[y * w + x] || seen2[(y - ya) * sw + (x - st.left)]) continue;
        let sp = 0, n = 0, bx0 = x, bx1 = x, by0 = y, by1 = y, sx = 0, sy = 0;
        stack[sp++] = y * w + x; seen2[(y - ya) * sw + (x - st.left)] = 1;
        const pix = [];
        while (sp) {
          const j = stack[--sp], jx = j % w, jy = (j - jx) / w;
          n++; sx += jx; sy += jy; pix.push(j);
          if (jx < bx0) bx0 = jx; if (jx > bx1) bx1 = jx; if (jy < by0) by0 = jy; if (jy > by1) by1 = jy;
          for (const [nx, ny] of [[jx - 1, jy], [jx + 1, jy], [jx, jy - 1], [jx, jy + 1]]) {
            if (nx < st.left || nx > st.right || ny < ya || ny > yb) continue;
            const k = ny * w + nx, si2 = (ny - ya) * sw + (nx - st.left);
            if (C[k] && !seen2[si2]) { seen2[si2] = 1; stack[sp++] = k; }
          }
        }
        const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
        if (n < 0.1 * s * s) continue;
        const cx = sx / n, cy = sy / n;
        // lange senkrechte Striche ausschließen
        let maxRun = 0;
        for (let xx = bx0; xx <= bx1; xx++) { let r = 0, best2 = 0; for (let yy = by0; yy <= by1; yy++) { if (C[yy * w + xx]) { r++; if (r > best2) best2 = r; } else r = 0; } if (best2 > maxRun) maxRun = best2; }
        // zu nah an einem Kopf?
        if (st.heads.some(hd => Math.abs(hd.x - cx) < 1.2 * s && Math.abs(hd.y - cy) < 2.2 * s)) continue;
        const fill = n / (bw * bh);
        if (bw >= 0.8 * s && bw <= 1.7 * s && bh >= 0.3 * s && bh <= 0.75 * s && fill >= 0.8) {
          if (Math.abs(by0 - st.y[1]) <= 0.35 * s) st.rests.push({ x: cx, y: cy, dur: -1, kind: 'whole' });
          else if (Math.abs(by1 - st.y[2]) <= 0.35 * s) st.rests.push({ x: cx, y: cy, dur: 2, kind: 'half', bx1 });
        } else if (bw >= 0.5 * s && bw <= 1.6 * s && bh >= 2.0 * s && bh <= 3.7 * s && maxRun < 1.7 * s && Math.abs(cy - st.y[2]) < 1.3 * s) {
          st.rests.push({ x: cx, y: cy, dur: 1, kind: 'quarter', bx1 });
        } else if (bw >= 0.6 * s && bw <= 1.5 * s && bh >= 1.2 * s && bh < 2.0 * s && maxRun < 1.1 * s && Math.abs(cy - st.y[2]) < 1.3 * s) {
          st.rests.push({ x: cx, y: cy, dur: 0.5, kind: 'eighth', bx1 });
        }
      }

      st.rests.forEach(r => {
        if (r.dur <= 0) return;
        const rr = Math.max(1.5, 0.13 * s);
        const yBase = r.kind === 'quarter' ? st.y[2] : r.y;
        let found = false;
        for (const dxm of [0.45, 0.6, 0.75, 0.9, 1.05, 1.2]) {
          for (const dyy of [-0.9, -0.7, -0.5, -0.3, -0.1, 0.1, 0.3]) {
            const dxc = r.bx1 + dxm * s, dyc = yBase + dyy * s;
            if (inkFrac(C, w, h, dxc - rr, dyc - rr, dxc + rr, dyc + rr) < 0.75) continue;
            const R = rr + 0.3 * s, bigA = (2 * Math.round(R) + 1) ** 2, inA = (2 * Math.round(rr) + 1) ** 2;
            const big = inkFrac(C, w, h, dxc - R, dyc - R, dxc + R, dyc + R) * bigA, inn = inkFrac(C, w, h, dxc - rr, dyc - rr, dxc + rr, dyc + rr) * inA;
            if ((big - inn) / (bigA - inA) <= 0.2) { found = true; break; }
          }
          if (found) break;
        }
        if (found) { r.dur *= 1.5; r.dot = true; }
      });
      /* Taktstriche */
      const bl = [];
      for (let x = Math.round(pre.end + 0.4 * s); x <= st.right + 2; x++) {
        let miss = 0, y;
        for (y = Math.round(st.y[0]); y <= Math.round(st.y[4]); y++) if (x < w && !C[y * w + x] && !B.bin[y * w + x]) { miss++; }
        if (miss > 1) continue;
        // darf nicht als Notenhals auftreten
        if (st.heads.some(hd => Math.abs(hd.x - x) <= 1.0 * s)) continue;
        // muss über die Linien hinaus oder genau auf ihnen enden
        if (bl.length && x - bl[bl.length - 1].b <= 0.8 * s) bl[bl.length - 1].b = x; else bl.push({ a: x, b: x });
      }
      st.barlines = bl.map(g => (g.a + g.b) / 2);
    });

    /* Systeme: Zeilen, die links durch einen Taktstrich verbunden sind */
    const systems = []; let curSys = null;
    staves.forEach((st, i) => {
      let conn = false;
      if (i > 0) {
        const p = staves[i - 1], ga = Math.round(p.y[4] + 2), gb = Math.round(st.y[0] - 2);
        if (gb > ga) for (let x = st.left - 2; x <= st.left + Math.ceil(0.5 * st.s) + 2; x++) {
          let c = 0; for (let y = ga; y <= gb; y++) c += B.bin[y * w + x];
          if (c >= 0.93 * (gb - ga + 1)) { conn = true; break; }
        }
      }
      if (conn && curSys) curSys.push(i); else { curSys = [i]; systems.push(curSys); }
    });
    staves.forEach(st => { delete st.lines; });
    return { w, h, staves, systems, s: sMed };
  }

  /* ---------- Aus den Seiten Noten zusammensetzen ---------- */
  function keyAlter(k, letter) {
    if (k > 0) return SHARP_ORDER.slice(0, k).includes(letter) ? 1 : 0;
    if (k < 0) return FLAT_ORDER.slice(0, -k).includes(letter) ? -1 : 0;
    return 0;
  }

  function assemble(pages, opts) {
    opts = opts || {};
    const deleted = opts.deleted || new Set();
    let k = opts.key;
    if (k == null) {
      const votes = {};
      pages.forEach(p => p.staves.forEach(st => { votes[st.keyDetected] = (votes[st.keyDetected] || 0) + 1; }));
      k = 0; let best = 0; for (const v in votes) if (votes[v] > best) { best = votes[v]; k = +v; }
    }
    const measures = []; let sysCount = 0;
    pages.forEach((pg, pi) => {
      pg.staves.forEach((st, si) => { st.id = pi + ':' + si; st.page = pi; });
      pg.systems.forEach(sys => {
        const sysI = sysCount++;
        const sts = sys.map(i => pg.staves[i]);
        const s = median(sts.map(q => q.s));
        const start = Math.max(...sts.map(q => q.preEnd)) + 0.3 * s;
        const end = Math.max(...sts.map(q => q.right));
        let bx = [];
        if (sts.length > 1) {
          // Echte Taktstriche laufen durch alle Zeilen des Systems (Notenhälse nicht)
          sts[0].barlines.forEach(x => {
            if (x > start + 1.5 * s && sts.every(q => q.barlines.some(y => Math.abs(y - x) <= 1.2 * s))) bx.push(x);
          });
          if (!bx.length) sts.forEach(q => q.barlines.forEach(x => { if (x > start + 1.5 * s) bx.push(x); }));
        } else sts.forEach(q => q.barlines.forEach(x => { if (x > start + 1.5 * s) bx.push(x); }));
        bx.sort((a, b) => a - b);
        const bs = [];
        for (const x of bx) { if (!bs.length || x - bs[bs.length - 1] > 1.0 * s) bs.push(x); }
        const B = [start]; bs.forEach(x => { if (x < end - 1.5 * s) B.push(x); });
        B.push(end);
        for (let m = 0; m + 1 < B.length; m++) {
          const A = B[m], Z = B[m + 1];
          const meas = { staves: [], A, Z, s, sysI, mI: m, nst: sts.length, nm: B.length - 1 };
          sts.forEach((st, idx) => {
            const clef = (opts.clef && opts.clef[st.id]) || st.clef || (idx === 0 ? 'treble' : 'bass');
            // Auf einem echten Taktstrich sitzt kein Notenkopf (Reste vom Taktstrich-Ende werden sonst zu falschen Tönen)
            const heads = st.heads.filter(hd => hd.x > A && hd.x <= Z && !deleted.has(pi + ':' + hd.id) && !(m > 0 && hd.x - A < 1.0 * s && !hd.stem) && !(m + 2 < B.length && Z - hd.x < 1.0 * s && !hd.stem));
            const rests = st.rests.filter(r => r.x > A && r.x <= Z);
            if (!heads.length && !rests.length) return;
            // Tonhöhen mit Versetzungszeichen
            const base = clef === 'bass' ? 18 : 30;
            const memo = {};
            heads.slice().sort((a, b) => a.x - b.x || a.y - b.y).forEach(hd => {
              const dn = base + hd.step, letter = ((dn % 7) + 7) % 7, oct = Math.floor(dn / 7);
              let alt;
              if (hd.acc === '#') alt = 1; else if (hd.acc === 'b') alt = -1; else if (hd.acc === 'n') alt = 0;
              if (alt !== undefined) memo[dn] = alt; else alt = memo[dn] !== undefined ? memo[dn] : keyAlter(k, letter);
              hd.midi = (oct + 1) * 12 + LET[letter] + alt;
              hd.hand = clef === 'bass' ? 'L' : 'R';
            });
            // Stimmen
            // Akkord mit gemeinsamem Hals: der untere Kopf sieht den Hals oben und gilt sonst fälschlich als zweite Stimme
            heads.forEach(u => { if (u.dir === -1 && u.stem) { const d = heads.find(o => o !== u && o.dir === 1 && o.stem && Math.abs(o.x - u.x) <= 1.3 * s && u.step < o.step && o.dur === u.dur); if (d) u.dir = 1; } });
            const ups = heads.filter(hd => hd.dir === -1 && hd.stem), downs = heads.filter(hd => hd.dir === 1 && hd.stem);
            const two = ups.some(u => downs.some(d => Math.abs(u.x - d.x) <= 1.3 * s));
            const voices = [[], []];
            const evOf = (list, hd) => {
              // Sekunde bei Halben/Ganzen: die beiden Köpfe liegen versetzt nebeneinander, gehören aber zum selben Akkord
              const c = list.find(e => !e.rest && (Math.abs(e.x - hd.x) <= 1.3 * s || (hd.dur >= 2 && Math.abs(e.x - hd.x) <= 2.7 * s && e.heads.some(o => Math.abs(o.step - hd.step) === 1 && o.dur === hd.dur))));
              if (c) { c.heads.push(hd); c.dur = Math.max(c.dur, hd.dur); }
              else list.push({ x: hd.x, heads: [hd], dur: hd.dur, rest: false });
            };
            heads.slice().sort((a, b) => a.x - b.x).forEach(hd => evOf(voices[two && hd.dir === 1 ? 1 : 0], hd));
            rests.forEach(r => voices[two && r.y > st.y[2] ? 1 : 0].push({ x: r.x, heads: [], dur: r.dur, rest: true, whole: r.kind === 'whole' }));
            voices.forEach(v => v.sort((a, b) => a.x - b.x));
            meas.staves.push({ st, clef, idx, voices: voices.filter(v => v.length) });
          });
          measures.push(meas);
        }
      });
    });

    /* Taktlänge L bestimmen */
    let L = opts.L;
    if (!L) {
      const cnt = {};
      measures.forEach(m => m.staves.forEach(sv => sv.voices.forEach(v => {
        if (v.some(e => e.whole) || v.length < 2) return;
        const t = Math.round(v.reduce((a, e) => a + e.dur, 0) * 4) / 4;
        if (t >= 1) cnt[t] = (cnt[t] || 0) + 1;
      })));
      let best = 0; L = 4;
      for (const t in cnt) if (cnt[t] > best || (cnt[t] === best && +t > L)) { best = cnt[t]; L = +t; }
    }

    /* Triolen (Viertel+Achtel unter einer 3): Überschuss von 0,5 Schlägen */
    measures.forEach(m => m.staves.forEach(sv => sv.voices.forEach(v => {
      for (let guard = 0; guard < 3; guard++) {
        if (v.some(e => e.whole)) return;
        const tot = v.reduce((a, e) => a + e.dur, 0), ex = tot - (opts.L || L);
        const D0 = (opts.L || L);
        if (!(ex > 0.45 && ex < 0.55) && !(ex > 0.95 && ex < 1.05)) return;
        let on = 0, pick = -1;
        for (let j = 0; j + 1 < v.length; j++) {
          const sum = v[j].dur + v[j + 1].dur;
          if (!v[j].rest && Math.abs(sum - 1.5) < 0.01 && Math.abs(on - Math.round(on)) < 0.01 && v[j].dur !== v[j + 1].dur) { pick = j; break; }
          on += v[j].dur;
        }
        if (pick < 0) return;
        v[pick].dur *= 2 / 3; v[pick + 1].dur *= 2 / 3; v.trip = true;
        if (D0 <= 0) return;
      }
    })));

    /* Zeitleiste */
    const notes = []; let T0 = 0, anom = 0, nv = 0;
    measures.forEach((m, mi) => {
      let D = L;
      const tots = [];
      m.staves.forEach(sv => sv.voices.forEach(v => tots.push(v.reduce((a, e) => a + (e.whole ? 0 : e.dur), 0))));
      const mx = tots.length ? Math.max(...tots) : 0;
      if (mi === 0 && mx > 0 && mx < 0.75 * L && !m.staves.some(sv => sv.voices.some(v => v.some(e => e.whole)))) D = mx;
      else if (mx > D + 0.01) D = mx; // zu volle Takte werden länger statt schneller
      if (mi > 0) m.staves.forEach(sv => sv.voices.forEach(v => { if (!v.some(e => e.whole)) { anom += Math.abs(v.reduce((a, e) => a + e.dur, 0) - L); nv++; } }));
      m.staves.forEach(sv => sv.voices.forEach(v => {
        v.forEach(e => { if (e.whole) e.dur = D; });
        const total = v.reduce((a, e) => a + e.dur, 0);
        let f = 1; const onset = new Array(v.length).fill(0);
        if (total > D + 0.01) f = D / total;
        const deficit = D - total;
        let gapAt = -1;
        if (deficit > 0.2) {
          let bestEx = -1e9; const s = m.s;
          for (let j = 0; j <= v.length; j++) {
            const xp = j === 0 ? m.A : v[j - 1].x, xn = j < v.length ? v[j].x : m.Z;
            const nominal = j === 0 ? 1.3 * s : (1.1 * s + 0.9 * s * Math.log2(1 + v[j - 1].dur * 2));
            const ex = (xn - xp) - nominal;
            if (ex > bestEx) { bestEx = ex; gapAt = j; }
          }
        }
        let cur = 0;
        v.forEach((e, j) => {
          if (gapAt === j) cur += deficit;
          onset[j] = cur; cur += e.dur * f;
        });
        v.forEach((e, j) => {
          if (e.rest) return;
          e.heads.forEach(hd => {
            if (hd.midi == null) return;
            notes.push({ midi: hd.midi, t: T0 + onset[j], d: Math.max(0.1, e.dur * f), hand: hd.hand, hid: hd.id, page: sv.st.page });
          });
        });
      }));
      T0 += D;
    });
    /* Haltebögen: gebundene Noten zu einer langen verschmelzen */
    const byId = {}; notes.forEach(n => { byId[n.page + ':' + n.hid] = n; });
    const drop = new Set();
    pages.forEach((pg, pi) => pg.staves.forEach(st => st.heads.forEach(hd => {
      if (!hd.tieNext) return;
      const a = byId[pi + ':' + hd.id], b = byId[pi + ':' + hd.tieNext];
      if (a && b && a !== b && a.midi === b.midi) { a.d = Math.max(a.d, b.t + b.d - a.t); drop.add(b); byId[pi + ':' + hd.tieNext] = a; }
    })));
    for (let i = notes.length - 1; i >= 0; i--) if (drop.has(notes[i])) notes.splice(i, 1);
    notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
    const debug = measures.map(m => m.staves.map(sv => sv.voices.map(v => v.map(e => (e.rest ? 'r' : e.heads.map(h => h.midi).join('+')) + ':' + +e.dur.toFixed(2)).join(' '))));
    const cells = measures.map((m, mi) => ({ i: mi, sysI: m.sysI, mI: m.mI, nst: m.nst, nm: m.nm, A: m.A, Z: m.Z, first: mi === 0, st: m.staves.map(sv => ({ idx: sv.idx, nh: sv.voices.reduce((a, v) => a + v.filter(e => !e.rest).length, 0), pen: sv.voices.reduce((a, v) => a + (v.some(e => e.whole) ? 0 : Math.abs(v.reduce((q, e) => q + e.dur, 0) - L)) + (v.trip ? 0.1 : 0), 0) })) }));
    return { notes, L, key: k, measures: measures.length, total: T0, debug, anom, nv, cells };
  }

  /* Mehrere Erkennungen derselben Seite (verschiedene Auflösungen) zusammenführen:
     Pro Takt und Notenzeile zählen nur Ergebnisse, deren Stimmen den Takt gut füllen;
     unter ihnen gewinnt das Ergebnis, das die meisten Auflösungen gemeinsam erkennen. Fehler hängen meist an einer Auflösung. */
  function mergePages(pgs) {
    if (!pgs.length || !pgs[0].staves.length) return pgs[0];
    // Aufbau (Zeilen, Takte pro Zeile): ein zusätzlicher oder fehlender Taktstrich bei einer Auflösung verschiebt sonst alles
    const infos = pgs.map(pg => { const r = assemble([pg]); const cnt = {}; r.cells.forEach(c => { cnt[c.sysI] = c.nm; }); return { L: r.L, sig: pg.systems.map((s, i) => s.length + 'x' + (cnt[i] || 0)).join(',') }; });
    const tally = {}; infos.forEach(q => { tally[q.sig] = (tally[q.sig] || 0) + 1; });
    let bestSig = infos[0].sig; Object.keys(tally).forEach(k => { if (tally[k] > tally[bestSig]) bestSig = k; });
    pgs = pgs.filter((pg, i) => infos[i].sig === bestSig);
    const base = pgs[0];
    if (pgs.length < 2) return base;
    const L = infos[0].sig === bestSig ? infos[0].L : assemble([base]).L;
    const same = (o) => o.systems.length === base.systems.length && o.systems.every((s, i) => s.length === base.systems[i].length);
    const use = pgs.filter(same);
    const maps = use.map(pg => {
      const r = assemble([pg], { L, key: 0 }), mp = {};
      r.cells.forEach(c => {
        for (let p = 0; p < c.nst; p++) {
          const e = c.st.find(q => q.idx === p);
          const sig = e ? r.debug[c.i][c.st.indexOf(e)].join('|') : '';
          mp[c.sysI + ':' + c.mI + ':' + p] = { A: c.A, Z: c.Z, nm: c.nm, pen: c.first ? 0 : e ? e.pen : 0.5 * L, has: !!e, sig };
        }
      });
      return mp;
    });
    const cb = maps[0];
    let uid = 1e6;
    Object.keys(cb).forEach(key => {
      const cands = maps.map((m, i) => ({ i, c: m[key] })).filter(x => x.c && x.c.nm === cb[key].nm);
      if (cands.length < 2) return;
      const minPen = Math.min(...cands.map(x => x.c.pen));
      const valid = cands.filter(x => x.c.pen <= minPen + 0.05);
      const votes = {}; valid.forEach(x => { votes[x.c.sig] = (votes[x.c.sig] || 0) + 1; });
      let pick = valid[0];
      valid.forEach(x => { if (votes[x.c.sig] > votes[pick.c.sig]) pick = x; });
      if (pick.i === 0 || pick.c.sig === cb[key].sig) return;
      const b = cb[key], q = pick.c, o = use[pick.i];
      const [sysI, , pos] = key.split(':').map(Number);
      const bs = base.staves[base.systems[sysI][pos]], os = o.staves[o.systems[sysI][pos]];
      const sx = (bs.right - bs.left) / (os.right - os.left), sy = bs.s / os.s;
      const mx = x => bs.left + (x - os.left) * sx, my = y => bs.y[2] + (y - os.y[2]) * sy;
      const inB = h => h.x > b.A && h.x <= b.Z;
      const inO = h => h.x > q.A && h.x <= q.Z;
      const gone = new Set(bs.heads.filter(inB).map(h => h.id));
      bs.heads = bs.heads.filter(h => !inB(h));
      bs.heads.forEach(h => { if (h.tieNext != null && gone.has(h.tieNext)) delete h.tieNext; if (h.tiePrev != null && gone.has(h.tiePrev)) delete h.tiePrev; });
      bs.rests = bs.rests.filter(r => !(r.x > b.A && r.x <= b.Z));
      const map = new Map(), add = [];
      os.heads.filter(inO).forEach(h => { const n = Object.assign({}, h, { x: mx(h.x), y: my(h.y), id: ++uid }); map.set(h.id, n.id); add.push(n); });
      add.forEach(n => { if (n.tieNext != null) { if (map.has(n.tieNext)) n.tieNext = map.get(n.tieNext); else delete n.tieNext; } if (n.tiePrev != null) { if (map.has(n.tiePrev)) n.tiePrev = map.get(n.tiePrev); else delete n.tiePrev; } });
      bs.heads = bs.heads.concat(add).sort((a, c) => a.x - c.x);
      os.rests.filter(r => r.x > q.A && r.x <= q.Z).forEach(r => bs.rests.push(Object.assign({}, r, { x: mx(r.x), y: my(r.y) })));
    });
    return base;
  }

  function probe(img) {
    const st = findStaves(binarize(img));
    return st.length ? median(st.map(q => q.s)) : 0;
  }
  global.OMR = { analyzePage, assemble, mergePages, keyAlter, probe };
})(typeof window !== 'undefined' ? window : globalThis);
