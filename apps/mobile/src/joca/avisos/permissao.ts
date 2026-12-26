// Joca Studio (ROT): se este telemóvel pode mostrar um aviso, para o servidor não o escolher sozinho
// quando não pode. O iOS ainda não mostra os avisos do JOCA, por isso nunca diz que sim.
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import * as Notifications from "expo-notifications";
import Storage from "expo-sqlite/kv-store";
import { useState } from "react";
import { Platform } from "react-native";

import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import { appAtomRegistry } from "../../state/atom-registry";
import { passoDosAvisos, type PermissaoDosAvisos } from "./logica";

function daResposta(resposta: {
  readonly status: string;
  readonly canAskAgain: boolean;
}): PermissaoDosAvisos {
  // `status`, not `granted`: it is also "denied" when the app's notifications are switched off.
  if (resposta.status === "granted") return "permitida";
  return resposta.canAskAgain ? "porPedir" : "recusada";
}

const ler = () =>
  Notifications.getPermissionsAsync().then(daResposta, (error: unknown): PermissaoDosAvisos => {
    console.warn("[joca-avisos] permission read failed", error);
    return "porPedir";
  });

/** Read again each time the app returns: the person can change it in the system settings. */
export const permissaoDosAvisosAtom = makePermissionStatusAtom<PermissaoDosAvisos>({
  label: "mobile:joca-avisos-permission",
  initial: "aLer",
  read: ler,
});

const CHAVE_DO_CONVITE = "joca.avisos.convidado";

/** Already asked, or shown the step that asks: never invited again. */
export const jaConvidado = (): boolean => Storage.getItemSync(CHAVE_DO_CONVITE) === "1";
export const marcarConvidado = (): void => Storage.setItemSync(CHAVE_DO_CONVITE, "1");

/**
 * Android 13+ only shows its prompt once a notification channel exists: `configurarJocaNativo` makes
 * the alarms' one when the app starts.
 */
export const pedirPermissao = (): Promise<PermissaoDosAvisos> => {
  marcarConvidado();
  return Notifications.requestPermissionsAsync().then(daResposta, ler);
};

/** Asking from a screen: what it should show, and the request itself. */
export function usePedirAvisos() {
  const permissao = useAtomValue(permissaoDosAvisosAtom);
  const setPermissao = useAtomSet(permissaoDosAvisosAtom);
  const [pedida, setPedida] = useState(false);
  return {
    permissao,
    passo: passoDosAvisos(Platform.OS === "android", permissao, pedida),
    pedir: () =>
      void pedirPermissao().then((dada) => {
        setPedida(true);
        setPermissao(dada);
      }),
  };
}

export const podeAvisar = (): boolean =>
  Platform.OS === "android" && appAtomRegistry.get(permissaoDosAvisosAtom) === "permitida";

export function seguirPermissao(): void {
  appAtomRegistry.mount(permissaoDosAvisosAtom);
}
