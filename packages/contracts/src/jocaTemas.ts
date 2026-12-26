// JOCA: U8 — «Criar tema» por descrição: um modelo barato devolve um rascunho de tema.
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";
import { EnvironmentThemeColor } from "./server.ts";

export const JOCA_THEME_REQUEST_MAX_LENGTH = 500;

/** The seed a theme is built from: the app derives every color role from canvas and accent. */
export const JocaThemeDraft = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(48)),
  appearance: Schema.Literals(["light", "dark"]),
  canvas: EnvironmentThemeColor,
  accent: EnvironmentThemeColor,
  /** Null derives the text color from canvas. */
  text: Schema.NullOr(EnvironmentThemeColor),
  corners: Schema.Literals(["sharp", "soft", "round"]),
  font: Schema.Literals(["sans", "serif", "mono"]),
  /** The same theme for the opposite appearance, so it follows the light/dark mode. */
  other: Schema.optional(
    Schema.Struct({
      canvas: EnvironmentThemeColor,
      accent: EnvironmentThemeColor,
      text: Schema.NullOr(EnvironmentThemeColor),
    }),
  ),
});
export type JocaThemeDraft = typeof JocaThemeDraft.Type;

export const JocaThemeGenerateInput = Schema.Struct({
  request: TrimmedNonEmptyString.check(Schema.isMaxLength(JOCA_THEME_REQUEST_MAX_LENGTH)),
  /** The draft being adjusted; absent for a new theme. */
  previous: Schema.optional(JocaThemeDraft),
});
export type JocaThemeGenerateInput = typeof JocaThemeGenerateInput.Type;

/** What the server changed in the model's answer, so the client can say it plainly. */
export const JocaThemeAdjustment = Schema.Literals([
  "asked-again",
  "appearance",
  "text-contrast",
  /** The opposite appearance came back missing or with the wrong brightness; only one mode is kept. */
  "no-other",
]);
export type JocaThemeAdjustment = typeof JocaThemeAdjustment.Type;

export const JocaThemeGenerateResult = Schema.Struct({
  draft: JocaThemeDraft,
  adjustments: Schema.Array(JocaThemeAdjustment),
});
export type JocaThemeGenerateResult = typeof JocaThemeGenerateResult.Type;

export class JocaThemeGenerationError extends Schema.TaggedError<JocaThemeGenerationError>()(
  "JocaThemeGenerationError",
  {
    reason: Schema.Literals(["no-provider", "timeout", "invalid-output", "failed"]),
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "no-provider":
        return "No model is set up to create themes. Sign in to a provider such as Codex or Claude in Settings → Providers.";
      case "timeout":
        return "The model took too long to answer. Try again.";
      case "invalid-output":
        return "The model did not return a usable theme, even after asking again. Try describing it differently.";
      case "failed":
        return `The model could not create the theme: ${this.detail ?? "unknown error"}`;
    }
  }
}
