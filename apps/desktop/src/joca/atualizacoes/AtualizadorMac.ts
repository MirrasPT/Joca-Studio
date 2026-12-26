// oxlint-disable effecttsgo/node-builtin-import -- descarga em stream com hash, `ditto`/`plutil` e o ajudante destacado precisam do Node direto.
// oxlint-disable effecttsgo/global-date -- a data da cópia é a do clique, dentro da promessa.
// oxlint-disable effecttsgo/global-timers -- o prazo de inatividade da descarga reinicia a cada pedaço recebido, fora de qualquer fibra.
// Joca Studio — U-ATUAL: atualizador próprio do Mac, por baixo da mesma máquina de estados
// (`updates/DesktopUpdates.ts`) e da mesma interface. A app só tem assinatura ad-hoc e o Squirrel.Mac
// do electron-updater recusa-a, por isso no Mac este serviço ocupa o lugar do `ElectronUpdater`:
// os mesmos métodos e os mesmos eventos («update-available», «download-progress», …).
// Procurar: lê a última release do repositório das versões. Descarregar: o zip para uma pasta
// temporária, com o sha256 verificado, extraído e com a versão confirmada no Info.plist.
// Instalar: escreve e lança o ajudante destacado (`ajudanteMac.ts`) e pede à app para fechar.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import * as ElectronApp from "../../electron/ElectronApp.ts";
import * as ElectronUpdater from "../../electron/ElectronUpdater.ts";
import { AJUDANTE_MAC } from "./ajudanteMac.ts";
import * as AtualizadorWindows from "./AtualizadorWindows.ts";
import {
  copiarDadosAntesDeInstalar,
  copiarSqliteNumWorker,
  verificarPastasDaCasa,
} from "./copiaDados.ts";
import { ligarRegistoJoca } from "./registo.ts";
import { type AppAnterior, JocaAppAnterior, erroAoVoltar } from "./VersaoAnterior.ts";
import {
  ENV_URL_VERSOES,
  URL_VERSOES,
  eMaisNova,
  escolherFicheiro,
  lerRelease,
  lerSha256,
  nomeDoZipMac,
  type Release,
} from "./versoes.ts";

const CANAL = "latest";
const PRAZO_CONSULTA_MS = 30_000;
const PRAZO_INATIVIDADE_MS = 60_000;
const PRAZO_FERRAMENTA_MS = 5 * 60_000;
const CABECALHOS = { Accept: "application/vnd.github+json", "User-Agent": "JOCA-STUDIO-updater" };

type Ouvinte = (...args: ReadonlyArray<unknown>) => void;

// O feed é sempre o nosso (versoes.ts) e o canal sempre «latest»: estas opções do electron-updater não se aplicam.
const ignorar = Effect.fn("AtualizadorMac.ignorar")(function (_valor: unknown) {
  return Effect.void;
});

export interface PedidoDeInstalacao {
  readonly app: string;
  readonly versao: string;
}

interface Dependencias {
  readonly urlVersoes: string;
  readonly versaoInstalada: string;
  readonly arch: string;
  readonly pastaDescargas: string;
  readonly buscar: (url: string, init: RequestInit) => Promise<Response>;
  /** Apaga a pasta de uma descarga anterior. O `fs` do Electron trata o `app.asar` como pasta e
      falhava com ENOTEMPTY numa .app já extraída, por isso é o `rm` do sistema. */
  readonly apagar: (pasta: string) => Promise<void>;
  /** Extrai o zip para a pasta (`ditto -x -k`). */
  readonly extrair: (zip: string, destino: string) => Promise<void>;
  /** `CFBundleShortVersionString` da .app. */
  readonly versaoDaApp: (app: string) => Promise<string>;
  /** Recusa, com a app ainda aberta, o que o ajudante recusaria já sem ecrã onde o dizer. */
  readonly verificarDados: () => Promise<unknown>;
  /** Lança o ajudante destacado; a app ainda não fechou quando resolve. */
  readonly lancarAjudante: (pedido: PedidoDeInstalacao) => Promise<void>;
  readonly fechar: Effect.Effect<void>;
}

