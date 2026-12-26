import type {
  EnvironmentId,
  JocaBotsElsewhere,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import { botOcupado, oQueFicouLigado } from "@t3tools/shared/jocaBots";
import { mSource, msg, part, plural, type M } from "gt-i18n";

import { threadKey } from "./entities.ts";
import { botsAbaixo } from "./joca-bots.ts";
import type { EnvironmentThreadShell } from "./models.ts";

const ESPERA_MS = 5_000;

/** Null when it takes too long: a machine that is off never answers, and the question cannot wait. */
const comPrazo = <A>(resposta: Promise<A | null>): Promise<A | null> =>
  Promise.race([
    resposta.catch(() => null),
    // oxlint-disable-next-line effecttsgo/global-timers -- asked from a dialog, outside Effect.
    new Promise<null>((resolve) => setTimeout(resolve, ESPERA_MS, null)),
  ]);

const chaveDe = (shell: EnvironmentThreadShell) =>
  threadKey({ environmentId: shell.environmentId, threadId: shell.id });

const botsDe = (
  refs: ReadonlyArray<ScopedThreadRef>,
  shells: ReadonlyArray<EnvironmentThreadShell>,
  archived: boolean,
) => {
  const bots = new Map(
    refs.flatMap((ref) =>
      botsAbaixo(ref, shells, { archived }).map(({ shell }) => [chaveDe(shell), shell] as const),
    ),
  );
  for (const ref of refs) bots.delete(threadKey(ref));
  return [...bots.values()];
};

/** Said when chats go to the archive and some of their bots do not yet; null when all go. */
export function botsThatStay(
  refs: ReadonlyArray<ScopedThreadRef>,
  shells: ReadonlyArray<EnvironmentThreadShell>,
  resolve: M = mSource,
): string | null {
  const count = botsDe(refs, shells, false).filter(
    ({ source }) => botOcupado(source) || oQueFicouLigado(source).length > 0,
  ).length;
  return count === 0
    ? null
    : resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} bot is still working`,
            other: part`${{ count }} bots are still working`,
          },
        )}`,
      );
}

/** Said of work folders whose git state nobody could read. */
export const uncheckedFoldersLine = (count: number, resolve: M = mSource): string =>
  resolve(
    msg`${plural(
      { count },
      {
        one: part`${{ count }} work folder could not be checked: it may have changes not saved in git.`,
        other: part`${{ count }} work folders could not be checked: they may have changes not saved in git.`,
      },
    )}`,
  );

