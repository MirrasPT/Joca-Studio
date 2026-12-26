// JOCA: ROT — agenda de hoje a partir do «Secret address in iCal format» do Google Calendar
// (verificado 2026-11-30: https://support.google.com/calendar/answer/37648). ICS (RFC 5545) mínimo:
// DTSTART com Z, TZID= ou VALUE=DATE; RRULE só DAILY/WEEKLY (INTERVAL, BYDAY, UNTIL, COUNT); EXDATE.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSecretStore from "../../../../auth/ServerSecretStore.ts";
import { JOCA_SECRET_NAMES } from "../tipos.ts";

const AGENDA_MAX_BYTES = 5_000_000;
const AGENDA_TEMPO = "20 seconds";
const DIA_MS = 86_400_000;

export interface EventoDeHoje {
  /** "HH:MM" in the server's time zone; null for an all-day event. */
  readonly hora: string | null;
  readonly titulo: string;
}

interface Momento {
  /** Days since 1970-01-01 in the event's own time zone. */
  readonly dia: number;
  /** Seconds into that day; null for a date (all-day). */
  readonly segundos: number | null;
  readonly fuso: string;
}

const formatos = new Map<string, Intl.DateTimeFormat>();
function formato(fuso: string): Intl.DateTimeFormat {
  let existente = formatos.get(fuso);
  if (existente === undefined) {
    existente = new Intl.DateTimeFormat("en-CA", {
      timeZone: fuso,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatos.set(fuso, existente);
  }
  return existente;
}

const fusoValido = (fuso: string): boolean => {
  try {
    formato(fuso);
    return true;
  } catch {
    return false;
  }
};

/** Wall-clock parts of an instant in a time zone, as a UTC timestamp. */
function relogio(ms: number, fuso: string): number {
  const partes = Object.fromEntries(
    formato(fuso)
      .formatToParts(ms)
      .map((parte) => [parte.type, Number(parte.value)]),
  );
  return Date.UTC(
    partes.year!,
    partes.month! - 1,
    partes.day!,
    partes.hour!,
    partes.minute!,
    partes.second!,
  );
}

const diaNoFuso = (ms: number, fuso: string): number => Math.floor(relogio(ms, fuso) / DIA_MS);

/** The instant a wall-clock time in `fuso` names (two passes cover a daylight-saving change). */
function instante(dia: number, segundos: number, fuso: string): number {
  const parede = dia * DIA_MS + segundos * 1000;
  const primeiro = parede - (relogio(parede, fuso) - parede);
  return parede - (relogio(primeiro, fuso) - primeiro);
}

function lerMomento(
  valor: string,
  parametros: Readonly<Record<string, string>>,
  fusoServidor: string,
): Momento | null {
  const data = /^(\d{4})(\d{2})(\d{2})$/.exec(valor);
  if (data !== null || parametros.VALUE === "DATE") {
    const d = data ?? /^(\d{4})(\d{2})(\d{2})/.exec(valor);
    if (d === null) return null;
    return {
      dia: Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])) / DIA_MS,
      segundos: null,
      fuso: fusoServidor,
    };
  }
  const hora = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})(Z?)$/.exec(valor);
  if (hora === null) return null;
  const tzid = parametros.TZID;
  return {
    dia: Date.UTC(Number(hora[1]), Number(hora[2]) - 1, Number(hora[3])) / DIA_MS,
    segundos: Number(hora[4]) * 3600 + Number(hora[5]) * 60 + Number(hora[6]),
    fuso: hora[7] === "Z" ? "UTC" : tzid !== undefined && fusoValido(tzid) ? tzid : fusoServidor,
  };
}

interface Propriedade {
  readonly nome: string;
  readonly parametros: Readonly<Record<string, string>>;
  readonly valor: string;
}

function lerPropriedade(linha: string): Propriedade | null {
  const doisPontos = linha.indexOf(":");
  if (doisPontos <= 0) return null;
  const [nome, ...parametros] = linha.slice(0, doisPontos).split(";");
  return {
    nome: nome!.toUpperCase(),
    parametros: Object.fromEntries(
      parametros.map((parametro) => {
        const igual = parametro.indexOf("=");
        return [
          parametro.slice(0, igual).toUpperCase(),
          parametro.slice(igual + 1).replace(/^"|"$/g, ""),
        ];
      }),
    ),
    valor: linha.slice(doisPontos + 1),
  };
}

