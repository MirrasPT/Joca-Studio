import { startFileDrag } from "./methods/fileDrag.ts";
import * as Effect from "effect/Effect";

import { receiveProviderAuthCallback, cancelProviderAuthCallback } from "./methods/providerAuth.ts";
import {
  appleSpeechAvailable,
  appleSpeechPrepare,
  appleSpeechTranscribe,
} from "./methods/appleSpeech.ts";
import * as DesktopIpc from "./DesktopIpc.ts";
import { installNotificationBadge } from "./methods/notificationBadge.ts";
import { getClientSettings, setClientSettings } from "./methods/clientSettings.ts";
import { getConnectionCatalog, setConnectionCatalog } from "./methods/connectionCatalog.ts";
import {
  getHostEnvironmentId,
  getLocalEnvironmentEnabled,
  relaunchApp,
  setLocalEnvironmentEnabled,
} from "./methods/localEnvironment.ts";
import {
  getAdvertisedEndpoints,
  getServerExposureState,
  setServerExposureMode,
  setTailscaleServeEnabled,
} from "./methods/serverExposure.ts";
import {
  bootstrapSshBearerSession,
  disconnectSshEnvironment,
  discoverSshHosts,
  ensureSshEnvironment,
  fetchSshEnvironmentDescriptor,
  fetchSshSessionState,
  releaseSshTunnelClaim,
  resolveSshHost,
  resolveSshPasswordPrompt,
} from "./methods/sshEnvironment.ts";
import {
  checkForUpdate,
  downloadUpdate,
  getUpdateState,
  installUpdate,
  setUpdateChannel,
} from "./methods/updates.ts";
import {
  getAppBranding,
  isCustomFrontend,
  restoreBundledFrontend,
  chooseCustomFrontend,
  getDatabaseMigrationProgress,
  getLocalEnvironmentBootstraps,
  getLocalEnvironmentBearerToken,
  getSystemLocale,
  getPreferredSystemLanguages,
  getPrimaryPasteEnabled,
  getWindowFullscreenState,
  openExternal,
  readMedia,
  takeWslImagePaste,
  writeClipboardPng,
  restartAudioService,
  openSystemSettings,
  checkSystemPermission,
  pasteAsText,
  probeRemoteEditors,
  revealWindow,
  allowThreadPopout,
  revealThreadPopout,
  pickFolder,
  toLocalBackendPath,
  pickProjectFavicon,
  pickThemeFiles,
  setTheme,
  syncHtmlFullscreen,
  showContextMenu,
} from "./methods/window.ts";
import {
  acknowledgeSnapShot,
  checkSnapShotShortcut,
  dismissSnapShotAnimation,
  getSnapShotState,
  setupSnapShot,
  previewSnapShotConfig,
  applySnapShotConfig,
  listPendingSnapShots,
  readSnapShot,
  requestSnapShotPermissions,
  setSnapShotAnimationDestination,
  setSnapShotShortcutSuppressed,
} from "./methods/snapShot.ts";
import * as PreviewIpc from "./methods/preview.ts";
import * as AppActivationIpc from "./methods/appActivation.ts";
import * as WebLinksIpc from "./methods/webLinks.ts";
import {
  completeLegacyLocalStorage,
  takeLegacyLocalStorage,
} from "./methods/legacyLocalStorage.ts";
import { getWslState, setWslBackendEnabled, setWslDistro, setWslOnly } from "./methods/wsl.ts";
import {
  getCliCommandState,
  installCliCommand,
  uninstallCliCommand,
} from "./methods/cliCommand.ts";
// JOCA: V1.2
import { captureChatImage } from "../joca/chatCapture.ts";
// JOCA: C14
import { getOpenAtLogin, setOpenAtLogin } from "../joca/openAtLogin.ts";
// JOCA: U2
import { setSystemAudioMuted } from "../joca/systemAudio.ts";
// JOCA: VOZ-PAUSA
import { readVoicePauseStatus, setVoicePauseMedia } from "../joca/pausarSom/pausarSom.ts";
// JOCA: U3
import {
  clearHistorico,
  listRecentHistorico,
  removeHistoricoEntry,
  searchHistorico,
  startHistorico,
} from "../joca/historico/historico.ts";
// JOCA: U3
import {
  addBookmark,
  editBookmark,
  listBookmarks,
  moveBookmark,
  removeBookmark,
} from "../joca/marcadores/marcadores.ts";
// JOCA: U3
import { importBrowserExtras } from "../preview/BrowserImport/JocaExtras.ts";
// JOCA: U3
import {
  apagarPassword,
  editarPassword,
  esquecerNuncaGuardar,
  apagarFicheiroPasswords,
  escolherFicheiroPasswords,
  listarCofre,
  mostrarPassword,
  preencherPorPedido,
  responderOferta,
  startCofre,
} from "../joca/cofre/cofre.ts";
// JOCA: COFRE-SRV
import { assinarAprovacao, biometriaDaApp } from "../joca/cofre/biometria.ts";
// JOCA: ASSIST
import {
  dragAssistantWindow,
  openAssistantInMain,
  // JOCA: JOCA-OLHO
  readAssistantHotkey,
  // JOCA: ASSIST, JOCA-OLHO
  setAssistantLayout,
  // JOCA: JOCA-OLHO
  setAssistantMouseThrough,
  // JOCA: JOCA-OLHO
  showAssistantMenu,
  startJanelaAssistente,
  syncAssistantWindow,
} from "../joca/assistente/janela.ts";
import { installJocaAreaIpc } from "../joca/registo/ipc.ts";

