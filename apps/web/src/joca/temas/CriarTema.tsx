/* oxlint-disable t3code/no-untranslated-copy -- o texto deste ficheiro traduz-se pelo dicionário do JOCA (joca/i18n/pt-PT.json). */
// Joca Studio — U8: «Criar tema» como conversa curta. O dono descreve o tema, um modelo barato
// gera-o e a app fica logo com ele em pré-visualização; outra frase ajusta o resultado anterior;
// no fim «Guardar» (com o nome sugerido) ou «Descartar» (volta ao tema que estava).
import {
  JOCA_THEME_REQUEST_MAX_LENGTH,
  type JocaThemeAdjustment,
  type JocaThemeDraft,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Textarea } from "../../components/ui/textarea";
import { stackedThreadToast, toastManager } from "../../components/ui/toast";
import { refreshTheme, setTheme } from "../../hooks/useTheme";
import { SpeechTextField, TextFieldSpeechControls } from "../../speech/useTextFieldSpeech";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { applyThemeColorPreview, installCustomTheme } from "../../themePalette";
import { generateJocaTheme } from "./gerar";
import { jocaDraftTheme } from "./rascunho";
import { textoDoEcra } from "~/joca/i18n/texto";

function adjustmentNote(adjustment: JocaThemeAdjustment, draft: JocaThemeDraft): string {
  switch (adjustment) {
    case "asked-again":
      return "The first answer was not a usable theme, so the model was asked again.";
    case "appearance":
      return draft.appearance === "dark"
        ? "The background is dark, so this is a dark theme."
        : "The background is light, so this is a light theme.";
    case "text-contrast":
      return "The suggested text color was hard to read on this background, so a more readable one is used.";
    case "no-other":
      return draft.appearance === "dark"
        ? "Only the dark version came out. Ask again for a light version too."
        : "Only the light version came out. Ask again for a dark version too.";
  }
}

