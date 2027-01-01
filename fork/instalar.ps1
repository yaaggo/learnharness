# Troca o LearnHarness instalado pela versao do fork, no mesmo lugar e com os
# mesmos dados. Depois desta vez, o proprio app se atualiza.
#   -Ensaio  baixa e confere tudo, sem instalar nem mexer no app
param([switch]$Ensaio)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$dados = Join-Path $env:APPDATA 'LearnHarness'
$copias = Join-Path ([Environment]::GetFolderPath('MyDocuments')) 'LearnHarness-copias'
$oficial = 'v0.9.3'

function Get-Instalador([string]$repositorio, [string]$tag) {
	$rota = if ($tag) { "tags/$tag" } else { 'latest' }
	$versao = Invoke-RestMethod "https://api.github.com/repos/$repositorio/releases/$rota"
	$exe = $versao.assets | Where-Object name -like '*-x64-setup.exe'
	$indice = $versao.assets | Where-Object name -eq 'latest.yml'
	$destino = Join-Path $copias $exe.name
	$yml = (New-Object Net.WebClient).DownloadString($indice.browser_download_url)
	$esperado = [regex]::Match($yml, '(?m)^sha512:\s*(\S+)').Groups[1].Value
	$confere = {
		if (-not (Test-Path $destino)) { return $false }
		$hex = (Get-FileHash $destino -Algorithm SHA512).Hash
		$bytes = [byte[]](0..($hex.Length / 2 - 1) | ForEach-Object { [Convert]::ToByte($hex.Substring($_ * 2, 2), 16) })
		[Convert]::ToBase64String($bytes) -eq $esperado
	}
	if (-not (& $confere)) {
		Write-Host "Baixando $($exe.name) ($([math]::Round($exe.size / 1MB)) MB)..."
		Invoke-WebRequest $exe.browser_download_url -OutFile $destino -UseBasicParsing
		if (-not (& $confere)) { Remove-Item $destino; throw "O arquivo $($exe.name) chegou com defeito. Tente de novo." }
	}
	$destino
}

if (-not $Ensaio -and (Get-Process LearnHarness -ErrorAction SilentlyContinue)) { throw 'Feche o LearnHarness e rode de novo.' }
New-Item -ItemType Directory -Force $copias | Out-Null
$volta = Get-Instalador 'amosblomqvist/learnharness' $oficial
$novo = Get-Instalador 'yaaggo/learnharness'

$copia = Join-Path $copias ('dados-' + (Get-Date -Format 'yyyy-MM-dd-HHmmss'))
New-Item -ItemType Directory $copia | Out-Null
Copy-Item (Join-Path $dados 'data') $copia -Recurse
Get-ChildItem $dados -File -Filter '*.json' | Copy-Item -Destination $copia
$antes = (Get-ChildItem (Join-Path $dados 'data') -Recurse -File | Measure-Object).Count
$depois = (Get-ChildItem (Join-Path $copia 'data') -Recurse -File | Measure-Object).Count
if ($antes -ne $depois) { throw "A copia dos dados ficou incompleta ($depois de $antes arquivos). Nada foi instalado." }
Write-Host "Copia dos dados: $copia ($depois arquivos)"
Write-Host "Para voltar ao oficial: feche o app e abra $volta"

if ($Ensaio) { Write-Host "Ensaio pronto. Instalaria $novo"; return }
$traducao = Join-Path $PSScriptRoot 'plugins\portugues-brasil'
if (Test-Path (Join-Path $traducao 'dist\manifest.json')) { & (Join-Path $traducao 'instalar.ps1') | Out-Null; Write-Host 'Plugin de portugues atualizado.' }
# -Wait esperaria tambem o app, que o instalador abre no fim.
(Start-Process $novo -PassThru).WaitForExit()
$app = Join-Path $env:LOCALAPPDATA 'Programs\learnharness\LearnHarness.exe'
Write-Host "Instalado: LearnHarness $((Get-Item $app).VersionInfo.ProductVersion)"
