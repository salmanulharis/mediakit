@echo off
setlocal
title MediaKit preview
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js is needed to show the preview. Install it from nodejs.org, then try again.
  pause
  exit /b 1
)

if not exist "node_modules\vite\bin\vite.js" (
  echo Preparing the preview for first use. This needs an internet connection...
  set COREPACK_ENABLE_DOWNLOAD_PROMPT=0
  call corepack pnpm install --frozen-lockfile
  if errorlevel 1 goto failed
)
if not exist "dist\index.html" (
  node "node_modules\vite\bin\vite.js" build
  if errorlevel 1 goto failed
)

echo.
echo MediaKit is opening in your browser. Only this computer can reach it.
echo Keep this window open while you use the preview. Close it to stop.
echo.
node "node_modules\vite\bin\vite.js" preview --host 127.0.0.1 --port 4173 --open
if errorlevel 1 goto failed
exit /b 0

:failed
echo.
echo The preview could not start. The message above explains why.
pause
exit /b 1
