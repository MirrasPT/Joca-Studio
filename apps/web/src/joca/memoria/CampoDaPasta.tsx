import { T } from "gt-react";
import { useId } from "react";

import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { readLocalApi } from "../../localApi";

/** A path typed or pasted, or picked where the desktop app can show the machine's folders. */
export function CampoDaPasta(props: {
  readonly rotulo: string;
  readonly valor: string;
  readonly onChange: (valor: string) => void;
  /** The picker only sees the computer the window is on. */
  readonly nestaMaquina: boolean;
  readonly placeholder?: string;
}) {
  const id = useId();
  const temSeletor =
    props.nestaMaquina && typeof window !== "undefined" && window.desktopBridge !== undefined;
  const escolher = async () => {
    // Without an answer from the picker, the field stays as it was and can be typed in.
    const pasta = await readLocalApi()
      ?.dialogs.pickFolder()
      .catch(() => null);
    if (pasta) props.onChange(pasta);
  };
  return (
    <div className="flex flex-col gap-2">
      <Label htmlFor={id}>{props.rotulo}</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={props.valor}
          onChange={(event) => props.onChange(event.currentTarget.value)}
          placeholder={props.placeholder}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
        />
        {temSeletor ? (
          <Button type="button" variant="outline" onClick={() => void escolher()}>
            <T>Choose…</T>
          </Button>
        ) : null}
      </div>
    </div>
  );
}
