@echo off
rem ============================================================
rem  WarGame offline launcher (Windows)
rem  Opens WarGame-offline.html in Chrome or Edge with software
rem  WebGL enabled, so the map works on PCs without graphics
rem  acceleration: virtual machines, remote desktop, old drivers,
rem  or browsers with hardware acceleration turned off.
rem  A separate browser profile is used so these settings never
rem  touch your normal browser.
rem ============================================================
setlocal
set "HTML=%~dp0WarGame-offline.html"
if not exist "%HTML%" (
  echo Cannot find WarGame-offline.html next to this launcher.
  echo Keep both files in the same folder.
  pause
  exit /b 1
)

set "B="
for %%P in ("%ProgramFiles%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" "%LocalAppData%\Google\Chrome\Application\chrome.exe" "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe") do (
  if not defined B if exist %%P set "B=%%~P"
)
if not defined B (
  echo Chrome or Edge was not found on this PC.
  echo Please open WarGame-offline.html with Firefox instead.
  pause
  exit /b 1
)

start "" "%B%" --user-data-dir="%TEMP%\WarGame-offline-browser" --no-first-run --no-default-browser-check --ignore-gpu-blocklist --enable-unsafe-swiftshader "%HTML%"
endlocal
