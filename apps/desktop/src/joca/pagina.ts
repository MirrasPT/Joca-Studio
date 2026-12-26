/** Devolve quem segue uma página: `largar` corre quando ela dá lugar a outra, rebenta ou se fecha. */
export function seguirPagina(largar: () => void) {
  const seguidas = new WeakSet<Electron.WebContents>();
  return (contents: Electron.WebContents) => {
    if (seguidas.has(contents)) return;
    seguidas.add(contents);
    // Uma navegação que só começou pode ser cancelada, e a página continua a mesma.
    contents.on("did-navigate", largar);
    contents.on("render-process-gone", largar);
    contents.once("destroyed", largar);
  };
}
