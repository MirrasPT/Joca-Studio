/**
 * The words of the permission card, in the language of the app. The rules write what they found in
 * Portuguese; here it is said in English for whoever chose it. Names between «» and whatever is
 * code stay as they are. Pure.
 */
import type { Lingua } from "../gasto/frases.ts";
import { registo } from "../assistente/reg/regras/classificar.ts";
import { limparSegredos } from "../assistente/reg/segredos.ts";
import { barras } from "./caminhos.ts";
import type { Pagina } from "./comprar.ts";

// A name taken out of the text while it is translated, so its own words are left alone.
const N = String.raw`(\u0000\d+\u0000)`;
const FRASES: ReadonlyArray<readonly [RegExp, string]> = (
  [
    [`Enviar para o branch principal ${N}`, "Push to the main branch $1"],
    [`Enviar ${N} para um repositório público: ${N}`, "Push $1 to a public repository: $2"],
    [`Enviar ${N} para um repositório público`, "Push $1 to a public repository"],
    [`Enviar ${N} para ${N}`, "Push $1 to $2"],
    [`Enviar para ${N}`, "Push to $1"],
    [`Enviar ${N}`, "Push $1"],
    [
      "Enviar para o GitHub sem se saber ao certo para que branch",
      "Push to GitHub, to a branch that could not be told for sure",
    ],
    [
      "Enviar para o GitHub sem se ver para que branch",
      "Push to GitHub, to a branch that could not be seen",
    ],
    [", sem se saber qual é o branch principal", ", not knowing which branch is the main one"],
    [`Publicar a versão ${N}`, "Publish version $1"],
    [`Publicar ${N} em ${N}`, "Publish $1 in $2"],
    [`Publicar ${N}`, "Publish $1"],
    [`Juntar ${N} ao branch principal ${N}`, "Merge $1 into the main branch $2"],
    ["Juntar um pull request", "Merge a pull request"],
    ["Juntar branches numa pasta desconhecida", "Merge branches in an unknown folder"],
    [`Apagar o branch ${N} no GitHub`, "Delete the branch $1 on GitHub"],
    [`Apagar ${N} no GitHub ou no Git`, "Delete $1 on GitHub or in Git"],
    [`Apagar ${N} no GitHub`, "Delete $1 on GitHub"],
    ["Escrever no GitHub sem dizer em que branch", "Write to GitHub without saying which branch"],
    [`Escrever no branch principal ${N}`, "Write to the main branch $1"],
    [`Escrever em ${N}`, "Write to $1"],
    [", um repositório público", ", a public repository"],
    [
      `Pedido por um programa em segundo plano, não pelo chat, na pasta ${N}`,
      "Asked by a program in the background, not by the chat, in the folder $1",
    ],
    [`O ${N} serve para a próxima tentativa dele`, "Your yes is for its next attempt"],
    [
      "Mexer no GitHub sem dizer ao certo em que branch",
      "Change GitHub without saying for sure which branch",
    ],
    [`Mexer no Git pelo atalho ${N}`, "Change Git through the shortcut $1"],
    [String.raw`\(a versão que sair dos testes\)`, "(the version that comes out of the tests)"],
    [String.raw`versão (?=[0-9a-f]{7}\b)`, "version "],
    [`e abrir o pull request ${N} em `, "and open the pull request $1 in "],
    [`e abrir o pull request ${N}`, "and open the pull request $1"],
    [
      String.raw`o pull request (#\d+)( de \S+)? está para se juntar sozinho: estes commits entram sozinhos em ${N}`,
      "pull request $1$2 is set to merge by itself: these commits go into $3 on their own",
    ],
    [`${N} é um branch principal`, "$1 is a main branch"],
    [
      "não se sabe qual é o branch principal deste repositório",
      "nobody can tell which branch is the main one here",
    ],
    [
      "o repositório é público: qualquer pessoa vê o que enviares",
      "the repository is public: anyone sees what is pushed",
    ],
    ["não se sabe se o repositório é público", "nobody can tell whether the repository is public"],
    [
      String.raw`o pull request abre noutro repositório, (\S+?)(?=,|;|\.\s)`,
      "the pull request opens in another repository, $1",
    ],
    [", que é público: qualquer pessoa vê", ", which is public: anyone sees it"],
    [", que não se sabe se é público", ", and nobody can tell whether it is public"],
    ["voltar a correr uma verificação que publica:", "Run again a check that publishes:"],
    [`Entrar em um site com a conta ${N}`, "Sign in to a site with the account $1"],
    [`Entrar em (\\S+) com a conta ${N}`, "Sign in to $1 with the account $2"],
    ["Entrar em um site com a palavra-passe guardada", "Sign in to a site with the saved password"],
    [
      String.raw`Entrar em (\S+) com a palavra-passe guardada`,
      "Sign in to $1 with the saved password",
    ],
    [", com a palavra-passe guardada", ", with the saved password"],
    [`Usar ${N} no computador`, "Use $1 on the computer"],
    [
      `Ficar com o teu rato até 30 segundos, em ${N}, para `,
      "Take your mouse for up to 30 seconds, in $1, to ",
    ],
    [`carregar na tecla (\\S+) com ${N} escolhido`, "press the key $1 with $2 selected"],
    [String.raw`carregar na tecla (\S+)`, "press the key $1"],
    ["correr código que compra", "run code that buys"],
    ["correr código numa página de compra", "run code on a shopping page"],
    ["enviar um formulário numa página de compra", "submit a form on a shopping page"],
    [String.raw`carregar em (\S+) numa página de compra`, "press $1 on a shopping page"],
    [`carregar (duas vezes )?em ${N}`, "press $1$2"],
    ["carregar duas vezes em um botão sem nome", "press twice a button without a name"],
    ["carregar em um botão sem nome", "press a button without a name"],
    [
      "carregar (?:duas vezes )?num sítio que não consegui ler",
      "press something that could not be read",
    ],
    [String.raw`abrir (?=https?://)`, "open "],
    [`Mudar o ficheiro ${N}`, "Change the file $1"],
    [`Apagar o ficheiro ${N}`, "Delete the file $1"],
    [`Mudar tudo o que há em ${N}`, "Change everything in $1"],
    [`Apagar tudo o que há em ${N}`, "Delete everything in $1"],
    [
      `Mudar o que quiser em ${N} até acabar esta resposta`,
      "Change anything in $1 until this answer ends",
    ],
    ["Mudar ficheiros sem dizer quais", "Change files without saying which"],
    ["Ler ficheiros sem dizer quais", "Read files without saying which"],
    [
      `Mudar ficheiros com campos que o Joca Studio não conhece: ${N}`,
      "Change files, with fields Joca Studio does not know: $1",
    ],
    [
      `Ler ficheiros com campos que o Joca Studio não conhece: ${N}`,
      "Read files, with fields Joca Studio does not know: $1",
    ],
    [
      `Mudar ficheiros sem o pedido bater certo com os argumentos: ${N}`,
      "Change files, and the request does not match its arguments: $1",
    ],
    [
      `Ler ficheiros sem o pedido bater certo com os argumentos: ${N}`,
      "Read files, and the request does not match its arguments: $1",
    ],
    [`Ler ${N}`, "Read $1"],
    ["Ler um ficheiro que não se sabe qual é", "Read a file, and nobody can tell which"],
    ["Correr um comando que não se sabe qual é", "Run a command, and nobody can tell which"],
    ["Usar a rede, sem dizer para onde", "Use the network, without saying for what"],
    ["Mudar um ficheiro que não se sabe qual é", "Change a file, and nobody can tell which"],
    ["Abrir o browser", "Open the browser"],
    ["Ver a página", "See the page"],
    ["Carregar num ponto da página", "Press a point of the page"],
    [`Escrever (\\d+) caracteres em ${N}`, "Type $1 characters in $2"],
    [String.raw`Escrever (\d+) caracteres na página`, "Type $1 characters in the page"],
    [`Escolher uma opção em ${N}`, "Choose an option in $1"],
    ["Pôr na página os ficheiros", "Put these files in the page:"],
    ["Mexer na página", "Move around the page"],
    ["Correr código na página", "Run code in the page"],
    ["Gravar a página", "Record the page"],
    ["Mudar o aspeto da página", "Change how the page looks"],
    ["Responder a uma janela da página", "Answer a dialog of the page"],
    // JOCA: TAREFAS
    [`Ler as tarefas abertas no serviço ${N}`, "Read the open tasks in $1"],
    [`Ler no serviço ${N}: `, "Read in $1: "],
    [`Criar ou mudar no serviço ${N}: ${N} com ${N}`, "Create or change in $1: $2 with $3"],
    [`Criar ou mudar no serviço ${N}: `, "Create or change in $1: "],
    [`Mudar no serviço ${N}: ${N} com ${N}`, "Change in $1: $2 with $3"],
    [`Mudar no serviço ${N}: `, "Change in $1: "],
    [`Apagar a tarefa ${N} no serviço ${N}: ${N} com ${N}`, "Delete the task $1 in $2: $3 with $4"],
    [`Apagar a tarefa ${N} no serviço ${N}: `, "Delete the task $1 in $2: "],
    [`Apagar no serviço ${N}: ${N} com ${N}`, "Delete in $1: $2 with $3"],
    [`Apagar no serviço ${N}: `, "Delete in $1: "],
    [String.raw` em (?=https?://|\u0000)`, " in "],
    [` de (?=${N})`, " of "],
  ] satisfies ReadonlyArray<readonly [string, string]>
).map(([padrao, ingles]) => [new RegExp(padrao, "giu"), ingles] as const);

