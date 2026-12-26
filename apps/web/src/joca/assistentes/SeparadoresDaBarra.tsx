import { T, useGT } from "gt-react";

import { Toggle, ToggleGroup } from "../../components/ui/toggle-group";
import { escolherSeparador, type SeparadorDaBarra } from "../sidebar/barStore";
import { useAlgumAssistenteAEspera } from "./estadoAoVivo";

function Ponto() {
  const gt = useGT();
  return (
    <span
      role="img"
      aria-label={gt`Something is waiting for you`}
      className="size-1.5 rounded-full bg-warning"
    />
  );
}

/** The two tabs at the top of the sidebar. The closed one says when something in it waits for me. */
export function SeparadoresDaBarra(props: {
  readonly aberto: SeparadorDaBarra;
  readonly chatsAEspera: boolean;
}) {
  const gt = useGT();
  const assistenteAEspera = useAlgumAssistenteAEspera();
  return (
    <ToggleGroup
      aria-label={gt`Sidebar`}
      value={[props.aberto]}
      onValueChange={(valores: ReadonlyArray<string>) => {
        // Pressing the open tab again would leave none open.
        const [escolhido] = valores;
        if (escolhido === "chats" || escolhido === "assistentes") escolherSeparador(escolhido);
      }}
      className="mb-2 w-full *:flex-1"
    >
      <Toggle value="chats">
        <T>Chats</T>
        {props.aberto !== "chats" && props.chatsAEspera ? <Ponto /> : null}
      </Toggle>
      <Toggle value="assistentes">
        <T>Assistants</T>
        {props.aberto !== "assistentes" && assistenteAEspera ? <Ponto /> : null}
      </Toggle>
    </ToggleGroup>
  );
}
