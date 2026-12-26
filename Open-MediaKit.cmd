@echo off
rem Opens the compiled MediaKit app. Files dropped on this script open with it.
set "APP=%~dp0src-tauri\target\release\mediakit.exe"
if not exist "%APP%" (
  echo MediaKit hasn't been built yet. In this folder, run:
  echo   corepack pnpm install
  echo   corepack pnpm app:build
  pause
  exit /b 1
)
start "" "%APP%" %*
