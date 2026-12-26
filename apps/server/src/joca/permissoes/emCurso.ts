/**
 * The disk is looked at when a command arrives. What it is decided by has to stay as it was until
 * the command ends, so this knows which are running: one that may change links, branches or what is
 * ignored waits for the ones that rely on them, and the other way round.
 */
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Nothing may come between a decision and its record.
import * as NodeFS from "node:fs";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- Which way this system writes a path.
import * as NodePath from "node:path";

import { JocaPermissionRequest, type ThreadId } from "@t3tools/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { FERRAMENTAS_DE_TERMINAL } from "../assistente/reg/regras/classificar.ts";
import { comandosDaChamada, nestaMaquina } from "../comandos/chamada.ts";
import { lerComando, type OndeCorre } from "../comandos/ler.ts";
import { caminhoReal, dentroDe, lugaresDe } from "./caminhos.ts";
import { lerPedidoDeComando, type PedidoDoFornecedor, soLe } from "./classificar.ts";

/** The longest Claude lets a command run: in front of the chat, and in the background. */
const EM_FRENTE_MS = 10 * 60_000;
const POR_TRAS_MS = 2 * 60 * 60_000;
/** A tool of the app answers before all of its work with Git is done. */
const DA_APP_MS = 2 * 60_000;

const Correndo = Schema.Struct({
  threadId: JocaPermissionRequest.fields.threadId,
  chamada: Schema.NullOr(Schema.String),
  /** The folders whose links, branches and settings it may change. */
  mexe: Schema.Array(Schema.String),
  /** The folders it relies on, as they were when it was let through. */
  apoios: Schema.Array(Schema.String),
  /** Nobody says when it ends. */
  duvida: Schema.Boolean,
  /** Left running behind the chat, it may still do it. */
  porTras: Schema.Boolean,
  /** It may put a link where there was a folder. */
  liga: Schema.Boolean,
  /** It may leave a part of it running when it ends. */
  solta: Schema.Boolean,
  /** The subagent that runs it: it goes on after the turn of the chat. */
  deSubagente: Schema.optionalKey(Schema.String),
  comecou: Schema.Finite,
  ate: Schema.Finite,
});
type Correndo = typeof Correndo.Type;
const Ficheiro = Schema.fromJsonString(Schema.Array(Correndo));
const lerTexto = Schema.decodeUnknownOption(Ficheiro);
const escreverTexto = Schema.encodeSync(Ficheiro);

const NAO_MEXEM =
  /^(?:cd|echo|printf|pwd|true|false|test|sleep|cat|head|tail|wc|nl|sort|uniq|cut|tr|grep|egrep|fgrep|rg|ls|tree|du|df|stat|file|diff|cmp|jq|find|date|which|type|command|basename|dirname|realpath|readlink|mkdir|touch|get-content|get-childitem|get-item|get-location|get-date|select-string|select-object|sort-object|measure-object|test-path|resolve-path|write-output|write-host|out-null|set-location|start-sleep)$/u;
const GIT_NAO_MEXE =
  /^(?:blame|describe|diff|grep|log|ls-files|ls-remote|ls-tree|reflog|rev-list|rev-parse|shortlog|show|status)$/u;
/** What Git reads of the files themselves; or a short Windows name, which may be one of these. */
const DO_GIT = /\.git|~\d/iu;
/** Of what goes on by itself, only these change what others rely on: a server of pages does not. */
const MEXE_POR_TRAS =
  /\b(?:git|gh|ln|mklink|junction|symboliclink|cp|mv|rsync|tar|unzip|robocopy|xcopy|copy-item|move-item|new-item)\b/iu;
const LIGA =
  /\bgit\b[^\n;|&]*\b(?:am|apply|checkout|cherry-pick|clone|merge|pull|read-tree|rebase|reset|restore|revert|stash|submodule|switch|worktree)\b|\b(?:gh|ln|mklink|junction|symboliclink|cp|mv|rsync|tar|unzip|robocopy|xcopy|copy-item|move-item|new-item)\b/iu;
