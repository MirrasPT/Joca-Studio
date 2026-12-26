// O campo que escolhe um atalho global, igual em todas as áreas: grava a combinação, diz porque foi
// recusada e oferece as que estão livres. Só chama `onChange` com uma combinação já a funcionar.
import type {
  JocaShortcutCommand,
  JocaShortcutSetResult,
  KeybindingShortcut,
} from "@t3tools/contracts";
import { parseKeybindingShortcut } from "@t3tools/shared/keybindings";
import { useGT } from "gt-react";
import { type KeyboardEvent, useState } from "react";

import { keybindingFromKeyboardEvent } from "../../components/settings/KeybindingsSettings.logic";
import { Button } from "../../components/ui/button";
import { formatShortcutLabel } from "../../keybindings";
import { ponteDosAtalhos } from "./ponte";

export function EscolherAtalho(props: {
  readonly command: JocaShortcutCommand;
  readonly value: KeybindingShortcut | null;
  readonly label: string;
  /** Um atalho que tem de existir, como a paragem de emergência, não se desliga. */
  readonly required?: boolean;
  /** What the button that turns it off says, when "Turn off" is not the word. */
  readonly offLabel?: string;
  /** A refusal that happened away from this field, such as when the app started. */
  readonly refused?: JocaShortcutSetResult | null;
  readonly onChange: (shortcut: KeybindingShortcut | null) => void;
}) {
  const gt = useGT();
  const [aGravar, setAGravar] = useState(false);
  const [recusa, setRecusa] = useState<JocaShortcutSetResult | null>(null);
  const [falhou, setFalhou] = useState(false);
  const ponte = ponteDosAtalhos();
  if (ponte === undefined) return null;

  const gravar = (ligado: boolean) => {
    setAGravar(ligado);
    void ponte.suspend(ligado).catch(() => undefined);
  };
  const pedir = async (shortcut: KeybindingShortcut | null) => {
    setFalhou(false);
    try {
      const resultado = await ponte.set({ command: props.command, shortcut });
      setRecusa(resultado.registered || shortcut === null ? null : resultado);
      if (resultado.registered || shortcut === null) props.onChange(shortcut);
    } catch {
      setFalhou(true);
    }
  };
  const aoCarregar = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (!aGravar || event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") {
      gravar(false);
      return;
    }
    const texto = keybindingFromKeyboardEvent(event.nativeEvent, navigator.platform);
    const shortcut = texto === null ? null : parseKeybindingShortcut(texto);
    if (shortcut === null) return;
    setAGravar(false);
    void ponte
      .suspend(false)
      .catch(() => undefined)
      .then(() => pedir(shortcut));
  };

  const recusado = recusa ?? props.refused ?? null;
  const jaUsado = (usedBy: JocaShortcutSetResult["usedBy"]) => {
    switch (usedBy) {
      case "joca.voice.global":
        return gt`The dictation shortcut already uses these keys.`;
      case "joca.screen.record":
        return gt`The shortcut to record the screen already uses these keys.`;
      case "joca.screen.mark":
        return gt`The shortcut to mark a moment already uses these keys.`;
      case "joca.control.stop":
        return gt`The emergency stop shortcut already uses these keys.`;
      case "joca.assistant.talk":
        return gt`The shortcut to talk to the assistant already uses these keys.`;
      default:
        return gt`Joca Studio already uses this shortcut for something else.`;
    }
  };
  const motivo = falhou
    ? gt`The shortcut couldn't be changed. Try again.`
    : recusado === null
      ? null
      : recusado.reason === "busy"
        ? gt`Another program already uses this shortcut.`
        : recusado.reason === "in-use"
          ? jaUsado(recusado.usedBy)
          : recusado.reason === "invalid"
            ? gt`Use Ctrl, Alt or Cmd with a key, or a function key.`
            : gt`This system doesn't let apps set shortcuts for every program.`;

  return (
    <div className="flex flex-col items-end gap-1.5">
      <div className="flex items-center gap-2">
        {props.value !== null && !props.required && !aGravar ? (
          <Button size="sm" variant="ghost" onClick={() => void pedir(null)}>
            {props.offLabel ?? gt`Turn off`}
          </Button>
        ) : null}
        <Button
          size="sm"
          variant="outline"
          aria-label={props.label}
          aria-pressed={aGravar}
          onClick={() => gravar(!aGravar)}
          onBlur={() => aGravar && gravar(false)}
          onKeyDown={aoCarregar}
        >
          {aGravar
            ? gt`Press the keys`
            : props.value === null
              ? gt`Choose shortcut`
              : formatShortcutLabel(props.value)}
        </Button>
      </div>
      {motivo === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs">
          {motivo}
        </p>
      )}
      {recusado === null || recusado.suggestions.length === 0 ? null : (
        <div className="flex flex-wrap items-center justify-end gap-1.5 text-xs">
          <span className="text-muted-foreground">{gt`Free now:`}</span>
          {recusado.suggestions.map((sugestao) => (
            <Button
              key={formatShortcutLabel(sugestao)}
              size="xs"
              variant="outline"
              onClick={() => void pedir(sugestao)}
            >
              {formatShortcutLabel(sugestao)}
            </Button>
          ))}
        </div>
      )}
    </div>
  );
}
