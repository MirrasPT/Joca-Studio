// JOCA: VOZ-LIVE — what of a shared screen reaches the chat. A picture only leaves with something
// the person said: the one of now when it changed or they point at something, and what flashed past
// meanwhile. Never by itself, which would start a turn at every change.

/** The size the pictures are compared at. */
export const COMPARACAO = { largura: 160, altura: 90 } as const;
export const TETO_DE_IMAGENS_POR_MINUTO = 6;
const IMAGENS_POR_PEDIDO = 3;

/** A value of the small picture is different past this much, out of 255. */
const CELULA_MUDOU = 16;
/** Shares of different values: the same picture, one that stopped moving, and a real change. */
const IGUAL = 0.001;
const PARADO = 0.005;
const MUDOU = 0.08;
/** The pointer moved, as a share of the picture. */
const PONTEIRO_MUDOU = 0.02;

const APONTA =
  /(?<![\p{L}\p{N}])(?:aqui|ali|isto|isso|aquilo|estes?|estas?|esses?|essas?|aqueles?|aquelas?|olha|vê|this|that|these|those|here|there|look)(?![\p{L}\p{N}])/iu;

/** The sentence points at something on the screen. */
export const aponta = (texto: string) => APONTA.test(texto);

const GESTORES =
  /1password|bitwarden|keepass|lastpass|dashlane|nordpass|proton ?pass|enpass|roboform|keychain|keeper password|gestor de palavras-passe|password manager/;
const GESTORES_DO_SISTEMA =
  /^(?:passwords|palavras-passe|senhas|credential manager|gestor de credenciais|gerenciador de credenciais)$/;

/** A password manager, by the name of its program or window. Its picture is never shared. */
export function eGestorDePasswords(nome: string): boolean {
  const limpo = nome.trim().toLowerCase();
  return GESTORES.test(limpo) || GESTORES_DO_SISTEMA.test(limpo);
}

export interface Ponto {
  readonly x: number;
  readonly y: number;
}

/** The share of values that differ between two pictures of the same size. */
function diferenca(a: Uint8Array, b: Uint8Array): number {
  let diferentes = 0;
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs(a[i]! - (b[i] ?? 0)) > CELULA_MUDOU) diferentes += 1;
  }
  return a.length === 0 ? 0 : diferentes / a.length;
}

export function criarEscolhaDeImagens<Imagem>() {
  let enviada: Uint8Array | null = null;
  let ponteiroEnviado: Ponto | null = null;
  let primeira: Uint8Array | null = null;
  let anterior: Uint8Array | null = null;
  let guardadas: Array<{ readonly imagem: Imagem; readonly vista: Uint8Array }> = [];
  let saidas: Array<number> = [];

  return {
    /** A periodic look. True when the screen changed for real and settled: keep its picture. */
    mudou(vista: Uint8Array): boolean {
      const parado = anterior !== null && diferenca(anterior, vista) <= PARADO;
      anterior = vista;
      primeira ??= vista;
      return parado && diferenca(guardadas.at(-1)?.vista ?? enviada ?? primeira, vista) > MUDOU;
    },
    guardar(imagem: Imagem, vista: Uint8Array): void {
      guardadas = [...guardadas, { imagem, vista }].slice(1 - IMAGENS_POR_PEDIDO);
    },
    /** What goes with something said: the kept pictures, oldest first, and whether now goes too. */
    perguntar(pedido: {
      readonly vista: Uint8Array;
      readonly aponta: boolean;
      readonly ponteiro: Ponto | null;
      readonly hora: number;
    }): { readonly antes: ReadonlyArray<Imagem>; readonly agora: boolean } {
      const { vista, ponteiro, hora } = pedido;
      saidas = saidas.filter((saida) => hora - saida < 60_000);
      const livres = Math.max(0, TETO_DE_IMAGENS_POR_MINUTO - saidas.length);
      const apontaOutroSitio =
        pedido.aponta &&
        ponteiro !== null &&
        (ponteiroEnviado === null ||
          Math.hypot(ponteiro.x - ponteiroEnviado.x, ponteiro.y - ponteiroEnviado.y) >
            PONTEIRO_MUDOU);
      const agora =
        livres > 0 && (enviada === null || diferenca(enviada, vista) > IGUAL || apontaOutroSitio);
      const novas = guardadas.filter(
        (guardada) =>
          diferenca(guardada.vista, vista) > IGUAL &&
          (enviada === null || diferenca(enviada, guardada.vista) > IGUAL),
      );
      const lugares = Math.min(IMAGENS_POR_PEDIDO, livres) - (agora ? 1 : 0);
      const antes = novas.slice(Math.max(0, novas.length - lugares)).map(({ imagem }) => imagem);
      guardadas = [];
      if (agora) {
        enviada = vista;
        ponteiroEnviado = ponteiro;
      }
      saidas.push(...Array<number>(antes.length + (agora ? 1 : 0)).fill(hora));
      return { antes, agora };
    },
  };
}