/** Only the app's own sentences: `Bash: …` is a command, and is shown as it was written. */
const E_CODIGO = /^[\w.-]+: /u;

/** The same sentence in the language of the person. */
export const naLingua = (texto: string, lingua: Lingua): string => {
  if (lingua === "pt" || E_CODIGO.test(texto)) return texto;
  const nomes: Array<string> = [];
  const guardar = (nome: string) => `\u0000${nomes.push(nome) - 1}\u0000`;
  // The command at the end of a Git sentence, whatever it starts with: only the versions are ours.
  const comando = / \((?!a versão que |versão [0-9a-f]{7}\)).*\)$/su.exec(
    texto.replace(/«[^»]*»/gu, (nome) => "_".repeat(nome.length)),
  );
  const resto = comando === null ? "" : texto.slice(comando.index);
  let frase = (comando === null ? texto : texto.slice(0, comando.index)).replace(
    /«[^»]*»/gu,
    guardar,
  );
  for (const [padrao, ingles] of FRASES) {
    frase = frase.replace(padrao, (inteiro, ...partes: ReadonlyArray<unknown>) => {
      const dito = ingles.replace(/\$(\d)/gu, (_, numero) =>
        String(partes[Number(numero) - 1] ?? "").replace("duas vezes ", "twice "),
      );
      return inteiro.startsWith(" ") || !/^\p{Lu}/u.test(inteiro)
        ? dito
        : dito.charAt(0).toUpperCase() + dito.slice(1);
    });
  }
  const dita = frase.replace(/\u0000(\d+)\u0000/gu, (_, indice) => nomes[Number(indice)]!);
  return `${dita.charAt(0).toUpperCase()}${dita.slice(1)}${resto}`;
};

