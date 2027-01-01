// Aplica o tradutor à página: textos e atributos, sempre guardando o original.
import { limpar } from "./motor.mjs";

// Conteúdo do aluno ou da IA: nunca é tradução de interface.
const CONTEUDO = [
	".lh-prose", "[data-streamdown]", "[data-selection-markdown]", "[data-selection-lines]", "[data-learner-passage]",
	"[data-lh-conteudo]", "[data-preview-line]", "[data-transcript-entry-text]",
	"pre", "code", ".katex", ".cm-editor", "textarea", "script", "style", "noscript", "[contenteditable='true']",
].join(",");
const CONTROLE = "button,[role='menuitem'],[role='tooltip'],[role='dialog']";
// Nomes dados pelo aluno ou pela IA (sessões, pastas, nós, cadeias, etapas do plano):
// aqui só passam rótulos-padrão do app e contagens, nunca o nome em si.
const porId = (...ids) => ids.map((i) => (i.endsWith("-") ? `[data-testid^="${i}"]` : `[data-testid="${i}"]`));
const NOMES = [
	"[data-plugin-chrome-title]", "[data-session-id]", "[data-plugin-tree-row]",
	...porId("prop-row-", "prop-chip-", "chain-row-", "chain-block-", "cluster-group-", "plan-node-", "graph-context-prop-",
		"graph-folder-option-", "folder-row-", "sidebar-folder-row-", "source-deletion-names", "folder-removal-names", "graph-folder-filter-name"),
].join(",");
const PADRAO = new Set(["New session", "New practice session", "Practice session", "Untitled session", "just now", "unlabeled", "notes", "Working…"]);
const permitidoEmNome = (t) => PADRAO.has(t) || /^[+·]?\s?\d/.test(t) || /^(Compacting context|Waiting for input|Problem waiting) · /.test(t);
export const ATRIBUTOS = ["title", "placeholder", "aria-label", "alt", "aria-description", "aria-valuetext", "aria-roledescription", "aria-placeholder", "data-placeholder", "label"];

export function criarPagina({ raiz, traduzir, desconhecido }) {
	const textos = new WeakMap();
	const atributos = new WeakMap();
	let ativo = false;
	let observador = null;

	function ehConteudo(el) {
		// Rótulos que o próprio app põe no meio da aula (simulações de código).
		if (el.closest?.("[data-lh-interface]")) return false;
		const c = el.closest?.(CONTEUDO);
		if (!c) return false;
		// Botões do app dentro de um bloco de conteúdo (copiar, baixar…) são interface.
		const b = el.closest(CONTROLE);
		return !(b && c !== b && c.contains(b));
	}

	function sequencia(pai) {
		const grupos = [];
		let atual = [];
		for (let n = pai.firstChild; n; n = n.nextSibling) {
			if (n.nodeType === 3) atual.push(n);
			else if (n.nodeType === 8) continue;
			else if (atual.length) { grupos.push(atual); atual = []; }
		}
		if (atual.length) grupos.push(atual);
		return grupos;
	}

	function original(n) {
		const e = textos.get(n);
		return e && n.nodeValue === e.mostrado ? e.original : n.nodeValue;
	}

	function escrever(n, orig, valor) {
		if (valor === orig) textos.delete(n);
		else textos.set(n, { original: orig, mostrado: valor });
		if (n.nodeValue !== valor) n.nodeValue = valor;
	}

	function processarPai(pai) {
		if (pai.nodeType !== 1 || !pai.firstChild) return;
		const grupos = sequencia(pai);
		if (!grupos.length) return;
		// "You" acima da mensagem do aluno é rótulo do app, embora fique dentro do bloco dela.
		const rotuloVoce = pai.childNodes.length === 1 && pai.parentElement?.hasAttribute("data-learner-passage") && pai === pai.parentElement.firstElementChild;
		const conteudo = ativo && !rotuloVoce && ehConteudo(pai);
		const titulo = ativo && !conteudo && pai.closest(NOMES);
		for (const nos of grupos) {
			const origens = nos.map(original);
			const inteiro = origens.join("");
			let pt = null;
			if (ativo && !conteudo && /[A-Za-z]{2}/.test(inteiro)) {
				const permitido = !titulo || permitidoEmNome(limpar(inteiro));
				if (permitido) {
					pt = traduzir(inteiro);
					if (pt === null && !titulo) desconhecido?.(limpar(inteiro));
				}
			}
			if (pt === null) { nos.forEach((n, i) => escrever(n, origens[i], origens[i])); continue; }
			const antes = /^\s*/.exec(inteiro)[0], depois = /\s*$/.exec(inteiro)[0];
			const alvo = Math.max(0, origens.findIndex((o) => o.trim()));
			nos.forEach((n, i) => escrever(n, origens[i], i === alvo ? antes + pt + depois : ""));
		}
	}

	function processarAtributo(el, nome) {
		const valor = el.getAttribute(nome);
		if (valor === null) return;
		let mapa = atributos.get(el);
		const e = mapa?.[nome];
		const orig = e && valor === e.mostrado ? e.original : valor;
		const dentro = el.parentElement && ehConteudo(el.parentElement) && !el.matches(CONTROLE);
		// Dica que só repete o nome mostrado no elemento.
		const repeteNome = !dentro && el.closest(NOMES) && limpar(orig) === limpar(el.textContent ?? "") && !permitidoEmNome(limpar(orig));
		const pt = ativo && !dentro && !repeteNome && /[A-Za-z]{2}/.test(orig) ? traduzir(orig, true) : null;
		if (pt === null) {
			if (ativo && !dentro && !repeteNome) desconhecido?.(limpar(orig));
			if (e) { delete mapa[nome]; if (valor !== orig) el.setAttribute(nome, orig); }
			return;
		}
		if (!mapa) atributos.set(el, (mapa = {}));
		mapa[nome] = { original: orig, mostrado: pt };
		if (valor !== pt) el.setAttribute(nome, pt);
	}

	function processarArvore(no) {
		if (no.nodeType !== 1) return;
		const visitar = (el) => {
			processarPai(el);
			for (const a of ATRIBUTOS) if (el.hasAttribute(a)) processarAtributo(el, a);
		};
		visitar(no);
		for (const el of no.querySelectorAll("*")) visitar(el);
	}

	function aoMudar(registros) {
		const pais = new Set(), novos = new Set();
		for (const r of registros) {
			if (r.type === "attributes") processarAtributo(r.target, r.attributeName);
			else if (r.type === "characterData") { if (r.target.parentNode) pais.add(r.target.parentNode); }
			else {
				pais.add(r.target);
				for (const n of r.addedNodes) if (n.nodeType === 1) novos.add(n);
			}
		}
		for (const p of pais) if (p.isConnected) processarPai(p);
		for (const n of novos) if (n.isConnected) processarArvore(n);
	}

	return {
		ligar() {
			ativo = true;
			processarArvore(raiz);
			if (!observador) {
				observador = new MutationObserver(aoMudar);
				observador.observe(raiz, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ATRIBUTOS });
			}
		},
		/** Volta tudo ao original em inglês. */
		desligar() {
			observador?.disconnect();
			observador = null;
			ativo = false;
			processarArvore(raiz);
		},
		atualizar() { if (ativo) processarArvore(raiz); },
	};
}
