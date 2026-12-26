/* oxlint-disable t3code/no-untranslated-copy -- o texto deste ficheiro traduz-se pelo dicionário do JOCA (joca/i18n/pt-PT.json). */
// Joca Studio — A7.4/A7.5: o campo «Pasta» dos dois diálogos de projeto (criar e editar).
// Caixa de texto + «Escolher…», que abre o seletor nativo do desktop pela ponte do T3
// (`readLocalApi().dialogs.pickFolder` → `window.desktopBridge.pickFolder`, com «Nova pasta»).
// Sem ponte (web), o botão não aparece e o campo diz porquê: escreve-se ou cola-se o caminho.

import { useId, useState } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { readLocalApi } from "../../localApi";

type PickState = { readonly phase: "idle" | "opening" } | { readonly phase: "failed"; why: string };

export function FolderField(props: {
  readonly value: string;
  readonly onChange: (path: string) => void;
  readonly hint: string;
  /** False when the path is on another machine: the desktop picker only sees this PC. */
  readonly localPicker?: boolean;
}) {
  const id = useId();
  const [pick, setPick] = useState<PickState>({ phase: "idle" });
  const remote = props.localPicker === false;
  const hasPicker = !remote && typeof window !== "undefined" && window.desktopBridge !== undefined;

  const choose = async () => {
    const api = readLocalApi();
    if (!api) return;
    setPick({ phase: "opening" });
    try {
      const picked = await api.dialogs.pickFolder();
      setPick({ phase: "idle" });
      // Cancelling the picker is an answer: the field stays as it was.
      if (picked) props.onChange(picked);
    } catch (error) {
      setPick({ phase: "failed", why: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>Folder</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          nativeInput
          value={props.value}
          onChange={(event) => props.onChange(event.currentTarget.value)}
          placeholder="/Users/…/Projects/my-project"
          spellCheck={false}
          autoComplete="off"
          aria-describedby={`${id}-hint`}
          font="mono"
        />
        {hasPicker ? (
          <Button
            type="button"
            variant="outline"
            disabled={pick.phase === "opening"}
            onClick={() => void choose()}
          >
            {pick.phase === "opening" ? "Opening…" : "Choose…"}
          </Button>
        ) : null}
      </div>
      <p id={`${id}-hint`} className="text-xs text-muted-foreground">
        {props.hint}
        {hasPicker || remote
          ? null
          : " There’s no folder picker in this window (only in the desktop app): type or paste the path."}
      </p>
      {pick.phase === "failed" ? (
        <p role="alert" className="text-xs text-destructive-foreground">
          Couldn’t open the folder picker: {pick.why}. Type or paste the path.
        </p>
      ) : null}
    </div>
  );
}
