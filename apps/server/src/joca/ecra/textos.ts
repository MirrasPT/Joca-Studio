/** The words of the chat message the server writes, in the person's language. */
const pt = {
  title: "Gravação de ecrã",
  prepared: {
    local: "Preparada neste computador",
    gemini: "Preparada com Gemini",
    antigravity: "Preparada com Antigravity",
  },
  videoKept: "O vídeo inteiro está anexado para consulta.",
  noVideoTool:
    "Sem imagens escolhidas: falta a peça de vídeo neste computador. O vídeo inteiro e o texto estão aqui.",
  noTranscript: "Enviada sem texto: não foi possível transcrever a voz.",
  overBudget: "Preparada neste computador: o teto de gasto deste mês não deixa usar o Gemini.",
  leftOut: (count: number) =>
    `Ficaram de fora ${count} momentos mais fracos. O vídeo anexado tem tudo.`,
  moment: "Momento",
  at: "em",
  signals: "sinais",
  cursor: "rato",
  click: "clique",
  fullPicture: "Ecrã inteiro",
  closePicture: "Recorte de perto",
  reasons: {
    deitico: "palavra a apontar",
    clique: "clique",
    paragem: "rato parado",
    mudanca_ecra: "mudança no ecrã",
    modelo_video: "modelo de vídeo",
    marca: "marcado pela pessoa",
  },
  marked: "Momento marcado pela pessoa.",
  markedAt: (x: number, y: number) => `Momento marcado pela pessoa, com o rato em (${x}, ${y}).`,
  clickAt: (x: number, y: number) => `Clique em (${x}, ${y}).`,
  clicked: "Clique.",
  pointedAt: (word: string, target: string) => `«${word}» a apontar para ${target}.`,
  said: (word: string) => `Disse «${word}».`,
  element: "elemento",
  point: (x: number, y: number) => `o ponto (${x}, ${y})`,
  changed: (percent: string) => `Mudança no ecrã (${percent}% da área).`,
};

const en: typeof pt = {
  title: "Screen recording",
  prepared: {
    local: "Prepared on this computer",
    gemini: "Prepared with Gemini",
    antigravity: "Prepared with Antigravity",
  },
  videoKept: "The whole video is attached for reference.",
  noVideoTool:
    "No pictures were picked: this computer lacks the video add-on. The whole video and the text are here.",
  noTranscript: "Sent without text: the voice could not be transcribed.",
  overBudget: "Prepared on this computer: this month's spending cap leaves no room for Gemini.",
  leftOut: (count) => `${count} weaker moments were left out. The attached video has everything.`,
  moment: "Moment",
  at: "at",
  signals: "signals",
  cursor: "mouse",
  click: "click",
  fullPicture: "Whole screen",
  closePicture: "Close-up",
  reasons: {
    deitico: "pointing word",
    clique: "click",
    paragem: "mouse at rest",
    mudanca_ecra: "screen change",
    modelo_video: "video model",
    marca: "marked by the person",
  },
  marked: "Moment marked by the person.",
  markedAt: (x, y) => `Moment marked by the person, with the mouse at (${x}, ${y}).`,
  clickAt: (x, y) => `Click at (${x}, ${y}).`,
  clicked: "Click.",
  pointedAt: (word, target) => `“${word}”, pointing at ${target}.`,
  said: (word) => `Said “${word}”.`,
  element: "element",
  point: (x, y) => `the point (${x}, ${y})`,
  changed: (percent) => `Screen change (${percent}% of the area).`,
};

export type ScreenTexts = typeof pt;

export const screenTexts = (language: string | undefined): ScreenTexts =>
  language?.toLowerCase().startsWith("pt") ? pt : en;
