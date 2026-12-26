// Só para o ensaio: troca no app.asar, sem mudar o tamanho, as chamadas que escrevem no sistema (dono
// das ligações t3code:// e item de arranque) por chamadas que só consultam. Falha se sobrar alguma.
const fs = require("node:fs");

const TROCAS = [
  ["app.setAsDefaultProtocolClient(", "app.isDefaultProtocolClient   ("],
  ["app.setLoginItemSettings(", "app.getLoginItemSettings("],
];

const ficheiro = process.argv[2];
const conteudo = fs.readFileSync(ficheiro);
let total = 0;
for (const [de, para] of TROCAS) {
  if (de.length !== para.length) throw new Error(`tamanhos diferentes: ${de}`);
  for (let i = conteudo.indexOf(de); i !== -1; i = conteudo.indexOf(de, i + de.length)) {
    conteudo.write(para, i, "latin1");
    total += 1;
  }
}
// `electronApp.` é o serviço da app, não o Electron: as chamadas dele acabam nas que já se trocaram.
for (const resto of [".setAsDefaultProtocolClient(", ".setLoginItemSettings("]) {
  for (let i = conteudo.indexOf(resto); i !== -1; i = conteudo.indexOf(resto, i + 1)) {
    if (conteudo.toString("latin1", i - "electronApp".length, i) === "electronApp") continue;
    throw new Error(`sobrou uma chamada: ${resto}`);
  }
}
if (total === 0) throw new Error("nada para trocar: confirma a app antes de a abrir");
fs.writeFileSync(ficheiro, conteudo);
console.log(`${total} chamadas neutralizadas`);
