// oxlint-disable effecttsgo/node-builtin-import -- Plain file moves before the server's runtime exists.
// Joca Studio — repor uma cópia: o cofre, as conversas e os assistentes entram os três ou nenhum.
//
// Enquanto a app corre só se prepara: tudo fica em `joca-copias/a-repor/`, já com a marca `pronta.json`, e
// nada do que está em uso muda. A troca faz-se no arranque, com este servidor já dono da pasta e antes de
// alguém abrir a base: primeiro os ficheiros, que podem voltar atrás, e a base por último, num só renomear.
// Um corte antes disso recomeça no arranque seguinte e uma falha põe de volta o que cá estava; depois disso
// a cópia já entrou e só falta arrumar.
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import { FICHEIROS_DO_COFRE } from "../cofre/armazem.ts";
import { JOCA_COFRE_DIR } from "../cofre/tipos.ts";
import {
  mesmoConteudo,
  MUDAR_CAMINHOS,
  type PastasDosAssistentes,
  prepararCaminhos,
  type Troca,
  trocasDosAssistentes,
} from "./assistentes.ts";
import {
  ANEXOS,
  BASE,
  correrWorker,
  existe,
  FILAS_RETIDAS,
  juntarAnexos,
  type PastasDasConversas,
} from "./conversas.ts";
import {
  A_LARGAR,
  A_PREPARAR,
  A_REPOR,
  ANTES_DA_REPOSICAO,
  GUARDADOS,
  pastaDasCopias,
  PRONTA,
  reposicaoEntrou,
  reposicaoPorAplicar,
  reposicaoPorEntrar,
} from "./pendente.ts";
import { ErroDeCopia, type ReposicaoPreparada } from "./seccoes.ts";

export type PastasDaReposicao = PastasDosAssistentes & PastasDasConversas;

/** Written with every file still waiting: from here on, one that no longer waits is one that came in. */
const COMECOU = "comecou.json";
/** Written right before the databases change places: from here on, no new one waiting means it is in. */
const A_TROCAR = "a-trocar.json";
/** What the mark becomes once everything is in and only the tidying is left. */
const FEITA = "feita.json";
const FALHOU = "falhou.json";
/** Left by the version before `a-repor` held all three parts: its restore had changed the vault at once. */
const DE_ANTES = { cofreMudado: "desfazer-no-arranque.json", assistentes: "a-repor-assistentes" };

const Marca = Schema.fromJsonString(
  Schema.Struct({
    id: Schema.String.check(Schema.isPattern(/^[\w-]+$/)),
    partes: Schema.Array(Schema.String),
  }),
);
type Marca = typeof Marca.Type;
const decodeMarca = Schema.decodeUnknownSync(Marca);
const encodeMarca = Schema.encodeSync(Marca);

const Falha = Schema.fromJsonString(
  Schema.Struct({
    /** Not every file went back; the folder that keeps the ones that did not. */
    guardadoEm: Schema.NullOr(Schema.String),
    /** The vault in use is already the copy's; the folder that keeps the one from before. */
    cofreEm: Schema.optionalKey(Schema.String),
    avisada: Schema.Boolean,
  }),
);
export type Falha = typeof Falha.Type;
const decodeFalha = Schema.decodeUnknownSync(Falha);
const encodeFalha = Schema.encodeSync(Falha);

const lerMarca = async (ficheiro: string): Promise<Marca | null> => {
  try {
    return decodeMarca(await NodeFSP.readFile(ficheiro, "utf8"));
  } catch {
    return null;
  }
};

const apagar = (caminho: string) => NodeFSP.rm(caminho, { recursive: true, force: true });
const ignorar = () => {};

