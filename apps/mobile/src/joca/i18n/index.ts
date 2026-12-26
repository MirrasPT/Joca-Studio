// Joca Studio (app de telemóvel): língua. Dono: frente «língua» (M-C10). Só English e pt-PT; sem escolha
// gravada, a do telemóvel. A língua gravada pelo T3 copia-se para a chave síncrona de
// `texto.ts`; se mudar, a app recarrega depois de o T3 a gravar (os textos ficam fixos durante a sessão).
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { reloadAppAsync } from "expo";
import Storage from "expo-sqlite/kv-store";

import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { CHAVE_LINGUA, linguaDaSessao, linguaDe, type Lingua } from "./texto";

let guardada: string | null = null;
function guardar(lingua: Lingua): void {
  if (guardada === lingua) return;
  try {
    Storage.setItemSync(CHAVE_LINGUA, lingua);
    guardada = lingua;
  } catch (erro) {
    console.warn("[joca-i18n] não foi possível guardar a língua", erro);
  }
}

/** Recarrega quando o T3 acabar de gravar a escolha (recarregar antes perdia-a); no máximo 3 s depois. */
function recarregarDepoisDeGravar(): void {
  let feito = false;
  const recarregar = () => {
    if (feito) return;
    feito = true;
    clearTimeout(limite);
    void reloadAppAsync("Joca Studio: língua");
  };
  const limite = setTimeout(recarregar, 3_000);
  // Uma gravação vazia passa pelo mesmo trinco das preferências: acaba depois da do T3 em curso.
  void runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    { transform: () => ({}) },
    { reportFailure: false },
  ).then(recarregar);
}

let iniciado = false;

export function startJocaI18n(): void {
  if (iniciado) return;
  iniciado = true;
  let aRecarregar = false;
  appAtomRegistry.subscribe(
    mobilePreferencesAtom,
    (resultado) => {
      // Só decide com as preferências lidas do disco: antes disso, falta a escolha.
      if (!AsyncResult.isSuccess(resultado)) return;
      const lingua = linguaDe(resultado.value.language);
      guardar(lingua);
      if (lingua !== linguaDaSessao() && !aRecarregar) {
        aRecarregar = true;
        recarregarDepoisDeGravar();
      }
    },
    { immediate: true },
  );
}
