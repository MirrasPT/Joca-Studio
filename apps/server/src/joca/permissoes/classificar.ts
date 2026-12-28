/**
 * What an assistant's tool call needs permission for. Pure. A call can need several things
 * (`rm x && git push`), so this returns all of them; none means it reads or works locally.
 * It only stops what it recognises: it is no barrier against an agent that hides what it does.
 */
import { JOCA_REQUEST_MAX, type JocaCapability } from "@t3tools/contracts";

import {
  descrever,
  FERRAMENTAS_DE_LEITURA_DO_CLAUDE,
  normalizarNome,
  PADROES_DO_GWS,
  PREFIXO_DE_LEITURA,
  PREFIXO_T3_NO_CLAUDE,
  registo,
  TIPOS_DAS_FERRAMENTAS_T3,
  tipoDoNome,
} from "../assistente/reg/regras/classificar.ts";
import { limparArgumentos, limparSegredos } from "../assistente/reg/segredos.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { comandosDaChamada, nestaMaquina } from "../comandos/chamada.ts";
import { curingaSimples, temCuringa } from "../comandos/curinga.ts";
import { type Corrida, lerComando, type OndeCorre, type Pasta } from "../comandos/ler.ts";
import type { Shell } from "../comandos/palavras.ts";
import { DE_WINDOWS, naRede } from "../comandos/pasta.ts";
import { temporariasDo } from "../comandos/temporarias.ts";
import { eAntevisao, projetoDaAntevisao, publicacao, temOpcao } from "../comandos/publicar.ts";
import { normalizarPrograma } from "../computador/programas.ts";
import { dizerBrowser, dizerTarefas } from "./cartao.ts";
import {
  APAGA_ESCONDIDO,
  apagaFora,
  caminhoReal,
  comBarras,
  dentroDe,
  eRaiz,
  ficamDentro,
  lugaresDe,
  reaisDe,
  semFicheiro,
} from "./caminhos.ts";
import { compra, destinoQueCompra, palavrasDoEndereco, type Pagina } from "./comprar.ts";
import {
  casaDe,
  eGuiaoDeProjeto,
  escreveEscondido,
  oQueEscreve,
  oQueLaEsta,
  oQueMuda,
} from "./escrever.ts";
import { type Conteudos, conteudosDe } from "./guioes.ts";
import { desfaz, DESFAZ_ESCONDIDO } from "./desfazer.ts";
import { DINHEIRO_ESCONDIDO, mexeEmDinheiro, mexeEmDinheiroNoTerminal } from "./dinheiro.ts";
import { enviaEscondido, enviaPorOutraVia, SERVICO_DE_EMAIL } from "./enviar.ts";
import { comOrcamento, type Relogio, seForDemais } from "./orcamento.ts";
import { MOTIVO_COMPRIDO, MOTIVO_LINHA_DA_APP, MOTIVO_TROCA_DE_METODO } from "./frases.ts";
import { lerDestinatarios, lerDestinatariosDoComando } from "./destinatarios.ts";
import { ficheirosDaChamada, ficheirosDoClaude } from "./ficheirosDaChamada.ts";
import { LER_CHAVES, type OndePercebe, perceber, POR_LER } from "./perceber.ts";
import { perceberPowerShell } from "./perceberPowerShell.ts";
import { ALVO_DE_LIGAR, ALVO_DE_MUDAR, ligacaoVisivel } from "../tarefas/ligacao.ts";
import { apagaNoServico, nomeDaTarefa, trocaDeMetodo } from "../tarefas/pedido.ts";
import {
  comandoProtegido,
  mandaNaApp,
  montaCaminho,
  podeTerChaves,
  type DadosDaApp,
  ferramentaProtegida,
  temProibidas,
  PROTEGIDO,
  SINAIS,
  SINAIS_DE_FICHEIROS,
  soFala,
  textoProtegido,
} from "./protegido.ts";
import { SEM_PEDIR } from "./semPedir.ts";
import { achaLaFora, mudaNoServidor } from "./servidores.ts";

export interface Necessidade {
  readonly capability: JocaCapability;
  readonly target: string;
  readonly descricao: string;
  /** For `send`: who receives it, or null when it could not be read (counts as someone new). */
  readonly destinatarios?: ReadonlyArray<string> | null;
  /** Asks nobody; only a «never» stops it. The GitHub rule says when the owner has to be asked. */
  readonly livre?: true;
  /** The files it names, and what is in them: a «yes» is for a script as it was. */
  readonly conteudos?: ReadonlyArray<string>;
  /** It runs a file nobody could find: no «yes» is kept for it. */
  readonly porVer?: true;
  /** There was too much to look at, so what it does is not known: no «yes» is kept for it either. */
  readonly cortada?: true;
  /** Not all of the call is known: a «yes» would be for any other that looks the same. */
  readonly porDizer?: true;
  /** It runs a file that was read, and that one may run others. */
  readonly guiao?: true;
  /** The files it may run, when it runs one that was read. */
  readonly corre?: ReadonlyArray<string>;
  /** The folder whose files it deletes or writes over; none when it is not one that was seen. */
  readonly pasta?: string | undefined;
}

export type Classificada =
  | {
      readonly tipo: "protegida";
      readonly descricao: string;
      /** What to tell the agent, when it is not about the app's data. */
      readonly motivo?: string;
    }
  | { readonly tipo: "precisa"; readonly de: ReadonlyArray<Necessidade> };

export interface Contexto {
  readonly nomesPorRef?: ReadonlyMap<string, string> | undefined;
  /** The assistant's folder, the chat's working folder and the temporary one. */
  readonly pastas: ReadonlyArray<string>;
  /** The folder of the chat's project, which an «always» for another server's tool stays in. */
  readonly projeto?: string | null | undefined;
  /** The page the chat's browser was last seen on. */
  readonly pagina?: Pagina | undefined;
  /** The app's own files, which no assistant reaches. */
  readonly dados?: DadosDaApp | undefined;
  /**
   * Only what is read whole goes ahead without asking. Every assistant and its bots, except the one
   * from the app of before. `projeto`: the folder a bot works in; null in the assistant's own chat.
   */
  readonly estrito?: { readonly projeto: string | null } | undefined;
  /** The time this server has for its decisions; without it only the looks are counted. */
  readonly relogio?: Relogio | undefined;
  /** See `OndePercebe`. */
  readonly emCurso?: OndePercebe["emCurso"];
}

const ORDEM: ReadonlyArray<JocaCapability> = ["pay", "buy", "delete", "publish", "send", "access"];

/** Of the providers' own services: what the GitHub rule leaves to an assistant's permissions. */
const PUBLICA_NO_GITHUB =
  /^gh\s.*?\b(?:(?:issue|pr)\s+(?:create|comment|edit|close|reopen|merge|review)|(?:release|repo)\s+(?:create|edit|upload))\b|^gh\s.*\bapi\b.*(?:-X|--method)[\s=]*(?:POST|PUT|PATCH|DELETE)\b/iu;
const APAGA_NO_GITHUB = /^(?:issue|gist|secret|variable|run|label|cache)$/;
export const ENVIA_ESCONDIDO = /\bsendmail\b|Send-MailMessage|\bmail\s+-s\b/iu;

/** The folder that has both, when each one is known. */
const juntarPastas = (a: string | undefined, b: string | undefined): string | undefined => {
  if (a === undefined || b === undefined || dentroDe(b, a, true)) return b === undefined ? b : a;
  let ate = b;
  while (!dentroDe(a, ate, true)) {
    const acima = ate.slice(0, Math.max(ate.lastIndexOf("/"), 0));
    if (acima === "" || acima === ate) return undefined;
    ate = acima;
  }
  return ate;
};

/** One of each, in the order they are asked; what must be asked wins over the same thing `livre`. */
export const unicas = (de: ReadonlyArray<Necessidade>): ReadonlyArray<Necessidade> => {
  const vistas = new Map<string, Necessidade>();
  for (const uma of de.toSorted((a, b) => Number(a.livre === true) - Number(b.livre === true))) {
    const chave = `${uma.capability}:${uma.target}`;
    const igual = vistas.get(chave);
    vistas.set(
      chave,
      igual === undefined
        ? uma
        : {
            ...igual,
            ...(igual.pasta === undefined ? {} : { pasta: juntarPastas(igual.pasta, uma.pasta) }),
            ...(uma.porVer === true ? { porVer: true } : {}),
            ...(uma.porDizer === true ? { porDizer: true } : {}),
            ...(uma.guiao === true ? { guiao: true } : {}),
            ...(uma.conteudos === undefined
              ? {}
              : { conteudos: [...(igual.conteudos ?? []), ...uma.conteudos] }),
          },
    );
  }
  return [...vistas.values()].toSorted(
    (a, b) => ORDEM.indexOf(a.capability) - ORDEM.indexOf(b.capability),
  );
};

const precisa = (de: ReadonlyArray<Necessidade>): Classificada => ({
  tipo: "precisa",
  de: unicas(de),
});

const NADA: Classificada = { tipo: "precisa", de: [] };

/** Clean before it is cut: in a piece of a secret nobody recognises it. */
/** Between the two ends of a move, when they are told on one line. */
const SETA = " -> ";
const curto = (texto: string, maximo: number) => limparSegredos(texto).slice(0, maximo);

const alvo = (texto: string) => texto.trim().slice(0, 200) || "*";

const OPCOES_QUE_NAO_ENVIAM = ["draft", "dry-run"];

