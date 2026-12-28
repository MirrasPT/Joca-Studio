/**
 * What agents may do on GitHub alone: everything but sending or merging into a main branch,
 * publishing and deleting. Read from the repository as it is, not from what the agent says.
 */
import * as NodeOS from "node:os";

import { JocaGithubError, type ProjectId, type ThreadId } from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import type { AcaoParaODono, PasseDeEnvio } from "../assistente/reg/tipos.ts";
import { travaoDasRegras } from "../assistente/reg/regras/travaoRegisto.ts";
import { comandosDaChamada } from "../comandos/chamada.ts";
import { MOTIVO_SUSPENSO } from "../permissoes/frases.ts";
import { paradoPara } from "../permissoes/politica.ts";
import { barreiraDoGit } from "./barreiraRegisto.ts";
import { curto } from "./pergunta.ts";
import { eDaMaquina, makeSonda } from "./publico.ts";
import { isMain, makeRamos, samePath } from "./ramos.ts";
import { githubRepository, readGit, readRemote } from "./repositorio.ts";
import type { AcaoNumBranch, Envio, RegraDoGithub } from "./regraRegisto.ts";
import { type EnvioLido, type GitAction, HIDDEN, type On } from "./terminal.ts";

const SEM_RESPOSTA = "As regras do JOCA não responderam; tenta mais tarde.";