async function descarregar(
  dep: Dependencias,
  url: string,
  destino: string,
  tamanhoPublicado: number | null,
  progresso: (percent: number, transferred: number, total: number) => void,
): Promise<string> {
  const parar = new AbortController();
  let prazo = setTimeout(() => parar.abort(), PRAZO_INATIVIDADE_MS);
  const hash = NodeCrypto.createHash("sha256");
  const ficheiro = await NodeFSP.open(destino, "w");
  try {
    const resposta = await dep.buscar(url, { headers: CABECALHOS, signal: parar.signal });
    if (!resposta.ok || resposta.body === null) {
      throw new Error(`The update download answered HTTP ${resposta.status}.`);
    }
    const total = Number(resposta.headers.get("content-length")) || tamanhoPublicado || 0;
    let recebido = 0;
    for await (const pedaco of resposta.body) {
      clearTimeout(prazo);
      prazo = setTimeout(() => parar.abort(), PRAZO_INATIVIDADE_MS);
      hash.update(pedaco);
      await ficheiro.write(pedaco);
      recebido += pedaco.byteLength;
      if (total > 0) progresso(Math.min(100, (recebido / total) * 100), recebido, total);
    }
    return hash.digest("hex");
  } catch (cause) {
    if (parar.signal.aborted) {
      // oxlint-disable-next-line eslint/preserve-caught-error -- a causa é sempre o nosso abort; a frase fica exata para a tradução.
      throw new Error(`The update download stalled for ${PRAZO_INATIVIDADE_MS / 1000} s.`);
    }
    throw cause;
  } finally {
    clearTimeout(prazo);
    await ficheiro.close();
  }
}

export interface DependenciasDoVoltar {
  /** `<casa>/.joca-studio-copias`, onde o ajudante guarda a app anterior. */
  readonly copias: string;
  /** Copia os dados de agora; falha se a cópia não ficar boa. */
  readonly copiarDados: () => Promise<unknown>;
  /** Copia uma .app inteira (`ditto`). */
  readonly copiarApp: (de: string, para: string) => Promise<void>;
}

/** O serviço `ElectronUpdater` do Mac sobre as dependências dadas (as reais em `layer`). */
export function criarAtualizadorMac(dep: Dependencias): ElectronUpdater.ElectronUpdater["Service"] {
  return montar(dep).atualizador;
}

/** O atualizador e, por cima do mesmo estado, o que instala a versão anterior. */
export function criarAtualizadorMacComAnterior(dep: Dependencias, voltar: DependenciasDoVoltar) {
  const { atualizador, anterior } = montar(dep);
  return { atualizador, anterior: anterior(voltar) };
}

