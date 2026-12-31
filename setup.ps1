# Prepara el tutor en esta PC. No instala nada en el sistema: todo queda en la carpeta del proyecto.
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Invoke-Step([string]$Title, [scriptblock]$Action) {
  Write-Host "`n== $Title" -ForegroundColor Cyan
  & $Action
  if ($LASTEXITCODE -ne 0) { throw "Falló: $Title" }
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw 'Falta Node.js 22.12 o superior. Instálalo desde https://nodejs.org y vuelve a ejecutar este script.'
}
$version = [version]((node --version).TrimStart('v'))
if ($version -lt [version]'22.12.0') { throw "Node $version es demasiado antiguo: hace falta 22.12 o superior." }
Write-Host "Node $version"

Invoke-Step 'Instalando dependencias' { npm install }
Invoke-Step 'Compilando' { npm run build }
Invoke-Step 'Modelos y recomendación para esta PC' { npm run models }

Write-Host "`nLos modelos se descargan desde «Modelos» en la aplicación o con npm run models:download."
$answer = Read-Host '¿Medir ahora los modelos instalados en esta PC? (puede tardar varios minutos) [s/N]'
if ($answer -match '^[sS]') { Invoke-Step 'Midiendo' { npm run bench } }
Write-Host "`nListo. Abre el tutor con start.cmd"