/** Leaves the sections of a copy ready for the next start, in place of any that was waiting. */
export const prepararReposicao = async (
  pastas: PastasDaReposicao,
  preparadas: ReadonlyArray<{ readonly id: string; readonly preparada: ReposicaoPreparada }>,
  { agora, id }: { readonly agora: string; readonly id: string },
): Promise<void> => {
  const nova = NodePath.join(pastas.pasta, A_PREPARAR);
  await apagar(nova);
  const porArrumar = await lerMarca(NodePath.join(pastas.pasta, A_REPOR, FEITA));
  if (porArrumar !== null) await arrumar(pastas, porArrumar.id);
  try {
    await NodeFSP.mkdir(nova, { recursive: true, mode: 0o700 });
    for (const { id: parte, preparada } of preparadas) {
      await preparada.preparar(NodePath.join(nova, parte));
    }
    const partes = preparadas.map((parte) => parte.id);
    if (partes.includes("conversas")) {
      const base = NodePath.join(nova, "conversas", BASE);
      if (partes.includes("assistentes")) {
        await prepararCaminhos(pastas, {
          id,
          preparada: NodePath.join(nova, "assistentes"),
          base,
          mudanca: NodePath.join(nova, MUDAR_CAMINHOS),
        });
      }
      await correrWorker({
        acao: "segurar",
        ficheiro: base,
        agora,
        lista: NodePath.join(nova, FILAS_RETIDAS),
      });
    }
    await NodeFSP.writeFile(NodePath.join(nova, PRONTA), encodeMarca({ id, partes }), {
      flush: true,
    });
    await desistirDaReposicao(pastas.pasta);
    await NodeFSP.rename(nova, NodePath.join(pastas.pasta, A_REPOR));
    reposicaoPorEntrar(pastas.pasta);
  } catch (cause) {
    await apagar(nova).catch(ignorar);
    throw cause;
  }
  await esquecerFalha(pastas.pasta).catch(ignorar);
};

/** While the app runs nothing of a restore is in yet, so giving it up is dropping what waits. */
export const desistirDaReposicao = async (pasta: string): Promise<void> => {
  const aRepor = NodePath.join(pasta, A_REPOR);
  if (!(await existe(aRepor))) return;
  if (reposicaoPorAplicar(pasta) && (await existe(NodePath.join(aRepor, COMECOU)))) {
    throw new ErroDeCopia("conflito", "A start already began to put it in. Restart the app.");
  }
  const aLargar = NodePath.join(pasta, A_LARGAR);
  await apagar(aLargar);
  // One rename, so it is never half there.
  await NodeFSP.rename(aRepor, aLargar);
  await apagar(aLargar).catch(ignorar);
};

/** Set after a start that could not put the restored copy in place, until another is restored. */
export const lerFalha = async (pasta: string): Promise<Falha | null> => {
  const texto = await NodeFSP.readFile(NodePath.join(pasta, FALHOU), "utf8").catch(() => null);
  if (texto === null) return null;
  try {
    return decodeFalha(texto);
  } catch {
    return { guardadoEm: null, avisada: false };
  }
};

export const falhaAvisada = (pasta: string, falha: Falha) =>
  NodeFSP.writeFile(NodePath.join(pasta, FALHOU), encodeFalha({ ...falha, avisada: true }));

const esquecerFalha = async (pasta: string) => {
  await apagar(NodePath.join(pasta, FALHOU));
  await apagar(NodePath.join(pasta, DE_ANTES.cofreMudado));
};

/** Also across disks: the new name only appears with everything in it. */
const mover = async (de: string, para: string) => {
  await NodeFSP.mkdir(NodePath.dirname(para), { recursive: true, mode: 0o700 });
  await NodeFSP.rename(de, para).catch(async (cause: NodeJS.ErrnoException) => {
    if (cause.code !== "EXDEV") throw cause;
    const parcial = `${para}.parcial`;
    await NodeFSP.cp(de, parcial, { recursive: true, force: true });
    await NodeFSP.rename(parcial, para);
    await apagar(de);
  });
};

const pastasDe = ({ pasta, stateDir }: PastasDaReposicao, id: string) => {
  const aRepor = NodePath.join(pasta, A_REPOR);
  const guardada = NodePath.join(pasta, ANTES_DA_REPOSICAO);
  return {
    aRepor,
    nova: NodePath.join(aRepor, "conversas", BASE),
    baseGuardada: NodePath.join(guardada, `conversas-${id}.sqlite`),
    assistentesGuardados: NodePath.join(guardada, `assistentes-${id}`),
    cofre: NodePath.join(stateDir, JOCA_COFRE_DIR),
  };
};

