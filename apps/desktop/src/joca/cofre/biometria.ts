// oxlint-disable effecttsgo/node-builtin-import, effecttsgo/global-date -- O Windows Hello corre num PowerShell (execFile), fora do runtime do Effect.
// Joca Studio — COFRE-SRV: este computador só assina uma aprovação depois do Touch ID (macOS) ou
// do Windows Hello. Sem biometria não assina, e o servidor recusa (não há «aprovar sem»).
// Windows: `IUserConsentVerifierInterop::RequestVerificationForWindowAsync` (IID 39E050C3-…, SDK
// 10.0.26100.0 um/UserConsentVerifierInterop.idl:19; slot 6 da vtable, depois dos 3 do IUnknown e
// dos 3 do IInspectable) e o IID de `IAsyncOperation<UserConsentVerificationResult>` (fd596ffd-…,
// SDK winrt/windows.security.credentials.ui.h:267). A espera pelo `IAsyncOperation` (AsTask) e a
// fábrica de interop foram provadas no PowerShell 5.1 desta máquina a 2026-12-01 com o
// `CheckAvailabilityAsync` pelo mesmo caminho de ponteiros; o pedido em si não foi corrido (pede a
// biometria ao dono). Qualquer falha escreve `Error` e conta como recusa.
import * as NodeChildProcess from "node:child_process";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Electron from "electron";

import * as DesktopEnvironment from "../../app/DesktopEnvironment.ts";
import type { DesktopIpcInvokeEvent } from "../../ipc/DesktopIpc.ts";
import { makeIpcMethod } from "../../ipc/DesktopIpc.ts";
import { assinar } from "./chaves.ts";
import { JocaCofreError } from "./cofre.ts";
import { JOCA_COFRE_ASSINAR_CHANNEL, JOCA_COFRE_BIOMETRIA_CHANNEL } from "./cofreChannel.ts";

const PREFIXO = "joca-cofre-aprovacao-v1";
const PRAZO_MS = 120_000;
const DISPONIVEL_CACHE_MS = 5 * 60_000;

const SCRIPT = [
  "$ErrorActionPreference = 'Stop'",
  "try {",
  "  Add-Type -AssemblyName System.Runtime.WindowsRuntime",
  "  $null = [Windows.Security.Credentials.UI.UserConsentVerifier, Windows.Security.Credentials.UI, ContentType = WindowsRuntime]",
  "  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1",
  "  function Esperar($operacao, [Type]$tipo) {",
  "    $tarefa = $asTask.MakeGenericMethod($tipo).Invoke($null, @($operacao))",
  "    if (-not $tarefa.Wait(110000)) { throw 'timeout' }",
  "    $tarefa.Result",
  "  }",
  "  $disponivel = Esperar ([Windows.Security.Credentials.UI.UserConsentVerifier]::CheckAvailabilityAsync()) ([Windows.Security.Credentials.UI.UserConsentVerifierAvailability])",
  "  if ($disponivel -ne 'Available' -or $env:JOCA_HELLO_ACAO -eq 'verificar') { [Console]::Out.Write([string]$disponivel); exit 0 }",
  "  Add-Type -TypeDefinition @'",
  "using System;",
  "using System.Runtime.InteropServices;",
  "public static class JocaHello {",
  '  [DllImport("combase.dll")] static extern int WindowsCreateString([MarshalAs(UnmanagedType.LPWStr)] string s, int len, out IntPtr h);',
  '  [DllImport("combase.dll")] static extern int WindowsDeleteString(IntPtr h);',
  '  [DllImport("combase.dll")] static extern int RoGetActivationFactory(IntPtr c, ref Guid iid, out IntPtr f);',
  "  [UnmanagedFunctionPointer(CallingConvention.StdCall)] delegate int PedirFn(IntPtr self, IntPtr janela, IntPtr mensagem, ref Guid riid, out IntPtr operacao);",
  "  public static object Pedir(IntPtr janela, string mensagem) {",
  '    const string nome = "Windows.Security.Credentials.UI.UserConsentVerifier";',
  "    IntPtr classe = IntPtr.Zero, texto = IntPtr.Zero, fabrica = IntPtr.Zero, operacao = IntPtr.Zero;",
  "    try {",
  "      Marshal.ThrowExceptionForHR(WindowsCreateString(nome, nome.Length, out classe));",
  "      Marshal.ThrowExceptionForHR(WindowsCreateString(mensagem, mensagem.Length, out texto));",
  '      Guid interop = new Guid("39E050C3-4E74-441A-8DC0-B81104DF949C");',
  "      Marshal.ThrowExceptionForHR(RoGetActivationFactory(classe, ref interop, out fabrica));",
  "      PedirFn pedir = (PedirFn)Marshal.GetDelegateForFunctionPointer(Marshal.ReadIntPtr(Marshal.ReadIntPtr(fabrica), 6 * IntPtr.Size), typeof(PedirFn));",
  '      Guid resultado = new Guid("fd596ffd-2318-558f-9dbe-d21df43764a5");',
  "      Marshal.ThrowExceptionForHR(pedir(fabrica, janela, texto, ref resultado, out operacao));",
  "      return Marshal.GetObjectForIUnknown(operacao);",
  "    } finally {",
  "      if (operacao != IntPtr.Zero) Marshal.Release(operacao);",
  "      if (fabrica != IntPtr.Zero) Marshal.Release(fabrica);",
  "      if (texto != IntPtr.Zero) WindowsDeleteString(texto);",
  "      if (classe != IntPtr.Zero) WindowsDeleteString(classe);",
  "    }",
  "  }",
  "}",
  "'@",
  "  $mensagem = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($env:JOCA_HELLO_MSG))",
  "  $operacao = [JocaHello]::Pedir([IntPtr][Int64]$env:JOCA_HELLO_HWND, $mensagem)",
  "  [Console]::Out.Write([string](Esperar $operacao ([Windows.Security.Credentials.UI.UserConsentVerificationResult])))",
  "} catch { [Console]::Out.Write('Error') }",
].join("\n");

