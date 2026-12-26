// Joca Studio — frente «ds-desktop» (B3.13): ícone da app em desenvolvimento (Dock, janela) = olho JOCA.
// Os ficheiros estão em `joca/marca/icones/` (cópias do pacote da marca); a app empacotada usa os que o
// build põe em `resources/` (scripts/lib/brand-assets.ts).
const ICONES_JOCA = {
  "blueprint-windows.ico": "joca-app.ico",
  "t3-black-windows.ico": "joca-app.ico",
  "blueprint-macos-1024.png": "joca-macos-1024.png",
  "black-macos-1024.png": "joca-macos-1024.png",
  "blueprint-universal-1024.png": "joca-1024.png",
  "black-universal-1024.png": "joca-1024.png",
} as const;

/** Caminho do ícone da marca JOCA na árvore do código para um nome de ícone do T3. */
export function jocaIconeDaArvore(
  join: (...partes: string[]) => string,
  rootDir: string,
  nomeT3: keyof typeof ICONES_JOCA,
): string {
  return join(rootDir, "joca", "marca", "icones", ICONES_JOCA[nomeT3]);
}
