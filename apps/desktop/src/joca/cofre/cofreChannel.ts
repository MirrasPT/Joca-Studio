// Joca Studio — U3: canais do cofre de palavras-passe. Partilhados pelo processo principal, pelo
// preload da app (`preloadBridge.ts`) e pelo preload do convidado (`convidado.ts`).

// Convidado → principal. A origem nunca vem da página: o principal lê-a do frame que enviou.
export const JOCA_COFRE_SUBMETIDO_CHANNEL = "joca:cofre-submetido";
export const JOCA_COFRE_FOCO_CHANNEL = "joca:cofre-foco";
export const JOCA_COFRE_PREENCHIDO_CHANNEL = "joca:cofre-preenchido";
// Principal → convidado: o único caminho por onde uma palavra-passe sai do principal sem pedido do dono.
export const JOCA_COFRE_PREENCHER_CHANNEL = "joca:cofre-preencher";
// Principal → app (sem palavras-passe).
export const JOCA_COFRE_OFERTA_CHANNEL = "joca:cofre-oferta";
export const JOCA_COFRE_SUGESTAO_CHANNEL = "joca:cofre-sugestao";
// App → principal (`ipc.handle`, só remetentes de confiança).
export const JOCA_COFRE_LISTAR_CHANNEL = "joca:cofre-listar";
export const JOCA_COFRE_MOSTRAR_CHANNEL = "joca:cofre-mostrar";
export const JOCA_COFRE_EDITAR_CHANNEL = "joca:cofre-editar";
export const JOCA_COFRE_APAGAR_CHANNEL = "joca:cofre-apagar";
export const JOCA_COFRE_ESQUECER_NUNCA_CHANNEL = "joca:cofre-esquecer-nunca";
export const JOCA_COFRE_RESPONDER_OFERTA_CHANNEL = "joca:cofre-responder-oferta";
export const JOCA_COFRE_PREENCHER_PEDIDO_CHANNEL = "joca:cofre-preencher-pedido";
export const JOCA_COFRE_ESCOLHER_FICHEIRO_CHANNEL = "joca:cofre-escolher-ficheiro";
export const JOCA_COFRE_APAGAR_FICHEIRO_CHANNEL = "joca:cofre-apagar-ficheiro";
// COFRE-SRV: App → principal. Aprovar pagamentos e aparelhos (assinatura só depois da biometria).
export const JOCA_COFRE_ASSINAR_CHANNEL = "joca:cofre-assinar";
export const JOCA_COFRE_BIOMETRIA_CHANNEL = "joca:cofre-biometria";
