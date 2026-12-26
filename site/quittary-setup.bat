@echo off
setlocal EnableExtensions DisableDelayedExpansion
title Quittary setup

rem Installs Quittary 0.3.5 into your user folder and opens the dashboard.
rem No administrator rights, no global install. Safe to run again.

set "QDIR=%USERPROFILE%\.quittary"
set "APP=%QDIR%\app-0.3.5"
set "PKG=%APP%\node_modules\quittary"
set "WS=%QDIR%\workspace"

echo.
echo   Quittary setup - installing into "%QDIR%"
echo.

where node >nul 2>nul || goto :need_node
where npm.cmd >nul 2>nul || goto :need_node
node -e "process.exit(Number(process.versions.node.split('.')[0])>=22?0:1)" || goto :need_node
echo [1/3] using the Node already installed
goto :have_node

:need_node
set "ARCH="
if /i "%PROCESSOR_ARCHITECTURE%"=="AMD64" set "ARCH=x64"
if /i "%PROCESSOR_ARCHITEW6432%"=="AMD64" set "ARCH=x64"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" set "ARCH=arm64"
if /i "%PROCESSOR_ARCHITEW6432%"=="ARM64" set "ARCH=arm64"
if not defined ARCH (
  echo   This installer supports 64-bit Windows only.
  goto :fail
)
echo [1/3] using portable Node - downloaded from nodejs.org if needed
call :portable v24.24.0 && goto :use_portable
call :portable v22.14.0 && goto :use_portable
echo   Node could not be downloaded or did not match its published checksum.
goto :fail

:use_portable
set "PATH=%NODEDIR%;%PATH%"

:have_node
call :installed && goto :have_package
echo [2/3] installing quittary@0.3.5
call npm.cmd install --prefix "%APP%" --ignore-scripts --no-fund --no-audit --no-save quittary@0.3.5 || goto :no_package
call :installed || goto :no_package
goto :workspace

:have_package
echo [2/3] quittary 0.3.5 is already installed

:workspace
if exist "%WS%\state" if not exist "%WS%\state\tree.json" goto :fail
if exist "%WS%\state\tree.json" if not exist "%WS%\state\registry.json" goto :fail
if not exist "%WS%" mkdir "%WS%" || goto :fail
cd /d "%WS%" || goto :fail
set "QTR_ROOT=%WS%"
if not exist "%WS%\state\tree.json" node "%PKG%\qtr.mjs" init || goto :fail
if not exist "%WS%\state\tree.json" (
  echo   Setup is not complete. Run this file again and answer the prompts.
  goto :fail
)

echo [3/3] starting the dashboard - keep this window open, close it to stop
node "%PKG%\qtr.mjs" serve --port 4173 --open --existing || goto :fail
exit /b 0

:installed
if not exist "%PKG%\qtr.mjs" exit /b 1
if not exist "%PKG%\src\qtr-continuity.mjs" exit /b 1
node -e "process.exit(require(process.argv[1]).version==='0.3.5'?0:1)" "%PKG%\package.json"
exit /b %errorlevel%

:portable
set "NODEVER=%~1"
set "NODEDIR=%QDIR%\node-%~1-win-%ARCH%"
if exist "%NODEDIR%\node.exe" if exist "%NODEDIR%\npm.cmd" exit /b 0
set "TMPD=%TEMP%\quittary-%RANDOM%%RANDOM%"
set "ZIP=node-%~1-win-%ARCH%.zip"
mkdir "%TMPD%" || exit /b 1
curl.exe -fsSL --proto =https -o "%TMPD%\SHASUMS256.txt" "https://nodejs.org/dist/%NODEVER%/SHASUMS256.txt" || goto :portable_fail
curl.exe -fsSL --proto =https -o "%TMPD%\%ZIP%" "https://nodejs.org/dist/%NODEVER%/%ZIP%" || goto :portable_fail
powershell -NoProfile -Command "$l = Select-String -LiteralPath (Join-Path $env:TMPD 'SHASUMS256.txt') -SimpleMatch ('  ' + $env:ZIP) | Select-Object -First 1; if (-not $l) { exit 1 }; if ((Get-FileHash -Algorithm SHA256 -LiteralPath (Join-Path $env:TMPD $env:ZIP)).Hash -ne ($l.Line -split ' ')[0]) { exit 1 }" || goto :portable_fail
if not exist "%QDIR%" mkdir "%QDIR%" || goto :portable_fail
tar -xf "%TMPD%\%ZIP%" -C "%QDIR%" || goto :portable_fail
rmdir /s /q "%TMPD%"
if not exist "%NODEDIR%\node.exe" exit /b 1
exit /b 0

:portable_fail
rmdir /s /q "%TMPD%" 2>nul
exit /b 1

:no_package
echo   quittary 0.3.5 could not be installed. Nothing older will be used.

:fail
echo.
echo   Setup stopped - see the message above. Help: support@quittary.dev
echo.
pause
exit /b 1
