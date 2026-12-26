/**
 * The last word before anything leaves for a repository: where it goes, what goes, and whether the
 * owner has to say yes. What is checked here is what is sent.
 */
import { JocaGithubError, type ProjectId, type ThreadId } from "@t3tools/contracts";
import { normalizeGitRemoteUrl } from "@t3tools/shared/git";
import * as Cache from "effect/Cache";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import * as SourceControlProviderRegistry from "../../sourceControl/SourceControlProviderRegistry.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import { GithubCredentialStore } from "./conta.ts";
import { JOCA_T3_ORIGINAL_WRITE_REFUSAL, jocaIsT3Original } from "../t3Original.ts";
import type { Pedidos } from "./pedidos.ts";
import { curto, pergunta } from "./pergunta.ts";
import { isMain } from "./ramos.ts";
import type { makeRegra } from "./regra.ts";
import type { EnvioDoPullRequest, PinoDoEnvio } from "./regraRegisto.ts";
import {
  type Destination,
  readGit,
  readRemote,
  readsFrom,
  versionThere,
  writable,
} from "./repositorio.ts";

const refuse = (detail: string) => new JocaGithubError({ detail });
const decodeRepository = Schema.decodeUnknownEffect(Schema.Struct({ private: Schema.Boolean }));

const DISCONNECTED =
  "GitHub is disconnected in Joca Studio, so agents do not send from here. The person can connect it again in Settings.";

const GITHUB = "github.com/";
/** `owner/name` of an address on github.com, else null. */
const onGithub = (address: string) =>
  address.startsWith(GITHUB) ? address.slice(GITHUB.length) : null;

