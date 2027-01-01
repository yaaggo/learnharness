# Copia o plugin para o LearnHarness. Preserva data\ (preferencias e traducoes suas).
$ErrorActionPreference = 'Stop'
$plugins = Join-Path $env:APPDATA 'LearnHarness\data\plugins'
if (-not (Test-Path $plugins)) { throw "Abra o LearnHarness uma vez antes de instalar. Pasta ausente: $plugins" }
$destino = Join-Path $plugins 'portugues-brasil\dist'
New-Item -ItemType Directory -Force $destino | Out-Null
Copy-Item (Join-Path $PSScriptRoot 'dist\*') $destino -Force
Get-ChildItem $destino | ForEach-Object { "{0,8}  {1}" -f $_.Length, $_.FullName }
'INSTALADO'