const MINUTO = 60_000;
/** A command in the background, and one whose request does not name it, have no known end. */
const PASSE_SEM_FIM = 2 * MINUTO;
/** How long a command whose end will be told is given, in case the end is lost. */
const PASSE_NO_MAXIMO = 10 * MINUTO;
/** What Git gives the hook as the version of a branch that is deleted, with either kind of hash. */
const APAGADO = ["0".repeat(40), "0".repeat(64)];
const NADA = /^0+$/u;
const VERSAO_INTEIRA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;
/** Git's own way to connect, or one that only says which key to use and for how long to wait. */
const SSH_SIMPLES =
  /^(?:ssh(?:\s+(?:-i\s+(?:"[^"$`\\]+"|'[^']+'|[\w./~:-]+)|-o\s+(?:BatchMode|ConnectTimeout|ConnectionAttempts|IdentitiesOnly|ServerAlive\w+)=\w+|-o\s+StrictHostKeyChecking=(?:yes|accept-new)))*)?$/u;
/** Of the commands that are running, the ones remembered. */
const MAX_A_CORRER = 2000;
/** An alias that does more than Git's hook sees, or keeps it from running. */
const ALIAS_FORA_DO_GANCHO = /\bgh\b|--no-v|\bhook\.|hookspath|GIT_CONFIG|send-pack/iu;
const ALIAS_MUDA_DE_BRANCH =
  /^!|\b(?:checkout|switch|branch|rebase|stash|worktree|symbolic-ref)\b/u;

const publicar = (descricao: string, versoes: ReadonlyArray<string> = []): AcaoParaODono => ({
  tipo: "publish",
  descricao,
  versoes,
});
const apagar = (descricao: string): AcaoParaODono => ({ tipo: "delete", descricao });

export const makeRegra = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;

  const sonda = yield* makeSonda;
  let passes: ReadonlyArray<
    PasseDeEnvio & {
      readonly threadId: ThreadId;
      readonly chamada: string | undefined;
      readonly ate: number;
    }
  > = [];
  /** The commands let through and not over yet, by the id Claude gives them. */
  const aCorrer = new Map<string, ThreadId>();
  /** The chats that say when a command starts and ends. */
  const dizemOsComandos = new Set<ThreadId>();

  const { protectedBranches, protectedLists, repositoryOf, signInTo } = yield* makeRamos;

  /** For a push, where a list read from no remote says nothing of the place it goes to. */
  const listaDoEnvio = (projectId: ProjectId, folder: string | null) =>
    protectedLists(projectId, folder).pipe(
      Effect.map(({ branches, known, remote }) => ({ branches, known: known && remote })),
    );

  const isBranch = (folder: string, name: string) =>
    readGit(git, folder, ["rev-parse", "--verify", "--quiet", `refs/heads/${name}`]).pipe(
      Effect.map((found) => found !== null),
    );

  /**
   * The branches `folder` may be on when the command gets there. `null` in the list: one that
   * cannot be told. An empty list: there is no repository, and it was only a guess.
   */
  const branchesOf = Effect.fnUntraced(function* (action: {
    readonly folder: string | null;
    readonly on?: ReadonlyArray<On>;
    readonly maybe?: true;
  }) {
    const { folder } = action;
    if (folder === null) return [null];
    const disk = yield* git.readCurrentBranch(folder).pipe(Effect.orElseSucceed(() => null));
    if (action.on === undefined) return disk === null && action.maybe === true ? [] : [disk];
    const root = yield* readGit(git, folder, ["rev-parse", "--show-toplevel"]);
    if (root === null) return action.maybe === true ? [] : [null];
    const found = new Set<string | null>();
    for (const on of action.on) {
      if (on.ifExists !== undefined && !(yield* isBranch(folder, on.ifExists))) continue;
      if ("folder" in on && on.folder !== undefined) {
        const other: string | null =
          on.folder === null
            ? root
            : yield* readGit(git, on.folder, ["rev-parse", "--show-toplevel"]);
        if (other !== null && other !== root) continue;
      }
      switch (on.at) {
        case "disk":
          found.add(disk);
          break;
        case "previous":
          found.add(yield* readGit(git, folder, ["rev-parse", "--abbrev-ref", "@{-1}"]));
          break;
        case "unknown":
          found.add(null);
          break;
        case "alias": {
          const alias = yield* readGit(git, folder, ["config", "--get", `alias.${on.name}`]);
          if (alias !== null && ALIAS_MUDA_DE_BRANCH.test(alias)) found.add(null);
          break;
        }
        case "branch":
          found.add(on.name);
      }
    }
    return [...found];
  });

  /** Every branch on GitHub a push of `branch` may change, when the command does not say. */
  const destinationsOf = Effect.fnUntraced(function* (
    folder: string,
    branch: string,
    everything: boolean,
    /** Where the command itself says it comes from, before the settings know. */
    upstream: string | undefined,
  ) {
    const settings = (
      (yield* readGit(git, folder, [
        "config",
        "--get-regexp",
        "^(push\\.default|remote\\..*\\.(push|mirror)|branch\\..*\\.merge)$",
      ])) ?? ""
    )
      .split("\n")
      .map((line) => /^(\S+) ([\s\S]*)$/u.exec(line.trim()))
      .filter((line) => line !== null)
      .map(([, key, value]) => [key!, value!] as const);
    const how = settings.findLast(([key]) => key === "push.default")?.[1];
    const found = new Set<string | null>([branch]);
    if (/^(?:upstream|tracking)$/u.test(how ?? "") && upstream !== undefined) found.add(upstream);
    const plain = (ref: string) => ref.replace(/^\+/u, "").replace(/^(?:refs\/)?heads\//u, "");
    for (const [key, value] of settings) {
      if (/\.mirror$/u.test(key) && value !== "false") found.add(null);
      if (/^remote\..*\.push$/u.test(key)) {
        const [from = "", to = from] = value.replace(/^\+/u, "").split(":");
        if (!everything && plain(from) !== branch && !from.includes("*") && from !== "HEAD")
          continue;
        if (to === "HEAD" || to === "@") continue;
        if (!to.includes("*")) found.add(plain(to));
        // `refs/heads/*:refs/heads/*` sends every branch under its own name.
        else if (everything || plain(from) !== plain(to)) found.add(null);
      }
      if (/^(?:upstream|tracking)$/u.test(how ?? "") && key === `branch.${branch}.merge`) {
        found.add(plain(value));
      }
    }
    if (everything && how === "matching") found.add(null);
    return [...found];
  });

  /** The commits an action is about, so a «sim» does not cover what is made after it. */
  const versionsOf = Effect.fnUntraced(function* (
    folder: string | null,
    refs: ReadonlyArray<string>,
  ) {
    const found: Array<string> = [];
    for (const ref of folder === null ? [] : refs) {
      const version = yield* readGit(git, folder!, ["rev-parse", "--verify", "--quiet", ref]);
      if (version !== null) found.push(version);
    }
    return found;
  });

  /** The addresses a push goes to, as Git gives them to its hook: every rewrite already made. */
  const destinosDe = Effect.fnUntraced(function* (
    folder: string,
    remote: string | undefined,
    branch: string | null,
  ) {
    let name = remote;
    if (name === undefined) {
      const keys = [
        ...(branch === null ? [] : [`branch.${branch}.pushRemote`]),
        "remote.pushDefault",
        ...(branch === null ? [] : [`branch.${branch}.remote`]),
      ];
      for (const key of keys) {
        name ??= (yield* readGit(git, folder, ["config", "--get", key])) ?? undefined;
      }
      name ??= (yield* readRemote(git, folder))?.name;
      if (name === undefined) return [];
    }
    const urls =
      (yield* readGit(git, folder, ["remote", "get-url", "--push", "--all", name])) ??
      (yield* readGit(git, folder, ["ls-remote", "--get-url", name]));
    return (urls ?? "").split("\n").filter(Boolean);
  });

  /** The places the person chose, on this machine, for normal pushes to go without asking. */
  const deConfianca = settings.getSettings.pipe(
    Effect.map(({ jocaTrustedPushes }) => jocaTrustedPushes),
    Effect.orElseSucceed(() => []),
  );

  /** Whether `versao` only adds to what is there: nothing there is lost or written over. */
  const soAcrescenta = (lugar: string, antes: string, versao: string) =>
    git
      .execute({
        operation: "joca.github.read",
        cwd: lugar,
        // Without what may tell Git, in this folder only, that a commit comes after another.
        args: ["--no-replace-objects", "merge-base", "--is-ancestor", antes, versao],
        env: { GIT_GRAFT_FILE: NodeOS.devNull },
        timeoutMs: 10_000,
      })
      .pipe(
        Effect.as(true),
        Effect.orElseSucceed(() => false),
      );

  /** A normal push to a place of the person's list, at the very address its settings write. */
  const vaiDeConfianca = Effect.fnUntraced(function* (
    { remoto, ssh, url }: Pick<Envio, "remoto" | "ssh" | "url">,
    lugar: string,
    { antes, para, versao }: Envio["refs"][number],
  ) {
    const daLista = (yield* deConfianca).some(
      ({ address, branch }) => address === url && para === `refs/heads/${branch}`,
    );
    if (!daLista || NADA.test(versao) || NADA.test(antes) || !SSH_SIMPLES.test(ssh)) return false;
    if (remoto !== url) {
      const ler = (key: string) =>
        readGit(git, lugar, ["config", "--get-all", `remote.${remoto}.${key}`]);
      if ((yield* ler("url")) !== url || (yield* ler("pushurl")) !== null) return false;
    }
    return yield* soAcrescenta(lugar, antes, versao);
  });

  /** What a «sim» to this push lets through Git's own hook: that, there, and nothing else. */
  const passesDe = Effect.fnUntraced(function* (
    push: EnvioLido,
    ref: string,
    destinos: ReadonlyArray<string>,
    /** null: whatever the command itself makes before it. */
    versoes: ReadonlyArray<string> | null,
  ): Effect.fn.Return<ReadonlyArray<PasseDeEnvio>> {
    // Where the hook does not run a pass would only be left over.
    if (push.away === true) return [];
    if (push.folder === null) {
      const { remote: remoto, source: versao } = push;
      return remoto !== undefined && versao !== undefined && VERSAO_INTEIRA.test(versao)
        ? [{ repositorio: null, remoto, ref, versoes: [versao] }]
        : [];
    }
    if (versoes?.length === 0) return [];
    const repositorio = yield* repositoryOf(push.folder);
    const pasta = samePath(push.folder);
    return repositorio === null
      ? []
      : destinos.map((destino): PasseDeEnvio => ({ repositorio, pasta, destino, ref, versoes }));
  });

  /** The same for a deletion or a tag: `acao` says it, `action` where it goes. */
  const comPasses = Effect.fnUntraced(function* (
    acao: AcaoParaODono,
    { ref, push }: Extract<GitAction, { type: "delete" | "publish" }>,
  ) {
    if (ref === undefined || push === undefined || push.folder === null) return acao;
    const destinos = yield* destinosDe(push.folder, push.remote, null);
    const versoes =
      acao.tipo === "delete"
        ? APAGADO
        : push.settled !== true
          ? null
          : ref === "refs/tags/*"
            ? (
                (yield* readGit(git, push.folder, [
                  "for-each-ref",
                  "--format=%(objectname)",
                  "refs/tags",
                ])) ?? ""
              )
                .split("\n")
                .filter(Boolean)
            : yield* versionsOf(push.folder, [push.source ?? ref]);
    return {
      ...acao,
      versoes: [...(versoes ?? []), ...destinos],
      passes: yield* passesDe(push, ref, destinos, versoes),
    } satisfies AcaoParaODono;
  });
  /** Where a push to `remote` goes, as the settings write it: `insteadOf` would hide GitHub. */
  const urlOf = Effect.fnUntraced(function* (folder: string, remote: string | undefined) {
    const name = remote ?? (yield* readRemote(git, folder))?.name;
    if (name === undefined) return null;
    for (const key of ["pushurl", "url"]) {
      const url = yield* readGit(git, folder, ["config", "--get", `remote.${name}.${key}`]);
      if (url !== null) return url;
    }
    return /[\\/:]/u.test(name) ? name : null;
  });
  /**
   * Whether a push stays in this machine's temporary folder, as a project's own tests do. Git's
   * hook looks again at where it really goes; without it, only the settings as they are count.
   */
  const soNestaMaquina = Effect.fnUntraced(function* (push: EnvioLido, vigiado: boolean) {
    const { folder, remote } = push;
    const visto = vigiado && push.away !== true;
    if (folder === null || (!visto && push.settled !== true)) return false;
    // A repository this very command makes: its remotes are not there yet to be read.
    if (visto && eDaMaquina(folder, folder) && (yield* repositoryOf(folder)) === null) return true;
    const url = yield* urlOf(folder, remote);
    const destinos = yield* destinosDe(folder, remote, null);
    return (
      url !== null &&
      destinos.length > 0 &&
      [url, ...destinos].every((endereco) => eDaMaquina(endereco, folder))
    );
  });
  const shown = (versions: ReadonlyArray<string>) =>
    versions.length === 0 ? "" : ` (versão ${versions[0]!.slice(0, 7)})`;

  /** Where this machine has `repo`: the chat's folder, or the one of a project. */
  const folderOf = Effect.fnUntraced(function* (
    repo: string,
    worktree: string | null,
    projectId: ProjectId,
  ) {
    const shells = (yield* projects.listShells()).toSorted(
      (a, b) => Number(b.id === projectId) - Number(a.id === projectId),
    );
    const folders = [
      ...(worktree === null ? [] : [worktree]),
      ...shells.map(({ workspaceRoot }) => workspaceRoot),
    ];
    for (const folder of folders) {
      const here = (yield* readRemote(git, folder))?.repository;
      if (here?.toLowerCase() === repo.toLowerCase()) return folder;
    }
    return null;
  });

  /** Whether every address this push goes to is in the person's list, with that branch. */
  const parecemDeConfianca = Effect.fnUntraced(function* (push: EnvioLido, branch: string) {
    const lista = (yield* deConfianca).filter((um) => um.branch === branch);
    if (lista.length === 0 || push.folder === null) return false;
    const destinos = yield* destinosDe(push.folder, push.remote, branch);
    return (
      destinos.length > 0 &&
      destinos.every((endereco) => lista.some(({ address }) => address === endereco))
    );
  });

  const avaliarUma = Effect.fnUntraced(function* (
    action: GitAction,
    projectId: ProjectId,
    vigiado: boolean,
    worktree: string | null,
  ) {
    const push = action.type === "push" ? action : "push" in action ? action.push : undefined;
    if (push !== undefined && (yield* soNestaMaquina(push, vigiado))) return null;
    switch (action.type) {
      case "delete":
        return yield* comPasses(apagar(`Apagar «${action.what}» no GitHub ou no Git`), action);
      case "publish":
        return yield* comPasses(publicar(`Publicar «${action.what}»`), action);
      case "merge-pull-request":
        return publicar("Juntar um pull request");
      case "write": {
        const { repo, branch } = action;
        if (repo === null || branch === null) {
          return publicar(`Escrever no GitHub sem dizer em que branch: ${action.what}`);
        }
        const folder = yield* folderOf(repo, worktree, projectId);
        // Not on this machine: nothing here says which is its main branch.
        const { branches, known } = yield* listaDoEnvio(projectId, folder);
        if (isMain(branches, branch)) {
          return publicar(`Escrever no branch principal «${branch}» de «${repo}»`);
        }
        if (!known) {
          return publicar(
            `Escrever em «${branch}» de «${repo}», sem se saber qual é o branch principal`,
          );
        }
        return (yield* sonda.publico(`https://github.com/${repo}`)) === false
          ? null
          : publicar(`Escrever em «${branch}» de «${repo}», um repositório público`);
      }
      case "unseen":
        // Git's own hook sees which branch it is, and asks about that one.
        if (vigiado) return null;
        return publicar("Enviar para o GitHub sem se ver para que branch");
      case "unclear":
        return publicar("Mexer no GitHub sem dizer ao certo em que branch");
      case "talk": {
        const folder =
          action.tool === true
            ? (worktree ??
              (yield* projects.listShells()).find((shell) => shell.id === projectId)
                ?.workspaceRoot ??
              null)
            : action.folder;
        const remote = folder === null ? null : yield* readRemote(git, folder);
        const repo = action.repo ?? remote?.repository ?? null;
        // A project whose issues live in another place.
        if (repo === null && action.tool === true) return null;
        return repo !== null && (yield* sonda.escreve(repo))
          ? null
          : publicar(`Escrever em «${repo ?? "um repositório que não consegui ver"}» no GitHub`);
      }
      case "alias": {
        if (action.folder === null) return null;
        const alias = yield* readGit(git, action.folder, [
          "config",
          "--get",
          `alias.${action.name}`,
        ]);
        if (alias === null || (vigiado && !ALIAS_FORA_DO_GANCHO.test(alias))) return null;
        return HIDDEN.test(`git ${alias}`) || /^!|\bmerge\b/u.test(alias)
          ? publicar(`Mexer no Git pelo atalho «${action.name}» (${alias})`)
          : null;
      }
      case "merge": {
        // Local: sending it is what asks when the main branch is not known.
        const { branches: main } = yield* protectedLists(projectId, action.folder);
        const remote = action.folder === null ? null : yield* readRemote(git, action.folder);
        for (const branch of yield* branchesOf(action)) {
          if (branch === null) return publicar("Juntar branches numa pasta desconhecida");
          const brings = (source: string) =>
            source === "@{u}" || source === "@{upstream}" || source === `${remote?.name}/${branch}`;
          if (isMain(main, branch) && !action.sources.every(brings)) {
            return publicar(
              `Juntar «${action.sources.join(", ")}» ao branch principal «${branch}»`,
              yield* versionsOf(action.folder, [...action.sources, branch]),
            );
          }
        }
        return null;
      }
      case "push": {
        const { branches: main, known } = yield* listaDoEnvio(projectId, action.folder);
        /** Each branch it may change there, and what it sends to it. */
        const targets: Array<{ readonly to: string | null; readonly from: string }> = [];
        for (const branch of action.branch === "current"
          ? yield* branchesOf(action)
          : [action.branch]) {
          const from = action.source ?? branch ?? "HEAD";
          if (branch === null || action.implicit !== true || action.folder === null) {
            targets.push({ to: branch, from });
          } else {
            const made = action.on?.find((on) => on.at === "branch" && on.name === branch);
            targets.push(
              ...(yield* destinationsOf(
                action.folder,
                branch,
                action.branch === "current",
                made?.at === "branch" ? made.upstream : undefined,
              )).map((to) => ({ to, from })),
            );
          }
        }
        const asking = Effect.fnUntraced(function* (
          descricao: (onde: string) => string,
          ref: string,
          from: string,
        ) {
          const sent = yield* versionsOf(action.folder, [from]);
          const destinos =
            action.folder === null
              ? []
              : yield* destinosDe(
                  action.folder,
                  action.remote,
                  action.branch === "current" ? from : null,
                );
          const [destino] = destinos;
          const onde = destino === undefined ? "" : (githubRepository(destino) ?? destino);
          // What runs before the push may still make another version: none is named then.
          const qual = action.settled === true ? shown(sent) : " (a versão que sair dos testes)";
          return {
            ...publicar(
              `${descricao(onde === "" ? "" : ` de «${onde}»`)}${qual}`,
              // The «sim» is also for where it goes: `origin` may be another place later.
              [...sent, ...(yield* versionsOf(action.folder, ["HEAD"])), ...destinos],
            ),
            ...(destinos.length === 0
              ? {}
              : { envios: destinos.map((endereco) => `${endereco} ${ref}`) }),
            passes: yield* passesDe(action, ref, destinos, action.settled === true ? sent : null),
          };
        });
        const seen = vigiado && action.away !== true;
        for (const { to: target, from } of targets) {
          if (target === null) {
            if (seen) continue;
            return publicar("Enviar para o GitHub sem se saber ao certo para que branch");
          }
          // Git's own hook looks at what really goes there, and asks unless it only adds to it.
          if (seen && action.folder !== null && (yield* parecemDeConfianca(action, target))) {
            continue;
          }
          if (isMain(main, target)) {
            return yield* asking(
              (onde) => `Enviar para o branch principal «${target}»${onde}`,
              `refs/heads/${target}`,
              from,
            );
          }
          const isTag =
            action.folder !== null &&
            !(yield* isBranch(action.folder, target)) &&
            // A version's name, or a tag there already is.
            (/^v?\d+\.\d+/u.test(target) ||
              (yield* readGit(git, action.folder, [
                "rev-parse",
                "--verify",
                "--quiet",
                `refs/tags/${target}`,
              ])) !== null);
          if (isTag) {
            return yield* asking(
              (onde) => `Publicar «${target}»${onde.replace(/^ de/u, " em")}`,
              `refs/tags/${target}`,
              from,
            );
          }
          if (!known) {
            // The hook knows the folder, and asks there when the main branch cannot be told.
            if (seen && action.folder === null) continue;
            return yield* asking(
              (onde) => `Enviar para «${target}»${onde}, sem se saber qual é o branch principal`,
              `refs/heads/${target}`,
              from,
            );
          }
        }
        // Sending anything to a repository everyone reads is publishing it.
        const url = action.folder === null ? null : yield* urlOf(action.folder, action.remote);
        if (url !== null && (yield* sonda.publico(url)) !== false) {
          const { to, from } = targets.find((one) => one.to !== null) ?? { to: null, from: "HEAD" };
          return yield* asking(
            (onde) =>
              `Enviar «${to ?? "HEAD"}» para um repositório público${onde.replace(/^ de/u, ":")}`,
            `refs/heads/${to ?? "HEAD"}`,
            from,
          );
        }
        return null;
      }
    }
  });

  const avaliar: RegraDoGithub["avaliar"] = Effect.fn("JocaGithub.avaliar")(
    function* (pedido, acoes) {
      const thread = yield* threads.getThreadShell(pedido.threadId);
      if (thread === null) return yield* new JocaGithubError({ detail: "Missing thread." });
      const asks: Array<AcaoParaODono> = [];
      for (const acao of acoes) {
        const vigiado = yield* barreiraDoGit()?.vigia(pedido.threadId) ?? Effect.succeed(false);
        const ask = yield* avaliarUma(acao, thread.projectId, vigiado, thread.worktreePath);
        if (ask !== null) asks.push(ask);
      }
      if (asks.length === 0) return null;
      const [comando] = comandosDaChamada({ ...pedido, superficie: "claude" });
      const versoes = [...new Set(asks.flatMap((ask) => ask.versoes ?? []))];
      return {
        tipo: asks.some((ask) => ask.tipo === "delete") ? "delete" : "publish",
        descricao: `${[...new Set(asks.map((ask) => ask.descricao))].join("; ")} (${comando?.texto ?? pedido.ferramenta})`,
        ...(versoes.length === 0 ? {} : { versoes }),
        passes: asks.flatMap((ask) => ask.passes ?? []),
        // With anything else in it, it is not only a newer version of the same push.
        ...(asks.every(({ envios }) => envios !== undefined)
          ? { envios: asks.flatMap(({ envios }) => envios!) }
          : {}),
      } satisfies AcaoParaODono;
    },
    Effect.mapError(
      (cause) =>
        new JocaGithubError({ detail: `The repository could not be read: ${cause.message}` }),
    ),
  );

  const perguntar = Effect.fn("JocaGithub.perguntar")(function* (
    acao: Pick<AcaoNumBranch, "threadId" | "tool" | "args"> & { readonly deFundo?: boolean },
    ask: AcaoParaODono,
  ) {
    const travao = travaoDasRegras();
    if (travao === undefined) return SEM_RESPOSTA;
    const veredito = yield* Effect.promise(() =>
      travao.pedirAoDono(
        {
          threadId: acao.threadId,
          superficie: "t3",
          ferramenta: acao.tool,
          argumentos: acao.args,
          ...(acao.deFundo === true ? { deFundo: true } : {}),
        },
        {
          tipo: ask.tipo,
          descricao: ask.descricao,
          ...(ask.envios === undefined ? {} : { envios: ask.envios }),
        },
      ),
    );
    return veredito._tag === "Permitir" ? null : veredito.motivo;
  });

  /** Whether what `folder` sends is read by everyone; in doubt it is. */
  const ePublico = Effect.fnUntraced(function* (folder: string) {
    const url = yield* urlOf(folder, undefined);
    return url !== null && (yield* sonda.publico(url)) !== false;
  });

  const recusa: RegraDoGithub["recusa"] = Effect.fn("JocaGithub.recusa")(
    function* (acao) {
      const branch =
        acao.branch === undefined ? yield* git.readCurrentBranch(acao.folder) : acao.branch;
      if (branch !== null) {
        const { branches, known } = yield* listaDoEnvio(acao.projectId, acao.folder);
        if (known && !isMain(branches, branch) && !(yield* ePublico(acao.folder))) return null;
      }
      return yield* perguntar(acao, { tipo: "publish", descricao: acao.what });
    },
    (effect, acao) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("The GitHub rule failed; refusing the call", {
            tool: acao.tool,
            cause,
          }).pipe(Effect.as(SEM_RESPOSTA)),
        ),
      ),
  );

  const deixarPassar: RegraDoGithub["deixarPassar"] = Effect.fn("JocaGithub.deixarPassar")(
    function* ({ threadId, chamada }, novos = []) {
      const agora = yield* Clock.currentTimeMillis;
      const ate = agora + (chamada === undefined ? PASSE_SEM_FIM : PASSE_NO_MAXIMO);
      passes = [
        ...passes.filter((um) => um.ate > agora),
        ...novos.map((passe) => ({ ...passe, threadId, chamada, ate })),
      ];
    },
  );

  const comandoComecou: RegraDoGithub["comandoComecou"] = (threadId, chamada) =>
    Effect.sync(() => {
      dizemOsComandos.add(threadId);
      aCorrer.set(chamada, threadId);
      if (aCorrer.size > MAX_A_CORRER) aCorrer.delete(aCorrer.keys().next().value!);
    });

  const comandoAcabou: RegraDoGithub["comandoAcabou"] = Effect.fn("JocaGithub.comandoAcabou")(
    function* (threadId, chamada, continua) {
      if (chamada !== undefined && !continua) aCorrer.delete(chamada);
      const ate = (yield* Clock.currentTimeMillis) + PASSE_SEM_FIM;
      passes = passes.flatMap((um) =>
        um.threadId !== threadId || um.chamada !== chamada
          ? [um]
          : continua
            ? [{ ...um, chamada: undefined, ate: Math.min(um.ate, ate) }]
            : [],
      );
    },
  );

  const parado = (threadId: ThreadId) => paradoPara()?.(threadId) ?? Effect.succeed(false);

  const esquecerPassesParados = Effect.gen(function* () {
    const fora = new Set<ThreadId>();
    for (const threadId of new Set(passes.map((um) => um.threadId))) {
      if (yield* parado(threadId)) fora.add(threadId);
    }
    passes = passes.filter((um) => !fora.has(um.threadId));
  }).pipe(
    // Who they were for cannot be told: none of them stays.
    Effect.catchCause((cause) =>
      Effect.logWarning("Could not tell which pushes were stopped", { cause }).pipe(
        Effect.andThen(Effect.sync(() => void (passes = []))),
      ),
    ),
  );

  const avaliarEnvio: RegraDoGithub["avaliarEnvio"] = Effect.fn("JocaGithub.avaliarEnvio")(
    function* ({ threadId, pasta, onde: donde, dir, remoto, url, ssh, gancho, refs }) {
      const thread = yield* threads.getThreadShell(threadId);
      if (thread === null) return SEM_RESPOSTA;
      // A script already running is stopped here, whatever was allowed before.
      if (yield* parado(threadId)) return MOTIVO_SUSPENSO;
      const origem = samePath(donde);
      // A script may work in one folder and keep its repository in another (`GIT_DIR`).
      const lugar = dir === "" ? pasta : dir;
      const escrito = (yield* urlOf(lugar, remoto === "" ? undefined : remoto)) ?? url;
      // A project's own tests push to repositories they make in the temporary folder.
      if (eDaMaquina(escrito, pasta) && eDaMaquina(url, pasta)) return null;
      const { branches, known } = yield* listaDoEnvio(thread.projectId, lugar);
      // Both: a rewrite in the settings may turn a private address into a public one.
      const publico =
        (yield* sonda.publico(escrito)) !== false || (yield* sonda.publico(url)) !== false;
      const agora = yield* Clock.currentTimeMillis;
      const repositorio = yield* repositoryOf(lugar);
      // Nothing the chat is doing now sent this, so there is nobody there to tell the answer to.
      const deFundo =
        gancho ||
        (dizemOsComandos.has(threadId)
          ? ![...aCorrer.values()].includes(threadId)
          : thread.activeRunId === null);
      const faltam: Array<AcaoParaODono> = [];
      const usados = new Set<(typeof passes)[number]>();
      for (const ref of refs) {
        const { para, versao } = ref;
        const nome = para.replace(/^refs\/(?:heads|tags)\//u, "");
        const apaga = NADA.test(versao);
        const tag = para.startsWith("refs/tags/");
        const ramo = para.startsWith("refs/heads/");
        if (ramo && !apaga && known && !isMain(branches, nome) && !publico) continue;
        if (!publico && (yield* vaiDeConfianca({ remoto, ssh, url }, lugar, ref))) continue;
        const passe = passes.find(
          (um) =>
            um.threadId === threadId &&
            um.ate > agora &&
            (um.repositorio === null
              ? // The card could not say where it goes, so it does not cover a public place.
                um.remoto === remoto && !publico && !gancho
              : um.repositorio === repositorio && um.pasta === origem && um.destino === url) &&
            ((um.ref === "refs/tags/*" && tag) || (um.ref === para && !usados.has(um))) &&
            (um.versoes === null ? !apaga : um.versoes.includes(versao)),
        );
        if (passe !== undefined) {
          usados.add(passe);
          continue;
        }
        const casa = `«${githubRepository(url) ?? url}»`;
        const onde = shown([versao]);
        faltam.push(
          apaga
            ? apagar(`Apagar «${nome}» no GitHub em ${casa}`)
            : publicar(
                tag
                  ? `Publicar «${nome}» em ${casa}${onde}`
                  : isMain(branches, nome)
                    ? `Enviar para o branch principal «${nome}» de ${casa}${onde}`
                    : publico
                      ? `Enviar «${nome}» para um repositório público: ${casa}${onde}`
                      : `Enviar para «${nome}» de ${casa}, sem se saber qual é o branch principal${onde}`,
              ),
        );
      }
      const motivo =
        faltam.length === 0
          ? null
          : yield* perguntar(
              {
                threadId,
                tool: "git push",
                deFundo,
                // The approval is for this repository, these branches and these commits.
                args: {
                  repositorio: escrito,
                  destino: url,
                  refs: refs.map(({ para, versao }) => `${versao}:${para}`).toSorted(),
                },
              },
              {
                tipo: faltam.some(({ tipo }) => tipo === "delete") ? "delete" : "publish",
                descricao: [
                  faltam.map(({ descricao }) => descricao).join("; "),
                  ...(deFundo
                    ? [
                        `Pedido por um programa em segundo plano, não pelo chat, na pasta «${curto(pasta, 90)}». O «sim» serve para a próxima tentativa dele.`,
                      ]
                    : []),
                ].join(". "),
                envios: refs.map(({ para }) => `${url} ${para}`),
              },
            );
      if (motivo === null) passes = passes.filter((um) => !usados.has(um));
      return motivo;
    },
    (effect, envio) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("The GitHub rule failed; refusing the push", {
            threadId: envio.threadId,
            cause,
          }).pipe(Effect.as(SEM_RESPOSTA)),
        ),
      ),
  );

  return {
    avaliar,
    recusa,
    perguntar,
    protectedBranches,
    protectedLists,
    signInTo,
    deixarPassar,
    comandoComecou,
    comandoAcabou,
    publico: sonda.publico,
    esquecerPassesParados,
    avaliarEnvio,
  };
});
