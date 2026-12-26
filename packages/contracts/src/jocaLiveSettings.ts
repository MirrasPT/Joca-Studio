import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Tiny Voca's two synthetic voices: a man and a woman. */
export const JocaLiveVoz = Schema.Literals(["M02", "F07"]);
export type JocaLiveVoz = typeof JocaLiveVoz.Type;

const JocaPronunciaEscrita = Schema.Struct({
  /** The word or phrase as it appears in replies. */
  escrita: Schema.String.check(Schema.isMaxLength(80)),
  /** How to say it, spelled as a Portuguese reader would. */
  dita: Schema.String.check(Schema.isMaxLength(120)),
});

const JocaPronuncias = Schema.Array(JocaPronunciaEscrita).check(Schema.isMaxLength(200));

export const clientFields = {
  jocaLiveVoz: JocaLiveVoz.pipe(Schema.withDecodingDefault(Effect.succeed("M02" as const))),
};

export const serverFields = {
  jocaPronuncias: JocaPronuncias.pipe(Schema.withDecodingDefault(Effect.succeed([]))),
};

export const patchFields = {
  jocaPronuncias: Schema.optionalKey(JocaPronuncias),
};

export const projectFields = {};