const DEIXAM = /^(?:nohup|setsid|disown|start|saps|start-process|sajb|start-job|start-threadjob)$/u;
/** The same, in what `lerComando` does not read. */
const SOLTA = /(?<![&<>|\d])&(?![&>\d])|\b(?:nohup|setsid|disown|start-process|start-job)\b/iu;
/** The tools that work on one file by its path. They end at once, but may wait for the person first. */
const DE_UM_FICHEIRO = /^(?:Read|Write|Edit|MultiEdit|NotebookEdit)$/u;
const DA_APP_SEM_DISCO = /^(?:preview|joca|html|device|computer|tasks?|t3_theme|t3_queue)_/u;

/** The files outside `.gitignore` that say what is ignored, as `chaveDoFicheiro` writes them. */
type Excluidos = ReadonlySet<string>;
export const chaveDoFicheiro = (caminho: string) => caminhoReal(caminho).toLowerCase();
const temExcluido = (lugares: ReadonlyArray<string>, exclui: Excluidos) =>
  lugares.some((um) => exclui.has(chaveDoFicheiro(um)));

/** Whether a part of it goes on after it ended. */
export const deixaPorTras = ({
  texto,
  ...onde
}: OndeCorre & { readonly texto: string }): boolean => {
  const { corridas, opacos, solta } = lerComando(texto, onde);
  return (
    solta ||
    corridas.some(({ programa }) => DEIXAM.test(programa)) ||
    opacos.some((um) => SOLTA.test(um))
  );
};

/** Where a command that may change something works; null when it changes nothing. */
const ondeMexe = (
  texto: string,
  shell: OndeCorre["shell"],
  pasta: string | null,
  exclui: Excluidos,
): ReadonlyArray<string> | null => {
  const daqui = nestaMaquina();
  const { corridas, opacos } = lerComando(texto, { ...daqui, pasta, shell });
  const mexem = corridas.filter(({ programa, args, ficheiros, pastas }) => {
    if (programa === "git") {
      const sub = args.find(
        ({ texto: um }, k) => !um.startsWith("-") && !/^-[Cc]$/u.test(args[k - 1]?.texto ?? ""),
      );
      return !GIT_NAO_MEXE.test(sub?.texto ?? "");
    }
    return (
      !NAO_MEXEM.test(programa) ||
      ficheiros.some(({ alvo }) => alvo.dinamica) ||
      [...args, ...ficheiros.map(({ alvo }) => alvo)].some(
        ({ texto: um }) =>
          DO_GIT.test(um) ||
          (exclui.size > 0 &&
            pastas.some((la) => temExcluido(lugaresDe(um, la, daqui.casa), exclui))),
      )
    );
  });
  if (mexem.length === 0 && opacos.length === 0) return null;
  return mexem.flatMap(({ args, ficheiros, pastas }) =>
    pastas.flatMap((la) => [
      ...(la === null ? [] : [la]),
      ...[...args, ...ficheiros.map(({ alvo }) => alvo)]
        .map((um) => um.texto.replace(/^--?[\w-]+=/u, ""))
        .filter((um) => /[\\/~]|^\.\.$/u.test(um))
        .flatMap((um) => lugaresDe(um, la, daqui.casa)),
    ]),
  );
};

/**
 * The folders where a call may change links, branches, what is ignored or Git's settings: those of
 * its chat, `suas`, and the others it names. None when it changes nothing. In doubt, it does.
 */
export const ondePodeMexer = (
  pedido: PedidoAoTravao,
  suas: ReadonlyArray<string>,
  exclui: Excluidos = new Set(),
): ReadonlyArray<string> => {
  const { superficie, ferramenta, argumentos, pasta = null } = pedido;
  const aqui = [...suas, ...(pasta === null ? [] : [pasta])];
  const comando = (texto: string, shell: OndeCorre["shell"]) => {
    const la = ondeMexe(texto, shell, pasta, exclui);
    return la === null ? [] : lugaresDoChat([...aqui, ...la]);
  };
  if (soLe(pedido)) return [];
  if (superficie === "t3") return DA_APP_SEM_DISCO.test(ferramenta) ? [] : lugaresDoChat(aqui);
  if (superficie === "fornecedor") {
    const { requestKind, prompt, chamada, diff } = argumentos as PedidoDoFornecedor;
    if (requestKind === "command") return comando(lerPedidoDeComando(prompt ?? "").comando, "bash");
    return DO_GIT.test([prompt, chamada, diff].join("\n")) ? lugaresDoChat(aqui) : [];
  }
  const comandos = comandosDaChamada({ ...pedido, superficie });
  if (comandos.length > 0) return comandos.flatMap(({ texto, shell }) => comando(texto, shell));
  if (DE_UM_FICHEIRO.test(ferramenta)) {
    const la = pastaDoFicheiro(pedido);
    return DO_GIT.test(JSON.stringify(argumentos)) || temExcluido(lugaresDoFicheiro(pedido), exclui)
      ? lugaresDoChat([...aqui, ...la])
      : [];
  }
  return /^mcp__|worktree/iu.test(ferramenta) ? lugaresDoChat(aqui) : [];
};

