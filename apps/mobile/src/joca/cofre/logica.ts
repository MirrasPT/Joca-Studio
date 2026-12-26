// Joca Studio (COFRE-SRV): o telemóvel como aparelho que aprova pagamentos (puros, sem Expo). O desafio é o
// texto que o servidor escreveu (`joca-cofre-aprovacao-v1`, 5 linhas); só se assina depois da biometria, e
// sem biometria não há caminho para `joca.approverEnroll`.
import type { JocaPaymentView, JocaVaultStatus, P256PublicJwk } from "@t3tools/contracts";
import { getMessages, msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

export const PREFIXO_DO_DESAFIO = "joca-cofre-aprovacao-v1";

export interface Desafio {
  readonly tipo: "pagamento" | "aparelho" | "cofre";
  readonly id: string;
  readonly resumo: string;
}

/** As 5 linhas do desafio, ou `null` (outro prefixo, linhas a mais ou a menos, campo vazio). */
export function lerDesafio(texto: string): Desafio | null {
  const linhas = texto.split("\n");
  if (linhas.length !== 5) return null;
  const [prefixo, tipo, id, resumo, nonce] = linhas as [string, string, string, string, string];
  if (prefixo !== PREFIXO_DO_DESAFIO) return null;
  if (tipo !== "pagamento" && tipo !== "aparelho" && tipo !== "cofre") return null;
  if (id.trim() === "" || resumo.trim() === "" || nonce.trim() === "") return null;
  return { tipo, id, resumo };
}

/** O que o telemóvel guarda sem biometria (o id do aparelho e até quando a inscrição espera). */
export interface AprovadorLocal {
  readonly deviceId: string;
  readonly expiresAt: string;
}

export function lerAprovadorLocal(texto: string | null): AprovadorLocal | null {
  if (texto === null) return null;
  try {
    const valor = JSON.parse(texto) as Partial<AprovadorLocal>;
    return typeof valor.deviceId === "string" && typeof valor.expiresAt === "string"
      ? { deviceId: valor.deviceId, expiresAt: valor.expiresAt }
      : null;
  } catch {
    return null;
  }
}

export type EstadoDoAprovador =
  /** O cofre não está aberto nesta máquina: aqui não se paga nem se inscreve. */
  | "semCofre"
  /** Pode inscrever-se (nunca se inscreveu, ou a inscrição expirou, foi recusada ou tirada). */
  | "inativo"
  /** Inscrito, à espera de que o computador autorize. */
  | "aEspera"
  | "ativo";

export function estadoDoAprovador(
  status: Pick<JocaVaultStatus, "state" | "host" | "approvers"> | null,
  local: AprovadorLocal | null,
  agoraMs: number = Date.now(),
): EstadoDoAprovador {
  if (status === null || status.state !== "open" || status.host !== null) return "semCofre";
  if (local === null) return "inativo";
  if (status.approvers.some((aprovador) => aprovador.id === local.deviceId)) return "ativo";
  const expira = Date.parse(local.expiresAt);
  return Number.isFinite(expira) && expira > agoraMs ? "aEspera" : "inativo";
}

/** As linhas que o ecrã mostra antes de aprovar: o servidor é a fonte, o JOCA só indicou a loja. */
export function textoDoPagamento(
  view: Pick<JocaPaymentView, "amountText" | "pageHost" | "merchant" | "card" | "destinations">,
  resolve: MessageResolver = mSource,
): {
  readonly titulo: string;
  readonly cartao: string;
  readonly destinos: string;
  readonly loja: string;
} {
  const curto = `${view.card.brand} ••${view.card.last4}`;
  return {
    titulo: resolve(msg`${{ amount: view.amountText }} on ${{ host: view.pageHost }}`),
    cartao: view.card.label === "" ? curto : `${view.card.label} · ${curto}`,
    destinos: resolve(msg`Card details go to: ${{ origins: view.destinations.join(", ") }}`),
    loja: resolve(msg`Shop named by the assistant: ${{ name: view.merchant }}`),
  };
}

/** Chaves do SecureStore: só letras, dígitos, «.», «-» e «_». */
export function chaveDoAprovador(environmentId: string): {
  readonly privada: string;
  readonly id: string;
} {
  const limpo = environmentId.replace(/[^A-Za-z0-9._-]/g, "_");
  return { privada: `joca.aprovador.${limpo}`, id: `joca.aprovador.id.${limpo}` };
}

export type Falhou = { readonly ok: false; readonly error: string };

/**
 * Inscrever este telemóvel. Sem biometria não gera chave nem chama o servidor. A privada guarda-se com
 * biometria ANTES de pedir ao servidor; o id guarda-se só depois de o servidor aceitar.
 */
export async function inscreverComBiometria(deps: {
  readonly biometria: () => boolean;
  readonly gerarChave: () => Promise<{ readonly privada: string; readonly publica: P256PublicJwk }>;
  readonly guardarPrivada: (privada: string) => Promise<void>;
  readonly inscrever: (publica: P256PublicJwk) => Promise<
    | {
        readonly _tag: "Success";
        readonly value: { readonly deviceId: string; readonly expiresAt: string };
      }
    | { readonly _tag: "Failure"; readonly error: string }
  >;
  readonly guardarId: (local: AprovadorLocal) => Promise<void>;
}): Promise<{ readonly ok: true; readonly local: AprovadorLocal } | Falhou> {
  const m = await getMessages();
  if (!deps.biometria()) {
    return {
      ok: false,
      error: m(msg`No biometrics on this device, so it can't approve payments.`),
    };
  }
  try {
    const { privada, publica } = await deps.gerarChave();
    await deps.guardarPrivada(privada);
    const resultado = await deps.inscrever(publica);
    if (resultado._tag === "Failure") return { ok: false, error: resultado.error };
    const local = { deviceId: resultado.value.deviceId, expiresAt: resultado.value.expiresAt };
    await deps.guardarId(local);
    return { ok: true, local };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/** Assinar um desafio: lê-lo primeiro (outro prefixo → nem pede a impressão digital), depois a chave com biometria. */
export async function assinarComBiometria(
  challenge: string,
  deps: {
    readonly deviceId: () => Promise<string | null>;
    /** Pede a impressão digital com `prompt`; `null` se a chave já não existe (biometria mudou). */
    readonly lerPrivada: (prompt: string) => Promise<string | null>;
    readonly assinar: (privada: string, texto: string) => Promise<string>;
    readonly esquecer: () => Promise<void>;
  },
): Promise<
  | { readonly ok: true; readonly proof: { readonly deviceId: string; readonly signature: string } }
  | Falhou
> {
  const m = await getMessages();
  const desafio = lerDesafio(challenge);
  if (desafio === null) return { ok: false, error: m(msg`Couldn't approve`) };
  try {
    const deviceId = await deps.deviceId();
    if (deviceId === null) {
      return { ok: false, error: m(msg`Use this phone to approve payments`) };
    }
    const privada = await deps.lerPrivada(m(msg`Approve: ${{ summary: desafio.resumo }}`));
    if (privada === null) {
      await deps.esquecer();
      return { ok: false, error: m(msg`Use this phone to approve payments`) };
    }
    return { ok: true, proof: { deviceId, signature: await deps.assinar(privada, challenge) } };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

export function rotuloDoCofre(status: JocaVaultStatus, resolve: MessageResolver = mSource): string {
  const name = status.host?.label ?? "";
  switch (status.state) {
    case "open":
      return resolve(msg`Unlocked`);
    case "noKey":
      return resolve(msg`No key: open the desktop app on this machine.`);
    case "unreadable":
      return resolve(msg`Unreadable: the key doesn't match. Nothing was overwritten.`);
    case "remote":
      return resolve(msg`Kept on ${{ name }}`);
    case "remoteUnavailable":
      return resolve(msg`${{ name }} is not reachable`);
  }
}

/** Why the codes and PINs are not listed here; null when this machine keeps the vault and it is open. */
export function porqueNaoHaItens(
  status: Pick<JocaVaultStatus, "state" | "host">,
): "noutraMaquina" | "semAcesso" | "semChave" | "ilegivel" | null {
  if (status.host !== null) {
    return status.state === "remoteUnavailable" ? "semAcesso" : "noutraMaquina";
  }
  if (status.state === "noKey") return "semChave";
  return status.state === "unreadable" ? "ilegivel" : null;
}