function montar(dep: Dependencias) {
  const ouvintes = new Map<string, Set<Ouvinte>>();
  const emitir = (evento: string, ...args: ReadonlyArray<unknown>) => {
    for (const ouvinte of ouvintes.get(evento) ?? []) ouvinte(...args);
  };
  let ultima: Release | null = null;
  let descarregada: PedidoDeInstalacao | null = null;
  let permitirDescer = false;
  // A versão anterior a instalar: enquanto está preparada, nada mais novo a substitui.
  let aVoltar: string | null = null;

  const info = (release: Release) => ({
    version: release.versao,
    releaseNotes: release.notas,
    releaseDate: release.data ?? undefined,
  });

  // Emite antes de resolver, como o electron-updater: o estado aplica-se antes de a ação acabar.
  const procurar = async () => {
    if (aVoltar !== null) return;
    const resposta = await dep.buscar(dep.urlVersoes, {
      headers: CABECALHOS,
      signal: AbortSignal.timeout(PRAZO_CONSULTA_MS),
    });
    if (resposta.status === 404) {
      throw new Error("No Joca Studio version has been published yet.");
    }
    if (!resposta.ok) throw new Error(`The version list answered HTTP ${resposta.status}.`);
    const release = lerRelease(await resposta.json());
    ultima = release;
    if (eMaisNova(release.versao, dep.versaoInstalada)) emitir("update-available", info(release));
    else emitir("update-not-available", info(release));
  };

  const transferir = async (release: Release): Promise<PedidoDeInstalacao> => {
    // Só um feed de teste (JOCA_ATUALIZACOES_URL) aceita ficheiros fora do repo das versões.
    const { instalavel, sha256 } = escolherFicheiro(
      release,
      nomeDoZipMac(release.versao, dep.arch),
      { qualquerOrigem: dep.urlVersoes !== URL_VERSOES },
    );
    const respostaSha = await dep.buscar(sha256.url, {
      headers: CABECALHOS,
      signal: AbortSignal.timeout(PRAZO_CONSULTA_MS),
    });
    if (!respostaSha.ok) throw new Error(`The SHA-256 file answered HTTP ${respostaSha.status}.`);
    const esperado = lerSha256(await respostaSha.text());

    const pasta = NodePath.join(dep.pastaDescargas, release.versao);
    await dep.apagar(pasta);
    await NodeFSP.mkdir(pasta, { recursive: true });
    const zip = NodePath.join(pasta, instalavel.nome);
    const obtido = await descarregar(
      dep,
      instalavel.url,
      zip,
      instalavel.tamanho,
      (percent, transferred, total) => emitir("download-progress", { percent, transferred, total }),
    );
    if (obtido !== esperado) {
      await NodeFSP.rm(pasta, { recursive: true, force: true });
      throw new Error("The downloaded update does not match its published SHA-256.");
    }

    const extraida = NodePath.join(pasta, "extraida");
    await dep.extrair(zip, extraida);
    const apps = (await NodeFSP.readdir(extraida)).filter((nome) => nome.endsWith(".app"));
    if (apps.length !== 1 || apps[0] === undefined) {
      throw new Error(`The update archive holds ${apps.length} apps instead of one.`);
    }
    const app = NodePath.join(extraida, apps[0]);
    const versaoNoZip = await dep.versaoDaApp(app);
    if (versaoNoZip !== release.versao) {
      throw new Error(`The update archive holds version ${versaoNoZip}, not ${release.versao}.`);
    }
    return { app, versao: release.versao };
  };

  const obter = async () => {
    const release = ultima;
    if (release === null || !eMaisNova(release.versao, dep.versaoInstalada)) {
      throw new Error("There is no newer version to download; check for updates first.");
    }
    const transferida = await transferir(release);
    if (aVoltar !== null) throw new Error("Going back to the previous version.");
    descarregada = transferida;
    emitir("update-downloaded", info(release));
  };

  /** A release publicada dessa versão, se tiver a app para este computador. */
  const releaseDaVersao = async (versao: string): Promise<Release | null> => {
    const resposta = await dep.buscar(dep.urlVersoes.replace(/\/latest$/, `/tags/v${versao}`), {
      headers: CABECALHOS,
      signal: AbortSignal.timeout(PRAZO_CONSULTA_MS),
    });
    if (resposta.status === 404) return null;
    if (!resposta.ok) throw new Error(`The version list answered HTTP ${resposta.status}.`);
    const release = lerRelease(await resposta.json());
    const nome = nomeDoZipMac(versao, dep.arch);
    const completa = [nome, `${nome}.sha256`].every((falta) =>
      release.ficheiros.some((ficheiro) => ficheiro.nome === falta),
    );
    return release.versao === versao && completa ? release : null;
  };

  const appGuardada = async (copias: string, versao: string): Promise<string | null> => {
    const pasta = NodePath.join(copias, "app-anterior");
    const nomes = await NodeFSP.readdir(pasta).catch(() => []);
    for (const nome of nomes.filter((nome) => nome.endsWith(".app"))) {
      const app = NodePath.join(pasta, nome);
      if ((await dep.versaoDaApp(app).catch(() => null)) === versao) return app;
    }
    return null;
  };

  const anterior = (voltar: DependenciasDoVoltar): AppAnterior => ({
    origem: (versao) =>
      Effect.tryPromise({
        try: async () => {
          if ((await appGuardada(voltar.copias, versao)) !== null) return "saved" as const;
          return (await releaseDaVersao(versao)) === null ? null : ("published" as const);
        },
        catch: erroAoVoltar("download"),
      }),
    preparar: Effect.fn("AtualizadorMac.prepararAnterior")(function* (versao: string) {
      aVoltar = versao;
      descarregada = null;
      yield* Effect.tryPromise({ try: voltar.copiarDados, catch: erroAoVoltar("backup") });
      yield* Effect.tryPromise({
        try: async () => {
          const guardada = await appGuardada(voltar.copias, versao);
          if (guardada !== null) {
            // O ajudante troca a guardada pela app de agora: instala-se uma cópia dela.
            const pasta = NodePath.join(dep.pastaDescargas, versao, "extraida");
            await dep.apagar(pasta);
            await NodeFSP.mkdir(pasta, { recursive: true });
            const app = NodePath.join(pasta, NodePath.basename(guardada));
            await voltar.copiarApp(guardada, app);
            descarregada = { app, versao };
          } else {
            const release = await releaseDaVersao(versao);
            if (release === null) throw new Error(`Version ${versao} is no longer published.`);
            descarregada = await transferir(release);
          }
        },
        catch: erroAoVoltar("download"),
      });
      emitir("update-downloaded", { version: versao, releaseNotes: "" });
    }),
    desistir: Effect.sync(() => {
      aVoltar = null;
      descarregada = null;
    }),
  });

  const atualizador = ElectronUpdater.ElectronUpdater.of({
    setFeedURL: ignorar,
    setAutoDownload: ignorar,
    setAutoInstallOnAppQuit: ignorar,
    setChannel: ignorar,
    setAllowPrerelease: ignorar,
    allowDowngrade: Effect.sync(() => permitirDescer),
    setAllowDowngrade: Effect.fn("AtualizadorMac.setAllowDowngrade")(function (valor: boolean) {
      return Effect.sync(() => {
        permitirDescer = valor;
      });
    }),
    setFullChangelog: ignorar,
    setDisableDifferentialDownload: ignorar,
    // `manualInstall` só muda o AppImage do Linux; aqui procura-se sempre o mesmo.
    checkForUpdates: Effect.fn("AtualizadorMac.checkForUpdates")(function () {
      return Effect.tryPromise({
        try: procurar,
        catch: (cause) =>
          new ElectronUpdater.ElectronUpdaterCheckForUpdatesError({ channel: CANAL, cause }),
      });
    }),
    downloadUpdate: Effect.tryPromise({
      try: obter,
      catch: (cause) =>
        new ElectronUpdater.ElectronUpdaterDownloadUpdateError({ channel: CANAL, cause }),
    }),
    // O do T3 prepara aqui o Squirrel; este instala sozinho no `quitAndInstall`.
    prepareInstall: Effect.void,
    quitAndInstall: Effect.fn("AtualizadorMac.quitAndInstall")(function* ({
      isSilent,
      isForceRunAfter,
    }) {
      yield* Effect.tryPromise({
        try: dep.verificarDados,
        catch: (cause) =>
          new AtualizadorWindows.ErroDaCopia({
            channel: CANAL,
            isSilent,
            isForceRunAfter,
            cause,
          }),
      }).pipe(Effect.tapError(AtualizadorWindows.registarRecusa));
      yield* Effect.tryPromise({
        try: async () => {
          if (descarregada === null) throw new Error("No update has been downloaded.");
          await dep.lancarAjudante(descarregada);
        },
        catch: (cause) =>
          new ElectronUpdater.ElectronUpdaterQuitAndInstallError({
            channel: CANAL,
            isSilent,
            isForceRunAfter,
            cause,
          }),
      });
      yield* dep.fechar;
    }),
    on: Effect.fn("AtualizadorMac.on")(function (evento, ouvinte) {
      const funcao = ouvinte as unknown as Ouvinte;
      return Effect.acquireRelease(
        Effect.sync(() => {
          const lista = ouvintes.get(evento) ?? new Set<Ouvinte>();
          lista.add(funcao);
          ouvintes.set(evento, lista);
        }),
        () =>
          Effect.sync(() => {
            ouvintes.get(evento)?.delete(funcao);
          }),
      );
    }),
  });
  return { atualizador, anterior };
}

