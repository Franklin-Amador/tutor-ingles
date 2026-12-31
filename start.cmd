@echo off
rem Arranca el tutor y abre el navegador. Al cerrar esta ventana se libera todo.
cd /d "%~dp0"
if not exist "dist\server\index.js" (
  echo Falta compilar. Ejecuta primero setup.ps1
  pause
  exit /b 1
)
node dist\server\index.js --open
if errorlevel 1 pause
