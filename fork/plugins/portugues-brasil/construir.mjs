// Gera dist/ a partir de src/. Uso: node construir.mjs [ui.json srv.json]
import fs from "node:fs"; import path from "node:path"; import { fileURLToPath } from "node:url";
const base = path.dirname(fileURLToPath(import.meta.url)); const p = (...a) => path.join(base, ...a);
const dic = {}, avisos = [];
for (const f of fs.readdirSync(p("src/dicionario")).filter((f) => f.endsWith(".txt")).sort()) {
	fs.readFileSync(p("src/dicionario", f), "utf8").split(/\r?\n/).forEach((l, i) => {
		if (!l.trim() || l.startsWith("#")) return;
		const k = l.indexOf(" => ");
		if (k < 0) throw new Error(`${f}:${i + 1} sem " => ": ${l}`);
		const en = l.slice(0, k).replace(/\s+/g, " ").trim(), pt = l.slice(k + 4).trim();
		const m = (s) => [...s.matchAll(/\{(\d+)[#!]?\}/g)].map((x) => x[1]).sort().join();
		if (m(en) !== m(pt)) throw new Error(`${f}:${i + 1} marcadores diferentes: ${l}`);
		if (dic[en] && dic[en] !== pt) avisos.push(`${f}:${i + 1} "${en}": "${dic[en]}" x "${pt}"`);
		dic[en] = pt;
	});
}
const sem = fs.existsSync(p("src/sem-traducao.txt")) ? fs.readFileSync(p("src/sem-traducao.txt"), "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#")) : [];
const tirar = (s) => s.replace(/^import .*$/gm, "").replace(/^export (?=function|const|async)/gm, "");
const js = `// Gerado por construir.mjs. Edite src/, nao este arquivo.\nconst DICIONARIO = ${JSON.stringify(dic, null, 1)};\nconst SEM_TRADUCAO = ${JSON.stringify(sem)};\n`
	+ tirar(fs.readFileSync(p("src/motor.mjs"), "utf8")) + tirar(fs.readFileSync(p("src/pagina.mjs"), "utf8"))
	+ fs.readFileSync(p("src/main.mjs"), "utf8").replace(/^import .*$/gm, "");
fs.mkdirSync(p("dist"), { recursive: true });
fs.writeFileSync(p("dist/main.js"), js);
fs.copyFileSync(p("src/backend.cjs"), p("dist/backend.cjs"));
fs.copyFileSync(p("manifest.json"), p("dist/manifest.json"));
fs.writeFileSync(p("testes/dicionario.json"), JSON.stringify(dic));
console.log(`${Object.keys(dic).length} traduções, ${sem.length} sem tradução`); avisos.forEach((a) => console.log("CONFLITO", a));