/** Named after the restore, so a start that goes on where a cut one stopped finds what that one kept. */
const trocasDe = async (pastas: PastasDaReposicao, { id, partes }: Marca) => {
  const { aRepor, assistentesGuardados, cofre } = pastasDe(pastas, id);
  const doCofre = partes.includes("cofre")
    ? FICHEIROS_DO_COFRE.map((nome): Troca => ({
        vem: NodePath.join(aRepor, "cofre", nome),
        destino: NodePath.join(cofre, nome),
        guardado: NodePath.join(cofre, `${nome}.antes-da-reposicao-${id}`),
      }))
    : [];
  const dosAssistentes = partes.includes("assistentes")
    ? await trocasDosAssistentes(pastas, NodePath.join(aRepor, "assistentes"), assistentesGuardados)
    : { trocas: [], vazias: [] };
  return { trocas: [...doCofre, ...dosAssistentes.trocas], vazias: dosAssistentes.vazias };
};

const jaEntrou = async (pastas: PastasDaReposicao, { id, partes }: Marca) => {
  const { aRepor, nova } = pastasDe(pastas, id);
  return (
    (await existe(NodePath.join(aRepor, A_TROCAR))) &&
    (!partes.includes("conversas") || (!(await existe(nova)) && (await existe(pastas.dbPath))))
  );
};

/** Every step may be done already, by a start that was cut. */
const porNoLugar = async (pastas: PastasDaReposicao, marca: Marca): Promise<void> => {
  const { aRepor, baseGuardada, nova } = pastasDe(pastas, marca.id);
  const comConversas = marca.partes.includes("conversas");
  const { trocas, vazias } = await trocasDe(pastas, marca);
  if (comConversas && !(await existe(nova))) {
    throw new ErroDeCopia("estragada", "The restored database is missing.");
  }
  // It waited on the disk since it was checked: an empty or broken one never takes the place of ours.
  if (comConversas) await correrWorker({ acao: "verificar", ficheiro: nova });
  const comecou = NodePath.join(aRepor, COMECOU);
  if (!(await existe(comecou))) {
    for (const { vem } of trocas) {
      if (!(await existe(vem))) {
        throw new ErroDeCopia("estragada", "A file of the restore is missing.");
      }
    }
    await NodeFSP.writeFile(comecou, "{}", { flush: true });
  }
  // A yes given before the restore was for the chats of then.
  await apagar(NodePath.join(pastas.stateDir, "joca-reg", "pedidos.json"));
  for (const { destino, guardado, vem } of trocas) {
    if (!(await existe(vem))) continue;
    if (await existe(destino)) {
      if (await mesmoConteudo(vem, destino)) continue;
      // The first one kept is the one that was here.
      if (await existe(guardado)) await apagar(destino);
      else await mover(destino, guardado);
    }
    await mover(vem, destino);
  }
  for (const vazia of vazias) await NodeFSP.mkdir(vazia, { recursive: true, mode: 0o700 });
  if (!comConversas) {
    await NodeFSP.writeFile(NodePath.join(aRepor, A_TROCAR), "{}", { flush: true });
    return;
  }
  await juntarAnexos(NodePath.join(aRepor, "conversas", ANEXOS), pastas.attachmentsDir);
  const haBase = await existe(pastas.dbPath);
  // Kept already: a start took it out and could not go on, and one made since says nothing.
  const jaGuardada = await existe(baseGuardada);
  const atual = haBase ? await NodeFSP.realpath(pastas.dbPath) : null;
  if (atual !== null && !jaGuardada) await correrWorker({ acao: "herdar", atual, novo: nova });
  await NodeFSP.mkdir(NodePath.dirname(baseGuardada), { recursive: true, mode: 0o700 });
  await NodeFSP.writeFile(NodePath.join(aRepor, A_TROCAR), "{}", { flush: true });
  // What waited for the resume was for the chats that go out: it leaves with them, before the new
  // ones are in, and comes back if they do.
  const guardados = NodePath.join(pastas.pasta, GUARDADOS);
  if (await existe(guardados)) await NodeFSP.rename(guardados, NodePath.join(aRepor, GUARDADOS));
  if (atual !== null) {
    await NodeFSP.rename(atual, jaGuardada ? `${baseGuardada}.vazia` : baseGuardada);
  }
  for (const sufixo of ["-wal", "-shm"]) {
    await NodeFSP.rm(`${pastas.dbPath}${sufixo}`, { force: true });
  }
  await NodeFSP.rename(nova, pastas.dbPath);
};

