/**
 * The files a call to a provider's own tools reads, changes or deletes, from its arguments. Closed:
 * a field a provider's tools are not known to take, or a known one in another shape, is told apart.
 */
import { diffFiles, maybeShortened } from "@t3tools/shared/approvalText";

import { registo } from "../assistente/reg/regras/classificar.ts";

type Regra =
  /** A path that is changed: both ends of a move are. */
  | "muda"
  | "le"
  /** A pattern of names, looked for from the folder the same call reads. */
  | "padrao"
  /** What is written, or looked for. */
  | "texto"
  /** A patch that names its files itself. */
  | "remendo"
  /** What was or will be written, maybe as a diff: the files it names count as said again. */
  | "diff"
  /** Paths the call already says in another field; one that is only here does not match. */
  | "repete"
  /** Whether it adds, changes, moves or deletes. */
  | "operacao"
  /** Numbers, options and labels: they change neither which file it is nor what is done to it. */
  | "marca"
  /** Reserved by ACP: nobody may read a meaning in it. */
  | "reservado"
  | { readonly cada: Tabela };
type Tabela = Readonly<Record<string, Regra>>;

export interface FicheirosDaChamada {
  readonly mudam: ReadonlyArray<string>;
  readonly apagam: ReadonlyArray<string>;
  readonly leem: ReadonlyArray<string>;
  /** Said again by the call itself. */
  readonly repetidos: ReadonlyArray<string>;
  readonly padroes: ReadonlyArray<string>;
  /** Fields nobody here knows, or not in the shape they are known in. */
  readonly desconhecidos: ReadonlyArray<string>;
}

const MUDANCA_ACP: Tabela = {
  operation: "operacao",
  path: "muda",
  oldPath: "muda",
  fileType: "marca",
  mimeType: "marca",
  _meta: "reservado",
};
/** What the ACP adapter adds to the arguments of a tool: see `permissionArguments`. */
const DO_ACP: Tabela = {
  operation: "operacao",
  locations: { cada: { path: "muda", line: "marca", _meta: "reservado" } },
  changes: {
    cada: {
      type: "marca",
      path: "muda",
      oldText: "texto",
      newText: "texto",
      changes: { cada: MUDANCA_ACP },
      patch: { cada: { format: "marca", text: "diff" } },
      _meta: "reservado",
    },
  },
};
const DO_ACP_A_LER: Tabela = {
  operation: "operacao",
  // `fs/read_text_file`, which the app itself does.
  path: "le",
  line: "marca",
  limit: "marca",
  locations: { cada: { path: "le", line: "marca", _meta: "reservado" } },
};

/** `packages/opencode/src/tool` at v1.3.15 and v1.18.0, `packages/core/src/tool/plugin` at v2.0.28. */
const FICHEIRO_DO_OPENCODE: Tabela = {
  filePath: "muda",
  movePath: "muda",
  relativePath: "repete",
  type: "operacao",
};
const DO_OPENCODE: ReadonlyArray<Tabela> = [
  { filePath: "muda", path: "muda", content: "texto", filepath: "muda", diff: "texto" },
  {
    filePath: "muda",
    path: "muda",
    oldString: "texto",
    newString: "texto",
    replaceAll: "marca",
    filepath: "muda",
    diff: "texto",
  },
  {
    filePath: "muda",
    edits: {
      cada: { filePath: "muda", oldString: "texto", newString: "texto", replaceAll: "marca" },
    },
    filepath: "muda",
    diff: "texto",
  },
  {
    patchText: "remendo",
    filepath: "repete",
    diff: "texto",
    files: { cada: FICHEIRO_DO_OPENCODE },
  },
];
const DO_OPENCODE_A_LER: ReadonlyArray<Tabela> = [
  { filePath: "le", path: "le", offset: "marca", limit: "marca" },
  { pattern: "padrao", path: "le", hidden: "marca", limit: "marca" },
  {
    pattern: "texto",
    path: "le",
    include: "padrao",
    literal: "marca",
    caseSensitive: "marca",
    limit: "marca",
  },
  // Its folder outside the project is asked about first; the command is a request of its own.
  { command: "texto", workdir: "le", description: "marca", timeout: "marca" },
];

