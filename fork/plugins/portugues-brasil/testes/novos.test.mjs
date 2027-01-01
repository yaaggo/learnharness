// Um app de mentira: confere quantos pedidos saem, sem usar IA nem limite.
import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { createRequire } from "node:module";
const b = createRequire(import.meta.url)("../src/backend.cjs");
const { deveEnviar } = b._teste, DIA = 86_400_000;
const frases = Array.from({ length: 100 }, (_, i) => `Brand new label ${String.fromCharCode(97 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`);
const raiz = fs.mkdtempSync(path.join(os.tmpdir(), "ptbr-app-"));
fs.mkdirSync(path.join(raiz, ".next/static/chunks"), { recursive: true });
fs.writeFileSync(path.join(raiz, ".next/static/chunks/a.js"), frases.map((f) => JSON.stringify(f)).join(";"));
process.chdir(raiz);

async function abrir(pasta, responder = (p) => ({ status: "succeeded", result: { traducoes: p.map(({ i, en }) => ({ i, pt: `pt ${en}` })) } })) {
	const c = new AbortController(), ops = {}, pedidos = [];
	const fim = await b.activate({
		dataDirectory: pasta, signal: c.signal, handle: (n, f) => { ops[n] = f; }, events: { emit() {} }, registerInstructions: () => () => {},
		inference: { catalog: async () => ({ slots: { cheap: { model: { provider: "antigravity", id: "g" }, thinkingLevel: "high" } }, models: [{ provider: "antigravity", id: "g", supportedLevels: ["low", "high"] }] }) },
		workers: { register() {}, start: (_, o) => { pedidos.push({ n: JSON.parse(o.prompt).length, nivel: o.model.thinkingLevel, itens: JSON.parse(o.prompt) }); return { id: pedidos.length - 1 }; }, wait: async (id) => responder(pedidos[id].itens) },
	}, { juntar: 30 });
	return { ver: async (t) => { ops.novos({ textos: t }); await new Promise((r) => setTimeout(r, 150)); }, pedidos, estado: () => ops.estado(), fechar: () => { c.abort(); fim(); } };
}
const pasta = () => fs.mkdtempSync(path.join(os.tmpdir(), "ptbr-"));

test("só envia com frases suficientes ou depois de um dia", () => {
	assert.deepEqual([deveEnviar(0, 0, DIA * 9), deveEnviar(3, 0, DIA - 1), deveEnviar(3, 0, DIA), deveEnviar(15, 0, 0)], [false, false, true, true]);
});
test("poucas frases não gastam nada e ficam guardadas", async () => {
	const p = pasta(), a = await abrir(p);
	await a.ver(frases.slice(0, 5)); await a.ver(["Texto meu que não é do app"]);
	assert.equal(a.pedidos.length, 0); a.fechar();
	assert.equal(JSON.parse(fs.readFileSync(path.join(p, "pendentes.json"))).textos.length, 5);
	const c = await abrir(p); await c.ver(frases.slice(5, 16));
	assert.deepEqual(c.pedidos.map((x) => [x.n, x.nivel]), [[16, "low"]]);
	assert.equal(c.estado().auto[frases[0]], `pt ${frases[0]}`); c.fechar();
});
test("no máximo um pedido por abertura; o resto vai na próxima", async () => {
	const p = pasta(), a = await abrir(p);
	await a.ver(frases); await a.ver(frases.slice(0, 50));
	assert.deepEqual(a.pedidos.map((x) => x.n), [80]); a.fechar();
	const c = await abrir(p); await c.ver([]); await new Promise((r) => setTimeout(r, 100));
	assert.deepEqual(c.pedidos.map((x) => x.n), [20]); c.fechar();
	const d = await abrir(p); await d.ver(frases); assert.equal(d.pedidos.length, 0); d.fechar();
});
test("falha não repete na mesma abertura nem perde as frases", async () => {
	const p = pasta(), a = await abrir(p, () => ({ status: "failed", error: { message: "x" } }));
	await a.ver(frases.slice(0, 20)); await a.ver(frases.slice(20, 40));
	assert.equal(a.pedidos.length, 1); a.fechar();
	const c = await abrir(p); await new Promise((r) => setTimeout(r, 150));
	assert.deepEqual(c.pedidos.map((x) => x.n), [40]); c.fechar();
});

test("traduz os rótulos do app dentro da aula, nunca a aula", async () => {
	const { parseHTML } = await import("linkedom");
	const { criarPagina } = await import("../src/pagina.mjs");
	const { criarTradutor } = await import("../src/motor.mjs");
	const { document, MutationObserver } = parseHTML('<html><body><div class="lh-prose"><p>server</p><span data-lh-interface>server</span><span data-lh-interface>3 found</span><button>Next</button></div></body></html>');
	globalThis.MutationObserver ??= MutationObserver;
	const dic = JSON.parse(fs.readFileSync(new URL("./dicionario.json", import.meta.url)));
	criarPagina({ raiz: document.body, traduzir: criarTradutor(dic) }).ligar();
	assert.deepEqual([...document.querySelectorAll("p,span,button")].map((n) => n.textContent), ["server", "servidor", "3 encontrados", "Próximo"]);
});
