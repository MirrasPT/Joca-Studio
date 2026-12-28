/**
 * What «always in this chat» covers: a kind of action in a folder, worked out here from what the
 * rules read of the call and never from words of the agent. Every call is still read each time, and
 * one that shows anything the owner is always asked about has no family, so it asks.
 */
import type { JocaCapability, JocaChatAlways, JocaChatFamily } from "@t3tools/contracts";

import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { type Corrida, lerComando, type Pasta } from "../comandos/ler.ts";
import type { Lingua } from "../gasto/frases.ts";
import { ALVO_DE_LIGAR, ALVO_DE_MUDAR } from "../tarefas/ligacao.ts";
import { caminhoReal, dentroDe, eDoSistema, lugarDe } from "./caminhos.ts";
import type { Necessidade } from "./classificar.ts";
import { fraseDaAcao } from "./frases.ts";
import type { Pagina } from "./comprar.ts";
import { comandosDoPedido } from "./poucas.ts";

/** `folder` is empty when the chat has none. */
type Familia = JocaChatFamily;

type Correr = "testes" | "instalar" | "git" | "enviar" | "ler" | "guioes";

/** The only kinds that are kept, whoever asks for them: another machine says its own. */
const PODE_FICAR =
  /^(?:programs:(?:testes|instalar|git|enviar|ler|guioes)|files|screen|computer|(?:read|mcp|domain|browser|computer|connection|preview|tasks-write|send:[\w-]+):.+)$/u;

const MAX_TIPO = 300;
const MAX_FAMILIAS = 8;

/** The accounts' own secrets, what runs by itself, and what decides who may do what. */
const SEMPRE_PEDE =
  /^(?:private|vault|terminal|tools|project|later|mouse|browser:app)(?::|$)|^programs:(?:crontab|at|batch|launchctl|systemctl|loginctl|schtasks|claude|codex|gemini|opencode|cursor-agent)(?:@|$)/iu;

/** Asked every time, whatever was allowed: publishing, deleting, paying, secrets and permissions. */
export const pedeCadaVez = (capability: JocaCapability, target: string): boolean =>
  capability === "delete" ||
  capability === "pay" ||
  capability === "buy" ||
  (capability === "publish" && !target.startsWith("preview:")) ||
  (capability === "access" &&
    (SEMPRE_PEDE.test(target) || target.startsWith(ALVO_DE_LIGAR) || /:(?:\*|)$/u.test(target)));

export const familiaValida = ({ kind, folder }: Familia): boolean =>
  kind.length <= MAX_TIPO &&
  PODE_FICAR.test(kind) &&
  (folder === "" ? !/^(?:programs:|files$)/u.test(kind) : !eDoSistema(folder));

const SO_LEEM =
  /^(?:cd|cat|head|tail|ls|dir|pwd|echo|printf|grep|rg|ag|find|wc|sort|uniq|cut|tr|stat|file|which|type|date|jq|diff|cmp|du|df|ps|tasklist|basename|dirname|realpath|readlink|true|test|write-output|write-host|(?:get|select|measure|sort|group|format|compare|test|resolve|where|foreach|convertto|convertfrom)-[a-z]+|out-(?:string|null)|gci|gc|gcm|sls)$/u;
const GESTORES = /^(?:npm|pnpm|yarn|bun|composer|pip3?|uv|poetry|cargo|go|dart|flutter|bundle)$/u;
const INSTALA =
  /^(?:i|install|ci|add|update|upgrade|sync|get|fetch|restore|(?:pub|mod) (?:get|download|tidy))(?:\s|$)/u;
const TESTA =
  /^(?:(?:run|run-script|exec|x|-m|vp|npx|pnpm|npm|yarn|bun|cargo|go|dart|flutter|dotnet|gradle|mvn|make|composer) )*(?:test|tests|lint|typecheck|check|format|fmt|build|vet|analyze|vitest|jest|mocha|tsc|eslint|oxlint|prettier|biome|pytest|phpunit|pest|pint|phpstan|ruff|mypy|clippy)(?::[\w-]+)*(?:\s|$)/u;

const tipoDaCorrida = ({ programa, args, ficheiros, expressao }: Corrida): Correr => {
  const palavras = args.map(({ texto }) => texto).filter((um) => !/^-(?!m$)/u.test(um));
  const cauda = palavras.join(" ");
  if (GESTORES.test(programa) && INSTALA.test(cauda)) return "instalar";
  if (TESTA.test(`${programa} ${cauda}`)) return "testes";
  if (programa === "git") return palavras.includes("push") ? "enviar" : "git";
  return expressao === true || (SO_LEEM.test(programa) && !ficheiros.some(({ escreve }) => escreve))
    ? "ler"
    : "guioes";
};

/** Told to work in another folder than the one it is started in. */
const NOUTRA_PASTA =
  /^(?:-C|-d|--(?:dir|prefix|cwd|directory|working-dir|git-dir|work-tree|manifest-path|project|project-directory))(?:=(.*))?$/u;