/** The names in agy 1.5.16, and those `AntigravityProtocol.ts` already reads. */
const PEDACO_DO_ANTIGRAVITY: Tabela = {
  TargetContent: "texto",
  target_content: "texto",
  Target: "texto",
  ReplacementContent: "texto",
  replacement_content: "texto",
  Replacement: "texto",
  AllowMultiple: "marca",
  StartLine: "marca",
  start_line: "marca",
  EndLine: "marca",
  end_line: "marca",
};
const DO_ANTIGRAVITY: Tabela = {
  ...DO_ACP,
  ...PEDACO_DO_ANTIGRAVITY,
  TargetFile: "muda",
  target_file: "muda",
  AbsolutePath: "muda",
  absolute_path: "muda",
  Path: "muda",
  file_path: "muda",
  CodeContent: "texto",
  Content: "texto",
  ReplacementChunks: { cada: PEDACO_DO_ANTIGRAVITY },
  replacement_chunks: { cada: PEDACO_DO_ANTIGRAVITY },
  Edits: { cada: PEDACO_DO_ANTIGRAVITY },
  Overwrite: "marca",
  Instruction: "marca",
  Description: "marca",
  TargetLintErrorIds: "marca",
  ArtifactMetadata: { cada: { UserFacing: "marca", Summary: "marca" } },
  toolAction: "marca",
  toolSummary: "marca",
};
const DO_ANTIGRAVITY_A_LER: Tabela = {
  ...DO_ACP_A_LER,
  AbsolutePath: "le",
  absolute_path: "le",
  Path: "le",
  File: "le",
  file_path: "le",
  DirectoryPath: "le",
  SearchPath: "le",
  SearchDirectory: "le",
  Query: "texto",
  Pattern: "padrao",
  Includes: "padrao",
  StartLine: "marca",
  start_line: "marca",
  EndLine: "marca",
  end_line: "marca",
  toolAction: "marca",
  toolSummary: "marca",
};

/** The rest: only what their recorded sessions and the ACP adapter itself have shown. */
const TROCA: Tabela = {
  oldText: "texto",
  newText: "texto",
  old_string: "texto",
  new_string: "texto",
  oldString: "texto",
  newString: "texto",
};
const COMUM: Tabela = {
  ...DO_ACP,
  ...TROCA,
  path: "muda",
  filePath: "muda",
  file_path: "muda",
  oldPath: "muda",
  newPath: "muda",
  content: "texto",
  text: "texto",
  edits: { cada: TROCA },
  replaceAll: "marca",
  replace_all: "marca",
};
const COMUM_A_LER: Tabela = {
  ...DO_ACP_A_LER,
  filePath: "le",
  file_path: "le",
  offset: "marca",
  start_line: "marca",
  end_line: "marca",
  depth: "marca",
  explanation: "marca",
};

/** `sdk-tools.d.ts` of its SDK, and the tools older versions had. */
const DO_CLAUDE: Readonly<Record<string, Tabela>> = {
  Write: { file_path: "muda", content: "texto" },
  Edit: { file_path: "muda", old_string: "texto", new_string: "texto", replace_all: "marca" },
  MultiEdit: {
    file_path: "muda",
    edits: { cada: { old_string: "texto", new_string: "texto", replace_all: "marca" } },
  },
  NotebookEdit: {
    notebook_path: "muda",
    new_source: "texto",
    cell_id: "marca",
    cell_type: "marca",
    edit_mode: "marca",
  },
  Read: {
    file_path: "le",
    offset: "marca",
    limit: "marca",
    pages: "marca",
    allow_large: "marca",
  },
  NotebookRead: { notebook_path: "le", cell_id: "marca" },
  LS: { path: "le", ignore: "marca" },
  Glob: { pattern: "padrao", path: "le" },
  Grep: {
    pattern: "texto",
    path: "le",
    glob: "padrao",
    output_mode: "marca",
    "-A": "marca",
    "-B": "marca",
    "-C": "marca",
    "-i": "marca",
    "-n": "marca",
    "-o": "marca",
    context: "marca",
    type: "marca",
    head_limit: "marca",
    offset: "marca",
    multiline: "marca",
  },
};

