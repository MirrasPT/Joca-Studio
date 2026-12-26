// Joca Studio — V1.2: imagem da zona do chat para a limpeza da transcrição por voz.
// A web pede-a pela ponte `jocaDesktop.captureChatImage` (preload); a imagem fica em memória,
// reduzida e em JPEG, e só volta para a janela que a pediu — nunca é escrita em disco.
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as DesktopIpc from "../ipc/DesktopIpc.ts";
import { JOCA_CAPTURE_CHAT_IMAGE_CHANNEL } from "./chatCaptureChannel.ts";

const MAX_WIDTH = 1280;
const MAX_HEIGHT = 1600;
const JPEG_QUALITY = 70;
// O contrato do pedido de limpeza aceita até 2 000 000 caracteres de base64.
const MAX_BASE64_CHARS = 2_000_000;

const Rect = Schema.Struct({
  x: Schema.Number,
  y: Schema.Number,
  width: Schema.Number,
  height: Schema.Number,
});

const CaptureResult = Schema.NullOr(
  Schema.Struct({
    mimeType: Schema.Literal("image/jpeg"),
    dataBase64: Schema.String,
    width: Schema.Number,
    height: Schema.Number,
  }),
);

/** Recorte em píxeis do dispositivo: `capturePage` devolve píxeis do dispositivo e a web mede em CSS. */
function chatCropRect(
  rect: typeof Rect.Type,
  devicePixelRatio: number,
  full: { readonly width: number; readonly height: number },
): Electron.Rectangle | null {
  const scale = Number.isFinite(devicePixelRatio) && devicePixelRatio > 0 ? devicePixelRatio : 1;
  const x = Math.max(0, Math.round(rect.x * scale));
  const y = Math.max(0, Math.round(rect.y * scale));
  const right = Math.min(full.width, Math.round((rect.x + rect.width) * scale));
  const bottom = Math.min(full.height, Math.round((rect.y + rect.height) * scale));
  return right > x && bottom > y ? { x, y, width: right - x, height: bottom - y } : null;
}

export const captureChatImage = DesktopIpc.makeIpcMethod({
  channel: JOCA_CAPTURE_CHAT_IMAGE_CHANNEL,
  payload: Schema.Struct({ rect: Rect, devicePixelRatio: Schema.Number }),
  result: CaptureResult,
  handler: Effect.fn("joca.voz.captureChatImage")(function* (input, event) {
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const window = yield* electronWindow.main;
    if (
      event === undefined ||
      Option.isNone(window) ||
      window.value.webContents.id !== event.sender.id
    ) {
      return null;
    }
    const webContents = window.value.webContents;
    const image = yield* Effect.promise(() => webContents.capturePage().catch(() => null));
    if (image === null || image.isEmpty()) return null;
    const crop = chatCropRect(input.rect, input.devicePixelRatio, image.getSize());
    if (crop === null) return null;
    let chat = image.crop(crop);
    const size = chat.getSize();
    const ratio = Math.min(1, MAX_WIDTH / size.width, MAX_HEIGHT / size.height);
    if (ratio < 1) {
      chat = chat.resize({
        width: Math.max(1, Math.round(size.width * ratio)),
        height: Math.max(1, Math.round(size.height * ratio)),
        quality: "good",
      });
    }
    const dataBase64 = chat.toJPEG(JPEG_QUALITY).toString("base64");
    if (dataBase64.length > MAX_BASE64_CHARS) return null;
    const final = chat.getSize();
    return {
      mimeType: "image/jpeg" as const,
      dataBase64,
      width: final.width,
      height: final.height,
    };
  }),
});
