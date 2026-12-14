#!/usr/bin/env python3
"""Maintainer tool (not needed by visitors or by anyone deploying the site).
Rebuilds public/sounds/salamander-grand-piano/ from the original Salamander Grand Piano V3
(https://github.com/sfzinstruments/SalamanderGrandPiano, folder Samples/, FLAC 24 bit / 48 kHz).
Usage: python3 tools/build-samples.py /path/to/SalamanderGrandPiano/Samples
"""
import sys, re, json, hashlib, subprocess, pathlib
from concurrent.futures import ThreadPoolExecutor
src = pathlib.Path(sys.argv[1]); root = pathlib.Path(__file__).resolve().parent.parent
out = root / 'public/sounds/salamander-grand-piano'; sm = out / 'samples'; sm.mkdir(parents=True, exist_ok=True)
pat = re.compile(r'^([A-G]#?\d)v(\d+)\.flac$')
files = sorted(f for f in src.iterdir() if pat.match(f.name))
assert len(files) == 480, f'expected 480 velocity samples, found {len(files)}'
# Auswahl der Stufen (Größe des ZIP-Downloads unter 30 MiB); mit KEEP = range(1, 17) entstehen alle 16 Stufen (ca. 61 MB)
KEEP = {1, 3, 5, 7, 9, 11, 13, 16}
files = [f for f in files if int(pat.match(f.name).group(2)) in KEEP]
def conv(f):
    o = sm / (f.stem + '.mp3')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', str(f), '-t', '12', '-af', 'afade=t=out:st=11:d=1',
                    '-c:a', 'libmp3lame', '-q:a', '2', '-ar', '48000', str(o)], check=True)
with ThreadPoolExecutor(2) as ex: list(ex.map(conv, files))
for old in sm.glob('*.mp3'):
    if int(pat.match(old.stem + '.flac').group(2)) not in KEEP: old.unlink()
mp3 = sorted(sm.glob('*.mp3')); assert len(mp3) == 30 * len(KEEP)
h = hashlib.sha1(); fm = {}
for p in mp3:
    h.update(p.name.encode()); h.update(str(p.stat().st_size).encode()); fm[p.stem] = 'samples/' + p.name
tot = sum(p.stat().st_size for p in mp3)
json.dump({'name': 'Salamander Grand Piano V3', 'version': h.hexdigest()[:10], 'format': 'mp3', 'layers': sorted(KEEP),
           'keycenters': 30, 'files': fm}, open(out / 'manifest.json', 'w'), separators=(',', ':'))
print(f'{len(mp3)} files, {tot/1e6:.1f} MB, largest {max(p.stat().st_size for p in mp3)/1e3:.0f} KB')