/** The mark goes first, whatever happens to the rest: with it the app takes nothing new. */
const tirarMarca = async (aRepor: string, passaA?: string) => {
  const marca = NodePath.join(aRepor, PRONTA);
  if (passaA !== undefined) {
    const mudou = await NodeFSP.rename(marca, NodePath.join(aRepor, passaA)).then(
      () => true,
      () => false,
    );
    if (mudou) return;
  }
  await NodeFSP.rm(marca, { force: true }).catch(() =>
    NodeFSP.rename(aRepor, NodePath.join(NodePath.dirname(aRepor), A_LARGAR)),
  );
};

/** Everything is in. What fails here is tried again at the next start, and stops nobody. */
const arrumar = async (pastas: PastasDaReposicao, id: string): Promise<void> => {
  const { aRepor, cofre } = pastasDe(pastas, id);
  // Held by another program the mark stays, and the folder with it: the rest is tidied all the same.
  const presa = await tirarMarca(aRepor, FEITA).then(
    () => false,
    () => true,
  );
  await esquecerFalha(pastas.pasta);
  for (const nome of [FILAS_RETIDAS, MUDAR_CAMINHOS]) {
    const pronto = NodePath.join(aRepor, nome);
    if (await existe(pronto)) await NodeFSP.rename(pronto, NodePath.join(pastas.pasta, nome));
  }
  if (await existe(NodePath.join(aRepor, "cofre"))) {
    const [ficheiro, maquina] = FICHEIROS_DO_COFRE;
    const anterior = NodePath.join(cofre, `${ficheiro}.anterior`);
    const guardado = NodePath.join(cofre, `${ficheiro}.antes-da-reposicao-${id}`);
    // The reserve copy was all there was of the vault here.
    if ((await existe(anterior)) && !(await existe(guardado))) {
      await NodeFSP.rename(anterior, guardado);
    }
    await apagar(anterior);
    await apagar(NodePath.join(cofre, `${maquina}.antes-da-reposicao-${id}`));
    // Once: a later start would take what the vault keeps from now on.
    await apagar(NodePath.join(aRepor, "cofre"));
  }
  if (presa) throw new ErroDeCopia("falhou", "Another program holds the mark of the restore.");
  await apagar(aRepor);
};

/** Without a mark that reads, the last one kept: the names start with the time. */
const baseQueSaiu = async (pastas: PastasDaReposicao, marca: Marca | null) => {
  if (marca !== null) {
    const { baseGuardada } = pastasDe(pastas, marca.id);
    return (await existe(baseGuardada)) ? baseGuardada : null;
  }
  const guardada = NodePath.join(pastas.pasta, ANTES_DA_REPOSICAO);
  const nomes = await NodeFSP.readdir(guardada).catch(() => []);
  const ultima = nomes
    .filter((nome) => /^conversas-.*\.sqlite$/.test(nome))
    .toSorted()
    .at(-1);
  return ultima === undefined ? null : NodePath.join(guardada, ultima);
};

/**
 * Puts back what was here and lets the restore go. One file that cannot go back never stops the others.
 * False when the database in use is still out of its place: then the next start tries again.
 */
