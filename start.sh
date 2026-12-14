#!/bin/sh
cd "$(dirname "$0")/public" && echo "Notenfall: http://localhost:8080 (Strg+C beendet)" && python3 -m http.server 8080
