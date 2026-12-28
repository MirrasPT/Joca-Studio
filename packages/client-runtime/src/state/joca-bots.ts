import {
  isOrchestrationV2WorkActive,
  JocaBotError,
  type EnvironmentId,
  type JocaBotsHeld,
  type OrchestrationV2ThreadShell,
  type ScopedThreadRef,
  WS_METHODS,
} from "@t3tools/contracts";
import { botOcupado, idDaCopiaDoBot, oQueFicouLigado } from "@t3tools/shared/jocaBots";
import { backgroundWorkNeedsUserAction } from "@t3tools/shared/orchestrationV2PendingBackgroundWork";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";
import { AsyncResult, Atom } from "effect/reactivity";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import type { EnvironmentRegistry } from "../connection/registry.ts";
import { parseThreadKey, threadKey } from "./entities.ts";
import type { EnvironmentThreadShell } from "./models.ts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcQueryAtomFamily,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "./runtime.ts";
import { formatSubagentDisplayTitle } from "./subagentDisplay.ts";
import { promptTitle } from "./subagentRuntime.ts";
import type { createThreadFamilyAtoms } from "./threadFamilies.ts";
import { threadFamilyRead } from "./threadFamilies.ts";
import type { createEnvironmentThreadDetailAtoms } from "./threadDetail.ts";
import type { createEnvironmentThreadShellAtoms } from "./threadShell.ts";
import { subagentRequest } from "./threadShell.ts";
import {
  deriveThreadSubagentsOverview,
  hasSettledDelegatedChild,
  type OverviewSubagentStopTarget,
  type ThreadSubagentOverviewRow,
} from "./threadSubagents.ts";

export type EstadoDoBot = "new" | "working" | "waiting" | "done" | "failed" | "stopped";
type MotivoDaEspera = JocaBotsHeld["bots"][number]["reason"];
export interface ParagemDoBot {
  readonly environmentId: EnvironmentId;
  readonly target: OverviewSubagentStopTarget;
}

export interface BotDoChat {
  readonly key: string;
  /** Null for an agent that has no chat of its own to open. */
  readonly ref: ScopedThreadRef | null;
  /** The machine it runs on. */
  readonly environmentId: EnvironmentId;
  /** Set when the bot is on another machine that a task was handed to; names that machine. */
  readonly machineLabel: string | null;
  readonly title: string;
  readonly state: EstadoDoBot;
  /** Why its result has not reached its chat yet; null when nothing is held back. */
  readonly held: MotivoDaEspera | null;
  /** 0 for this chat's own; 1 for a bot of one of those, right after it, and so on. */
  readonly depth: number;
  /** Promoting it opens a copy instead of moving the bot itself. */
  readonly copies: boolean;
  readonly canPromote: boolean;
  /** Whether it can be put away by itself. */
  readonly canArchive: boolean;
  /** It is done, and something it started still runs, such as a dev server. Stopping it ends that. */
  readonly leftRunning: boolean;
  /**
   * Its own turn, what it left running, and those of the bots under it. Empty when there is none.
   */
  readonly stops: ReadonlyArray<ParagemDoBot>;
}

export interface BotsDoChat {
  /** Those that need the person first, then the ones at work, then the newest. */
  readonly bots: ReadonlyArray<BotDoChat>;
  /** Bots of this chat that became ordinary chats. */
  readonly promoted: ReadonlyArray<{ readonly ref: ScopedThreadRef; readonly title: string }>;
}

export const SEM_BOTS: BotsDoChat = { bots: [], promoted: [] };

const COMO_ACABOU: Partial<Record<string, EstadoDoBot>> = {
  completed: "done",
  failed: "failed",
  interrupted: "stopped",
  cancelled: "stopped",
};

const acabou = (state: EstadoDoBot) =>
  state === "done" || state === "failed" || state === "stopped";

/** The stored state of a bot's chat, not the last event seen. */
export function estadoDoBot(shell: OrchestrationV2ThreadShell): EstadoDoBot {
  const tarefas = shell.pendingBackgroundTasks ?? [];
  const pedido = shell.pendingRuntimeRequest;
  if (
    (pedido !== null && pedido.kind !== "auth_refresh") ||
    backgroundWorkNeedsUserAction(tarefas)
  ) {
    return "waiting";
  }
  if (botOcupado(shell)) return "working";
  if (shell.latestRunId === null) return "new";
  return COMO_ACABOU[shell.status] ?? "working";
}

