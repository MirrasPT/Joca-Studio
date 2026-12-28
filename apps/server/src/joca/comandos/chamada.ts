import * as NodeOS from "node:os";

import type { OndeCorre } from "./ler.ts";
import { pacotesEscolhidos } from "./pacotes.ts";
import { abrePasta } from "./pasta.ts";

/** Reads or writes a file, or the screen: a `command` in its arguments is never run. */
const NAO_CORREM = new Set(
  "Read Grep Glob LS NotebookRead WebSearch WebFetch TodoWrite Write Edit MultiEdit NotebookEdit Agent Task AskUserQuestion ExitPlanMode Skill".split(
    " ",
  ),
);
const CAMPO = /^(?:command|commands|cmd|commandline|shellcommand|script|scripts|comando)$/u;
const MAX_NIVEL = 5;

/** Where every command of this server runs from, besides its folder. */
export const nestaMaquina = () => ({
  casa: NodeOS.homedir(),
  existe: abrePasta,
  pacotes: pacotesEscolhidos,
});

const textosDe = (valor: unknown, nivel: number, dentro: boolean): ReadonlyArray<string> => {
  if (typeof valor === "string") return dentro ? [valor] : [];
  if (typeof valor !== "object" || valor === null || nivel > MAX_NIVEL) return [];
  if (Array.isArray(valor)) {
    // `["git", "push"]` is one command, `["git push", "npm test"]` are two.
    if (dentro && valor.length > 1 && valor.every((parte) => typeof parte === "string")) {
      return /\s/u.test(valor[0] as string)
        ? (valor as ReadonlyArray<string>)
        : [valor.map((parte: string) => (/[\s"]/u.test(parte) ? `'${parte}'` : parte)).join(" ")];
    }
    return valor.flatMap((parte) => textosDe(parte, nivel + 1, dentro));
  }
  return Object.entries(valor).flatMap(([campo, conteudo]) => {
    const corre = CAMPO.test(campo.toLowerCase().replace(/[^a-z]/gu, ""));
    if (corre && typeof conteudo === "string") {
      // A program with its arguments apart: `{ command: "git", args: ["push"] }`.
      const args = (valor as { readonly args?: unknown }).args;
      if (Array.isArray(args) && args.every((arg) => typeof arg === "string")) {
        return textosDe([conteudo, ...args], nivel, true);
      }
    }
    return textosDe(conteudo, nivel + 1, corre);
  });
};

/** The commands a tool call runs. A tool nobody has seen yet, with a field for a command, is read. */
export const comandosDaChamada = (chamada: {
  readonly superficie: "t3" | "claude";
  readonly ferramenta: string;
  readonly argumentos: unknown;
  readonly pasta?: string;
}): ReadonlyArray<OndeCorre & { readonly texto: string }> => {
  const { ferramenta, argumentos } = chamada;
  if (NAO_CORREM.has(ferramenta) || ferramenta.startsWith("mcp__t3-code__")) return [];
  const pasta =
    (argumentos as { readonly cwd?: unknown } | null | undefined)?.cwd ?? chamada.pasta ?? null;
  return textosDe(argumentos, 0, false).map((texto) => ({
    texto,
    ...nestaMaquina(),
    pasta: typeof pasta === "string" ? pasta : null,
    shell: /powershell|pwsh/iu.test(ferramenta) ? "powershell" : "bash",
  }));
};