const pastasDitas = ({ programa, args }: Corrida): ReadonlyArray<string> =>
  !GESTORES.test(programa) && !/^(?:git|make|just|gradle|mvn|npx|task)$/u.test(programa)
    ? []
    : args.flatMap(({ texto }, indice) => {
        const dita = NOUTRA_PASTA.exec(texto);
        if (dita === null) return [];
        return [dita[1] ?? args[indice + 1]?.texto ?? ""];
      });

export interface OndePede {
  readonly pedido: PedidoAoTravao;
  /** The folder the chat works in. */
  readonly pasta: string | null;
  readonly casa: string;
  readonly pagina?: Pagina | undefined;
  /** Whether what only a name is known of shows nothing the owner is always asked about. */
  readonly semPerigo: (target: string) => boolean;
}

/** Not the home folder, one above it, or a folder of the system: that would be for everything. */
const serve = (pasta: string, casa: string) =>
  !eDoSistema(pasta) && ![casa, caminhoReal(casa)].some((uma) => dentroDe(uma, pasta, true));

const dosProgramas = ({ pedido, pasta, casa }: OndePede, corre: ReadonlyArray<string>) => {
  const comandos = comandosDoPedido(pedido);
  if (comandos.length === 0) return null;
  const raiz = pasta === null ? null : caminhoReal(pasta);
  const familias = new Map<string, Familia>();
  const juntar = (tipo: Correr, onde: Pasta) => {
    if (onde === null) return false;
    const real = caminhoReal(onde);
    const dela = raiz !== null && dentroDe(real, raiz, true) ? raiz : real;
    if (!serve(dela, casa)) return false;
    familias.set(`${tipo} ${dela}`, { kind: `programs:${tipo}`, folder: dela });
    return true;
  };
  for (const { texto, ...onde } of comandos) {
    const { corridas, opacos } = lerComando(texto, { ...onde, pasta: onde.pasta ?? pasta });
    const contam = corridas.filter(({ programa }) => programa !== "cd");
    // What has only loose text in it is code.
    if (contam.length === 0 || opacos.length > 0) {
      if (!juntar("guioes", onde.pasta ?? pasta)) return null;
    }
    for (const corrida of contam) {
      const tipo = tipoDaCorrida(corrida);
      const pastas: ReadonlyArray<Pasta> = corrida.pastas.flatMap((uma) => [
        uma,
        ...pastasDitas(corrida).map((dita) => lugarDe(uma, dita)),
      ]);
      if (!pastas.every((uma) => juntar(tipo, uma))) return null;
    }
  }
  for (const ficheiro of corre) {
    const onde = ficheiro.slice(0, Math.max(ficheiro.lastIndexOf("/"), 0));
    if (onde !== "" && !eDoSistema(onde) && !juntar("guioes", onde)) return null;
  }
  const todas = [...familias.values()];
  // Looking is part of any of them.
  return todas.filter(
    (uma) =>
      !todas.some(
        (outra) =>
          outra !== uma &&
          outra.folder === uma.folder &&
          (guioesCobrem(outra, uma) || uma.kind === "programs:ler"),
      ),
  );
};

/** A script may do whatever the others do, but what is sent is always said by its name. */
const guioesCobrem = (dada: Familia, pedida: Familia): boolean =>
  dada.kind === "programs:guioes" &&
  pedida.kind.startsWith("programs:") &&
  pedida.kind !== "programs:enviar";

const siteDe = ({ pedido, pagina }: OndePede): string | null => {
  const { url } = (pedido.argumentos ?? {}) as { readonly url?: unknown };
  return URL.parse(typeof url === "string" ? url : (pagina?.url ?? ""))?.host || null;
};

const familiasDeUma = (uma: Necessidade, onde: OndePede): ReadonlyArray<Familia> | null => {
  const { capability, target } = uma;
  const { pedido, casa, semPerigo } = onde;
  const daqui = onde.pasta === null ? "" : caminhoReal(onde.pasta);
  const so = (kind: string) => [{ kind, folder: daqui }];
  if (uma.porVer === true || uma.cortada === true || uma.porDizer === true) return null;
  if (capability === "send") {
    const quem = uma.destinatarios ?? [];
    const [canal, ...servidor] = target.split(":");
    if (quem.length === 0 || (canal === "web" && !semPerigo("programs:"))) return null;
    const por = servidor.length === 0 ? "" : `${servidor.join(":")} `;
    return [...new Set(quem)].flatMap((um) =>
      so(`send:${canal === "*" ? "app" : canal}:${por}${um.trim().toLowerCase()}`),
    );
  }
  if (capability === "publish") return so(target);
  const [tipo, ...resto] = target.split(":");
  switch (tipo) {
    case "programs":
      return semPerigo(target) ? dosProgramas(onde, uma.corre ?? []) : null;
    case "files": {
      const folder = resto.join(":");
      return folder !== "" && serve(folder, casa) ? [{ kind: "files", folder }] : null;
    }
    case "read":
      return so(`read:${resto.join(":").split(" ")[0]}`);
    case "mcp":
      return semPerigo(target) ? so(target) : null;
    case "browser": {
      const site = siteDe(onde);
      return site !== null && target !== "browser:press" && semPerigo("browser")
        ? so(`browser:${site}`)
        : null;
    }
    case "computer":
      return semPerigo("computer") || resto.length > 0 ? so(target) : null;
    case "screen":
      return target === "screen" ? so(target) : null;
    case "connection":
      // Keeping the account's own secret is not using it.
      return /credential/u.test(pedido.ferramenta) ||
        (pedido.argumentos as { readonly action?: unknown } | null)?.action === "save_credential"
        ? null
        : so(target);
    case "domain":
      return so(target);
    default:
      return target.startsWith(ALVO_DE_MUDAR) ? so(target) : null;
  }
};

