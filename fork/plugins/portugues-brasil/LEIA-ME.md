# LearnHarness em português (Brasil)

Plugin que traduz a interface e faz a IA ensinar em português. Não altera nenhum arquivo do programa.

- **Trocar de idioma:** botão "Português / English" na barra lateral, ou Configurações → Português (Brasil).
- **Atualizações:** o plugin fica em `%APPDATA%\LearnHarness\data\plugins\portugues-brasil`, fora da pasta que a atualização substitui.
- **Textos novos:** quando uma versão trouxer frases novas, o plugin confere se elas são do app, guarda e pede a tradução ao seu modelo Econômico, uma vez só. Para gastar pouco, ele junta as frases: no máximo um pedido por abertura do app, quando houver 15 ou mais, ou depois de um dia se forem menos. Dá para desligar nas configurações do plugin.
- **Corrigir uma tradução:** edite `data\minhas-traducoes.json` na pasta do plugin e reinicie o app. Exemplo: `{ "Settings": "Ajustes" }`.
- **Remover:** desative o plugin ou apague a pasta dele.

Para desenvolver: edite `src/`, rode `node construir.mjs` e `node --test testes/motor.test.mjs`, e copie `dist/` para a pasta do plugin.
