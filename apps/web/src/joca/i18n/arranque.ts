// JOCA: C10 — o ecrã de arranque falhado (`lib/bootError.ts`) aparece antes da camada de tradução e da marca.
// Este módulo, sem imports para não pesar no pacote do arranque, troca-lhe as frases pela língua guardada
// (sem escolha, a do aparelho) e põe a marca na frase com «T3 Code». Traduções iguais às de `./pt-PT.json`.

const PT: Readonly<Record<string, string>> = {
  "Joca Studio failed to start": "O Joca Studio falhou ao iniciar",
  "This browser appears to be offline. Check the connection, then reload.":
    "Este browser parece estar offline. Verifica a ligação e depois recarrega.",
  "We are not sure why. Try a reload first.":
    "Não temos a certeza do motivo. Tenta primeiro recarregar.",
  Reload: "Recarregar",
  "Download update": "Transferir atualização",
  "Restart to update": "Reiniciar para atualizar",
  "Copy command": "Copiar comando",
  Copied: "Copiado",
  "Copied to clipboard.": "Copiado para a área de transferência.",
  "Press ⌘C to copy": "Prime ⌘C para copiar",
  "Press Ctrl+C to copy": "Prime Ctrl+C para copiar",
  "Copy was blocked. The text is selected so you can copy it manually.":
    "A cópia foi bloqueada. O texto está selecionado para o copiares manualmente.",
  "The update download failed. Try Download update again.":
    "A transferência da atualização falhou. Tenta novamente com Transferir atualização.",
  "The update install failed. Try Restart to update again.":
    "A instalação da atualização falhou. Tenta novamente com Reiniciar para atualizar.",
  "Copy error details": "Copiar detalhes do erro",
  "More options if it keeps failing": "Mais opções se continuar a falhar",
  "Download and reinstall the latest nightly build":
    "Transferir e reinstalar a build nightly mais recente",
  "Download and reinstall T3 Code": "Transferir e reinstalar o Joca Studio",
  "Details may include local file paths and names. Check before sharing.":
    "Os detalhes podem incluir caminhos e nomes de ficheiros locais. Verifica antes de partilhar.",
  "File a bug report on GitHub": "Reportar um erro no GitHub",
};

const EN: Readonly<Record<string, string>> = {
  "Download and reinstall T3 Code": "Download and reinstall Joca Studio",
};

/** A língua guardada nas definições do cliente; sem ela (ou com o armazenamento bloqueado), a do aparelho. */
function emPortugues(): boolean {
  try {
    const guardada: unknown = JSON.parse(
      localStorage.getItem("t3code:client-settings:v1") ?? "null",
    )?.language;
    if (typeof guardada === "string" && guardada !== "system") return guardada.startsWith("pt");
  } catch {
    // Fica a do aparelho.
  }
  const doSistema = window.desktopBridge?.getPreferredSystemLanguages?.() ?? [];
  const linguas = doSistema.length > 0 ? doSistema : navigator.languages;
  return linguas.find((lingua) => /^(pt|en)\b/i.test(lingua))?.startsWith("pt") ?? false;
}

function traduzir(texto: string, pt: boolean): string | null {
  const exata = (pt ? PT : EN)[texto];
  if (exata !== undefined) return exata;
  const percentagem = pt ? /^Downloading update \((\d+)%\)$/.exec(texto) : null;
  return percentagem ? `A transferir atualização (${percentagem[1]}%)` : null;
}

/** Traduz o ecrã já montado e o que mudar depois (copiado, estado da atualização, avisos lidos em voz alta). */
export function traduzirArranque(raiz: HTMLElement): void {
  const pt = emPortugues();
  if (pt) document.documentElement.lang = "pt-PT";
  const aplicar = () => {
    const andar = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
    for (let no = andar.nextNode(); no; no = andar.nextNode()) {
      const novo = traduzir(no.nodeValue ?? "", pt);
      if (novo !== null) no.nodeValue = novo;
    }
    for (const el of raiz.querySelectorAll("[title], [aria-label]")) {
      for (const atributo of ["title", "aria-label"]) {
        const novo = traduzir(el.getAttribute(atributo) ?? "", pt);
        if (novo !== null) el.setAttribute(atributo, novo);
      }
    }
  };
  aplicar();
  new MutationObserver(aplicar).observe(raiz, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["title", "aria-label"],
  });
}