// Os `UserConsentVerifierAvailability` que não passam com o tempo.
const SEM_BIOMETRIA = new Set(["DeviceNotPresent", "NotConfiguredForUser", "DisabledByPolicy"]);

export type Executar = (
  ficheiro: string,
  args: ReadonlyArray<string>,
  opcoes: {
    readonly windowsHide: boolean;
    readonly timeout: number;
    readonly env: Record<string, string | undefined>;
  },
) => Promise<string>;

export interface Dependencias {
  readonly executar: Executar;
  readonly touchId: {
    readonly pode: () => boolean;
    readonly pedir: (motivo: string) => Promise<void>;
  };
}

const reais = (): Dependencias => ({
  executar: (ficheiro, args, opcoes) =>
    new Promise((resolve, reject) =>
      NodeChildProcess.execFile(ficheiro, [...args], opcoes, (error, stdout) =>
        error ? reject(error) : resolve(String(stdout)),
      ),
    ),
  touchId: {
    pode: () => Electron.systemPreferences.canPromptTouchID(),
    pedir: (motivo) => Electron.systemPreferences.promptTouchID(motivo),
  },
});

const powershell = (deps: Dependencias, env: Record<string, string>) =>
  deps
    .executar(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT],
      { windowsHide: true, timeout: PRAZO_MS, env: { ...process.env, ...env } },
    )
    .then((saida) => saida.trim())
    .catch(() => "Error");

export interface Biometria {
  readonly available: boolean;
  readonly kind: "touchId" | "windowsHello" | null;
}

let disponivelEm: { readonly ate: number; readonly valor: Biometria } | undefined;

export const biometriaDisponivel = async (
  platform: NodeJS.Platform,
  deps: Dependencias = reais(),
  agoraMs = Date.now(),
): Promise<Biometria> => {
  if (platform === "darwin")
    return deps.touchId.pode()
      ? { available: true, kind: "touchId" }
      : { available: false, kind: null };
  if (platform !== "win32") return { available: false, kind: null };
  if (disponivelEm && disponivelEm.ate > agoraMs) return disponivelEm.valor;
  const valor: Biometria =
    (await powershell(deps, { JOCA_HELLO_ACAO: "verificar" })) === "Available"
      ? { available: true, kind: "windowsHello" }
      : { available: false, kind: null };
  // Só o «sim» fica em cache: quem acabou de ligar o Windows Hello vê-o logo.
  disponivelEm = valor.available ? { ate: agoraMs + DISPONIVEL_CACHE_MS, valor } : undefined;
  return valor;
};

