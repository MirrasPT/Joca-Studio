// JOCA: USO — resumo do registo local de uso, no terminal ou numa página HTML.
//   node apps/server/src/joca/uso/cli.ts [--dias 14] [--pasta <stateDir>] [--html <ficheiro>]
// A pasta por omissão é a da app instalada (~/.joca-studio/userdata).
// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- a plain Node script, run outside the server.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { htmlDoResumo, lerLinhas, resumirUso, textoDoResumo } from "./resumo.ts";

const argumento = (nome: string): string | undefined => {
  const i = process.argv.indexOf(nome);
  return i >= 0 ? process.argv[i + 1] : undefined;
};

const dias = Number(argumento("--dias") ?? "14");
const stateDir =
  argumento("--pasta") ?? NodePath.join(NodeOS.homedir(), ".joca-studio", "userdata");
const pasta = NodePath.join(stateDir, "joca-uso");
const ate = new Date();
const desde = new Date(
  ate.getTime() - (Number.isFinite(dias) && dias > 0 ? dias : 14) * 86_400_000,
);

const ficheiros = NodeFS.existsSync(pasta)
  ? NodeFS.readdirSync(pasta).filter(
      (nome) =>
        /^\d{4}-\d{2}\.jsonl$/.test(nome) && nome.slice(0, 7) >= desde.toISOString().slice(0, 7),
    )
  : [];
const linhas = ficheiros.flatMap((nome) =>
  lerLinhas(NodeFS.readFileSync(NodePath.join(pasta, nome), "utf8")),
);
const caminhoDasFerramentas = NodePath.join(pasta, "ferramentas.json");
const ferramentasConhecidas = NodeFS.existsSync(caminhoDasFerramentas)
  ? (JSON.parse(NodeFS.readFileSync(caminhoDasFerramentas, "utf8")) as string[])
  : [];

const resumo = resumirUso({
  linhas,
  desde: desde.toISOString(),
  ate: ate.toISOString(),
  ferramentasConhecidas,
});

const html = argumento("--html");
if (html === undefined) {
  process.stdout.write(textoDoResumo(resumo));
} else {
  NodeFS.writeFileSync(html, htmlDoResumo(resumo));
  process.stdout.write(`${NodePath.resolve(html)}\n`);
}
