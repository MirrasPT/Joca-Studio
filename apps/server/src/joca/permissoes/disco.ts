/**
 * The disk as one command will find it: where a path really leads, and what the command itself has
 * made so far. It never says «free» for something it could not see: `null` is «cannot tell».
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Where paths lead, asked while one command is read.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Which way this system writes a path.
import * as NodePath from "node:path";

import { curingaSimples, serveCuringa } from "../comandos/curinga.ts";
import {
  abrePasta,
  ACABA_EM_PONTO,
  DE_WINDOWS,
  semTmpDoGit,
  semVoltaDoMac,
  umaEscrita,
} from "../comandos/pasta.ts";
import { caminhoReal } from "./caminhos.ts";
import { gastar, lembrar } from "./orcamento.ts";

const MAX_ENTRADAS = 20_000;
const MAX_GLOB = 1000;
/** A folder with more than this is not a small one. */
const POUCAS_PASTAS = 50;
const POUCOS_FICHEIROS = 100;
/**
 * They have no end of their own: a screen, or what another program sends. On Windows some names are
 * the screen in any folder.
 */
const SEM_FIM = /^\/dev\/(?!null$)|(?:^|\/)(?:con(?:in\$)?|aux|com\d)(?:[.:][^/]*)?$/iu;

/** The names in a folder; the error when it cannot be read. */
const entradasDe = (pasta: string): ReadonlyArray<NodeFS.Dirent> | { readonly erro: unknown } =>
  lembrar(`entradas ${pasta}`, () => {
    gastar();
    let lidas: ReadonlyArray<NodeFS.Dirent>;
    try {
      lidas = NodeFS.readdirSync(pasta, { withFileTypes: true });
    } catch (causa) {
      return { erro: causa };
    }
    gastar(lidas.length / 50);
    return lidas;
  });
const foiLida = (lidas: ReturnType<typeof entradasDe>): lidas is ReadonlyArray<NodeFS.Dirent> =>
  Array.isArray(lidas);

export type Tipo = "nada" | "ficheiro" | "pasta" | "incerto";
/**
 * `incerta`: a folder whose contents came from somewhere else and were not seen; `mexida`: one that
 * was there, and whose contents Git may have changed.
 */
type Feito = "ficheiro" | "pasta" | "incerta" | "mexida";

/** `fora`: where the links lead. Not `tudo`: there is more than what was looked at. */
export interface Saidas {
  readonly fora: ReadonlyArray<string>;
  readonly tudo: boolean;
}

export interface OpcoesDeSaidas {
  readonly salta?: string;
  readonly ate?: number;
  readonly so?: Iterable<string>;
}

export interface Disco {
  /** The physical path, every link followed; `ultimo: false` leaves the last name as it is. */
  readonly onde: (texto: string, pasta: string, ultimo?: boolean) => string | null;
  /**
   * The folder a `cd` leaves the shell in, as text: the shell keeps the links it went through. Null
   * when that is not a folder this can find, as Git's own `/usr` on Windows.
   */
  readonly ir: (texto: string, pasta: string) => string | null;
  readonly tipo: (real: string) => Tipo;
  readonly eAtalho: (texto: string, pasta: string) => boolean;
  readonly criar: (real: string, tipo: Feito) => void;
  /** Whether the command has written, made, moved or deleted it so far, or may have. */
  readonly mudou: (real: string) => boolean;
  /** Whether it has done so to anything below a folder, or to anything there of that name. */
  readonly mudouEm: (pasta: string, nome?: string) => boolean;
  /** The same for the files of a repository, without what is inside its `.git`. */
  readonly mudouFicheiros: (pasta: string) => boolean;
  /** `null`: not there. `undefined`: it cannot be told what it will say by then. */
  readonly texto: (real: string) => string | null | undefined;
  /** The first letters of a file, byte by byte; nothing for anything else. */
  readonly inicio: (real: string) => string;
  /**
   * The bytes of a plain file; `Infinity` for another thing that is there, or that changed. `antes`:
   * as it was before this command.
   */
  readonly tamanho: (real: string, antes?: boolean) => number;
  /**
   * The bytes of all the files below a folder, as they were before this command; `Infinity` when
   * there are many, or anything that is not a plain file or folder.
   */
  readonly tamanhoDeTudo: (real: string) => number;
  /** Whether a `cd` there cannot fail; if it may, what comes after can run where it was before. */
  readonly entraMesmo: (texto: string, pasta: string) => boolean;
  /** What was at `real` and below may be gone; with nothing said, any folder may. */
  readonly tirar: (real?: string) => void;
  readonly nomes: (real: string) => ReadonlyArray<string> | null;
  /** The words a glob becomes; the glob itself when nothing matches. `comPonto`: `*` is `.x` too. */
  readonly glob: (
    padrao: string,
    pasta: string,
    comPonto?: boolean,
  ) => ReadonlyArray<string> | null;
  /**
   * Every folder a program that follows links can get to from `real`, that one included. `salta`:
   * names that are not gone into, wherever they are. `abre`: the files are opened as well.
   */
  readonly arvore: (
    real: string,
    salta?: ReadonlySet<string>,
    abre?: boolean,
  ) => ReadonlyArray<string> | null;
  /**
   * The links below a folder that lead to a place that is not `nosso`, links of links included, on
   * the disk as it was before this command: nothing it may do unasked makes one. `salta`: a name
   * that is not gone into. `ate`: how much to look at, the nearest folders first. `so`: only these
   * paths below it are looked at.
   */
  readonly saidas: (
    comeco: string,
    nosso: (real: string) => boolean,
    opcoes?: OpcoesDeSaidas,
  ) => Saidas;
}

