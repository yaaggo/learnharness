import test from "node:test"; import assert from "node:assert/strict"; import fs from "node:fs"; import { createRequire } from "node:module";
import { criarTradutor } from "../src/motor.mjs";
const dic = JSON.parse(fs.readFileSync(new URL("./dicionario.json", import.meta.url)));
const t = criarTradutor(dic);
const { pertenceAoApp, lerResposta, marcar } = createRequire(import.meta.url)("../src/backend.cjs")._teste;
test("frases, plurais e variáveis", () => {
	assert.equal(t("No sessions yet."), "Nenhuma sessão ainda.");
	assert.equal(t("1 node → 2 chains"), "1 nó → 2 cadeias");
	assert.equal(t("3 nodes → 1 chain"), "3 nós → 1 cadeia");
	assert.equal(t("5m ago"), "há 5 min");
	assert.equal(t("Delete 4 nodes?"), "Excluir 4 nós?");
	assert.equal(t("Compacting context · 12s"), "Compactando contexto · 12s");
});
test("trecho variável só é traduzido quando marcado", () => {
	assert.equal(t("Rename => x"), null);
	assert.equal(t("Collapse folder Notes", true), "Recolher pasta Notes");
	assert.equal(t("Context: user pin · Output: reported 8192"), "Contexto: fixado por você · Saída: informado 8192");
	assert.equal(t("Used by Teacher"), "Usado por Professor");
});
test("texto comum do aluno não casa", () => {
	for (const s of ["Quero aprender cálculo", "Derivatives and limits", "My notes about chains", "How do nodes work?", "Photosynthesis", "Open sets", "Boltzmann settings", "Closed form", "Growth model", "Close packing"]) assert.equal(t(s), null, s);
});
test("nenhuma tradução deixa marcador sobrando", () => {
	for (const en of Object.keys(dic)) {
		const ex = en.replace(/\{(\d+)#\}/g, (_, n) => String(+n + 2)).replace(/\{(\d+)\}/g, (_, n) => `Xis${n}`);
		const so = ex.startsWith("@ "); const r = t(so ? ex.slice(2) : ex, so); assert.ok(r, en); assert.doesNotMatch(r, /\{\d/, en);
	}
});
test("rápido o bastante para a interface", () => {
	const ini = performance.now(); for (let i = 0; i < 2000; i++) t(`texto desconhecido numero ${i} chain node`); assert.ok(performance.now() - ini < 1500);
});
test("só reconhece como do app o que é literal no código", () => {
	const cod = 'children:"Brand new feature",x:`${n} shiny cards`,y:"It’s fine"';
	assert.ok(pertenceAoApp(marcar("Brand new feature"), cod));
	assert.ok(pertenceAoApp(marcar("12 shiny cards"), cod));
	assert.ok(!pertenceAoApp(marcar("Meu diário secreto"), cod));
	assert.ok(!pertenceAoApp(marcar("new feature"), cod));
	assert.ok(!pertenceAoApp(marcar("shiny secret 12"), cod));
});
test("resposta do modelo é validada", () => {
	const r = lerResposta({ traducoes: [{ i: 0, pt: "{0} cartões" }, { i: 1, pt: " " }, { i: 2, pt: "sem marcador" }, { i: 9, pt: "extra" }] }, ["{0#} shiny cards", "A", "B {0#}"]);
	assert.deepEqual(lerResposta(undefined, ["A"]), {});
	assert.deepEqual(r, { "{0#} shiny cards": "{0} cartões" });
	assert.equal(criarTradutor(r)("7 shiny cards"), "7 cartões");
});
