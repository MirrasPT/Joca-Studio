// Só para o ensaio: liga-se à cópia aberta pelo porto de depuração e procura, descarrega e instala pela
// mesma ponte que o botão da interface usa. Uso: atualizar.mjs <versão> <porto> <pasta do ensaio>
import * as NodeModule from "node:module";

const [versao, porto, pasta] = process.argv.slice(2);
// O Playwright é dependência da web: resolve-se a partir dela.
const require = NodeModule.createRequire(
  new URL("../../../apps/web/package.json", import.meta.url),
);
const { chromium } = require("playwright");

const browser = await chromium.connectOverCDP(`http://127.0.0.1:${porto}`);
const page = browser
  .contexts()
  .flatMap((contexto) => contexto.pages())
  .find((p) => p.url().startsWith("t3code://app"));
if (!page) throw new Error("Não encontro a janela da cópia de ensaio.");

const estado = () => page.evaluate(() => window.desktopBridge.getUpdateState());
const resumo = (s) =>
  `${s.status} atual=${s.currentVersion} disponível=${s.availableVersion} ${s.message ?? ""}`;
async function esperar(estados) {
  for (let segundos = 0; segundos < 300; segundos += 1) {
    const s = await estado();
    if (estados.includes(s.status)) return s;
    await page.waitForTimeout(1000);
  }
  throw new Error(`parado em ${resumo(await estado())}`);
}

try {
  console.log("antes:", resumo(await estado()));
  await page.evaluate(() => window.desktopBridge.checkForUpdate());
  let s = await esperar(["available", "downloading", "downloaded", "up-to-date", "error"]);
  console.log("procura:", resumo(s));
  if (s.status === "available") await page.evaluate(() => window.desktopBridge.downloadUpdate());
  if (s.status !== "up-to-date" && s.status !== "error") {
    s = await esperar(["downloaded", "error", "available"]);
    console.log("descarga:", resumo(s));
  }
  if (s.status === "downloaded") {
    await page.screenshot({ path: `${pasta}/antes-de-instalar-${versao}.png` });
    // A app fecha a meio do pedido: é o esperado.
    await page.evaluate((v) => window.desktopBridge.installUpdate(v), versao).catch(() => {});
    console.log("instalação pedida; vê <casa>/.joca-studio-copias/ultima-atualizacao.log");
  }
} finally {
  await browser.close();
}
