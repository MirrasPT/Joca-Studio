/** `perceber.ts` for PowerShell: its own commands here, any other program by the rules there. */
import {
  type Assinatura,
  type Dados,
  DE_UM_PROCESSO,
  type QuemPS,
  seguirPowerShell,
  type Valor,
} from "../comandos/estritoPowerShell.ts";
import { DE_WINDOWS, pastasDoAmbiente } from "../comandos/pasta.ts";
import { desistir, type Termo, termo } from "../comandos/portaBash.ts";
import { lerPorta, PALAVRAS_DA_LINGUA } from "../comandos/portaPowerShell.ts";
import { contarDemora } from "./demora.ts";
import {
  lerCom,
  type Mao,
  type OndePercebe,
  type Percebido,
  POR_LER,
  soVersao,
} from "./perceber.ts";
import { temForma } from "./tabela.ts";

interface Lidos {
  readonly dados: Dados;
  readonly entrada: Valor | null;
  readonly tem: (nome: string) => boolean;
  /** The files that parameter names, globs already looked up on the disk. */
  readonly ficheiros: (...nomes: ReadonlyArray<string>) => ReadonlyArray<Termo>;
  /** The one path it names, for what is made or changed there. */
  readonly um: (nome: string) => Termo | undefined;
  readonly texto: (nome: string) => string | undefined;
}
type Caso = (mao: Mao, p: Lidos) => Valor | void;
interface Comando extends Assinatura {
  readonly caso: Caso;
}

const LINHAS: Valor = { linhas: true };
const nada: Caso = () => undefined;
const comDestino =
  (programa: string): Caso =>
  (m, p) => {
    const { sob, achados } = p.entrada ?? {};
    const doTubo = p.entrada !== null;
    if (doTubo && (sob === undefined || p.tem("path") || p.tem("literalpath"))) desistir("|");
    // What a search found: which files they are is not seen here, so it is always asked.
    if (doTubo) m.pede("access", "files");
    const de =
      sob !== undefined ? [{ texto: "{}", sob, achados }] : p.ficheiros("path", "literalpath");
    const para = p.um("destination");
    if (para === undefined || de.length === 0) return desistir("sem destino");
    m.correr({
      ...m.o,
      programa: termo(programa),
      args: [...(p.tem("recurse") ? [termo("-R")] : []), ...de, para],
    });
  };