/** The folder of the file a tool works on. */
export const pastaDoFicheiro = (pedido: PedidoAoTravao): ReadonlyArray<string> =>
  lugaresDoFicheiro(pedido).map((um) => caminhoReal(NodePath.posix.dirname(um)));

const lugaresDoFicheiro = ({
  superficie,
  ferramenta,
  argumentos,
  pasta,
}: PedidoAoTravao): ReadonlyArray<string> => {
  if (superficie !== "claude" || !DE_UM_FICHEIRO.test(ferramenta)) return [];
  const { file_path, notebook_path } = argumentos as Record<string, unknown>;
  const ficheiro = file_path ?? notebook_path;
  if (typeof ficheiro !== "string") return [];
  return lugaresDe(ficheiro, pasta ?? null, nestaMaquina().casa);
};

/** These folders, the repository each is in, and the `.git` a worktree shares with the others. */
export const lugaresDoChat = (pastas: ReadonlyArray<string>): ReadonlyArray<string> => {
  const reais = [...new Set(pastas.map(caminhoReal))];
  return [...new Set([...reais, ...reais.flatMap(repositorioDe)])];
};

const repositorioDe = (pasta: string): ReadonlyArray<string> => {
  for (let la = pasta; ; la = NodePath.posix.dirname(la)) {
    try {
      const git = `${la}/.git`;
      if (NodeFS.statSync(git, { throwIfNoEntry: false }) !== undefined) {
        if (NodeFS.statSync(git).isDirectory()) return [la, caminhoReal(git)];
        const para = /^gitdir:\s*(.+?)\s*$/mu.exec(NodeFS.readFileSync(git, "utf8"))?.[1] ?? "";
        const seu = NodePath.isAbsolute(para) ? para : NodePath.join(la, para);
        return [la, caminhoReal(seu.replace(/[\\/]worktrees[\\/][^\\/]+$/u, ""))];
      }
    } catch {
      return [];
    }
    if (NodePath.posix.dirname(la) === la) return [];
  }
};

const tocam = (umas: ReadonlyArray<string>, outras: ReadonlyArray<string>): boolean =>
  umas.some((uma) =>
    outras.some((outra) => dentroDe(uma, outra, true) || dentroDe(outra, uma, true)),
  );

export type EmCurso = ReturnType<typeof abrirEmCurso>;