/** One of the tools the call may be: its provider does not always say which. */
const tabelasDe = (fornecedor: string, soLe: boolean): ReadonlyArray<Tabela> => {
  switch (fornecedor) {
    case "opencode":
      return soLe ? DO_OPENCODE_A_LER : DO_OPENCODE;
    case "antigravity":
      return [soLe ? DO_ANTIGRAVITY_A_LER : DO_ANTIGRAVITY];
    default:
      return [soLe ? COMUM_A_LER : COMUM];
  }
};

const OPERACOES: ReadonlySet<string> = new Set([
  "add",
  "copy",
  "delete",
  "edit",
  "modify",
  "move",
  "read",
  "search",
  "update",
]);

interface Leitura {
  readonly mudam: Array<string>;
  readonly apagam: Array<string>;
  readonly leem: Array<string>;
  readonly repetidos: Array<string>;
  readonly padroes: Array<string>;
  readonly desconhecidos: Array<string>;
}
const nova = (): Leitura => ({
  mudam: [],
  apagam: [],
  leem: [],
  repetidos: [],
  padroes: [],
  desconhecidos: [],
});

const vazio = (valor: unknown): boolean =>
  valor === undefined ||
  valor === null ||
  valor === "" ||
  (typeof valor === "object" && Object.keys(valor).length === 0);

const eMarca = (valor: unknown): boolean =>
  /^(?:string|number|boolean)$/u.test(typeof valor) ||
  (Array.isArray(valor) && valor.every((um) => typeof um === "string" || typeof um === "number"));

/** Some readers take the header of a file with blanks before it, so here it is one too. */
const CABECALHO = /^\s*\*\*\*\s*(Add File|Update File|Delete File|Move to)\s*:(.*)$/iu;
const FORA_DO_FICHEIRO = /^\s*\*\*\* (?:Begin Patch|End Patch|End of File)\s*$/u;

/** The files a patch names; null when a line of it is a header nobody here knows, or it has none. */
const doRemendo = (texto: string): Pick<Leitura, "mudam" | "apagam"> | null => {
  const [mudam, apagam]: [Array<string>, Array<string>] = [[], []];
  for (const linha of texto.split("\n")) {
    if (!/^\s*\*\*\*/u.test(linha) || FORA_DO_FICHEIRO.test(linha)) continue;
    const [, verbo, caminho = ""] = CABECALHO.exec(linha) ?? [];
    if (verbo === undefined || caminho.trim() === "") return null;
    // After the blank that is always there, one more may be a letter of the name.
    const nome = caminho.replace(/^ /u, "").replace(/\r$/u, "");
    (/^delete/iu.test(verbo) ? apagam : mudam).push(...new Set([nome.trim(), nome]));
  }
  return mudam.length + apagam.length === 0 ? null : { mudam, apagam };
};

/** A path cut short is not known: what is left of it may be another file. */
const eCaminho = (valor: unknown): valor is string =>
  typeof valor === "string" &&
  valor.trim() !== "" &&
  !/[\0\n\r]/u.test(valor) &&
  !maybeShortened(valor);

