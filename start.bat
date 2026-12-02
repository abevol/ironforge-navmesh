@echo off
setlocal
cd /d "%~dp0"
if not exist "web\data\ironforge_navmesh.json" (
  echo [setup] dataset missing, building from public mmaps...
  python scripts\build_dataset.py
  if errorlevel 1 (
    echo [setup] download failed, using procedural fallback...
    python scripts\generate_procedural.py
  )
)
python serve.py
pause
