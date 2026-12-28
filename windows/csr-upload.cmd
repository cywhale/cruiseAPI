@echo off
setlocal DisableDelayedExpansion
powershell.exe -NoProfile -File "%~dp0csr-upload.ps1" "%~1" "%~2"
exit /b %errorlevel%