const escreverEm: Caso = (m, p) => {
  const alvos = ["path", "literalpath", "filepath"].flatMap((nome) => p.um(nome) ?? []);
  if (alvos.length !== 1) desistir("sem ficheiro");
  m.escrever(alvos[0]!);
};
const pedirNaRede: Caso = (m, p) => {
  const host = /^https?:\/\/(?:[^/?#@]*@)?([^/?#:]+)/iu.exec(p.texto("uri") ?? "")?.[1];
  if (host === undefined) return desistir("endereço");
  const [envia, guarda] = [p.um("infile"), p.um("outfile")];
  if (envia !== undefined) m.ler(envia);
  if (guarda !== undefined) m.escrever(guarda);
  const metodo = p.tem("method") ? (p.texto("method") ?? "") : "get";
  // Any text it is given goes with the request, and a file may have been read into it.
  const leva = ["body", "infile", "contenttype", "useragent"].some(p.tem);
  if (leva || !/^(?:get|head)$/iu.test(metodo)) m.pedeEnviar(host);
};
/** What comes by the pipe, or some of it. Of a running program only plain fields are shown. */
const mostrar: Caso = (_, { dados, entrada }) => {
  const campos = ["property", "expandproperty"].flatMap((nome) => dados.get(nome) ?? []);
  if (
    entrada?.processos === true &&
    !campos.every(({ texto }) => texto !== undefined && DE_UM_PROCESSO.test(texto))
  ) {
    desistir("campos de um processo");
  }
  if (entrada === null) return undefined;
  // Lines with chosen fields are objects, and a field may be a path.
  return entrada.sob !== undefined || campos.length === 0 ? entrada : {};
};
/** Into other text; the whole of a running program has its command line. */
const converter: Caso = (_, { entrada }) =>
  entrada?.processos === true ? desistir("campos de um processo") : LINHAS;

/**
 * `names | loose words in order, … for any number | parameters with a value | switches`, and
 * whether it may come after `|`. A parameter that is not here is not understood.
 */
const COMANDOS: ReadonlyMap<string, Comando> = new Map(
  (
    [
      [
        "get-childitem gci ls dir | path filter | literalpath include exclude depth | recurse force file directory hidden name",
        (m, p) => {
          for (const nome of ["filter", "include", "exclude"]) {
            if ((p.dados.get(nome) ?? []).some(({ texto }) => /^$|[\\/:]/u.test(texto ?? ""))) {
              desistir(`-${nome}`);
            }
          }
          const alvos =
            p.tem("path") || p.tem("literalpath")
              ? p.ficheiros("path", "literalpath")
              : [termo(".")];
          for (const um of alvos) m.ver(um);
          if (p.tem("name")) return LINHAS;
          const [nomes, ...mais] = [
            ...(p.dados.get("filter") ?? []),
            ...(p.dados.get("include") ?? []),
          ];
          return alvos.length === 1
            ? {
                sob: m.onde(alvos[0]!),
                achados: { nomes: mais.length > 0 ? undefined : nomes?.texto },
              }
            : {};
        },
      ],
      [
        "get-item gi | path | literalpath | force",
        (m, p) => p.ficheiros("path", "literalpath").forEach(m.ver),
      ],
      [
        "test-path | path | literalpath pathtype |",
        (m, p) => p.ficheiros("path", "literalpath").forEach(m.ver),
      ],
      [
        "get-itemproperty gp | path name | literalpath |",
        (m, p) => p.ficheiros("path", "literalpath").forEach(m.ver),
      ],
      [
        "join-path | path childpath | |",
        (_, p) => {
          const [a, b] = [p.texto("path"), p.texto("childpath")];
          return a === undefined || b === undefined
            ? desistir("Join-Path")
            : { texto: `${a}/${b}` };
        },
      ],
      [
        "get-content gc cat type | path | literalpath encoding totalcount tail first head | raw",
        (m, p) => {
          p.ficheiros("path", "literalpath").forEach(m.ler);
          return LINHAS;
        },
      ],
      [
        "get-filehash | path | literalpath algorithm |",
        (m, p) => p.ficheiros("path", "literalpath").forEach(m.ler),
      ],
      [
        "select-string sls | pattern path | literalpath context | simplematch casesensitive list quiet | tubo",
        (m, p) => {
          if (p.tem("path") || p.tem("literalpath")) {
            if (p.entrada !== null) desistir("Select-String");
            p.ficheiros("path", "literalpath").forEach(m.ler);
          } else if (p.entrada?.sob !== undefined) {
            // Files that come by the pipe are opened.
            m.ler({ texto: "{}", sob: p.entrada.sob, achados: p.entrada.achados });
          } else if (p.entrada?.linhas !== true && p.entrada?.texto === undefined) {
            // Any other object may have a `Path`, and that file is opened.
            desistir("Select-String");
          }
        },
      ],
      [
        "copy-item cpi cp copy | path destination | literalpath | recurse force | tubo",
        comDestino("cp"),
      ],
      ["move-item mi mv move | path destination | literalpath | force", comDestino("mv")],
      [
        "rename-item rni ren | path newname | literalpath | force",
        (m, p) => {
          const novo = p.texto("newname");
          const [de, ...mais] = p.ficheiros("path", "literalpath");
          if (de === undefined || mais.length > 0 || novo === undefined || /[\\/:]/u.test(novo)) {
            return desistir("Rename-Item");
          }
          const real = m.onde(de, false);
          const para = `${real.slice(0, real.lastIndexOf("/"))}/${novo}`;
          if (!m.nossa(real)) m.pede("access", "files", real);
          m.correr({ ...m.o, programa: termo("mv"), args: [de, termo(para)] });
        },
      ],
      [
        "remove-item ri rm del erase rd rmdir | path | literalpath | recurse force",
        (m, p) => p.ficheiros("path", "literalpath").forEach(m.apagar),
      ],
      [
        "new-item ni | path | name itemtype type value | force",
        (m, p) => {
          const tipo =
            p.texto(p.tem("type") ? "type" : "itemtype") ??
            (p.tem("itemtype") || p.tem("type") ? "" : "file");
          const base = p.um("path") ?? termo(".");
          const nome = p.texto("name");
          if (p.tem("name") && (nome === undefined || /:|^[\\/]/u.test(nome))) desistir("New-Item");
          const alvo = nome === undefined ? base : termo(`${base.texto}/${nome}`);
          if (/^directory$/iu.test(tipo)) m.criarPasta(alvo);
          else if (/^file$/iu.test(tipo)) m.escrever(alvo);
          else desistir("New-Item");
        },
      ],
      ["mkdir md | path | | force", (m, p) => m.criarPasta(p.um("path") ?? desistir("mkdir"))],
      ["set-content sc | path value | literalpath encoding | force nonewline", escreverEm],
      ["add-content ac | path value | literalpath encoding | force nonewline", escreverEm],
      ["clear-content clc | path | literalpath | force", escreverEm],
      [
        "out-file | filepath | literalpath inputobject encoding | append noclobber nonewline force",
        escreverEm,
      ],
      [
        "expand-archive | path destinationpath | literalpath | force",
        (m, p) => {
          p.ficheiros("path", "literalpath").forEach(m.ler);
          m.despejar(p.um("destinationpath") ?? termo("."));
        },
      ],
      [
        "compress-archive | path | literalpath destinationpath | force",
        (m, p) => {
          for (const um of p.ficheiros("path", "literalpath")) m.lerTudo(um, true);
          m.escrever(p.um("destinationpath") ?? desistir("Compress-Archive"));
        },
      ],
      [
        "invoke-webrequest iwr | uri | outfile method body contenttype useragent timeoutsec infile | usebasicparsing",
        pedirNaRede,
      ],
      [
        "invoke-restmethod irm | uri | outfile method body contenttype useragent timeoutsec infile | usebasicparsing",
        pedirNaRede,
      ],
      ["get-process ps gps | name | id | ", () => ({ processos: true })],
      [
        "get-command gcm | name | module commandtype type totalcount | all listimported syntax",
        nada,
      ],
      [
        "get-ciminstance gcim | classname | filter property query namespace | keyonly",
        (_, p) => {
          const daPergunta = /^select\s+[\w\s,*]+\sfrom\s+(\w+)(?=\s|$)/iu.exec(
            p.texto("query") ?? "",
          )?.[1];
          const classe = p.tem("query") ? daPergunta : p.texto("classname");
          if (!DO_COMPUTADOR.test(classe ?? "")) desistir("Get-CimInstance");
        },
      ],
      [
        "select-object select | property … | expandproperty excludeproperty first last skip | unique | tubo",
        mostrar,
      ],
      ["sort-object sort | property … | top bottom | descending unique | tubo", mostrar],
      ["format-table ft | property … | groupby | autosize wrap hidetableheaders | tubo", mostrar],
      ["format-list fl | property … | groupby | | tubo", mostrar],
      ["format-wide fw | property | column | autosize | tubo", mostrar],
      [
        "measure-object measure | property … | | sum average maximum minimum line word character | tubo",
        () => ({}),
      ],
      ["group-object group | property … | | noelement | tubo", () => ({})],
      ["out-string | | width | stream | tubo", () => LINHAS],
      ["out-null | | | | tubo", () => ({})],
      ["out-host | | | | tubo", nada],
      ["convertto-json | | depth | compress | tubo", converter],
      ["convertto-csv | | delimiter | notypeinformation | tubo", converter],
      ["convertfrom-json | | depth | | tubo", () => ({})],
      ["convertfrom-csv | | delimiter header | | tubo", () => ({})],
      ["write-output echo write | inputobject … | |", () => LINHAS],
      ["write-host | object … | foregroundcolor backgroundcolor separator | nonewline", nada],
      ["get-location gl pwd | | |", nada],
      ["get-date | date | format uformat | asutc", nada],
      ["get-random | maximum | minimum count |", nada],
      ["get-psdrive | name | psprovider |", nada],
      ["get-culture | | |", nada],
      ["get-timezone | | |", nada],
      ["get-uptime | | | since", nada],
      ["start-sleep sleep | seconds | milliseconds |", nada],
      ["exit | code | |", nada],
      ["set-location cd chdir sl | path | literalpath |", nada],
      ["push-location pushd | path | literalpath |", nada],
      ["pop-location popd | | |", nada],
    ] satisfies ReadonlyArray<readonly [string, Caso]>
  ).flatMap(([linha, caso]) => {
    const [nomes, posicoes, valores, interruptores, tubo] = linha
      .split("|")
      .map((parte) => parte.split(" ").filter((um) => um !== ""));
    const ordem = posicoes!.filter((um) => um !== "…");
    const comando = {
      nome: nomes![0]!,
      posicoes: ordem,
      varias: posicoes!.includes("…"),
      valores: new Set([...ordem, ...valores!]),
      interruptores: new Set(interruptores),
      tubo: tubo !== undefined,
      caso,
    };
    return nomes!.map((nome) => [nome, comando] as const);
  }),
);

/** They end at once; `get-childitem` when it is not told to go through everything. */
const ACABAM_LOGO =
  /^(?:write-output|write-host|get-location|get-date|test-path|join-path|get-item|get-itemproperty|new-item|mkdir|out-null|out-host|out-string|select-object|sort-object|measure-object|group-object|format-\w+|convertto-\w+|convertfrom-\w+)$/u;

/** Read the same way from PowerShell on every system. Git's own `cat`, `sed`… open globs there. */
const DAQUI = /^(?:git|gh|curl|ffmpeg|ffprobe|magick|qpdf|pdftotext|pdftoppm|where)$/u;
/** These names are PowerShell's own, or another program on Windows. */
const DE_OUTRO = /^(?:curl|wget|where|sort|tee|find|kill|diff)$/u;
/** In PowerShell 7 `sc` is a program that changes the services of Windows. */
const MUDOU_DE_DONO = new Set(["sc"]);
/** Without Windows these are the system's own programs, with other options. */
const DO_UNIX = new Set("cat cp ls mkdir mv ps rm rmdir sleep sort".split(" "));
/** What PowerShell's own commands take, for the grammar and for the comparison with PowerShell. */
export const assinaturaDaPorta =
  (windows: boolean) =>
  (nome: string): Assinatura | null =>
    MUDOU_DE_DONO.has(nome) || (!windows && DO_UNIX.has(nome))
      ? null
      : (COMANDOS.get(nome) ?? null);
/**
 * Quotes only around one plain word, as in `fix: the "x" button`: the older PowerShell loses them,
 * but it is still one word, and nothing in it means anything to a `.cmd`.
 */
const ASPAS_INTEIRAS = /^[^"]*$|^[^"\\]*"[\w.,:;/#@+=-]+"(?:[^"\\]+"[\w.,:;/#@+=-]+")*[^"\\]*$/u;
/** The computer itself. Not its programs, whose command lines may have keys, nor what holds them. */
const DO_COMPUTADOR =
  /^(?:win32_(?:operatingsystem|computersystem|processor|physicalmemory|logicaldisk|diskdrive|diskpartition|volume|videocontroller|desktopmonitor|bios|baseboard|battery|networkadapter|networkadapterconfiguration|printer|sounddevice|pnpentity|usbcontroller|timezone|quickfixengineering|pagefileusage|perfformatteddata_\w+)|msft_(?:physicaldisk|disk|partition|volume))$/iu;

/** What the reader made of it counts only when the whole text could be read in no other way. */
export const perceberPowerShell = (comando: string, quem: OndePercebe): Percebido => {
  const lido = lerPowerShell(comando, quem);
  if (lido.tipo === "recusa") return lido;
  const windows = DE_WINDOWS.test(quem.casa.replaceAll("\\", "/"));
  const ordens = lerPorta(comando, assinaturaDaPorta(windows))?.flat();
  const pergunta = lido.precisa.some(({ livre }) => livre !== true);
  const cabe = ordens?.every(({ nome, args, daCasa }) => {
    const programa = nome.toLowerCase().replace(/\.exe$/u, "");
    // A program that is not in the table is asked about by its name.
    return daCasa || DAQUI.test(programa) || soVersao(programa, args) || pergunta;
  });
  return cabe === true
    ? lido
    : {
        ...lido,
        precisa: [...lido.precisa, { capability: "access", target: POR_LER, parte: comando }],
      };
};

const lerPowerShell = (comando: string, quem: OndePercebe): Percebido =>
  lerCom(comando, quem, ({ disco, maoDe, correr }) => {
    const windows = DE_WINDOWS.test(quem.casa.replaceAll("\\", "/"));
    const { antes, passou } = contarDemora(quem.emCurso?.presos);
    const aparte = (nome: string, args: ReadonlyArray<Termo>, pasta: string) =>
      maoDe({ programa: termo(nome), args, pasta, noTubo: false, antes: antes() });
    /** The files a value is, for a command that looks up globs itself unless it is told not to. */
    const ficheiros = (valor: Valor, mao: Mao, literal: boolean): ReadonlyArray<Termo> => {
      const escrito = (valor.texto ?? desistir("valor")).replace(/^~(?=[\\/]|$)/u, () => quem.casa);
      // `Env:x`, `HKLM:\x` and `\\server\x` are not files of this computer.
      if (escrito === "" || /^(?![a-z]:(?:[\\/]|$))[^\\/]*:|^[\\/]{2}/iu.test(escrito)) {
        return desistir(escrito);
      }
      // Only Git Bash has the temporary folder there.
      const texto = windows
        ? escrito.replace(/^\/(?=tmp(?:[\\/]|$))/iu, "\\")
        : // Its own commands take `\\` between folders on every system.
          escrito.replaceAll("\\", "/");
      if (windows && /^[\\/](?:(?:mnt|cygdrive)[\\/])?[a-z](?:[\\/]|$)/iu.test(texto)) {
        // Git Bash's `/c/x` is `C:\c\x` here.
        mao.ver(termo(texto));
        return desistir(texto);
      }
      if (!/[*?[\]]/u.test(texto)) return [termo(texto)];
      if (literal && !/[*?]/u.test(texto)) return [termo(texto)];
      if (literal) return desistir("curinga");
      return (disco.glob(texto.replaceAll("\\", "/"), mao.o.pasta, true) ?? desistir("glob")).map(
        termo,
      );
    };
    const unico = (valores: ReadonlyArray<Valor>, mao: Mao, literal: boolean): Termo => {
      const [valor, ...mais] = valores;
      const texto = valor?.texto ?? desistir("valor");
      if (mais.length > 0 || (!literal && /[*?[\]]/u.test(texto))) desistir("mais do que um");
      return ficheiros(valor!, mao, true)[0]!;
    };
    const doPowerShell: QuemPS = {
      casa: quem.casa,
      pasta: disco.ir(quem.pasta, "/") ?? quem.pasta,
      ambiente: pastasDoAmbiente(quem.casa, "powershell"),
      assinatura: (nome) => COMANDOS.get(nome) ?? null,
      escrever: (alvo, pasta) => {
        const mao = aparte(">", [termo(alvo.texto ?? "")], pasta);
        mao.escrever(unico([alvo], mao, false));
      },
      entrar: (dado, pasta) => {
        const mao = aparte("cd", [termo(dado.texto ?? "")], pasta);
        const alvo = unico([dado], mao, false);
        mao.ver(alvo);
        mao.firme(mao.onde(alvo));
        // When `cd` fails the rest goes on from where it was; `-` is the folder before.
        const certo = !/^[-+]$/u.test(alvo.texto) && disco.entraMesmo(alvo.texto, pasta);
        return (certo ? disco.ir(alvo.texto, pasta) : null) ?? desistir("cd");
      },
      correr: (nome, dados, entrada, pasta) => {
        const args = [...dados].flatMap(([qual, valores]) => [
          ...(COMANDOS.get(nome)!.posicoes.includes(qual) ? [] : [termo(`-${qual}`)]),
          ...valores.map(({ texto }) => termo(texto ?? "…")),
        ]);
        const mao = aparte(nome, args, pasta);
        const lidos: Lidos = {
          dados,
          entrada,
          tem: (qual) => dados.has(qual),
          ficheiros: (...quais) =>
            quais.flatMap((qual) =>
              (dados.get(qual) ?? []).flatMap((um) => ficheiros(um, mao, qual === "literalpath")),
            ),
          um: (qual) =>
            dados.has(qual) ? unico(dados.get(qual)!, mao, qual === "literalpath") : undefined,
          texto: (qual) => {
            const [valor, ...mais] = dados.get(qual) ?? [];
            return mais.length === 0 ? valor?.texto : undefined;
          },
        };
        const valor = COMANDOS.get(nome)!.caso(mao, lidos) ?? {};
        const le =
          nome === "get-content"
            ? lidos
                .ficheiros("path", "literalpath")
                .reduce((total, um) => total + disco.tamanho(mao.onde(um)), 0)
            : 0;
        const logo =
          nome === "get-content" ||
          ACABAM_LOGO.test(nome) ||
          (nome === "get-childitem" && !dados.has("recurse") && !dados.has("depth"));
        passou(() => (logo && le < 1e6 ? le : Infinity));
        return valor;
      },
      programa: (nome, args, pasta) => {
        if (PALAVRAS_DA_LINGUA.test(nome) || DE_OUTRO.test(nome) || /^[a-z]+-[a-z]+$/u.test(nome)) {
          desistir(nome);
        }
        const programa = nome.replace(/\.exe$/u, "");
        if (temForma(programa) && !DAQUI.test(programa)) desistir(nome);
        // Programs built for Git Bash look up globs and `@lists` again when PowerShell starts them.
        const refaz = programa === "git" ? /^$/u : /^$|^@|^(?!https?:)[^]*[*?[]/iu;
        // Until 7.3 a program gets `a" -x "b` as three words, and `a b\` joined to the next one.
        if (
          args.some(
            ({ texto }) =>
              refaz.test(texto) || /\s[^]*\\$/u.test(texto) || !ASPAS_INTEIRAS.test(texto),
          )
        ) {
          desistir(nome);
        }
        const semAspas = args.map(({ texto }) => termo(texto.replaceAll('"', "")));
        const leituras = args.some(({ texto }) => texto.includes('"')) ? [args, semAspas] : [args];
        const la = antes();
        for (const uma of leituras) {
          passou(correr({ programa: termo(nome), args: uma, pasta, noTubo: false, antes: la }));
        }
      },
    };
    seguirPowerShell(comando, doPowerShell);
  });