const DIAS_DA_SEMANA = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** 0 = Sunday, like `Date.getUTCDay`. */
const diaDaSemana = (dia: number) => (((dia + 4) % 7) + 7) % 7;
/** Monday of the week (RFC 5545's default WKST). */
const segundaDe = (dia: number) => dia - ((diaDaSemana(dia) + 6) % 7);

interface Regra {
  readonly freq: "DAILY" | "WEEKLY";
  readonly intervalo: number;
  readonly dias: ReadonlyArray<number>;
  readonly ate: Momento | null;
  readonly vezes: number | null;
}

function lerRegra(valor: string, inicio: Momento, fusoServidor: string): Regra | null {
  const partes = Object.fromEntries(
    valor.split(";").map((parte) => {
      const igual = parte.indexOf("=");
      return [parte.slice(0, igual).toUpperCase(), parte.slice(igual + 1)];
    }),
  );
  if (partes.FREQ !== "DAILY" && partes.FREQ !== "WEEKLY") return null;
  const dias = (partes.BYDAY ?? "")
    .split(",")
    .map((dia) => DIAS_DA_SEMANA.indexOf(dia.trim().slice(-2).toUpperCase()))
    .filter((dia) => dia >= 0);
  return {
    freq: partes.FREQ,
    intervalo: Math.max(1, Number(partes.INTERVAL ?? 1) || 1),
    dias: partes.FREQ === "WEEKLY" && dias.length === 0 ? [diaDaSemana(inicio.dia)] : dias,
    ate: partes.UNTIL === undefined ? null : lerMomento(partes.UNTIL, {}, fusoServidor),
    vezes: partes.COUNT === undefined ? null : Number(partes.COUNT),
  };
}

/** Whether `dia` holds an occurrence, and how many occurrences come before it. */
function ocorrencia(regra: Regra, inicio: number, dia: number): number | null {
  if (dia < inicio) return null;
  if (regra.freq === "DAILY") {
    if (regra.dias.length > 0 && !regra.dias.includes(diaDaSemana(dia))) return null;
    if (regra.dias.length > 0) {
      let antes = 0;
      for (let d = inicio; d < dia; d += 1) if (regra.dias.includes(diaDaSemana(d))) antes += 1;
      return antes;
    }
    const passos = dia - inicio;
    return passos % regra.intervalo === 0 ? passos / regra.intervalo : null;
  }
  const semanas = (segundaDe(dia) - segundaDe(inicio)) / 7;
  if (semanas % regra.intervalo !== 0 || !regra.dias.includes(diaDaSemana(dia))) return null;
  const porSemana = regra.dias.length;
  const naPrimeiraAntesDoInicio = regra.dias.filter(
    (d) => (d + 6) % 7 < (diaDaSemana(inicio) + 6) % 7,
  ).length;
  const nestaAntes = regra.dias.filter((d) => (d + 6) % 7 < (diaDaSemana(dia) + 6) % 7).length;
  return (semanas / regra.intervalo) * porSemana - naPrimeiraAntesDoInicio + nestaAntes;
}

const doisDigitos = (n: number) => String(n).padStart(2, "0");

/** The calendar's events that happen today in `fuso`, sorted by time (all-day first). */
export function eventosDeHoje(ics: string, agora: Date, fuso: string): ReadonlyArray<EventoDeHoje> {
  const hoje = diaNoFuso(agora.getTime(), fuso);
  const linhas = ics.replace(/\r?\n[ \t]/g, "").split(/\r?\n/);
  const eventos: Array<EventoDeHoje & { readonly ordem: number }> = [];
  let atual: Propriedade[] | null = null;
  for (const linha of linhas) {
    if (linha === "BEGIN:VEVENT") {
      atual = [];
      continue;
    }
    if (linha === "END:VEVENT" && atual !== null) {
      const evento = eventoDeHoje(atual, hoje, fuso);
      if (evento !== null) eventos.push(evento);
      atual = null;
      continue;
    }
    const propriedade = atual === null ? null : lerPropriedade(linha);
    if (propriedade !== null) atual!.push(propriedade);
  }
  return eventos
    .toSorted((a, b) => a.ordem - b.ordem)
    .map(({ hora, titulo }) => ({ hora, titulo }));
}

