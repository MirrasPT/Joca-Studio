// Joca Studio (COFRE-SRV): a chave P-256 com que este telemóvel aprova pagamentos (`T3NativeControls`, como
// `connection/dpop.ts`). A privada vive no SecureStore com `requireAuthentication: true`: no Android ler ou
// escrever pede a biometria (docs.expo.dev/versions/latest/sdk/securestore, verificado 2026-12-01; não corre
// no Expo Go). Só Android provado nesta onda.
import type { EnvironmentId, P256PublicJwk } from "@t3tools/contracts";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Result from "effect/Result";
import * as Device from "expo-device";
import * as SecureStore from "expo-secure-store";
import { getMessages, msg } from "gt-react-native";
import { Platform } from "react-native";

import {
  type AprovadorLocal,
  assinarComBiometria,
  chaveDoAprovador,
  inscreverComBiometria,
  lerAprovadorLocal,
} from "./logica";
import { inscreverAprovador } from "./rpc";

interface NativeKeys {
  /** 32 bytes da privada seguidos dos 65 da pública não comprimida. */
  generateDpopKey(): Promise<Uint8Array>;
  /** ES256 sobre os bytes dados, como r‖s de 64 bytes. */
  signDpop(privateKey: Uint8Array, signingInput: Uint8Array): Promise<Uint8Array>;
}

// Tardio, como `dpop.ts`: carregar `expo` no topo parte os testes em Node.
const nativo = async () =>
  (await import("expo")).requireNativeModule<NativeKeys>("T3NativeControls");

interface PrivadaJwk extends P256PublicJwk {
  readonly d: string;
}

async function parDeChaves(bytes: Uint8Array): Promise<{
  readonly privada: string;
  readonly publica: P256PublicJwk;
}> {
  const publica = bytes.slice(32);
  if (bytes.length !== 97 || publica[0] !== 0x04) {
    throw new Error((await getMessages())(msg("Couldn't approve")));
  }
  const jwk: P256PublicJwk = {
    kty: "EC",
    crv: "P-256",
    x: Base64Url.encode(publica.slice(1, 33)),
    y: Base64Url.encode(publica.slice(33, 65)),
  };
  const privada: PrivadaJwk = { ...jwk, d: Base64Url.encode(bytes.slice(0, 32)) };
  return { privada: JSON.stringify(privada), publica: jwk };
}

const comBiometria = (authenticationPrompt: string) =>
  ({ requireAuthentication: true, authenticationPrompt }) as const;

export async function lerAprovadorGuardado(
  environmentId: EnvironmentId,
): Promise<AprovadorLocal | null> {
  try {
    return lerAprovadorLocal(await SecureStore.getItemAsync(chaveDoAprovador(environmentId).id));
  } catch {
    return null;
  }
}

/** Inscreve este telemóvel no cofre de `environmentId`; o computador autoriza depois com biometria. */
export function ativarAprovador(environmentId: EnvironmentId) {
  const chaves = chaveDoAprovador(environmentId);
  return inscreverComBiometria({
    biometria: () => SecureStore.canUseBiometricAuthentication(),
    gerarChave: async () => parDeChaves(await (await nativo()).generateDpopKey()),
    guardarPrivada: async (privada) =>
      SecureStore.setItemAsync(
        chaves.privada,
        privada,
        comBiometria((await getMessages())(msg("Use this phone to approve payments"))),
      ),
    inscrever: (publicKeyJwk) =>
      inscreverAprovador(environmentId, {
        label: Device.modelName?.trim() || (Platform.OS === "ios" ? "iPhone" : "Android"),
        platform: Platform.OS === "ios" ? "ios" : "android",
        publicKeyJwk,
      }),
    guardarId: (local) => SecureStore.setItemAsync(chaves.id, JSON.stringify(local)),
  });
}

/** Assina o desafio de um pagamento depois da impressão digital (o pedido mostra o resumo). */
export function assinarAprovacao(environmentId: EnvironmentId, challenge: string) {
  const chaves = chaveDoAprovador(environmentId);
  return assinarComBiometria(challenge, {
    deviceId: async () => (await lerAprovadorGuardado(environmentId))?.deviceId ?? null,
    lerPrivada: (prompt) => SecureStore.getItemAsync(chaves.privada, comBiometria(prompt)),
    assinar: async (privada, texto) => {
      const jwk = JSON.parse(privada) as Partial<PrivadaJwk>;
      const d = typeof jwk.d === "string" ? Result.getOrThrow(Base64Url.decode(jwk.d)) : null;
      if (d === null || d.length !== 32)
        throw new Error((await getMessages())(msg("Couldn't approve")));
      const assinatura = await (await nativo()).signDpop(d, new TextEncoder().encode(texto));
      return Base64Url.encode(assinatura);
    },
    esquecer: async () => {
      await SecureStore.deleteItemAsync(chaves.id);
    },
  });
}
