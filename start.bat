@echo off
setlocal
cd /d "%~dp0"
title Gutter server

rem ---- find Python ----
set "PY=%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
if not exist "%PY%" set "PY=py"

rem ---- find npm ----
where npm >nul 2>nul
if errorlevel 1 set "PATH=C:\Program Files\nodejs;%PATH%"

if exist backend\.venv\Scripts\python.exe goto :have_venv
echo Setting up the Python environment - first run only...
"%PY%" -m venv backend\.venv || goto :fail
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt || goto :fail
echo Installing the bubble AI - large download, optional...
backend\.venv\Scripts\python.exe -m pip install -r backend\requirements-ai.txt
if errorlevel 1 echo Bubble AI install failed. The app still works; bubbles can be marked by hand.
:have_venv

if exist frontend\dist\index.html goto :have_dist
echo Building the app - first run only...
pushd frontend
call npm install || (popd & goto :fail)
call npm run build || (popd & goto :fail)
popd
:have_dist

rem Open the browser a few seconds after the server starts.
start "" /min cmd /c "timeout /t 4 >nul & start http://localhost:8000"

cd backend
rem make sure newer requirements (e.g. for the https address) are installed
.venv\Scripts\python.exe -c "import cryptography" 2>nul || .venv\Scripts\python.exe -m pip install -r requirements.txt
rem http on 8000, and https on 8443 for phones (offline reading)
.venv\Scripts\python.exe -m app.serve
goto :eof

:fail
echo.
echo Setup failed - see the messages above.
pause
