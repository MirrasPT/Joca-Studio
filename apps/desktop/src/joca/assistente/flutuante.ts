// Joca Studio — JOCA-OLHO: as opções da janela transparente do JOCA, as regras do clique-através e
// os tipos que a ponte partilha com a web (`apps/web/src/joca/assistente/ponte.ts`). Sem Electron,
// para se testar. Fontes (Electron 44, verificado 2026-12-01): `transparent` só sem moldura no
// Windows; `setIgnoreMouseEvents` com `forward` só no Windows e no macOS.
import * as Schema from "effect/Schema";

type OpcoesDaJanela = Pick<
  Electron.BrowserWindowConstructorOptions,
  | "transparent"
  | "frame"
  | "hasShadow"
  | "backgroundColor"
  | "resizable"
  | "minimizable"
  | "maximizable"
  | "fullscreenable"
  | "alwaysOnTop"
  | "skipTaskbar"
  | "autoHideMenuBar"
  | "thickFrame"
  | "type"
>;

/** Só o olho e os balões se veem: sem moldura, sem sombra do sistema e com o fundo a zero. */
export function opcoesDaJanela(platform: NodeJS.Platform): OpcoesDaJanela {
  return {
    transparent: true,
    frame: false,
    hasShadow: false,
    backgroundColor: "#00000000",
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    autoHideMenuBar: true,
    ...(platform === "win32" ? { thickFrame: false } : {}),
    ...(platform === "darwin" ? { type: "panel" } : {}),
  };
}

/** Sem `forward` (Linux) a janela não saberia quando voltar a apanhar o rato: nunca atravessa. */
export function podeAtravessar(platform: NodeJS.Platform): boolean {
  return platform === "win32" || platform === "darwin";
}

/** A janela nasce a deixar passar o rato; o renderer pede o contrário quando o rato entra no olho. */
export const ATRAVESSAR_INICIAL = true;

export function pedidoDeRato(
  atravessar: boolean,
  platform: NodeJS.Platform,
): { readonly ignore: boolean; readonly forward: boolean } {
  if (!podeAtravessar(platform)) return { ignore: false, forward: false };
  return { ignore: atravessar, forward: atravessar };
}

const Id = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200));

/** O que a janela flutuante pede à principal para abrir. */
export const AlvoNaPrincipal = Schema.Union([
  Schema.Struct({ tipo: Schema.Literal("chat") }),
  Schema.Struct({ tipo: Schema.Literal("avisos"), aba: Schema.Literals(["avisos", "atividade"]) }),
  Schema.Struct({ tipo: Schema.Literal("memoria") }),
  /** environmentId null = the machine JOCA lives on (as `JocaNotice.target` and `JocaWorker`). */
  Schema.Struct({ tipo: Schema.Literal("fio"), environmentId: Schema.NullOr(Id), threadId: Id }),
]);
export type AlvoNaPrincipal = typeof AlvoNaPrincipal.Type;

/** Um item do menu nativo do olho, com o rótulo já traduzido pelo renderer. */
export const ItemDoMenu = Schema.Struct({
  id: Schema.Literals(["abrirChat", "avisos", "atividade", "memoria"]),
  label: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(80)),
  enabled: Schema.Boolean,
});
export type ItemDoMenu = typeof ItemDoMenu.Type;

export const PedidoDeMenu = Schema.Struct({
  items: Schema.Array(ItemDoMenu).check(Schema.isMaxLength(6)),
});
export type PedidoDeMenu = typeof PedidoDeMenu.Type;
