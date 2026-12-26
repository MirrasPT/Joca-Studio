// Joca Studio — as palavras-passe a mudar depois de se retirar o acesso a uma máquina onde o cofre viveu. Guarda só
// o nome e o site, nunca o valor. A lista fica em `trocas.bin` até a pessoa a acabar, e o que já marcou
// não volta a entrar enquanto não mudar no cofre.
import {
  EnvironmentId,
  JocaVaultChange,
  type JocaVaultError,
  type JocaVaultItemsList,
  type PeerLinkError,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import { ficheiroFechado } from "./armazem.ts";
import { resumoDoCartao } from "./cartoes.ts";
import type { CofreGuardado, EntradaLogin } from "./tipos.ts";

const Entrada = Schema.Struct({
  id: Schema.String,
  kind: JocaVaultChange.fields.kind,
  name: Schema.String,
  site: Schema.String,
  /** When it last changed in the vault. */
  mudadaEm: Schema.Number,
});
type Entrada = typeof Entrada.Type;

const Lista = Schema.Struct({
  versao: Schema.Literal(1),
  /** Machines the vault lives or lived on, while they are linked: once one is not, it lost access. */
  ligadas: Schema.Array(Schema.Struct({ maquina: EnvironmentId, nome: Schema.String })),
  /** What the vault had on the machine that keeps it now, for when it can no longer be asked. */
  la: Schema.NullOr(Schema.Struct({ maquina: EnvironmentId, entradas: Schema.Array(Entrada) })),
  trocas: Schema.Array(
    Schema.Struct({
      ...Entrada.fields,
      maquina: EnvironmentId,
      nomeDaMaquina: Schema.String,
      feita: Schema.Boolean,
      porNome: Schema.optionalKey(Schema.Boolean),
    }),
  ),
});
type Lista = typeof Lista.Type;
const VAZIA: Lista = { versao: 1, ligadas: [], la: null, trocas: [] };
const ficheiro = ficheiroFechado("trocas.bin", Lista);

/** Personal details are not something to change, so they stay out. */
export const entradasDe = (cofre: {
  readonly logins: ReadonlyArray<Pick<EntradaLogin, "id" | "origin" | "username" | "updatedAt">>;
  readonly itens: JocaVaultItemsList["items"] | NonNullable<CofreGuardado["itens"]>;
  readonly cartoes: CofreGuardado["cartoes"];
}): ReadonlyArray<Entrada> => [
  ...cofre.logins.map(({ id, origin, updatedAt, username }) => ({
    id,
    kind: "login" as const,
    name: username,
    site: origin,
    mudadaEm: updatedAt,
  })),
  ...cofre.itens.flatMap(({ id, kind, label, sites, updatedAt }) =>
    kind === "personal"
      ? []
      : [{ id, kind, name: label, site: sites.join(", "), mudadaEm: Date.parse(updatedAt) }],
  ),
  ...cofre.cartoes.map((cartao) => ({
    id: cartao.id,
    kind: "card" as const,
    name: resumoDoCartao(cartao),
    site: "",
    mudadaEm: Date.parse(cartao.updatedAt),
  })),
];

const idDa = (troca: Lista["trocas"][number]) => `${troca.maquina}:${troca.id}:${troca.mudadaEm}`;

/** What the list needs from the vault. */
interface CofreDasTrocas<R> {
  readonly pasta: string;
  readonly chave: () => Uint8Array | undefined;
  readonly host: () => EnvironmentId | null;
  readonly cofre: () => CofreGuardado | null;
  /** What the machine that keeps the vault says is in it. Null: it did not answer. */
  readonly perguntar: Effect.Effect<ReadonlyArray<Entrada> | null>;
  readonly nomeDe: (maquina: EnvironmentId) => Effect.Effect<string>;
  readonly ligacao: (
    maquina: EnvironmentId,
  ) => Effect.Effect<Option.Option<unknown>, PeerLinkError>;
  /** `quantas` is null when nobody can say what the vault had there. */
  readonly avisar: (
    maquina: EnvironmentId,
    nome: string,
    quantas: number | null,
  ) => Effect.Effect<void>;
  readonly acabou: (maquina: EnvironmentId) => Effect.Effect<void>;
  readonly comContexto: <A, E>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E>;
}

type Precisa = Effect.Services<ReturnType<typeof ficheiro.ler>>;

export const fazerTrocas = (casa: CofreDasTrocas<Precisa>) => {
  const cadeado = Semaphore.makeUnsafe(1);
  const ler = Effect.suspend(() => casa.comContexto(ficheiro.ler(casa.pasta, casa.chave()))).pipe(
    Effect.map((lista) => lista ?? VAZIA),
  );
  const gravar = (lista: Lista) =>
    Effect.suspend(() => casa.comContexto(ficheiro.gravar(casa.pasta, casa.chave(), lista)));

  /** Undefined: the vault never lived on that machine, as far as this one knows. */
  const oQueLaEsteve = Effect.fn("JocaCofre.oQueLaEsteve")(function* (
    lista: Lista,
    maquina: EnvironmentId,
  ) {
    if (casa.host() === maquina) {
      const agora = yield* casa.perguntar;
      return agora ?? (lista.la?.maquina === maquina ? lista.la.entradas : null);
    }
    const cofre = casa.cofre();
    const morada = cofre?.moradas?.find((antiga) => antiga.maquina === maquina);
    if (cofre === null || morada === undefined) return undefined;
    // What changed after the vault left was never there.
    return entradasDe({ ...cofre, itens: cofre.itens ?? [] }).filter(
      ({ mudadaEm }) => mudadaEm <= Date.parse(morada.ate),
    );
  });

  const juntar = Effect.fn("JocaCofre.juntarTrocas")(function* (
    lista: Lista,
    maquina: EnvironmentId,
    nomeDaMaquina: string,
    porNome?: true,
  ) {
    const entradas = yield* oQueLaEsteve(lista, maquina);
    if (entradas === undefined) return lista;
    const conhecidas = new Set(lista.trocas.map(idDa));
    const novas = (entradas ?? [])
      .map((entrada) => ({
        ...entrada,
        maquina,
        nomeDaMaquina,
        feita: false,
        ...(porNome ? { porNome } : {}),
      }))
      .filter((troca) => !conhecidas.has(idDa(troca)));
    const nova = { ...lista, trocas: [...lista.trocas, ...novas] };
    if (novas.length > 0) yield* gravar(nova);
    if (novas.length > 0 || entradas === null) {
      yield* casa.avisar(maquina, nomeDaMaquina, entradas === null ? null : novas.length);
    }
    return nova;
  });

  const candidatas = () => {
    const host = casa.host();
    return host === null
      ? (casa.cofre()?.moradas ?? []).map(({ maquina, nome }) => ({ maquina, nome }))
      : [{ maquina: host, nome: null }];
  };

  /** Notices the links that were removed, whoever removed them and wherever. */
  const varrer = Effect.gen(function* () {
    let lista = yield* ler;
    const ligadas: Array<Lista["ligadas"][number]> = [];
    for (const { maquina, nome } of candidatas()) {
      const antes = lista.ligadas.find((ligada) => ligada.maquina === maquina);
      if (Option.isSome(yield* casa.ligacao(maquina))) {
        ligadas.push({ maquina, nome: yield* casa.nomeDe(maquina) });
      } else if (antes !== undefined) {
        lista = yield* juntar(lista, maquina, nome ?? antes.nome);
      }
    }
    if (!Equal.equals(ligadas, lista.ligadas)) {
      yield* gravar({ ...lista, ligadas });
    }
  }).pipe(cadeado.withPermits(1));

  /** A device that lost its way in here, by the name it has in the list of devices. */
  const semAcesso = Effect.fn("JocaCofre.trocasSemAcesso")(function* (
    nomes: ReadonlyArray<string>,
  ) {
    const tirados = new Set(nomes.map((nome) => nome.trim().toLowerCase()));
    let lista = yield* ler;
    for (const { maquina, nome } of candidatas()) {
      const atual = yield* casa.nomeDe(maquina);
      if (![atual, nome].some((um) => um !== null && tirados.has(um.trim().toLowerCase())))
        continue;
      lista = yield* juntar(lista, maquina, nome ?? atual, true);
    }
  }, cadeado.withPermits(1));

  /** While it answers, keeps the names of what is on the vault's machine. */
  const lembrar = Effect.gen(function* () {
    const maquina = casa.host();
    const entradas = maquina === null ? null : yield* casa.perguntar;
    if (maquina === null || entradas === null) return;
    yield* Effect.gen(function* () {
      const lista = yield* ler;
      const la = { maquina, entradas };
      if (!Equal.equals(la, lista.la)) yield* gravar({ ...lista, la });
    }).pipe(cadeado.withPermits(1));
  });

  /** Whole while something is still to do, so a wrong «changed» can be undone. */
  const porFazer: Effect.Effect<ReadonlyArray<JocaVaultChange>, JocaVaultError> = ler.pipe(
    Effect.map(({ trocas }) => {
      const abertas = new Set(trocas.flatMap((t) => (t.feita ? [] : [t.maquina])));
      return trocas
        .filter((troca) => abertas.has(troca.maquina))
        .map((troca) => ({
          id: idDa(troca),
          kind: troca.kind,
          name: troca.name,
          site: troca.site,
          machine: troca.nomeDaMaquina,
          done: troca.feita,
          ...(troca.porNome ? { byName: true } : {}),
        }));
    }),
  );

  const marcar = Effect.fn("JocaCofre.marcarTroca")(function* (id: string, feita: boolean) {
    const lista = yield* ler;
    const alvo = lista.trocas.find((troca) => idDa(troca) === id);
    if (alvo === undefined) return false;
    const trocas = lista.trocas.map((troca) => (troca === alvo ? { ...troca, feita } : troca));
    yield* gravar({ ...lista, trocas });
    if (trocas.every((troca) => troca.maquina !== alvo.maquina || troca.feita)) {
      yield* casa.acabou(alvo.maquina);
    }
    return true;
  }, cadeado.withPermits(1));

  /** The name a machine had while it was linked: the list keeps it after the link is gone. */
  const nomeGuardado = (maquina: EnvironmentId) =>
    ler.pipe(
      Effect.map(({ trocas }) => trocas.find((troca) => troca.maquina === maquina)?.nomeDaMaquina),
    );

  return { varrer, semAcesso, lembrar, porFazer, marcar, nomeGuardado };
};
