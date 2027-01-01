import test from "node:test"; import assert from "node:assert/strict"; import { createRequire } from "node:module"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const b = createRequire(import.meta.url)("../dist/backend.cjs");
const m = await import("data:text/javascript," + encodeURIComponent(fs.readFileSync(new URL("../dist/main.js", import.meta.url), "utf8")));

const AGY = JSON.stringify({ command: { data: { groups: [
	{ name: "Gemini Models", buckets: [{ id: "gemini-weekly", window: "weekly", remaining_fraction: 0.948, reset_time: "2027-01-07T20:39:46Z" }, { id: "gemini-5h", window: "5h", remaining_fraction: 0.97, reset_time: "2027-01-01T06:39:46Z" }] },
	{ name: "Claude and GPT models", buckets: [{ id: "3p-weekly", window: "weekly", remaining_fraction: 1 }, { id: "3p-5h", window: "5h", remaining_fraction: 1 }] }] } } });
const claude = (limits, resultado = { num_turns: 0, total_cost_usd: 0 }) => [{ type: "system" }, { type: "assistant", usage_report: { rate_limits: { limits } } }, { type: "result", ...resultado }].map((x) => JSON.stringify(x)).join("\n");
const SESSAO = { kind: "session", group: "session", percent: 5, resets_at: "2027-01-01T06:40:00+00:00", scope: null };
const SEMANA = { kind: "weekly_all", group: "weekly", percent: 3, resets_at: "2027-01-07T21:00:00+00:00", scope: null };

test("Antigravity: o que resta vira o que foi usado, 5 horas primeiro", () => {
	const [g, o] = b.lerAntigravity(AGY);
	assert.deepEqual([g.id, o.id], ["antigravity:gemini", "antigravity:outros"]);
	assert.deepEqual(g.limites.map((l) => [l.janela, Math.round(l.usado)]), [["5h", 3], ["semana", 5]]);
	assert.equal(o.limites[0].renova, null);
	assert.throws(() => b.lerAntigravity("{}"));
});
test("Claude: sessão, semana e limite só de um modelo", () => {
	const [g] = b.lerClaude(claude([SEMANA, { ...SEMANA, kind: "weekly_scoped", percent: 40, scope: { model: { display_name: "Opus" } } }, SESSAO]), "Pro");
	assert.equal(g.via, "Plano Pro");
	assert.deepEqual(g.limites.map((l) => [l.rotulo, l.usado]), [["5 horas", 5], ["Semana", 3], ["Semana · Opus", 40]]);
	assert.throws(() => b.lerClaude('{"type":"result","num_turns":0}', ""));
});
test("Claude: se a consulta virar mensagem paga, é tratado como bloqueio", () => {
	assert.throws(() => b.lerClaude(claude([SESSAO], { num_turns: 1, total_cost_usd: 0.01 }), ""), (e) => e.chamouModelo === true);
});
test("modelo da conversa aponta para o limite certo", () => {
	const g = (provider, id) => b.grupoDoModelo({ provider, id });
	assert.equal(g("antigravity", "gemini-4-neon"), "antigravity:gemini");
	assert.equal(g("antigravity", "claude-opus-5-5"), "antigravity:outros");
	assert.equal(g("claude-code", "opus"), "claude");
	assert.equal(g("chatgpt", "x"), null); assert.equal(b.grupoDoModelo(null), null);
	assert.ok(b.versaoMinima("1.6.7", [1, 5, 22])); assert.ok(!b.versaoMinima("1.5.9", [1, 5, 22]));
});
test("textos", () => {
	assert.deepEqual([0, 0.4, 5.2, 99.7, 100].map(m.porcento), ["0%", "<1%", "5%", "99%", "100%"]);
	assert.deepEqual([69, 70, 90].map(m.nivel), ["normal", "atencao", "critico"]);
	const t = Date.parse("2027-01-01T02:00:00Z");
	assert.equal(m.renova("2027-01-01T06:12:00Z", t), "renova em 4 h 12 min");
	assert.equal(m.renova("2027-01-01T02:20:00Z", t), "renova em 20 min");
	assert.equal(m.renova("2027-01-01T01:00:00Z", t), "renovando…");
	assert.match(m.renova("2027-01-07T20:39:46Z", t), /^renova qui, 7 de jan, \d\d:\d\d$/);
	assert.equal(m.idade(t - 5 * 60000, t), "atualizado há 5 min");
});

