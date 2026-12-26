// Joca Studio — VOZ-PAUSA: os scripts são todos fixos e montados uma vez ao carregar o módulo;
// nenhuma função exportada recebe texto para pôr dentro deles (contrato §1.4 e §1.5).
// JXA e não AppleScript: `Application("<bundle id>")` não resolve dicionários ao compilar e
// `.running()` não lança a app. −1743/−1744 = a Automação do macOS recusou ou ainda não respondeu.
import type { VoicePauseAppState } from "./tipos.ts";

export const JS_PAUSAR_ELEMENTOS =
  '(()=>{let n=0;for(const e of document.querySelectorAll("[data-joca-pausou]"))e.removeAttribute("data-joca-pausou");for(const e of document.querySelectorAll("audio,video")){if(!e.paused&&!e.ended){e.setAttribute("data-joca-pausou","");e.pause();n++}}return n})()';

export const JS_RETOMAR_ELEMENTOS =
  '(()=>{let n=0;for(const e of document.querySelectorAll("[data-joca-pausou]")){e.removeAttribute("data-joca-pausou");if(e.paused&&!e.ended){const p=e.play();if(p&&p.catch)p.catch(()=>{});n++}}return n})()';

// Windows: GlobalSystemMediaTransportControlsSession (TryPauseAsync/TryPlayAsync), fonte:
// https://learn.microsoft.com/en-us/uwp/api/windows.media.control.globalsystemmediatransportcontrolssession
// (verificado 2026-12-01). Fica vivo a guardar as sessões que pausou; retoma ao ler uma linha ou no EOF.
export const PS_PAUSAR_E_ESPERAR = [
  "$ErrorActionPreference = 'Stop'",
  "$pausados = New-Object System.Collections.ArrayList",
  "try {",
  "  Add-Type -AssemblyName System.Runtime.WindowsRuntime",
  "  $null = [Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager, Windows.Media.Control, ContentType = WindowsRuntime]",
  "  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' } | Select-Object -First 1",
  "  function Esperar($operacao, [Type]$tipo) { $tarefa = $asTask.MakeGenericMethod($tipo).Invoke($null, @($operacao)); if (-not $tarefa.Wait(2000)) { throw 'timeout' }; $tarefa.Result }",
  "  $gestor = Esperar ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager]::RequestAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager])",
  "  foreach ($sessao in @($gestor.GetSessions())) {",
  "    try {",
  "      $info = $sessao.GetPlaybackInfo()",
  "      if ($info.PlaybackStatus -eq 'Playing' -and $info.Controls.IsPauseEnabled) {",
  "        if (Esperar ($sessao.TryPauseAsync()) ([bool])) { [void]$pausados.Add($sessao) }",
  "      }",
  "    } catch {}",
  "  }",
  "  [Console]::Out.WriteLine('pronto ' + $pausados.Count)",
  "} catch { [Console]::Out.WriteLine('falhou') }",
  "if ($pausados.Count -eq 0) { exit 0 }",
  "$linha = [Console]::In.ReadLineAsync()",
  "[void]$linha.Wait(960000)",
  "foreach ($sessao in $pausados) {",
  "  try {",
  "    $info = $sessao.GetPlaybackInfo()",
  "    if ($info.PlaybackStatus -eq 'Paused' -and $info.Controls.IsPlayEnabled) { [void](Esperar ($sessao.TryPlayAsync()) ([bool])) }",
  "  } catch {}",
  "}",
  "[Console]::Out.WriteLine('retomou')",
].join("\n");

export type AppMac = "spotify" | "music" | "chrome" | "safari";

const BUNDLE: Record<AppMac, string> = {
  spotify: "com.spotify.client",
  music: "com.apple.Music",
  chrome: "com.google.Chrome",
  safari: "com.apple.Safari",
};

const JXA_PAUSAR_LEITOR =
  'if (app.playerState() !== "playing") return "ok:0"; app.pause(); return "ok:1";';
const JXA_RETOMAR_LEITOR =
  'if (app.playerState() === "paused") { app.play(); return "ok:1"; } return "ok:0";';

// Um separador que recusa JavaScript («Allow JavaScript from Apple Events» desligado) conta à
// parte; a recusa da Automação sobe para o catch de fora.
const jxaBrowser = (js: string, chamada: string) =>
  `const JS = ${JSON.stringify(js)}; let n = 0; let semJs = false; for (const w of app.windows()) { let abas = []; try { abas = w.tabs(); } catch (e) { continue; } for (const t of abas) { try { n += Number(${chamada}) || 0; } catch (e) { if (e && (e.errorNumber === -1743 || e.errorNumber === -1744)) throw e; if (/JavaScript/.test(String(e && e.message))) semJs = true; } } } return n === 0 && semJs ? "no-javascript" : "ok:" + n;`;

const jxa = (app: AppMac, corpo: string) =>
  `(() => { let app; try { app = Application(${JSON.stringify(BUNDLE[app])}); } catch (e) { return "not-installed"; } try { if (!app.running()) return "not-running"; ${corpo} } catch (e) { const n = e && e.errorNumber; if (n === -1743 || n === -1744) return "no-automation"; return "failed:" + (typeof n === "number" ? n : 0); } })()`;

const CHROME = "t.execute({ javascript: JS })";
const SAFARI = "app.doJavaScript(JS, { in: t })";

export const JXA_PAUSAR: Record<AppMac, string> = {
  spotify: jxa("spotify", JXA_PAUSAR_LEITOR),
  music: jxa("music", JXA_PAUSAR_LEITOR),
  chrome: jxa("chrome", jxaBrowser(JS_PAUSAR_ELEMENTOS, CHROME)),
  safari: jxa("safari", jxaBrowser(JS_PAUSAR_ELEMENTOS, SAFARI)),
};

export const JXA_RETOMAR: Record<AppMac, string> = {
  spotify: jxa("spotify", JXA_RETOMAR_LEITOR),
  music: jxa("music", JXA_RETOMAR_LEITOR),
  chrome: jxa("chrome", jxaBrowser(JS_RETOMAR_ELEMENTOS, CHROME)),
  safari: jxa("safari", jxaBrowser(JS_RETOMAR_ELEMENTOS, SAFARI)),
};

const SEM_NUMERO = new Set<VoicePauseAppState>([
  "not-running",
  "not-installed",
  "no-automation",
  "no-javascript",
]);

/** Lê a linha que o `osascript` escreve (com ou sem aspas). */
export function lerResultadoMac(saida: string): { state: VoicePauseAppState; n: number } {
  const linha = saida.trim().replace(/^"(.*)"$/, "$1");
  const ok = /^ok:(\d+)$/.exec(linha);
  if (ok) return { state: "ok", n: Number(ok[1]) };
  if (SEM_NUMERO.has(linha as VoicePauseAppState))
    return { state: linha as VoicePauseAppState, n: 0 };
  return { state: "failed", n: 0 };
}
