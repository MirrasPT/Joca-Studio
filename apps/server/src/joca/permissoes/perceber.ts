/**
 * What a command of an assistant does, when all of it can be told: what it reads, writes and
 * deletes, program by program, on the disk as it is. It goes ahead without asking only when the
 * whole text fits `portaBash.ts` and each program, option and word fits `tabela.ts`; anything else
 * is «not read», and the person is asked.
 */
import type { JocaCapability } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { curingaSimples, serveCuringa } from "../comandos/curinga.ts";
import type { Corrida } from "../comandos/ler.ts";
import { ACABA_EM_PONTO, DE_WINDOWS } from "../comandos/pasta.ts";
import {
  desistir,
  lerPortaBash,
  NaoPercebo,
  type PalavraDoBash,
  type Termo,
  termo,
} from "../comandos/portaBash.ts";
import {
  type Antes,
  contarDemora,
  type Demora,
  demoraDe,
  ESPERA_ENTRADA,
  type Medidas,
  VERSAO_LOGO,
} from "./demora.ts";
import { type Disco, type OpcoesDeSaidas, type Saidas, verDisco } from "./disco.ts";
import { correDepois, eGuiaoDeProjeto } from "./escrever.ts";
import { gitEm, podemVirLigacoes } from "./perceberGit.ts";
import {
  alcance,
  type Alcance,
  type DadosDaApp,
  mandaNaApp,
  podeTerChaves,
  PROTEGIDO,
} from "./protegido.ts";
import { type Encaixe, encaixar, JA_PEDIDO, type Peca, temForma } from "./tabela.ts";

export interface Precisa {
  readonly capability: JocaCapability;
  readonly target: string;
  readonly destinatarios?: ReadonlyArray<string> | null;
  readonly livre?: true;
  /** The folder whose files it deletes or writes over, when it is known. */
  readonly pasta?: string | undefined;
  readonly parte: string;
}

export interface OndePercebe {
  readonly pasta: string;
  readonly casa: string;
  readonly dados: DadosDaApp;
  /** The assistant's folder, the chat's and the temporary ones: what is in them is its own. */
  readonly pastas: ReadonlyArray<string>;
  /** The project the chat works in; null in the assistant's own chat. */
  readonly projeto: string | null;
  /**
   * While it runs, whoever could change links, branches or what is ignored in the folders it relies
   * on is held back; it leaves them in `apoios`. `presos` false: only until its first slow step.
   * `excluiu`: told of each file Git's settings name for what is ignored.
   */
  readonly emCurso?:
    | {
        readonly presos: boolean;
        readonly apoios: Set<string>;
        readonly excluiu?: (ficheiro: string) => void;
      }
    | undefined;
  /** What the rules for sending, publishing and the like say of one program. */
  readonly regras: (corrida: Corrida) => ReadonlyArray<Precisa>;
}

export type Percebido =
  | { readonly tipo: "recusa"; readonly linha: string; readonly naApp: boolean }
  | {
      readonly tipo: "lido";
      /** False: something in it could not be followed, or is a program that may do anything. */
      readonly tudo: boolean;
      readonly precisa: ReadonlyArray<Precisa>;
    };

/** Never «from now on»: what it runs is not known from its name. */
export const POR_LER = "programs:unread";

class Recusa extends Schema.TaggedError<Recusa>()("Recusa", { naApp: Schema.Boolean }) {}
const eRecusa = Schema.is(Recusa);
const naoPercebido = Schema.is(NaoPercebo);

/** Settings and histories where a key may be written. */
export const LER_CHAVES = "private";

/** One program with its final words. */
interface Execucao {
  readonly programa: Termo;
  readonly args: ReadonlyArray<Termo>;
  readonly pasta: string;
  /** After a `|`: it is given what the one before wrote. */
  readonly noTubo: boolean;
  /** What comes before it: when that takes long, another request may have changed the disk by then. */
  readonly antes: Antes;
  /** The folders this command surely made, and what came since: until then they were not there. */
  readonly novas?: ReadonlyArray<{ readonly real: string; readonly antes: Antes }>;
}
/** It fails where there is anything already, a link too, so what it makes is a new folder. */
const fazNova = ({ programa, args }: Pick<Execucao, "programa" | "args">) =>
  programa.texto === "mkdir" && !args.some(({ texto }) => texto.startsWith("-"));

const PASTAS_DE_PROGRAMAS =
  /^(?:\/(?:usr\/(?:local\/)?)?s?bin|\/opt\/homebrew\/bin|\/mingw64\/bin)\/([\w.+-]+)$/u;
/**
 * Known to print their version and stop, whatever the project has in it: `cargo`, `yarn`, `pnpm`,
 * `dotnet`, `gradle`, `flutter` and others first start the one a file there names. Told so by a
 * letter, `bash -v` or `python -v` still run what comes by the pipe, `cmd` runs it whatever it is
 * told, and `shutdown -h` turns it off.
 */
const DIZEM_A_VERSAO = new Set(
  "sh bash zsh ksh fish tcsh pwsh node deno ruby perl lua python pypy py sqlite mysql mariadb psql mongosh redis-cli npm npx pip rsync docker podman docker-compose nerdctl tmux claude codex make cmake ninja git gh curl brew rg jq".split(
    " ",
  ),
);
/** With one of these, a version manager stands in for any of them, and may be led anywhere. */
const ESCOLHE_A_VERSAO =
  /^(?:\.[\w-]+-versions?|\.nvmrc|\.sdkmanrc|\.prototools|\.config|\.?mise(?:\.[\w-]+)*(?:\.toml)?)$/iu;
