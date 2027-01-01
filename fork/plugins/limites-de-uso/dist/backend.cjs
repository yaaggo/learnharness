// Lê os limites pelos comandos oficiais de cada programa. Não lê senhas nem chama modelos.
const { execFile } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const MIN = 60_000;
const windows = process.platform === "win32";

/* ---------- Leitura das respostas ---------- */

const limitar = (n) => Math.min(100, Math.max(0, n));
const dataValida = (s) => (typeof s === "string" && Number.isFinite(Date.parse(s)) ? new Date(s).toISOString() : null);

function lerAntigravity(texto) {
	const grupos = JSON.parse(texto)?.command?.data?.groups;
	if (!Array.isArray(grupos)) throw new Error("formato");
	const saida = grupos.map((g) => {
		const baldes = Array.isArray(g.buckets) ? g.buckets : [];
		const gemini = baldes.some((b) => /^gemini/i.test(b.id ?? "")) || /gemini/i.test(g.name ?? "");
		const outros = /claude|gpt/i.test(g.name ?? "");
		return {
			id: gemini ? "antigravity:gemini" : outros ? "antigravity:outros" : `antigravity:${g.name}`,
			nome: gemini ? "Gemini" : outros ? "Claude e GPT" : String(g.name ?? "Outros modelos"),
			via: "Antigravity",
			limites: baldes.filter((b) => Number.isFinite(b.remaining_fraction)).map((b) => ({
				janela: b.window === "5h" ? "5h" : b.window === "weekly" ? "semana" : String(b.window ?? ""),
				rotulo: b.window === "5h" ? "5 horas" : b.window === "weekly" ? "Semana" : String(b.name ?? b.window ?? "Limite"),
				usado: limitar((1 - b.remaining_fraction) * 100),
				renova: dataValida(b.reset_time),
			})).sort(ordem),
		};
	}).filter((g) => g.limites.length);
	if (!saida.length) throw new Error("formato");
	return saida;
}

function lerClaude(texto, plano) {
	let relatorio, chamou = false;
	for (const linha of texto.split("\n")) {
		if (!linha.startsWith("{")) continue;
		let o; try { o = JSON.parse(linha); } catch { continue; }
		if (o.usage_report) relatorio = o.usage_report;
		if (o.type === "result" && (o.num_turns > 0 || o.total_cost_usd > 0)) chamou = true;
	}
	if (chamou) throw Object.assign(new Error("chamou modelo"), { chamouModelo: true });
	const limites = relatorio?.rate_limits?.limits;
	if (!Array.isArray(limites)) throw new Error("formato");
	const nomeDe = (s) => (typeof s === "string" ? s : s?.model?.display_name ?? s?.display_name ?? (typeof s?.model === "string" ? s.model : null));
	const saida = limites.filter((l) => Number.isFinite(l.percent)).map((l) => {
		const sessao = l.group === "session", semana = l.group === "weekly", so = nomeDe(l.scope);
		return {
			janela: sessao ? "5h" : semana && !l.scope ? "semana" : `${l.kind}:${so ?? ""}`,
			rotulo: (sessao ? "5 horas" : semana ? "Semana" : String(l.kind)) + (so ? ` · ${so}` : ""),
			usado: limitar(l.percent),
			renova: dataValida(l.resets_at),
		};
	}).sort(ordem);
	if (!saida.length) throw new Error("formato");
	return [{ id: "claude", nome: "Claude", via: plano ? `Plano ${plano}` : "Seu plano", limites: saida }];
}

function ordem(a, b) {
	const p = (x) => (x.janela === "5h" ? 0 : x.janela === "semana" ? 1 : 2);
	return p(a) - p(b);
}

/** Em que grupo de limites o modelo da conversa desconta. */
function grupoDoModelo(modelo) {
	if (!modelo) return null;
	if (modelo.provider === "antigravity") return /gemini|orchestrator/i.test(modelo.id) ? "antigravity:gemini" : "antigravity:outros";
	return modelo.provider === "claude-code" ? "claude" : null;
}

/* ---------- Estatísticas ---------- */

const HORA = 60 * MIN, DIA = 24 * HORA;
const DURACAO = { "5h": 5 * HORA, semana: 7 * DIA };
const diaLocal = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

/** Guarda [momento, usado, renova]. Leituras iguais seguidas viram só a primeira e a última. */
function registrar(amostras, usado, renova, agora) {
	const nova = [agora, Math.round(usado * 10) / 10, renova ? Date.parse(renova) : 0];
	const igual = (a) => a && a[1] === nova[1] && Math.abs(a[2] - nova[2]) < HORA;
	if (igual(amostras.at(-1)) && igual(amostras.at(-2))) amostras.pop();
	amostras.push(nova);
	const corte = agora - 35 * DIA;
	while (amostras[0][0] < corte) amostras.shift();
	return amostras;
}

