// Joca Studio (ROT): a ponte para `JocaAvisos.kt` no módulo nativo do T3 (só Android). Diz-lhe o esquema
// da app, para as notificações dos avisos abrirem `<scheme>://joca/avisos?id=…`.
import { requireOptionalNativeModule } from "expo";
import Constants from "expo-constants";
import { Platform } from "react-native";

interface JocaNativo {
  configureJoca?(scheme: string): void;
  showJoca?(data: Readonly<Record<string, string>>): void;
  dismissJoca?(ids: ReadonlyArray<string>): void;
  takeJocaCode?(id: string, code: string): boolean;
}

const native =
  Platform.OS === "android"
    ? requireOptionalNativeModule<JocaNativo>("T3AgentNotifications")
    : null;

/** O mesmo esquema que o T3 usa nas suas notificações. */
export function esquemaDaApp(): string {
  const scheme = Constants.expoConfig?.scheme;
  return (Array.isArray(scheme) ? scheme[0] : scheme) ?? "t3code";
}

/** O canal dos alarmes, criado pelo nativo: toca como um despertador. */
export const CANAL_DOS_ALARMES = "joca-alarmes";

/**
 * A mesma notificação que o push faz, com os botões, e que sai quando o aviso é respondido. `false`
 * quando a app instalada é de antes disto.
 */
export function mostrarNoNativo(data: Readonly<Record<string, string>>): boolean {
  if (native?.showJoca === undefined) return false;
  native.showJoca(data);
  return true;
}

/** Tira do ecrã as notificações do nativo. */
export function fecharNoNativo(ids: ReadonlyArray<string>): void {
  native?.dismissJoca?.(ids);
}

/** Se o código é o do botão da notificação que este telemóvel fez. Vale uma vez. */
export function gastarCodigo(id: string, codigo: string): boolean {
  return native?.takeJocaCode?.(id, codigo) === true;
}

export function configurarJocaNativo(): void {
  native?.configureJoca?.(esquemaDaApp());
}