function estadoDoSubagente(row: ThreadSubagentOverviewRow): EstadoDoBot {
  if (row.childShell !== null && subagentRequest(row.childShell) !== null) return "waiting";
  if (isOrchestrationV2WorkActive(row.status)) return "working";
  return COMO_ACABOU[row.status] ?? "done";
}

const ORDEM: Record<EstadoDoBot, number> = {
  waiting: 0,
  working: 1,
  new: 1,
  failed: 2,
  stopped: 2,
  done: 2,
};

const primeiro = (...textos: ReadonlyArray<string | null | undefined>) =>
  textos.map((texto) => texto?.trim() ?? "").find((texto) => texto !== "") ?? "";

type Lancavel = Pick<
  EnvironmentThreadShell,
  "archivedAt" | "bot" | "deletedAt" | "environmentId" | "id"
>;

/** The chat that launched this bot, on whichever machine; null for a chat that is not a bot. */
export const paiDoBot = (shell: Lancavel): ScopedThreadRef | null =>
  shell.bot == null || shell.bot.promotedAt !== null
    ? null
    : {
        environmentId: shell.bot.launcher.environmentId ?? shell.environmentId,
        threadId: shell.bot.launcher.threadId,
      };

/**
 * What to unarchive, in order, for a bot to be back: the archived chats above it, then the bot. One
 * archived along with the chat above it comes back with that chat, and is left out.
 */
export function aDesarquivar<T extends Lancavel>(
  bot: T,
  arquivados: ReadonlyArray<T>,
): ReadonlyArray<T> {
  const cadeia = [bot];
  for (;;) {
    const ref = paiDoBot(cadeia[0]!);
    const pai = arquivados.find(
      (outro) => outro.id === ref?.threadId && outro.environmentId === ref.environmentId,
    );
    if (pai === undefined || cadeia.includes(pai)) break;
    cadeia.unshift(pai);
  }
  const em = (chat: T) => Date.parse(String(chat.archivedAt));
  // The server brings back what was archived with or after a chat, and only on its own machine.
  return cadeia.filter((chat, i) => {
    const acima = cadeia[i - 1];
    return (
      acima === undefined || acima.environmentId !== chat.environmentId || em(chat) < em(acima)
    );
  });
}

/** The bots under a chat, each right after the one that launched it. */
export function botsAbaixo<T extends Lancavel>(
  ref: ScopedThreadRef,
  shells: ReadonlyArray<T>,
  options: { readonly archived?: boolean } = {},
): ReadonlyArray<{ readonly shell: T; readonly depth: number }> {
  const porPai = new Map<string, Array<T>>();
  for (const shell of shells) {
    const pai = paiDoBot(shell);
    if (pai === null || shell.deletedAt !== null) continue;
    if (shell.archivedAt !== null && options.archived !== true) continue;
    const chave = threadKey(pai);
    const irmaos = porPai.get(chave);
    if (irmaos === undefined) porPai.set(chave, [shell]);
    else irmaos.push(shell);
  }
  const lista: Array<{ readonly shell: T; readonly depth: number }> = [];
  const descer = (pai: string, depth: number) => {
    const filhos = porPai.get(pai) ?? [];
    // Each bot once, even if two ever named each other.
    porPai.delete(pai);
    for (const shell of filhos) {
      lista.push({ shell, depth });
      descer(threadKey({ environmentId: shell.environmentId, threadId: shell.id }), depth + 1);
    }
  };
  descer(threadKey(ref), 0);
  return lista;
}

/**
 * The bots nobody would find: their chat is archived, deleted or on a machine this app does not
 * have, so no list shows them. While a machine is still arriving its chats are not missing yet.
 */
export function botsSemPai<T extends Lancavel>(
  shells: ReadonlyArray<T>,
  porChegar: (environmentId: EnvironmentId) => boolean,
): ReadonlyArray<string> {
  const abertos = new Set(
    shells.flatMap((shell) =>
      shell.archivedAt === null && shell.deletedAt === null
        ? [threadKey({ environmentId: shell.environmentId, threadId: shell.id })]
        : [],
    ),
  );
  return shells.flatMap((shell) => {
    const pai = paiDoBot(shell);
    const chave = threadKey({ environmentId: shell.environmentId, threadId: shell.id });
    return pai === null ||
      !abertos.has(chave) ||
      abertos.has(threadKey(pai)) ||
      porChegar(pai.environmentId)
      ? []
      : [chave];
  });
}

