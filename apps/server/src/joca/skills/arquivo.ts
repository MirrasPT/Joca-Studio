/** Takes the skills out of a ZIP without letting anything land outside their own folder. */
import { JocaSkillsError } from "@t3tools/contracts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- yauzl hands over Node streams
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- yauzl hands over Node streams
import * as NodePath from "node:path";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- yauzl hands over Node streams
import * as NodeStreamPromises from "node:stream/promises";
import * as Effect from "effect/Effect";
import type * as Yauzl from "yauzl";

import { openZipArchive } from "../../zipArchive.ts";
import { NOME_DE_SKILL } from "./analisar.ts";

export const MAXIMO_DE_FICHEIROS = 500;
export const MAXIMO_DE_BYTES = 20 * 1024 * 1024;
const MAXIMO_DE_ENTRADAS = 50_000;
const MAXIMO_DE_SKILLS = 30;

export const insegura = (detail: string) => new JocaSkillsError({ reason: "unsafe", detail });
export const grande = () =>
  new JocaSkillsError({
    reason: "too-big",
    detail: `This skill has more than ${MAXIMO_DE_FICHEIROS} files or 20 MB.`,
  });

const eAtalho = (entrada: Yauzl.Entry) =>
  ((entrada.externalFileAttributes >>> 16) & 0o170000) === 0o120000;

/** Every part is a plain name: no `..`, no drive, no root, nothing Windows reads another way. */
export function caminhoSeguro(nome: string): boolean {
  if (nome === "" || nome.includes("\\") || nome.includes("\0") || nome.includes(":")) return false;
  return nome
    .split("/")
    .every((parte) => parte !== "" && !/^\.+$/u.test(parte) && !/[. ]$/u.test(parte));
}

const eExecutavel = (entrada: Yauzl.Entry) =>
  ((entrada.externalFileAttributes >>> 16) & 0o111) !== 0;

/** Writes each skill in `destino/<name>`; `executaveis` are the paths the archive marks as programs. */
export const tirarSkillsDoZip = Effect.fn("tirarSkillsDoZip")(function* (input: {
  readonly zip: string;
  readonly destino: string;
  readonly pasta: string;
  /** For a skill at the root of the archive, which has no folder to be named by. */
  readonly nomeDaRaiz: string;
}) {
  const abrir = () =>
    openZipArchive(input.zip, () => insegura("The archive is broken or has unsafe paths."));
  const entradas = yield* Effect.scoped(
    Effect.gen(function* () {
      const arquivo = yield* abrir();
      if (arquivo.entryCount > MAXIMO_DE_ENTRADAS) return yield* grande();
      const lidas: Array<Yauzl.Entry> = [];
      for (let e = yield* arquivo.next; e !== null; e = yield* arquivo.next) lidas.push(e);
      return lidas;
    }),
  );
  const ficheiros = entradas.filter(({ fileName }) => !fileName.endsWith("/"));
  // GitHub puts the whole repository in one folder named after it.
  const topos = new Set(ficheiros.map(({ fileName }) => fileName.split("/")[0]));
  const embrulho =
    topos.size === 1 && ficheiros.every(({ fileName }) => fileName.includes("/"))
      ? `${[...topos][0]}/`
      : "";
  const base = `${embrulho}${input.pasta === "" ? "" : `${input.pasta}/`}`;
  const raizes = ficheiros
    .filter(({ fileName }) => fileName.startsWith(base) && /(?:^|\/)SKILL\.md$/u.test(fileName))
    .map(({ fileName }) => fileName.slice(0, -"SKILL.md".length));
  // A SKILL.md inside another skill is one of its files.
  const skills = raizes
    .filter((raiz) => !raizes.some((outra) => outra !== raiz && raiz.startsWith(outra)))
    .slice(0, MAXIMO_DE_SKILLS);
  if (skills.length === 0) {
    return yield* new JocaSkillsError({
      reason: "not-a-skill",
      detail: "There is no SKILL.md file there.",
    });
  }
  const destinoDe = new Map<string, string>();
  const nomes: Array<string> = [];
  const executaveis = new Set<string>();
  for (const raiz of skills) {
    const nome =
      raiz === embrulho || raiz === "" ? input.nomeDaRaiz : raiz.slice(0, -1).split("/").at(-1)!;
    if (!NOME_DE_SKILL.test(nome) || nomes.includes(nome)) continue;
    const dela = ficheiros.filter(({ fileName }) => fileName.startsWith(raiz));
    for (const entrada of dela) {
      const dentro = entrada.fileName.slice(raiz.length);
      if (!caminhoSeguro(dentro)) {
        return yield* insegura("This skill has files that would land outside its folder.");
      }
      if (eAtalho(entrada)) {
        return yield* insegura("This skill has shortcuts to other files.");
      }
      const caminho = NodePath.join(input.destino, nome, ...dentro.split("/"));
      destinoDe.set(entrada.fileName, caminho);
      if (eExecutavel(entrada)) executaveis.add(caminho);
    }
    if (
      dela.length > MAXIMO_DE_FICHEIROS ||
      dela.reduce((total, { uncompressedSize }) => total + uncompressedSize, 0) > MAXIMO_DE_BYTES
    ) {
      return yield* grande();
    }
    nomes.push(nome);
  }
  if (nomes.length === 0) return yield* insegura("This skill has a name that is not allowed.");
  yield* Effect.scoped(
    Effect.gen(function* () {
      const arquivo = yield* abrir();
      for (let e = yield* arquivo.next; e !== null; e = yield* arquivo.next) {
        const destino = destinoDe.get(e.fileName);
        if (destino === undefined) continue;
        yield* Effect.scoped(
          Effect.flatMap(arquivo.streamEntry(e), (leitura) =>
            Effect.tryPromise({
              try: async () => {
                await NodeFS.promises.mkdir(NodePath.dirname(destino), { recursive: true });
                // `wx`: two entries with the same name never write over each other.
                await NodeStreamPromises.pipeline(
                  leitura,
                  NodeFS.createWriteStream(destino, { flags: "wx" }),
                );
              },
              catch: () => insegura("The skill could not be taken out of the archive."),
            }),
          ),
        );
      }
    }),
  );
  return { nomes, executaveis };
});
