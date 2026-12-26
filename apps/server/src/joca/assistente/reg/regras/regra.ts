// JOCA: REG — a regra de cada tipo de ação. Puro. Pagar e comprar nunca ficam em «permitir»,
// venha o valor de onde vier (ficheiro, patch ou memória).
import {
  JOCA_DEFAULT_ACTION_RULES,
  type JocaActionKind,
  type JocaActionRules,
  type JocaActionRulesPatch,
} from "@t3tools/contracts";

const TIPOS: ReadonlyArray<JocaActionKind> = ["send", "delete", "publish", "pay", "buy"];
const TRANCADOS: ReadonlySet<JocaActionKind> = new Set(["pay", "buy"]);

const valorValido = (tipo: JocaActionKind, valor: unknown): valor is "allow" | "ask" | "block" =>
  valor === "ask" || valor === "block" || (valor === "allow" && !TRANCADOS.has(tipo));

export const regraEfetiva = (
  regras: JocaActionRules,
  tipo: JocaActionKind,
): "allow" | "ask" | "block" => {
  const valor: unknown = regras[tipo];
  if (TRANCADOS.has(tipo)) return valor === "block" ? "block" : "ask";
  return valorValido(tipo, valor) ? valor : JOCA_DEFAULT_ACTION_RULES[tipo];
};

/** Field by field: an invalid value, or "allow" on pay/buy, leaves the current one. */
export const aplicarPatch = (
  regras: JocaActionRules,
  patch: JocaActionRulesPatch | Readonly<Record<string, unknown>>,
): JocaActionRules => {
  const campos = patch as Readonly<Record<string, unknown>>;
  const novas: Record<JocaActionKind, string> = { ...regras };
  for (const tipo of TIPOS) {
    const valor = campos[tipo];
    if (valorValido(tipo, valor)) novas[tipo] = valor;
  }
  return novas as JocaActionRules;
};

/** `regras.json` as read from disk (`{ versao, regras, atualizadoEm }`); anything off is the default. */
export const lerRegrasDoDisco = (json: unknown): JocaActionRules => {
  const regras =
    typeof json === "object" && json !== null ? (json as { regras?: unknown }).regras : undefined;
  return typeof regras === "object" && regras !== null && !Array.isArray(regras)
    ? aplicarPatch(JOCA_DEFAULT_ACTION_RULES, regras as Readonly<Record<string, unknown>>)
    : JOCA_DEFAULT_ACTION_RULES;
};
