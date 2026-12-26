// JOCA: REG — o registo de tudo o que o JOCA e as rotinas fazem. `registar` é a única porta de
// escrita: limpa segredos, põe a entrada numa fila e volta logo; um escritor em fundo grava em
// lotes no JSONL do dia (UTC), sob o cadeado do módulo. Teto de 10 MB por dia; 90 dias.
import {
  JOCA_LOG_RETENTION_DAYS,
  type JocaLogEntry,
  JocaLogEntry as JocaLogEntrySchema,
  type JocaLogOrigin,
  JocaRegError,
} from "@t3tools/contracts";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import type * as Path from "effect/Path";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import type * as ServerConfig from "../../../../config.ts";
import { limparParaRegisto } from "../segredos.ts";
import { JocaRegisto } from "../tipos.ts";
import {
  acrescentar,
  apagarDia,
  cadeadoDoReg,
  diaDe,
  ficheirosAApagar,
  lerDia,
  listarDias,
  tamanhoDoDia,
} from "./ficheiros.ts";

const JOCA_REG_MAX_BYTES_POR_DIA = 10 * 1024 * 1024;
const NA_MEMORIA = 200;
const DIAS_AO_ARRANCAR = 7;
const NA_FILA = 10_000;
const SEMPRE: ReadonlySet<JocaLogEntry["kind"]> = new Set(["rule", "limit", "payment", "stop"]);

type Precisa = FileSystem.FileSystem | Path.Path | ServerConfig.ServerConfig;

const limpo = (texto: string, maximo: number) => limparParaRegisto(texto).slice(0, maximo);

const limparOrigem = (origem: JocaLogOrigin): JocaLogOrigin => {
  switch (origem.type) {
    case "chat":
      return {
        ...origem,
        title: limpo(origem.title, 120),
        ...(origem.request === undefined ? {} : { request: limpo(origem.request, 120) }),
      };
    case "routine":
      return { ...origem, name: limpo(origem.name, 80) };
    default:
      return origem;
  }
};

/** Everything a person or a page could have typed is scrubbed before it reaches the queue. */
const limparEntrada = (entrada: JocaLogEntry): JocaLogEntry => ({
  ...entrada,
  origin: limparOrigem(entrada.origin),
  action: limpo(entrada.action, 200),
  ...(entrada.detail === undefined ? {} : { detail: limpo(entrada.detail, 300) }),
});

const paraLinha = Schema.encodeUnknownOption(Schema.fromJsonString(JocaLogEntrySchema));

const maisRecentesPrimeiro = (a: JocaLogEntry, b: JocaLogEntry) => b.at.localeCompare(a.at);