const desfazer = async (pastas: PastasDaReposicao, marca: Marca | null): Promise<boolean> => {
  const aRepor = NodePath.join(pastas.pasta, A_REPOR);
  const falhas: Array<unknown> = [];
  if (!(await existe(pastas.dbPath))) {
    const guardada = await baseQueSaiu(pastas, marca);
    const voltou =
      guardada === null ||
      (await NodeFSP.rename(guardada, pastas.dbPath).then(
        () => true,
        () => false,
      ));
    if (!voltou) return false;
  }
  const guardados = NodePath.join(aRepor, GUARDADOS);
  if (await existe(guardados)) {
    await NodeFSP.rename(guardados, NodePath.join(pastas.pasta, GUARDADOS)).catch(ignorar);
  }
  if (marca !== null && (await existe(NodePath.join(aRepor, COMECOU)))) {
    const { trocas } = await trocasDe(pastas, marca).catch(() =>
      trocasDe(pastas, { ...marca, partes: marca.partes.filter((parte) => parte === "cofre") }),
    );
    for (const { destino, guardado, vem } of trocas) {
      try {
        if (await existe(guardado)) {
          if ((await existe(destino)) && !(await existe(vem))) await mover(destino, vem);
          else await apagar(destino);
          await mover(guardado, destino);
        } else if (!(await existe(vem)) && (await existe(destino))) {
          // Not waiting any more: it is the one that came in.
          await mover(destino, vem);
        }
      } catch (cause) {
        falhas.push(cause);
      }
    }
  }
  const guardadoEm = falhas.length > 0 ? NodePath.join(pastas.pasta, ANTES_DA_REPOSICAO) : null;
  const cofreMudado = NodePath.join(pastas.pasta, DE_ANTES.cofreMudado);
  const falha = encodeFalha({
    guardadoEm,
    ...((await existe(cofreMudado))
      ? { cofreEm: NodePath.join(pastas.stateDir, JOCA_COFRE_DIR) }
      : {}),
    avisada: false,
  });
  const dizer = () =>
    NodeFSP.writeFile(NodePath.join(pastas.pasta, FALHOU), falha).then(
      () => true,
      () => false,
    );
  const dito = await dizer();
  await tirarMarca(aRepor);
  await apagar(aRepor).catch(ignorar);
  await apagar(NodePath.join(pastas.pasta, DE_ANTES.assistentes)).catch(ignorar);
  // A full disk only has room to say it once the restore is out.
  if (dito || (await dizer())) await apagar(cofreMudado).catch(ignorar);
  return true;
};

const traduzir = (cause: unknown) =>
  cause instanceof ErroDeCopia
    ? cause
    : new ErroDeCopia("falhou", cause instanceof Error ? cause.message : "The disk failed.");

export const aplicarReposicao = Effect.fn("JocaCopias.aplicarReposicao")(function* (
  pastas: PastasDaReposicao,
) {
  const aRepor = NodePath.join(pastas.pasta, A_REPOR);
  const arrumarOuDizer = (id: string) =>
    Effect.tryPromise({ try: () => arrumar(pastas, id), catch: traduzir }).pipe(
      Effect.catch((cause) =>
        Effect.logWarning("JOCA could not tidy up after a restore; the copy is in place", {
          cause,
        }),
      ),
    );
  const deAntes = yield* Effect.promise(() =>
    existe(NodePath.join(pastas.pasta, DE_ANTES.cofreMudado)).catch(() => false),
  );
  if (!reposicaoPorAplicar(pastas.pasta) && !deAntes) {
    const feita = yield* Effect.promise(() => lerMarca(NodePath.join(aRepor, FEITA)));
    if (feita !== null) yield* arrumarOuDizer(feita.id);
    else yield* Effect.promise(() => apagar(aRepor).catch(ignorar));
    return "nada" as const;
  }
  const marca = yield* Effect.promise(() => lerMarca(NodePath.join(aRepor, PRONTA)));
  const entrou = yield* Effect.tryPromise({
    try: async () => {
      if (marca === null) throw new ErroDeCopia("estragada", "The restore's mark does not read.");
      if (!(await jaEntrou(pastas, marca))) await porNoLugar(pastas, marca);
      return marca;
    },
    catch: traduzir,
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("JOCA could not put the restored copy in place; keeping what was here", {
        cause,
      }).pipe(Effect.as(null)),
    ),
  );
  if (entrou !== null) {
    reposicaoEntrou(pastas.pasta);
    yield* arrumarOuDizer(entrou.id);
    yield* Effect.logInfo("JOCA put the restored copy in place");
    return "reposta" as const;
  }
  if (!(yield* Effect.promise(() => desfazer(pastas, marca)))) {
    yield* Effect.logWarning("JOCA could not put the database back; the next start tries again");
  }
  return "falhou" as const;
});

export const aplicarReposicaoPendente = Effect.gen(function* () {
  const { attachmentsDir, baseDir, dbPath, stateDir } = yield* ServerConfig.ServerConfig;
  const plataforma = yield* HostProcess.Platform;
  yield* aplicarReposicao({
    attachmentsDir,
    baseDir,
    dbPath,
    stateDir,
    pasta: pastaDasCopias(stateDir),
    plataforma,
  });
}).pipe(
  // A failure never stops the server.
  Effect.catchCause((cause) =>
    Effect.logWarning("JOCA could not finish the pending restore", { cause }),
  ),
  Effect.withSpan("JocaCopias.aplicarReposicaoPendente"),
);
