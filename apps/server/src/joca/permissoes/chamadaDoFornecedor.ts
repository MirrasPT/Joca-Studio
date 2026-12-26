/**
 * What a provider asked to do, read from the step of its request: the command as it runs, or its
 * tool with all the arguments. What it did not say makes the request `incompleto`, and then no
 * «yes» can be given to it: the next call with the same name may be another one. Pure.
 */
import type { OrchestrationV2TurnItem, ProviderRequestKind } from "@t3tools/contracts";

import { registo } from "../assistente/reg/regras/classificar.ts";
import type { PedidoDoFornecedor } from "./classificar.ts";

type Passo = Extract<OrchestrationV2TurnItem, { type: "approval_request" }>;

const COMANDO = ["command", "CommandLine", "command_line", "commandLine", "cmd"];
const PASTA = ["cwd", "Cwd", "workdir", "working_dir", "workingDir", "WorkingDirectory"];
/** They change neither what runs nor where. */
const SO_ACOMPANHA: ReadonlySet<string> = new Set([
  "description",
  "timeout",
  "timeout_ms",
  "timeoutMs",
  "yield_time_ms",
  "run_in_background",
  "background",
  "WaitMsBeforeAsync",
  "SafeToAutoRun",
  "IsDaemon",
  "toolAction",
  "toolSummary",
]);
/** They say which file it is and why, and not what is done to it. */
const SO_DIZ_ONDE: ReadonlySet<string> = new Set([
  "operation",
  "locations",
  "path",
  "filePath",
  "file_path",
  "filepath",
  "parentDir",
  "relativePath",
  "TargetFile",
  "target_file",
  "AbsolutePath",
  "absolute_path",
  "Path",
  "Description",
  "Instruction",
  "Overwrite",
  "toolAction",
  "toolSummary",
]);
/** Codex ends its text with lines of its own; from any other, such a line is part of the command. */
const LINHA_DO_CODEX = /\n(?:cwd|network) [^\n]+$/u;

const lerJson = (texto: string | undefined): Record<string, unknown> | undefined => {
  if (texto === undefined) return undefined;
  try {
    return registo(JSON.parse(texto));
  } catch {
    return undefined;
  }
};

const vazio = (valor: unknown) =>
  valor === undefined ||
  valor === null ||
  valor === "" ||
  (typeof valor === "object" && Object.keys(valor).length === 0);

/** The words of a command that came apart, written so that a shell reads the same ones. */
const juntar = (palavras: ReadonlyArray<unknown>): string | null =>
  palavras.length === 0 || !palavras.every((palavra) => typeof palavra === "string")
    ? null
    : palavras
        .map((palavra) =>
          /^[\w./:=@%+,-]+$/u.test(palavra) ? palavra : `'${palavra.replaceAll("'", `'\\''`)}'`,
        )
        .join(" ");

/** The command, with its folder said as Codex says it; null when there is more to it than that. */
const comandoInteiro = (args: Record<string, unknown>): string | null => {
  const dados = Object.entries(args).filter(
    ([nome, valor]) =>
      !vazio(valor) && !SO_ACOMPANHA.has(nome) && !(nome === "action" && valor === "run"),
  );
  const comandos = dados.filter(([nome]) => COMANDO.includes(nome));
  const pastas = dados.filter(([nome]) => PASTA.includes(nome));
  if (
    comandos.length !== 1 ||
    pastas.length > 1 ||
    comandos.length + pastas.length !== dados.length
  )
    return null;
  const [[, comando]] = comandos as [[string, unknown]];
  const texto = Array.isArray(comando) ? juntar(comando) : comando;
  const pasta = pastas[0]?.[1];
  if (typeof texto !== "string" || texto.trim() === "") return null;
  // PowerShell does not leave a quote as `juntar` writes it.
  if (Array.isArray(comando) && /'\\''/u.test(texto) && /powershell|pwsh/iu.test(texto))
    return null;
  if (pasta === undefined) return LINHA_DO_CODEX.test(texto) ? null : texto;
  return typeof pasta === "string" && /^(?:\/|[a-z]:[\\/])[^\n]*$/iu.test(pasta)
    ? `${texto}\ncwd ${pasta}`
    : null;
};

const temCampo = (args: Record<string, unknown>, nomes: ReadonlyArray<string>) =>
  nomes.some((nome) => !vazio(args[nome]));

/** Of a request whose step never came, only the kind is known. */
export const semPasso = (requestKind: ProviderRequestKind): PedidoDoFornecedor => ({
  requestKind,
  prompt: "",
  incompleto: true,
});

export const lerPasso = (passo: Passo, diff: string | undefined): PedidoDoFornecedor => {
  const { requestKind, callArguments } = passo;
  const pedido: PedidoDoFornecedor = {
    requestKind,
    prompt: passo.prompt,
    appName: passo.appName,
    ...(diff === undefined ? {} : { diff }),
  };
  const args = lerJson(callArguments);
  // OpenCode asks with a pattern and Pi with the arguments: the name of the tool is in the title.
  const { prompt = "", title } = passo;
  if (title !== null && requestKind === "command" && /^(?:\*|\{[\s\S]*\})$/u.test(prompt.trim())) {
    return lerPasso({ ...passo, title: null, prompt: title }, diff);
  }
  const conhecido = args !== undefined && Object.keys(args).length > 0;
  const fornecedor = String(passo.nativeItemRef?.driver ?? "");
  const doCodex = fornecedor === "codex";
  const comArgumentos: PedidoDoFornecedor = {
    ...pedido,
    ...(conhecido ? { chamada: callArguments } : { incompleto: true }),
  };
  switch (requestKind) {
    case "command": {
      if (conhecido) {
        const inteiro = comandoInteiro(args);
        if (inteiro !== null) return { ...pedido, prompt: inteiro };
        return temCampo(args, COMANDO) ? { ...comArgumentos, temComando: true } : comArgumentos;
      }
      const inteiro =
        passo.wholeCommand === true && (doCodex || !LINHA_DO_CODEX.test(passo.prompt ?? ""));
      return inteiro ? pedido : comArgumentos;
    }
    case "file-change": {
      if (doCodex) {
        // What it writes is a step of its own; with arguments, it asks to write there as it likes.
        if (conhecido) return { ...comArgumentos, ateAoFim: true };
        const linhas = (passo.prompt ?? "").split("\n");
        return diff !== undefined || linhas.every((linha) => /^delete /u.test(linha))
          ? pedido
          : { ...pedido, incompleto: true };
      }
      const dizTudo =
        conhecido &&
        passo.callArgumentsCut !== true &&
        (/^(?:move|delete)$/u.test(String(args.operation)) ||
          Object.keys(args).some((um) => !SO_DIZ_ONDE.has(um)));
      return { ...comArgumentos, fornecedor, ...(dizTudo ? {} : { incompleto: true }) };
    }
    case "file-read":
      if (doCodex) return conhecido ? comArgumentos : pedido;
      // It may send as well as bring, so it is read as a tool with its arguments.
      if (args?.operation === "fetch") return { ...comArgumentos, requestKind: "permission" };
      return { ...comArgumentos, fornecedor };
    case "mcp-elicitation":
      // Without an app name it is this app asking, and all of what it asks is its text.
      return passo.appName === undefined && !conhecido ? pedido : comArgumentos;
    case "permission":
      return comArgumentos;
  }
};
