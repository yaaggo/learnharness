# Traz a versao mais nova do projeto original para o fork. O GitHub testa,
# monta e publica; o app instalado baixa sozinho e troca ao ser fechado.
$ErrorActionPreference = 'Stop'
function Invoke-Git { & git @args; if ($LASTEXITCODE) { throw "git $($args -join ' ') falhou." } }
Push-Location (Split-Path $PSScriptRoot)
try {
	if (git status --porcelain) { throw 'Ha mudancas nao salvas nesta pasta. Guarde-as antes de atualizar.' }
	if (-not (git remote | Where-Object { $_ -eq 'upstream' })) { Invoke-Git remote add upstream https://github.com/amosblomqvist/learnharness.git }
	Invoke-Git fetch --quiet --tags upstream main
	Invoke-Git fetch --quiet origin fork
	Invoke-Git switch --quiet fork
	Invoke-Git merge --quiet --ff-only origin/fork
	$nova = git tag --list 'v[0-9]*' --merged upstream/main --sort=-v:refname | Select-Object -First 1
	git merge-base --is-ancestor $nova HEAD
	if ($LASTEXITCODE -eq 0) { Write-Host "O fork ja tem a versao $nova, a mais nova do projeto original."; return }
	git merge --no-edit $nova
	if ($LASTEXITCODE) {
		$arquivos = (git diff --name-only --diff-filter=U) -join ', '
		git merge --abort
		throw "A versao $nova mexe nos mesmos trechos que nos: $arquivos. Nada mudou. Peca ao Claude: 'junte a $nova do LearnHarness no ramo fork'."
	}
	Invoke-Git push origin upstream/main:main fork
	Write-Host "Versao $nova enviada. Em cerca de 30 minutos o app recebe a atualizacao."
	Write-Host 'Acompanhe em https://github.com/yaaggo/learnharness/actions'
} finally { Pop-Location }
