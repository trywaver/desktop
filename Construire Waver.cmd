@echo off
rem Construit Waver pour Windows : release\Waver-Setup.exe (installateur) et release\Waver.exe (portable)
rem Option : --electron "C:\dossier\de\Waver" (runtime Electron a utiliser)
setlocal
chcp 65001 >nul
cd /d "%~dp0"
set "RUNNER=%LOCALAPPDATA%\waver-build\electron\Waver.exe"
if /i "%~1"=="--electron" if exist "%~2\electron.exe" set "RUNNER=%~2\electron.exe"
if /i "%~1"=="--electron" if exist "%~2\Waver.exe" set "RUNNER=%~2\Waver.exe"
if not exist "%RUNNER%" if exist "node_modules\electron\dist\electron.exe" set "RUNNER=%~dp0node_modules\electron\dist\electron.exe"
rem Pas de Node.js ni de copie : le Waver deja decompresse par release\Waver.exe sur ce PC sert de runtime
if not exist "%RUNNER%" for /d %%D in ("%LOCALAPPDATA%\Waver\moteur\*") do if exist "%%D\.pret" set "RUNNER=%%D\Waver.exe"
rem Ancien format (dossier release\Waver-win-x64) : copie a part, car il va etre supprime
where node >nul 2>nul
if errorlevel 1 if not exist "%RUNNER%" if exist "release\Waver-win-x64\Waver.exe" (
  echo Preparation du runtime a partir de release\Waver-win-x64 ...
  robocopy "release\Waver-win-x64" "%LOCALAPPDATA%\waver-build\electron" /E /NFL /NDL /NJH /NJS /NP >nul
  set "RUNNER=%LOCALAPPDATA%\waver-build\electron\Waver.exe"
)

where node >nul 2>nul
if %errorlevel%==0 (
  node scripts\build-setup.mjs %*
) else if exist "%RUNNER%" (
  set ELECTRON_RUN_AS_NODE=1
  "%RUNNER%" scripts\build-exe.mjs %*
) else (
  echo Impossible de construire : ni Node.js, ni runtime Electron sur ce PC.
  echo  - installe Node.js puis lance « npm install » dans ce dossier ;
  echo  - ou lance une fois release\Waver.exe, puis reconstruis ;
  echo  - ou donne un Waver decompresse : "Construire Waver.cmd" --electron "C:\chemin\vers\Waver"
)
echo.
pause
