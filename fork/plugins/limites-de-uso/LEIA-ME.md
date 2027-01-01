# Limites de uso

Plugin do LearnHarness (0.9.3 ou mais novo). Mostra quanto já foi usado dos limites de 5 horas e da semana, só das contas conectadas.

- **No topo da aula:** um anel por limite. Fora é a semana, dentro são as 5 horas; o do modelo em uso fica mais claro. Passe o mouse para ver a porcentagem. Amarelo a partir de 70%, vermelho a partir de 90%.
- **Clique nos anéis:** painel pequeno com nomes, porcentagens e o botão Detalhes.
- **Detalhes** (também na barra lateral): janela no centro com uso ao longo do tempo, previsão, uso por dia e aulas que mais gastaram.

## De onde vêm os números

| Fonte | Como lê | De quanto em quanto tempo |
| --- | --- | --- |
| Antigravity | `agy usage --json` (1.5.22 ou mais novo) | 3 min |
| Plano do Claude | `claude -p /usage`, respondido pelo próprio programa | 5 min |

Isso com uma aula ou os detalhes abertos. O limite em uso também é relido quando a IA termina de responder, no máximo uma vez por minuto.

O plugin não lê senhas e não chama modelos. Se um dia uma versão do Claude Code responder usando um modelo, a leitura é pausada na primeira vez e esse pedido fica restrito ao Haiku e a US$ 0,01.

## Como as estatísticas são feitas

- **Previsão:** repete o ritmo médio desde o início do período. Só aparece depois de 30 minutos (5 horas) ou 1 dia (semana).
- **Uso por dia:** soma as subidas do limite semanal entre leituras. O que foi gasto com o app fechado entra no dia da leitura seguinte. Guarda 35 dias em `data/historico.json`.
- **Aulas que mais gastaram:** tokens de entrada e saída gravados pelo LearnHarness, sem os reaproveitados do cache. É uma aproximação: o limite real pesa cada tipo de token de um jeito.

Para o Claude, entre na conta com `claude auth login`. ChatGPT ainda não é lido.

## Instalar

Copie `dist` para `limites-de-uso\dist` na pasta de plugins (Configurações → Plugins da comunidade), ative o plugin e reinicie o app. No Windows, `instalar.ps1` faz a cópia.

Testes: `node --test testes/limites.test.mjs`