const VERSAO_POR_LETRA: ReadonlyMap<string, RegExp> = new Map([
  ...["node", "deno", "npm", "npx", "ruby", "perl", "pwsh"].map((nome) => [nome, /^-v$/u] as const),
  ...["python", "pypy", "py"].map((nome) => [nome, /^-V$/u] as const),
]);
/** The one word it is given asks for its version, and nothing is run. */
export const soVersao = (programa: string, args: ReadonlyArray<{ readonly texto: string }>) => {
  const [unico, ...mais] = args;
  if (unico === undefined || mais.length > 0) return false;
  // `python3.12`, `node22.exe` and `pip3` are `python`, `node` and `pip`.
  const nome = programa
    .replace(/\.(?:exe|cmd|bat|com|ps1)$/u, "")
    .replace(/(?<=[a-z])[-.]?\d[\d.]*$/u, "");
  return (
    VERSAO_POR_LETRA.get(nome)?.test(unico.texto) === true ||
    (unico.texto === "--version" && DIZEM_A_VERSAO.has(nome))
  );
};

type Le = (alvo: Termo) => void;

/** What a program can do to the disk, for the rules of each one. */
export interface Mao {
  readonly o: Execucao;
  readonly disco: Disco;
  readonly quem: OndePercebe;
  /** `real`: the one file or folder it is about, when there is only one. */
  readonly pede: (capability: JocaCapability, target: string, real?: string) => void;
  readonly pedeEnviar: (host: string) => void;
  readonly recusar: () => never;
  /** Where it leads; gives up when that cannot be told. */
  readonly onde: (alvo: Termo, ultimo?: boolean) => string;
  readonly alcance: (real: string) => Alcance;
  readonly nossa: (real: string) => boolean;
  /**
   * The links below a folder that lead out of it, of the project and of the assistant's folders: the
   * one question asked of a tree before a program goes through all of it.
   */
  readonly saidas: (real: string, opcoes?: OpcoesDeSaidas) => Saidas;
  /** Its name, date or size, not what is inside. */
  readonly ver: Le;
  readonly ler: Le;
  /** Everything below it; `segue`: links included. */
  readonly lerTudo: (alvo: Termo, segue: boolean) => void;
  readonly escrever: Le;
  /**
   * The one place every new or changed file and folder goes through. `dentro`: what a folder brings
   * with it, by the names it will have there; null when nobody saw it.
   */
  readonly destino: (alvo: Termo, dentro?: ReadonlyArray<string> | null) => string;
  readonly mover: (origens: ReadonlyArray<Termo>, para: Termo, copia: boolean) => void;
  /** Unpacked into a folder: what lands there is not known. */
  readonly despejar: Le;
  readonly apagar: Le;
  readonly criarPasta: Le;
  /**
   * Gives up when that may be a link by the time this runs, or have one below it with `tudo`: Git
   * brings them with a branch or a copy of a repository, without asking.
   */
  readonly firme: (real: string, tudo?: boolean) => void;
  /** Another program, by its own rules. */
  readonly correr: (o: Execucao) => void;
}