/** `ficheiro`: a restart does not stop what a command left running, so they are kept there. */
export const abrirEmCurso = (ficheiro: string, agora: () => number) => {
  let todos: ReadonlyArray<Correndo> = [];
  try {
    const momento = agora();
    todos = Option.getOrElse(
      lerTexto(NodeFS.readFileSync(ficheiro, "utf8")),
      (): ReadonlyArray<Correndo> => [],
    ).map((um) => ({
      ...um,
      // Whoever would say that it ended is gone.
      ate: Math.min(um.ate, um.duvida ? momento + POR_TRAS_MS : um.comecou + EM_FRENTE_MS),
      duvida: true,
    }));
  } catch {
    // None was running.
  }
  const pedidos = new WeakMap<PedidoAoTravao, Correndo>();
  const mudar = (novos: ReadonlyArray<Correndo>) => {
    if (novos.length === 0 && todos.length === 0) return;
    todos = novos;
    try {
      NodeFS.mkdirSync(NodePath.dirname(ficheiro), { recursive: true });
      NodeFS.writeFileSync(ficheiro, escreverTexto(novos), { mode: 0o600 });
    } catch {
      // It still counts until this server stops.
    }
  };
  const vivos = () => todos.filter(({ ate }) => ate > agora());
  const outros = (threadId: ThreadId, chamada: string | null) =>
    vivos().filter((um) => um.threadId !== threadId || um.chamada !== chamada);
  const acabou = (chamada: string, continua: boolean) => {
    const este = vivos().find((um) => um.chamada === chamada);
    if (este === undefined) return;
    const fica = (continua || este.solta) && (este.porTras || este.apoios.length > 0);
    mudar([
      ...outros(este.threadId, chamada),
      ...(fica ? [{ ...este, duvida: true, ate: agora() + POR_TRAS_MS }] : []),
    ]);
  };
  return {
    /** Filled in as Git's settings are read: see `Excluidos`. */
    exclui: new Set<string>(),
    /** Whether one that is known to be running may put a link in any of these. */
    aLigar: (lugares: ReadonlyArray<string>) =>
      vivos().some((um) => um.liga && !um.duvida && tocam(um.mexe, lugares)),
    /** Whether one that is running relies on any of these. */
    apoiado: (lugares: ReadonlyArray<string>) => vivos().some((um) => tocam(um.apoios, lugares)),
    /** Whether one that is running may change any of these; `duvida`: it is not known until when. */
    mexido: (lugares: ReadonlyArray<string>): "certo" | "duvida" | null => {
      const deles = vivos().filter((um) => tocam(um.mexe, lugares));
      if (deles.length === 0) return null;
      return deles.some(({ duvida }) => !duvida) ? "certo" : "duvida";
    },
    comecou: (pedido: PedidoAoTravao, { mexe, apoios }: Pick<Correndo, "mexe" | "apoios">) => {
      if (mexe.length === 0 && apoios.length === 0) return;
      const { threadId, chamada, superficie, ferramenta } = pedido;
      // The other agents are counted whole, see `outroFornecedor`.
      if (superficie === "fornecedor") return;
      const comandos = comandosDaChamada({ ...pedido, superficie });
      const texto = comandos.map((um) => um.texto).join("\n");
      const porTras = MEXE_POR_TRAS.test(texto);
      const comando = FERRAMENTAS_DE_TERMINAL.has(ferramenta);
      if (comando && chamada === undefined && !porTras) return;
      const comecou = agora();
      const este: Correndo = {
        threadId,
        chamada: chamada ?? null,
        mexe,
        apoios,
        duvida: chamada === undefined,
        porTras,
        liga: LIGA.test(texto),
        solta: comandos.some(deixaPorTras),
        ...(pedido.deSubagente === undefined ? {} : { deSubagente: pedido.deSubagente }),
        comecou,
        ate: comecou + (comando ? POR_TRAS_MS : DA_APP_MS),
      };
      pedidos.set(pedido, este);
      mudar([...(chamada === undefined ? vivos() : outros(threadId, chamada)), este]);
    },
    naoCorreu: (pedido: PedidoAoTravao) => {
      const este = pedidos.get(pedido);
      if (este !== undefined) mudar(todos.filter((um) => um !== este));
    },
    /** `continua`: it goes on behind the chat. */
    acabou,
    /**
     * `quem`: a call, or the subagent that ran it. It is gone, and what it had in front of it too;
     * what went on behind the chat did before. `daMae`: only the step of a call says so, and that of
     * a subagent's is also closed when the turn of its chat ends, while the subagent goes on.
     */
    parou: (quem: string, daMae = false) => {
      for (const { chamada, deSubagente, duvida } of vivos()) {
        if (daMae && deSubagente !== undefined) continue;
        if (chamada !== null && !duvida && (chamada === quem || deSubagente === quem)) {
          acabou(chamada, false);
        }
      }
    },
    /** A turn that ended, or was stopped, takes what ran in front of it along. */
    voltaAcabou: (threadId: ThreadId, quando: number) => {
      const vai = (um: Correndo) =>
        um.threadId === threadId &&
        !um.duvida &&
        um.deSubagente === undefined &&
        um.comecou <= quando;
      if (todos.some(vai)) mudar(vivos().filter((um) => !vai(um)));
    },
    /**
     * Only Claude tells of every command before it runs, and when it ends. Codex runs some in its
     * sandbox unasked, and any may leave one behind: where they work, nobody is sure until a restart.
     */
    outroFornecedor: (threadId: ThreadId, mexe: ReadonlyArray<string>) =>
      mudar([
        ...outros(threadId, null),
        {
          threadId,
          chamada: null,
          mexe,
          apoios: [],
          duvida: true,
          porTras: true,
          liga: true,
          solta: true,
          comecou: agora(),
          ate: Number.MAX_SAFE_INTEGER,
        },
      ]),
  };
};