export function CriarTema({
  onClose,
  onEditManually,
}: {
  onClose: () => void;
  onEditManually: () => void;
}) {
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [request, setRequest] = useState("");
  const [sent, setSent] = useState<ReadonlyArray<{ id: number; text: string }>>([]);
  const [draft, setDraft] = useState<JocaThemeDraft | null>(null);
  const [name, setName] = useState("");
  const [notes, setNotes] = useState<ReadonlyArray<string>>([]);
  const [error, setError] = useState<string | null>(null);
  const [generating, setGenerating] = useState(false);
  // Each request gets a number; an answer for an older one (cancelled, discarded) is ignored.
  const requestNumber = useRef(0);
  const previewing = useRef(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- leaving Settings mid-preview must give the document back its stored theme.
  useEffect(
    () => () => {
      requestNumber.current += 1;
      if (previewing.current) refreshTheme();
    },
    [],
  );

  // The preview never installs anything, so its id only has to avoid the reserved ones.
  const preview = (next: JocaThemeDraft) => {
    const theme = jocaDraftTheme(next, "Joca preview");
    if (!theme) return;
    applyThemeColorPreview(theme.colors, theme.appearance, undefined, theme.css);
    previewing.current = true;
  };

  const restore = () => {
    requestNumber.current += 1;
    if (previewing.current) refreshTheme();
    previewing.current = false;
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const text = request.trim();
    if (!text || generating) return;
    const number = ++requestNumber.current;
    setGenerating(true);
    setError(null);
    setNotes([]);
    const outcome = await generateJocaTheme({
      request: text,
      ...(draft === null ? {} : { previous: draft }),
    });
    if (number !== requestNumber.current) return;
    setGenerating(false);
    if (outcome._tag === "Failure") {
      setError(outcome.error);
      return;
    }
    const next = outcome.result.draft;
    preview(next);
    setSent((previous) => [...previous, { id: number, text }]);
    setRequest("");
    // Keep a name the owner already typed over; a new suggestion replaces only the model's own.
    setName((current) => (draft === null || current === draft.name ? next.name : current));
    setDraft(next);
    setNotes(outcome.result.adjustments.map((adjustment) => adjustmentNote(adjustment, next)));
  };

  const cancel = () => {
    requestNumber.current += 1;
    setGenerating(false);
  };

  const discard = () => {
    restore();
    onClose();
  };

  const save = () => {
    if (!draft) return;
    const theme = jocaDraftTheme(draft, name);
    if (!theme) {
      setError("That name is reserved for a built-in theme. Pick another name.");
      return;
    }
    try {
      installCustomTheme(theme);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the theme.");
      return;
    }
    previewing.current = false;
    if (!setTheme(theme.id)) {
      refreshTheme();
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: textoDoEcra("Could not save your theme"),
          description: textoDoEcra("Browser storage is unavailable, so the change was not kept."),
        }),
      );
      onClose();
      return;
    }
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: textoDoEcra("Theme saved"),
        description: theme.label,
      }),
    );
    onClose();
  };

  return (
    <section
      aria-label="Create a theme"
      className="mx-3 space-y-3 rounded-xl border border-border/70 bg-card/60 p-3 sm:mx-4"
    >
      <p className="text-xs text-muted-foreground">
        Describe the colors and style in your own words. The theme is applied right away so you can
        try it, then save or discard it. Uses the text generation model from Settings → Threads.
      </p>
      {sent.length > 0 ? (
        <ol aria-label="What you asked for" className="space-y-1">
          {sent.map(({ id, text }) => (
            <li className="text-sm text-foreground" key={id}>
              “{text}”
            </li>
          ))}
        </ol>
      ) : null}
      <form className="space-y-2" onSubmit={submit}>
        <Ditado
          environmentId={environmentId}
          text={request}
          textareaRef={textareaRef}
          onTextChange={setRequest}
          disabled={generating}
        >
          {(controls, freezesEditor) => (
            <>
              <Textarea
                ref={textareaRef}
                readOnly={freezesEditor}
                aria-label={draft ? "Ask for a change" : "Describe your theme"}
                disabled={generating}
                maxLength={JOCA_THEME_REQUEST_MAX_LENGTH}
                onChange={(event) => setRequest(event.currentTarget.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder={
                  draft
                    ? "For example: more contrast, or a softer orange"
                    : "For example: dark, moss green, rounded corners, serious font"
                }
                rows={2}
                value={request}
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Button
                  size="xs"
                  variant="ghost-muted"
                  onClick={() => {
                    restore();
                    onEditManually();
                  }}
                >
                  Edit manually
                </Button>
                {generating ? (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-muted-foreground" role="status">
                      Creating the theme… This can take up to a minute and a half.
                    </span>
                    <Button size="xs" variant="outline" onClick={cancel}>
                      Cancel
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    {controls}
                    <Button disabled={request.trim().length === 0} size="xs" type="submit">
                      {draft ? "Adjust" : "Create"}
                    </Button>
                  </div>
                )}
              </div>
            </>
          )}
        </Ditado>
      </form>
      {error ? (
        <p className="text-sm text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
      {notes.length > 0 ? (
        <ul aria-label="Changes made to the model’s answer" className="space-y-1">
          {notes.map((note) => (
            <li className="text-xs text-muted-foreground" key={note}>
              {note}
            </li>
          ))}
        </ul>
      ) : null}
      {draft ? (
        <div className="flex flex-wrap items-end gap-2 border-t border-border/70 pt-3">
          <label className="min-w-0 flex-1 space-y-1">
            <span className="block text-xs font-medium text-muted-foreground">Theme name</span>
            <Input
              maxLength={48}
              onChange={(event) => setName(event.currentTarget.value)}
              size="sm"
              value={name}
            />
          </label>
          <Button size="xs" variant="outline" onClick={discard}>
            Discard
          </Button>
          <Button disabled={generating || name.trim().length === 0} size="xs" onClick={save}>
            Save
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/** The chat's dictation on the theme request, where this window has a server to transcribe on. */
function Ditado(props: {
  readonly environmentId: Parameters<typeof SpeechTextField>[0]["environmentId"] | null;
  readonly text: string;
  readonly textareaRef: React.RefObject<HTMLTextAreaElement | null>;
  readonly onTextChange: (text: string) => void;
  readonly disabled: boolean;
  readonly children: (controls: ReactNode, freezesEditor: boolean) => ReactNode;
}) {
  if (props.environmentId === null) return props.children(null, false);
  return (
    <SpeechTextField
      environmentId={props.environmentId}
      ownerKey="joca-criar-tema"
      text={props.text}
      textareaRef={props.textareaRef}
      onTextChange={props.onTextChange}
      disabled={props.disabled}
    >
      {(speech) =>
        props.children(
          <TextFieldSpeechControls speech={speech} disabled={props.disabled} />,
          speech.freezesEditor,
        )
      }
    </SpeechTextField>
  );
}
