// Só para o ensaio: faz de repositório de versões em 127.0.0.1, com a forma da API do GitHub.
// Uso: feed.cjs <pasta> <porta>. Cada versão é <pasta>/<x.y.z>/ com os ficheiros; a «latest» é a de
// <pasta>/latest.txt.
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");

const [raiz, porta] = process.argv.slice(2);
const base = `http://127.0.0.1:${porta}`;

function release(versao) {
  const pasta = path.join(raiz, versao);
  if (!/^\d+\.\d+\.\d+$/.test(versao) || !fs.existsSync(pasta)) return null;
  return {
    tag_name: `v${versao}`,
    body: `Versão de ensaio ${versao}.`,
    published_at: "2026-01-01T00:00:00Z",
    assets: fs.readdirSync(pasta).map((name) => ({
      name,
      browser_download_url: `${base}/files/${versao}/${name}`,
      size: fs.statSync(path.join(pasta, name)).size,
    })),
  };
}

http
  .createServer((pedido, resposta) => {
    const { pathname } = new URL(pedido.url, base);
    console.log(pedido.method, pathname);
    const ficheiro = /^\/files\/(\d+\.\d+\.\d+)\/([\w.-]+)$/.exec(pathname);
    if (ficheiro) {
      const caminho = path.join(raiz, ficheiro[1], ficheiro[2]);
      if (fs.existsSync(caminho)) {
        resposta.writeHead(200, { "content-length": fs.statSync(caminho).size });
        return fs.createReadStream(caminho).pipe(resposta);
      }
    }
    const tag = /^\/releases\/tags\/v(\d+\.\d+\.\d+)$/.exec(pathname);
    const corpo =
      pathname === "/releases/latest"
        ? release(fs.readFileSync(path.join(raiz, "latest.txt"), "utf8").trim())
        : tag && release(tag[1]);
    resposta.writeHead(corpo ? 200 : 404, { "content-type": "application/json" });
    resposta.end(JSON.stringify(corpo ?? { message: "Not Found" }));
  })
  .listen(Number(porta), "127.0.0.1", () => console.log(`feed em ${base}`));