/** `a/x` and `b/x` in a diff are both `x`; the empty side of a new or deleted file is no file. */
const doDiff = (texto: string): ReadonlyArray<string> =>
  diffFiles(texto)
    .names.map((nome) => nome.replace(/^"(.*)"$/u, "$1").replace(/^[ab]\//u, ""))
    .filter((nome) => nome !== "/dev/null");

const ler = (
  dado: Record<string, unknown>,
  tabela: Tabela,
  saida: Leitura,
  aApagar: boolean,
  dentro: string,
): void => {
  const campos = Object.entries(dado).filter(([, valor]) => !vazio(valor));
  const dita = campos.find(
    ([nome]) => Object.hasOwn(tabela, nome) && tabela[nome] === "operacao",
  )?.[1];
  const apaga = dita === undefined ? aApagar : dita === "delete";
  for (const [nome, valor] of campos) {
    const regra = Object.hasOwn(tabela, nome) ? tabela[nome] : undefined;
    const porSaber = () => saida.desconhecidos.push(`${dentro}${nome}`);
    if (regra === undefined) {
      porSaber();
    } else if (typeof regra === "object") {
      // One of them may come without its list.
      for (const um of Array.isArray(valor) ? valor : [valor]) {
        const parte = registo(um);
        if (parte === undefined || Array.isArray(um)) porSaber();
        else ler(parte, regra.cada, saida, apaga, `${dentro}${nome}.`);
      }
    } else if (regra === "muda" || regra === "le") {
      if (!eCaminho(valor)) porSaber();
      else (regra === "le" ? saida.leem : apaga ? saida.apagam : saida.mudam).push(valor);
    } else if (regra === "padrao") {
      for (const um of Array.isArray(valor) ? valor : [valor]) {
        if (eCaminho(um)) saida.padroes.push(um);
        else porSaber();
      }
    } else if (regra === "repete") {
      if (!eCaminho(valor)) porSaber();
      else saida.repetidos.push(...valor.split(", "));
    } else if (regra === "operacao") {
      if (typeof valor !== "string" || !OPERACOES.has(valor)) porSaber();
    } else if (regra === "remendo" || regra === "texto" || regra === "diff") {
      if (typeof valor !== "string") {
        porSaber();
        continue;
      }
      if (regra === "diff") saida.repetidos.push(...doDiff(valor));
      // A patch may come where a text was expected, and then its files count as well.
      if (regra !== "remendo" && !valor.split("\n").some((linha) => CABECALHO.test(linha)))
        continue;
      const lido = doRemendo(valor);
      if (lido === null) {
        porSaber();
      } else {
        saida.mudam.push(...lido.mudam);
        saida.apagam.push(...lido.apagam);
      }
    } else if (regra === "marca" && !eMarca(valor)) {
      porSaber();
    }
  }
};

const unicos = (leitura: Leitura): FicheirosDaChamada => ({
  mudam: [...new Set(leitura.mudam)],
  apagam: [...new Set(leitura.apagam)],
  leem: [...new Set(leitura.leem)],
  repetidos: [...new Set(leitura.repetidos)],
  padroes: [...new Set(leitura.padroes)],
  desconhecidos: [...new Set(leitura.desconhecidos)],
});

const comTabelas = (
  args: Record<string, unknown>,
  tabelas: ReadonlyArray<Tabela>,
): FicheirosDaChamada => {
  const lidas = tabelas.map((tabela) => {
    const saida = nova();
    ler(args, tabela, saida, false, "");
    return unicos(saida);
  });
  // The tool it fits; with none, the one it is nearest to, for the paths and the names to show.
  return lidas.toSorted((a, b) => a.desconhecidos.length - b.desconhecidos.length)[0]!;
};

export const ficheirosDaChamada = (
  fornecedor: string,
  soLe: boolean,
  args: Record<string, unknown>,
): FicheirosDaChamada => comTabelas(args, tabelasDe(fornecedor, soLe));

/** The same for Claude's own tools, which come with their name; null for one that takes no file. */
export const ficheirosDoClaude = (
  ferramenta: string,
  args: Record<string, unknown>,
): FicheirosDaChamada | null => {
  const tabela = Object.hasOwn(DO_CLAUDE, ferramenta) ? DO_CLAUDE[ferramenta] : undefined;
  return tabela === undefined ? null : comTabelas(args, [tabela]);
};
