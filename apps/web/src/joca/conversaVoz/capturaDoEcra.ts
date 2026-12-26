// JOCA: VOZ-LIVE — the screen shared in a voice conversation: one live capture, looked at once a
// second. Which pictures leave is decided in `jocaPartilha`; what is blacked out of them, and
// whether there may be one at all, is told by the desktop app.
import type { JocaScreenBounds } from "@t3tools/contracts";
import { aponta, COMPARACAO, criarEscolhaDeImagens } from "@t3tools/shared/jocaPartilha";

import type { OlharDoEcra, PonteDoEcra } from "../ecra/ponte";

const OLHAR_MS = 1_000;
const LADO_MAXIMO = 1_600;
/** How many looks' blacked-out places still count: the picture can lag behind the screen. */
const ZONAS_LEMBRADAS = 3;

export interface AlvoDaCaptura {
  readonly sourceId: string;
  /** The screen or area pictured; null for a window. */
  readonly area: JocaScreenBounds | null;
  /** The display an area is cut from. */
  readonly ecraDaZona: JocaScreenBounds | null;
}

export interface ImagensDoEcra {
  readonly ficheiros: ReadonlyArray<File>;
  /** The last one is the screen as it is now. */
  readonly agora: boolean;
  /** That one has a circle where the person points. */
  readonly anel: boolean;
}

export interface CapturaDoEcra {
  /** The pictures that go with something said. */
  readonly pedir: (texto: string) => Promise<ImagensDoEcra>;
  readonly parar: () => void;
}

const SEM_IMAGENS: ImagensDoEcra = { ficheiros: [], agora: false, anel: false };

const tela = (width: number, height: number) => {
  const elemento = document.createElement("canvas");
  elemento.width = width;
  elemento.height = height;
  const pincel = elemento.getContext("2d", { willReadFrequently: true });
  if (!pincel) throw new Error("This computer cannot draw the screen.");
  return { elemento, pincel };
};

type Tela = ReturnType<typeof tela>;

const tapar = ({ elemento, pincel }: Tela, zonas: OlharDoEcra["tapar"]) => {
  pincel.fillStyle = "#000";
  for (const zona of zonas) {
    pincel.fillRect(
      Math.floor(zona.x * elemento.width) - 1,
      Math.floor(zona.y * elemento.height) - 1,
      Math.ceil(zona.width * elemento.width) + 2,
      Math.ceil(zona.height * elemento.height) + 2,
    );
  }
};

