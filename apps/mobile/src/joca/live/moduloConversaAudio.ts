// JOCA: VOZ-LIVE — o microfone da conversa (módulo `modules/joca-conversa-audio`): PCM 16 kHz de um
// canal, com o cancelamento de eco do telemóvel quando ele o tem.
import { requireOptionalNativeModule, type NativeModule } from "expo";

export interface EntradaDeAudio {
  readonly uid: string;
  readonly name: string;
  readonly type: string;
}

/** Porque é que o sistema parou a escuta. */
export type MotivoDaParagem = "chamada" | "microfone";

export type ModuloConversaAudio = InstanceType<
  typeof NativeModule<{
    aoOuvir(evento: { readonly pcm: ArrayBuffer }): void;
    aoParar(evento: { readonly motivo: MotivoDaParagem }): void;
  }>
> & {
  entradas(): ReadonlyArray<EntradaDeAudio>;
  iniciar(microfone: string | null): Promise<{ readonly ecoCancelado: boolean }>;
  parar(): Promise<void>;
  /** Fecha o microfone e devolve o som do telemóvel à app e às outras apps. */
  largar(): Promise<void>;
};

/** Null numa app instalada antes de existir o módulo: o botão da conversa não aparece. */
export const moduloConversaAudio =
  requireOptionalNativeModule<ModuloConversaAudio>("JocaConversaAudio");