/** What deleting these chats takes with them, a line for each; empty when there is nothing to say. */
export async function deletionTakes(
  input: {
    readonly refs: ReadonlyArray<ScopedThreadRef>;
    readonly shells: ReadonlyArray<EnvironmentThreadShell>;
    /** The archived chats of a machine, read now; null when that failed. */
    readonly readArchive: (
      environmentId: EnvironmentId,
    ) => Promise<ReadonlyArray<EnvironmentThreadShell> | null>;
    /** The bots of these chats on other machines, as their server knows them; null when it cannot say. */
    readonly readElsewhere: (
      environmentId: EnvironmentId,
      threadIds: ReadonlyArray<ThreadId>,
    ) => Promise<JocaBotsElsewhere | null>;
    /** Whether this app has no connection to it. */
    readonly isOffline: (environmentId: EnvironmentId) => boolean;
    /** Whether the folder has changes git does not hold; null when that cannot be told. */
    readonly hasUnsavedWork: (folder: {
      readonly environmentId: EnvironmentId;
      readonly cwd: string;
    }) => Promise<boolean | null>;
  },
  resolve: M = mSource,
): Promise<ReadonlyArray<string>> {
  const maquinas = [...Map.groupBy(input.refs, (ref) => ref.environmentId)];
  const [arquivos, fora] = await Promise.all([
    Promise.all(maquinas.map(([environmentId]) => comPrazo(input.readArchive(environmentId)))),
    Promise.all(
      maquinas.map(([environmentId, refs]) =>
        comPrazo(
          input.readElsewhere(
            environmentId,
            refs.map(({ threadId }) => threadId),
          ),
        ),
      ),
    ),
  ]);
  const shells = [
    ...new Map(
      [...input.shells, ...arquivos.flatMap((arquivo) => arquivo ?? [])].map((shell) => [
        chaveDe(shell),
        shell,
      ]),
    ).values(),
  ];
  const bots = botsDe(input.refs, shells, true);
  // The server is the one that stops them, so what it knows and reaches counts, whatever this app
  // is connected to.
  const alcanca = new Map(
    fora.flatMap((resposta) =>
      (resposta?.machines ?? []).map(({ environmentId, reachable }) => [environmentId, reachable]),
    ),
  );
  const levados = new Map(
    bots.map((bot) => [
      chaveDe(bot),
      { environmentId: bot.environmentId, working: botOcupado(bot.source) },
    ]),
  );
  const pedidos = new Set(input.refs.map(threadKey));
  for (const { environmentId, threadId, working } of fora.flatMap((r) => r?.bots ?? [])) {
    const chave = threadKey({ environmentId, threadId });
    if (pedidos.has(chave)) continue;
    const aVista = levados.get(chave)?.working === true && !input.isOffline(environmentId);
    levados.set(chave, { environmentId, working: working || aVista });
  }
  const linhas: Array<string> = [];
  if (levados.size > 0) {
    linhas.push(
      resolve(
        msg`${plural(
          { count: levados.size },
          {
            one: part`${{ count: levados.size }} bot goes with it.`,
            other: part`${{ count: levados.size }} bots go with it.`,
          },
        )}`,
      ),
    );
  }
  if (arquivos.includes(null)) {
    linhas.push(resolve(msg`The archive could not be read, so more bots may go with it.`));
  }
  const ocupados = [...levados.values()].filter((bot) => bot.working);
  const desligados = ocupados.filter(({ environmentId }) =>
    alcanca.has(environmentId) ? !alcanca.get(environmentId) : input.isOffline(environmentId),
  ).length;
  const working = ocupados.length - desligados;
  if (working > 0) {
    linhas.push(
      resolve(
        msg`${plural(
          { count: working },
          {
            one: part`${{ count: working }} is still working, and stops there.`,
            other: part`${{ count: working }} are still working, and stop there.`,
          },
        )}`,
      ),
    );
  }
  if (desligados > 0) {
    linhas.push(
      resolve(
        msg`${plural(
          { count: desligados },
          {
            one: part`${{ count: desligados }} is on another machine, which is off: it stops when that one is back.`,
            other: part`${{ count: desligados }} are on other machines, which are off: they stop when those are back.`,
          },
        )}`,
      ),
    );
  }
  const vao = new Set([...input.refs.map(threadKey), ...bots.map(chaveDe)]);
  const pastas = new Map<string, { readonly environmentId: EnvironmentId; readonly cwd: string }>();
  for (const shell of shells) {
    if (vao.has(chaveDe(shell)) && shell.worktreePath !== null) {
      const { environmentId, worktreePath: cwd } = shell;
      pastas.set(`${environmentId}:${cwd}`, { environmentId, cwd });
    }
  }
  for (const shell of shells) {
    // Another chat still leads to that folder.
    if (!vao.has(chaveDe(shell))) pastas.delete(`${shell.environmentId}:${shell.worktreePath}`);
  }
  const porGravar = await Promise.all(
    [...pastas.values()].map((pasta) => comPrazo(input.hasUnsavedWork(pasta))),
  );
  const count = porGravar.filter(Boolean).length;
  if (count > 0) {
    linhas.push(
      resolve(
        msg`${plural(
          { count },
          {
            one: part`${{ count }} work folder has changes not saved in git, and no chat will lead to it any more.`,
            other: part`${{ count }} work folders have changes not saved in git, and no chat will lead to them any more.`,
          },
        )}`,
      ),
    );
  }
  const porSaber = porGravar.filter((resposta) => resposta === null).length;
  if (porSaber > 0) linhas.push(uncheckedFoldersLine(porSaber, resolve));
  return linhas;
}