const desescapar = (texto: string) =>
  texto
    .replace(/\\n/gi, " ")
    .replace(/\\([,;\\])/g, "$1")
    .trim();

function eventoDeHoje(
  propriedades: ReadonlyArray<Propriedade>,
  hoje: number,
  fuso: string,
): (EventoDeHoje & { readonly ordem: number }) | null {
  const de = (nome: string) => propriedades.find((p) => p.nome === nome);
  if (de("STATUS")?.valor.toUpperCase() === "CANCELLED") return null;
  const dtstart = de("DTSTART");
  const inicio = dtstart === undefined ? null : lerMomento(dtstart.valor, dtstart.parametros, fuso);
  if (inicio === null) return null;
  const titulo = desescapar(de("SUMMARY")?.valor ?? "") || "(sem título)";
  const excecoes = propriedades
    .filter((p) => p.nome === "EXDATE")
    .flatMap((p) => p.valor.split(",").map((valor) => lerMomento(valor, p.parametros, fuso)))
    .filter((momento): momento is Momento => momento !== null);
  const rrule = de("RRULE");
  const regra = rrule === undefined ? null : lerRegra(rrule.valor, inicio, fuso);
  if (rrule !== undefined && regra === null) return null;

  const instanteDe = (momento: Momento, dia: number) =>
    momento.segundos === null ? null : instante(dia, momento.segundos, momento.fuso);
  const excluido = (dia: number) =>
    excecoes.some((excecao) =>
      inicio.segundos === null || excecao.segundos === null
        ? excecao.dia === dia
        : instanteDe(excecao, excecao.dia) === instanteDe(inicio, dia),
    );
  const dentroDaRegra = (dia: number) => {
    if (regra === null) return dia === inicio.dia;
    const antes = ocorrencia(regra, inicio.dia, dia);
    if (antes === null || (regra.vezes !== null && antes >= regra.vezes)) return false;
    if (regra.ate === null) return true;
    const fim = instanteDe(regra.ate, regra.ate.dia);
    const este = instanteDe(inicio, dia);
    return fim === null || este === null ? dia <= regra.ate.dia : este <= fim;
  };

  if (inicio.segundos === null) {
    return dentroDaRegra(hoje) && !excluido(hoje) ? { hora: null, titulo, ordem: -1 } : null;
  }
  const hojeNoFusoDoEvento = diaNoFuso(instante(hoje, 12 * 3600, fuso), inicio.fuso);
  for (const dia of [hojeNoFusoDoEvento - 1, hojeNoFusoDoEvento, hojeNoFusoDoEvento + 1]) {
    if (!dentroDaRegra(dia) || excluido(dia)) continue;
    const quando = instante(dia, inicio.segundos, inicio.fuso);
    if (diaNoFuso(quando, fuso) !== hoje) continue;
    const parede = relogio(quando, fuso);
    const minutos = Math.floor((parede % DIA_MS) / 60_000);
    return {
      hora: `${doisDigitos(Math.floor(minutos / 60))}:${doisDigitos(minutos % 60)}`,
      titulo,
      ordem: minutos,
    };
  }
  return null;
}

/** Today's events, or null when there is no calendar link or it could not be read. */
export const lerAgenda = Effect.fn("lerAgenda")(
  function* (agora: Date, fuso: string) {
    const guardado = yield* ServerSecretStore.ServerSecretStore.use((s) =>
      s.get(JOCA_SECRET_NAMES.calendar),
    );
    if (Option.isNone(guardado)) return null;
    const url = new TextDecoder().decode(guardado.value).trim();
    if (!url.startsWith("https://")) return null;
    const http = yield* HttpClient.HttpClient;
    const resposta = yield* http.execute(HttpClientRequest.get(url));
    if (resposta.status < 200 || resposta.status >= 300) return null;
    let lidos = 0;
    const partes = yield* resposta.stream.pipe(
      Stream.takeUntil((parte) => {
        lidos += parte.length;
        return lidos >= AGENDA_MAX_BYTES;
      }),
      Stream.runCollect,
    );
    return eventosDeHoje(Buffer.concat(partes).toString("utf8"), agora, fuso);
  },
  Effect.timeoutOrElse({ duration: AGENDA_TEMPO, orElse: () => Effect.succeed(null) }),
  Effect.orElseSucceed(() => null),
);