export async function abrirCaptura(
  ponte: PonteDoEcra,
  alvo: AlvoDaCaptura,
  /** The sharing ended on its own; `ecras` says the screens changed under it. */
  aoAcabar: (porque?: "ecras") => void,
): Promise<CapturaDoEcra> {
  if (!(await ponte.armSource(alvo.sourceId))) throw new Error("The screen could not be captured.");
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: { frameRate: { ideal: 5, max: 5 }, width: { max: 2560 }, height: { max: 1600 } },
    audio: false,
  });
  const video = document.createElement("video");
  const largar = () => {
    for (const faixa of stream.getTracks()) faixa.stop();
    video.srcObject = null;
  };
  try {
    video.muted = true;
    video.playsInline = true;
    video.srcObject = stream;
    await video.play();
    if (!(await ponte.share(true))) throw new Error("The screen could not be captured.");
  } catch (erro) {
    largar();
    throw erro;
  }

  const escolha = criarEscolhaDeImagens<File>();
  const pequena = tela(COMPARACAO.largura, COMPARACAO.altura);
  const recentes: Array<OlharDoEcra["tapar"]> = [];
  let fotos = 0;
  let aOlhar = false;

  const olhar = async () => {
    const visto = await ponte.look({ sourceId: alvo.sourceId, area: alvo.area });
    recentes.push(visto.tapar);
    if (recentes.length > ZONAS_LEMBRADAS) recentes.shift();
    if (visto.ecrasMudaram) aoAcabar("ecras");
    return visto;
  };

  /** The part of the video that was chosen: all of it, or the area of its display. */
  const recorte = () => {
    const { videoWidth: w, videoHeight: h } = video;
    const { area, ecraDaZona } = alvo;
    if (!area || !ecraDaZona) return { x: 0, y: 0, width: w, height: h };
    const escalaX = w / ecraDaZona.width;
    const escalaY = h / ecraDaZona.height;
    const x = Math.min(w - 1, Math.max(0, Math.round((area.x - ecraDaZona.x) * escalaX)));
    const y = Math.min(h - 1, Math.max(0, Math.round((area.y - ecraDaZona.y) * escalaY)));
    return {
      x,
      y,
      width: Math.min(w - x, Math.round(area.width * escalaX)),
      height: Math.min(h - y, Math.round(area.height * escalaY)),
    };
  };

  const desenhar = () => {
    const { x, y, width, height } = recorte();
    const escala = Math.min(1, LADO_MAXIMO / Math.max(width, height));
    const foto = tela(Math.round(width * escala), Math.round(height * escala));
    foto.pincel.drawImage(
      video,
      x,
      y,
      width,
      height,
      0,
      0,
      foto.elemento.width,
      foto.elemento.height,
    );
    return foto;
  };

  /** The small picture's colours, to compare: in grey a red turned green looks unchanged. */
  const reduzida = (foto: Tela) => {
    const { largura, altura } = COMPARACAO;
    pequena.pincel.drawImage(foto.elemento, 0, 0, largura, altura);
    const { data } = pequena.pincel.getImageData(0, 0, largura, altura);
    const cores = new Uint8Array(largura * altura * 3);
    for (let i = 0; i < largura * altura; i += 1) {
      cores.set(data.subarray(i * 4, i * 4 + 3), i * 3);
    }
    return cores;
  };

  /** The screen as it is, already blacked out; null when no picture may be taken. */
  const fotografar = async () => {
    const antes = await olhar();
    if (video.videoWidth === 0) return null;
    const foto = desenhar();
    // Asked again after the picture: a window that came or went in between is covered too.
    const depois = await olhar();
    if (antes.proibido || depois.proibido) return null;
    tapar(foto, recentes.flat());
    return { foto, vista: reduzida(foto), ponteiro: depois.ponteiro };
  };

  const codificar = async (
    { elemento, pincel }: Tela,
    anel: { readonly x: number; readonly y: number } | null,
  ) => {
    if (anel) {
      pincel.beginPath();
      pincel.arc(
        anel.x * elemento.width,
        anel.y * elemento.height,
        Math.max(16, elemento.width * 0.016),
        0,
        Math.PI * 2,
      );
      pincel.lineWidth = 4;
      pincel.strokeStyle = "#f97316";
      pincel.stroke();
    }
    const blob = await new Promise<Blob | null>((resolver) =>
      elemento.toBlob(resolver, "image/jpeg", 0.8),
    );
    if (!blob) throw new Error("This computer cannot draw the screen.");
    fotos += 1;
    return new File([blob], `screen-${fotos}.jpg`, { type: "image/jpeg" });
  };

  const relogio = window.setInterval(() => {
    if (aOlhar) return;
    aOlhar = true;
    void (async () => {
      const visto = await olhar();
      if (visto.proibido || video.videoWidth === 0) return;
      const agora = desenhar();
      tapar(agora, recentes.flat());
      if (!escolha.mudou(reduzida(agora))) return;
      const guardada = await fotografar();
      if (guardada) escolha.guardar(await codificar(guardada.foto, null), guardada.vista);
    })()
      // A look that fails is only a picture less.
      .catch(() => {})
      .finally(() => {
        aOlhar = false;
      });
  }, OLHAR_MS);

  const parar = () => {
    window.clearInterval(relogio);
    for (const faixa of stream.getTracks()) faixa.onended = null;
    largar();
    void ponte.share(false);
  };
  // The system's own "stop sharing", or the shared window closing.
  for (const faixa of stream.getTracks()) faixa.onended = () => aoAcabar();

  return {
    parar,
    pedir: async (texto) => {
      const atual = await fotografar();
      if (!atual) return SEM_IMAGENS;
      const aApontar = aponta(texto);
      const saem = escolha.perguntar({
        vista: atual.vista,
        aponta: aApontar,
        ponteiro: atual.ponteiro,
        hora: Date.now(),
      });
      const anel = saem.agora && aApontar && atual.ponteiro !== null;
      const ficheiros = [...saem.antes];
      if (saem.agora) ficheiros.push(await codificar(atual.foto, anel ? atual.ponteiro : null));
      return { ficheiros, agora: saem.agora, anel };
    },
  };
}