/** Previsão simples: se continuar como foi até agora neste período. */
function ritmo(usado, inicio, renova, agora) {
	const total = renova - inicio, passou = Math.min(total, Math.max(0, agora - inicio)), resta = Math.max(0, renova - agora);
	const unidade = total > DIA ? DIA : HORA;
	const livre = resta >= unidade ? (100 - usado) / (resta / unidade) : null;
	if (usado >= 100) return { estado: "acabou", livre: null };
	// Com pouco tempo de período a conta exagera qualquer uso.
	if (passou < (unidade === DIA ? DIA : 30 * MIN) || usado <= 0) return { estado: "cedo", livre };
	const projecao = usado / (passou / total);
	return projecao >= 100 ? { estado: "estoura", acabaEm: agora + (100 - usado) * (passou / usado), livre } : { estado: "folga", projecao, livre };
}

/** Quanto do limite semanal foi gasto em cada dia, somando as subidas entre leituras. */
function usoPorDia(amostras, agora, dias = 14) {
	if (!amostras.length) return [];
	const soma = {};
	amostras.forEach(([t, usado, renova], i) => {
		const antes = amostras[i - 1], dia = diaLocal(t);
		let subiu;
		if (!antes) subiu = renova && diaLocal(renova - DURACAO.semana) === dia ? usado : 0;
		else if (antes[2] && renova && Math.abs(antes[2] - renova) >= HORA) subiu = usado;
		else subiu = Math.max(0, usado - antes[1]);
		soma[dia] = (soma[dia] ?? 0) + subiu;
	});
	const primeiro = diaLocal(amostras[0][0]), saida = [], base = new Date(agora);
	for (let i = dias - 1; i >= 0; i--) {
		const dia = diaLocal(new Date(base.getFullYear(), base.getMonth(), base.getDate() - i, 12).getTime());
		saida.push({ dia, usado: dia < primeiro ? null : soma[dia] ?? 0 });
	}
	return saida;
}

/** Aulas que mais gastaram neste limite. Não conta o que o cache reaproveitou, que pesa bem menos. */
function aulasQueMaisGastaram(aulas, grupo, desde, maximo = 5) {
	const linhas = [];
	for (const a of aulas) {
		let tokens = 0, respostas = 0;
		for (const t of a?.turns ?? []) {
			const corte = t.model.indexOf(":");
			if (Date.parse(t.at) < desde || grupoDoModelo({ provider: t.model.slice(0, corte), id: t.model.slice(corte + 1) }) !== grupo) continue;
			respostas++;
			for (const p of t.steps) tokens += (p.inputTokens ?? 0) + (p.outputTokens ?? 0) + (p.cacheWriteTokens ?? 0);
		}
		if (tokens) linhas.push({ id: a.id, titulo: a.title, tokens, respostas });
	}
	linhas.sort((x, y) => y.tokens - x.tokens);
	const total = linhas.reduce((n, l) => n + l.tokens, 0);
	return { total, outras: Math.max(0, linhas.length - maximo), linhas: linhas.slice(0, maximo).map((l) => ({ ...l, parte: (l.tokens / total) * 100 })) };
}

/* ---------- Programas ---------- */

function achar(nome, extras) {
	const pastas = [...extras, ...(process.env.PATH ?? process.env.Path ?? "").split(path.delimiter)];
	for (const ext of windows ? [".exe", ".cmd"] : [""]) for (const pasta of pastas) {
		if (!pasta) continue;
		const arquivo = path.join(pasta.replace(/^"|"$/g, ""), nome + ext);
		try { if (fs.statSync(arquivo).isFile()) return arquivo; } catch { /* próxima pasta */ }
	}
	return null;
}

function rodar(programa, args, { signal, cwd }) {
	const env = { ...process.env };
	// O processo do app e chaves de API não podem mudar a conta que será consultada.
	for (const k of Object.keys(env)) {
		if (/^(ELECTRON_|CLAUDECODE$|ANTHROPIC_|NODE_OPTIONS$)/i.test(k) || (/^CLAUDE_CODE_/i.test(k) && !/OAUTH_TOKEN|GIT_BASH/i.test(k))) delete env[k];
	}
	// .cmd só roda pelo cmd.exe; os argumentos são sempre fixos, nunca texto do usuário.
	const cmd = /\.cmd$/i.test(programa);
	return new Promise((ok, falha) => {
		const filho = execFile(cmd ? process.env.ComSpec || "cmd.exe" : programa,
			cmd ? ["/d", "/s", "/c", `""${programa}" ${args.map((a) => (a === "" ? '""' : a)).join(" ")}"`] : args,
			{ env, cwd, signal, timeout: 45_000, maxBuffer: 8 << 20, windowsHide: true, windowsVerbatimArguments: cmd },
			(erro, saida) => (erro && !saida ? falha(erro) : ok(saida)));
		filho.stdin?.on("error", () => {});
		filho.stdin?.end();
	});
}

