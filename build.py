"""Baut die Seite aus src/ zusammen.
   python3 build.py            -> public/index.html  (Website-Projekt)
   python3 build.py artifact   -> dist.html          (Artifact-Variante ohne Dokumentkopf)"""
import os, sys
artifact = len(sys.argv) > 1 and sys.argv[1] == 'artifact'
t = open('src/index.html').read()
for tag, f in [('OMR', 'src/omr.js'), ('IO', 'src/io.js'), ('APP', 'src/app.js')]:
    js = open(f).read().replace('</script', '<\\/script')
    t = t.replace('<script>/*%s*/</script>' % tag, '<script>\n' + js + '\n</script>')

UI = '<span class="salstat" id="salStat" hidden aria-live="polite"><span class="bar"><i></i></span><b></b></span>'
BTN = '<button class="btn ghost" id="btnCredits" type="button">Credits &amp; Licenses</button>'
SECTION = '''<section id="stCredits" hidden style="display:flex;flex-direction:column;gap:12px">
      <h2>Credits &amp; Licenses</h2>
      <div class="credits">
        <p><b>Salamander Grand Piano V3</b></p>
        <p><b>Original Author and Recording:</b> Alexander Holm</p>
        <p><b>Instrument:</b> Yamaha C5 Grand Piano</p>
        <p><b>License:</b> Creative Commons Attribution 3.0 Unported (CC BY 3.0)<br><a href="https://creativecommons.org/licenses/by/3.0/" target="_blank" rel="noopener">https://creativecommons.org/licenses/by/3.0/</a></p>
        <p><b>Original Source:</b><br><a href="https://github.com/sfzinstruments/SalamanderGrandPiano" target="_blank" rel="noopener">https://github.com/sfzinstruments/SalamanderGrandPiano</a></p>
        <p class="note">Der Konzertflügel dieser Website verwendet die Original-Samples, die lediglich abgespielt und in der Tonhöhe angepasst werden. Alexander Holm unterstützt oder sponsert diese Website nicht.</p>
        <p class="note"><b>Änderungen:</b> Die Original-Aufnahmen (FLAC, 24 Bit, 48 kHz) wurden für das Web in MP3 (VBR, ca. 190 kbit/s, 48 kHz, Stereo) umgewandelt und auf 12 Sekunden Länge mit 1 Sekunde Ausblendung gekürzt. Von den 16 Anschlagsstufen der Töne A, C, D#, F# jeder Oktave sind 8 enthalten (1, 3, 5, 7, 9, 11, 13, 16; bei anderer Stärke wird die nächstliegende Stufe gespielt); die Töne dazwischen entstehen durch Tonhöhenverschiebung. Details: sounds/salamander-grand-piano/MODIFICATIONS.txt.</p>
      </div>
      <div class="row"><span></span><button class="btn ghost" id="creditsBack" type="button">Zurück</button></div>
    </section>'''
CSS = '''  .salstat { display: inline-flex; align-items: center; gap: 8px; font: 500 11.5px var(--mono); color: var(--muted); align-self: center; }
  .salstat .bar { width: 64px; height: 4px; border-radius: 4px; background: rgba(255,255,255,.12); overflow: hidden; }
  .salstat .bar i { display: block; height: 100%; width: 0; background: var(--brass); transition: width .2s; }
  .rbtns { display: flex; gap: 8px; flex-wrap: wrap; }
  .credits { display: flex; flex-direction: column; gap: 8px; font-size: 14px; line-height: 1.45; overflow: auto; }
  .credits p { margin: 0; } .credits a { color: var(--brass); word-break: break-all; } .credits .note { color: var(--muted); font-size: 12.5px; }
'''
t = t.replace('<!--SAL_UI-->', UI).replace('<!--SAL_BTN-->', BTN).replace('<!--SAL_SECTION-->', SECTION)
t = t.replace('<!--SAL_SCRIPT-->', '<script>\n' + open('src/sal.js').read().replace('</script', '<\\/script') + '\n</script>')
t = t.replace('Klang: Flügel', 'Klang: Konzertflügel')
t = t.replace('</style>', CSS + '</style>', 1)
if artifact:
    out = 'dist.html'
else:
    t = ('<!doctype html>\n<html lang="de">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n'
         '<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0;background:#0d0b11;font:14px system-ui,sans-serif}[hidden]{display:none!important}</style>\n') + t
    out = 'public/index.html'
os.makedirs(os.path.dirname(out) or '.', exist_ok=True)
open(out, 'w').write(t)
print(out, len(t) // 1024, 'KB')
