// JOCA: TAREFAS — what a call to the task service does, read from its method, path and body, and the
// names of the tasks already read, so a card can name one without asking the service for it.

/** `%5F` is `_`, as the service reads it. */
const descodificar = (texto: string) =>
  texto.replace(/%[0-9a-fA-F]{2}/g, (escape) =>
    String.fromCharCode(Number.parseInt(escape.slice(1), 16)),
  );

/** `_method`, `X-HTTP-Method-Override` and the like: what some services obey over the real method. */
const TROCA =
  /^(?:[_$]+(?:x[_-]?)?(?:http[_-]?)?method(?:[_-]?override)?|(?:x[_-]?)?(?:http[_-]?)?method[_-]?override|x[_-]?http[_-]?method)_*$/i;

/** A name as PHP reads it too: cut at NUL, `.`, space and `[` as `_`, and `x[]` as `x`. */
const trocaONome = (nome: string) => {
  const dito = nome.split("\0")[0]!.trimStart();
  return [dito.split("[")[0]!, dito.replace(/[ .[]/g, "_").replace(/\]/g, "")].some((n) =>
    TROCA.test(n),
  );
};

const FUNDO_MAX = 32;

const noCorpo = (valor: unknown, fundo: number): boolean => {
  if (typeof valor !== "object" || valor === null) return false;
  // Deeper than any real body: not read, so not sent.
  if (fundo > FUNDO_MAX) return true;
  return Object.entries(valor).some(
    ([nome, dentro]) => trocaONome(nome) || noCorpo(dentro, fundo + 1),
  );
};

/** Whether the address or the body asks the service to treat the call as another method. */
export const trocaDeMetodo = (caminho: string, corpo: unknown): boolean => {
  const onde = caminho.indexOf("?");
  const nomes = onde === -1 ? [] : caminho.slice(onde + 1).split("&");
  return (
    nomes.some((par) => trocaONome(descodificar(par.split("=")[0]!.replaceAll("+", " ")))) ||
    noCorpo(corpo, 0)
  );
};

const APAGA = /^(?:delete|remove|destroy)$/;
/** `delete-all`, `deleteMany`, `delete_batch`: a word that starts so, but not `deleted`. */
const COMECA_A_APAGAR = /(?:^|[^a-z0-9])(?:delete(?!d)|remove(?!d)|destroy(?!ed))/;
const ACABA_A_APAGAR = /(?:delete|remove|destroy)(?:\.[a-z0-9]+)?[^a-z0-9]*$/;

const comecaAApagar = (parte: string) =>
  COMECA_A_APAGAR.test(parte.replace(/([a-z0-9])(?=[A-Z])/g, "$1 ").toLowerCase());

/** One word is a command (`delete`, a path): in a sentence, the word is only text. */
const mandaApagar = (texto: string) => {
  const palavra = texto.trim();
  return (
    !/\s/.test(palavra) && (comecaAApagar(palavra) || ACABA_A_APAGAR.test(palavra.toLowerCase()))
  );
};

/** A batch says it in the body: `[{"method":"DELETE"}]`, `{"delete":[1,2]}`. */
const corpoManda = (valor: unknown, fundo: number): boolean => {
  if (typeof valor === "string") return mandaApagar(valor);
  // Deeper than this `trocaDeMetodo` already refuses the call.
  if (typeof valor !== "object" || valor === null || fundo > FUNDO_MAX) return false;
  return Object.entries(valor).some(
    ([nome, dentro]) => mandaApagar(nome) || corpoManda(dentro, fundo + 1),
  );
};

/** What a call searches for is only text, whatever word it is. */
const PROCURA = /^(?:q|query|search|term|keywords?)$/i;

/** The words of a query that may be telling the service what to do. */
const dizNaPergunta = (pergunta: string) =>
  pergunta.split("&").flatMap((par) => {
    const [nome = "", ...valores] = par
      .split("=")
      .map((parte) => descodificar(parte.replaceAll("+", " ")));
    if (!PROCURA.test(nome)) return [nome, ...valores];
    // `query=mutation { deleteTask }` is no search: GraphQL, read as one word.
    const valor = valores.join("=");
    return valor.includes("{") ? [nome, valor.replace(/\s+/g, "")] : [nome];
  });

/**
 * `DELETE`, or any call whose path, query or body says it deletes: some services delete with a
 * `GET`, or with a `POST` to `?action=delete`.
 */
export const apagaNoServico = (metodo: string, caminho: string, corpo?: unknown): boolean => {
  if (metodo === "DELETE") return true;
  const [morada = "", ...resto] = caminho.split("?");
  const partes = descodificar(morada).split("/").filter(Boolean);
  const pergunta = dizNaPergunta(resto.join("?"));
  return (
    partes.some(comecaAApagar) ||
    ACABA_A_APAGAR.test(partes.at(-1)?.toLowerCase() ?? "") ||
    pergunta.some((dito) => mandaApagar(dito)) ||
    corpoManda(corpo, 0)
  );
};

/** The names kept, by connection and task id; the oldest go first. */
const nomes = new Map<string, string>();
const NOMES_MAX = 1000;

/** Remembers each `{ id, title }` found in what the service answered about tasks, or only `so`. */
export const lembrarTarefas = (ligacao: string, valor: unknown, so?: string, fundo = 0): void => {
  if (typeof valor !== "object" || valor === null || fundo > 4) return;
  const { id, title } = valor as { readonly id?: unknown; readonly title?: unknown };
  if ((typeof id === "string" || typeof id === "number") && typeof title === "string") {
    if (so !== undefined && String(id) !== so) return;
    const chave = `${ligacao}\n${String(id)}`;
    nomes.delete(chave);
    nomes.set(chave, title.slice(0, 80));
    if (nomes.size > NOMES_MAX) nomes.delete(nomes.keys().next().value!);
    return;
  }
  for (const dentro of Object.values(valor)) lembrarTarefas(ligacao, dentro, so, fundo + 1);
};

const partesDe = (caminho: string) =>
  descodificar(caminho.split("?")[0]!).split("/").filter(Boolean);

/** Remembers what a `GET` read: a list of tasks, or the one asked for. `/tasks/labels` is neither. */
export const lembrarResposta = (ligacao: string, caminho: string, valor: unknown): void => {
  const [antes, ultima] = ["", ...partesDe(caminho)].slice(-2);
  if (ultima === "tasks") lembrarTarefas(ligacao, valor);
  else if (antes === "tasks") lembrarTarefas(ligacao, valor, ultima);
};

/** The name of the task a path deletes: `/tasks/<id>`, never something inside it. */
export const nomeDaTarefa = (ligacao: string, caminho: string): string | undefined => {
  const partes = partesDe(caminho);
  const onde = partes.lastIndexOf("tasks");
  const [id, depois, mais] = onde === -1 ? [] : partes.slice(onde + 1);
  if (id === undefined || mais !== undefined) return undefined;
  if (depois !== undefined && !APAGA.test(depois.toLowerCase())) return undefined;
  return nomes.get(`${ligacao}\n${id}`);
};