export const installDesktopIpcHandlers = Effect.fn("desktop.ipc.installHandlers")(function* () {
  const ipc = yield* DesktopIpc.DesktopIpc;
  yield* installNotificationBadge();
  yield* PreviewIpc.installPreviewEventForwarding();

  yield* ipc.handle(AppActivationIpc.setReady);
  yield* ipc.handle(AppActivationIpc.complete);
  yield* ipc.handle(WebLinksIpc.setReady);

  yield* ipc.handleSync(takeLegacyLocalStorage);
  yield* ipc.handle(completeLegacyLocalStorage);
  yield* ipc.handleSync(getAppBranding);
  yield* ipc.handleSync(isCustomFrontend);
  yield* ipc.handle(restoreBundledFrontend);
  yield* ipc.handle(chooseCustomFrontend);
  yield* ipc.handle(getDatabaseMigrationProgress);
  yield* ipc.handleSync(getSystemLocale);
  yield* ipc.handleSync(getPreferredSystemLanguages);
  yield* ipc.handleSync(getPrimaryPasteEnabled);
  yield* ipc.handleSync(getWindowFullscreenState);
  yield* ipc.handleSync(getLocalEnvironmentBootstraps);
  yield* ipc.handleSync(getLocalEnvironmentEnabled);
  yield* ipc.handle(setLocalEnvironmentEnabled);
  yield* ipc.handle(relaunchApp);
  yield* ipc.handle(getHostEnvironmentId);
  yield* ipc.handle(getLocalEnvironmentBearerToken);

  yield* ipc.handle(startFileDrag);
  yield* ipc.handle(restartAudioService);
  yield* ipc.handle(getClientSettings);
  yield* ipc.handle(setClientSettings);
  yield* ipc.handle(getConnectionCatalog);
  yield* ipc.handle(getSnapShotState);
  yield* ipc.handle(setupSnapShot);
  yield* ipc.handle(previewSnapShotConfig);
  yield* ipc.handle(applySnapShotConfig);
  yield* ipc.handle(requestSnapShotPermissions);
  yield* ipc.handle(checkSnapShotShortcut);
  yield* ipc.handle(setSnapShotShortcutSuppressed);
  yield* ipc.handle(listPendingSnapShots);
  yield* ipc.handle(readSnapShot);
  yield* ipc.handle(setSnapShotAnimationDestination);
  yield* ipc.handle(dismissSnapShotAnimation);
  yield* ipc.handle(acknowledgeSnapShot);
  yield* ipc.handle(setConnectionCatalog);

  yield* ipc.handle(discoverSshHosts);
  yield* ipc.handle(resolveSshHost);
  yield* ipc.handle(ensureSshEnvironment);
  yield* ipc.handle(disconnectSshEnvironment);
  yield* ipc.handle(releaseSshTunnelClaim);
  yield* ipc.handle(fetchSshEnvironmentDescriptor);
  yield* ipc.handle(bootstrapSshBearerSession);
  yield* ipc.handle(fetchSshSessionState);
  yield* ipc.handle(resolveSshPasswordPrompt);

  yield* ipc.handle(getServerExposureState);
  yield* ipc.handle(setServerExposureMode);
  yield* ipc.handle(setTailscaleServeEnabled);
  yield* ipc.handle(getAdvertisedEndpoints);

  yield* ipc.handle(getWslState);
  yield* ipc.handle(setWslBackendEnabled);
  yield* ipc.handle(setWslDistro);
  yield* ipc.handle(setWslOnly);

  yield* ipc.handle(pickFolder);
  yield* ipc.handle(toLocalBackendPath);
  yield* ipc.handle(pickProjectFavicon);
  yield* ipc.handle(pickThemeFiles);
  yield* ipc.handle(setTheme);
  yield* ipc.handle(showContextMenu);
  yield* ipc.handle(openExternal);
  yield* ipc.handle(readMedia);
  yield* ipc.handle(takeWslImagePaste);
  yield* ipc.handle(writeClipboardPng);
  yield* ipc.handle(receiveProviderAuthCallback);
  yield* ipc.handle(cancelProviderAuthCallback);
  yield* ipc.handle(openSystemSettings);
  yield* ipc.handle(checkSystemPermission);
  yield* ipc.handle(appleSpeechAvailable);
  yield* ipc.handle(appleSpeechPrepare);
  yield* ipc.handle(appleSpeechTranscribe);
  yield* ipc.handle(pasteAsText);
  yield* ipc.handle(revealWindow);
  yield* ipc.handle(allowThreadPopout);
  yield* ipc.handle(revealThreadPopout);
  yield* ipc.handle(syncHtmlFullscreen);
  yield* ipc.handle(probeRemoteEditors);
  yield* ipc.handle(getUpdateState);
  yield* ipc.handle(setUpdateChannel);
  yield* ipc.handle(downloadUpdate);
  yield* ipc.handle(installUpdate);
  yield* ipc.handle(checkForUpdate);
  yield* ipc.handle(getCliCommandState);
  yield* ipc.handle(installCliCommand);
  yield* ipc.handle(uninstallCliCommand);
  // JOCA: V1.2
  yield* ipc.handle(captureChatImage);
  // JOCA: C14
  yield* ipc.handle(getOpenAtLogin);
  // JOCA: C14
  yield* ipc.handle(setOpenAtLogin);
  // JOCA: U2
  yield* ipc.handle(setSystemAudioMuted);
  // JOCA: VOZ-PAUSA
  yield* ipc.handle(setVoicePauseMedia);
  // JOCA: VOZ-PAUSA
  yield* ipc.handle(readVoicePauseStatus);
  // JOCA: U3
  yield* startHistorico();
  // JOCA: U3
  yield* ipc.handle(searchHistorico);
  // JOCA: U3
  yield* ipc.handle(listRecentHistorico);
  // JOCA: U3
  yield* ipc.handle(removeHistoricoEntry);
  // JOCA: U3
  yield* ipc.handle(clearHistorico);
  // JOCA: U3
  yield* ipc.handle(listBookmarks);
  // JOCA: U3
  yield* ipc.handle(addBookmark);
  // JOCA: U3
  yield* ipc.handle(editBookmark);
  // JOCA: U3
  yield* ipc.handle(removeBookmark);
  // JOCA: U3
  yield* ipc.handle(moveBookmark);
  // JOCA: U3
  yield* startCofre();
  // JOCA: U3
  yield* ipc.handle(listarCofre);
  // JOCA: U3
  yield* ipc.handle(mostrarPassword);
  // JOCA: U3
  yield* ipc.handle(editarPassword);
  // JOCA: U3
  yield* ipc.handle(apagarPassword);
  // JOCA: U3
  yield* ipc.handle(esquecerNuncaGuardar);
  yield* ipc.handle(escolherFicheiroPasswords);
  yield* ipc.handle(apagarFicheiroPasswords);
  // JOCA: U3
  yield* ipc.handle(responderOferta);
  // JOCA: U3
  yield* ipc.handle(preencherPorPedido);
  // JOCA: COFRE-SRV
  yield* ipc.handle(assinarAprovacao);
  // JOCA: COFRE-SRV
  yield* ipc.handle(biometriaDaApp);
  // JOCA: ASSIST
  yield* startJanelaAssistente();
  // JOCA: ASSIST
  yield* ipc.handle(syncAssistantWindow);
  // JOCA: ASSIST, JOCA-OLHO
  yield* ipc.handle(setAssistantLayout);
  // JOCA: ASSIST
  yield* ipc.handle(dragAssistantWindow);
  // JOCA: ASSIST
  yield* ipc.handle(openAssistantInMain);
  // JOCA: JOCA-OLHO
  yield* ipc.handle(setAssistantMouseThrough);
  // JOCA: JOCA-OLHO
  yield* ipc.handle(showAssistantMenu);
  // JOCA: JOCA-OLHO
  yield* ipc.handle(readAssistantHotkey);
  for (const previewMethod of PreviewIpc.methods) {
    // Explicit types preserve the error/service union of these heterogeneous preview methods.
    yield* ipc.handle<
      Effect.Error<ReturnType<(typeof PreviewIpc.methods)[number]["handler"]>>,
      Effect.Services<ReturnType<(typeof PreviewIpc.methods)[number]["handler"]>>
    >(previewMethod);
  }
  yield* ipc.handle(PreviewIpc.listBrowserImportSources);
  yield* ipc.handle(PreviewIpc.importBrowserCookies);
  // JOCA: U3
  yield* ipc.handle(importBrowserExtras);
  yield* installJocaAreaIpc;
});
