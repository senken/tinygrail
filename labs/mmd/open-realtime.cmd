@echo off
setlocal
set "EDGE=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" set "EDGE=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"
if not exist "%EDGE%" exit /b 1
if /i "%~1"=="--check" exit /b 0
start "" "%EDGE%" --user-data-dir="%LOCALAPPDATA%\TinyGrail\RealtimeEdge" --force-high-performance-gpu --no-first-run --app=http://127.0.0.1:4178/gene/study/realtime.html
