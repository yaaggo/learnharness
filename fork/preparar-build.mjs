// Ajustes que só valem no build do fork. Ficam fora dos arquivos do projeto
// original para nunca darem conflito ao juntar novidades.
//   node fork/preparar-build.mjs < releases-ja-publicadas.txt   (uma tag por linha)
import fs from "node:fs";

const REPOSITORIO = { dono: "yaaggo", nome: "learnharness" };
const pacote = fs.readFileSync("package.json", "utf8");
const [maior, menor, correcao] = JSON.parse(pacote).version.split(".").map(Number);
if (correcao >= 100) throw new Error("package.json já está preparado.");
// 0.9.3 vira 0.9.301, 0.9.302…: acima da oficial que serviu de base e abaixo da
// nossa versão feita sobre a 0.9.4. Plugins exigem três números simples.
const publicadas = new Set(process.stdin.isTTY ? [] : fs.readFileSync(0, "utf8").split(/\s+/));
let build = 1;
while (publicadas.has(`v${maior}.${menor}.${correcao * 100 + build}`)) build++;
if (build > 99) throw new Error("Acabaram os 99 números desta versão.");
const versao = `${maior}.${menor}.${correcao * 100 + build}`;
const trocar = (texto, de, para, arquivo) => {
	if (texto.split(de).length !== 2) throw new Error(`${arquivo} mudou: não encontrei exatamente um "${de}".`);
	return texto.replace(de, para);
};
fs.writeFileSync("package.json", trocar(trocar(pacote, `"version": "${maior}.${menor}.${correcao}"`, `"version": "${versao}"`, "package.json"),
	"https://github.com/amosblomqvist/learnharness", `https://github.com/${REPOSITORIO.dono}/${REPOSITORIO.nome}`, "package.json"));
// Sem isto o app instalado trocaria o fork pela versão oficial.
fs.writeFileSync("electron-builder.yml", trocar(fs.readFileSync("electron-builder.yml", "utf8"), "owner: amosblomqvist", `owner: ${REPOSITORIO.dono}`, "electron-builder.yml"));
console.log(versao);