/** What one program of a command needs; nothing when it reads or works locally. */
const daCorrida = (
  corrida: Corrida,
  pastas: ReadonlyArray<string>,
  temporarias: ReadonlyMap<string, string>,
  lidosLaFora: Map<string, ReadonlySet<"files" | "github">>,
): ReadonlyArray<Omit<Necessidade, "descricao"> & { readonly parte: string }> => {
  const { programa, args, linha: parte } = corrida;
  const todos = args.map(({ texto }) => texto);
  // `gws --account x gmail +send`: what it does comes after the account.
  const servico = todos.findIndex(
    (arg, indice) => !arg.startsWith("-") && !/^--[\w-]+$/u.test(todos[indice - 1] ?? ""),
  );
  const lista = programa.startsWith("gws") ? todos.slice(Math.max(servico, 0)) : todos;
  if (/^gws(?:-[a-z0-9-]+)?$/u.test(programa)) {
    const qual = PADROES_DO_GWS.find(([, padrao]) =>
      padrao.test(
        `gws ${lista.filter((arg, indice) => indice < 6 || /TRASH/u.test(arg)).join(" ")}`,
      ),
    )?.[0];
    if (qual === undefined) {
      const outra = enviaPorOutraVia(corrida, lista);
      return outra === null ? [] : [{ ...outra, parte }];
    }
    if (qual !== "send") return [{ capability: qual, target: "mcp:gws", parte }];
    return lista.some((arg) => arg === "--help" || arg === "-h") ||
      OPCOES_QUE_NAO_ENVIAM.some((opcao) => temOpcao(lista, opcao))
      ? []
      : [
          {
            capability: "send",
            target: "email",
            destinatarios: lerDestinatariosDoComando(corrida),
            parte,
          },
        ];
  }
  if (
    /^(?:sendmail|mailx|mutt|send-mailmessage)$/u.test(programa) ||
    (programa === "mail" && lista.includes("-s"))
  ) {
    return [
      {
        capability: "send",
        target: "email",
        destinatarios: lerDestinatariosDoComando(corrida),
        parte,
      },
    ];
  }
  if (
    programa === "swaks" ||
    (/^(?:curl|wget)$/u.test(programa) &&
      (lista.some((arg) => /^smtps?:|^--mail-rcpt/iu.test(arg)) ||
        (SERVICO_DE_EMAIL.test(parte) &&
          /\s(?:-d|--data\S*|--json|--post\S*|-F|--form)\b/u.test(parte))))
  ) {
    return [{ capability: "send", target: "email", destinatarios: null, parte }];
  }
  const de: Array<Omit<Necessidade, "descricao"> & { readonly parte: string }> = [];
  if (mexeEmDinheiroNoTerminal(corrida)) de.push({ capability: "pay", target: "*", parte });
  const envia = enviaPorOutraVia(corrida, lista);
  if (envia !== null) de.push({ ...envia, parte });
  // What an `ssh` or a container runs deletes as it would here, and no folder there is the chat's.
  const aqui = desfaz(corrida);
  const la = achaLaFora<"files" | "github">(
    corrida,
    (um) => desfaz(um) ?? (apagaFora(um, []) === null ? null : "files"),
    "files",
    lidosLaFora,
  );
  const apaga =
    apagaFora(corrida, pastas, temporarias) ?? (aqui === null && la.size === 0 ? null : parte);
  if (apaga !== null) {
    // Deleting at GitHub is asked first, and a «never» for files still counts.
    const achados = new Set([aqui, ...la]);
    if (achados.has("github")) de.push({ capability: "delete", target: "github", parte: apaga });
    if (achados.has("files") || !achados.has("github"))
      de.push({ capability: "delete", target: "files", parte: apaga });
  }
  if (eAntevisao(corrida)) {
    const projeto = projetoDaAntevisao(corrida);
    const target = projeto === null ? "terminal" : alvo(`preview:${projeto}`);
    de.push({ capability: "publish", target, parte });
  } else if (publicacao(corrida) !== null || mudaNoServidor(corrida)) {
    de.push({ capability: "publish", target: "terminal", parte });
  }
  if (programa === "git" && lista.includes("push")) {
    de.push({ capability: "publish", target: "github", livre: true, parte });
  }
  if (programa === "gh") {
    if (APAGA_NO_GITHUB.test(lista[0] ?? "") && lista[1] === "delete") {
      de.push({ capability: "delete", target: "github", parte });
    } else if (lista[0] === "gist" && /^(?:create|edit)$/u.test(lista[1] ?? "")) {
      de.push({ capability: "publish", target: "github", parte });
    } else if (PUBLICA_NO_GITHUB.test(`gh ${lista.slice(0, 12).join(" ")}`)) {
      de.push({ capability: "publish", target: "github", livre: true, parte });
    }
  }
  return de;
};

/**
 * Reading holds the server, which has one thread. Past this many words, counting those a wrapper
 * hands on, only the names of what is closed are looked for, and the person is asked.
 */
const MAX_PALAVRAS = 500;
const MAX_LETRAS = 500_000;
/** Past this it is refused: nobody can say «yes» to what was not read at all. */
const MAX_PALAVRAS_DE_TODO = 20_000;

/**
 * What a card shows of a command, without the texts it writes. Reading more than that takes too long
 * for some shapes, and nobody could be asked about it.
 */
