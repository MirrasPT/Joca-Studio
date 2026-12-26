// oxlint-disable effecttsgo/node-builtin-import -- só junta o caminho da pasta das cópias.
// oxlint-disable effecttsgo/global-date -- a data da cópia é a do clique em instalar, dentro da promessa.
// Joca Studio — ATUALIZAR: no Windows (NSIS) e no Linux (AppImage e deb) fica o electron-updater do T3
// (sha512 do `latest*.yml`), mas antes de instalar copia os dados (`copiaDados.ts`). Se a cópia falhar
// ou passar do prazo, não instala: devolve o erro de instalação e o `DesktopUpdates` repõe os
// servidores e mostra-o.
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronUpdater from "../../electron/ElectronUpdater.ts";
import {
  CopiaRecusada,
  PRAZO_COPIA_MS,
  copiarDadosAntesDeInstalar,
  copiarSqliteNumWorker,
} from "./copiaDados.ts";
import { REPO_VERSOES_DONO, REPO_VERSOES_NOME } from "./feed.ts";
import { registarAtualizacao } from "./registo.ts";
import { type AppAnterior, JocaAppAnterior, erroAoVoltar } from "./VersaoAnterior.ts";
import { lerRelease } from "./versoes.ts";

const eRecusada = Schema.is(CopiaRecusada);

/** O mesmo erro de instalação do T3, com uma frase que diz o que aconteceu. */
export class ErroDaCopia extends ElectronUpdater.ElectronUpdaterQuitAndInstallError {
  override get message(): string {
    const frase = "Could not back up your data before updating; nothing was installed.";
    return eRecusada(this.cause) ? `${frase} ${this.cause.message}` : frase;
  }
}

export const registarRecusa = (falha: ErroDaCopia) =>
  Effect.sync(() =>
    registarAtualizacao("erro", "não instalado: a cópia dos dados falhou", {
      razao: falha.cause instanceof Error ? falha.cause.message : String(falha.cause),
    }),
  );

export function criarAtualizadorComCopia(
  base: ElectronUpdater.ElectronUpdater["Service"],
  antesDeInstalar: () => Promise<string>,
): ElectronUpdater.ElectronUpdater["Service"] {
  return ElectronUpdater.ElectronUpdater.of({
    ...base,
    quitAndInstall: Effect.fn("AtualizadorWindows.quitAndInstall")(function* (opcoes) {
      const erro = (cause: unknown) =>
        new ErroDaCopia({
          channel: null,
          isSilent: opcoes.isSilent,
          isForceRunAfter: opcoes.isForceRunAfter,
          cause,
        });
      const copia = yield* Effect.tryPromise({ try: antesDeInstalar, catch: erro }).pipe(
        Effect.timeoutOrElse({
          duration: PRAZO_COPIA_MS,
          orElse: () =>
            Effect.fail(erro(new Error(`The data copy took longer than ${PRAZO_COPIA_MS} ms.`))),
        }),
        Effect.tapError(registarRecusa),
      );
      registarAtualizacao("info", "a instalar", { copia, ...opcoes });
      yield* base.quitAndInstall(opcoes);
    }),
  });
}

/**
 * Voltar atrás pelo mesmo electron-updater: aponta-o por uns instantes à release dessa versão. A cópia
 * dos dados é a de sempre, antes de instalar.
 */
function anteriorDoWindows(
  base: ElectronUpdater.ElectronUpdater["Service"],
  temRelease: (versao: string) => Promise<boolean>,
): AppAnterior {
  const apontar = (url: string | null) =>
    base.setFeedURL(
      (url === null
        ? { provider: "github", owner: REPO_VERSOES_DONO, repo: REPO_VERSOES_NOME }
        : { provider: "generic", url }) as ElectronUpdater.ElectronUpdaterFeedUrl,
    );
  return {
    origem: (versao) =>
      Effect.tryPromise({
        try: async () => ((await temRelease(versao)) ? ("published" as const) : null),
        catch: erroAoVoltar("download"),
      }),
    preparar: Effect.fn("AtualizadorWindows.prepararAnterior")(
      function* (versao: string) {
        const podiaDescer = yield* base.allowDowngrade;
        const repor = base
          .setAllowDowngrade(podiaDescer)
          .pipe(Effect.andThen(apontar(null)), Effect.ignore);
        yield* apontar(
          `https://github.com/${REPO_VERSOES_DONO}/${REPO_VERSOES_NOME}/releases/download/v${versao}`,
        );
        yield* base.setAllowDowngrade(true);
        yield* base
          .checkForUpdates(false)
          .pipe(Effect.andThen(base.downloadUpdate), Effect.ensuring(repor));
      },
      Effect.mapError(erroAoVoltar("download")),
    ),
    desistir: Effect.void,
  };
}

/** Se a versão foi publicada com o que o electron-updater precisa. */
async function temReleaseDoWindows(versao: string): Promise<boolean> {
  const resposta = await Electron.net.fetch(
    `https://api.github.com/repos/${REPO_VERSOES_DONO}/${REPO_VERSOES_NOME}/releases/tags/v${versao}`,
    {
      headers: { Accept: "application/vnd.github+json", "User-Agent": "JOCA-STUDIO-updater" },
      signal: AbortSignal.timeout(30_000),
    },
  );
  if (resposta.status === 404) return false;
  if (!resposta.ok) throw new Error(`The version list answered HTTP ${resposta.status}.`);
  return lerRelease(await resposta.json()).ficheiros.some(
    (ficheiro) => ficheiro.nome === "latest.yml",
  );
}

export interface PecasDoElectron {
  readonly atualizador: Layer.Layer<ElectronUpdater.ElectronUpdater>;
  /** A pasta do Chromium (`userData`), lida só ao instalar. */
  readonly dados: () => string;
}

/** O electron-updater do T3 com a cópia dos dados antes de instalar. No Linux não se volta atrás. */
export const criarLayer = (electron: PecasDoElectron) =>
  Layer.effectContext(
    Effect.gen(function* () {
      const plataforma = yield* HostProcess.Platform;
      const environment = yield* DesktopEnvironment.DesktopEnvironment;
      const base = yield* ElectronUpdater.ElectronUpdater;
      const atualizador = criarAtualizadorComCopia(base, () =>
        copiarDadosAntesDeInstalar({
          dados: environment.stateDir,
          casa: environment.baseDir,
          electronDados: electron.dados(),
          copias: NodePath.join(environment.homeDirectory, ".joca-studio-copias"),
          versaoDe: environment.appVersion,
          agora: new Date(),
          copiarSqlite: copiarSqliteNumWorker,
        }),
      );
      return Context.make(ElectronUpdater.ElectronUpdater, atualizador).pipe(
        Context.add(JocaAppAnterior, {
          app: plataforma === "win32" ? anteriorDoWindows(base, temReleaseDoWindows) : null,
        }),
      );
    }),
  ).pipe(Layer.provide(electron.atualizador));