/** The bots of `ref`: the chats it launched, here or on other machines, and its subagents. */
export function derivarBotsDoChat(input: {
  readonly ref: ScopedThreadRef;
  readonly shells: ReadonlyArray<EnvironmentThreadShell>;
  /** Top-level subagents, from `deriveThreadSubagentsOverview`. */
  readonly subagents: ReadonlyArray<ThreadSubagentOverviewRow>;
  /** Results this chat's machine is holding back. */
  readonly held?: JocaBotsHeld["bots"];
}): BotsDoChat {
  const { ref } = input;
  type Grupo = { readonly bots: Array<BotDoChat>; readonly em: number };
  /** A bot of this chat and all under it, which stay together. */
  const grupos: Array<Grupo> = [];
  const promoted: Array<BotsDoChat["promoted"][number]> = [];
  const retidos = new Map(
    (input.held ?? []).map(({ environmentId, threadId, reason }) => [
      threadKey({ environmentId: environmentId ?? ref.environmentId, threadId }),
      reason,
    ]),
  );
  const copias = new Map(
    input.subagents.flatMap((row) =>
      row.childThreadId === null ? [] : [[idDaCopiaDoBot(row.childThreadId), row.key] as const],
    ),
  );
  const copiados = new Set<string>();
  for (const shell of input.shells) {
    if (shell.archivedAt !== null || shell.deletedAt !== null) continue;
    const alvo = { environmentId: shell.environmentId, threadId: shell.id };
    const copiado = shell.environmentId === ref.environmentId ? copias.get(shell.id) : undefined;
    if (copiado !== undefined) copiados.add(copiado);
    const { bot } = shell;
    if (
      copiado !== undefined ||
      (bot != null &&
        bot.promotedAt !== null &&
        bot.launcher.threadId === ref.threadId &&
        (bot.launcher.environmentId ?? shell.environmentId) === ref.environmentId)
    ) {
      promoted.push({ ref: alvo, title: shell.title });
    }
  }
  const abaixo = botsAbaixo(ref, input.shells);
  for (const [i, { shell, depth }] of abaixo.entries()) {
    const alvo = { environmentId: shell.environmentId, threadId: shell.id };
    if (depth === 0) grupos.push({ bots: [], em: Date.parse(shell.bot!.launchedAt) });
    const fim = abaixo.findIndex((outro, j) => j > i && outro.depth <= depth);
    grupos.at(-1)!.bots.push({
      key: threadKey(alvo),
      ref: alvo,
      environmentId: shell.environmentId,
      machineLabel: null,
      title: shell.title,
      state: estadoDoBot(shell.source),
      held: retidos.get(threadKey(alvo)) ?? null,
      depth,
      copies: false,
      canPromote: true,
      // In the archive nobody would find what it left running, to stop it.
      canArchive: oQueFicouLigado(shell.source).length === 0,
      leftRunning: !botOcupado(shell.source) && oQueFicouLigado(shell.source).length > 0,
      // From the top down, so the end of one below does not start the one above again.
      stops: abaixo
        .slice(i, fim === -1 ? undefined : fim)
        .filter(
          ({ shell: outro }) =>
            outro.source.activeRunId !== null || oQueFicouLigado(outro.source).length > 0,
        )
        .map(({ shell: outro }) => ({
          environmentId: outro.environmentId,
          target: { kind: "thread", input: { threadId: outro.id } },
        })),
    });
  }
  for (const row of input.subagents) {
    if (copiados.has(row.key)) continue;
    const remoto = row.subagent?.remoteChild;
    const bot: BotDoChat = {
      key: row.key,
      ref:
        row.childThreadId !== null
          ? { environmentId: ref.environmentId, threadId: row.childThreadId }
          : remoto === undefined
            ? null
            : { environmentId: remoto.environmentId, threadId: remoto.threadId },
      environmentId: remoto?.environmentId ?? ref.environmentId,
      machineLabel: remoto?.label ?? null,
      title: formatSubagentDisplayTitle(
        primeiro(
          row.workflowGroup?.workflow.workflowName,
          row.childShell?.title,
          row.subagent?.title,
          row.subagent === null ? null : promptTitle(row.subagent.prompt),
        ),
      ),
      state: estadoDoSubagente(row),
      held: null,
      depth: 0,
      copies: true,
      canPromote: row.childThreadId !== null,
      canArchive: false,
      leftRunning: false,
      stops:
        row.stopTarget === null
          ? []
          : [{ environmentId: ref.environmentId, target: row.stopTarget }],
    };
    grupos.push({ bots: [bot], em: row.sortTimeMs });
  }
  const ordem = ({ bots }: Grupo) => Math.min(...bots.map((bot) => ORDEM[bot.state]));
  grupos.sort(
    (a, b) => ordem(a) - ordem(b) || b.em - a.em || (a.bots[0]!.key < b.bots[0]!.key ? -1 : 1),
  );
  return { bots: grupos.flatMap((grupo) => grupo.bots), promoted };
}

