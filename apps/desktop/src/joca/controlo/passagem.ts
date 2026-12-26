// Enquanto o rato verdadeiro está emprestado, as janelas da app que ficam sempre à frente deixam
// passar os cliques: um clique do agente nunca pode carregar nos botões da própria app.
let passam = false;
const ouvintes = new Set<(passam: boolean) => void>();

export const cliquesPassam = (): boolean => passam;

export function deixarPassarCliques(novo: boolean): void {
  if (novo === passam) return;
  passam = novo;
  for (const ouvinte of ouvintes) ouvinte(novo);
}

export function ouvirPassagem(ouvinte: (passam: boolean) => void): () => void {
  ouvintes.add(ouvinte);
  return () => void ouvintes.delete(ouvinte);
}