const TEM_GLOB = /[*?]/u;

/** The whole path with `.` and `..` taken away as text, the way a shell keeps where it is. */
const semVoltas = (inteiro: string): string => {
  const raiz = DE_WINDOWS.exec(inteiro)?.[0] ?? "";
  const partes: Array<string> = [];
  for (const parte of inteiro.slice(raiz.length).split("/")) {
    if (parte === "..") partes.pop();
    else if (parte !== "" && parte !== ".") partes.push(parte);
  }
  return `${raiz}/${partes.join("/")}`;
};

/** Git Bash goes through these as through any link; Windows, and so Node, sees a plain file. */
const LIGACAO_DO_GIT = "!<symlink>";
const ATALHO_DO_GIT = /\.lnk$/iu;

/** A path, and every folder it is in. */
const ateACima = (caminho: string): ReadonlyArray<string> => {
  const todos = [caminho];
  for (let i = caminho.lastIndexOf("/"); i > 0; i = caminho.lastIndexOf("/", i - 1)) {
    todos.push(caminho.slice(0, i));
  }
  return todos;
};

/** `casa`: the person's home folder, whose spelling says which system this is. */
export const verDisco = (casa: string): Disco => {
  const windows = DE_WINDOWS.test(casa.replaceAll("\\", "/")) || NodePath.sep === "\\";
  /** Only Windows writes a folder with it; anywhere else it is a letter of the name. */
  const barras = (caminho: string) => (windows ? caminho.replaceAll("\\", "/") : caminho);
  const criados = new Map<string, Feito>();
  /** What was deleted or moved away, in small letters. */
  const idos = new Set<string>();
  const foi = (caminho: string) =>
    idos.has("") || ateACima(caminho.toLowerCase()).some((um) => idos.has(um));
  /** A folder whose contents are not known, and whatever is below one. */
  const porDentro = (pasta: string) => /^(?:incerta|mexida)$/u.test(criados.get(pasta) ?? "");
  const porVer = (caminho: string) =>
    ateACima(caminho).some(
      (pasta) =>
        pasta !== caminho &&
        porDentro(pasta) &&
        !(criados.get(pasta) === "mexida" && /^\/\.git(?:\/|$)/u.test(caminho.slice(pasta.length))),
    );
  /** The same names, by how they are in small letters. */
  const minusculos = new Map<string, string>();
  const erro = (causa: unknown) => (causa as NodeJS.ErrnoException).code ?? "";

  /** `null`: there, but it cannot be followed. `undefined`: not there. */
  const real = (caminho: string): string | null | undefined =>
    lembrar(`disco ${caminho}`, () => seguirNoDisco(caminho));
  const seguirNoDisco = (caminho: string): string | null | undefined => {
    gastar();
    try {
      return (
        semVoltaDoMac(barras(NodeFS.realpathSync.native(caminho))).replace(/(?<=.)\/$/u, "") || "/"
      );
    } catch (causa) {
      if (!/^(?:ENOENT|ENOTDIR)$/u.test(erro(causa))) return null;
    }
    try {
      // A link to nothing: writing through it makes a file somewhere else.
      NodeFS.lstatSync(caminho);
      return null;
    } catch {
      return undefined;
    }
  };

  /**
   * After a link, `..` is one folder for the system and another for `cd` and for programs that tidy
   * the path first. Only a path that is the same place for all of them is followed.
   */
  const onde: Disco["onde"] = (texto, pasta, ultimo = true) => {
    const fisico = seguir(texto, pasta, ultimo);
    if (fisico === null || !/(?:^|[\\/])\.\.(?:[\\/]|$)/u.test(texto)) return fisico;
    const escrito = ir(texto, pasta);
    return escrito !== null && seguir(escrito, "/", ultimo) === fisico ? fisico : null;
  };

  /** A path as this system finds it; null for the ones that lead who knows where. */
  const daqui = (texto: string): string | null => {
    if (!windows) return texto;
    // Another computer, or this one by its name.
    if (/^[\\/]{2}/u.test(texto)) return null;
    // `link./x` goes through the link for Windows, and is a name that is not there for this.
    if (/[^\\/.][. ]+[\\/]/u.test(texto)) return null;
    const escrito = umaEscrita(texto).replace(/^[a-z]:/u, (disco) => disco.toUpperCase());
    // `C:` and `C:x` start where that disk was left, and `/proc` has all the disks again.
    if (/^[a-z]:(?![\\/])/iu.test(texto) || /^\/proc(?:\/|$)/iu.test(escrito)) return null;
    return texto.startsWith("/") ? semTmpDoGit(escrito) : escrito;
  };

  const ir: Disco["ir"] = (texto, pasta) => {
    const escrito = daqui(texto);
    if (escrito === null) return null;
    const absoluto = (windows ? /^(?:[\\/]|[a-z]:)/iu : /^\//u).test(escrito);
    const inteiro = semVoltas(
      barras(absoluto ? escrito : `${windows ? umaEscrita(pasta) : pasta}/${escrito}`),
    );
    return windows && !DE_WINDOWS.test(inteiro) ? null : inteiro;
  };

  const seguir = (texto: string, pasta: string, ultimo: boolean): string | null => {
    if (texto === "" || texto.length > 4000 || texto.includes("\0")) return null;
    const escrito = daqui(texto);
    if (escrito === null) return null;
    const absoluto = escrito.startsWith("/") || (windows && DE_WINDOWS.test(escrito));
    const daPasta = windows ? umaEscrita(pasta) : barras(pasta);
    // `/usr` is a folder of Git's own in its shell; in the others, of the disk the shell is in.
    const noDisco = `${DE_WINDOWS.exec(daPasta)?.[0] ?? ""}${escrito}`;
    const deRaiz = windows && escrito.startsWith("/") && real(noDisco) !== undefined;
    const inteiro = semVoltaDoMac(deRaiz ? noDisco : absoluto ? escrito : `${daPasta}/${escrito}`);
    const raiz = windows && DE_WINDOWS.test(inteiro) ? inteiro.slice(0, 2) : "";
    const partes = inteiro
      .slice(raiz.length)
      .split("/")
      .filter((parte) => parte !== "" && parte !== ".");
    let atual = raiz;
    for (const [indice, parte] of partes.entries()) {
      if (parte === "..") {
        if (atual !== raiz && tipo(atual) !== "pasta") return null;
        atual = atual.slice(0, Math.max(atual.lastIndexOf("/"), raiz.length));
        continue;
      }
      // Git never brings a `.git` with the files.
      if (porDentro(atual) && !(criados.get(atual) === "mexida" && parte === ".git")) return null;
      const proximo = `${atual}/${parte}`;
      if (!ultimo && indice === partes.length - 1 && !/\/$/u.test(escrito)) return proximo;
      const achado = criados.has(proximo) ? undefined : real(proximo);
      if (achado === null || (windows && eLigacaoDoGit(proximo, achado))) return null;
      atual = achado === "/" ? "" : (achado ?? feito(proximo));
    }
    return atual === raiz ? `${raiz}/` : atual;
  };

  const inicio: Disco["inicio"] = (caminho) =>
    lembrar(`inicio ${caminho}`, () => {
      gastar();
      let ficheiro: number | undefined;
      try {
        ficheiro = NodeFS.openSync(caminho, "r");
        const lido = Buffer.alloc(LIGACAO_DO_GIT.length);
        return lido.toString("latin1", 0, NodeFS.readSync(ficheiro, lido));
      } catch {
        return "";
      } finally {
        if (ficheiro !== undefined) NodeFS.closeSync(ficheiro);
      }
    });
  /** A bigger one is never opened: only to look, a file kept in a cloud would be brought here. */
  const comecaComoLigacao = (caminho: string): boolean =>
    lembrar(`ligacao ${caminho}`, () => {
      gastar();
      let visto: NodeFS.Stats;
      try {
        visto = NodeFS.statSync(caminho);
      } catch {
        return false;
      }
      return visto.isFile() && visto.size <= 8204 && inicio(caminho) === LIGACAO_DO_GIT;
    });
  /** With or without the end of its name written; what it leads to is not followed here. */
  const eLigacaoDoGit = (caminho: string, achado: string | undefined): boolean => {
    if (ATALHO_DO_GIT.test(caminho)) return true;
    if (achado !== undefined) return comecaComoLigacao(caminho);
    return [".lnk", ".exe.lnk"].some((fim) => real(`${caminho}${fim}`) !== undefined);
  };

  /** Not on the disk: made by this command, perhaps, with other capitals. */
  const feito = (caminho: string): string =>
    criados.has(caminho) ? caminho : (minusculos.get(caminho.toLowerCase()) ?? caminho);

  const tipo = (caminho: string): Tipo => {
    const criado = criados.get(caminho);
    if (criado !== undefined) return criado === "ficheiro" ? "ficheiro" : "pasta";
    if (foi(caminho) || porVer(caminho)) return "incerto";
    return lembrar(`tipo ${caminho}`, (): Tipo => {
      if (real(caminho) === undefined) return "nada";
      gastar();
      try {
        return NodeFS.statSync(caminho).isDirectory() ? "pasta" : "ficheiro";
      } catch (causa) {
        return /^(?:ENOENT|ENOTDIR)$/u.test(erro(causa)) ? "nada" : "incerto";
      }
    });
  };

  const criar: Disco["criar"] = (caminho, qual) => {
    if (criados.get(caminho) === "incerta") return;
    // `chmod` and `touch` take a folder as well, and it stays one.
    if (/^(?:pasta|ficheiro)$/u.test(qual) && tipo(caminho) === "pasta") return;
    criados.set(caminho, qual);
    if (!minusculos.has(caminho.toLowerCase())) minusculos.set(caminho.toLowerCase(), caminho);
  };

  const mudou: Disco["mudou"] = (caminho) => {
    const feito = minusculos.get(caminho.toLowerCase());
    return (
      foi(caminho) || porVer(caminho) || (feito !== undefined && criados.get(feito) !== "mexida")
    );
  };
  const mudouEm: Disco["mudouEm"] = (pasta, nome) => {
    const la = pasta.toLowerCase();
    return [...criados.keys(), ...idos].some((um) => {
      const mexido = um.toLowerCase();
      return mexido.startsWith(`${la}/`) && (nome === undefined || mexido.endsWith(`/${nome}`));
    });
  };
  const mudouFicheiros: Disco["mudouFicheiros"] = (pasta) => {
    const la = `${pasta.toLowerCase()}/`;
    return [...criados.keys(), ...idos].some((um) => {
      const mexido = um.toLowerCase();
      return mexido === "" || (mexido.startsWith(la) && !mexido.startsWith(`${la}.git/`));
    });
  };
  const texto: Disco["texto"] = (caminho) => {
    if (mudou(caminho)) return undefined;
    gastar();
    try {
      return NodeFS.readFileSync(caminho, "utf8");
    } catch {
      return null;
    }
  };

  const nomes: Disco["nomes"] = (caminho) => {
    if (porDentro(caminho) || porVer(caminho)) return null;
    const base = caminho.replace(/\/$/u, "");
    const novos = [...criados.keys()].flatMap((criado) =>
      criado.startsWith(`${base}/`) && !criado.slice(base.length + 1).includes("/")
        ? [criado.slice(base.length + 1)]
        : [],
    );
    const lidas = entradasDe(caminho);
    if (foiLida(lidas)) return [...new Set([...lidas.map(({ name }) => name), ...novos])];
    return criados.has(caminho) || /^(?:ENOENT|ENOTDIR)$/u.test(erro(lidas.erro)) ? novos : null;
  };

  const fizEm = (pasta: string) =>
    [...criados.keys()].some((um) => um.slice(0, um.lastIndexOf("/")) === pasta);
  const glob: Disco["glob"] = (padrao, pasta, comPonto = false) => {
    if (!curingaSimples(padrao)) return null;
    const absoluto = /^\/|^[a-z]:\//iu.test(padrao);
    let abertos: ReadonlyArray<string> = [""];
    const partes = padrao.split("/");
    for (const [indice, parte] of partes.entries()) {
      const fim = indice === partes.length - 1;
      const seguintes: Array<string> = [];
      for (const antes of abertos) {
        const junto = (nome: string) => (indice === 0 ? nome : `${antes}/${nome}`);
        if (!TEM_GLOB.test(parte)) {
          seguintes.push(junto(parte));
          continue;
        }
        const daqui = onde(indice === 0 ? "." : `${antes}/`, absoluto ? "/" : pasta);
        // What this command has put there is not looked for: a name may have come out another.
        const lidos = daqui === null || fizEm(daqui) ? null : nomes(daqui);
        if (lidos === null) return null;
        // Git Bash finds these without the end of their names.
        if (windows && lidos.some((nome) => ATALHO_DO_GIT.test(nome))) return null;
        gastar(lidos.length / 50);
        for (const nome of lidos) {
          if (
            serveCuringa(parte, nome) &&
            (comPonto || parte.startsWith(".") || !nome.startsWith("."))
          ) {
            seguintes.push(junto(nome));
          }
        }
      }
      if (seguintes.length > MAX_GLOB) return null;
      abertos = fim
        ? seguintes
        : seguintes.filter(
            (um) =>
              um === "" ||
              !TEM_GLOB.test(parte) ||
              tipo(onde(um, absoluto ? "/" : pasta) ?? "") === "pasta",
          );
    }
    return abertos.length === 0 ? [padrao] : abertos;
  };

  const arvore: Disco["arvore"] = (comeco, salta, abre = false) => {
    if (porDentro(comeco) || porVer(comeco)) return null;
    const pastas = [comeco];
    const vistas = new Set(pastas);
    let total = 0;
    for (let i = 0; i < pastas.length; i += 1) {
      const entradas = entradasDe(pastas[i]!);
      if (!foiLida(entradas)) {
        if (/^(?:ENOENT|ENOTDIR)$/u.test(erro(entradas.erro))) continue;
        return null;
      }
      total += entradas.length;
      if (total > MAX_ENTRADAS) return null;
      for (const entrada of entradas) {
        if (salta?.has(entrada.name) === true) continue;
        if (windows && ATALHO_DO_GIT.test(entrada.name)) return null;
        const caminho = `${pastas[i]!.replace(/\/$/u, "")}/${entrada.name}`;
        if (windows && abre && entrada.isFile() && comecaComoLigacao(caminho)) return null;
        const leva = entrada.isSymbolicLink()
          ? real(caminho)
          : entrada.isDirectory()
            ? caminho
            : undefined;
        if (typeof leva === "string" && !vistas.has(leva)) {
          vistas.add(leva);
          pastas.push(leva);
        }
      }
    }
    // What this command made there was seen being made, unless it came from somewhere else.
    for (const caminho of criados.keys()) {
      if (porDentro(caminho) && caminho.startsWith(`${comeco}/`)) return null;
    }
    return pastas;
  };

  const saidas: Disco["saidas"] = (comeco, nosso, opcoes = {}) => {
    const { salta, ate = Infinity, so } = opcoes;
    const fora: Array<string> = [];
    const base = comeco.replace(/\/$/u, "");
    /** With nothing at the other end, what is written through it is made there. */
    const seguirAtalho = (caminho: string): string => {
      const la = real(caminho) ?? caminhoReal(caminho);
      if (!nosso(la)) fora.push(la);
      return la;
    };
    if (so !== undefined) {
      for (const um of so) {
        const caminho = `${base}/${um}`;
        gastar(0.1);
        try {
          const visto = NodeFS.lstatSync(caminho, { throwIfNoEntry: false });
          if (visto?.isSymbolicLink() === true) seguirAtalho(caminho);
        } catch {
          fora.push(caminho);
        }
      }
      return { fora, tudo: true };
    }
    const pastas = [comeco];
    const vistas = new Set(pastas);
    let olhadas = 0;
    let tudo = true;
    for (let i = 0; i < pastas.length; i += 1) {
      if (olhadas > ate) return { fora, tudo: false };
      const entradas = entradasDe(pastas[i]!);
      if (!foiLida(entradas)) {
        if (!/^(?:ENOENT|ENOTDIR)$/u.test(erro(entradas.erro))) tudo = false;
        continue;
      }
      olhadas += 1 + entradas.length / 50;
      for (const entrada of entradas) {
        if (entrada.name === salta) continue;
        const caminho = `${pastas[i]!.replace(/\/$/u, "")}/${entrada.name}`;
        // Where one of these leads is not looked up.
        if (windows && ATALHO_DO_GIT.test(entrada.name)) fora.push(caminho);
        let leva = caminho;
        if (entrada.isSymbolicLink()) {
          olhadas += 1;
          leva = seguirAtalho(caminho);
          // What is below the start is got to by its own name.
          if (!nosso(leva) || leva.startsWith(`${base}/`)) continue;
        } else if (!entrada.isDirectory()) continue;
        if (!vistas.has(leva)) {
          vistas.add(leva);
          pastas.push(leva);
        }
      }
    }
    return { fora, tudo };
  };

  const eAtalho: Disco["eAtalho"] = (texto, pasta) => {
    const aqui = onde(texto, pasta, false);
    if (aqui === null) return true;
    // Where it leads is itself.
    if (real(aqui) === aqui) return false;
    gastar();
    try {
      return NodeFS.lstatSync(aqui).isSymbolicLink();
    } catch {
      return false;
    }
  };

  const tirar: Disco["tirar"] = (caminho = "") => {
    idos.add(caminho.toLowerCase());
    // What came from somewhere else stays unknown: some of it may be there still.
    for (const feito of criados.keys()) {
      if (!porDentro(feito) && foi(feito)) criados.delete(feito);
    }
  };
  const tamanho: Disco["tamanho"] = (caminho, antes = false) => {
    if (SEM_FIM.test(caminho) || (!antes && mudou(caminho))) return Infinity;
    gastar();
    try {
      const visto = NodeFS.statSync(caminho, { throwIfNoEntry: false });
      if (visto === undefined) return 0;
      return visto.isFile() ? visto.size : Infinity;
    } catch {
      return Infinity;
    }
  };
  const tamanhoDeTudo: Disco["tamanhoDeTudo"] = (comeco) =>
    lembrar(`tudo ${comeco}`, () => somarTudo(comeco));
  const somarTudo = (comeco: string): number => {
    if (tipo(comeco) === "ficheiro") return tamanho(comeco, true);
    const pastas = [comeco];
    let total = 0;
    let ficheiros = 0;
    for (const pasta of pastas) {
      const entradas = entradasDe(pasta);
      if (!foiLida(entradas)) return Infinity;
      for (const entrada of entradas) {
        const caminho = `${pasta.replace(/\/$/u, "")}/${entrada.name}`;
        if (entrada.isDirectory()) pastas.push(caminho);
        else if (entrada.isFile() && (ficheiros += 1) <= POUCOS_FICHEIROS) {
          total += tamanho(caminho, true);
        } else return Infinity;
      }
      if (pastas.length > POUCAS_PASTAS) return Infinity;
    }
    return total;
  };
  const entraMesmo: Disco["entraMesmo"] = (texto, pasta) => {
    // Git Bash knows neither, and only another Bash on Windows knows the first.
    if (windows && (ACABA_EM_PONTO.test(texto) || /^\/(?:mnt|cygdrive)(?:\/|$)/iu.test(texto))) {
      return false;
    }
    const la = onde(texto, pasta);
    gastar();
    return la !== null && !foi(la) && abrePasta(la);
  };

  return {
    onde,
    ir,
    tipo,
    eAtalho,
    criar,
    mudou,
    mudouEm,
    mudouFicheiros,
    texto,
    inicio,
    nomes,
    glob,
    arvore,
    saidas,
    tamanho,
    tamanhoDeTudo,
    entraMesmo,
    tirar,
  };
};