const nomeDe = (texto: string) => texto.replace(/\/+$/u, "").replace(/^.*\//su, "");
const DISPOSITIVO = /^\/dev\/(?:null|stdout|stderr|tty)$/u;

/** The words and options that name a path, each by its kind. */
const tocar = (m: Mao, { tipo, alvo }: Peca) => {
  // What comes in, or the screen.
  if (alvo.texto === "-") return;
  switch (tipo) {
    case "L":
      return m.ler(alvo);
    case "V":
      return m.ver(alvo);
    case "A":
      if (alvo.sob === undefined && /^(?:pasta|incerto)$/u.test(m.disco.tipo(m.onde(alvo)))) {
        return m.lerTudo(alvo, true);
      }
      return m.ler(alvo);
    case "W":
      return m.escrever(alvo);
    case "D":
      return m.criarPasta(alvo);
  }
};
const tocarTudo = (m: Mao, { opcoes, palavras }: Encaixe) => {
  for (const [, valor] of opcoes) if (valor !== null) tocar(m, valor);
  for (const palavra of palavras) tocar(m, palavra);
};
const alvosDe = ({ palavras }: Encaixe, tipo: string) =>
  palavras.flatMap((um) => (um.tipo === tipo ? [um.alvo] : []));

const pesquisar = (m: Mao, e: Encaixe) => {
  const rg = e.nome === "rg";
  const segue = e.tem(...(rg ? ["-L", "--follow"] : ["-R"]));
  const ficheiros = alvosDe(e, "L");
  // Claude's own `grep` looks through the folder when it is given no file.
  if (ficheiros.length === 0 && !m.o.noTubo) return m.lerTudo(termo("."), segue);
  for (const um of ficheiros) {
    if (um.texto === "-") continue;
    if (rg || segue || e.tem("-r", "--recursive")) m.lerTudo(um, segue);
    else m.ler(um);
  }
};
const transferir = (m: Mao, e: Encaixe) => {
  const alvos = alvosDe(e, "G");
  m.mover(alvos.slice(0, -1), alvos.at(-1)!, e.nome === "cp");
};

/** Programs that do more with their words than the kinds of `tabela.ts` say. */
const EFEITOS: Readonly<Record<string, (m: Mao, e: Encaixe) => void>> = {
  grep: pesquisar,
  egrep: pesquisar,
  fgrep: pesquisar,
  rg: pesquisar,
  cp: transferir,
  mv: transferir,
  mkdir: (m, e) => {
    for (const alvo of alvosDe(e, "D")) {
      const pai = m.onde(alvo).replace(/\/[^/]*$/u, "");
      // It makes nothing then, and what comes after would find no folder there.
      if (!e.tem("-p", "--parents") && m.disco.tipo(pai) !== "pasta") desistir("mkdir");
      m.criarPasta(alvo);
    }
  },
  rmdir: (m, e) => alvosDe(e, "G").forEach(m.apagar),
  rm: (m, e) => {
    const alvos = alvosDe(e, "G");
    alvos.forEach(m.apagar);
    esvaziaATudo(m, alvos);
  },
  sed: (m, e) => {
    tocarTudo(m, e);
    if (!e.tem("-i")) return;
    // It starts with what comes before the `|`, which may still have to read that file.
    if (m.o.noTubo) desistir("| sed -i");
    alvosDe(e, "L").forEach(m.escrever);
  },
  curl: (m, e) => {
    tocarTudo(m, e);
    // Any text it is given goes with the request, and `@` takes it from a file.
    const textos = e.opcoes.flatMap(([, valor]) => (valor?.tipo === "T" ? [valor.alvo.texto] : []));
    if (textos.length === 0) return;
    if (textos.some((um) => um.startsWith("@"))) desistir("curl @");
    for (const { texto } of alvosDe(e, "U")) {
      m.pedeEnviar(/^https?:\/\/([^/?#:]+)/iu.exec(texto)![1]!);
    }
  },
};
/** On a Mac `sed -i` takes the next word for the end of a name, and the first file for what to do. */
const doSed = (args: ReadonlyArray<Termo>, mac: boolean): ReadonlyArray<Termo> => {
  const onde = args.findIndex(({ texto }) => texto === "-i");
  if (onde === -1 || !mac) return args;
  const uma = args.findLastIndex(({ texto }) => texto === "-i") === onde;
  return uma && args[onde + 1]?.texto === "" ? args.toSpliced(onde + 1, 1) : desistir("sed -i");
};

/** `rm *` in its own folder leaves nothing there, however the names are given. */
function esvaziaATudo(m: Mao, alvos: ReadonlyArray<Termo>) {
  const idos = new Set(alvos.flatMap((um) => (um.sob === undefined ? [m.onde(um, false)] : [])));
  for (const pasta of m.quem.pastas) {
    const real = m.disco.onde(pasta, "/") ?? "";
    if ([...idos].some((um) => nomeDe(um) === "memoria" && um === `${real}/memoria`)) {
      m.pede("delete", "files");
    }
    if (pasta === m.quem.pastas[0]) {
      const la = (m.disco.nomes(real) ?? []).filter((nome) => !nome.startsWith("."));
      if (la.length > 1 && la.every((nome) => idos.has(`${real}/${nome}`))) {
        m.pede("delete", "files");
      }
    }
  }
}

/** No key or setting is kept in one of these. */
const DOCUMENTOS =
  /\.(?:pdf|docx?|xlsx?|pptx?|od[tsp]|pages|jpe?g|png|gif|webp|heic|svg|tiff?|psd|mp[34]|mov|m4[av]|wav|avi|mkv)$/iu;
/** Windows looks in the project first, and Git Bash takes a `.lnk` for a link. */
const PROGRAMA = /\.(?:exe|com|bat|cmd|scr|pif|vb[se]|jse|ws[fh]|msc|hta|lnk)$/iu;
/** Folders laid out like the inside of `.git`: with a `HEAD` beside them, Git takes them for it. */
const DE_UM_REPOSITORIO = /^(.*)\/(?:config|objects|refs|hooks|info|packed-refs)(?:\/|$)/iu;
const SEM_EXTENSAO = /(?:^|\/)\.?[^./]+$/u;
const NAO_VOLTA = /(?:^|\/)(?:\.git|\.env(?:\.[\w.]+)?)$/u;

/** For what is looked at before anything runs. */
const SEM_NADA = contarDemora().antes();

/** One command being read: the disk as it goes, what it needs so far, and the hands of each program. */
export const lerCom = (
  comando: string,
  quem: OndePercebe,
  percorrer: (mesa: {
    readonly disco: Disco;
    readonly maoDe: (o: Execucao) => Mao;
    readonly correr: (o: Execucao) => () => Demora;
  }) => void,
): Percebido => {
  const windows = DE_WINDOWS.test(quem.casa.replaceAll("\\", "/"));
  const casa = windows ? quem.casa.replaceAll("\\", "/") : quem.casa;
  const disco = verDisco(quem.casa);
  const precisa: Array<Precisa> = [];
  /** Asked under that name, but what they do is known. */
  const seguidas = new Set<Precisa>();
  const alcances = new Map<string, Alcance>();
  const minhas = quem.pastas.flatMap((pasta) => disco.onde(pasta, "/") ?? []);
  const alcanceDe = (real: string): Alcance => {
    let achado = alcances.get(real);
    if (achado === undefined) {
      // Neither inside nor above anything closed: so is all that is in that folder.
      const pai = /^(.*[^/:])\/[^/]+$/su.exec(real)?.[1];
      achado =
        pai !== undefined && alcanceDe(pai) === null
          ? null
          : alcance(real, quem.dados, minhas, true);
      alcances.set(real, achado);
    }
    return achado;
  };
  // A project that is the whole home folder makes nothing in it the assistant's.
  const proprias = minhas.filter((pasta) => alcanceDe(pasta) === null);
  const nossa = (real: string) => proprias.some((pasta) => real.startsWith(`${pasta}/`));
  let linhaAtual = comando;

  const maoDe = (o: Execucao): Mao => {
    const linha = [o.programa, ...o.args].map(({ texto }) => texto).join(" ");
    const pede: Mao["pede"] = (capability, target, real) =>
      void precisa.push({
        capability,
        target: guardavel(target),
        ...(real === undefined || eGuiaoDeProjeto(real) ? {} : { pasta: pastaDoAlvo(real) }),
        parte: linha,
      });
    const pastaDoAlvo = (real: string) =>
      disco.tipo(real) === "ficheiro" ? real.slice(0, real.lastIndexOf("/")) : real;
    /** Reading it is not refused, but the person says each time. */
    const espreitar = (real: string, tudo = false) => {
      if (!podeTerChaves(real, casa, tudo)) return;
      const leitura: Precisa = { capability: "access", target: LER_CHAVES, parte: linha };
      seguidas.add(leitura);
      precisa.push(leitura);
    };
    const recusar = (): never => {
      linhaAtual = linha;
      throw new Recusa({ naApp: false });
    };
    /** A `*` the shell found nothing for stays as it was, and names nothing. */
    const semNada = (texto: string) =>
      /[*?]/u.test(texto) &&
      !/["<>|:\\]/u.test(texto) &&
      disco.glob(texto, o.pasta, true)?.[0] === texto;
    const onde: Mao["onde"] = (alvo, ultimo = true) =>
      // Windows opens `x.` as `x`, link or not, and no file has these in its name.
      alvo.sob === undefined &&
      windows &&
      (ACABA_EM_PONTO.test(alvo.texto) ||
        (/[*?"<>|:]/u.test(alvo.texto.replace(/^[a-z]:/iu, "")) && !semNada(alvo.texto)))
        ? desistir("caminho incerto")
        : (disco.onde(alvo.sob ?? alvo.texto, o.pasta, ultimo) ?? desistir(alvo.texto));
    const firme: Mao["firme"] = (escrito, tudo = false) => {
      const real = fazNova(o) ? escrito.replace(/\/[^/]*$/u, "") : escrito;
      const dela = (pasta: string) =>
        (tudo ? `${real}/x` : real).startsWith(`${pasta}/`) ||
        (tudo && pasta.startsWith(`${real}/`));
      if (real === disco.onde(".", o.pasta) || !minhas.some(dela)) return;
      if (o.antes.algum()) for (const pasta of minhas.filter(dela)) quem.emCurso?.apoios.add(pasta);
      const nova = o.novas?.find((uma) => `${real}/`.startsWith(`${uma.real}/`));
      if ((nova ?? o).antes.podemMudar()) {
        if (!windows || minhas.some(podemVirLigacoes)) desistir("depois de uma espera");
      }
    };
    const ver: Le = (alvo) => {
      if (alcanceDe(onde(alvo)) === "dentro") recusar();
    };
    const pastasEm = (alvo: Termo, abre = false) =>
      disco.arvore(
        onde(alvo),
        alvo.achados?.semModulos === true ? new Set(["node_modules"]) : undefined,
        abre,
      ) ?? desistir("pasta grande demais");
    const lerTudo: Mao["lerTudo"] = (alvo, segue) => {
      const real = onde(alvo);
      const aqui = alcanceDe(real);
      if (aqui === "dentro" || aqui === "acima") recusar();
      firme(real, segue);
      espreitar(real, true);
      if (!segue && alvo.sob === undefined) return;
      for (const pasta of pastasEm(alvo, alvo.sob === undefined)) {
        const la = alcanceDe(pasta);
        if (la === "dentro" || la === "acima") recusar();
      }
    };
    /** Whether a name like these is among what is kept closed; `null` when there is too much there. */
    const guardaAlgum = (nomes: string): boolean | null => {
      let certo = true;
      for (const guardado of [...quem.dados.raizes, ...(quem.dados.chaves ?? [])]) {
        const inicio = disco.onde(guardado, "/");
        const pastas = inicio === null ? null : disco.arvore(inicio);
        certo &&= pastas !== null;
        for (const pasta of pastas ?? []) {
          for (const nome of disco.nomes(pasta) ?? []) {
            if (serveCuringa(nomes, nome) && alcanceDe(`${pasta}/${nome}`) === "dentro")
              return true;
          }
        }
      }
      return certo ? false : null;
    };
    /** Whatever a search found, to be copied. */
    const lerAchados: Le = (alvo) => {
      const nomes = alvo.achados?.nomes;
      if (
        nomes === undefined ||
        !curingaSimples(nomes) ||
        !DOCUMENTOS.test(nomes) ||
        alcanceDe(onde(alvo)) !== "acima"
      ) {
        return lerTudo(alvo, true);
      }
      if (guardaAlgum(nomes) === true) recusar();
      const copia: Precisa = { capability: "access", target: POR_LER, parte: linha };
      seguidas.add(copia);
      precisa.push(copia);
    };
    const ler: Le = (alvo) => {
      if (alvo.sob !== undefined) return lerTudo(alvo, true);
      const real = onde(alvo);
      // What is not a plain file may be anything: a socket, a disk, another program's output.
      if (/^\/(?:dev|proc)\//u.test(real) && !DISPOSITIVO.test(real)) desistir(real);
      if (alcanceDe(real) === "dentro") recusar();
      firme(real);
      espreitar(real);
    };
    const eDeOutros = (real: string) => PROGRAMA.test(real) || correDepois(real, quem.casa, minhas);
    const destino: Mao["destino"] = (alvo, dentro = []) => {
      const real = onde(alvo);
      // Git's own folders on Windows are somewhere this cannot see, and it runs what is in some.
      if (/^\/(?:dev|proc)\//u.test(real) || (windows && !DE_WINDOWS.test(real))) desistir(real);
      if (alcanceDe(real) !== null || PROTEGIDO.test(real)) recusar();
      firme(real);
      const tudo = [real, ...(dentro ?? ["x"]).map((nome) => `${real}/${nome}`)];
      const repositorio = DE_UM_REPOSITORIO.exec(real)?.[1];
      if (
        tudo.some(eDeOutros) ||
        (repositorio !== undefined && disco.tipo(`${repositorio}/HEAD`) !== "nada")
      ) {
        pede("access", "tools");
      } else if (!nossa(real)) pede("access", "files", real);
      return real;
    };
    const escrever: Le = (alvo) => {
      if (alvo.sob !== undefined) {
        lerTudo(alvo, true);
        return void destino(termo(onde(alvo)), null);
      }
      if (!DISPOSITIVO.test(alvo.texto)) disco.criar(destino(alvo), "ficheiro");
    };
    const saidas: Mao["saidas"] = (real, opcoes) =>
      disco.saidas(
        real,
        (la) =>
          alcanceDe(la) === null &&
          [real, ...minhas].some((pasta) => la === pasta || la.startsWith(`${pasta}/`)),
        opcoes,
      );
    /** Copied, moved or written over, a folder is gone through with every link there is in it. */
    const semSaidas = (real: string) => {
      const { fora, tudo } = saidas(real);
      if (fora.some((la) => /^(?:dentro|acima)$/u.test(alcanceDe(la) ?? ""))) recusar();
      if (fora.length > 0 || !tudo) desistir("ligação para fora");
      pastasEm(termo(real), true);
    };
    /** Every name below a folder, as it is written from there. */
    const conteudoDe = (real: string): ReadonlyArray<string> =>
      ["x", ...(disco.mudouEm(real) ? desistir("pasta mexida") : [])].concat(
        pastasEm(termo(real)).flatMap((pasta) =>
          !`${pasta}/`.startsWith(`${real}/`)
            ? []
            : (disco.nomes(pasta) ?? desistir("pasta por ver")).map((nome) =>
                `${pasta}/${nome}`.slice(real.length + 1),
              ),
        ),
      );
    /**
     * Windows runs a file by what is in it, and Git Bash gives a copy the `.exe` it is missing: what
     * counts is the file that is really there. `final`: the name it gets.
     */
    const trazPrograma = (real: string, final: string): boolean => {
      if (!windows) return false;
      // Git's own folders, which cannot be seen from here.
      if (!DE_WINDOWS.test(real) || PROGRAMA.test(real)) return true;
      if (disco.mudou(real)) return SEM_EXTENSAO.test(final);
      if (disco.tipo(real) === "nada") return disco.tipo(`${real}.exe`) !== "nada";
      const inicio = disco.inicio(real);
      return inicio.startsWith("MZ") || (inicio.startsWith("#!") && SEM_EXTENSAO.test(final));
    };
    /** Another request writes one that starts with `#!` unasked, while its name says it is a text. */
    const podeVirPrograma = (final: string) =>
      windows && SEM_EXTENSAO.test(final) && o.antes.tarde();
    const mover: Mao["mover"] = (origens, para, copia) => {
      if (para.glob === true || para.sob !== undefined) desistir("destino");
      const sitio = onde(para);
      const naPasta = disco.tipo(sitio) === "pasta";
      // Deleted by this command, if that went well: it may land there or inside.
      const certo = disco.tipo(sitio) !== "incerto";
      if (origens.length > 1 && !naPasta) desistir("destino");
      for (const origem of origens) {
        if (origem.sob !== undefined) {
          if (!copia) return desistir("mover o que não se vê");
          lerAchados(origem);
          disco.criar(destino(para, null), "incerta");
          continue;
        }
        // Only Windows writes a folder with `\\`; elsewhere it is a letter of the name.
        const nome = nomeDe(windows ? origem.texto.replaceAll("\\", "/") : origem.texto);
        // Copied as a link, or moved, it leads outside from its new place.
        if (disco.eAtalho(origem.texto, o.pasta)) desistir("atalho");
        const real = onde(origem);
        const ePasta = disco.tipo(real) === "pasta";
        if (disco.tipo(real) === "incerto") desistir("origem mexida");
        // On a Mac `cp -R a/ b` copies what is inside `a`.
        if (/^\.{0,2}$/u.test(nome) || (ePasta && /[\\/]$/u.test(origem.texto))) {
          return desistir("juntar pastas");
        }
        if (!copia) {
          if (alcanceDe(real) !== null || PROTEGIDO.test(real)) recusar();
          firme(real);
          if (correDepois(real, quem.casa, minhas)) pede("access", "tools");
        } else if (ePasta) lerTudo(origem, false);
        else ler(origem);
        if (ePasta) semSaidas(real);
        const dentro = `${sitio.replace(/\/$/u, "")}/${nome}`;
        const conteudo = ePasta ? conteudoDe(real) : [];
        const finais = (certo ? [naPasta ? dentro : sitio] : [sitio, dentro]).map((alvo) =>
          destino(termo(alvo), conteudo),
        );
        if (ePasta) finais.filter((final) => disco.tipo(final) === "pasta").forEach(semSaidas);
        if (
          ePasta
            ? copia &&
              conteudo.some((um) => SEM_EXTENSAO.test(um) && trazPrograma(`${real}/${um}`, um))
            : finais.some((final) => trazPrograma(real, final) || podeVirPrograma(final))
        ) {
          pede("access", "tools");
        }
        if (!copia) {
          // Once in its own folder it could be deleted without a word.
          const some = finais.some((final) => nossa(final) || /\/\.trash(?:\/|$)/iu.test(final));
          if (!nossa(real)) pede(some ? "delete" : "access", "files", real);
          disco.tirar(real);
        }
        disco.criar(finais.at(-1)!, ePasta ? "incerta" : "ficheiro");
        if (!certo) disco.criar(sitio, "incerta");
      }
    };
    return {
      o,
      disco,
      quem: { ...quem, pastas: minhas },
      pede,
      pedeEnviar: (host) =>
        void precisa.push({
          capability: "send",
          target: "web",
          destinatarios: [host.toLowerCase()],
          parte: linha,
        }),
      recusar,
      onde,
      alcance: alcanceDe,
      nossa,
      saidas,
      ver,
      ler,
      lerTudo,
      escrever,
      destino,
      mover,
      despejar: (alvo) => {
        const real = destino(alvo, null);
        // Nobody saw what is in there, and some of it may run later.
        if (nossa(real)) pede("access", "files", real);
        disco.criar(real, "incerta");
      },
      apagar: (alvo) => {
        disco.tirar(onde(alvo));
        if (alvo.sob !== undefined) {
          if (alcanceDe(onde(alvo)) !== null) recusar();
          return pede("delete", "files", onde(alvo));
        }
        const real = onde(alvo, false);
        firme(real);
        for (const um of new Set([real, onde(alvo)])) {
          const la =
            um === real && disco.eAtalho(real, "/")
              ? alcance(real, quem.dados, minhas)
              : alcanceDe(um);
          if (la === "dentro" || la === "so-ler" || PROTEGIDO.test(um)) recusar();
          // Deleting a link leaves what it leads to alone.
          if (la === "acima" && um === real) recusar();
        }
        if (correDepois(real, quem.casa, minhas)) pede("access", "tools");
        if (NAO_VOLTA.test(real)) pede("delete", "files");
        else if (!nossa(real)) pede("delete", "files", real);
      },
      criarPasta: (alvo) => {
        if (disco.tipo(onde(alvo)) === "pasta") return;
        const real = destino(alvo, ["x"]);
        for (let ate = real; disco.tipo(ate) !== "pasta" && ate.includes("/");) {
          if (ate !== real && eDeOutros(ate)) pede("access", "tools");
          disco.criar(ate, "pasta");
          ate = ate.slice(0, ate.lastIndexOf("/"));
        }
      },
      firme,
      correr,
    };
  };

  /** Whether a file from this folder up says which version to run. */
  const escolheAVersao = (programa: string, daqui: string): boolean => {
    let pasta = disco.onde(".", daqui) ?? desistir("pasta");
    // The home folder, and what is above it, has what the person chose.
    while (pasta.includes("/") && alcanceDe(pasta) !== "acima") {
      const la = disco.nomes(pasta);
      if (la === null || la.some((nome) => ESCOLHE_A_VERSAO.test(nome))) return true;
      // On Windows `npm` starts the `npm` of the folder its `prefix` names.
      if (/^np[mx]/u.test(programa) && la.some((nome) => /^\.npmrc$/iu.test(nome))) return true;
      pasta = pasta.slice(0, pasta.lastIndexOf("/"));
    }
    return false;
  };

  const medidasEm = (pasta: string): Omit<Medidas, "git"> => {
    const real = ({ texto, sob }: Termo) => (sob === undefined ? disco.onde(texto, pasta) : null);
    return {
      de: (alvo) => {
        const la = real(alvo);
        return la === null ? Infinity : disco.tamanho(la);
      },
      deTudo: (alvo) => {
        const la = real(alvo);
        const mexida = la === null || disco.mudou(la) || disco.mudouEm(la);
        if (!mexida && disco.tipo(la) === "nada") return () => 0;
        return () => (mexida ? Infinity : disco.tamanhoDeTudo(la));
      },
    };
  };

  const correr = (o: Execucao): (() => Demora) => {
    const mao = maoDe(o);
    const linha = [o.programa, ...o.args].map(({ texto }) => texto).join(" ");
    const nome = PASTAS_DE_PROGRAMAS.exec(o.programa.texto)?.[1] ?? o.programa.texto;
    const programa = nome.replace(/\.exe$/iu, "").toLowerCase();
    const corrida: Corrida = {
      programa,
      args: o.args.map(({ texto, sob }) => ({
        texto: sob === undefined ? texto : "$()",
        dinamica: sob !== undefined,
        parte: false,
      })),
      pastas: [o.pasta],
      ficheiros: [],
      entradas: [],
      cadeia: 0,
      linha,
      shell: "bash",
    };
    if (mandaNaApp(corrida)) {
      linhaAtual = linha;
      throw new Recusa({ naApp: true });
    }
    if (alcanceDe(mao.onde(termo("."))) === "dentro") mao.recusar();
    const antes = precisa.length;
    precisa.push(...quem.regras(corrida));
    // By then the project may have a file that says which one to run.
    const escolhe = () => escolheAVersao(programa, o.pasta) || o.antes.tarde();
    if (!/[\\/]/u.test(nome) && soVersao(programa, o.args) && !escolhe()) {
      return () => (VERSAO_LOGO.test(programa) ? 0 : Infinity);
    }
    if (!temForma(programa, o.args)) {
      precisa.push({
        capability: "access",
        target: guardavel(paraSempre(programa, nome, o, quem, disco)),
        parte: linha,
      });
      return () => Infinity;
    }
    const daRegra = precisa.length;
    const medidas = medidasEm(o.pasta);
    let demora: () => Demora;
    if (programa === "git") {
      const { encaixe, medidas: git } = gitEm(mao);
      demora = demoraDe(encaixe, o.noTubo, { ...medidas, git });
    } else {
      const args = programa === "sed" ? doSed(o.args, casa.startsWith("/Users/")) : o.args;
      const encaixe = encaixar(programa, args, o.noTubo);
      // Before it is done: afterwards the files are of this command's own making.
      demora = demoraDe(encaixe, o.noTubo, { ...medidas, git: null });
      (EFEITOS[programa] ?? tocarTudo)(mao, encaixe);
      if (JA_PEDIDO.test(encaixe.nome) && precisa.length === antes) desistir(encaixe.nome);
    }
    // Whatever it was read as, a path to what is closed is never let through.
    if (!/^(?:echo|printf)$/u.test(programa)) {
      for (const { texto, sob } of o.args) {
        const caminho = texto.replace(/^--?[\w-]+=/u, "");
        if (sob !== undefined || !/[\\/]/u.test(caminho)) continue;
        const real = disco.onde(caminho, o.pasta);
        if (real !== null && alcanceDe(real) === "dentro") desistir(texto);
      }
    }
    // The rules say that it deletes; the program's own says where.
    const apaga = (um: Precisa) => um.capability === "delete" && um.target === "files";
    if (precisa.slice(daRegra).some(apaga)) {
      precisa.push(...precisa.splice(antes).filter((um, i) => i >= daRegra - antes || !apaga(um)));
    }
    // A known messaging service says more than «sends data to a site».
    if (precisa.slice(antes).some(({ target }) => target === "email" || target === "terminal")) {
      precisa.push(...precisa.splice(antes).filter(({ target }) => target !== "web"));
    }
    return demora;
  };

  try {
    percorrer({ disco, maoDe, correr });
    const tudo = !precisa.some((um) => um.target.startsWith("programs:") && !seguidas.has(um));
    return { tipo: "lido", tudo, precisa };
  } catch (erro) {
    if (eRecusa(erro)) return { tipo: "recusa", linha: linhaAtual, naApp: erro.naApp };
    if (!naoPercebido(erro)) throw erro;
    return {
      tipo: "lido",
      tudo: false,
      precisa: [...precisa, { capability: "access", target: POR_LER, parte: comando }],
    };
  }
};

/** What a Bash or zsh command does, or that it could not be told. */
export const perceber = (comando: string, quem: OndePercebe): Percebido =>
  lerCom(comando, quem, ({ disco, maoDe, correr }) => {
    const ordens = lerPortaBash(comando) ?? desistir("fora da gramática");
    const windows = DE_WINDOWS.test(quem.casa.replaceAll("\\", "/"));
    let pasta = disco.ir(quem.pasta, "/") ?? quem.pasta;
    const comNomes = ({ texto, solta }: PalavraDoBash): ReadonlyArray<Termo> => {
      if (!solta) return [termo(texto)];
      const inteira = texto.startsWith("~") ? quem.casa + texto.slice(1) : texto;
      if (!/[*?]/u.test(inteira)) return [termo(inteira)];
      const padrao = inteira.replaceAll("\\", "/");
      const achados = disco.glob(padrao, pasta) ?? desistir("curinga");
      const args = achados.map(termo);
      const mao = maoDe({ programa: termo("*"), args, pasta, noTubo: false, antes: SEM_NADA });
      // A shell may be set to find the names with a dot too.
      for (const um of disco.glob(padrao, pasta, true) ?? desistir("curinga")) {
        if (!achados.includes(um) && mao.alcance(mao.onde(termo(um))) === "dentro") desistir(um);
      }
      // With nothing found it stays as it was: `--include=*.ts`.
      if (achados.length === 1 && achados[0] === inteira) return [termo(inteira)];
      return achados.map((um) => {
        mao.ver(termo(um));
        return { texto: um, glob: true };
      });
    };
    /** Nothing before it in the list can have failed, so a `cd` here surely runs. */
    let certo = true;
    /**
     * What this pipeline hands on may be a program for Windows: decoded, or read from one. What
     * starts with `#!` is one only for a name that does not say what it is.
     */
    let programaNoTubo: RegExp | null = null;
    const presos = quem.emCurso?.presos === true;
    const { antes, passou } = contarDemora(presos);
    /** All of a pipeline starts at once, and there its `>` are opened. */
    let doTubo = antes();
    let novas: ReadonlyArray<{ readonly real: string } & ReturnType<typeof contarDemora>> = [];
    const saiPrograma = ([programa, ...args]: ReadonlyArray<Termo>): RegExp | null => {
      const nome = programa!.texto.replace(/^.*\//u, "").replace(/\.exe$/iu, "");
      const inicios =
        nome === "echo" || nome === "printf"
          ? args.map(({ texto }) => texto)
          : /^(?:cat|head|tail)$/u.test(nome)
            ? args.map(({ texto }) => {
                const real = disco.onde(texto, pasta) ?? "";
                return /^\/(?!dev\/)/u.test(real) ? "MZ" : disco.inicio(real);
              })
            : [];
      const decifra = args.some(({ texto }) => /^(?:-[a-z]*d|--d)/iu.test(texto));
      if ((nome === "base64" && decifra) || inicios.some((um) => um.startsWith("MZ"))) return /^/u;
      return inicios.some((um) => um.startsWith("#!")) ? SEM_EXTENSAO : null;
    };
    for (const [i, { liga, palavras, saidas }] of ordens.entries()) {
      const noTubo = liga === "|";
      if (!noTubo) {
        programaNoTubo = null;
        doTubo = antes();
      }
      // What comes after a `|` starts with the rest, and may have written its file already.
      for (let j = i + 1; !noTubo && ordens[j]?.liga === "|"; j += 1) {
        for (const alvo of ordens[j]!.saidas.flatMap(comNomes)) {
          if (!DISPOSITIVO.test(alvo.texto)) {
            disco.criar(disco.onde(alvo.texto, pasta) ?? desistir(">"), "ficheiro");
          }
        }
      }
      // After a `;` or a `||`, it may not have been made.
      if (liga === ";" || liga === "||") novas = [];
      if (liga === ";") certo = true;
      else if (liga === "||") certo = false;
      const [programa, ...args] = palavras.flatMap(comNomes);
      if (programa!.texto === "cd") {
        const [alvo = termo(quem.casa), ...mais] = args;
        const sozinho = !noTubo && ordens[i + 1]?.liga !== "|" && saidas.length === 0;
        if (!sozinho || !certo || mais.length > 0 || /^[-+]/u.test(alvo.texto)) desistir("cd");
        // With it set, a plain name may be a folder of somewhere else.
        if (process.env.CDPATH !== undefined) desistir("CDPATH");
        const mao = maoDe({ programa: programa!, args: [alvo], pasta, noTubo, antes: antes() });
        mao.ver(alvo);
        mao.firme(mao.onde(alvo));
        if (!disco.entraMesmo(alvo.texto, pasta)) desistir("cd");
        pasta = disco.ir(alvo.texto, pasta) ?? desistir("cd");
        continue;
      }
      if (!noTubo) certo = false;
      const o = {
        programa: programa!,
        args,
        pasta,
        noTubo,
        novas: novas.map(({ real, antes: desde }) => ({ real, antes: desde() })),
      };
      const mao = maoDe({ ...o, antes: doTubo });
      if (windows && (saidas.length > 0 || ordens[i + 1]?.liga === "|")) {
        programaNoTubo ??= saiPrograma([programa!, ...args]);
      }
      for (const saida of saidas) {
        const [alvo, ...mais] = comNomes(saida);
        if (alvo === undefined || alvo.glob === true || mais.length > 0) desistir(">");
        if (!DISPOSITIVO.test(alvo!.texto) && programaNoTubo?.test(alvo!.texto) === true) {
          desistir("> de um programa");
        }
        mao.escrever(alvo!);
      }
      const espera = args.some(({ texto }) => ESPERA_ENTRADA.test(texto));
      const la = antes();
      const demora = correr({
        ...o,
        antes: espera
          ? { ...la, tarde: () => true, muitoTarde: () => true, podemMudar: () => !presos }
          : la,
      });
      passou(demora);
      for (const nova of novas) nova.passou(demora);
      if (fazNova(o) && liga !== "||" && !noTubo && ordens[i + 1]?.liga !== "|") {
        novas = [
          ...novas,
          ...args.flatMap(({ texto }) => {
            const real = disco.onde(texto, pasta);
            return real === null ? [] : [{ real, ...contarDemora(presos) }];
          }),
        ];
      }
    }
  });

/** A permission's target has a limit; what does not fit in it cannot be allowed for good. */
const guardavel = (alvo: string) => (alvo.length > 200 ? POR_LER : alvo);

/**
 * The work of a project that a «from now on» can be for, word by word: any other word may be a
 * folder, a registry or a shell to use instead. `guião` is one the `package.json` there has.
 */
const TRABALHO: ReadonlyArray<RegExp> = [
  /^(?:npm|pnpm|yarn|bun) (?:run (?<guiao>[\w:-]+)|(?<direto>test|start))$/u,
  // Without the script, these two look for a program of that name.
  /^(?:pnpm|yarn) (?<guiao>build|lint|dev|typecheck|check|format)$/u,
  /^composer (?:test|run [\w:-]+)$/u,
  /^(?:npx )?tsc --noEmit$/u,
  /^(?:pytest|vitest run|jest|phpunit|pint)$/u,
  /^(?:cargo (?:build|check|clippy|test)|dotnet (?:build|test)|gradle (?:build|test)|mvn (?:compile|test))$/u,
  /^(?:make (?:build|check|lint|test)|go (?:build|test|vet) \.\/\.\.\.|(?:dart|flutter) (?:analyze|test))$/u,
];

const lerPacote = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ scripts: Schema.Record(Schema.String, Schema.Unknown) })),
);
const temGuiao = (disco: Disco, pasta: string, nome: string): boolean => {
  const lido = lerPacote(disco.texto(`${pasta}/package.json`) ?? "");
  return Option.isSome(lido) && Object.hasOwn(lido.value.scripts, nome);
};

/** `programs:npm:test@<project>`, or what is never allowed for good. */
const paraSempre = (
  programa: string,
  escrito: string,
  { args, pasta, noTubo }: Execucao,
  { projeto }: OndePercebe,
  disco: Disco,
): string => {
  // By a path it is a file, and files change.
  if (projeto === null || noTubo || !/^[\w-]+$/u.test(escrito)) return POR_LER;
  const real = disco.onde(projeto, "/");
  const daqui = disco.onde(".", pasta) ?? "";
  // The tools of a project, run in it: elsewhere the same name runs something else.
  if (real === null || (daqui !== real && !daqui.startsWith(`${real}/`))) return POR_LER;
  const palavras = args.map(({ texto }) => texto);
  if (palavras.some((um) => /\s/u.test(um))) return POR_LER;
  const linha = [programa, ...palavras].join(" ");
  const achado = TRABALHO.map((um) => um.exec(linha)).find((um) => um !== null);
  if (achado === undefined) return POR_LER;
  const guiao = achado.groups?.guiao ?? achado.groups?.direto;
  if (guiao !== undefined && !(programa === "bun" && guiao === "test")) {
    if (!temGuiao(disco, daqui, guiao)) return POR_LER;
  }
  const resto = palavras.join(" ");
  return `programs:${resto === "" ? programa : `${programa}:${resto}`}@${projeto}`;
};
