import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { assert, describe, it } from "vite-plus/test";

const SCRIPT = NodeURL.fileURLToPath(new URL("./neutralizar.cjs", import.meta.url));

const neutralizar = (conteudo) => {
  const pasta = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "neutralizar-"));
  try {
    const ficheiro = NodePath.join(pasta, "app.asar");
    NodeFS.writeFileSync(ficheiro, conteudo);
    const { status, stderr } = NodeChildProcess.spawnSync(process.execPath, [SCRIPT, ficheiro], {
      encoding: "utf8",
    });
    return { status, stderr, depois: NodeFS.readFileSync(ficheiro, "utf8") };
  } finally {
    NodeFS.rmSync(pasta, { recursive: true, force: true });
  }
};

describe("neutralizar", () => {
  it("troca as chamadas ao Electron e deixa as do serviço da app", () => {
    const servico = "yield* electronApp.setAsDefaultProtocolClient(scheme);\n";
    const { status, stderr, depois } = neutralizar(
      `${servico}Electron.app.setAsDefaultProtocolClient(scheme);\n`,
    );
    assert.equal(status, 0, stderr);
    assert.equal(depois, `${servico}Electron.app.isDefaultProtocolClient   (scheme);\n`);
  });

  it("falha se sobrar uma chamada feita por outro nome", () => {
    const { status, stderr } = neutralizar(
      "app.setLoginItemSettings({});\nx.setAsDefaultProtocolClient(scheme);\n",
    );
    assert.notEqual(status, 0);
    assert.include(stderr, "sobrou uma chamada: .setAsDefaultProtocolClient(");
  });
});
