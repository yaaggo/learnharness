// Motor de tradução: texto puro -> texto puro. Sem DOM, para poder ser testado no Node.
const ESC = /[.*+?^${}()|[\]\\]/g;
const MARCA = /\{(\d+)(#?)\}/g;

export function limpar(texto) {
	return texto.replace(/\s+/g, " ").trim();
}

/** Compila { inglês: português } em busca exata + modelos com {0}, {1#}… */
export function criarTradutor(...dicionarios) {
	const exatos = new Map();
	const rotulos = new Map(); // "@ ": só para atributos
	const modelos = new Map();
	for (const dic of dicionarios) {
		for (const [bruto, pt] of Object.entries(dic ?? {})) {
			const soRotulo = bruto.startsWith("@ ");
			const en = limpar(soRotulo ? bruto.slice(2) : bruto);
			if (!en || typeof pt !== "string" || !pt.trim()) continue;
			if (!/\{\d+#?\}/.test(en)) { (soRotulo ? rotulos : exatos).set(en, limpar(pt)); continue; }
			const ordem = [];
			let fonte = "", ultimo = 0, fixo = "";
			for (const m of en.matchAll(MARCA)) {
				const parte = en.slice(ultimo, m.index);
				if (parte.length > fixo.length) fixo = parte;
				fonte += parte.replace(ESC, "\\$&") + (m[2] ? "(\\d[\\d.,\\s]*[kKmMbB]?)" : "(.+?)");
				ordem.push(m[1]);
				ultimo = m.index + m[0].length;
			}
			const fim = en.slice(ultimo);
			if (fim.length > fixo.length) fixo = fim;
			fonte += fim.replace(ESC, "\\$&");
			const literal = en.replace(MARCA, "").length;
			modelos.set(en, { soRotulo, re: new RegExp(`^${fonte}$`, "s"), fixo, ordem, pt: limpar(pt), peso: literal + (en.includes("#}") ? 1 : 0) });
		}
	}
	// O modelo com mais texto fixo é o mais específico: vem primeiro.
	const lista = [...modelos.values()].sort((a, b) => b.peso - a.peso);
	const cache = new Map();

	function exato(t, rotulo) {
		return (rotulo ? rotulos.get(t) : undefined) ?? exatos.get(t);
	}
	function resolver(t, nivel, rotulo) {
		const direto = exato(t, rotulo);
		if (direto !== undefined) return direto;
		if (t.length > 1500) return null;
		for (const m of lista) {
			if ((m.soRotulo && !rotulo) || !t.includes(m.fixo)) continue;
			const r = m.re.exec(t);
			if (!r) continue;
			const valores = {};
			m.ordem.forEach((n, i) => { valores[n] = r[i + 1].trim(); });
			return m.pt.replace(/\{(\d+)(!?)\}/g, (_, n, traduzir) => {
				const v = valores[n] ?? "";
				return traduzir && nivel < 3 ? (resolver(v, nivel + 1) ?? v) : v;
			}).trim();
		}
		// "A · B · C": traduz as partes conhecidas (busca exata, nunca por palavra solta).
		if (t.includes(" · ")) {
			const partes = t.split(" · ");
			const saida = partes.map((p) => (nivel < 3 ? resolver(p, 3) : null));
			if (saida.some((s) => s !== null)) return partes.map((p, i) => saida[i] ?? p).join(" · ");
		}
		return null;
	}
	/** Devolve a tradução ou null quando o texto não é conhecido. */
	return function traduzir(texto, rotulo = false) {
		const t = limpar(texto);
		if (t.length < 2 || !/[A-Za-z]{2}/.test(t)) return null;
		const chave = rotulo ? `@${t}` : t;
		if (cache.has(chave)) return cache.get(chave);
		const r = resolver(t, 0, rotulo);
		if (cache.size > 6000) cache.clear();
		cache.set(chave, r);
		return r;
	};
}
