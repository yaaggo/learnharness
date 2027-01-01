# Fork do LearnHarness

Base: [amosblomqvist/learnharness](https://github.com/amosblomqvist/learnharness), licença AGPL-3.0 (ver `LICENSE`).

- `main` é um espelho do projeto original. Não recebe mudanças nossas.
- `fork` é o nosso ramo: o original mais o que está nesta pasta e o que mudarmos no app.

## O que muda em relação ao original

- **Divisão de estudos**: diante de um assunto grande, o professor oferece dividir em pastas e sessões. Nada é criado antes de o aluno confirmar no cartão. Para desligar: Configurações → Agente → Divisão de estudos. Funcionamento em `docs/architecture.md`.
- **Simulações de código**: em aulas e exercícios de código, o professor mostra o código agindo passo a passo numa página, lista, servidor ou tabela. O app calcula os resultados, e numa pergunta a execução só é liberada depois da resposta. Para desligar: Configurações → Agente → Simulações. Funcionamento em `docs/architecture.md`.
- **Gráficos e experimentos**: em qualquer matéria, o professor escreve a regra e o app desenha a curva, com controles para mexer; numa pergunta, você desenha como acha que continua. Em temas como atenção e memória, ele pode oferecer um teste curto (Stroop, escolha rápida, sequência, lista de palavras). O resultado fica na sessão e vai ao professor com a próxima mensagem. Para desligar os testes: Configurações → Agente → Experimentos em você.
- **Atualizações**: o app instalado procura versões novas nas releases deste repositório.

## Instalar

Com o LearnHarness fechado:

```powershell
powershell -ExecutionPolicy Bypass -File fork\instalar.ps1
```

O comando guarda uma cópia dos dados e o instalador oficial em `Documentos\LearnHarness-copias` e troca o app no mesmo lugar, com os mesmos dados. Só é preciso uma vez; `-Ensaio` confere tudo sem instalar.

## Atualizar com o projeto original

```powershell
powershell -ExecutionPolicy Bypass -File fork\atualizar.ps1
```

Junta a versão mais nova do original no ramo `fork` e envia. O GitHub testa, monta e publica (`.github/workflows/fork.yml`), e o app se atualiza sozinho ao ser fechado. Se as duas versões mexerem no mesmo trecho, o comando avisa e não muda nada.

Toda mudança enviada ao ramo `fork` vira uma versão nova, exceto as que só mexem em documentos ou em `fork/plugins`. A numeração acrescenta dois dígitos à versão de base: a 0.9.3 vira 0.9.301, 0.9.302…

## Voltar ao oficial

Feche o app e abra o `LearnHarness-0.9.3-x64-setup.exe` guardado em `Documentos\LearnHarness-copias`. As sessões criadas continuam; somem o cartão da divisão e a ordem de estudo.

## Plugins

| Pasta | O que faz | Build | Testes |
| --- | --- | --- | --- |
| `plugins/portugues-brasil` | Interface e aulas em português, com troca para inglês | `node construir.mjs` | `node --test testes/motor.test.mjs testes/novos.test.mjs` (depois do build) |
| `plugins/limites-de-uso` | Limites de 5 horas e da semana do Antigravity e do Claude | não tem | `node --test testes/limites.test.mjs` |

`instalar.ps1`, em cada pasta, copia o plugin para o LearnHarness instalado e preserva os dados dele.