/** `verificado` só com o Touch ID ou o Windows Hello a dizer `Verified`; o resto não assina. */
const confirmarComBiometria = async (
  platform: NodeJS.Platform,
  resumo: string,
  janela?: string,
  deps: Dependencias = reais(),
): Promise<"verificado" | "indisponivel" | "recusado"> => {
  const motivo = resumo;
  if (platform === "darwin") {
    if (!deps.touchId.pode()) return "indisponivel";
    return deps.touchId.pedir(motivo).then(
      () => "verificado" as const,
      () => "recusado" as const,
    );
  }
  if (platform !== "win32") return "indisponivel";
  const saida = await powershell(deps, {
    JOCA_HELLO_MSG: Buffer.from(motivo, "utf8").toString("base64"),
    JOCA_HELLO_HWND: janela ?? "0",
  });
  if (saida === "Verified") return "verificado";
  return SEM_BIOMETRIA.has(saida) ? "indisponivel" : "recusado";
};

/** O desafio que o servidor escreveu (5 linhas); outro formato não chega a pedir biometria. */
export const lerDesafio = (
  texto: string,
): {
  readonly tipo: "pagamento" | "aparelho" | "cofre";
  readonly id: string;
  readonly resumo: string;
} | null => {
  const linhas = texto.split("\n");
  if (linhas.length !== 5) return null;
  const [prefixo, tipo, id, resumo, nonce] = linhas as [string, string, string, string, string];
  if (prefixo !== PREFIXO) return null;
  if (tipo !== "pagamento" && tipo !== "aparelho" && tipo !== "cofre") return null;
  if (id.trim() === "" || resumo.trim() === "" || resumo.length > 200) return null;
  if (!/^[A-Za-z0-9_-]{43}$/.test(nonce)) return null;
  return { tipo, id, resumo };
};

/** A ordem que importa: desafio válido → biometria → só então a chave assina. */
export const assinarDepoisDaBiometria = Effect.fn("joca.cofre.assinarDepoisDaBiometria")(function* <
  E,
  R,
>(input: {
  readonly desafio: string;
  readonly platform: NodeJS.Platform;
  readonly janela?: string;
  readonly deps?: Dependencias;
  readonly assinar: (
    desafio: string,
  ) => Effect.Effect<{ deviceId: string; signature: string }, E, R>;
}) {
  const lido = lerDesafio(input.desafio);
  if (!lido) return yield* new JocaCofreError({ motivo: "invalida" });
  const confirmado = yield* Effect.promise(() =>
    confirmarComBiometria(
      input.platform,
      lido.tipo === "cofre" ? lido.resumo : `aprovar: ${lido.resumo}`,
      input.janela,
      input.deps,
    ),
  );
  if (confirmado === "indisponivel") return yield* new JocaCofreError({ motivo: "indisponivel" });
  if (confirmado === "recusado") return yield* new JocaCofreError({ motivo: "cancelado" });
  return yield* input.assinar(input.desafio);
});

/** O HWND da janela que pediu, para o Windows Hello aparecer por cima dela. */
const janelaDe = (event: DesktopIpcInvokeEvent | undefined): string | undefined => {
  const remetente = event ? Electron.webContents.fromId(event.sender.id) : undefined;
  const janela = remetente ? Electron.BrowserWindow.fromWebContents(remetente) : null;
  if (!janela || janela.isDestroyed()) return undefined;
  const handle = janela.getNativeWindowHandle();
  return (
    handle.length === 8 ? handle.readBigUInt64LE() : BigInt(handle.readUInt32LE())
  ).toString();
};

export const assinarAprovacao = makeIpcMethod({
  channel: JOCA_COFRE_ASSINAR_CHANNEL,
  payload: Schema.Struct({ challenge: Schema.String.check(Schema.isMaxLength(2000)) }),
  result: Schema.Struct({ deviceId: Schema.String, signature: Schema.String }),
  handler: Effect.fn("joca.cofre.assinar")(function* (input, event) {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    const janela = environment.platform === "win32" ? janelaDe(event) : undefined;
    return yield* assinarDepoisDaBiometria({
      desafio: input.challenge,
      platform: environment.platform,
      ...(janela === undefined ? {} : { janela }),
      assinar,
    });
  }),
});

export const biometriaDaApp = makeIpcMethod({
  channel: JOCA_COFRE_BIOMETRIA_CHANNEL,
  payload: Schema.Void,
  result: Schema.Struct({
    available: Schema.Boolean,
    kind: Schema.NullOr(Schema.Literals(["touchId", "windowsHello"])),
  }),
  handler: Effect.fn("joca.cofre.biometria")(function* () {
    const environment = yield* DesktopEnvironment.DesktopEnvironment;
    return yield* Effect.promise(() => biometriaDisponivel(environment.platform));
  }),
});

/** Só para testes. */
export const esquecerDisponibilidade = (): void => {
  disponivelEm = undefined;
};