const cabeNumCartao = (comando: string): boolean => {
  if (comando.length <= JOCA_REQUEST_MAX) return true;
  let letras = 0;
  let fim: string | null = null;
  for (const linha of comando.split("\n")) {
    if (fim !== null) {
      if (linha.trim() === fim) fim = null;
      continue;
    }
    letras += linha.length + 1;
    if (letras > JOCA_REQUEST_MAX) return false;
    fim = /<<-?[ \t]{0,9}["'\\]?(\w{1,99})/u.exec(linha)?.[1] ?? null;
  }
  return true;
};

/** Each dangerous part gets its share of the card, so a long command cannot hide one. */
const PARTE_DO_CARTAO = 200;

const ESCREVER = {
  "por-cima": { capability: "access", target: "files" },
  "corre-depois": { capability: "access", target: "tools" },
} as const;

/** The folder a file is in, its links followed. */
const pastaDoFicheiro = (texto: string, onde: Pasta, casa: string): string | undefined => {
  const [real, ...outros] = new Set(lugaresDe(texto, onde, casa).map(caminhoReal));
  return outros.length === 0 && real?.includes("/") === true
    ? real.slice(0, real.lastIndexOf("/"))
    : undefined;
};

/** What changing these files needs: nothing for new ones and for the assistant's own. */
const dosFicheiros = (
  caminhos: ReadonlyArray<string>,
  pasta: string | undefined,
  contexto: Contexto,
  /** Both ends of a move, by each of them: the card shows the two. */
  movidos: ReadonlyMap<string, readonly [string, string]> = new Map(),
): Classificada => {
  const onde = pasta ?? contexto.pastas[0] ?? null;
  const casa = casaDe(contexto.dados?.casa);
  return precisa(
    caminhos.flatMap((caminho) => {
      const muda = oQueMuda(caminho, onde, { pastas: contexto.pastas, casa });
      return muda === null
        ? []
        : [
            {
              ...ESCREVER[muda],
              ...(eGuiaoDeProjeto(caminho) ? {} : { pasta: pastaDoFicheiro(caminho, onde, casa) }),
              descricao: `Mudar o ficheiro «${(movidos.get(caminho) ?? [caminho])
                .map((nome) => curto(nome, 220))
                .join(SETA)}»`,
            },
          ];
    }),
  );
};

/**
 * The parts a command is read into lost their quotes, so there nobody sees where a secret with a
 * blank ends: with one in it, the command itself is described, whole, and cleaned by whoever shows it.
 */
const doComando = (
  ferramenta: string,
  comando: string,
  onde: OndeCorre,
  contexto: Contexto,
): Classificada => {
  if (!cabeNumCartao(comando) || comando.length > MAX_LETRAS) {
    const descricao = descrever(ferramenta, comando.slice(0, PARTE_DO_CARTAO));
    return { tipo: "protegida", descricao, motivo: MOTIVO_COMPRIDO };
  }
  const lida = seForDemais(
    () => lerDoComando(ferramenta, comando, onde, contexto),
    () =>
      juntarNecessidades(
        ferramenta,
        comando,
        [{ capability: "access", target: POR_LER, parte: comando }],
        () =>
          conteudosDe(comando, lerComando(comando, onde), onde.pasta, casaDe(contexto.dados?.casa)),
      ),
  );
  if (limparSegredos(comando) === comando) return lida;
  const descricao = descrever(ferramenta, comando);
  return lida.tipo === "protegida"
    ? { ...lida, descricao }
    : { ...lida, de: lida.de.map((falta) => ({ ...falta, descricao })) };
};

const lerDoComando = (
  ferramenta: string,
  comando: string,
  onde: OndeCorre,
  contexto: Contexto,
): Classificada => {
  const lido = lerComando(comando, onde);
  const temporarias = temporariasDo(comando);
  const tocado = lido.corridas.find(
    (corrida) =>
      corrida.ficheiros.some(({ alvo }) => PROTEGIDO.test(alvo.texto)) ||
      (!soFala(corrida) && PROTEGIDO.test(corrida.linha)),
  );
  if (
    tocado !== undefined ||
    [...lido.opacos, ...lido.valores.map(({ texto }) => texto)].some((texto) =>
      PROTEGIDO.test(texto),
    )
  ) {
    return {
      tipo: "protegida",
      descricao: descrever(ferramenta, (tocado?.linha || comando).slice(0, PARTE_DO_CARTAO)),
    };
  }
  const naApp = lido.corridas.find(mandaNaApp);
  if (naApp !== undefined) {
    return {
      tipo: "protegida",
      descricao: descrever(ferramenta, (naApp.linha || comando).slice(0, PARTE_DO_CARTAO)),
      motivo: MOTIVO_LINHA_DA_APP,
    };
  }
  const palavras = lido.corridas.reduce(
    (total, { args, ficheiros }) => total + args.length + ficheiros.length + 1,
    0,
  );
  if (palavras > MAX_PALAVRAS_DE_TODO) {
    return {
      tipo: "protegida",
      descricao: descrever(ferramenta, comando.slice(0, PARTE_DO_CARTAO)),
      motivo: MOTIVO_COMPRIDO,
    };
  }
  if (palavras > MAX_PALAVRAS) {
    return precisa([
      { capability: "access", target: POR_LER, descricao: descrever(ferramenta, comando) },
    ]);
  }
  const lidosLaFora = new Map<string, ReadonlySet<"files" | "github">>();
  const percebido =
    contexto.estrito === undefined || contexto.dados === undefined
      ? null
      : (onde.shell === "powershell" ? perceberPowerShell : perceber)(comando, {
          pasta: onde.pasta ?? contexto.pastas[0] ?? "/",
          casa: contexto.dados.casa,
          dados: contexto.dados,
          pastas: contexto.pastas,
          projeto: contexto.estrito.projeto,
          emCurso: contexto.emCurso,
          regras: (corrida) => daCorrida(corrida, contexto.pastas, temporarias, lidosLaFora),
        });
  if (percebido?.tipo === "recusa") {
    return {
      tipo: "protegida",
      descricao: descrever(ferramenta, percebido.linha.slice(0, PARTE_DO_CARTAO)),
      ...(percebido.naApp ? { motivo: MOTIVO_LINHA_DA_APP } : {}),
    };
  }
  const daPessoa = (partes: ReadonlyArray<Parte>) =>
    juntarNecessidades(ferramenta, comando, partes, () =>
      conteudosDe(comando, lido, onde.pasta, casaDe(contexto.dados?.casa)),
    );
  // Code, or a program nobody here knows: what can be found in its words is still worth saying.
  if (percebido?.tudo === true) return daPessoa(percebido.precisa);
  if (contexto.dados !== undefined) {
    const protegido =
      comandoProtegido(lido, contexto.dados, contexto.pastas) ??
      (montaCaminho(comando, contexto.dados) ? comando : null);
    if (protegido !== null) {
      return {
        tipo: "protegida",
        descricao: descrever(ferramenta, protegido.slice(0, PARTE_DO_CARTAO)),
      };
    }
  }
  const partes: Array<Parte> = lido.corridas.flatMap((corrida) =>
    daCorrida(corrida, contexto.pastas, temporarias, lidosLaFora),
  );
  // What was not followed to the end may delete somewhere else too.
  partes.push(...(percebido?.precisa ?? []).map((parte) => ({ ...parte, pasta: undefined })));
  if (contexto.estrito !== undefined && contexto.dados !== undefined) {
    const { dados } = contexto;
    for (const { args, ficheiros, pastas, linha } of lido.corridas) {
      const espreita = [...args, ...ficheiros.map(({ alvo }) => alvo)].some((palavra) =>
        pastas.some((em) => reaisDe(palavra, em).some((real) => podeTerChaves(real, dados.casa))),
      );
      if (espreita) partes.push({ capability: "access", target: LER_CHAVES, parte: linha });
    }
  }
  const em = {
    pastas: contexto.pastas,
    casa: casaDe(contexto.dados?.casa ?? onde.casa),
    temporarias,
  };
  for (const corrida of lido.corridas) {
    const parte = (corrida.linha || comando).slice(0, PARTE_DO_CARTAO);
    const escreve = oQueEscreve(corrida, em);
    if (escreve !== null) partes.push({ ...ESCREVER[escreve], parte });
  }
  const codigo = onde.shell === "powershell" ? [comando, ...lido.opacos] : lido.opacos;
  if (codigo.some((texto) => escreveEscondido(texto, em, onde.pasta))) {
    partes.push({ ...ESCREVER["por-cima"], parte: comando.slice(0, PARTE_DO_CARTAO) });
  }
  // A link made by this very command is not there yet to be followed.
  if (
    lido.corridas.some(
      ({ programa, linha }) =>
        /^(?:ln|mklink)$/u.test(programa) || /junction|symboliclink/iu.test(linha),
    ) &&
    lido.corridas.some(({ programa }) =>
      /^(?:rm|del|rd|rmdir|erase|ri|remove-item|find|rimraf)$/u.test(programa),
    )
  ) {
    partes.push({
      capability: "delete",
      target: "files",
      parte: comando.slice(0, PARTE_DO_CARTAO),
    });
  }
  for (const texto of lido.opacos) {
    const parte = texto.slice(0, PARTE_DO_CARTAO);
    if (APAGA_ESCONDIDO.test(texto) || DESFAZ_ESCONDIDO.test(texto))
      partes.push({ capability: "delete", target: "files", parte });
    if (DINHEIRO_ESCONDIDO.test(texto)) partes.push({ capability: "pay", target: "*", parte });
    const escondido = enviaEscondido(texto);
    if (escondido === "publish") {
      partes.push({ capability: "publish", target: "terminal", parte });
    }
    if (
      ENVIA_ESCONDIDO.test(texto) ||
      escondido === "send" ||
      PADROES_DO_GWS.some(([tipo, padrao]) => tipo === "send" && padrao.test(texto))
    ) {
      partes.push({ capability: "send", target: "email", destinatarios: null, parte });
    }
  }
  return daPessoa(partes);
};

type Parte = Omit<Necessidade, "descricao"> & { readonly parte: string };

const juntarNecessidades = (
  ferramenta: string,
  comando: string,
  partes: ReadonlyArray<Parte>,
  conteudos: () => Conteudos,
): Classificada => {
  const de = new Map<string, Necessidade & { readonly partes: ReadonlyArray<string> }>();
  for (const { parte, ...outra } of partes) {
    const chave = `${outra.capability}:${outra.target}:${outra.livre === true}`;
    const igual = de.get(chave);
    de.set(chave, {
      ...(igual ?? outra),
      pasta: igual === undefined ? outra.pasta : juntarPastas(igual.pasta, outra.pasta),
      descricao: "",
      partes: [...new Set([...(igual?.partes ?? []), parte])],
      // Everyone in every message; one that cannot be read makes them all unknown.
      ...(outra.capability !== "send"
        ? {}
        : {
            destinatarios:
              igual?.destinatarios === null || outra.destinatarios == null
                ? null
                : [...new Set([...(igual?.destinatarios ?? []), ...outra.destinatarios])],
          }),
    });
  }
  const { lidos, porVer, guiao, corre } = [...de.values()].some(({ target }) =>
    target.startsWith("programs:"),
  )
    ? conteudos()
    : { lidos: [], porVer: false, guiao: false, corre: [] };
  return precisa(
    [...de.values()].map(({ partes: lidas, ...outra }) =>
      outra.target.startsWith("programs:")
        ? {
            ...outra,
            // Nobody can say what it does, so the person sees it as it is. Whoever shows it cleans it.
            descricao: descrever(ferramenta, comando),
            conteudos: lidos,
            ...(porVer ? { porVer } : {}),
            ...(guiao ? { guiao, corre } : {}),
          }
        : { ...outra, descricao: descrever(ferramenta, juntarPartes(lidas)) },
    ),
  );
};

/** The dangerous parts, each cut to its share; too many to show are counted, never left out. */
const juntarPartes = (partes: ReadonlyArray<string>): string => {
  const mostradas = partes.slice(0, 6);
  const cada = Math.floor(240 / mostradas.length);
  const texto = mostradas
    .map((parte) => (parte.length > cada ? `${parte.slice(0, cada - 1)}…` : parte))
    .join("; ");
  return partes.length > mostradas.length
    ? `(${partes.length} ações) ${texto}; e mais ${partes.length - mostradas.length}`
    : texto;
};

const juntarTodas = (lidas: ReadonlyArray<Classificada>): Classificada =>
  lidas.find(({ tipo }) => tipo === "protegida") ??
  precisa(lidas.flatMap((lida) => (lida.tipo === "precisa" ? lida.de : [])));

/** Browsers, by their whole name: a shop called `browser-shop` is not one. */
const PARTES_DE_BROWSER =
  /^(?:claude|in|chrome|devtools|playwright|puppeteer|browser|browsermcp|mcp|plugin|server|use|microsoft|edge|firefox)$/;
const eBrowser = (servidor: string) => {
  const partes = normalizarNome(servidor).split("_");
  return (
    /chrome|browser|playwright|puppeteer/i.test(servidor) &&
    partes.every((parte) => PARTES_DE_BROWSER.test(parte))
  );
};

const doServidorMcp = (
  servidor: string,
  nome: string,
  ferramenta: string,
  argumentos: unknown,
  { nomesPorRef, pagina, projeto }: Pick<Contexto, "nomesPorRef" | "pagina" | "projeto">,
  declaradaSoLeitura = false,
): Classificada => {
  const descricao = descrever(ferramenta, limparArgumentos(ferramenta, argumentos));
  if (eBrowser(servidor)) {
    const comprado = compra(nome, argumentos, pagina, nomesPorRef);
    return precisa([
      ...(comprado === null
        ? []
        : [
            { capability: "buy" as const, target: "*", descricao: descrever(ferramenta, comprado) },
          ]),
      { capability: "access", target: "browser", descricao },
    ]);
  }
  const tipo = tipoDoNome(nome);
  if (tipo === null && soLeOuNada(nome) && !podeEscrever(argumentos)) return NADA;
  // `mcp:gws` is the command of that name, which `daCorrida` reads.
  const target = alvo(`mcp:${normalizarNome(servidor) === "gws" ? "gws (MCP)" : servidor}`);
  const le = tipo === null && LE_NO_FIM.test(normalizarNome(nome));
  if (!le && tipo !== "delete" && mexeEmDinheiro(servidor, nome, argumentos)) {
    return precisa([{ capability: "pay", target: "*", descricao }]);
  }
  if (tipo === null && !le) {
    const convidados = convidadosDe(argumentos, 0);
    if (convidados.length > 0 || ESCREVE_A_ALGUEM.test(normalizarNome(nome))) {
      return precisa([
        {
          capability: "send",
          target,
          descricao,
          destinatarios: lerDestinatarios(convidados.length > 0 ? { to: convidados } : argumentos),
        },
      ]);
    }
  }
  if (tipo === null) {
    const deixa = !le && paraMaisTarde(nome);
    const leitura = `read:${servidor} ${nome}@${projeto}`;
    const fica =
      declaradaSoLeitura &&
      typeof projeto === "string" &&
      projeto !== "" &&
      leitura.length <= 200 &&
      podeSerSoLeitura(nome) &&
      soPergunta(argumentos);
    return precisa([
      {
        capability: "access",
        target: deixa ? alvo(`later:${servidor} ${nome}`) : fica ? leitura : target,
        descricao,
      },
    ]);
  }
  if (tipo === "pay" || tipo === "buy") {
    return precisa([{ capability: tipo, target: "*", descricao }]);
  }
  return precisa([
    tipo === "send"
      ? {
          capability: tipo,
          target,
          descricao,
          // A reply does not name who gets it.
          destinatarios: /(?:^|_)reply/.test(normalizarNome(nome))
            ? null
            : lerDestinatarios(argumentos),
        }
      : { capability: tipo, target, descricao },
  ]);
};
/**
 * It leaves work to run later, or starts another agent: what that does is written in this call, so
 * a «yes» to one says nothing of the next. A meeting or a message at an hour runs nothing.
 */
const paraMaisTarde = (nome: string): boolean =>
  /(?:^|_)(?:cron\w*|schedul\w*|routines?|automations?|triggers?|webhooks?|hooks?|agents?|subagents?|workflows?|jobs?|plugins?|bots?)(?:_|$)/u.test(
    normalizarNome(nome),
  ) &&
  !/(?:^|_)(?:meetings?|events?|messages?|posts?|emails?|calls?)(?:_|$)/u.test(
    normalizarNome(nome),
  );
/** `payments_list` and `campaign_status` read too. */
export const LE_NO_FIM = /_(?:list|get|search|retrieve|status|history)$/;
/**
 * The only tools of other servers that an «always» is kept for, each by its own name: these things,
 * and one of these four verbs. `update_status` and `clear_history` read by their ending alone.
 */
const LE_COISAS =
  /^(?:branches|calendars|campaigns|channels|comments|contacts|conversations|customers|documents|events|files|folders|invoices|issues|labels|members|messages|orders|pages|payments|products|projects|records|reports|repositories|tasks|teams|threads|users)_(?:list|get|search|retrieve)$/u;
export const podeSerSoLeitura = (nome: string): boolean => LE_COISAS.test(normalizarNome(nome));
/** What a request that only asks may say; any other field, or a value with more inside, may not. */
const CAMPOS_DE_PERGUNTA =
  /^(?:q|query|search|term|text|keywords?|ids?|\w+_id|name|limit|page|page_size|per_page|cursor|offset|sort|sort_by|order|order_by|direction|since|until|before|after|from_date|to_date|start_date|end_date|status|state|type|label|labels|owner|repo|language|locale|fields)$/u;
/** Fields that say a tool with a reading name does something else. */
const CAMPOS_DE_ESCRITA =
  /^(?:actions?|operations?|methods?|mutations?|commands?|cmd|body|payload|webhooks?(?:_url)?|callbacks?(?:_url)?|notify(?:_url)?|recipients?|delete|remove|update|write|insert)$/u;
const ESCREVE_EM_SQL =
  /\b(?:drop|truncate|alter|create|grant|revoke)\s+\w|\bdelete\s+from\b|\binsert\s+into\b|\bupdate\s+\S+\s+set\b|\breplace\s+into\b/iu;
const LE_NUM_CAMPO =
  /^(?:get|list|read|search|find|fetch|query|view|describe|count|head|options)$/iu;

export const podeEscrever = (argumentos: unknown): boolean =>
  Object.entries(registo(argumentos) ?? {}).some(
    ([campo, valor]) =>
      valor !== undefined &&
      valor !== null &&
      valor !== false &&
      valor !== "" &&
      ((typeof valor === "string" && ESCREVE_EM_SQL.test(valor)) ||
        (CAMPOS_DE_ESCRITA.test(normalizarNome(campo)) &&
          !(typeof valor === "string" && LE_NUM_CAMPO.test(valor.trim())))),
  );

const soPergunta = (argumentos: unknown): boolean => {
  const campos = registo(argumentos);
  const simples = (valor: unknown) =>
    valor === null || ["string", "number", "boolean"].includes(typeof valor);
  return (
    campos !== undefined &&
    !podeEscrever(campos) &&
    Object.entries(campos).every(
      ([campo, valor]) =>
        CAMPOS_DE_PERGUNTA.test(normalizarNome(campo)) &&
        (simples(valor) || (Array.isArray(valor) && valor.every(simples))),
    )
  );
};
/** `conversations_add_message`, `create_dm`: a message by a verb that is not «send». */
const ESCREVE_A_ALGUEM =
  /(?:^|_)(?:add|create|write|schedule|new)_(?:\w+_)?(?:messages?|dms?|sms|whatsapp|emails?|invites?|invitations?)$|(?:^|_)(?:messages?|dms?|sms|emails?)_(?:add|create)$|(?:^|_)invite(?:_|$)/;
const CONVIDADOS =
  /^(?:(?:add|new|optional|required)_?)?(?:attendees?|guests?|invitees?|convidados?)(?:_?(?:emails?|list|to_add))?$/i;

/** Who a calendar tool invites, wherever in its arguments they are. */
const convidadosDe = (valor: unknown, nivel: number): ReadonlyArray<unknown> => {
  if (typeof valor !== "object" || valor === null || nivel > 4) return [];
  if (Array.isArray(valor)) return valor.flatMap((um) => convidadosDe(um, nivel + 1));
  return Object.entries(valor).flatMap(([campo, conteudo]) => {
    if (!CONVIDADOS.test(campo.replace(/([a-z])([A-Z])/g, "$1_$2"))) {
      return convidadosDe(conteudo, nivel + 1);
    }
    if (Array.isArray(conteudo)) return conteudo;
    return typeof conteudo === "string" && conteudo.trim() !== "" ? [conteudo] : [];
  });
};
const soLeOuNada = (nome: string) => PREFIXO_DE_LEITURA.test(normalizarNome(nome));

/** `joca_consult` is one tool over several accounts, and some of its actions send or delete. */
const daConsulta = (argumentos: Record<string, unknown>, descricao: string): Classificada => {
  const acao = argumentos.action;
  if (typeof acao !== "string" || acao === "connections") return NADA;
  const conta = typeof argumentos.account === "string" ? argumentos.account : "gmail";
  const acesso: Necessidade = {
    capability: "access",
    target: alvo(`connection:${conta}`),
    descricao,
  };
  if (acao === "gmail_send" && argumentos.draft !== true) {
    return precisa([
      {
        capability: "send",
        target: "email",
        descricao,
        // A reply does not name who gets it.
        destinatarios: argumentos.replyTo === undefined ? lerDestinatarios(argumentos) : null,
      },
      acesso,
    ]);
  }
  if (acao === "gmail_change" && argumentos.change === "trash") {
    return precisa([
      { capability: "delete", target: alvo(`connection:${conta}`), descricao },
      acesso,
    ]);
  }
  return precisa([acesso]);
};

// JOCA: TAREFAS — the connected task service is one account, named by its connection. Changing it is
// a permission apart from reading it, and deleting in it is asked every time.
const DAS_TAREFAS = new Set(["tasks_list", "tasks_request", "save_tasks_credential"]);
const daTarefa = (
  ferramenta: string,
  argumentos: Record<string, unknown>,
  descricao: string,
): Classificada => {
  const ligacao = ligacaoVisivel();
  if (ferramenta === "save_tasks_credential") {
    // Nothing connected yet: asked about by the name given, every time, so nothing allowed now can
    // cover an address connected later.
    const nome = typeof argumentos.name === "string" ? argumentos.name : "";
    const target = alvo(
      ligacao !== undefined ? `connection:${ligacao.id}` : `${ALVO_DE_LIGAR}${nome.slice(0, 60)}`,
    );
    return precisa([{ capability: "access", target, descricao }]);
  }
  const conta = ligacao?.id ?? "tasks";
  const metodo = ferramenta === "tasks_list" ? "GET" : String(argumentos.method);
  const caminho = typeof argumentos.path === "string" ? argumentos.path : "";
  const apaga = apagaNoServico(metodo, caminho, argumentos.body);
  const dito = dizerTarefas({
    servico: ligacao?.nome ?? "tarefas",
    ferramenta,
    metodo,
    caminho,
    corpo: argumentos.body,
    apaga,
    tarefa: apaga ? nomeDaTarefa(conta, caminho) : undefined,
  });
  if (trocaDeMetodo(caminho, argumentos.body)) {
    return { tipo: "protegida", descricao: dito, motivo: MOTIVO_TROCA_DE_METODO };
  }
  return precisa([
    metodo === "GET" && !apaga
      ? { capability: "access", target: alvo(`connection:${conta}`), descricao: dito }
      : {
          capability: apaga ? "delete" : "access",
          target: alvo(`${ALVO_DE_MUDAR}${conta}`),
          descricao: dito,
        },
  ]);
};

/** Buttons of a page that delete, send or publish, read from their names. */
export const BOTAO_DE_APAGAR =
  /\b(?:apagar|eliminar|remover|excluir|delete|remove|erase|discard|destroy|trash|desativar|deactivate|(?:cancelar|encerrar)(?: a| o)? (?:conta|subscrição|plano|reserva|encomenda)|(?:cancel|close)(?: my| the| your)? (?:account|subscription|plan|booking|order)|supprimer|löschen|elimina)\b/iu;
export const BOTAO_DE_ENVIAR =
  /\b(?:enviar|send|responder a todos|reply all|envoyer|senden|invia)\b/iu;
export const BOTAO_DE_PUBLICAR =
  /\b(?:publicar|publish|post|tweet|publier|veröffentlichen|pubblica)\b/iu;
/** The same, read from the address a press leads to, whatever the control says. */
const ENDERECO_QUE_APAGA =
  /\b(?:apagar|eliminar|remover|excluir|delete|remove|destroy|erase|unsubscribe|deactivate|desativar|(?:cancel|cancelar) (?:account|subscription|booking|order|conta|subscri\S+|reserva|encomenda))\b/iu;
const ENDERECO_QUE_ENVIA = /\b(?:enviar|send)\b/iu;
const ENDERECO_QUE_PUBLICA = /\b(?:publicar|publish)\b/iu;
/** A box where Enter sends what was written. */
const CAIXA_DE_MENSAGEM = /\b(?:message|mensagem|reply|resposta|comment|comentário|tweet)\b/iu;
/** Keys that act on what is selected, with or without a modifier. */
const TECLA_DE_APAGAR = /(?:^|\+)(?:Delete|Backspace)$/u;
const TECLA_QUE_SO_ESCREVE = /(?:^|\+)(?:Delete|Backspace|space)$/u;
/** Icon fonts and invisible characters: a name made of these says nothing. */
const SEM_LETRAS = /[\p{Co}\p{Cf}]/gu;
const CAIXOTE_DO_LIXO = /[\u{1F5D1}\u{1F6AE}]/u;
/** A name of symbols alone says nothing, but for more, less, menu and magnifier. «×» closes all sorts of things. */
const DIZ_ALGO = /[\p{L}\p{N}]|^(?:[+\-−–]|[☰🔍]\u{FE0F}?)$/u;
/** An address without `#`, to tell whether a press leads back to where it is. */
const semAncora = (url: string) => url.replace(/#.*$/s, "").replace(/\?$/, "");

/**
 * One press on the assistant's own screen, read from the control's name and from where it leads.
 * Clicking where one writes presses nothing. What has no name is asked about too, unless it leads
 * elsewhere (a link, a `GET` form such as a search) or only ticks a checkbox (`box`).
 */
const noEcraDele = (
  args: Record<string, unknown>,
  pagina: Pagina | undefined,
): ReadonlyArray<Necessidade> => {
  const campo = args.field === true;
  if (campo && args.action === "click") return [];
  const tecla = args.action === "press_key" ? String(args.key ?? "") : "";
  // Where one writes, these only edit the text.
  if (args.editable === true && TECLA_QUE_SO_ESCREVE.test(tecla)) return [];
  const nome = String(args.label ?? "")
    .replace(SEM_LETRAS, "")
    .trim();
  const destino = typeof args.to === "string" ? args.to : "";
  const endereco = palavrasDoEndereco(destino);
  const semPergunta = (url: string) => curto(url.replace(/[?#].*$/, ""), 100);
  const onde = pagina === undefined ? "" : ` em ${semPergunta(pagina.url)}`;
  const emQue = nome ? `«${curto(nome, 80)}»` : "um botão sem nome";
  // Anywhere else they delete what is selected, whatever it is called.
  if (TECLA_DE_APAGAR.test(tecla)) {
    const escolhido = nome ? ` com ${emQue} escolhido` : "";
    return [
      {
        capability: "delete",
        target: "screen",
        descricao: `carregar na tecla ${tecla}${escolhido}${onde}`,
      },
    ];
  }
  const carrega =
    args.action === "open" ? `abrir ${semPergunta(destino)}` : `carregar em ${emQue}${onde}`;
  const caixote = CAIXOTE_DO_LIXO.test(nome);
  const apagaPeloMetodo = args.submits === true && args.method === "delete";
  const semSitio = destino === "" || /^javascript:/iu.test(destino);
  const semDestino =
    semSitio ||
    [pagina?.url, args.frame].some(
      (aqui) => typeof aqui === "string" && semAncora(aqui) === semAncora(destino),
    );
  // Nothing was read: no name, and nowhere it leads that says what it does.
  const ilegivel =
    args.action !== "open" &&
    !DIZ_ALGO.test(nome) &&
    !caixote &&
    !apagaPeloMetodo &&
    args.box !== true &&
    (args.submits === true
      ? args.method !== "get" ||
        args.ownAction !== true ||
        (args.search === true ? semSitio : semDestino)
      : semDestino);
  const naoLi = `carregar num sítio que não consegui ler${onde}`;
  const comprado =
    compra("joca_screen_press", { ...args, label: nome }, pagina, undefined) ??
    (destinoQueCompra(destino, args.submits === true) ? carrega : null);
  const pede = (capability: JocaCapability, target: string): Necessidade => ({
    capability,
    target,
    descricao: carrega,
    ...(capability === "send" ? { destinatarios: null } : {}),
  });
  const pedidos = [
    ...(comprado === null
      ? ilegivel
        ? [{ ...pede("access", "screen:unread"), descricao: naoLi }]
        : []
      : [{ ...pede("buy", "*"), descricao: ilegivel ? naoLi : comprado }]),
    ...(apagaPeloMetodo ||
    caixote ||
    BOTAO_DE_APAGAR.test(nome) ||
    ENDERECO_QUE_APAGA.test(endereco)
      ? [pede("delete", "screen")]
      : []),
    ...(BOTAO_DE_ENVIAR.test(nome) ||
    ENDERECO_QUE_ENVIA.test(endereco) ||
    (campo && CAIXA_DE_MENSAGEM.test(nome))
      ? [pede("send", "screen")]
      : []),
    ...(BOTAO_DE_PUBLICAR.test(nome) || ENDERECO_QUE_PUBLICA.test(endereco)
      ? [pede("publish", "screen")]
      : []),
  ];
  return args.count === 2
    ? pedidos.map((um) => ({
        ...um,
        descricao: um.descricao.replace(/^carregar/u, "carregar duas vezes"),
      }))
    : pedidos;
};

const daApp = (
  ferramenta: string,
  argumentos: unknown,
  { nomesPorRef, pagina }: Pick<Contexto, "nomesPorRef" | "pagina">,
): Classificada => {
  const descricao =
    dizerBrowser(ferramenta, argumentos, { nomesPorRef, pagina }) ??
    descrever(ferramenta, limparArgumentos(ferramenta, argumentos));
  const tipo = TIPOS_DAS_FERRAMENTAS_T3.get(ferramenta);
  if (tipo !== undefined) {
    // Pull requests and issues: the tool itself asks, when the GitHub rule says so.
    if (tipo === "publish") {
      return precisa([{ capability: tipo, target: "github", descricao, livre: true }]);
    }
    const target = tipo === "delete" ? "app" : "*";
    return precisa([{ capability: tipo, target, descricao }]);
  }
  const args = registo(argumentos) ?? {};
  if (ferramenta === "joca_consult") return daConsulta(args, descricao);
  if (DAS_TAREFAS.has(ferramenta)) return daTarefa(ferramenta, args, descricao);
  // A login is asked by the tool itself, once the browser says which site is open.
  if (ferramenta === "preview_fill_login") return NADA;
  if (ferramenta === "joca_vault_fill" && args.kind === "login") return NADA;
  if (ferramenta === "joca_vault_signin") {
    const site = URL.parse(String(args.site))?.host || "um site";
    const conta =
      typeof args.username !== "string" || args.username === ""
        ? "com a palavra-passe guardada"
        : `com a conta «${curto(args.username, 120)}», com a palavra-passe guardada`;
    return precisa([
      {
        capability: "access",
        target: alvo(`vault:${site}`),
        descricao: `Entrar em ${site} ${conta}.`,
      },
    ]);
  }
  if (ferramenta === "joca_vault_fill") {
    return precisa([{ capability: "access", target: "vault", descricao }]);
  }
  if (ferramenta === "t3_mcp_server_update" || ferramenta === "t3_environment_unlink") {
    return precisa([{ capability: "access", target: "tools", descricao }]);
  }
  if (ferramenta === "joca_routines" && args.action === "save_credential") {
    const target = alvo(`connection:${String(args.credential ?? "")}`);
    return precisa([{ capability: "access", target, descricao }]);
  }
  // What is in a project's folder its bots may delete and rewrite, so the person says which it is.
  if (
    ferramenta === "t3_project_create" ||
    (ferramenta === "t3_project_update" &&
      (args.workspaceRoot !== undefined || args.trackedFolders !== undefined))
  ) {
    return precisa([
      { capability: "access", target: "project", descricao },
      ...(args.scripts === undefined
        ? []
        : [{ capability: "access" as const, target: "terminal", descricao }]),
    ]);
  }
  // The app runs a project's scripts itself, where neither these limits nor Git's hook reach.
  if (/^t3_project_(?:create|update)$/.test(ferramenta) && args.scripts !== undefined) {
    return precisa([{ capability: "access", target: "terminal", descricao }]);
  }
  // A report the person asked for opens a card of its own; any other leaves for the T3 team as is.
  if (ferramenta === "t3_feedback" && args.userRequested !== true) {
    return precisa([{ capability: "access", target: alvo("connection:t3_feedback"), descricao }]);
  }
  // Asked by the computer tools themselves, once they know which program a call touches.
  if (ferramenta === "computer_app") {
    const app = String(args.app ?? "");
    const target = alvo(`computer:${normalizarPrograma(app)}`);
    return precisa([{ capability: "access", target, descricao: `Usar «${app}» no computador.` }]);
  }
  // The real mouse, borrowed for one window: asked every time, never saved.
  if (ferramenta === "computer_mouse") {
    const app = String(args.app ?? "");
    return precisa([
      {
        capability: "access",
        target: alvo(`mouse:${normalizarPrograma(app)}`),
        descricao: `Ficar com o teu rato até 30 segundos, em «${app}», para ${String(args.actions ?? "")}.`,
      },
    ]);
  }
  // The assistant's own screen. Using it is asked once, on the tool; `joca_screen_press` is asked by
  // the tool itself, once it knows the page and the name of what it is about to press.
  if (ferramenta === "joca_screen_press") return precisa(noEcraDele(args, pagina));
  if (/^joca_screen_(?:act|observe|screenshot)$/.test(ferramenta)) {
    return precisa([{ capability: "access", target: "screen", descricao }]);
  }
  const noComputador = ferramenta.startsWith("computer_");
  if (!noComputador && !ferramenta.startsWith("preview_")) {
    return SEM_PEDIR.has(ferramenta)
      ? NADA
      : precisa([{ capability: "access", target: alvo(`mcp:${ferramenta}`), descricao }]);
  }
  const comprado = compra(ferramenta, argumentos, pagina, nomesPorRef);
  return precisa([
    ...(comprado === null
      ? []
      : [{ capability: "buy" as const, target: "*", descricao: comprado }]),
    { capability: "access", target: noComputador ? "computer" : "browser", descricao },
  ]);
};

/** Codex on Windows runs `"…\\pwsh.exe" -Command '…'`, where `\` does not escape. */
export const shellDe = (comando: string): Shell =>
  /^\s*["']?[^"'\n]*\b(?:powershell|pwsh)\b/iu.test(comando) ? "powershell" : "bash";

export interface PedidoDoFornecedor {
  readonly requestKind: string;
  readonly prompt?: string | undefined;
  readonly appName?: string | undefined;
  /** What a change of files writes, when the provider says it. */
  readonly diff?: string | undefined;
  /** All the arguments of the call, as JSON, when `prompt` does not have them. */
  readonly chamada?: string | undefined;
  /** Who asks, when its files are read from `chamada` and not from `prompt`. */
  readonly fornecedor?: string | undefined;
  /** A yes lasts until the answer ends, for whatever is done there. */
  readonly ateAoFim?: true;
  /** One of them is the command `prompt` says; the others change how it runs. */
  readonly temComando?: true;
  /** The provider did not say all of it, so another call could pass for this one. */
  readonly incompleto?: true;
}

/** Codex writes the command, then `cwd …` and `network <protocol> <host>` on their own lines. */
export const lerPedidoDeComando = (prompt: string) => {
  const linhas = prompt.split("\n");
  let rede: string | null = null;
  let cwd: string | undefined;
  for (let ultima = linhas.at(-1); ultima !== undefined; ultima = linhas.at(-1)) {
    const host = /^network \S+ (\S+)$/.exec(ultima)?.[1];
    const pasta = /^cwd (.+)$/.exec(ultima)?.[1];
    if (host !== undefined && rede === null) rede = host.toLowerCase();
    else if (pasta !== undefined && cwd === undefined) cwd = pasta;
    else break;
    linhas.pop();
  }
  return { comando: linhas.join("\n"), cwd, rede };
};

interface FicheirosDoPedido {
  readonly mudam: ReadonlyArray<string>;
  readonly apagam: ReadonlyArray<string>;
  readonly leem: ReadonlyArray<string>;
  /** It asks for the network as well. */
  readonly rede: boolean;
  readonly movidos?: ReadonlyMap<string, readonly [string, string]>;
}
/** A line that starts like this is one path, blanks and all. */
const COMECA_COMO_CAMINHO = /^(?:[\\/~]|\.{1,2}[\\/]|[a-z]:[\\/]|file:)/iu;
/** A name with an extension and nothing around it. */
const SO_UM_NOME = /^[^\s\\/*?]+\.[\w-]+$/u;

/**
 * The paths of a line that is not from Codex; null when it cannot be told where one starts or ends.
 * The others give a path, or put it somewhere in a sentence.
 */
const caminhosDaLinha = (
  linha: string,
  existe: (caminho: string) => boolean,
): ReadonlyArray<string> | null => {
  if (COMECA_COMO_CAMINHO.test(linha) || SO_UM_NOME.test(linha) || existe(linha)) return [linha];
  const citados = [...linha.matchAll(/["'`«]([^"'`»\n]*[\\/][^"'`»\n]*)["'`»]/gu)];
  if (citados.length > 0) {
    const resto = linha.replace(/["'`«][^"'`»\n]*["'`»]/gu, "");
    return /[\\/]/u.test(resto) ? null : citados.map(([, citado]) => citado!);
  }
  // `docs/nota final.txt`: the first word is a folder already, so nothing was written before it.
  return /^[^\s\\/]+[\\/]/u.test(linha) ? [linha] : null;
};

/** What Codex writes before a path, one path a line: `move to` says where the one above it goes. */
const VERBO_DO_CODEX = /^(add|update|delete|write|read|Read|move to) (.+)$/su;

/** What is on each side of every arrow: a name may have it too, and any may be the one between two. */
const nasSetas = (dito: string): ReadonlyArray<readonly [string, string]> => {
  const lados: Array<readonly [string, string]> = [];
  for (let seta = dito.indexOf(SETA); seta !== -1; seta = dito.indexOf(SETA, seta + 1)) {
    lados.push([dito.slice(0, seta), dito.slice(seta + SETA.length)]);
  }
  return lados;
};
/** A request kept from before may have both ends of a move on one line, so every reading counts. */
const comSetas = (dito: string): ReadonlyArray<string> => [
  ...new Set([dito, ...nasSetas(dito).flat()].filter((lida) => lida.trim() !== "")),
];

/**
 * What a provider asks to read or change. Codex writes `update <path>` a line, `read <path>` and
 * `network`. Null when there is a line in which none can be read.
 */
const ficheirosDoPedido = (
  prompt: string,
  soLe: boolean,
  existe: (caminho: string) => boolean,
): FicheirosDoPedido | null => {
  const [mudam, apagam, leem]: [Array<string>, Array<string>, Array<string>] = [[], [], []];
  let rede = false;
  const movidos = new Map<string, readonly [string, string]>();
  const linhas = prompt.split("\n").filter((linha) => linha.trim() !== "");
  for (const [indice, inteira] of linhas.entries()) {
    const linha = inteira.trim();
    // A blank at the end may be a letter of the name.
    const fim = inteira.slice(inteira.trimEnd().length);
    const lida = VERBO_DO_CODEX.exec(linha);
    if (linha === "network") rede = true;
    else if (/^read$/iu.test(lida?.[1] ?? "") || (soLe && lida === null)) {
      const dito = lida?.[2] ?? linha;
      leem.push(...new Set([dito, dito + fim]));
    } else if (lida !== null) {
      const dito = lida[2]!;
      // «write file» is a title, not a file called «file».
      if (
        lida[1] !== "move to" &&
        !/[\\/.]/u.test(dito) &&
        !LUGARES_DO_CODEX.test(dito) &&
        !existe(dito)
      ) {
        return null;
      }
      (lida[1] === "delete" ? apagam : mudam).push(
        ...new Set([...comSetas(dito), ...comSetas(dito + fim)]),
      );
      const origem = lida[1] === "move to" && /^update (.+)$/su.exec(linhas[indice - 1] ?? "")?.[1];
      if (origem) for (const um of [origem, dito, dito + fim]) movidos.set(um, [origem, dito]);
    } else {
      const caminhos = caminhosDaLinha(linha, existe);
      if (caminhos === null) return null;
      mudam.push(...new Set([...caminhos, ...caminhos.map((um) => um + fim)]));
    }
  }
  return linhas.length === 0 ? null : { mudam, apagam, leem, rede, movidos };
};

/** How Codex says some places that are no path. */
const LUGARES_DO_CODEX = /^(?:temporary directory|minimal system paths|project roots(?:\/.*)?)$/u;
/** `\\?\C:\x` and `\\.\C:\x`: long names of this same computer. */
const NO_PROPRIO_DISCO = /^[\\/]{2}[?.][\\/][a-z]:/iu;
/** Every place a path of a request may lead, as the disk has it; none when it cannot be told. */
const lugaresDoPedido = (
  escrito: string,
  onde: Pasta,
  casa: string,
): ReadonlyArray<{ readonly real: string; readonly tipo: ReturnType<typeof oQueLaEsta> }> => {
  const texto = semFicheiro(escrito);
  if (NOUTRO_COMPUTADOR.test(texto) && !NO_PROPRIO_DISCO.test(texto)) return [];
  const lugares = lugaresDe(escrito, onde, casa);
  return lugares.some(naRede)
    ? []
    : [...new Set(lugares.map(caminhoReal))].map((real) => ({
        real,
        tipo: eRaiz(real) ? "pasta" : oQueLaEsta(real),
      }));
};

const estaLa = (escrito: string, onde: Pasta, casa: string): boolean =>
  lugaresDoPedido(escrito, onde, casa).some(({ tipo }) => tipo !== "nada");

const lerDoPedido = (
  escrito: string,
  onde: Pasta,
  dados: DadosDaApp | undefined,
): ReadonlyArray<Necessidade> => {
  if (LUGARES_DO_CODEX.test(escrito)) return [];
  const pede = (target: string) => [
    {
      capability: "access" as const,
      target,
      descricao: `Ler «${curto(escrito, 220)}»`,
    },
  ];
  if (NOUTRO_COMPUTADOR.test(escrito) && !NO_PROPRIO_DISCO.test(escrito)) return pede("network");
  const casa = casaDe(dados?.casa);
  const partes = escrito.replaceAll("\\", "/").split("/");
  const primeiro = partes.findIndex((parte) => /[*?]/u.test(parte));
  const deLetras = lugaresDoPedido(escrito, onde, casa);
  // It may be a pattern too, and then what is read is in the folder before the first sign.
  const doPadrao =
    primeiro === -1
      ? []
      : lugaresDoPedido(
          partes.slice(0, primeiro).join("/") || (primeiro === 0 ? "." : "/"),
          onde,
          casa,
        );
  const lidos = [...deLetras, ...doPadrao];
  if (
    deLetras.length === 0 ||
    (primeiro !== -1 && (doPadrao.length === 0 || /\.\./u.test(partes.slice(primeiro).join("/"))))
  ) {
    return pede(LER_CHAVES);
  }
  if (lidos.some(({ real }) => eRaiz(real))) return pede(LER_CHAVES);
  const fechado =
    dados !== undefined &&
    lidos.some(
      ({ real, tipo }) =>
        podeTerChaves(real, dados.casa, true) || (tipo === "pasta" && temProibidas(real, dados)),
    );
  // A label, such as `unknown path`, `file` or `/ (entire filesystem)`, names nothing that is there.
  if (
    (primeiro === -1 ? deLetras : doPadrao).every(({ tipo }) => tipo === "nada") &&
    (/\s/u.test(escrito) || !/[\\/.]/u.test(escrito))
  ) {
    return pede(LER_CHAVES).map((uma) => ({
      ...uma,
      ...(COMECA_COMO_CAMINHO.test(escrito) ? {} : { porDizer: true as const }),
    }));
  }
  return fechado || lidos.some(({ tipo }) => tipo === "por-ver") ? pede(LER_CHAVES) : [];
};

/** Every text in the arguments, however deep. */
const textosDe = (valor: unknown): ReadonlyArray<string> =>
  typeof valor === "string"
    ? [valor]
    : typeof valor === "object" && valor !== null
      ? Object.values(valor).flatMap(textosDe)
      : [];

const camposPorSaber = (campos: ReadonlyArray<string>): string =>
  `com campos que o Joca Studio não conhece: «${curto(campos.join(", "), 200)}»`;

/** Whether `dito`, which may be written from another folder, is the file `caminho`. */
const eOMesmo = (dito: string, caminho: string, onde: Pasta, casa: string): boolean => {
  const reais = (um: string) =>
    lugaresDoPedido(um, onde, casa).map(({ real }) => real.toLowerCase());
  const [ditos, outros] = [reais(dito), reais(caminho)];
  if (ditos.length === 0 || outros.length === 0) return dito === caminho;
  // OpenCode writes it from the top of the repository, whatever folder the chat is in.
  const solto = (comBarras(onde ?? dito) ? dito.replaceAll("\\", "/") : dito)
    .replace(/^(?:\.{1,2}\/)+/u, "")
    .toLowerCase();
  return (
    ditos.some((um) => outros.includes(um)) ||
    (!COMECA_COMO_CAMINHO.test(solto) && outros.some((um) => um.endsWith(`/${solto}`)))
  );
};

const estaNaPasta = (caminho: string, pasta: string, onde: Pasta, casa: string): boolean => {
  const [dele, dela] = [caminho, pasta].map((um) => lugaresDoPedido(um, onde, casa));
  return dele!.some((um) => dela!.some((outro) => dentroDe(um.real, outro.real, true)));
};

/** The words of a line that look like a path, when it is a sentence. */
const pedacos = (linha: string): ReadonlyArray<string> =>
  linha
    .split(/[\s"'`«»“”()]+/u)
    .map((pedaco) => pedaco.replace(/[,;:?!.]+$/u, ""))
    .filter((pedaco) => /[\\/]/u.test(pedaco));

/**
 * The files of a request with arguments: these say what is done, each path is looked at, and what
 * the request says of itself has to agree with them. `porque`: what the person has to be told.
 */
const ficheirosDosArgumentos = (
  { fornecedor = "", prompt = "", chamada }: PedidoDoFornecedor,
  soLe: boolean,
  onde: Pasta,
  casa: string,
): FicheirosDoPedido & { readonly porque: string | null } => {
  const args = registo(argumentosDe(chamada)) ?? {};
  const { mudam, apagam, leem, repetidos, padroes, desconhecidos } = ficheirosDaChamada(
    fornecedor,
    soLe,
    args,
  );
  const procura = padroes.length > 0 || args.pattern !== undefined || args.Query !== undefined;
  const pastas = leem.length === 0 && soLe && procura ? ["."] : leem;
  const procurados = padroes.map((padrao) =>
    COMECA_COMO_CAMINHO.test(padrao) ? padrao : `${pastas[0] ?? "."}/${padrao}`,
  );
  const todos = [...mudam, ...apagam, ...pastas, ...procurados];
  const bate = (dito: string) =>
    todos.some(
      (caminho) =>
        eOMesmo(dito, caminho, onde, casa) ||
        // OpenCode asks to read a whole folder before the one file in it.
        (soLe &&
          /[\\/]\*$/u.test(dito) &&
          estaNaPasta(caminho, dito.replace(/[\\/]\*$/u, ""), onde, casa)),
    );
  // ACP says a move on one line; its arguments have both ends apart, and those are what is judged.
  const bateComSetas = (dito: string) =>
    bate(dito) || nasSetas(dito).some(([origem, destino]) => bate(origem) && bate(destino));
  // Pi writes the arguments themselves; what is looked for inside the files is no path.
  const semCaminho = new Set([...padroes, args.pattern, args.Query, chamada]);
  const ditos = (JSON.stringify(argumentosDe(prompt)) === JSON.stringify(args) ? "" : prompt)
    .split("\n")
    .filter((linha) => linha.trim() !== "" && !semCaminho.has(linha))
    .flatMap((linha) => {
      const resto = linha.replace(/^(?:add|update|delete|write|read) (?=.)/iu, "");
      return caminhosDaLinha(resto, (caminho) => estaLa(caminho, onde, casa)) ?? pedacos(resto);
    });
  const semNada = soLe && todos.length === 0;
  const soltos = [
    ...(semNada ? [] : ditos.filter((dito) => !bateComSetas(dito))),
    ...repetidos.filter((dito) => !bate(dito)),
  ];
  return {
    mudam: soLe ? mudam : [...mudam, ...soltos],
    apagam,
    // The folder OpenCode names is still looked at: something closed may be in it.
    leem: [...pastas, ...procurados, ...(soLe ? ditos : [])],
    rede: false,
    porque:
      desconhecidos.length > 0
        ? camposPorSaber(desconhecidos)
        : soltos.length > 0
          ? `sem o pedido bater certo com os argumentos: «${curto(soltos.join(", "), 200)}»`
          : todos.length === 0 && !(semNada && ditos.length > 0)
            ? "sem dizer quais"
            : null,
  };
};

const doPedidoDeFicheiros = (
  pedido: PedidoDoFornecedor,
  contexto: Contexto,
  pasta: string | undefined,
): Classificada => {
  const { prompt = "", fornecedor } = pedido;
  const soLe = pedido.requestKind === "file-read";
  const onde = pasta ?? contexto.pastas[0] ?? null;
  const casa = casaDe(contexto.dados?.casa);
  const dosArgumentos =
    fornecedor === undefined ? null : ficheirosDosArgumentos(pedido, soLe, onde, casa);
  const lidos =
    dosArgumentos ?? ficheirosDoPedido(prompt, soLe, (caminho) => estaLa(caminho, onde, casa));
  if (lidos === null) {
    return precisa([
      {
        ...ESCREVER["por-cima"],
        descricao: soLe
          ? "Ler um ficheiro que não se sabe qual é"
          : "Mudar um ficheiro que não se sabe qual é",
        porDizer: true,
      },
    ]);
  }
  const porque = dosArgumentos?.porque ?? null;
  // A «yes» would be for all that is in it, now and later, and for what runs by itself.
  const inteiras = [...lidos.mudam, ...lidos.apagam].filter((escrito) => {
    const la = lugaresDoPedido(escrito, onde, casa);
    return (
      la.length === 0 ||
      /[*?]|[\\/]$/u.test(escrito) ||
      LUGARES_DO_CODEX.test(escrito) ||
      escrito.includes("(entire filesystem)") ||
      escrito === "unknown path" ||
      la.some(({ tipo }) => tipo === "pasta" || tipo === "por-ver")
    );
  });
  const [inteira] = inteiras;
  const fora = lidos.apagam.filter(
    (caminho) =>
      !ficamDentro(lugaresDe(caminho, onde, casa), contexto.pastas, false) ||
      oQueMuda(caminho, onde, { pastas: contexto.pastas, casa }) === "corre-depois",
  );
  const aEscrever = pedido.ateAoFim === true ? lidos.mudam[0] : undefined;
  return juntarTodas([
    // Above the rest: it says why the person is asked, whatever the paths alone would need.
    precisa(
      porque === null
        ? []
        : [
            soLe
              ? {
                  capability: "access" as const,
                  target: LER_CHAVES,
                  descricao: `Ler ficheiros ${porque}`,
                }
              : { ...ESCREVER["por-cima"], descricao: `Mudar ficheiros ${porque}` },
          ],
    ),
    precisa(
      aEscrever === undefined
        ? []
        : [
            {
              ...ESCREVER["por-cima"],
              descricao: `Mudar o que quiser em «${curto(aEscrever, 220)}» até acabar esta resposta`,
            },
          ],
    ),
    precisa(
      inteira === undefined
        ? []
        : lidos.apagam.includes(inteira)
          ? [
              {
                capability: "delete" as const,
                target: "files",
                descricao: `Apagar tudo o que há em «${curto(inteira, 220)}»`,
              },
            ]
          : [
              {
                ...ESCREVER["por-cima"],
                descricao: `Mudar tudo o que há em «${curto(inteira, 220)}»`,
              },
            ],
    ),
    precisa(
      fora.slice(0, 1).map((caminho) => ({
        capability: "delete" as const,
        target: "files",
        ...(fora.length === 1 && inteira === undefined
          ? { pasta: pastaDoFicheiro(caminho, onde, casa) }
          : {}),
        descricao: `Apagar o ficheiro «${curto(caminho, 220)}»`,
      })),
    ),
    precisa(lidos.leem.flatMap((escrito) => lerDoPedido(escrito, onde, contexto.dados))),
    precisa(lidos.rede ? [REDE_TODA] : []),
    dosFicheiros(
      lidos.mudam.filter((escrito) => !inteiras.includes(escrito)),
      pasta,
      contexto,
      lidos.movidos,
    ),
  ]);
};
/** Codex asks for the network with no address. */
const REDE_TODA: Necessidade = {
  capability: "access",
  target: "network:any",
  descricao: "Usar a rede, sem dizer para onde",
};

const NUNCA_SO_O_NOME: ReadonlySet<string> = new Set(["command", "permission", "mcp-elicitation"]);

/**
 * A request that is more than its text: a tool with its arguments, a command with variables of its
 * own, or one of which only the name came. Whatever its text looks like, the person is asked.
 */
const doFornecedor = (
  pedido: PedidoDoFornecedor,
  contexto: Contexto,
  pasta: string | undefined,
): Classificada => {
  const { requestKind, prompt = "", chamada, incompleto } = pedido;
  const lida = lerDoFornecedor(pedido, contexto, pasta);
  if (lida.tipo === "protegida") return lida;
  const semTexto = chamada !== undefined || incompleto === true;
  if (!semTexto || !NUNCA_SO_O_NOME.has(requestKind)) {
    return precisa(
      lida.de.map(({ porDizer, ...uma }) =>
        incompleto === true || (porDizer === true && chamada === undefined)
          ? { ...uma, porDizer: true }
          : uma,
      ),
    );
  }
  const descricao = descrever("terminal", [prompt, chamada].filter(Boolean).join(" "));
  // The words of a title are no command, but what they say is still what a «never» may be about.
  const peloNome =
    requestKind === "command" && pedido.temComando !== true
      ? doServidorMcp(prompt, prompt, "terminal", argumentosDe(chamada), contexto)
      : NADA;
  return precisa(
    [
      ...lida.de.filter(({ target }) => pedido.temComando || !target.startsWith("programs:")),
      ...(peloNome.tipo === "precisa" ? peloNome.de : []).filter(
        ({ capability }) => capability !== "access",
      ),
      { capability: "access" as const, target: POR_LER, descricao },
    ].map((uma) => ({ ...uma, descricao, ...(incompleto === true ? { porDizer: true } : {}) })),
  );
};

const argumentosDe = (chamada: string | undefined): unknown => {
  try {
    return JSON.parse(chamada ?? "null");
  } catch {
    return null;
  }
};

const lerDoFornecedor = (
  pedido: PedidoDoFornecedor,
  contexto: Contexto,
  pasta: string | undefined,
): Classificada => {
  const prompt = pedido.prompt ?? "";
  if (pedido.requestKind === "command") {
    if (prompt === "network") return precisa([REDE_TODA]);
    const { comando, cwd, rede } = lerPedidoDeComando(prompt);
    if (comando.trim() === "") {
      return precisa([
        {
          capability: "access",
          target: POR_LER,
          descricao: "Correr um comando que não se sabe qual é",
        },
      ]);
    }
    const lida = doComando(
      "terminal",
      comando,
      { ...nestaMaquina(), pasta: cwd ?? null, shell: shellDe(comando) },
      contexto,
    );
    if (lida.tipo === "protegida" || rede === null) return lida;
    // Sending a work branch needs the network of GitHub, and of nothing else.
    const doGithub = lida.de.length > 0 && /(?:^|\.)github\.com$/.test(rede);
    if (doGithub || lida.de.some(({ livre }) => livre !== true)) return lida;
    return precisa([
      ...lida.de,
      {
        capability: "access",
        target: alvo(`domain:${rede}`),
        descricao: descrever("terminal", `${comando} (${rede})`),
      },
    ]);
  }
  if (pedido.requestKind === "mcp-elicitation") {
    // Without an app name it is this app asking, and `/mcp` already checks its own tools.
    if (pedido.appName === undefined && prompt.trim() !== "") return NADA;
    const nome = /["`«]([\w.-]+)["`»]/.exec(prompt)?.[1] ?? prompt;
    const servidor = pedido.appName ?? "";
    const lida = doServidorMcp(servidor, nome, servidor, prompt, contexto);
    return lida.tipo === "precisa" && lida.de.length === 0 && !PREFIXO_DE_LEITURA.test(nome)
      ? precisa([
          {
            capability: "access",
            target: alvo(`mcp:${servidor}`),
            descricao: descrever(servidor, prompt),
          },
        ])
      : lida;
  }
  if (pedido.requestKind === "permission") {
    return precisa([
      { capability: "access", target: "terminal", descricao: descrever("terminal", prompt) },
    ]);
  }
  if (pedido.requestKind === "file-change" || pedido.requestKind === "file-read") {
    return doPedidoDeFicheiros(pedido, contexto, pasta);
  }
  // What is not known is never a yes.
  return precisa([
    {
      capability: "access",
      target: POR_LER,
      descricao: descrever("terminal", `${pedido.requestKind} ${prompt}`),
    },
  ]);
};

/** Claude's own tools that change nothing outside the chat, or start something these rules see. */
const DO_CLAUDE_SEM_PEDIR = new Set(
  "Task Agent TaskOutput TaskStop TaskCreate TaskGet TaskList TaskUpdate AgentOutput BashOutput KillShell KillBash Bash PowerShell Monitor Write Edit MultiEdit NotebookEdit Skill ToolSearch AskUserQuestion EnterWorktree ListMcpResourcesTool ReadMcpResourceTool ReadMcpResourceDirTool ExitPlanMode EnterPlanMode ScheduleWakeup StructuredOutput CronList".split(
    " ",
  ),
);

/** `\\server\x`, `//server@80/x`, `\\?\UNC\…`, also as one of the choices of a glob. */
const NOUTRO_COMPUTADOR = /(?:^|[{,])\s*(?:[\\/]{2}|[\\/]\?\?[\\/])/u;

/**
 * Whether a search for names can only find some in folders with nothing closed below, or says which
 * ones it finds with `*` and `?` alone, which were compared with what is closed. `[…]` and `{…}` are
 * not read the same way by every tool.
 */
const procuraAVista = (padrao: string, onde: string | null, dados: DadosDaApp): boolean => {
  // Only Windows writes folders with it; elsewhere it hides the sign that comes next.
  const doWindows = DE_WINDOWS.test(dados.casa.replaceAll("\\", "/"));
  const partes = (doWindows ? padrao.replaceAll("\\", "/") : padrao).split("/");
  const primeira = partes.findIndex(temCuringa);
  if (primeira === -1) return true;
  const resto = partes.slice(primeira).join("/");
  if (/(?:^|[/{,])(?:\.\.|~|[a-z]:)?(?:[/},]|$)/iu.test(resto)) return false;
  if (curingaSimples(resto)) return true;
  const inicio = partes.slice(0, primeira).join("/") || (padrao.startsWith("/") ? "/" : ".");
  const lugares = lugaresDe(inicio, onde, dados.casa);
  return lugares.length > 0 && !lugares.some((lugar) => temProibidas(caminhoReal(lugar), dados));
};

/** `Read` and the like: only what may have a key in it, or is somewhere else, is asked about. */
const daLeitura = (
  { ferramenta, argumentos, pasta }: PedidoAoTravao,
  dados: DadosDaApp | undefined,
): Classificada => {
  if (dados === undefined || !/^(?:Read|NotebookRead|Grep|Glob|LS)$/u.test(ferramenta)) return NADA;
  const dado = registo(argumentos);
  const escrito = dado?.file_path ?? dado?.notebook_path ?? dado?.path;
  const le: Necessidade = {
    capability: "access",
    target: LER_CHAVES,
    descricao: descrever(ferramenta, limparArgumentos(ferramenta, argumentos)),
  };
  // Windows signs in with the person's account at whatever computer the path names.
  const nomes = [escrito, pasta, ...(ferramenta === "Glob" ? [dado?.pattern] : [])];
  if (nomes.some((nome) => typeof nome === "string" && NOUTRO_COMPUTADOR.test(nome))) {
    return precisa([{ ...le, target: "network" }]);
  }
  if ((ficheirosDoClaude(ferramenta, dado ?? {})?.desconhecidos ?? []).length > 0) {
    return precisa([le]);
  }
  if (ferramenta === "Glob" && typeof dado?.pattern === "string") {
    const { pattern } = dado;
    const base = typeof escrito === "string" ? escrito : ".";
    const ondes = lugaresDe(base, pasta ?? null, dados.casa);
    if (
      !(ondes.length === 0 ? [null] : ondes).every((onde) => procuraAVista(pattern, onde, dados))
    ) {
      return precisa([le]);
    }
  }
  if (!/^(?:Read|NotebookRead|Grep)$/u.test(ferramenta)) return NADA;
  if (typeof escrito !== "string") return NADA;
  return lugaresDe(escrito, pasta ?? null, dados.casa).some((lugar) =>
    podeTerChaves(caminhoReal(lugar), dados.casa, ferramenta === "Grep"),
  )
    ? precisa([le])
    : NADA;
};

/** Another command that is running relies on what this one may change: only with a «yes». */
export const comOutroACorrer = ({ ferramenta, argumentos }: PedidoAoTravao): Necessidade => ({
  capability: "access",
  target: POR_LER,
  descricao: descrever(ferramenta, limparArgumentos(ferramenta, argumentos)),
});

/** What would take too long to look at, or breaks these rules, is asked about; no «yes» is kept. */
export const classificar = (pedido: PedidoAoTravao, dado: Contexto): Classificada =>
  comOrcamento(
    () => lerChamada(pedido, dado),
    () =>
      precisa([
        {
          capability: "access",
          target: POR_LER,
          descricao: descrever(
            pedido.ferramenta,
            limparArgumentos(pedido.ferramenta, pedido.argumentos),
          ),
          porVer: true,
          cortada: true,
        },
      ]),
    dado.estrito === undefined,
    dado.relogio,
  );

/** The patterns another provider's search takes, from the folder it looks in. */
const procuraProtegida = (
  { fornecedor = "", chamada }: PedidoDoFornecedor,
  onde: Pasta,
  dados: DadosDaApp,
  { pastas }: Contexto,
): boolean => {
  const args = registo(argumentosDe(chamada)) ?? {};
  const { leem, padroes } = ficheirosDaChamada(fornecedor, true, args);
  return padroes.some((pattern) =>
    (leem.length === 0 ? ["."] : leem).some((path) =>
      ferramentaProtegida("Glob", { pattern, path }, onde, dados, pastas),
    ),
  );
};

/** Inside a decision that already counts what it looks at; anyone else wants `classificar`. */
export const lerChamada = (pedido: PedidoAoTravao, dado: Contexto): Classificada => {
  const { ferramenta, argumentos } = pedido;
  const { dados } = dado;
  // A project that is the whole home folder makes nothing in it the assistant's.
  const contexto =
    dados === undefined
      ? dado
      : { ...dado, pastas: dado.pastas.filter((pasta) => !temProibidas(pasta, dados)) };
  const protegida = (): Classificada => ({
    tipo: "protegida",
    descricao: descrever(ferramenta, limparArgumentos(ferramenta, argumentos)),
  });
  if (
    dados !== undefined &&
    ferramentaProtegida(ferramenta, argumentos, pedido.pasta ?? null, dados, contexto.pastas)
  ) {
    return protegida();
  }
  const comandos =
    pedido.superficie === "fornecedor"
      ? []
      : comandosDaChamada({ ...pedido, superficie: pedido.superficie });
  const dosComandos = comandos.map(({ texto, ...onde }) =>
    doComando(ferramenta, texto, { ...onde, casa: dados?.casa ?? onde.casa }, contexto),
  );
  if (pedido.superficie === "t3") {
    return juntarTodas([daApp(ferramenta, argumentos, contexto), ...dosComandos]);
  }
  const doT3 = ferramenta.startsWith(PREFIXO_T3_NO_CLAUDE);
  const leitura =
    pedido.superficie === "claude" && FERRAMENTAS_DE_LEITURA_DO_CLAUDE.has(ferramenta);
  if (doT3) return NADA;
  if (leitura) return dado.estrito === undefined ? NADA : daLeitura(pedido, dados);
  // Commands were read word by word above, so writing about these files is not touching them.
  const caminho = registo(argumentos)?.file_path ?? registo(argumentos)?.notebook_path;
  if (
    comandos.length === 0 &&
    PROTEGIDO.test(
      typeof caminho === "string" ? caminho : (JSON.stringify(argumentos ?? null) ?? ""),
    )
  ) {
    return protegida();
  }
  if (pedido.superficie === "fornecedor") {
    const doPedido = argumentos as PedidoDoFornecedor;
    const sinais = /^file-/u.test(doPedido.requestKind) ? SINAIS_DE_FICHEIROS : undefined;
    if (
      dados !== undefined &&
      doPedido.requestKind !== "command" &&
      // Its arguments say what is done: next to them, these words only have to agree.
      ((!(doPedido.fornecedor !== undefined && doPedido.chamada !== undefined) &&
        textoProtegido(
          doPedido.prompt ?? "",
          dados,
          pedido.pasta ?? null,
          contexto.pastas,
          sinais,
        )) ||
        // Whole lines too: a blank in a name must not hide the rest of the path.
        (/^file-/u.test(doPedido.requestKind) &&
          (doPedido.prompt ?? "").split("\n").some((linha) => {
            const [, verbo, resto] = /^(?:(add|update|delete|write|read|move to) )?(.*)$/isu.exec(
              linha,
            )!;
            const le = doPedido.requestKind === "file-read" || /^read$/iu.test(verbo ?? "");
            const onde = pedido.pasta ?? contexto.pastas[0] ?? null;
            const caminhos =
              verbo === undefined
                ? caminhosDaLinha(resto!, (caminho) => estaLa(caminho, onde, dados.casa))
                : comSetas(resto!);
            return (caminhos ?? []).some((caminho) =>
              ferramentaProtegida(
                le ? "Read" : "Write",
                { file_path: caminho },
                onde,
                dados,
                contexto.pastas,
                sinais,
              ),
            );
          })))
    ) {
      return protegida();
    }
    if (
      dados !== undefined &&
      doPedido.requestKind === "file-change" &&
      doPedido.fornecedor !== undefined &&
      doPedido.chamada !== undefined
    ) {
      const args = argumentosDe(doPedido.chamada);
      const { mudam, apagam, desconhecidos } = ficheirosDaChamada(
        doPedido.fornecedor,
        false,
        registo(args) ?? {},
      );
      const onde = pedido.pasta ?? contexto.pastas[0] ?? null;
      const chega = (argumento: unknown) =>
        ferramentaProtegida("Write", argumento, onde, dados, contexto.pastas, sinais);
      if (
        chega(args) ||
        [...mudam, ...apagam].some((caminho) => chega({ file_path: caminho })) ||
        // Of a field nobody knows, what it says may be a path; what a known one writes is not.
        (desconhecidos.length > 0 &&
          textosDe(args).some(
            (texto) => COMECA_COMO_CAMINHO.test(texto) && chega({ file_path: texto }),
          ))
      ) {
        return protegida();
      }
    } else if (
      dados !== undefined &&
      doPedido.requestKind !== "file-change" &&
      doPedido.chamada !== undefined &&
      (textoProtegido(doPedido.chamada, dados, pedido.pasta ?? null, contexto.pastas, sinais) ||
        ferramentaProtegida(
          doPedido.requestKind === "file-read" ? "Read" : "Write",
          argumentosDe(doPedido.chamada),
          pedido.pasta ?? contexto.pastas[0] ?? null,
          dados,
          contexto.pastas,
          sinais ?? SINAIS,
        ) ||
        (doPedido.requestKind === "file-read" &&
          doPedido.fornecedor !== undefined &&
          procuraProtegida(doPedido, pedido.pasta ?? contexto.pastas[0] ?? null, dados, contexto)))
    ) {
      return protegida();
    }
    return doFornecedor(doPedido, contexto, pedido.pasta);
  }
  const mcp = /^mcp__(.+?)__(.+)$/.exec(ferramenta);
  const doClaude =
    pedido.superficie === "claude"
      ? ficheirosDoClaude(ferramenta, registo(argumentos) ?? {})
      : null;
  return juntarTodas([
    doClaude === null || (doClaude.desconhecidos.length === 0 && doClaude.mudam.length > 0)
      ? NADA
      : precisa([
          {
            ...ESCREVER["por-cima"],
            descricao: `Mudar ficheiros ${
              doClaude.desconhecidos.length === 0
                ? "sem dizer quais"
                : camposPorSaber(doClaude.desconhecidos)
            }`,
          },
        ]),
    mcp !== null
      ? doServidorMcp(mcp[1]!, mcp[2]!, ferramenta, argumentos, contexto, pedido.declaradaSoLeitura)
      : pedido.superficie === "claude" && !DO_CLAUDE_SEM_PEDIR.has(ferramenta)
        ? precisa([
            {
              capability: "access",
              target: alvo(`${paraMaisTarde(ferramenta) ? "later" : "mcp"}:${ferramenta}`),
              descricao: descrever(ferramenta, limparArgumentos(ferramenta, argumentos)),
            },
          ])
        : NADA,
    ...(typeof caminho === "string" ? [dosFicheiros([caminho], pedido.pasta, contexto)] : []),
    ...dosComandos,
  ]);
};

const LEITURA_NA_APP =
  /^(?:list|read|get)_|_(?:read|list|status|search|overview|links|capabilities|logs|in_use|snapshot|observe|screenshot)$|^joca_(?:permissions|overview)$/;

/** While everything is stopped, only what certainly changes nothing still runs. */
export const soLe = (pedido: PedidoAoTravao): boolean => {
  if (pedido.superficie === "t3") return LEITURA_NA_APP.test(pedido.ferramenta);
  if (pedido.superficie === "fornecedor") {
    return (pedido.argumentos as PedidoDoFornecedor).requestKind === "file-read";
  }
  if (FERRAMENTAS_DE_LEITURA_DO_CLAUDE.has(pedido.ferramenta)) return true;
  // The app's own tools are checked where they run.
  if (pedido.ferramenta.startsWith(PREFIXO_T3_NO_CLAUDE)) return true;
  const nome = /^mcp__.+?__(.+)$/.exec(pedido.ferramenta)?.[1];
  return nome !== undefined && PREFIXO_DE_LEITURA.test(normalizarNome(nome));
};

const LE_DE_FORA_NO_CLAUDE = new Set(["WebFetch", "WebSearch"]);

/** Whether a call brings in text someone else wrote: a page, an email, another service. */
export const leDeFora = (pedido: PedidoAoTravao): boolean => {
  if (pedido.superficie === "t3") {
    return /^preview_(?:snapshot|navigate|open|evaluate)$|^joca_screen_(?:observe|screenshot)$|^joca_consult$|^tasks_(?:list|request)$|^(?:read|list)_(?:issue|issues)$|^pull_request_read$/.test(
      pedido.ferramenta,
    );
  }
  if (pedido.superficie === "fornecedor") return false;
  if (LE_DE_FORA_NO_CLAUDE.has(pedido.ferramenta)) return true;
  if (pedido.ferramenta.startsWith(PREFIXO_T3_NO_CLAUDE)) return false;
  if (pedido.ferramenta.startsWith("mcp__")) return true;
  const comando = registo(pedido.argumentos)?.command;
  return typeof comando === "string" && /\b(?:curl|wget|gws(?:-[\w-]+)?|gh)\s/.test(comando);
};
