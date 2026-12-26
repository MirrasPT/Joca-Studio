// JOCA: TAREFAS — the routines of the task service as another version saved them: which are of the
// connected service, and how each reads in this one. The seed and a connection from a chat use it.
import { JocaRoutineCheck } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import { presetConhecido, type RotinaGuardada } from "../assistente/rotinas/tipos.ts";

const descodificarCheck = Schema.decodeUnknownOption(JocaRoutineCheck);

/** What a task check may hold besides its kind. */
const CAMPOS_DAS_TAREFAS = new Set(["newAssigned", "dueToday", "overdue", "statusChanges"]);

const eDoTipo = (rotina: RotinaGuardada, tipo: string) =>
  rotina.check.kind === "unconnected" &&
  Predicate.isObject(rotina.check.original) &&
  rotina.check.original.kind === tipo;

export const porMigrar = (rotina: RotinaGuardada, tipo: string) =>
  eDoTipo(rotina, tipo) ||
  rotina.preset === tipo ||
  (rotina.entregues?.some((id) => id.startsWith(`${tipo}:`)) ?? false);

/** The routine as this version reads it; the ids already brought keep counting as brought. */
export const migrarRotina = (rotina: RotinaGuardada, tipo: string): RotinaGuardada => {
  const check =
    eDoTipo(rotina, tipo) && rotina.check.kind === "unconnected"
      ? Option.getOrElse(
          descodificarCheck({ ...(rotina.check.original as object), kind: "tasks" }),
          () => rotina.check,
        )
      : rotina.check;
  const { avisoSemLigacao: _, ...resto } = rotina;
  return {
    ...resto,
    check,
    preset: rotina.preset === tipo ? "tasks" : rotina.preset,
    ...(rotina.entregues === undefined
      ? {}
      : {
          entregues: rotina.entregues.map((id) =>
            id.startsWith(`${tipo}:`) ? `tasks${id.slice(tipo.length)}` : id,
          ),
        }),
  };
};

/**
 * The kind a stopped check had, when it has the shape of a task check and of nothing else. A check
 * with other fields, or a routine made ready for something else, belongs to something else.
 */
export const tipoQueEsperaTarefas = (rotina: RotinaGuardada) => {
  const { check, preset } = rotina;
  if (check.kind !== "unconnected" || !Predicate.isObject(check.original)) return undefined;
  const { kind, ...campos } = check.original as Readonly<Record<string, unknown>>;
  if (typeof kind !== "string") return undefined;
  if (preset !== null && preset !== kind && presetConhecido(preset) !== "tasks") return undefined;
  const entradas = Object.entries(campos);
  return entradas.every(
    ([nome, valor]) => CAMPOS_DAS_TAREFAS.has(nome) && Predicate.isBoolean(valor),
  )
    ? { tipo: kind, comCampos: entradas.length > 0 }
    : undefined;
};

const palavras = (texto: string) =>
  ` ${texto
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((palavra) => palavra !== "")
    .join(" ")} `;

const contem = (texto: string, parte: string) =>
  palavras(parte).length > 4 && palavras(texto).includes(palavras(parte));

/**
 * The kind the connected service's stopped routines were saved with, or undefined when nothing
 * says which service a routine is of. There is one service: a kind its name or address holds, or a
 * routine that names it, is its own; failing that, a check with the fields only tasks have.
 */
export const tipoDoServico = (
  rotinas: ReadonlyArray<RotinaGuardada>,
  /** What the person reads of each routine: its title and instructions. */
  textos: ReadonlyMap<string, string>,
  servico: { readonly nome: string; readonly dominio: string },
): string | undefined => {
  const candidatas = rotinas.flatMap((rotina) => {
    const espera = tipoQueEsperaTarefas(rotina);
    return espera === undefined ? [] : [{ ...espera, texto: textos.get(rotina.id) ?? "" }];
  });
  const doServico = candidatas.filter(
    ({ tipo, texto }) =>
      contem(`${servico.nome} ${servico.dominio}`, tipo) || contem(texto, servico.nome),
  );
  const tipos = new Set(
    (doServico.length > 0 ? doServico : candidatas.filter(({ comCampos }) => comCampos)).map(
      ({ tipo }) => tipo,
    ),
  );
  return tipos.size === 1 ? [...tipos][0] : undefined;
};

/** The made routines, with the old kind's read as this version's and never made a second time. */
export const semeadasComoTarefas = (
  semeadas: ReadonlyArray<string>,
  tipo: string,
): ReadonlyArray<string> => [...new Set(semeadas.map((p) => (p === tipo ? "tasks" : p)))];
