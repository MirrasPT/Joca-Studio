// Joca Studio — CONEXOES: a parte pura da página Definições → Conexões (texto ↔ servidor MCP).
import {
  MCP_VARIABLE_NAME,
  type McpServerConfig,
  mcpServerProblem,
  type McpServerTransport,
  type McpServerVariable,
} from "@t3tools/contracts";

/** Splits a command line the way a shell would for plain words and quoted ones. */
export function partirComando(texto: string): ReadonlyArray<string> {
  const partes: Array<string> = [];
  let atual = "";
  let aspas: '"' | "'" | null = null;
  let temParte = false;
  for (const letra of texto.trim()) {
    if (aspas !== null) {
      if (letra === aspas) aspas = null;
      else atual += letra;
    } else if (letra === '"' || letra === "'") {
      aspas = letra;
      temParte = true;
    } else if (/\s/.test(letra)) {
      if (temParte || atual !== "") partes.push(atual);
      atual = "";
      temParte = false;
    } else {
      atual += letra;
    }
  }
  if (temParte || atual !== "") partes.push(atual);
  return partes;
}

const eUrl = (texto: string) => /^https?:\/\//i.test(texto.trim());

/** A server name every provider accepts, from what the owner pasted. */
export function nomeSugerido(texto: string): string {
  let base = "";
  if (eUrl(texto)) {
    try {
      const partes = new URL(texto.trim()).hostname.split(".");
      base = partes.find((p) => !["www", "mcp", "api"].includes(p)) ?? partes[0] ?? "";
    } catch {
      base = "";
    }
  } else {
    const ultima = partirComando(texto).findLast((p) => !p.startsWith("-")) ?? "";
    base =
      ultima
        .replace(/@[^/@]*$/, "")
        .split("/")
        .pop() ?? "";
  }
  const nome = base
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^[^a-z]+|-+$/g, "")
    .slice(0, 48);
  return nome || "servidor";
}

export const nomeValido = (nome: string) =>
  /^[a-z][a-z0-9_-]{0,47}$/.test(nome) && nome !== "t3-code" && nome !== "t3-code-direct";

/** One `NAME=value` per line; a stored secret shows as `NAME=` and keeps its value. */
const textoDasVariaveis = (variaveis: ReadonlyArray<McpServerVariable>): string =>
  variaveis.map((v) => `${v.name}=${v.valueRedacted === true ? "" : v.value}`).join("\n");

export function variaveisDoTexto(
  texto: string,
  anteriores: ReadonlyArray<McpServerVariable>,
): ReadonlyArray<McpServerVariable> {
  return texto.split(/\r?\n/).flatMap((linha): Array<McpServerVariable> => {
    const igual = linha.indexOf("=");
    const name = (igual < 0 ? linha : linha.slice(0, igual)).trim();
    if (name === "") return [];
    const value = igual < 0 ? "" : linha.slice(igual + 1).trim();
    const antes = anteriores.find((v) => v.name === name);
    if (value === "" && antes?.valueRedacted === true) {
      return [{ name, value: "", sensitive: true, valueRedacted: true }];
    }
    // Every value goes to the secret store: a pasted key never sits in settings.json.
    return [{ name, value, sensitive: value !== "" }];
  });
}

export interface FormularioMcp {
  readonly destino: string;
  readonly variaveis: string;
  readonly clientId: string;
  readonly clientSecret: string;
}

export const formularioDe = (config: McpServerConfig | undefined): FormularioMcp => {
  const t = config?.transport;
  if (t === undefined) return { destino: "", variaveis: "", clientId: "", clientSecret: "" };
  return t.type === "stdio"
    ? {
        destino: [t.command, ...t.args].map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(" "),
        variaveis: textoDasVariaveis(t.env),
        clientId: "",
        clientSecret: "",
      }
    : {
        destino: t.url,
        variaveis: textoDasVariaveis(t.headers),
        clientId: t.oauth?.clientId ?? "",
        clientSecret: "",
      };
};

export type ErroDoFormulario =
  | { readonly erro: "destino" | "endereco" }
  | { readonly erro: "linha"; readonly linha: number };

/** The first line that is not `NAME=value`, counted from 1; blank lines are fine. */
const linhaErrada = (texto: string): number =>
  texto.split(/\r?\n/).findIndex((linha) => {
    const igual = linha.indexOf("=");
    return (
      linha.trim() !== "" && (igual < 0 || !MCP_VARIABLE_NAME.test(linha.slice(0, igual).trim()))
    );
  }) + 1;

/** The server to save, or why the form can't be saved yet. */
export function configDoFormulario(
  form: FormularioMcp,
  anterior: McpServerConfig | undefined,
): McpServerConfig | ErroDoFormulario {
  const destino = form.destino.trim();
  if (destino === "") return { erro: "destino" };
  const linha = linhaErrada(form.variaveis);
  if (linha > 0) return { erro: "linha", linha };
  const antes = anterior?.transport;
  let transport: McpServerTransport;
  if (eUrl(destino)) {
    const headersAntes = antes?.type === "http" ? antes.headers : [];
    const oauthAntes = antes?.type === "http" ? antes.oauth : undefined;
    const clientId = form.clientId.trim();
    const segredo = form.clientSecret.trim();
    transport = {
      type: "http",
      url: destino,
      headers: variaveisDoTexto(form.variaveis, headersAntes),
      ...(clientId === ""
        ? {}
        : {
            oauth: {
              clientId,
              ...(segredo !== ""
                ? { clientSecret: { value: segredo, sensitive: true } }
                : oauthAntes?.clientSecret !== undefined
                  ? { clientSecret: { value: "", sensitive: true, valueRedacted: true } }
                  : {}),
            },
          }),
    };
  } else {
    const [command = "", ...args] = partirComando(destino);
    if (command === "") return { erro: "destino" };
    transport = {
      type: "stdio",
      command,
      args,
      env: variaveisDoTexto(form.variaveis, antes?.type === "stdio" ? antes.env : []),
    };
  }
  if (mcpServerProblem(transport) === "url") return { erro: "endereco" };
  return { enabled: anterior?.enabled ?? true, transport };
}

/** The enabled providers' names, for «reaches». */
export const nomesDosFornecedores = (
  providers: ReadonlyArray<{
    readonly enabled: boolean;
    readonly displayName?: string | undefined;
    readonly driver: string;
  }>,
): ReadonlyArray<string> => [
  ...new Set(providers.filter((p) => p.enabled).map((p) => p.displayName ?? p.driver)),
];
