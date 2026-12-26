/** What is being written over a saved text, and that text as it was when the writing started. */
export interface Edicao {
  readonly base: string;
  readonly texto: string;
}

const mudou = (edicao: Edicao | null, guardado: string): edicao is Edicao =>
  edicao !== null && edicao.texto !== guardado;

/** Writing starts over from what is saved now, unless there is unsaved text to keep comparing. */
export const escrever = (anterior: Edicao | null, guardado: string, texto: string): Edicao => ({
  base: mudou(anterior, guardado) ? anterior.base : guardado,
  texto,
});

/** `conflito`: the saved text changed on another device while this one was being written. */
export const lerEdicao = (edicao: Edicao | null, guardado: string) => ({
  valor: edicao?.texto ?? guardado,
  mudou: mudou(edicao, guardado),
  conflito: mudou(edicao, guardado) && edicao.base !== guardado,
});
