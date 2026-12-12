@echo off
title Valora Field App — Local Server
cd /d "%~dp0"
if not exist "node_modules" (
  echo Installing dependencies...
  call npm.cmd install
)
if not exist "dist" (
  echo Building frontend...
  call npm.cmd run build
)
echo Starting Valora Field App on http://localhost:3000
call npm.cmd start
pause