const versaoMinima = (texto, minima) => {
	const v = /(\d+)\.(\d+)\.(\d+)/.exec(texto)?.slice(1).map(Number);
	if (!v) return false;
	for (let i = 0; i < 3; i++) if (v[i] !== minima[i]) return v[i] > minima[i];
	return true;
};

function criarFontes(casa = os.homedir()) {
	const local = process.env.LOCALAPPDATA ?? path.join(casa, "AppData", "Local");
	return [
		{
			id: "antigravity", nome: "Antigravity", intervalo: 3 * MIN,
			achar: () => achar("agy", [path.join(local, "agy", "bin"), path.join(casa, ".local", "bin")]),
			async ler(programa, op) {
				// Antes da 1.5.22 não existe "agy usage".
				if (!versaoMinima(await rodar(programa, ["--version"], op), [1, 5, 22])) throw Object.assign(new Error("versão"), { aviso: "Atualize o Antigravity para ver os limites." });
				return lerAntigravity(await rodar(programa, ["usage", "--json"], op));
			},
			aviso: "Não deu para ler. Confira se você está conectado no Antigravity.",
		},
		{
			id: "claude", nome: "Claude", intervalo: 5 * MIN,
			achar: () => achar("claude", [path.join(casa, ".local", "bin")]),
			async ler(programa, op) {
				let conta = {};
				try { conta = JSON.parse(await rodar(programa, ["auth", "status"], op)); } catch { /* segue sem o nome do plano */ }
				if (conta.loggedIn === false) throw Object.assign(new Error("sem login"), { desconectado: true });
				const plano = typeof conta.subscriptionType === "string" ? conta.subscriptionType.replace(/^./, (c) => c.toUpperCase()) : "";
				// "/usage" é respondido pelo próprio programa. As demais opções limitam o estrago se um dia deixar de ser.
				return lerClaude(await rodar(programa, ["-p", "/usage", "--safe-mode", "--no-session-persistence", "--model", "haiku",
					"--max-budget-usd", "0.01", "--output-format", "stream-json", "--verbose", "--tools", ""], op), plano);
			},
			aviso: "Não deu para ler. Atualize o Claude Code ou entre de novo na sua conta.",
		},
	];
}

/* ---------- Plugin ---------- */