export interface GruposDeBots {
  readonly precisamDeTi: ReadonlyArray<BotDoChat>;
  readonly aTrabalhar: ReadonlyArray<BotDoChat>;
  readonly terminados: ReadonlyArray<BotDoChat>;
}

/**
 * The three groups of the bots panel, each in the order of `bots`. Every bot goes by its own state,
 * so one that waits is never hidden under a parent at work; `depth` counts only from the bots above
 * it in the same group.
 */
export function agruparBots(bots: ReadonlyArray<BotDoChat>): GruposDeBots {
  const grupos = {
    precisamDeTi: [] as Array<BotDoChat>,
    aTrabalhar: [] as Array<BotDoChat>,
    terminados: [] as Array<BotDoChat>,
  };
  const acima: Array<{ readonly depth: number; readonly grupo: keyof GruposDeBots }> = [];
  for (const bot of bots) {
    const grupo =
      bot.state === "waiting" ? "precisamDeTi" : acabou(bot.state) ? "terminados" : "aTrabalhar";
    while (acima.length > 0 && acima.at(-1)!.depth >= bot.depth) acima.pop();
    const depth = acima.filter((outro) => outro.grupo === grupo).length;
    acima.push({ depth: bot.depth, grupo });
    grupos[grupo].push(depth === bot.depth ? bot : { ...bot, depth });
  }
  return grupos;
}

export interface VizinhosDoBot {
  readonly anterior: string | null;
  readonly seguinte: string | null;
  /** From 1; 0 when the bot is not in the list. */
  readonly posicao: number;
  readonly total: number;
}

/** The bots before and after one, by `key`, in an order the screen keeps while it goes through them. */
export function vizinhosDoBot(ordem: ReadonlyArray<string>, id: string): VizinhosDoBot {
  const i = ordem.indexOf(id);
  return {
    anterior: i > 0 ? ordem[i - 1]! : null,
    seguinte: i === -1 ? null : (ordem[i + 1] ?? null),
    posicao: i + 1,
    total: ordem.length,
  };
}

/** How many bots there are, and how many of them wait for the person; null when none does. */
export function contagemDosBots(
  bots: ReadonlyArray<BotDoChat>,
  resolve: M = mSource,
): { readonly total: string; readonly espera: string | null } {
  const waiting = bots.filter((bot) => bot.state === "waiting").length;
  return {
    total: resolve(
      msg`${plural(
        { count: bots.length },
        {
          one: part`${{ count: bots.length }} bot`,
          other: part`${{ count: bots.length }} bots`,
        },
      )}`,
    ),
    espera: waiting === 0 ? null : resolve(msg`${{ count: waiting }} waiting`),
  };
}

/** What a button with room for one thing says; null hides it. */
export function rotuloDosBots({ bots, promoted }: BotsDoChat, resolve: M = mSource): string | null {
  if (bots.length === 0) return promoted.length > 0 ? resolve(msg("Bots")) : null;
  const { total, espera } = contagemDosBots(bots, resolve);
  return espera ?? total;
}

const ESTADOS: Record<EstadoDoBot, string> = {
  new: msg("Not started yet"),
  working: msg("At work"),
  waiting: msg("Needs you"),
  done: msg("Has finished"),
  failed: msg("Failed"),
  stopped: msg("Stopped"),
};

const MOTIVOS: Record<MotivoDaEspera, string> = {
  "quiet-hours": msg("Finished, not handed over yet: quiet hours"),
  "hourly-limit": msg("Finished, not handed over yet: hourly limit reached"),
  "chat-moving": msg("Finished, not handed over yet: its chat is moving"),
};

export const rotuloDoEstado = (
  { state, held, leftRunning }: Pick<BotDoChat, "state" | "held" | "leftRunning">,
  resolve: M = mSource,
): string => {
  if (held !== null && acabou(state)) return resolve(MOTIVOS[held]);
  if (state === "done" && leftRunning) return resolve(msg("Has finished, left something running"));
  return resolve(ESTADOS[state]);
};