function ligar(fonte) {
	const pasta = fs.mkdtempSync(path.join(os.tmpdir(), "limites-")); let h; const c = new AbortController();
	const ctx = { dataDirectory: pasta, signal: c.signal, handle: (n, f) => { if (n === "limites") h = f; }, cleanup() {}, events: { emit() {}, on: () => () => {} }, learning: { getSession: () => null, listSessions: () => [] }, inference: { catalog: async () => ({ defaults: { model: { provider: "claude-code", id: "x" } }, providers: [] }) } };
	b.activate(ctx, [fonte]);
	return { pedir: (motivo) => h({ motivo }), fim: () => { c.abort(); fs.rmSync(pasta, { recursive: true, force: true }); }, pasta };
}
const espera = () => new Promise((r) => setTimeout(r, 20));
test("não repete a leitura antes do intervalo e guarda o último valor quando falha", async () => {
	let n = 0, falhar = false;
	const a = ligar({ id: "claude", nome: "Claude", intervalo: 0, aviso: "falhou", achar: () => process.execPath, ler: async () => { n++; if (falhar) throw new Error("x"); return b.lerClaude(claude([SESSAO]), "Pro"); } });
	await a.pedir("abrir"); await espera();
	await a.pedir("botao"); await espera();
	assert.equal(n, 1);
	falhar = true; await a.pedir("abrir"); await espera();
	const r = await a.pedir("botao");
	assert.equal(n, 2); assert.equal(r.fontes[0].aviso, "falhou"); assert.equal(r.fontes[0].grupos[0].limites[0].usado, 5);
	a.fim();
});
test("depois de gastar limite uma vez, não tenta de novo com a mesma versão", async () => {
	let n = 0;
	const a = ligar({ id: "claude", nome: "Claude", intervalo: 0, aviso: "", achar: () => process.execPath, ler: async () => { n++; throw Object.assign(new Error("x"), { chamouModelo: true }); } });
	for (let i = 0; i < 4; i++) { await a.pedir("abrir"); await espera(); }
	assert.equal(n, 1); assert.match((await a.pedir("abrir")).fontes[0].aviso, /pausada/);
	a.fim();
});
test("programa ausente não aparece", async () => {
	const a = ligar({ id: "claude", nome: "Claude", intervalo: 0, aviso: "", achar: () => null, ler: async () => [] });
	assert.equal((await a.pedir("abrir")).fontes.length, 0); a.fim();
});
test("conta desconectada some da lista", async () => {
	const a = ligar({ id: "claude", nome: "Claude", intervalo: 0, aviso: "", achar: () => process.execPath, ler: async () => { throw Object.assign(new Error("x"), { desconectado: true }); } });
	await a.pedir("abrir"); await espera();
	assert.equal((await a.pedir("botao")).fontes.length, 0); a.fim();
});

const H = 3600e3, D = 24 * H, T = new Date(2027, 0, 5, 12).getTime();
test("ritmo: cedo, com folga, estourando e acabado", () => {
	assert.equal(b.ritmo(10, T - 10 * 60e3, T + 5 * H - 10 * 60e3, T).estado, "cedo");
	const f = b.ritmo(20, T - 2 * D, T + 5 * D, T);
	assert.equal(f.estado, "folga"); assert.equal(Math.round(f.projecao), 70); assert.equal(Math.round(f.livre), 16);
	const e = b.ritmo(60, T - 2 * H, T + 3 * H, T);
	assert.equal(e.estado, "estoura"); assert.equal(Math.round((e.acabaEm - T) / 60e3), 80);
	assert.equal(b.ritmo(100, T - H, T + 4 * H, T).estado, "acabou");
});
test("registro junta leituras repetidas e descarta as antigas", () => {
	const r = new Date(T + D).toISOString(), a = [[T - 40 * D, 1, 0]];
	for (const [t, u] of [[T, 5], [T + 1, 5], [T + 2, 5], [T + 3, 6]]) b.registrar(a, u, r, t);
	assert.deepEqual(a.map((x) => [x[0] - T, x[1]]), [[0, 5], [2, 5], [3, 6]]);
});
test("uso por dia soma subidas e entende a renovação da semana", () => {
	const r1 = T, r2 = T + 7 * D;
	const dias = b.usoPorDia([[T - 2 * D, 50, r1], [T - 2 * D + H, 60, r1], [T - D, 75, r1], [T + H, 4, r2]], T + 2 * H, 4);
	assert.deepEqual(dias.map((d) => d.usado), [null, 10, 15, 4]);
	assert.deepEqual(b.usoPorDia([], T), []);
});
test("aulas: só o grupo certo e só o período", () => {
	const turno = (model, at, n) => ({ model, at: new Date(at).toISOString(), steps: [{ inputTokens: n, outputTokens: undefined, cacheReadTokens: 999 }] });
	const r = b.aulasQueMaisGastaram([{ id: "a", title: "A", turns: [turno("antigravity:gemini-4", T, 300), turno("claude-code:opus", T, 900)] }, { id: "b", title: "B", turns: [turno("antigravity:gemini-4", T, 100), turno("antigravity:gemini-4", T - 9 * D, 500)] }, null], "antigravity:gemini", T - 7 * D);
	assert.deepEqual(r.linhas.map((l) => [l.id, l.parte, l.respostas]), [["a", 75, 1], ["b", 25, 1]]);
});

test("frase da previsão", () => {
	const t = new Date(2027, 0, 5, 12).getTime(), j = (janela, ritmo, usado = 20) => m.frase({ janela, usado, ritmo }, t);
	assert.equal(j("semana", { estado: "folga", projecao: 70.2, livre: 16 }).texto, "Nesse ritmo, chega a 70% quando renovar. Cabem até 16% por dia.");
	assert.deepEqual(j("5h", { estado: "estoura", acabaEm: t + 80 * 60e3, livre: null }), { alerta: true, texto: "Nesse ritmo, acaba às 13:20, antes de renovar." });
	assert.match(j("semana", { estado: "estoura", acabaEm: t + 30 * 3600e3, livre: null }).texto, /acaba quarta-feira, às 18:00, antes/);
	assert.equal(j("5h", { estado: "cedo", livre: 120 }).texto, "Ainda é cedo para prever.");
	assert.equal(j("semana", { estado: "acabou", livre: null }).alerta, true);
});
