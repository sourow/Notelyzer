@echo off
cd /d "%~dp0"
powershell -NoProfile -Command "try { $app = Invoke-RestMethod 'http://127.0.0.1:8765/openapi.json' -TimeoutSec 2; if ($app.info.title -eq 'Notelyzer') { exit 0 } } catch {} exit 1"
if not errorlevel 1 (
  echo Notelyzer is already running. Opening the sample lesson.
  start "" "http://127.0.0.1:8765/demo-user"
  exit /b 0
)
if not exist ".venv\Scripts\python.exe" (
  echo Create the virtual environment and install backend\requirements.txt first.
  pause
  exit /b 1
)
echo Open http://127.0.0.1:8765/demo-user after the server starts.
".venv\Scripts\python.exe" -m uvicorn app:app --app-dir backend --host 127.0.0.1 --port 8765 --no-access-log
if errorlevel 1 pause
