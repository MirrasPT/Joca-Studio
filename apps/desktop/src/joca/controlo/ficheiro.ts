// oxlint-disable effecttsgo/node-builtin-import -- O «Parar» grava na própria tecla, sem esperar por fibra nenhuma.
// O ficheiro das ordens do dono, que o servidor lê antes de cada ação.
import { JocaControlOwner } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { SEM_ORDENS } from "./controlo.ts";

const lerDono = Schema.decodeUnknownOption(Schema.fromJsonString(JocaControlOwner));

/** Sem ficheiro ninguém parou nada (instalação nova); sem o conseguir ler, fica parado. */
export const lerOrdens = (ficheiro: string): JocaControlOwner => {
  let texto: string;
  try {
    texto = NodeFS.readFileSync(ficheiro, "utf8");
  } catch (cause) {
    return (cause as NodeJS.ErrnoException).code === "ENOENT"
      ? SEM_ORDENS
      : { ...SEM_ORDENS, stopped: true };
  }
  return Option.getOrElse(lerDono(texto), () => ({ ...SEM_ORDENS, stopped: true }));
};

/** Ao lado e trocado de uma vez: o servidor nunca apanha o ficheiro a meio. */
export const gravarOrdens = (ficheiro: string, dono: JocaControlOwner): void => {
  NodeFS.mkdirSync(NodePath.dirname(ficheiro), { recursive: true });
  const aoLado = `${ficheiro}.novo`;
  NodeFS.writeFileSync(aoLado, JSON.stringify(dono));
  NodeFS.renameSync(aoLado, ficheiro);
};