/** Clean before it is cut: in a piece of a secret nobody recognises it. */
const cortar = (original: string, maximo: number) => {
  const texto = limparSegredos(original);
  return texto.length <= maximo ? texto : `${texto.slice(0, maximo)}…`;
};

/** The address without what may be private in it. */
const morada = (url: string) => cortar(url.replace(/[?#].*$/u, ""), 100);

/** What the model wrote, as one quoted piece: no way out of the quotes and nothing hidden. */
const citar = (texto: string, maximo: number) =>
  `«${cortar(
    limparSegredos(texto)
      .replace(/[\p{Cc}\p{Cf}]/gu, "")
      .replace(/[«»]/gu, "'"),
    maximo,
  )}»`;

// JOCA: TAREFAS
/** What a call to the task service is about to do. */
export const dizerTarefas = (pedido: {
  readonly servico: string;
  readonly ferramenta: string;
  readonly metodo: string;
  readonly caminho: string;
  readonly corpo: unknown;
  readonly apaga: boolean;
  readonly tarefa?: string | undefined;
}): string => {
  const { ferramenta, metodo, caminho, corpo, apaga, tarefa } = pedido;
  const servico = `no serviço ${citar(pedido.servico, 60)}`;
  if (ferramenta === "tasks_list") return `Ler as tarefas abertas ${servico}.`;
  const verbo = apaga
    ? tarefa === undefined
      ? "Apagar"
      : `Apagar a tarefa ${citar(tarefa, 80)}`
    : metodo === "GET"
      ? "Ler"
      : metodo === "POST"
        ? "Criar ou mudar"
        : "Mudar";
  const com = corpo === undefined ? "" : ` com ${citar(JSON.stringify(corpo) ?? "", 120)}`;
  return `${verbo} ${servico}: ${citar(`${metodo} ${caminho}`, 150)}${com}.`;
};

/** What a tool of the browser does, in words; null for one that is not known here. */
export const dizerBrowser = (
  ferramenta: string,
  argumentos: unknown,
  {
    nomesPorRef,
    pagina,
  }: {
    readonly nomesPorRef?: ReadonlyMap<string, string> | undefined;
    readonly pagina?: Pagina | undefined;
  },
): string | null => {
  const args = registo(argumentos) ?? {};
  const onde = /^https?:/iu.test(pagina?.url ?? "") ? ` em ${morada(pagina!.url)}` : "";
  const nomeDe = (valor: unknown) => {
    if (typeof valor !== "string" || valor === "") return null;
    const ref = /^\s*aria-ref=(\S+)\s*$/u.exec(valor)?.[1];
    return `«${cortar((ref === undefined ? valor : nomesPorRef?.get(ref)) ?? valor, 80)}»`;
  };
  const dito = ((): string | null => {
    switch (ferramenta) {
      case "preview_open":
      case "preview_navigate":
        return typeof args.url === "string" ? `Abrir ${morada(args.url)}` : "Abrir o browser";
      case "preview_snapshot":
      case "preview_status":
      case "preview_wait_for":
        return `Ver a página${onde}`;
      case "preview_evaluate":
        return `Correr código na página${onde}: «${cortar(String(args.expression ?? ""), 120)}»`;
      case "preview_recording_start":
      case "preview_recording_stop":
        return `Gravar a página${onde}`;
      case "preview_resize":
      case "preview_set_appearance":
        return "Mudar o aspeto da página";
      case "preview_dialog":
        return `Responder a uma janela da página${onde}`;
      case "preview_act": {
        const alvo = nomeDe(args.locator) ?? nomeDe(args.selector);
        switch (args.action) {
          case "click":
            return alvo === null
              ? `Carregar num ponto da página${onde}`
              : `Carregar em ${alvo}${onde}`;
          case "type": {
            const letras = typeof args.text === "string" ? args.text.length : 0;
            return `Escrever ${letras} caracteres ${alvo === null ? "na página" : `em ${alvo}`}${onde}`;
          }
          case "press": {
            const teclas = [
              ...(Array.isArray(args.modifiers) ? args.modifiers : []),
              args.key === " " ? "Space" : args.key,
            ];
            return `Carregar na tecla ${teclas.join("+")}${onde}`;
          }
          case "select":
            return alvo === null ? null : `Escolher uma opção em ${alvo}${onde}`;
          case "upload":
            return `Pôr na página os ficheiros ${(Array.isArray(args.paths) ? args.paths : [])
              .map((caminho) => `«${String(caminho)}»`)
              .join(", ")}${onde}`;
          case "hover":
          case "scroll":
            return `Mexer na página${onde}`;
          default:
            return null;
        }
      }
      default:
        return null;
    }
  })();
  return dito === null ? null : cortar(dito, 299);
};

/** The last part of a path: the name one gives a folder. */
const nomeDaPasta = (pasta: string) => pasta.split(/[\\/]/u).findLast((parte) => parte !== "");

const mesma = (a: string, b: string) => {
  const normal = (pasta: string) => {
    const escrita = barras(pasta).replace(/(?<=.)\/+$/u, "");
    return /^[a-z]:/iu.test(escrita) ? escrita.toLowerCase() : escrita;
  };
  return normal(a) === normal(b);
};

/**
 * What the card says ahead of the action: which bot or routine asks, and the folder it acts in.
 * The chat's own folder goes by its name; any other is written whole.
 */
export const antesDaAcao = (
  lingua: Lingua,
  {
    papel,
    titulo,
    pasta,
    pastaDoChat,
    pastaDoAssistente,
    pastaDoSempre = null,
    projetoTodo = false,
    sempre: podeSempre = false,
    oQueFica = null,
    inteiro = false,
  }: {
    readonly papel: "main" | "routine" | "bot" | "other";
    readonly titulo: string;
    readonly pasta: string | null;
    readonly pastaDoChat: string | null;
    /** Named after an identifier, so it is told as what it is. */
    readonly pastaDoAssistente: string | null;
    /** All that an «always» would cover, whatever the command says. */
    readonly pastaDoSempre?: string | null;
    /** An «always» for one command of a tool of its project. */
    readonly projetoTodo?: boolean;
    /** What an «always» keeps, when it is neither for a folder nor for a project. */
    readonly oQueFica?: string | null;
    /** The card offers an «always», which from a bot is for more than the bot. */
    readonly sempre?: boolean;
    /** Nothing cut: for the whole request, beside the short one. */
    readonly inteiro?: boolean;
  },
): ReadonlyArray<string> => {
  const nome = inteiro ? titulo : cortar(titulo, 60);
  const quem =
    titulo === "" || (papel !== "routine" && papel !== "bot")
      ? null
      : papel === "routine"
        ? lingua === "pt"
          ? `Pedido pela rotina «${nome}».`
          : `Asked by the routine «${nome}».`
        : lingua === "pt"
          ? `Pedido pelo bot «${nome}».`
          : `Asked by the bot «${nome}».`;
  const onde =
    pasta === null
      ? null
      : `${lingua === "pt" ? "Pasta" : "Folder"}: ${
          pastaDoAssistente !== null && mesma(pasta, pastaDoAssistente)
            ? lingua === "pt"
              ? "a do assistente"
              : "the assistant's own"
            : pastaDoChat !== null && mesma(pasta, pastaDoChat)
              ? (nomeDaPasta(pasta) ?? pasta)
              : inteiro || pasta.length <= 90
                ? pasta
                : `…${pasta.slice(-90)}`
        }.`;
  const sempre =
    pastaDoSempre === null
      ? projetoTodo
        ? lingua === "pt"
          ? "«Para sempre» vale só para este comando, neste projeto."
          : "“From now on” is only for this command in this project."
        : oQueFica === null
          ? null
          : lingua === "pt"
            ? `«Para sempre» deixa ${oQueFica}, sem voltar a perguntar.`
            : `“From now on” lets it ${oQueFica} without asking again.`
      : `${lingua === "pt" ? "«Para sempre» vale para tudo em" : "“From now on” covers everything in"}: ${
          inteiro || pastaDoSempre.length <= 90 ? pastaDoSempre : `…${pastaDoSempre.slice(-90)}`
        }.`;
  const deQuem =
    papel !== "bot" || !podeSempre
      ? null
      : lingua === "pt"
        ? "«Para sempre» vale para o assistente e todos os bots dele."
        : "“From now on” is for the assistant and all its bots.";
  return [quem, onde, sempre, deQuem].filter((parte) => parte !== null);
};
