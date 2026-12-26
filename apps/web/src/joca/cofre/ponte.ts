// Joca Studio — U3: cofre de palavras-passe pela ponte `jocaDesktop` (só na app de computador; na
// web e no telemóvel `cofreDisponivel()` é falso). Nada daqui recebe uma palavra-passe, exceto
// `showSavedPassword`, que o processo principal só responde depois de o dono confirmar.

export interface EntradaCofre {
  readonly id: string;
  readonly origin: string;
  readonly username: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly lastUsedAt?: number;
}

export interface ListaCofre {
  readonly estado: "pronto" | "indisponivel" | "ilegivel" | "corrompido";
  readonly detalhe?: string;
  readonly entradas: ReadonlyArray<EntradaCofre>;
  readonly nunca: ReadonlyArray<string>;
}

export interface OfertaCofre {
  readonly ofertaId: string;
  readonly origin: string;
  readonly username: string;
  readonly atualizar: boolean;
  readonly expiraEmMs: number;
}

export interface SugestaoCofre {
  readonly guestId: number;
  readonly origin: string;
  readonly contas: ReadonlyArray<{ readonly id: string; readonly username: string }>;
}

export type ResultadoPreencher =
  | { readonly ok: true; readonly username: string }
  | { readonly ok: false; readonly reason: string };

interface JocaCofreBridge {
  readonly listSavedPasswords: () => Promise<unknown>;
  readonly showSavedPassword: (input: { readonly id: string }) => Promise<unknown>;
  readonly editSavedPassword: (input: {
    readonly id: string;
    readonly username?: string;
    readonly password?: string;
  }) => Promise<unknown>;
  readonly removeSavedPassword: (input: { readonly id: string }) => Promise<unknown>;
  readonly forgetNeverSaveSite: (input: { readonly origin: string }) => Promise<unknown>;
  /** Opens a file picker in the main process and reads the file picked (base64). */
  readonly chooseImportFile?: () => Promise<
    | { readonly estado: "cancelado" }
    | { readonly estado: "grande" }
    | {
        readonly estado: "escolhido";
        readonly ficheiro: string;
        readonly nome: string;
        readonly content: string;
      }
  >;
  readonly deleteImportFile?: (input: {
    readonly ficheiro: string;
  }) => Promise<{ readonly apagado: boolean }>;
  readonly answerPasswordOffer: (input: {
    readonly ofertaId: string;
    readonly escolha: "guardar" | "agora-nao" | "nunca";
  }) => Promise<unknown>;
  readonly fillSavedPassword: (input: {
    readonly guestId: number;
    readonly id: string;
  }) => Promise<unknown>;
  readonly onPasswordOffer: (listener: (oferta: OfertaCofre) => void) => () => void;
  readonly onPasswordSuggestion: (listener: (sugestao: SugestaoCofre) => void) => () => void;
  // COFRE-SRV: aprovar pagamentos e aparelhos. Opcionais: a página das palavras-passe não precisa deles.
  readonly signJocaApproval?: (input: { readonly challenge: string }) => Promise<AssinaturaCofre>;
  readonly jocaBiometrics?: () => Promise<BiometriaCofre>;
}

/** A assinatura ES256 (base64url de r‖s) que o processo principal faz depois da biometria. */
export interface AssinaturaCofre {
  readonly deviceId: string;
  readonly signature: string;
}

export interface BiometriaCofre {
  readonly available: boolean;
  readonly kind: "touchId" | "windowsHello" | null;
}

export type PonteDeAprovacao = Required<
  Pick<JocaCofreBridge, "signJocaApproval" | "jocaBiometrics">
>;

/** Assinar e saber a biometria: só na app de computador (a web num browser comum não aprova). */
export function ponteDeAprovacao(): PonteDeAprovacao | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = (window as unknown as { jocaDesktop?: Partial<JocaCofreBridge> }).jocaDesktop;
  return typeof candidate?.signJocaApproval === "function" &&
    typeof candidate.jocaBiometrics === "function"
    ? (candidate as PonteDeAprovacao)
    : undefined;
}

const METODOS = [
  "listSavedPasswords",
  "showSavedPassword",
  "editSavedPassword",
  "removeSavedPassword",
  "forgetNeverSaveSite",
  "answerPasswordOffer",
  "fillSavedPassword",
  "onPasswordOffer",
  "onPasswordSuggestion",
] as const;

export function cofre(): JocaCofreBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const candidate = (window as unknown as { jocaDesktop?: Partial<JocaCofreBridge> }).jocaDesktop;
  return candidate && METODOS.every((metodo) => typeof candidate[metodo] === "function")
    ? (candidate as JocaCofreBridge)
    : undefined;
}

export const cofreDisponivel = (): boolean => cofre() !== undefined;

/** O motivo que o processo principal pôs no erro (`joca-cofre:<motivo> <detalhe>`). */
export function motivoDoErro(error: unknown): {
  readonly motivo: string;
  readonly detalhe?: string;
} {
  const texto = error instanceof Error ? error.message : String(error);
  const encontrado = /joca-cofre:([a-z-]+)(?: (.+))?/.exec(texto);
  if (!encontrado) return { motivo: "desconhecido", detalhe: texto };
  return encontrado[2] === undefined
    ? { motivo: encontrado[1]! }
    : { motivo: encontrado[1]!, detalhe: encontrado[2] };
}
