@echo off
title Veklom Browser Agent Bridge
cd /d "%~dp0bridge"
echo Starting Veklom Local Bridge on http://127.0.0.1:47821 ...
node bin/vbridge.mjs serve
pause
