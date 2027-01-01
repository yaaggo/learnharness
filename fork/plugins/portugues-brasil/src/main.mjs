import { criarTradutor } from "./motor.mjs";
import { criarPagina } from "./pagina.mjs";
import { DICIONARIO, SEM_TRADUCAO } from "./dicionario.mjs";

export async function activate(ctx) {
	let estado = { idioma: "pt", ia: true, novos: true, auto: {}, usuario: {} };
	let traduzir = () => null;
	const idiomaDaPagina = document.documentElement.getAttribute("lang");
	const vistos = new Set(SEM_TRADUCAO);
	const fila = new Set();
	let espera = null;

	const pagina = criarPagina({ raiz: document.body, traduzir: (t, r) => traduzir(t, r), desconhecido });

	// Texto que o dicionário não conhece: o backend confere se é mesmo do app (e não seu) antes de traduzir.
	function desconhecido(t) {
		if (!estado.novos || t.length < 3 || t.length > 600 || vistos.has(t)) return;
		if (vistos.size > 20000) vistos.clear();
		vistos.add(t);
		fila.add(t);
		espera ??= setTimeout(enviar, 4000);
	}
	async function enviar() {
		espera = null;
		const textos = [...fila].slice(0, 200);
		textos.forEach((t) => fila.delete(t));
		if (!textos.length || ctx.signal.aborted) return;
		try { await ctx.call("novos", { textos }); } catch { /* tenta de novo na próxima abertura */ }
		if (fila.size) espera ??= setTimeout(enviar, 4000);
	}

	function aplicar(novo) {
		if (novo.instancia && novo.instancia === estado.instancia && novo.ordem < estado.ordem) return;
		estado = { ...estado, ...novo };
		traduzir = criarTradutor(estado.auto, DICIONARIO, estado.usuario);
		if (estado.idioma === "pt") {
			document.documentElement.setAttribute("lang", "pt-BR");
			pagina.ligar();
			pagina.atualizar();
		} else {
			pagina.desligar();
			if (idiomaDaPagina === null) document.documentElement.removeAttribute("lang");
			else document.documentElement.setAttribute("lang", idiomaDaPagina);
		}
		config?.update({ rows: linhas() });
	}
	async function salvar(mudanca) { aplicar(await ctx.call("salvar", mudanca)); }

	const linhas = () => {
		const pt = estado.idioma === "pt";
		return [
			{ key: "idioma", type: "dropdown", label: "Idioma / Language", value: estado.idioma,
				description: pt ? "Troca na hora, sem reiniciar." : "Switches instantly, no restart needed.",
				options: [{ value: "pt", label: "Português (Brasil)" }, { value: "en", label: "English (original)" }],
				onChange: (idioma) => salvar({ idioma }) },
			{ key: "ia", type: "toggle", label: pt ? "IA ensina em português" : "AI teaches in Portuguese", value: estado.ia, disabled: !pt,
				description: pt ? "Aulas, perguntas e práticas em português a partir da próxima mensagem." : "Only applies while the language is Portuguese.",
				onChange: (ia) => salvar({ ia }) },
			{ key: "novos", type: "toggle", label: pt ? "Traduzir textos novos após atualizações" : "Translate new text after updates", value: estado.novos, disabled: !pt,
				description: pt ? "Envia só textos do próprio app ao seu modelo Econômico, uma única vez cada. Pode consumir um pouco da sua cota." : "Only applies while the language is Portuguese.",
				onChange: (novos) => salvar({ novos }) },
		];
	};

	let config = null;
	estado = { ...estado, ...(await ctx.call("estado")) };
	if (ctx.signal.aborted) return;
	config = ctx.registerSettings({ rows: linhas() });
	ctx.registerAction({
		id: "trocar-idioma",
		name: "Português / English",
		icon: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/></svg>',
		run: () => salvar({ idioma: estado.idioma === "pt" ? "en" : "pt" }),
	});
	ctx.placeAction({ id: "barra-idioma", actionId: "trocar-idioma", location: "sidebar" });
	ctx.onNotification((e) => { if (e.topic === "estado") aplicar(e.data); });
	ctx.onResync(() => { ctx.call("estado").then(aplicar, () => {}); });
	ctx.cleanup(() => { clearTimeout(espera); estado.idioma = "en"; pagina.desligar(); });
	aplicar({});
}
