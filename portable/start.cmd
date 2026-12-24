@echo off
setlocal
set "DIR=%~dp0"

if exist "%DIR%node\node.exe" (
  "%DIR%node\node.exe" "%DIR%start.mjs" %*
  exit /b %ERRORLEVEL%
)

where node >nul 2>nul
if errorlevel 1 (
  echo Node.js 22.12 or newer is required. Install Node.js from https://nodejs.org/ and try again. 1>&2
  exit /b 1
)

node "%DIR%start.mjs" %*
exit /b %ERRORLEVEL%
