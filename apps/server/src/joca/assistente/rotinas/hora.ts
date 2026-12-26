import type { JocaRoutineSchedule, ServerSettings } from "@t3tools/contracts";
import { jocaPersonSettings } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

const SEM_FUSO = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/;

/** The person's clock. */
export interface Fuso {
  readonly zona: DateTime.TimeZone;
  /** The computer is somewhere else, or nobody said where the person is: an hour names its zone. */
  readonly dizer: boolean;
}

const nomeDaZona = (zona: DateTime.TimeZone) => DateTime.zoneToString(zona);

export const fusoDaPessoa = (
  settings: Pick<ServerSettings, "jocaRoutineTimeZone" | "jocaPerson"> | null,
): Fuso => {
  const daMaquina = DateTime.zoneMakeLocal();
  const dita = Option.firstSomeOf(
    [
      settings?.jocaRoutineTimeZone,
      settings == null ? null : jocaPersonSettings(settings.jocaPerson).jocaQuietTimeZone,
    ].map((nome) => (nome == null ? Option.none() : DateTime.zoneMakeNamed(nome))),
  );
  return Option.match(dita, {
    onNone: () => ({ zona: daMaquina, dizer: true }),
    onSome: (zona) => ({ zona, dizer: nomeDaZona(zona) !== nomeDaZona(daMaquina) }),
  });
};

/** «hora de Lisboa», «hora de Nova Iorque»: the city where the language has one for the zone. */
export const nomeDoFuso = (zona: DateTime.TimeZone): string => {
  const timeZone = nomeDaZona(zona);
  if (/^(?:Etc\/)?(?:UTC|GMT)$/.test(timeZone)) return "hora UTC";
  // The language calls it «Hora da Europa Ocidental».
  if (timeZone === "Europe/Lisbon") return "hora de Lisboa";
  const nome = (timeZoneName: "shortGeneric" | "longGeneric") =>
    new Intl.DateTimeFormat("pt-PT", { timeZone, timeZoneName })
      .formatToParts()
      .find((parte) => parte.type === "timeZoneName")?.value ?? timeZone;
  try {
    const curto = nome("shortGeneric");
    return (curto.startsWith("Hora ") ? curto : nome("longGeneric")).replace(/^Hora\b/, "hora");
  } catch {
    return timeZone;
  }
};

/** A date with no offset is what a clock on the person's wall shows, never UTC. */
export const lerHora = (texto: string, fuso: DateTime.TimeZone): Option.Option<DateTime.Zoned> => {
  const partes = SEM_FUSO.exec(texto.trim());
  if (partes === null) {
    return /(?:Z|[+-]\d{2}:?\d{2})$/i.test(texto.trim())
      ? Option.map(DateTime.make(texto.trim()), DateTime.setZone(fuso))
      : Option.none();
  }
  const [year, month, day, hour, minute, second] = partes.slice(1).map((n) => Number(n ?? 0));
  const lida = DateTime.makeZoned(
    { year: year!, month: month!, day: day!, hour: hour!, minute: minute!, second: second! },
    { timeZone: fuso, adjustForTimeZone: true },
  );
  // The 30th of February would become the 2nd of March.
  return Option.filter(lida, (hora) => DateTime.toParts(hora).day === day);
};

/** What the model repeats to the person: the hour as saved, on their clock. */
export const horaGravada = (runAt: string, { zona, dizer }: Fuso): string =>
  Option.match(lerHora(runAt, zona), {
    onNone: () => runAt,
    onSome: (hora) =>
      [
        DateTime.format(hora, { locale: "pt-PT", dateStyle: "full", timeStyle: "short" }),
        ...(dizer ? [nomeDoFuso(zona)] : []),
      ].join(", "),
  });

/** The same schedule, with its hour no longer open to interpretation. None: not an hour or a zone. */
export const comHoraCerta = (
  schedule: JocaRoutineSchedule,
  zona: DateTime.TimeZone,
): Option.Option<JocaRoutineSchedule> => {
  switch (schedule.type) {
    case "interval":
      return Option.some(schedule);
    case "fixed_time":
      return Option.map(
        schedule.timeZone === undefined
          ? Option.some(zona)
          : DateTime.zoneMakeNamed(schedule.timeZone),
        (dela) => ({ ...schedule, timeZone: nomeDaZona(dela) }),
      );
    case "once":
      return Option.map(lerHora(schedule.runAt, zona), (hora) => ({
        type: "once",
        runAt: DateTime.formatIsoOffset(hora),
      }));
  }
};

/** With no zone of its own a routine follows the computer's clock, as one made in the form does. */
export const semFusoDaqui = (schedule: JocaRoutineSchedule): JocaRoutineSchedule => {
  if (
    schedule.type !== "fixed_time" ||
    schedule.timeZone !== nomeDaZona(DateTime.zoneMakeLocal())
  ) {
    return schedule;
  }
  const { timeZone: _, ...resto } = schedule;
  return resto;
};
