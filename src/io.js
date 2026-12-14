/* Notenfall – exakter Import: MusicXML (.musicxml/.xml/.mxl) und MIDI (.mid) */
(function (g) {
  'use strict';

  async function inflateRaw(u8) {
    const ds = new DecompressionStream('deflate-raw');
    const w = ds.writable.getWriter(); w.write(u8); w.close();
    return new Uint8Array(await new Response(ds.readable).arrayBuffer());
  }

  async function unzip(buf) {
    const u8 = new Uint8Array(buf), dv = new DataView(buf);
    let e = u8.length - 22;
    while (e >= 0 && dv.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('Keine gültige ZIP-Datei');
    const n = dv.getUint16(e + 10, true); let p = dv.getUint32(e + 16, true);
    const files = {}, td = new TextDecoder();
    for (let i = 0; i < n; i++) {
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
      const lho = dv.getUint32(p + 42, true);
      files[td.decode(u8.subarray(p + 46, p + 46 + nl))] = { method, csize, lho };
      p += 46 + nl + el + cl;
    }
    return {
      names: Object.keys(files),
      async read(name) {
        const f = files[name], lp = f.lho;
        const nl = dv.getUint16(lp + 26, true), el = dv.getUint16(lp + 28, true);
        const data = u8.subarray(lp + 30 + nl + el, lp + 30 + nl + el + f.csize);
        return f.method === 0 ? data : inflateRaw(data);
      }
    };
  }

  const kid = (el, tag) => { for (const c of el.children) if (c.tagName === tag) return c; return null; };
  const kidText = (el, tag) => { const c = kid(el, tag); return c ? c.textContent.trim() : null; };

  function parseMusicXML(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('MusicXML konnte nicht gelesen werden');
    const parts = [...doc.getElementsByTagName('part')];
    if (!parts.length) throw new Error('Keine Stimmen in der MusicXML-Datei');
    const STEP = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
    const notes = []; let bpm = null, beatsPerMeasure = 4;
    const titleEl = doc.getElementsByTagName('work-title')[0] || doc.getElementsByTagName('movement-title')[0];
    let maxStaff = 1;
    parts.forEach((part, pi) => {
      let div = 1, pos = 0, lastStart = 0; const open = {};
      for (const meas of part.children) {
        if (meas.tagName !== 'measure') continue;
        let measStart = pos, measMax = pos;
        for (const el of meas.children) {
          const tag = el.tagName;
          if (tag === 'attributes') {
            const d = kidText(el, 'divisions'); if (d) div = +d;
            const tm = kid(el, 'time'); if (tm) { const b = +kidText(tm, 'beats'), t = +kidText(tm, 'beat-type'); if (b && t) beatsPerMeasure = b * 4 / t; }
            const st = kidText(el, 'staves'); if (st) maxStaff = Math.max(maxStaff, +st);
          } else if (tag === 'direction') {
            const snd = el.getElementsByTagName('sound')[0];
            if (snd && snd.getAttribute('tempo') && bpm == null) bpm = +snd.getAttribute('tempo');
          } else if (tag === 'sound') {
            if (el.getAttribute('tempo') && bpm == null) bpm = +el.getAttribute('tempo');
          } else if (tag === 'backup') pos -= +kidText(el, 'duration') || 0;
          else if (tag === 'forward') pos += +kidText(el, 'duration') || 0;
          else if (tag === 'note') {
            const chord = !!kid(el, 'chord'), grace = !!kid(el, 'grace');
            const dur = +kidText(el, 'duration') || 0;
            const start = chord ? lastStart : pos;
            if (!chord && !grace) { lastStart = pos; pos += dur; }
            if (pos > measMax) measMax = pos;
            if (kid(el, 'rest') || grace) continue;
            const pit = kid(el, 'pitch'); if (!pit) continue;
            const alter = +kidText(pit, 'alter') || 0;
            const midi = (+kidText(pit, 'octave') + 1) * 12 + STEP[kidText(pit, 'step')] + Math.round(alter);
            const staff = +kidText(el, 'staff') || 1;
            const ties = [...el.children].filter(c => c.tagName === 'tie').map(c => c.getAttribute('type'));
            const key = pi + ':' + staff + ':' + midi;
            if (ties.includes('stop') && open[key]) {
              open[key].d += dur / div;
              if (!ties.includes('start')) delete open[key];
            } else {
              const n = { midi, t: start / div, d: dur / div, part: pi, staff };
              notes.push(n);
              if (ties.includes('start')) open[key] = n;
            }
          }
        }
        pos = Math.max(pos, measMax);
      }
    });
    const multiPart = parts.length > 1;
    notes.forEach(n => { n.hand = (maxStaff > 1 ? n.staff === 2 : multiPart ? n.part >= 1 : n.midi < 60) ? 'L' : 'R'; delete n.part; delete n.staff; });
    notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
    return { notes, bpm: bpm || 100, L: beatsPerMeasure, title: titleEl ? titleEl.textContent.trim() : null };
  }

  function parseMIDI(buf) {
    const dv = new DataView(buf), u8 = new Uint8Array(buf);
    let p = 0;
    const str = (n) => { let s = ''; for (let i = 0; i < n; i++) s += String.fromCharCode(u8[p++]); return s; };
    if (str(4) !== 'MThd') throw new Error('Keine MIDI-Datei');
    p += 4; const fmt = dv.getUint16(p); const ntr = dv.getUint16(p + 2); const division = dv.getUint16(p + 4); p += 6;
    if (division & 0x8000) throw new Error('Dieses MIDI-Zeitformat wird nicht unterstützt');
    const notes = []; let tempo = null, L = 4, title = null;
    for (let t = 0; t < ntr; t++) {
      if (str(4) !== 'MTrk') break;
      const len = dv.getUint32(p); p += 4; const end = p + len;
      let tick = 0, run = 0; const on = {};
      const vlq = () => { let v = 0, b; do { b = u8[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };
      while (p < end) {
        tick += vlq();
        let st = u8[p];
        if (st & 0x80) { run = st; p++; } else st = run;
        if (st === 0xff) {
          const type = u8[p++], l = vlq();
          if (type === 0x51 && tempo == null) tempo = 60000000 / ((u8[p] << 16) | (u8[p + 1] << 8) | u8[p + 2]);
          if (type === 0x58) L = u8[p] * 4 / Math.pow(2, u8[p + 1]);
          if (type === 0x03 && !title && l) { let s = ''; for (let i = 0; i < l; i++) s += String.fromCharCode(u8[p + i]); title = s; }
          p += l;
        } else if (st === 0xf0 || st === 0xf7) { p += vlq(); }
        else {
          const hi = st & 0xf0, ch = st & 15;
          if (hi === 0xc0 || hi === 0xd0) { p += 1; }
          else {
            const a = u8[p++], b = u8[p++];
            const key = ch + ':' + a;
            if (hi === 0x90 && b > 0) { if (ch !== 9) on[key] = tick; }
            else if (hi === 0x80 || (hi === 0x90 && b === 0)) {
              if (on[key] != null) { notes.push({ midi: a, t: on[key] / division, d: Math.max(0.05, (tick - on[key]) / division), hand: a < 60 ? 'L' : 'R' }); delete on[key]; }
            }
          }
        }
      }
      p = end;
    }
    notes.sort((a, b) => a.t - b.t || a.midi - b.midi);
    return { notes, bpm: tempo ? Math.round(tempo) : 100, L, title };
  }

  async function parseMXL(buf) {
    const z = await unzip(buf);
    const td = new TextDecoder();
    let root = null;
    if (z.names.includes('META-INF/container.xml')) {
      const c = td.decode(await z.read('META-INF/container.xml'));
      const m = c.match(/full-path="([^"]+)"/); if (m) root = m[1];
    }
    if (!root) root = z.names.find(n => /\.(xml|musicxml)$/i.test(n) && !/^META-INF/i.test(n));
    if (!root) throw new Error('Keine MusicXML-Datei im Archiv');
    return parseMusicXML(td.decode(await z.read(root)));
  }

  g.NotenIO = { parseMusicXML, parseMIDI, parseMXL };
})(window);