function activate(ctx, fontes = criarFontes()) {
	const arquivo = path.join(ctx.dataDirectory, "limites.json");
	let salvo = {};
	try { salvo = JSON.parse(fs.readFileSync(arquivo, "utf8")) ?? {}; } catch { /* primeira vez */ }
	const estado = new Map(fontes.map((f) => [f.id, { grupos: salvo[f.id]?.grupos ?? [], lidoEm: salvo[f.id]?.lidoEm ?? 0, tentadoEm: 0, aviso: null, achado: null, conectado: true, bloqueio: salvo[f.id]?.bloqueio ?? null, lendo: null }]));

	const arquivoHistorico = path.join(ctx.dataDirectory, "historico.json");
	let historico = {};
	try { historico = JSON.parse(fs.readFileSync(arquivoHistorico, "utf8")) ?? {}; } catch { /* primeira vez */ }

	function guardarLeitura(grupos) {
		for (const g of grupos) for (const l of g.limites) if (DURACAO[l.janela]) registrar((historico[`${g.id}|${l.janela}`] ??= []), l.usado, l.renova, Date.now());
		salvarJson(arquivoHistorico, historico);
	}
	function salvarJson(destino, dados) {
		try {
			fs.mkdirSync(ctx.dataDirectory, { recursive: true });
			fs.writeFileSync(`${destino}.tmp`, JSON.stringify(dados));
			fs.renameSync(`${destino}.tmp`, destino);
		} catch (e) { console.warn("[limites] não consegui salvar:", e.message); }
	}
	function gravar() {
		const dados = Object.fromEntries([...estado].map(([id, e]) => [id, { grupos: e.grupos, lidoEm: e.lidoEm, bloqueio: e.bloqueio }]));
		salvarJson(arquivo, dados);
	}

	function atualizar(fonte, idadeMaxima) {
		const e = estado.get(fonte.id);
		if (e.lendo) return e.lendo;
		const virou = e.grupos.some((g) => g.limites.some((l) => l.renova && Date.parse(l.renova) <= Date.now() && Date.parse(l.renova) > e.tentadoEm));
		if (!virou && Date.now() - e.tentadoEm < idadeMaxima) return null;
		const programa = fonte.achar();
		e.achado = !!programa;
		if (!programa) return null;
		let marca = programa;
		try { const s = fs.statSync(programa); marca = `${s.size}:${s.mtimeMs}`; } catch { /* usa o caminho */ }
		if (e.bloqueio === marca) { e.aviso = "Leitura pausada: esta versão do programa gastaria seu limite para responder."; return null; }
		e.tentadoEm = Date.now();
		e.lendo = (async () => {
			try {
				e.grupos = await fonte.ler(programa, { signal: ctx.signal, cwd: ctx.dataDirectory });
				e.lidoEm = Date.now(); e.aviso = null; e.bloqueio = null; e.conectado = true;
				gravar();
				guardarLeitura(e.grupos);
			} catch (erro) {
				if (ctx.signal.aborted) return;
				if (erro.desconectado) { e.conectado = false; e.grupos = []; gravar(); return; }
				e.aviso = erro.aviso ?? fonte.aviso;
				if (erro.chamouModelo) { e.bloqueio = marca; gravar(); }
				console.warn(`[limites] ${fonte.id}: ${String(erro.message).split("\n")[0].slice(0, 160)}`);
			} finally {
				e.lendo = null;
				if (!ctx.signal.aborted) ctx.events.emit("limites");
			}
		})();
		return e.lendo;
	}

	async function retrato(sessao) {
		const catalogo = await ctx.inference.catalog();
		const modelo = (sessao && ctx.learning.getSession(sessao)?.settings?.model) || catalogo?.defaults?.model || null;
		return {
			agora: Date.now(),
			modelo: modelo?.id ?? null,
			grupo: grupoDoModelo(modelo),
			fontes: fontes.map((f) => {
				const e = estado.get(f.id);
				return { id: f.id, nome: f.nome, conectado: e.achado !== false && e.conectado, lendo: !!e.lendo, lidoEm: e.lidoEm, aviso: e.aviso, grupos: e.grupos };
			}).filter((f) => f.conectado), // só contas em que o usuário entrou
		};
	}

	try { fs.mkdirSync(ctx.dataDirectory, { recursive: true }); } catch { /* gravar() avisa */ }
	// motivo: "abrir" (rotina) ou "botao" (pedido do usuário)
	ctx.handle("limites", async (entrada) => {
		const sessao = typeof entrada?.sessao === "string" ? entrada.sessao : null;
		for (const f of fontes) atualizar(f, entrada?.motivo === "botao" ? 10_000 : f.intervalo);
		return retrato(sessao);
	});

	ctx.handle("detalhes", async (entrada) => {
		const geral = await retrato(null), agora = Date.now();
		const grupos = geral.fontes.flatMap((f) => f.grupos);
		const grupo = grupos.find((g) => g.id === entrada?.grupo) ?? grupos.find((g) => g.id === geral.grupo) ?? grupos[0];
		if (!grupo) return { ...geral, escolhido: null };
		const janelas = grupo.limites.map((l) => {
			const renova = l.renova ? Date.parse(l.renova) : 0, inicio = renova - (DURACAO[l.janela] ?? 7 * DIA);
			if (renova <= agora) return { ...l, inicio: null };
			const pontos = (historico[`${grupo.id}|${l.janela}`] ?? []).filter((a) => a[0] >= inicio && a[2] > inicio + HORA).map((a) => [a[0], a[1]]);
			return { ...l, inicio, fim: renova, pontos, ritmo: ritmo(l.usado, inicio, renova, agora) };
		});
		const desde = agora - 7 * DIA;
		const aulas = ctx.learning.listSessions().filter((a) => !(Date.parse(a.updatedAt) < desde)).map((a) => { try { return ctx.learning.getSession(a.id); } catch { return null; } });
		const semana = historico[`${grupo.id}|semana`] ?? [];
		return { ...geral, escolhido: grupo.id, janelas, dias: usoPorDia(semana, agora), desde: semana[0]?.[0] ?? null, aulas: aulasQueMaisGastaram(aulas, grupo.id, desde) };
	});

	// Quando a IA termina de responder, relê só o limite que ela gastou.
	ctx.cleanup(ctx.events.on((e) => {
		if (e.type !== "turn-settled") return;
		let modelo; try { modelo = ctx.learning.getSession(e.chatId)?.turns?.at(-1)?.model; } catch { return; }
		const corte = modelo?.indexOf(":") ?? -1;
		if (corte < 0) return;
		const id = grupoDoModelo({ provider: modelo.slice(0, corte), id: modelo.slice(corte + 1) })?.split(":")[0];
		const fonte = fontes.find((f) => f.id === id);
		if (fonte) atualizar(fonte, MIN);
	}));
}

module.exports = { activate, registrar, ritmo, usoPorDia, aulasQueMaisGastaram, lerAntigravity, lerClaude, grupoDoModelo, versaoMinima, criarFontes };