const make = Effect.gen(function* () {
  const contexto = yield* Effect.context<Precisa>();
  const comContexto = <A, E>(effect: Effect.Effect<A, E, Precisa>) =>
    Effect.provideContext(effect, contexto);
  const random = yield* SecureRandom.SecureRandom;
  const fila = yield* Queue.dropping<JocaLogEntry>(NA_FILA);
  const ouvintes = new Set<() => void>();
  const memoria: Array<JocaLogEntry> = [];
  const tamanhos = new Map<string, number>();
  const cheios = new Set<string>();

  const lerDiaComCadeado = (dia: string) => cadeadoDoReg.withPermits(1)(comContexto(lerDia(dia)));

  // Runs before the first write, so files read here never hold this process's entries.
  const carregar = yield* Effect.cached(
    Effect.gen(function* () {
      const dias = (yield* comContexto(listarDias)).slice(-DIAS_AO_ARRANCAR).toReversed();
      const lidas: Array<JocaLogEntry> = [];
      for (const dia of dias) {
        lidas.push(...(yield* lerDiaComCadeado(dia)));
        if (lidas.length >= NA_MEMORIA) break;
      }
      memoria.push(...lidas.toSorted(maisRecentesPrimeiro).slice(0, NA_MEMORIA).toReversed());
    }).pipe(
      Effect.catchCause((cause) =>
        Effect.logWarning("JOCA could not load its recent log", { cause }),
      ),
    ),
  );

  const registar: JocaRegisto["Service"]["registar"] = Effect.fn("JocaRegisto.registar")(
    function* (entrada) {
      const at = entrada.at ?? DateTime.formatIso(yield* DateTime.now);
      const id = yield* random.uuidV4();
      if (!Queue.offerUnsafe(fila, limparEntrada({ ...entrada, id, at }))) {
        yield* Effect.logWarning("JOCA log queue is full; dropping an entry", {
          kind: entrada.kind,
        });
      }
    },
    Effect.catchCause((cause) => Effect.logWarning("JOCA could not log an entry", { cause })),
  );

  const gravarDia = Effect.fn("JocaRegisto.gravarDia")(function* (
    dia: string,
    entradas: ReadonlyArray<JocaLogEntry>,
  ) {
    let tamanho = tamanhos.get(dia) ?? (yield* tamanhoDoDia(dia));
    const linhas: Array<string> = [];
    const gravadas: Array<JocaLogEntry> = [];
    const juntar = (entrada: JocaLogEntry, linha: string) => {
      linhas.push(linha);
      gravadas.push(entrada);
      tamanho += Buffer.byteLength(linha, "utf8") + 1;
    };
    for (const entrada of entradas) {
      const linha = paraLinha(entrada);
      if (Option.isNone(linha)) {
        yield* Effect.logWarning("JOCA skipped a log entry that does not fit the schema", {
          kind: entrada.kind,
        });
        continue;
      }
      if (tamanho + Buffer.byteLength(linha.value, "utf8") + 1 > JOCA_REG_MAX_BYTES_POR_DIA) {
        if (!cheios.has(dia)) {
          cheios.add(dia);
          yield* Effect.logWarning(
            "JOCA log is full for today; keeping only rules, limits, payments and stops",
            { dia },
          );
          const aviso: JocaLogEntry = {
            id: yield* random.uuidV4(),
            at: entrada.at,
            origin: { type: "system" },
            kind: "notice",
            action: "registo cheio hoje",
            actionKind: null,
            result: "skipped",
          };
          const linhaDoAviso = paraLinha(aviso);
          if (Option.isSome(linhaDoAviso)) juntar(aviso, linhaDoAviso.value);
        }
        if (!SEMPRE.has(entrada.kind)) continue;
      }
      juntar(entrada, linha.value);
    }
    yield* acrescentar(dia, linhas);
    tamanhos.set(dia, tamanho);
    return gravadas;
  });

  const gravarLote = Effect.fn("JocaRegisto.gravarLote")(function* (
    lote: ReadonlyArray<JocaLogEntry>,
  ) {
    const porDia = new Map<string, Array<JocaLogEntry>>();
    for (const entrada of lote) {
      const dia = diaDe(entrada.at);
      const doDia = porDia.get(dia) ?? [];
      doDia.push(entrada);
      porDia.set(dia, doDia);
    }
    const gravadas: Array<JocaLogEntry> = [];
    for (const [dia, entradas] of porDia) {
      gravadas.push(...(yield* comContexto(gravarDia(dia, entradas))));
    }
    return gravadas;
  }, cadeadoDoReg.withPermits(1));

  yield* Queue.takeAll(fila).pipe(
    Effect.flatMap((lote) =>
      carregar.pipe(
        Effect.andThen(gravarLote(lote)),
        Effect.tap((gravadas) =>
          Effect.sync(() => {
            if (gravadas.length === 0) return;
            memoria.push(...gravadas);
            if (memoria.length > NA_MEMORIA) memoria.splice(0, memoria.length - NA_MEMORIA);
            for (const ouvinte of ouvintes) ouvinte();
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("JOCA could not write its log", { entries: lote.length, cause }),
        ),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  const recentes: JocaRegisto["Service"]["recentes"] = (limite) =>
    carregar.pipe(
      Effect.map(() => memoria.toSorted(maisRecentesPrimeiro).slice(0, Math.max(0, limite))),
    );

  const historico: JocaRegisto["Service"]["historico"] = Effect.fn("JocaRegisto.historico")(
    function* (input) {
      if (Number.isNaN(Date.parse(input.before))) {
        return yield* new JocaRegError({ reason: "invalid", detail: "`before` is not a date." });
      }
      const ultimoDia = diaDe(input.before);
      const dias = (yield* comContexto(listarDias)).filter((dia) => dia <= ultimoDia).toReversed();
      const juntas: Array<JocaLogEntry> = [];
      for (const dia of dias) {
        const doDia = (yield* lerDiaComCadeado(dia)).filter(
          (entrada) =>
            entrada.at < input.before &&
            (input.assistantId === undefined || entrada.assistantId === input.assistantId),
        );
        juntas.push(...doDia.toSorted(maisRecentesPrimeiro));
        if (juntas.length > input.limit) break;
      }
      return { entries: juntas.slice(0, input.limit), hasMore: juntas.length > input.limit };
    },
  );

  const desde: JocaRegisto["Service"]["desde"] = Effect.fn("JocaRegisto.desde")(function* (diaUtc) {
    const dias = (yield* comContexto(listarDias)).filter((dia) => dia >= diaUtc);
    const todas: Array<JocaLogEntry> = [];
    for (const dia of dias) todas.push(...(yield* lerDiaComCadeado(dia)));
    return todas as ReadonlyArray<JocaLogEntry>;
  });

  const mudancas: JocaRegisto["Service"]["mudancas"] = Stream.callback<void>(
    (caixa) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const ouvinte = () => {
            Queue.offerUnsafe(caixa, undefined);
          };
          ouvintes.add(ouvinte);
          return ouvinte;
        }),
        (ouvinte) => Effect.sync(() => ouvintes.delete(ouvinte)),
      ),
    { bufferSize: 1, strategy: "sliding" },
  );

  const podar: JocaRegisto["Service"]["podar"] = Effect.gen(function* () {
    const hoje = DateTime.formatIso(yield* DateTime.now).slice(0, 10);
    const nomes = (yield* comContexto(listarDias)).map((dia) => `${dia}.jsonl`);
    for (const nome of ficheirosAApagar(nomes, hoje, JOCA_LOG_RETENTION_DAYS)) {
      const dia = nome.slice(0, 10);
      yield* cadeadoDoReg.withPermits(1)(comContexto(apagarDia(dia)));
      tamanhos.delete(dia);
      cheios.delete(dia);
    }
  }).pipe(
    Effect.catchCause((cause) => Effect.logWarning("JOCA could not prune its log", { cause })),
  );

  return JocaRegisto.of({ registar, recentes, historico, desde, mudancas, podar });
});

export const layer = Layer.effect(JocaRegisto, make);