export const makeEnvio = Effect.fnUntraced(function* (
  regra: Effect.Success<typeof makeRegra>,
  pedidos: Pedidos,
) {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const store = yield* GithubCredentialStore;
  const providers = yield* SourceControlProviderRegistry.SourceControlProviderRegistry;
  const http = yield* HttpClient.HttpClient;

  // Asked with no account, so the answer is what a stranger sees.
  const visibility = yield* Cache.makeWith(
    (repository: string) =>
      http
        .execute(
          HttpClientRequest.get(`https://api.github.com/repos/${repository}`).pipe(
            HttpClientRequest.setHeader("accept", "application/vnd.github+json"),
            HttpClientRequest.setHeader("user-agent", "git-client"),
          ),
        )
        .pipe(
          Effect.flatMap((response) =>
            response.status === 404
              ? Effect.succeed("private" as const)
              : response.status === 200
                ? response.json.pipe(
                    Effect.flatMap(decodeRepository),
                    Effect.map((found) =>
                      found.private ? ("private" as const) : ("public" as const),
                    ),
                  )
                : Effect.succeed("unknown" as const),
          ),
          Effect.timeout("10 seconds"),
          Effect.orElseSucceed(() => "unknown" as const),
          Effect.scoped,
        ),
    {
      capacity: 200,
      timeToLive: (exit) =>
        Exit.isSuccess(exit) && exit.value !== "unknown" ? "10 minutes" : "5 seconds",
    },
  );

  const visibilityOf = (repository: string | null) =>
    repository === null
      ? Effect.succeed("unknown" as const)
      : Cache.get(visibility, repository.toLowerCase());

  /** Where a pull request from this folder opens, `host/owner/name`; null when nobody can say. */
  const opensIn = (folder: string) =>
    providers.resolve({ cwd: folder }).pipe(
      Effect.flatMap(
        (provider) => provider.changeRequestRepository?.({ cwd: folder }) ?? Effect.succeed(null),
      ),
      Effect.orElseSucceed(() => null),
    );

  /** Every repository on GitHub this folder knows, `github.com/owner/name`. */
  const onGithubHere = Effect.fnUntraced(function* (folder: string) {
    const names = ((yield* readGit(git, folder, ["remote"])) ?? "").split(/\r?\n/u).filter(Boolean);
    const remotes = yield* Effect.forEach(names, (name) => readRemote(git, folder, name));
    return remotes
      .flatMap((remote) => (remote === null ? [] : [...remote.fetch, ...remote.push]))
      .map(normalizeGitRemoteUrl)
      .filter((address) => /^github\.com\/[^/]+\/[^/]+$/u.test(address));
  });

  /**
   * Why commits sent to a branch may go further on their own: a pull request set to join itself, in
   * any repository this folder knows. `unread` when one of them did not say.
   */
  const joinsItself = Effect.fn("JocaGithub.joinsItself")(function* (
    folder: string,
    repository: string,
    branch: string,
  ) {
    const elsewhere = yield* opensIn(folder);
    const places = new Set(
      [
        `${GITHUB}${repository}`,
        ...(elsewhere === null ? [] : [elsewhere]),
        ...(yield* onGithubHere(folder)),
      ].map((place) => place.toLowerCase()),
    );
    const provider = yield* providers
      .resolve({ cwd: folder })
      .pipe(Effect.orElseSucceed(() => null));
    const answers = yield* Effect.forEach(
      places,
      (at) =>
        provider?.autoMergingChangeRequests === undefined
          ? Effect.succeed(null)
          : provider
              .autoMergingChangeRequests({
                cwd: folder,
                repository: at,
                headOwner: repository.split("/")[0]!,
                headBranch: branch,
              })
              .pipe(
                Effect.map((found) => found.map((one) => ({ ...one, at }))),
                Effect.orElseSucceed(() => null),
              ),
      { concurrency: 4 },
    );
    return {
      unread: answers.includes(null),
      reasons: answers
        .flatMap((found) => found ?? [])
        .map(
          ({ at, baseRefName, number }) =>
            `o pull request #${number}${at === `${GITHUB}${repository}`.toLowerCase() ? "" : ` de ${curto(onGithub(at) ?? at, 80)}`} está para se juntar sozinho: estes commits entram sozinhos em «${curto(baseRefName)}»`,
        ),
    };
  });

  /** Git's own record of the branch being made, after this chat began. */
  const madeInThisChat = Effect.fnUntraced(function* (
    threadId: ThreadId,
    folder: string,
    branch: string,
  ) {
    const thread = yield* threads.getThreadShell(threadId);
    if (thread === null) return false;
    const record = yield* readGit(git, folder, [
      "reflog",
      "show",
      "--date=unix",
      "--format=%gd%x09%gs",
      `refs/heads/${branch}`,
      "--",
    ]);
    const first = (record ?? "").split(/\r?\n/u).at(-1) ?? "";
    const made = /@\{(\d+)\}\tbranch: Created from/u.exec(first)?.[1];
    return (
      made !== undefined &&
      Number(made) >= Math.floor(DateTime.toEpochMillis(thread.createdAt) / 1000)
    );
  });

  const canSend = Effect.fn("JocaGithub.canSend")(function* (destination: Destination) {
    if (yield* store.disconnected) return yield* refuse(DISCONNECTED);
    yield* writable(destination);
  });

  /**
   * What the owner has to know before these versions go to a branch; no reasons, they may just go.
   * `agreed` is to run once the owner says yes: it keeps the reason that is only asked once.
   */
  const reasonsToAsk = Effect.fn("JocaGithub.reasonsToAsk")(function* (input: {
    readonly threadId: ThreadId | null;
    readonly projectId: ProjectId;
    readonly folder: string;
    readonly destination: Destination;
    /** Null for a tag, which always asks on its own. */
    readonly branch: string | null;
  }) {
    const { destination, folder, branch } = input;
    const reasons: Array<string> = [];
    let isNew = false;
    let agreed: Effect.Effect<void> = Effect.void;
    if (branch !== null) {
      const { branches, known } = yield* regra.protectedLists(input.projectId, folder);
      // No answer is not «it is not there»: a branch may only be taken for a new one when it is.
      isNew = yield* versionThere(
        git,
        folder,
        yield* regra.signInTo(destination),
        readsFrom(destination),
        `refs/heads/${branch}`,
      ).pipe(
        Effect.map((version) => version === null),
        Effect.orElseSucceed(() => false),
      );
      if (isMain(branches, branch)) reasons.push(`«${curto(branch)}» é um branch principal`);
      else if (
        !known &&
        !(
          input.threadId !== null &&
          (isNew || (yield* pedidos.lastSent(destination.key, branch))?.created === true) &&
          (yield* madeInThisChat(input.threadId, folder, branch))
        )
      ) {
        reasons.push("não se sabe qual é o branch principal deste repositório");
      }
      if (!isNew && destination.repository !== null) {
        const { threadId } = input;
        const joins = yield* joinsItself(folder, destination.repository, branch);
        reasons.push(...joins.reasons);
        if (
          joins.unread &&
          !(threadId !== null && (yield* pedidos.agreedUnread(threadId, destination.key, branch)))
        ) {
          reasons.push(
            "não se sabe se o que enviares para este branch entra sozinho no branch principal, porque não se conseguiram ler os pull requests (ligar a conta do GitHub nas Definições resolve; depois de um «sim», isto não se volta a perguntar para este branch neste chat)",
          );
          if (threadId !== null) {
            agreed = pedidos.keepAgreedUnread(threadId, destination.key, branch);
          }
        }
      }
    }
    if (destination.addresses.length > 0) {
      reasons.push(
        `os endereços não são todos o mesmo: ${destination.addresses.map((address) => curto(address, 80)).join(", ")}`,
      );
    }
    const seen = yield* visibilityOf(destination.repository);
    if (seen === "public")
      reasons.push("o repositório é público: qualquer pessoa vê o que enviares");
    if (seen === "unknown") reasons.push("não se sabe se o repositório é público");
    return { reasons, isNew, agreed };
  });

  /** What the owner has to know about where a pull request opens, when its branch goes elsewhere. */
  const reasonsToOpen = Effect.fn("JocaGithub.reasonsToOpen")(function* (
    repository: string | null,
    destination: Destination,
  ) {
    if (repository === null) return ["não se sabe em que repositório abre o pull request"];
    if (repository.toLowerCase() === destination.key.toLowerCase()) return [];
    const name = curto(onGithub(repository) ?? repository, 80);
    const seen = yield* visibilityOf(onGithub(repository));
    return [
      `o pull request abre noutro repositório, ${name}${seen === "public" ? ", que é público: qualquer pessoa vê" : seen === "unknown" ? ", que não se sabe se é público" : ""}`,
    ];
  });

  /** Checks the push a pull request makes, asks when it must, and pins it to what was checked. */
  const autorizarPullRequest = Effect.fn("JocaGithub.autorizarPullRequest")(
    function* (envio: EnvioDoPullRequest) {
      const { folder } = envio;
      const here = yield* git.readCurrentBranch(folder);
      const branch = envio.head ?? here;
      if (branch === null) return { recusa: "This folder is on no branch." };
      const commit = yield* readGit(git, folder, [
        "rev-parse",
        "--verify",
        "--quiet",
        `refs/heads/${branch}`,
      ]);
      if (commit === null) return { recusa: `${branch} does not exist in this folder.` };
      const upstream = yield* readGit(git, folder, [
        "for-each-ref",
        "--format=%(upstream)%(upstream:track)",
        `refs/heads/${branch}`,
      ]);
      const target = yield* git.resolvePushTarget(folder, {
        branch,
        hasUpstream: upstream !== null && upstream !== "" && !upstream.endsWith("[gone]"),
      });
      const destination =
        target === null ? null : yield* readRemote(git, folder, target.remoteName);
      if (target === null || destination === null) {
        return { recusa: "Git does not say where this branch goes. Set its remote first." };
      }
      yield* canSend(destination);
      const to = envio.private ? branch : target.branchName;
      const repositorio = yield* opensIn(folder);
      if (repositorio !== null && jocaIsT3Original(repositorio)) {
        return { recusa: JOCA_T3_ORIGINAL_WRITE_REFUSAL };
      }
      const {
        agreed,
        isNew,
        reasons: toSend,
      } = yield* reasonsToAsk({
        threadId: envio.threadId,
        projectId: envio.projectId,
        folder,
        // A private pull request goes to a private copy, never to these addresses.
        destination: envio.private ? { ...destination, addresses: [] } : destination,
        branch: to,
      });
      const reasons = [...toSend, ...(yield* reasonsToOpen(repositorio, destination))];
      const pino: PinoDoEnvio = {
        commit,
        ref: `refs/heads/${to}`,
        urls: envio.private ? null : destination.push,
      };
      if (reasons.length > 0) {
        const descricao = pergunta(
          `Enviar «${curto(branch)}» para «${curto(to)}» (${curto(destination.repository ?? destination.key, 80)}, versão ${commit.slice(0, 7)}) e abrir o pull request «${curto(envio.title)}»${repositorio === null ? "" : ` em ${curto(onGithub(repositorio) ?? repositorio, 80)}`}`,
          reasons,
        );
        const recusa = yield* regra.perguntar(
          {
            threadId: envio.threadId,
            tool: "pull_request_create",
            args: {
              repository: destination.key,
              opensIn: repositorio,
              addresses: destination.addresses,
              head: branch,
              to,
              commit,
              base: envio.base,
              title: envio.title,
              question: descricao,
            },
          },
          {
            tipo: "publish",
            descricao,
          },
        );
        if (recusa !== null) return { recusa };
        yield* agreed;
      }
      const signIn = yield* regra.signInTo(destination);
      const enviado = envio.private
        ? Effect.void
        : versionThere(git, folder, signIn, readsFrom(destination), pino.ref).pipe(
            Effect.orElseSucceed(() => null),
            Effect.flatMap((there) =>
              there === commit ? pedidos.keepSent(destination.key, to, commit, isNew) : Effect.void,
            ),
          );
      return { pino, repositorio, enviado };
    },
    (effect) =>
      effect.pipe(
        Effect.catch((error) =>
          Effect.succeed({ recusa: "detail" in error ? String(error.detail) : error.message }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning("A pull request's push could not be checked", { cause }).pipe(
            Effect.as({ recusa: "Joca Studio could not check where this goes. Try again later." }),
          ),
        ),
      ),
  );

  return { canSend, reasonsToAsk, autorizarPullRequest };
});
