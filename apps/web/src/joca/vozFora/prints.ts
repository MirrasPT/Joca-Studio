import type {
  ClientSettings,
  JocaSpeechCleanupChatContext,
  JocaVoiceFocus,
} from "@t3tools/contracts";
import { getClientSettings } from "../../hooks/useSettings";
import { readCleanupGrant } from "../../speech/voiceConsent";
import type { VoiceBridge } from "./ponte";
import { changed, SKETCH_SIDE } from "./semelhanca";

// `img.decode()` can wait for a frame that a hidden window never draws; this does not.
const decode = (data: string) =>
  createImageBitmap(
    new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], { type: "image/jpeg" }),
  );

async function sketch(data: string): Promise<Uint8Array | null> {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = SKETCH_SIDE;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  const bitmap = await decode(data);
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, SKETCH_SIDE, SKETCH_SIDE);
  bitmap.close();
  const { data: rgba } = context.getImageData(0, 0, SKETCH_SIDE, SKETCH_SIDE);
  return Uint8Array.from(
    { length: SKETCH_SIDE * SKETCH_SIDE },
    (_, i) => (rgba[i * 4]! + rgba[i * 4 + 1]! + rgba[i * 4 + 2]!) / 3,
  );
}

export function capturePictures(
  bridge: VoiceBridge,
  focus: JocaVoiceFocus,
  settings: ClientSettings,
  grant: string | null,
) {
  const mode = settings.jocaVoiceScreenshots;
  const images: string[] = [];
  const sketches: Uint8Array[] = [];
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const allowed = () => {
    const now = getClientSettings();
    return (
      focus.pictures &&
      grant !== null &&
      readCleanupGrant() === grant &&
      mode !== "ask" &&
      mode !== "none" &&
      now.jocaVoiceScreenshots === mode &&
      JSON.stringify(now.jocaVoiceExcludedApps) === JSON.stringify(settings.jocaVoiceExcludedApps)
    );
  };
  const capture = async () => {
    if (stopped || !allowed()) return;
    const frame = await bridge
      .picture({ focusToken: focus.focusToken, excluded: settings.jocaVoiceExcludedApps })
      .catch(() => "");
    const drawn = frame ? await sketch(frame).catch(() => null) : null;
    if (stopped || !allowed()) return;
    if (drawn && sketches.every((before) => changed(before, drawn))) {
      images.push(frame);
      sketches.push(drawn);
    }
    if (mode !== "one" && images.length < Math.min(24, settings.jocaVoiceScreenshotMax))
      timer = setTimeout(
        () => void capture(),
        mode === "interval" ? settings.jocaVoiceScreenshotIntervalSec * 1000 : 1200,
      );
  };
  void capture();
  const stop = () => {
    stopped = true;
    clearTimeout(timer);
  };
  return {
    cancel() {
      stop();
      images.length = 0;
    },
    async finish(): Promise<JocaSpeechCleanupChatContext | undefined> {
      stop();
      if (!allowed() || !images.length) return undefined;
      // The cleanup contract accepts one image. Fit the frames in order into its bounded payload.
      const columns = Math.ceil(Math.sqrt(images.length));
      const rows = Math.ceil(images.length / columns);
      const canvas = document.createElement("canvas");
      const width = Math.floor(2400 / columns),
        height = Math.floor(1600 / rows);
      const ctx = canvas.getContext("2d");
      if (!ctx) return undefined;
      canvas.width = columns * width;
      canvas.height = rows * height;
      for (const [index, data] of images.entries()) {
        const img = await decode(data);
        if (images.length === 1)
          return allowed()
            ? {
                image: {
                  mimeType: "image/jpeg",
                  dataBase64: data,
                  width: img.width,
                  height: img.height,
                },
              }
            : undefined;
        const scale = Math.min(width / img.width, height / img.height);
        ctx.drawImage(
          img,
          (index % columns) * width,
          Math.floor(index / columns) * height,
          img.width * scale,
          img.height * scale,
        );
      }
      images.length = 0;
      for (const quality of [0.82, 0.6, 0.4]) {
        const dataBase64 = canvas.toDataURL("image/jpeg", quality).split(",")[1];
        if (dataBase64 && dataBase64.length <= 2_000_000 && allowed())
          return {
            image: {
              mimeType: "image/jpeg",
              dataBase64,
              width: canvas.width,
              height: canvas.height,
            },
          };
      }
      return undefined;
    },
  };
}
