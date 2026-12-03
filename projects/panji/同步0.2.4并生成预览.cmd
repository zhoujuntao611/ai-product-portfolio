@echo off
chcp 65001 >nul
cd /d "%~dp0"
pwsh.exe -NoProfile -File "scripts\preview-v024.ps1" -DeployCloud
pause
