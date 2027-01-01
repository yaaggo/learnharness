const SVG = "http://www.w3.org/2000/svg";

function el(tag, classe, texto) {
	const n = document.createElement(tag);
	if (classe) n.className = classe;
	if (texto !== undefined) n.textContent = texto;
	return n;
}
function icone(...tracos) {
	const s = document.createElementNS(SVG, "svg");
	for (const [k, v] of Object.entries({ viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round", "aria-hidden": "true" })) s.setAttribute(k, v);
	for (const d of tracos) { const p = document.createElementNS(SVG, "path"); p.setAttribute("d", d); s.append(p); }
	return s;
}

/* ---------- Textos ---------- */

export function porcento(usado) {
	if (usado > 0 && usado < 1) return "<1%";
	return `${usado < 100 ? Math.min(99, Math.round(usado)) : 100}%`;
}
export const nivel = (usado) => (usado >= 90 ? "critico" : usado >= 70 ? "atencao" : "normal");
export function renova(iso, agora) {
	if (!iso) return null;
	const falta = Date.parse(iso) - agora;
	if (falta <= 0) return "renovando…";
	const min = Math.ceil(falta / 60_000), h = Math.floor(min / 60);
	if (min < 60) return `renova em ${min} min`;
	if (h < 24) return `renova em ${h} h${min % 60 ? ` ${min % 60} min` : ""}`;
	const d = new Date(iso);
	return `renova ${d.toLocaleDateString("pt-BR", { weekday: "short", day: "numeric", month: "short" }).replace(/\./g, "")}, ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
}
export function idade(lidoEm, agora) {
	if (!lidoEm) return "ainda não lido";
	const min = Math.floor((agora - lidoEm) / 60_000);
	if (min < 1) return "atualizado agora";
	if (min < 60) return `atualizado há ${min} min`;
	return min < 1440 ? `atualizado há ${Math.floor(min / 60)} h` : `atualizado há ${Math.floor(min / 1440)} d`;
}

/* ---------- Peças ---------- */

/** Dois anéis: o de fora é a semana, o de dentro são as 5 horas. */
function anel(grupo) {
	const semana = Math.max(0, ...grupo.limites.filter((l) => l.janela !== "5h").map((l) => l.usado));
	const horas = grupo.limites.find((l) => l.janela === "5h")?.usado ?? 0;
	const s = document.createElementNS(SVG, "svg");
	s.setAttribute("viewBox", "0 0 20 20");
	s.setAttribute("class", "lu-anel");
	s.setAttribute("aria-hidden", "true");
	for (const [raio, usado] of [[8.5, semana], [4.75, horas]]) {
		for (const parte of ["fundo", "cheio"]) {
			if (parte === "cheio" && usado <= 0) continue;
			const c = document.createElementNS(SVG, "circle");
			for (const [k, v] of Object.entries({ cx: 10, cy: 10, r: raio, pathLength: 100, class: `lu-${parte}` })) c.setAttribute(k, v);
			if (parte === "cheio") {
				c.setAttribute("stroke-dasharray", `${Math.max(usado, 3)} 100`);
				c.dataset.nivel = nivel(usado);
			}
			s.append(c);
		}
	}
	return s;
}

const resumo = (g) => `${g.nome} (${g.via}): ${g.limites.map((l) => `${l.rotulo} ${porcento(l.usado)}`).join(", ")}`;

/** Cartão que aparece ao passar o mouse em um anel. Fica na camada mais alta da página. */
function criarDica(signal) {
	const dica = el("div", "lu-dica");
	dica.setAttribute("popover", "manual");
	dica.setAttribute("role", "tooltip");
	document.body.append(dica);
	let dono = null;
	const esconder = () => { dono = null; if (dica.matches(":popover-open")) dica.hidePopover(); };
	signal.addEventListener("abort", () => dica.remove(), { once: true });
	/** Mostra os elementos perto de um retângulo da tela. */
	function mostrar(alvo, retangulo, ...conteudo) {
		dono = alvo;
		dica.replaceChildren(...conteudo);
		if (!dica.matches(":popover-open")) dica.showPopover();
		const a = retangulo, d = dica.getBoundingClientRect(), abaixo = a.bottom + 8 + d.height <= innerHeight - 8;
		dica.style.left = `${Math.max(8, Math.min(a.left + a.width / 2 - d.width / 2, innerWidth - d.width - 8))}px`;
		dica.style.top = `${abaixo ? a.bottom + 8 : Math.max(8, a.top - d.height - 8)}px`;
	}
	return {
		esconder, mostrar,
		ligar(alvo, conteudo) {
			alvo.addEventListener("pointerenter", () => {
				const partes = conteudo();
				if (partes) mostrar(alvo, alvo.getBoundingClientRect(), ...partes);
			});
			alvo.addEventListener("pointerleave", () => { if (dono === alvo) esconder(); });
		},
	};
}

function dicaDoGrupo(grupo, fonte, agora) {
	const topo = el("div", "lu-dica-topo", grupo.nome);
	topo.append(el("span", "lu-via", grupo.via));
	const saida = [topo];
	for (const l of grupo.limites) saida.push(el("span", "", l.rotulo), el("span", "lu-valor", porcento(l.usado)), el("span", "lu-quando", l.renova ? renova(l.renova, agora()) : l.usado > 0 ? "" : "sem uso"));
	if (fonte.aviso) saida.push(el("p", "lu-nota", `${idade(fonte.lidoEm, agora())}. ${fonte.aviso}`));
	return saida;
}

const itensDe = (dados) => dados.fontes.flatMap((fonte) => fonte.grupos.map((grupo) => ({ grupo, fonte })));

function desenharPainel(dados, agora, pedir, abrir) {
	const raiz = el("div", "lu-painel"), itens = itensDe(dados), lendo = dados.fontes.some((f) => f.lendo);
	if (itens.length) {
		const fila = el("div", "lu-fila");
		for (const { grupo } of itens) {
			const item = el("div", "lu-item");
			item.setAttribute("role", "img");
			item.setAttribute("aria-label", resumo(grupo));
			item.dataset.atual = String(grupo.id === dados.grupo);
			const valores = el("span", "lu-valores");
			for (const l of grupo.limites) if (l.janela === "5h" || l.janela === "semana") valores.append(el("span", "", l.rotulo), el("span", "lu-valor", porcento(l.usado)));
			item.append(anel(grupo), el("span", "lu-nome", grupo.nome), el("span", "lu-via", grupo.via), valores);
			fila.append(item);
		}
		raiz.append(fila);
		for (const f of dados.fontes) if (f.aviso && f.grupos.length) raiz.append(el("p", "lu-nota", `${f.nome}: ${idade(f.lidoEm, agora())}. ${f.aviso}`));
	} else {
		raiz.append(el("p", "lu-nota", lendo ? "Lendo os limites…" : dados.fontes.find((f) => f.aviso)?.aviso ?? "Nenhuma conta conectada. Entre no Antigravity ou no Claude Code."));
	}
	const pe = el("footer", "lu-pe"), detalhes = el("button", "lu-detalhes-botao", "Detalhes");
	detalhes.type = "button";
	detalhes.onclick = () => abrir();
	pe.append(detalhes, botaoAtualizar(lendo, pedir));
	raiz.append(pe);
	return raiz;
}

function botaoAtualizar(lendo, pedir) {
	const botao = el("button", "lu-atualizar");
	botao.type = "button";
	botao.disabled = lendo;
	botao.title = lendo ? "Atualizando…" : "Atualizar agora";
	botao.setAttribute("aria-label", botao.title);
	botao.append(icone("M21 12a9 9 0 1 1-2.64-6.36L21 8", "M21 3v5h-5"));
	botao.onclick = () => pedir("botao");
	return botao;
}

function desenharResumo(botao, dados, agora, dica) {
	const itens = dados ? itensDe(dados).slice(0, 4) : [];
	botao.replaceChildren();
	for (const { grupo, fonte } of itens) {
		const a = el("span", "lu-item");
		a.dataset.atual = String(grupo.id === dados.grupo);
		a.append(anel(grupo));
		// Com o painel aberto a dica repetiria a mesma informação por cima dele.
		dica.ligar(a, () => (botao.getAttribute("aria-expanded") === "true" ? null : dicaDoGrupo(grupo, fonte, agora)));
		botao.append(a);
	}
	if (!itens.length) botao.append(icone("m12 14 4-4", "M3.34 19a10 10 0 1 1 17.32 0"));
	botao.setAttribute("aria-label", ["Limites de uso", ...itens.map((i) => resumo(i.grupo))].join(". "));
}

/* ---------- Janela de detalhes ---------- */

const hora = (t) => new Date(t).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
const diaCurto = (t) => new Date(t).toLocaleDateString("pt-BR", { weekday: "short", day: "numeric" }).replace(/\./g, "");
const inteiro = (n) => (n < 1 ? "menos de 1" : String(Math.round(n)));

/** Uma frase que responde "vai dar?". */
export function frase(j, agora) {
	const r = j.ritmo, semana = j.janela !== "5h", unidade = semana ? "dia" : "hora";
	const livre = r.livre === null || r.livre >= 100 ? "" : ` Cabem até ${inteiro(r.livre)}% por ${unidade}.`;
	if (r.estado === "acabou") return { alerta: true, texto: "O limite acabou. Volta quando renovar." };
	if (r.estado === "cedo") return { alerta: false, texto: (j.usado > 0 ? "Ainda é cedo para prever." : "Nada usado neste período.") + livre };
	if (r.estado === "folga") return { alerta: false, texto: `Nesse ritmo, chega a ${inteiro(r.projecao)}% quando renovar.` + livre };
	const quando = semana ? `${new Date(r.acabaEm).toLocaleDateString("pt-BR", { weekday: "long" })}, às ${hora(r.acabaEm)}` : `às ${hora(r.acabaEm)}`;
	return { alerta: true, texto: `Nesse ritmo, acaba ${quando}, antes de renovar.` + livre };
}

function traco(classe, pontos) {
	const p = document.createElementNS(SVG, "polyline");
	p.setAttribute("points", pontos.map((v) => v.join(",")).join(" "));
	p.setAttribute("class", classe);
	p.setAttribute("vector-effect", "non-scaling-stroke");
	return p;
}

function cartaoJanela(j, agora, dica) {
	const c = el("section", "lu-cartao"), topo = el("div", "lu-cartao-topo");
	topo.append(el("h3", "lu-rotulo", j.rotulo), el("span", "", j.renova ? renova(j.renova, agora) : ""));
	c.append(topo, el("div", "lu-numero", porcento(j.usado)));
	if (!j.inicio) { c.append(el("p", "lu-frase", j.usado > 0 ? "Sem data de renovação." : "Nada usado neste período.")); return c; }

	const f = frase(j, agora), p = el("p", "lu-frase");
	if (f.alerta) { p.dataset.alerta = "true"; p.append(icone("m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3", "M12 9v4", "M12 17h.01")); }
	p.append(el("span", "", f.texto));
	c.append(p);

	const x = (t) => Math.max(0, Math.min(100, ((t - j.inicio) / (j.fim - j.inicio)) * 100)), y = (u) => 100 - u;
	const pontos = j.pontos.at(-1)?.[1] === Math.round(j.usado * 10) / 10 ? [...j.pontos] : [...j.pontos, [agora, j.usado]];
	pontos.push([agora, pontos.at(-1)[1]]);
	const linha = pontos.map(([t, u]) => [x(t), y(u)]), fim = linha.at(-1);
	const area = el("div", "lu-area"), s = document.createElementNS(SVG, "svg");
	s.setAttribute("viewBox", "0 0 100 100"); s.setAttribute("preserveAspectRatio", "none"); s.setAttribute("aria-hidden", "true");
	for (const g of [0, 50, 100]) s.append(traco("lu-grade", [[0, g], [100, g]]));
	s.append(traco("lu-igual", [[0, 100], [100, 0]]));
	// Antes da primeira leitura não há registro: a linha fica mais fraca.
	s.append(traco("lu-sem-registro", [[0, 100], linha[0]]), traco("lu-linha-uso", linha));
	const ponto = el("span", "lu-ponto"), mira = el("span", "lu-mira");
	ponto.style.left = `${fim[0]}%`; ponto.style.top = `${fim[1]}%`; mira.hidden = true;
	area.append(s, mira, ponto);
	for (const g of [0, 50, 100]) { const r = el("span", "lu-eixo-y", `${g}%`); r.style.top = `${100 - g}%`; area.append(r); }
	area.setAttribute("role", "img");
	area.setAttribute("aria-label", `${j.rotulo}: ${porcento(j.usado)} usado. ${f.texto}`);
	area.addEventListener("pointermove", (e) => {
		const r = area.getBoundingClientRect(), px = ((e.clientX - r.left) / r.width) * 100;
		const i = linha.reduce((m, v, k) => (Math.abs(v[0] - px) < Math.abs(linha[m][0] - px) ? k : m), 0);
		mira.hidden = false; mira.style.left = `${linha[i][0]}%`;
		ponto.style.left = `${linha[i][0]}%`; ponto.style.top = `${linha[i][1]}%`;
		const t = pontos[i][0];
		const texto = el("div", "lu-dica-topo", porcento(pontos[i][1]));
		texto.append(el("span", "lu-via", j.janela === "5h" ? hora(t) : `${diaCurto(t)}, ${hora(t)}`));
		dica.mostrar(area, { left: r.left + (linha[i][0] / 100) * r.width, width: 0, top: r.top + (linha[i][1] / 100) * r.height - 4, bottom: r.top + (linha[i][1] / 100) * r.height + 4 }, texto);
	});
	area.addEventListener("pointerleave", () => { mira.hidden = true; ponto.style.left = `${fim[0]}%`; ponto.style.top = `${fim[1]}%`; dica.esconder(); });
	const eixo = el("div", "lu-eixo-x"), rotulo = (t) => (j.janela === "5h" ? hora(t) : diaCurto(t));
	eixo.append(el("span", "", rotulo(j.inicio)), el("span", "", rotulo((j.inicio + j.fim) / 2)), el("span", "", rotulo(j.fim)));
	c.append(area, eixo);
	return c;
}

function cartaoDias(d, dica) {
	const c = el("section", "lu-cartao lu-largo"), topo = el("div", "lu-cartao-topo");
	topo.append(el("h3", "lu-rotulo", "Uso por dia"), el("span", "", "parte do limite semanal"));
	c.append(topo);
	const IGUAL = 100 / 7, maior = Math.max(...d.dias.map((x) => x.usado ?? 0)), teto = [20, 50, 100].find((n) => n >= maior) ?? Math.ceil(maior / 50) * 50;
	const area = el("div", "lu-dias");
	const ref = el("div", "lu-ref"); ref.style.bottom = `${(IGUAL / teto) * 100}%`;
	ref.append(el("span", "", "14% por dia gasta a semana toda"));
	area.append(ref);
	const eixo = el("div", "lu-dias-eixo");
	const nome = (dia) => { const [a, m, n] = dia.split("-").map(Number); return new Date(a, m - 1, n, 12); };
	d.dias.forEach((x, i) => {
		const coluna = el("div", "lu-coluna"), barra = el("span", "lu-coluna-cheia");
		if (x.usado > 0) barra.style.height = `max(2px, ${(x.usado / teto) * 100}%)`; else barra.hidden = true;
		coluna.append(barra);
		const data = nome(x.dia), texto = x.usado === null ? "sem registro" : porcento(x.usado);
		coluna.setAttribute("role", "img");
		coluna.setAttribute("aria-label", `${data.toLocaleDateString("pt-BR", { day: "numeric", month: "long" })}: ${texto}`);
		dica.ligar(coluna, () => { const t = el("div", "lu-dica-topo", texto); t.append(el("span", "lu-via", diaCurto(data))); return [t]; });
		area.append(coluna);
		const hoje = i === d.dias.length - 1;
		eixo.append(el("span", "", hoje ? "hoje" : (d.dias.length - 1 - i) % 2 === 0 ? String(data.getDate()) : ""));
	});
	c.append(area, eixo);
	if (d.dias.some((x) => x.usado === null)) c.append(el("p", "lu-frase", `O registro começou em ${new Date(d.desde).toLocaleDateString("pt-BR", { day: "numeric", month: "long" })}. Os dias anteriores não aparecem.`));
	return c;
}

function cartaoAulas(d, dica, abrirAula) {
	const c = el("section", "lu-cartao lu-largo"), topo = el("div", "lu-cartao-topo");
	topo.append(el("h3", "lu-rotulo", "Aulas que mais gastaram"), el("span", "", "últimos 7 dias"));
	c.append(topo);
	if (!d.aulas.linhas.length) { c.append(el("p", "lu-frase", "Nenhuma aula do LearnHarness usou este limite nos últimos 7 dias.")); return c; }
	for (const a of d.aulas.linhas) {
		const linha = el("button", "lu-aula"), barra = el("span", "lu-barra"), cheio = el("span", "lu-barra-cheia");
		linha.type = "button";
		cheio.style.width = `${a.parte}%`;
		barra.append(cheio);
		linha.append(el("span", "lu-aula-nome", a.titulo || "Sem título"), el("span", "lu-valor", porcento(a.parte)), barra);
		linha.onclick = () => abrirAula(a.id);
		const mil = (n) => n.toLocaleString("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
		dica.ligar(linha, () => [el("div", "lu-dica-topo", `${mil(a.tokens)} tokens em ${a.respostas} ${a.respostas === 1 ? "resposta" : "respostas"}`), el("div", "lu-dica-topo lu-via", `média de ${mil(a.tokens / a.respostas)} por resposta`)]);
		c.append(linha);
	}
	c.append(el("p", "lu-frase", `Parte do gasto dentro do LearnHarness${d.aulas.outras ? `, com mais ${d.aulas.outras} ${d.aulas.outras === 1 ? "aula" : "aulas"} fora da lista` : ""}. Não inclui o que você usou em outros programas.`));
	return c;
}

function desenharDetalhes(d, agora, dica, { escolher, pedir, abrirAula }) {
	const raiz = el("div", "lu-tela-miolo"), lendo = d.fontes.some((f) => f.lendo), itens = itensDe(d);
	const barra = el("div", "lu-abas");
	for (const { grupo } of itens) {
		const aba = el("button", "lu-aba");
		aba.type = "button";
		aba.setAttribute("aria-pressed", String(grupo.id === d.escolhido));
		const nomes = el("span", "lu-aba-nomes");
		nomes.append(el("span", "lu-nome", grupo.nome), el("span", "lu-via", grupo.via));
		aba.append(anel(grupo), nomes);
		aba.onclick = () => escolher(grupo.id);
		barra.append(aba);
	}
	const fonte = itens.find((i) => i.grupo.id === d.escolhido)?.fonte;
	const estado = el("span", "lu-estado");
	estado.append(el("span", "", lendo ? "atualizando…" : idade(fonte?.lidoEm ?? 0, agora)), botaoAtualizar(lendo, pedir));
	barra.append(estado);
	raiz.append(barra);
	if (!d.escolhido) { raiz.append(el("p", "lu-frase", lendo ? "Lendo os limites…" : "Nenhuma conta conectada. Entre no Antigravity ou no Claude Code.")); return raiz; }
	if (fonte?.aviso) raiz.append(el("p", "lu-frase", fonte.aviso));
	const grade = el("div", "lu-cartoes");
	for (const j of d.janelas) grade.append(cartaoJanela(j, agora, dica));
	if (d.dias.length) grade.append(cartaoDias(d, dica));
	grade.append(cartaoAulas(d, dica, abrirAula));
	raiz.append(grade);
	if (d.janelas.some((j) => j.inicio)) {
		const legenda = el("p", "lu-legenda");
		legenda.append(el("span", "lu-chave"), "seu uso", el("span", "lu-chave lu-chave-igual"), "gasto igual do início ao fim");
		grade.children[0].before(legenda);
	}
	return raiz;
}

/* ---------- Ligação com o app ---------- */

export function activate(ctx) {
	// Cada lugar visível (topo da aula, painel, janela) se inscreve aqui com a sua sessão.
	const vivos = new Set();

	function acompanhar(entrada, pintar, signal, operacao = "limites") {
		const eu = { dados: null, vez: 0 };
		const mostrar = () => {
			// Sem novidade, não redesenha: assim a dica não some com o mouse parado.
			const texto = JSON.stringify({ ...eu.dados, agora: 0 });
			if (signal.aborted || texto === eu.texto) return;
			eu.texto = texto;
			pintar(eu.dados, () => Date.now() + eu.desvio);
		};
		eu.pedir = async (motivo) => {
			const vez = ++eu.vez;
			try {
				if (motivo === "botao" && operacao !== "limites") await ctx.call("limites", { motivo });
				const dados = await ctx.call(operacao, { ...entrada(), motivo });
				if (signal.aborted || vez !== eu.vez) return;
				eu.desvio = dados.agora - Date.now();
				eu.dados = dados;
				mostrar();
			} catch { /* servidor reiniciando: a próxima rodada resolve */ }
		};
		const relogio = setInterval(() => { if (!document.hidden) eu.pedir("abrir"); }, 60_000);
		const voltou = () => { if (!document.hidden) eu.pedir("abrir"); };
		document.addEventListener("visibilitychange", voltou);
		vivos.add(eu);
		signal.addEventListener("abort", () => { clearInterval(relogio); document.removeEventListener("visibilitychange", voltou); vivos.delete(eu); }, { once: true });
		eu.pedir("abrir");
		return eu;
	}

	const painel = (sessao) => (container, signal) => {
		const caixa = el("div", "lu-raiz");
		container.append(caixa);
		caixa.append(el("p", "lu-nota", "Lendo os limites…"));
		const eu = acompanhar(() => ({ sessao }), (dados, agora) => {
			const focado = caixa.contains(document.activeElement);
			caixa.replaceChildren(desenharPainel(dados, agora, (m) => eu.pedir(m), () => abrirDetalhes(dados.grupo)));
			if (focado) caixa.querySelector(".lu-atualizar")?.focus({ preventScroll: true });
		}, signal);
		return () => caixa.remove();
	};

	// Detalhes: uma janela no centro; o X, o clique fora e o Esc são do próprio app.
	let escolhido = null, janela = null, balao = null;
	function abrirDetalhes(grupo) {
		escolhido = grupo ?? escolhido;
		balao?.dispose();
		janela?.dispose();
		janela = ctx.ui.openDialog({
			title: "Limites de uso",
			content(container, signal) {
				const tela = el("div", "lu-tela"), dica = criarDica(signal);
				tela.append(el("p", "lu-frase", "Lendo os limites…"));
				container.append(tela);
				const eu = acompanhar(() => ({ grupo: escolhido }), (d, agora) => {
					const rolagem = tela.closest("[data-plugin-ui-dialog-scroll]"), topo = rolagem?.scrollTop ?? 0;
					const foco = tela.contains(document.activeElement) ? document.activeElement : null;
					dica.esconder();
					tela.replaceChildren(desenharDetalhes(d, agora(), dica, {
						escolher: (id) => { escolhido = id; eu.pedir("abrir"); },
						pedir: (m) => eu.pedir(m),
						abrirAula: (id) => { janela?.dispose(); ctx.app.openSession(id); },
					}));
					if (rolagem) rolagem.scrollTop = topo;
					if (foco) (tela.querySelector(foco.className === "lu-atualizar" ? ".lu-atualizar:enabled" : '.lu-aba[aria-pressed="true"]') ?? tela.closest("[data-plugin-ui-dialog]"))?.focus({ preventScroll: true });
				}, signal, "detalhes");
				ctx.call("limites", { motivo: "abrir" }).catch(() => {});
				return () => tela.remove();
			},
		}, { signal: ctx.signal });
	}

	ctx.registerTopBarItem({
		id: "resumo", label: "Limites de uso", width: 104, sessions: ["teaching", "practice"],
		mount(vaga, { signal, readContext }) {
			const sessao = readContext()?.sessionId ?? null;
			const botao = el("button", "lu-resumo");
			botao.type = "button";
			botao.setAttribute("aria-haspopup", "dialog");
			botao.setAttribute("aria-expanded", "false");
			const dica = criarDica(signal);
			desenharResumo(botao, null, null, dica);
			vaga.append(botao);
			acompanhar(() => ({ sessao }), (dados, agora) => { dica.esconder(); desenharResumo(botao, dados, agora, dica); }, signal);
			botao.onclick = () => {
				dica.esconder();
				balao = ctx.ui.openPopover(botao, {
					title: "Limites de uso",
					content(container, s) {
						botao.setAttribute("aria-expanded", "true");
						const fim = painel(sessao)(container, s);
						return () => { botao.setAttribute("aria-expanded", "false"); fim(); };
					},
				}, { signal });
			};
			return () => botao.remove();
		},
	});

	ctx.registerAction({
		id: "abrir", name: "Limites de uso",
		icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m12 14 4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/></svg>',
		run: () => abrirDetalhes(null),
	});
	ctx.placeAction({ id: "barra-lateral", actionId: "abrir", location: "sidebar" });

	ctx.onNotification((e) => { if (e.topic === "limites") for (const v of vivos) v.pedir("abrir"); });
	// O app não avisa quando o modelo da conversa muda; confere logo depois de um clique ou Enter.
	let espera = 0;
	const conferir = (e) => {
		if (!vivos.size || (e.type === "keyup" && e.key !== "Enter")) return;
		clearTimeout(espera);
		espera = setTimeout(() => { for (const v of vivos) v.pedir("abrir"); }, 700);
	};
	for (const tipo of ["click", "keyup"]) document.addEventListener(tipo, conferir, { capture: true, passive: true, signal: ctx.signal });
	ctx.cleanup(() => clearTimeout(espera));
	ctx.onResync(() => { for (const v of vivos) v.pedir("abrir"); });
}
