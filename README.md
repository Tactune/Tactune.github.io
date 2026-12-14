# Notenfall für GitHub Pages (mit Salamander-Konzertflügel)

Reine statische Website: kein Server, kein Backend, keine externe API. Veröffentlicht wird der Ordner `public/` über GitHub Pages.

```
notenfall/
├── public/                                   <- wird veröffentlicht
│   ├── index.html                            <- fertig gebaute Seite
│   ├── .nojekyll
│   └── sounds/salamander-grand-piano/
│       ├── samples/                          <- 480 fertige MP3-Samples
│       ├── manifest.json                     <- Liste der Samples
│       ├── CREDITS.txt / MODIFICATIONS.txt   <- Lizenz und Hinweis auf die Bearbeitung
├── src/                                      <- Quellcode (omr.js, io.js, app.js, sal.js, index.html)
├── tools/build-samples.py                    <- nur Wartung: baut samples/ aus den Originalen neu
├── build.py                                  <- baut public/index.html aus src/
├── .github/workflows/pages.yml               <- Veröffentlichung per GitHub Actions
└── start.sh / start.bat                      <- lokaler Test
```

## Samples

Die echten Salamander-Grand-Piano-V3-Samples sind bereits im Projekt: 240 MP3-Dateien (30 Tonhöhen x 8 Anschlagsstufen: 1, 3, 5, 7, 9, 11, 13, 16 der 16 Originalstufen), zusammen ca. 30 MB, größte Datei ca. 196 KB. Die Auswahl hält den Download dieses Projekts klein. Fehlende Stufen ersetzt die Seite durch die nächstliegende. Es ist nichts herunterzuladen, umzuwandeln oder einzustellen.

* Quelle: die Original-FLAC-Dateien (24 Bit, 48 kHz) aus https://github.com/sfzinstruments/SalamanderGrandPiano, selbst umgewandelt (ffmpeg, MP3 VBR ca. 190 kbit/s, auf 12 s gekürzt, letzte Sekunde ausgeblendet). Das ist verlustbehaftet. Genaue Angaben: `public/sounds/salamander-grand-piano/MODIFICATIONS.txt`.
* Limits von GitHub Pages werden eingehalten: keine Datei über 100 MB, Website weit unter 1 GB, kein Git LFS.
* `tools/build-samples.py` baut den Ordner reproduzierbar aus den Originalen neu (mit `KEEP = range(1, 17)` im Skript alle 16 Stufen, ca. 61 MB). Das ist nur für Wartung gedacht, zum Betrieb der Seite wird es nicht gebraucht.

## Veröffentlichen mit GitHub Pages

1. Neues Repository auf GitHub anlegen und den Projektordner pushen (`git add . && git commit -m "Notenfall" && git push`). Kein Git LFS verwenden.
2. Im Repository: **Settings > Pages > Build and deployment > Source: GitHub Actions**.
3. Der Workflow `.github/workflows/pages.yml` veröffentlicht bei jedem Push den Ordner `public/`. Die Adresse ist `https://<name>.github.io/<repository>/`.

Alle Pfade sind relativ, die Seite läuft daher unter jedem Unterpfad (z. B. `/repository/`) und lokal.

## So lädt die Seite

* **Beim Öffnen:** nur `manifest.json` (wenige KB). Die Seite erkennt so, dass der Konzertflügel da ist.
* **Beim Wählen von „Klang: Konzertflügel“ oder beim Laden eines Stücks:** nur die Samples, die das Stück braucht, nach Reihenfolge des ersten Einsatzes, drei parallel, mit Ladeanzeige. Die Seite bleibt bedienbar. Drückt jemand früh auf Play, beginnt die Wiedergabe, sobald das Laden fertig ist.
* **Caching:** GitHub Pages erlaubt keine eigenen Cache-Header (nur ca. 10 Minuten). Deshalb legt die Seite jede Datei im Cache Storage des Browsers ab, versioniert über das Manifest. Beim nächsten Besuch gibt es keine Downloads. Ändert sich das Manifest, wird der alte Cache gelöscht. Dekodierte Samples bleiben im Arbeitsspeicher und werden wiederverwendet.
* **Wiedergabe:** Samples werden vorab dekodiert und exakt auf der Audio-Uhr geplant (140 ms Vorlauf). Zwischentöne entstehen durch Tonhöhenverschiebung, die Anschlagsstärke wählt die Stufe nach den Grenzen der Original-SFZ-Datei (fehlt eine, die nächste), gleiche Töne dämpfen sich beim Neuanschlag, beim Ende klingt jeder Ton über einen kurzen Dämpfer aus, ein dezenter Raum liegt darüber.
* **Rückfall:** Fehlen die Samples, spielt der Konzertflügel mit dem bisherigen synthetischen Flügelklang, ohne Fehlermeldung.
* **Standard-Klang:** unverändert. Es gibt genau zwei Klänge: Standard und Konzertflügel.

Hinweis: PDF-Import lädt pdf.js von cdnjs (Internet nötig). MusicXML, MIDI und beide Klänge laufen auch offline.

## Credits & Licenses

In der Seite unter *Noten laden > Credits & Licenses* und in `public/sounds/salamander-grand-piano/CREDITS.txt`: Salamander Grand Piano V3, Original Author and Recording: Alexander Holm, Instrument: Yamaha C5 Grand Piano, Lizenz CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/), Quelle https://github.com/sfzinstruments/SalamanderGrandPiano. Alexander Holm unterstützt oder sponsert diese Website nicht.
