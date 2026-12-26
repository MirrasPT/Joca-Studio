// Joca Studio — U8: o texto que o modelo lê para criar um tema e a validação do que ele devolve.
// Puro (sem serviços): o serviço e a eval `evals/joca-themes` usam as mesmas funções.
import {
  EnvironmentThemeColor,
  type JocaThemeAdjustment,
  JocaThemeDraft,
  type JocaThemeGenerateInput,
} from "@t3tools/contracts";
import { extractJsonObject } from "@t3tools/shared/schemaJson";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

// WCAG 2.2 AA for body text (1.4.3).
const JOCA_THEME_MIN_TEXT_CONTRAST = 4.5;

const OtherReply = Schema.Struct({
  canvas: EnvironmentThemeColor,
  accent: EnvironmentThemeColor,
  text: EnvironmentThemeColor,
});
const ModelReply = Schema.Struct({
  ...JocaThemeDraft.fields,
  text: EnvironmentThemeColor,
  other: Schema.optional(OtherReply),
});
const decodeModelReply = Schema.decodeUnknownExit(Schema.fromJsonString(ModelReply));

const draftJson = (draft: JocaThemeDraft) => JSON.stringify(draft);

export function buildJocaThemePrompt(input: JocaThemeGenerateInput): string {
  const adjusting = input.previous
    ? [
        "",
        "The user is adjusting this existing theme. Apply only the change the request asks for and keep every other value, including the name, unless the request changes it.",
        "A change to colors applies to both modes: change other in the same way, so the two stay alike. Fill other even if the current theme has none.",
        "<current_theme>",
        draftJson(input.previous),
        "</current_theme>",
      ]
    : [];
  return [
    "You design a color theme for a desktop coding app from a short description.",
    "Put the theme in the transcription field as a JSON object, written as a string, with exactly these keys:",
    "- name: a short theme name of 1 to 3 words, at most 32 characters, in the language of the request",
    '- appearance: "dark" or "light", the one the request asks for; with no hint, "dark"',
    "- canvas: the main background color, as #rrggbb",
    "- accent: the color of buttons, links, and highlights, as #rrggbb",
    `- text: the main text color, as #rrggbb, with a contrast ratio of at least ${JOCA_THEME_MIN_TEXT_CONTRAST}:1 against canvas`,
    '- corners: "sharp", "soft", or "round"',
    '- font: "sans", "serif", or "mono"',
    "- other: the same theme for the opposite appearance, an object with canvas, accent and text (same rules). When appearance is dark, other is light, and the reverse.",
    "Rules:",
    "- Always fill other: the app follows the system's light and dark mode, so every theme needs both. Keep the same character in both: the same hue family, mood and accent idea, with a canvas of the opposite brightness.",
    "- A dark appearance needs a dark canvas; a light appearance needs a light canvas.",
    "- Keep canvas calm so long reading is comfortable; put the strongest color in accent.",
    '- When the request does not mention corners, use "soft". When it does not mention the font, use "sans". A serious, classic, or bookish font is "serif"; a technical or typewriter font is "mono".',
    "- The request may be in any language, often Portuguese. Read color names in that language.",
    ...adjusting,
    "",
    "<request>",
    input.request,
    "</request>",
  ].join("\n");
}

function hexToRgb(hex: string): readonly [number, number, number] {
  const digits = hex.slice(1);
  const full = digits.length === 3 ? [...digits].map((digit) => digit + digit).join("") : digits;
  const value = Number.parseInt(full, 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

// WCAG 2.2 relative luminance and contrast ratio.
function relativeLuminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((channel) => {
    const c = channel / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrastRatio(first: string, second: string): number {
  const a = relativeLuminance(first);
  const b = relativeLuminance(second);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

export type JocaThemeReply =
  | {
      readonly _tag: "Valid";
      readonly draft: JocaThemeDraft;
      readonly adjustments: ReadonlyArray<JocaThemeAdjustment>;
    }
  | { readonly _tag: "Invalid" };

/**
 * Decodes the model's answer against the draft schema, then fixes what the app can fix itself:
 * an appearance that contradicts the canvas, and a text color below AA (dropped, so the app
 * derives a 7:1 text color from canvas).
 */
export function finishJocaThemeReply(raw: string): JocaThemeReply {
  const decoded = decodeModelReply(extractJsonObject(raw));
  if (Exit.isFailure(decoded)) return { _tag: "Invalid" };
  const reply = decoded.value;
  const adjustments: JocaThemeAdjustment[] = [];
  // At luminance 0.179, black and white text contrast equally (as `createVividThemeColors` decides).
  const appearance = relativeLuminance(reply.canvas) < 0.179 ? "dark" : "light";
  if (appearance !== reply.appearance) adjustments.push("appearance");
  const readable = contrastRatio(reply.text, reply.canvas) >= JOCA_THEME_MIN_TEXT_CONTRAST;
  if (!readable) adjustments.push("text-contrast");
  const { other: outro, ...base } = reply;
  // The opposite mode must really be the opposite brightness; otherwise only one mode is kept.
  const opposto =
    outro !== undefined && relativeLuminance(outro.canvas) < 0.179 !== (appearance === "dark")
      ? outro
      : undefined;
  if (opposto === undefined) adjustments.push("no-other");
  return {
    _tag: "Valid",
    draft: {
      ...base,
      appearance,
      text: readable ? reply.text : null,
      ...(opposto === undefined
        ? {}
        : {
            other: {
              canvas: opposto.canvas,
              accent: opposto.accent,
              text:
                contrastRatio(opposto.text, opposto.canvas) >= JOCA_THEME_MIN_TEXT_CONTRAST
                  ? opposto.text
                  : null,
            },
          }),
    },
    adjustments,
  };
}
