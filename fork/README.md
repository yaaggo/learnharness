# Fork do LearnHarness

Base: [amosblomqvist/learnharness](https://github.com/amosblomqvist/learnharness), licença AGPL-3.0 (ver `LICENSE`).

- `main` é um espelho do projeto original. Não recebe mudanças nossas.
- `fork` é o nosso ramo: o original mais o que está nesta pasta e o que mudarmos no app.

## Atualizar com o projeto original

```sh
gh repo sync --branch main      # no GitHub
git fetch origin
git switch main && git merge --ff-only origin/main
git switch fork && git merge main
```

## Plugins

| Pasta | O que faz | Build | Testes |
| --- | --- | --- | --- |
| `plugins/portugues-brasil` | Interface e aulas em português, com troca para inglês | `node construir.mjs` | `node --test testes/motor.test.mjs testes/novos.test.mjs` (depois do build) |
| `plugins/limites-de-uso` | Limites de 5 horas e da semana do Antigravity e do Claude | não tem | `node --test testes/limites.test.mjs` |

`instalar.ps1`, em cada pasta, copia o plugin para o LearnHarness instalado e preserva os dados dele.
