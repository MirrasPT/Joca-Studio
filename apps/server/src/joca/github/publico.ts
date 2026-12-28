/**
 * What GitHub says of a repository: whether everyone reads it, and whether this person writes in
 * it. Asked once and kept for a while; no answer is null, and whoever asks treats it as a yes to
 * «public» and a no to «theirs».
 */
import * as NodeOS from "node:os";

import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";

import * as GitVcsDriver from "../../vcs/GitVcsDriver.ts";
import * as VcsProcess from "../../vcs/VcsProcess.ts";
import { pastaDe } from "../comandos/ler.ts";
import { pastasTemporarias } from "../comandos/temporarias.ts";
import { caminhoReal, dentroDe } from "../permissoes/caminhos.ts";

const VALE = 10 * 60_000;

/** A repository in this machine's temporary folder, which nobody else sees. */
export const eDaMaquina = (url: string, pasta: string): boolean => {
  if (/^[a-z][a-z+]+:\/\//iu.test(url) && !/^file:/iu.test(url)) return false;
  if (/^[^\\/]{2,}:/u.test(url) && !/^file:/iu.test(url)) return false;
  const caminho = pastaDe(pasta, {
    texto: url.replace(/^file:\/{2,3}(?=[a-z]:)|^file:\/\//iu, ""),
    dinamica: false,
    parte: false,
  });
  // Both followed to where they lead: a Mac's `/var` and `/tmp` are links into `/private`.
  return (
    caminho !== null &&
    pastasTemporarias().some((pasta) => dentroDe(caminhoReal(caminho), caminhoReal(pasta)))
  );
};

const lerEndereco = (url: string) => {
  const [, host, caminho] =
    /^(?:https?|ssh|git):\/\/(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)\/?$/iu.exec(url.trim()) ??
    /^(?:[^@/\\]+@)?([^:/\\]{2,}):(?!\\)(.+?)\/?$/u.exec(url.trim()) ??
    [];
  return { host, caminho };
};

/** Whether the address says which machine it is, and not by a short name only known here. */
export const temNomeInteiro = (url: string): boolean =>
  lerEndereco(url).host?.includes(".") === true;

/** The page of a repository, from any way of writing it; null for one no stranger could reach. */
const enderecoAberto = (url: string): string | null => {
  const { host, caminho } = lerEndereco(url);
  if (host === undefined || !host.includes(".")) return null;
  if (
    /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)|\.(?:local|lan|internal|ts\.net)$/iu.test(
      host,
    )
  ) {
    return null;
  }
  return `https://${host}/${caminho}`;
};

export interface Perguntas {
  readonly publico: (endereco: string) => Effect.Effect<boolean | null>;
  readonly escreve: (repositorio: string) => Effect.Effect<boolean | null>;
}

/** Asked a second time when nobody answers, inside the time of one question. */
export const maisUmaVez = <A, E, R>(pergunta: Effect.Effect<A | null, E, R>) =>
  pergunta.pipe(
    Effect.repeat({ until: (resposta) => resposta !== null, times: 1 }),
    Effect.timeoutOption("15 seconds"),
    Effect.map(Option.getOrNull),
  );

/** Tests answer for GitHub here. */
export const RespostasDoGithub = Context.Reference<Perguntas | null>(
  "t3/joca/github/publico/RespostasDoGithub",
  { defaultValue: () => null },
);

export const makeSonda = Effect.gen(function* () {
  const git = yield* GitVcsDriver.GitVcsDriver;
  const processos = yield* Effect.serviceOption(VcsProcess.VcsProcess);
  const dadas = yield* RespostasDoGithub;

  // As a stranger: no saved sign-in, from a folder with no settings of its own.
  const comoEstranho = (endereco: string) =>
    git
      .execute({
        operation: "joca.github.public",
        cwd: NodeOS.tmpdir(),
        args: [
          "-c",
          "credential.helper=",
          "-c",
          "core.askPass=",
          "-c",
          "http.extraHeader=",
          "ls-remote",
          endereco,
          "HEAD",
        ],
        env: { GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "" },
        allowNonZeroExit: true,
        timeoutMs: 15_000,
      })
      .pipe(
        Effect.map(({ exitCode, stderr }) =>
          Number(exitCode) === 0
            ? true
            : /could not read username|authentication failed|terminal prompts disabled|not found|returned error: 40[134]|access denied/iu.test(
                  stderr,
                )
              ? false
              : null,
        ),
        Effect.orElseSucceed(() => null),
      );
  const permissao = (repositorio: string): Effect.Effect<boolean | null> =>
    Option.match(processos, {
      onNone: () => Effect.succeed(null),
      onSome: (process) =>
        process
          .run({
            operation: "joca.github.permission",
            command: "gh",
            args: ["api", `repos/${repositorio}`, "--jq", ".permissions.push"],
            cwd: NodeOS.tmpdir(),
            timeoutMs: 15_000,
          })
          .pipe(
            Effect.map(({ stdout }) => stdout.trim() === "true"),
            Effect.orElseSucceed(() => null),
          ),
    });

  const guardar = (perguntar: (de: string) => Effect.Effect<boolean | null>) => {
    const respostas = new Map<string, { readonly resposta: boolean; readonly ate: number }>();
    return Effect.fnUntraced(function* (de: string) {
      const agora = yield* Clock.currentTimeMillis;
      const guardada = respostas.get(de);
      if (guardada !== undefined && guardada.ate > agora) return guardada.resposta;
      const resposta = yield* perguntar(de);
      if (resposta === null) respostas.delete(de);
      else respostas.set(de, { resposta, ate: agora + VALE });
      return resposta;
    });
  };
  const publicoEm = guardar(dadas?.publico ?? ((de) => maisUmaVez(comoEstranho(de))));
  const escreveEm = guardar(dadas?.escreve ?? permissao);

  return {
    /** false: only who is let in reads it. null: nobody answered. */
    publico: (url: string): Effect.Effect<boolean | null> => {
      const endereco = enderecoAberto(url);
      return endereco === null ? Effect.succeed(false) : publicoEm(endereco);
    },
    /** Theirs when they write in it; when GitHub does not say, a private one still is. */
    escreve: Effect.fnUntraced(function* (repositorio: string) {
      const escreve = yield* escreveEm(repositorio);
      return escreve ?? (yield* publicoEm(`https://github.com/${repositorio}`)) === false;
    }),
  };
});
