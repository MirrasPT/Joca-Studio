import { type JocaDatabaseCopy } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import { COPIES_FOLDER } from "../../persistence/copyBeforeUpdate.ts";
import { publicarAviso } from "./avisar.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";

const DIAS_GUARDADA = 30;
/** What is left, at least, once an import that was still running is over. */
const DIAS_DEPOIS_DE_VIR = 7;

/**
 * Beside each copy once the person was told about it: the day they read is the day it goes. The next
 * update writes its copy under the same name, so this says which one it is about.
 */
const Prazo = Schema.fromJsonString(
  Schema.Struct({ savedAt: Schema.String, deleteAfter: Schema.String }),
);
const lerPrazo = Schema.decodeUnknownEffect(Prazo);
const escreverPrazo = Schema.encodeEffect(Prazo);

const emData = (data: DateTime.DateTime, fuso: DateTime.TimeZone) => {
  const { day, month, year, hour, minute } = DateTime.toParts(DateTime.setZone(data, fuso));
  const dois = (n: number) => String(n).padStart(2, "0");
  return { dia: `${dois(day)}/${dois(month)}/${year}`, hora: `${hour}:${dois(minute)}` };
};

const pasta = Effect.gen(function* () {
  const path = yield* Path.Path;
  const { dbPath } = yield* ServerConfig.ServerConfig;
  return path.join(path.dirname(dbPath), COPIES_FOLDER);
});

const lerCopias = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const onde = yield* pasta;
  if (!(yield* fileSystem.exists(onde))) return [];
  const nomes = (yield* fileSystem.readDirectory(onde)).filter((nome) =>
    /^statev2-\d+\.sqlite$/u.test(nome),
  );
  return yield* Effect.forEach(
    nomes,
    Effect.fnUntraced(function* (nome) {
      const file = path.join(onde, nome);
      const { mtime } = yield* fileSystem.stat(file);
      const prazo = `${file}.json`;
      const savedAt = DateTime.makeUnsafe(
        Option.match(mtime, { onNone: () => 0, onSome: (data) => data.getTime() }),
      );
      return {
        file,
        prazo,
        savedAt,
        // Missing, damaged or of another copy: the person is told, and gets the whole time from then.
        deleteAfter: yield* fileSystem.readFileString(prazo).pipe(
          Effect.flatMap(lerPrazo),
          Effect.map((lido) =>
            lido.savedAt === DateTime.formatIso(savedAt) ? lido.deleteAfter : null,
          ),
          Effect.orElseSucceed(() => null),
        ),
      };
    }),
  );
});

/** The newest copy the person can still go back to; null when there is none. */
export const lerCopiaDaBase = Effect.gen(function* () {
  const { dbPath } = yield* ServerConfig.ServerConfig;
  const [copia] = (yield* lerCopias).sort((a, b) => DateTime.Order(b.savedAt, a.savedAt));
  if (copia === undefined || copia.deleteAfter === null) return null;
  return {
    file: copia.file,
    database: dbPath,
    savedAt: DateTime.formatIso(copia.savedAt),
    deleteAfter: copia.deleteAfter,
  } satisfies JocaDatabaseCopy;
}).pipe(
  Effect.catch((cause) =>
    Effect.logWarning("Could not read the copy from before the update", { cause }).pipe(
      Effect.as(null),
    ),
  ),
  Effect.withSpan("JocaCopiaDaBase.ler"),
);

/**
 * Tells the person about a new copy, once, and deletes it on the day it told them. While JOCA is
 * still coming in nothing is deleted: that is when going back matters most.
 */
export const cuidarDaCopiaDaBase = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const importacao = yield* assistentes.importacao;
  const porAcabar = importacao !== null && importacao.step !== "done";
  const agora = yield* DateTime.now;
  const fuso = DateTime.zoneMakeLocal();
  for (const { file, prazo, savedAt, deleteAfter } of yield* lerCopias) {
    if (deleteAfter !== null) {
      if (porAcabar) {
        const minimo = DateTime.formatIso(DateTime.add(agora, { days: DIAS_DEPOIS_DE_VIR }));
        if (deleteAfter < minimo) {
          yield* fileSystem.writeFileString(
            prazo,
            yield* escreverPrazo({ savedAt: DateTime.formatIso(savedAt), deleteAfter: minimo }),
            { mode: 0o600 },
          );
        }
        continue;
      }
      if (DateTime.formatIso(agora) < deleteAfter) continue;
      yield* fileSystem.remove(file);
      yield* fileSystem.remove(prazo);
      yield* Effect.logInfo("The copy from before the update was deleted", { file });
      continue;
    }
    // Never before the copy's own month: a clock set back must not get it deleted once corrected.
    const fim = DateTime.add(DateTime.max(agora, savedAt), { days: DIAS_GUARDADA });
    const feita = emData(savedAt, fuso);
    const copiaDe = DateTime.formatIso(savedAt);
    yield* publicarAviso(`database-copy:${file}:${copiaDe}`, {
      kind: "done",
      title: "A app foi atualizada e guardou uma cópia de antes",
      body: [
        `A cópia dos teus chats é de ${feita.dia} às ${feita.hora} e está em ${file}.`,
        `Serve para voltares à versão anterior. Os passos estão em Definições, Assistentes.`,
        `É apagada a ${emData(fim, fuso).dia}.`,
        ...(porAcabar ? ["Enquanto o JOCA não tiver vindo todo, não se apaga."] : []),
      ].join(" "),
      urgent: false,
      source: { type: "system" },
    });
    yield* fileSystem.writeFileString(
      prazo,
      yield* escreverPrazo({ savedAt: copiaDe, deleteAfter: DateTime.formatIso(fim) }),
      { mode: 0o600 },
    );
  }
}).pipe(
  Effect.catch((cause) =>
    Effect.logWarning("Could not look after the copy from before the update", { cause }),
  ),
  Effect.withSpan("JocaCopiaDaBase.cuidar"),
);
