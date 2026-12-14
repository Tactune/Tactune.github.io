@echo off
cd /d "%~dp0public"
start http://localhost:8080
python -m http.server 8080