export const familiasDe = (
  faltas: ReadonlyArray<Necessidade>,
  onde: OndePede,
  chat: string,
): JocaChatAlways => {
  if (faltas.some(({ capability, target }) => pedeCadaVez(capability, target))) {
    return { everyTime: true };
  }
  const todas = new Map<string, Familia>();
  for (const falta of faltas) {
    const suas = familiasDeUma(falta, onde);
    if (suas === null || suas.length === 0) return { everyTime: true };
    for (const uma of suas) todas.set(`${uma.kind} ${uma.folder}`, uma);
  }
  const [primeira, ...outras] = todas.values();
  return primeira === undefined ||
    outras.length >= MAX_FAMILIAS ||
    ![primeira, ...outras].every(familiaValida)
    ? { everyTime: true }
    : { families: [primeira, ...outras], chat };
};

const cobreUma = (dada: Familia, pedida: Familia): boolean => {
  if (dada.folder === "" || pedida.folder === "") {
    return dada.folder === pedida.folder && dada.kind === pedida.kind;
  }
  return (
    (dada.kind === pedida.kind || guioesCobrem(dada, pedida)) &&
    dentroDe(pedida.folder, dada.folder, true)
  );
};

/** Whether what the owner allowed in the chat covers all of what a call needs. */
export const cobre = (dadas: ReadonlyArray<Familia>, pedido: JocaChatAlways): boolean =>
  "families" in pedido &&
  pedido.families.every((pedida) => dadas.some((dada) => cobreUma(dada, pedida)));

const nomeDaPasta = (pasta: string) =>
  pasta.split(/[\\/]/u).findLast((parte) => parte !== "") ?? pasta;

/** What goes ahead without asking, in the language of the person. */
export const fraseDaFamilia = ({ kind, folder }: Familia, lingua: Lingua): string => {
  const pt = lingua === "pt";
  const [qual, ...resto] = kind.split(":");
  const nome = resto.join(":");
  const em = `«${nomeDaPasta(folder)}»`;
  const dita = (() => {
    switch (qual) {
      case "programs":
        switch (nome) {
          case "testes":
            return pt ? `Correr testes e verificações em ${em}` : `Run tests and checks in ${em}`;
          case "instalar":
            return pt ? `Instalar dependências em ${em}` : `Install dependencies in ${em}`;
          case "git":
            return pt ? `Usar o Git em ${em}` : `Use Git in ${em}`;
          case "enviar":
            return pt
              ? `Enviar para ramos que não são o principal, em ${em}`
              : `Push to branches other than the main one, in ${em}`;
          case "ler":
            return pt
              ? `Correr comandos que só leem em ${em}`
              : `Run commands that only read in ${em}`;
          default:
            return pt ? `Correr comandos e guiões em ${em}` : `Run commands and scripts in ${em}`;
        }
      case "read":
        return pt ? `Ler com «${nome}»` : `Read with «${nome}»`;
      case "browser":
        return pt ? `Usar o browser em ${nome}` : `Use the browser on ${nome}`;
      case "preview":
        return fraseDaAcao("publish", kind, lingua);
      case "files":
        return fraseDaAcao("access", `files:${folder}`, lingua);
      case "send": {
        const [canal, ...quem] = resto;
        const para = quem.join(":");
        if (canal === "web") return pt ? `Enviar dados para ${para}` : `Send data to ${para}`;
        const [servidor, ...aQuem] = para.split(" ");
        if (canal === "mcp" && aQuem.length > 0) {
          return pt
            ? `Enviar por «${servidor}» a ${aQuem.join(" ")}`
            : `Send with «${servidor}» to ${aQuem.join(" ")}`;
        }
        return pt ? `Enviar mensagens a ${para}` : `Send messages to ${para}`;
      }
      default:
        return fraseDaAcao("access", kind, lingua);
    }
  })();
  return `${dita.charAt(0).toUpperCase()}${dita.slice(1)}`;
};

export const frasesDe = (familias: ReadonlyArray<Familia>, lingua: Lingua): string =>
  [...new Set(familias.map((uma) => fraseDaFamilia(uma, lingua)))].join("; ");