const correr = (comando: string, args: ReadonlyArray<string>) =>
  new Promise<string>((resolve, reject) => {
    NodeChildProcess.execFile(
      comando,
      [...args],
      { timeout: PRAZO_FERRAMENTA_MS },
      (error, stdout, stderr) =>
        error
          ? reject(new Error(`${comando} failed: ${stderr.trim() || error.message}`))
          : resolve(stdout.trim()),
    );
  });

// Variáveis que isolam uma app (casa, pasta de dados, porta, feed de teste): a reaberta herda-as.
const ENV_A_HERDAR = ["HOME", "T3CODE_HOME", "T3CODE_PORT", ENV_URL_VERSOES];

const make = Effect.gen(function* () {
  const environment = yield* DesktopEnvironment.DesktopEnvironment;
  const electronApp = yield* ElectronApp.ElectronApp;
  const env = yield* HostProcess.Environment;
  const executavel = yield* HostProcess.ExecutablePath;
  const argumentos = yield* HostProcess.Arguments;
  const arch = yield* HostProcess.Architecture;
  const pastaDescargas = NodePath.join(NodeOS.tmpdir(), "joca-studio-atualizacao");

  const lancarAjudante = async (pedido: PedidoDeInstalacao) => {
    // O caminho de onde a app corre, nunca um fixo: …/Joca Studio.app/Contents/MacOS/Joca Studio.
    const app = NodePath.resolve(executavel, "../../..");
    if (!app.endsWith(".app"))
      throw new Error(`Cannot find the running app bundle from ${executavel}.`);
    if (app.includes("/AppTranslocation/")) {
      throw new Error(
        "Move Joca Studio to the Applications folder and open it again before updating.",
      );
    }
    await NodeFSP.mkdir(copias, { recursive: true });
    const ajudante = NodePath.join(pastaDescargas, "ajudante-mac.sh");
    await NodeFSP.writeFile(ajudante, AJUDANTE_MAC, { mode: 0o700 });
    const registo = await NodeFSP.open(NodePath.join(copias, "ultima-atualizacao.log"), "w");
    try {
      // O link que abriu a app já foi tratado; reabrir com ele repetia-o.
      const args = argumentos
        .slice(1)
        .filter((arg) => !arg.toLowerCase().startsWith("t3code:") && !arg.startsWith("-psn_"));
      const filho = NodeChildProcess.spawn("/bin/bash", [ajudante, ...args], {
        detached: true,
        stdio: ["ignore", registo.fd, registo.fd],
        env: {
          ...env,
          JOCA_PID: String(process.pid),
          JOCA_APP: app,
          JOCA_NOVA: pedido.app,
          JOCA_DE: environment.appVersion,
          JOCA_PARA: pedido.versao,
          JOCA_COPIAS: copias,
          JOCA_DADOS: environment.stateDir,
          JOCA_CASA: environment.baseDir,
          JOCA_ELECTRON_DADOS: Electron.app.getPath("userData"),
          JOCA_REABRIR_ENV: ENV_A_HERDAR.filter((nome) => env[nome] !== undefined).join(" "),
        },
      });
      await new Promise<void>((resolve, reject) => {
        filho.once("spawn", resolve);
        filho.once("error", reject);
      });
      filho.unref();
    } finally {
      await registo.close();
    }
  };

  const copias = NodePath.join(environment.homeDirectory, ".joca-studio-copias");
  const dependencias: Dependencias = {
    urlVersoes: env[ENV_URL_VERSOES]?.trim() || URL_VERSOES,
    versaoInstalada: environment.appVersion,
    arch,
    pastaDescargas,
    // A rede do Chromium usa os certificados e o proxy do macOS; o `fetch` do Node só conhece os seus
    // e falhava com UNABLE_TO_VERIFY_LEAF_SIGNATURE numa rede que interceta TLS.
    buscar: (url, init) => Electron.net.fetch(url, init),
    apagar: async (pasta) => {
      await correr("/bin/rm", ["-rf", pasta]);
    },
    extrair: async (zip, destino) => {
      await correr("/usr/bin/ditto", ["-x", "-k", zip, destino]);
    },
    versaoDaApp: (app) =>
      correr("/usr/bin/plutil", [
        "-extract",
        "CFBundleShortVersionString",
        "raw",
        "-o",
        "-",
        NodePath.join(app, "Contents", "Info.plist"),
      ]),
    verificarDados: () => verificarPastasDaCasa(environment.baseDir),
    lancarAjudante,
    fechar: electronApp.quit,
  };

  return criarAtualizadorMacComAnterior(dependencias, {
    copias,
    copiarDados: () =>
      copiarDadosAntesDeInstalar({
        dados: environment.stateDir,
        casa: environment.baseDir,
        electronDados: Electron.app.getPath("userData"),
        copias,
        versaoDe: environment.appVersion,
        agora: new Date(),
        copiarSqlite: copiarSqliteNumWorker,
      }),
    copiarApp: async (de, para) => {
      await correr("/usr/bin/ditto", [de, para]);
    },
  });
});

/** Mac: o nosso; Windows e Linux: o electron-updater do T3 com a cópia dos dados. */
export const criarLayer = (electron: AtualizadorWindows.PecasDoElectron) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const plataforma = yield* HostProcess.Platform;
      const environment = yield* DesktopEnvironment.DesktopEnvironment;
      if (environment.isPackaged) {
        ligarRegistoJoca(
          NodePath.join(environment.homeDirectory, ".joca-studio-copias"),
          environment.appVersion,
        );
      }
      if (plataforma === "darwin") {
        return Layer.effectContext(
          Effect.map(make, ({ atualizador, anterior }) =>
            Context.make(ElectronUpdater.ElectronUpdater, atualizador).pipe(
              Context.add(JocaAppAnterior, { app: anterior }),
            ),
          ),
        );
      }
      return AtualizadorWindows.criarLayer(electron);
    }),
  );

export const layer = criarLayer({
  atualizador: ElectronUpdater.layer,
  dados: () => Electron.app.getPath("userData"),
});
