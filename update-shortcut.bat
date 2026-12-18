@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0update-shortcut.ps1"
if errorlevel 1 (echo Shortcut update failed. & pause & exit /b 1)
echo Shortcut updated. Close any old Stupid Chess browser tabs before launching the new version.
pause