const RECUSAS: Record<JocaBotError["reason"], string> = {
  busy: msg("This bot is still working. Wait for it to finish, then try again."),
  "not-found": msg("This bot no longer exists."),
  "not-a-bot": msg("This is already a chat, not a bot."),
  unsupported: msg("This bot has no conversation to open as a chat."),
  unavailable: msg("The bot could not become a chat. Try again."),
  io: msg("The bot could not become a chat. Try again."),
};

const eErroDoBot = Schema.is(JocaBotError);

/** Why a promotion was refused, in the person's words. */
export const recusaDaPromocao = (error: unknown, resolve: M = mSource): string =>
  resolve(RECUSAS[eErroDoBot(error) ? error.reason : "io"]);

/** The bots under some chats on other machines, as their server knows them. */
export const createBotsElsewhereAtom = <R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
) =>
  createEnvironmentRpcQueryAtomFamily(runtime, {
    label: "environment-data:joca:bots-elsewhere",
    tag: WS_METHODS.jocaBotsElsewhere,
  });

/** Each app builds these once, beside its thread atoms. */
export function createJocaBotsAtoms<R, E>(
  runtime: Atom.AtomRuntime<EnvironmentRegistry | R, E>,
  options: {
    readonly shells: Pick<
      ReturnType<typeof createEnvironmentThreadShellAtoms>,
      "quietThreadShellsAtom" | "descendantSubagentsAtom" | "threadShellsAtom"
    >;
    /** Whether a machine's chats are still on their way to this app. */
    readonly arrivingAtom: (environmentId: EnvironmentId) => Atom.Atom<boolean>;
    readonly details: Pick<
      ReturnType<typeof createEnvironmentThreadDetailAtoms>,
      "subagentsSourceAtom"
    >;
    readonly familyAtom: ReturnType<typeof createThreadFamilyAtoms>["familyAtom"];
  },
) {
  const held = createEnvironmentRpcSubscriptionAtomFamily(runtime, {
    label: "environment-data:joca:bots-held",
    tag: WS_METHODS.jocaBotsHeldSubscribe,
  });
  const botsAtomFamily = Atom.family((key: string) => {
    const ref = parseThreadKey(key);
    return Atom.make((get): BotsDoChat => {
      const projection = get(options.details.subagentsSourceAtom(ref));
      // Read only while a finished child could be gone, as the subagents list does.
      const childShellsComplete =
        hasSettledDelegatedChild(projection) &&
        threadFamilyRead(get(options.familyAtom(ref.environmentId, ref.threadId))) === "settled";
      const { rows } = deriveThreadSubagentsOverview({
        currentThreadId: ref.threadId,
        projection,
        shells: get(options.shells.descendantSubagentsAtom(ref)),
        childShellsComplete,
        includeEarlier: false,
      });
      const input = {
        ref,
        shells: get(options.shells.quietThreadShellsAtom),
        subagents: rows.filter((row) => row.depth === 0),
      };
      const lista = derivarBotsDoChat(input);
      // An older server has no answer to give, and a chat without ended bots nothing to ask.
      if (!lista.bots.some((bot) => acabou(bot.state))) return lista;
      const retidos = AsyncResult.getOrElse(
        get(held({ environmentId: ref.environmentId, input: {} })),
        () => null,
      );
      return retidos === null || retidos.bots.length === 0
        ? lista
        : derivarBotsDoChat({ ...input, held: retidos.bots });
    }).pipe(Atom.withEquality(Equal.equals), Atom.withLabel(`joca-bots:${key}`));
  });
  const orphansAtom = Atom.make((get): ReadonlyArray<string> =>
    // Every chat, those a filter hides too: their bots stay hidden with them.
    botsSemPai(get(options.shells.threadShellsAtom), (id) => get(options.arrivingAtom(id))),
  ).pipe(
    Atom.withEquality<ReadonlyArray<string>>(
      (a, b) => a.length === b.length && a.every((key, i) => key === b[i]),
    ),
    Atom.withLabel("joca-bots:without-a-chat"),
  );
  return {
    /** Keys of the bots whose chat is not in this app, which the lists show by themselves. */
    orphansAtom,
    botsAtom: (ref: ScopedThreadRef) => botsAtomFamily(threadKey(ref)),
    promote: createEnvironmentRpcCommand(runtime, {
      label: "environment-data:joca:bot-promote",
      tag: WS_METHODS.jocaBotPromote,
    }),
  };
}
