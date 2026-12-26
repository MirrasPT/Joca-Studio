import {
  isJocaMachineRefusal,
  type JocaMachineNotice,
} from "@t3tools/client-runtime/state/joca-assistentes-ao-vivo";
import { Link } from "@tanstack/react-router";
import { T, useGT } from "gt-react";

import type { MaquinaDosAssistentes } from "./lista";

/** Not known yet, and the answer is on its way. */
export const aChegar = (aviso: JocaMachineNotice | null) =>
  aviso === "connecting" || aviso === "loading";

/** Why this machine's assistants aren't in the list. */
export function useTextoDoAviso() {
  const gt = useGT();
  return ({
    aviso,
    label,
    temLista,
  }: Pick<MaquinaDosAssistentes, "aviso" | "label" | "temLista">): string | null => {
    if (temLista && (aviso === "old-version" || aviso === "unreadable")) {
      return gt`Couldn't read the assistants on ${{ machine: label }}. What you see is from before, and it keeps trying.`;
    }
    switch (aviso) {
      case null:
        return null;
      case "connecting":
        return gt`Connecting to ${{ machine: label }}…`;
      case "loading":
        return gt`Reading the assistants on ${{ machine: label }}…`;
      case "off":
        return gt`${{ machine: label }} is off. If it has assistants, they show up when it is back.`;
      case "refused-version":
        return gt`Can't connect to ${{ machine: label }}: its version doesn't work with this one. Update the app on both.`;
      case "refused-access":
        return gt`Can't connect to ${{ machine: label }}: it refused this device's access.`;
      case "old-version":
        return gt`${{ machine: label }} has an older version of the app. Update it to see its assistants here. Until then, their chats are in Chats.`;
      case "unreadable":
        return gt`Couldn't read the assistants on ${{ machine: label }}. It keeps trying, and meanwhile their chats are in Chats.`;
    }
  };
}

/** The reason, with the way to the machines' settings when only the person can solve it. */
export function TextoDoAviso({ maquina }: { readonly maquina: MaquinaDosAssistentes }) {
  const texto = useTextoDoAviso();
  return (
    <>
      {texto(maquina)}
      {isJocaMachineRefusal(maquina.aviso) ? (
        <>
          {" "}
          <Link to="/settings/connections" className="underline underline-offset-2">
            <T>Machine settings</T>
          </Link>
        </>
      ) : null}
    </>
  );
}

/** One line per machine whose assistants this device can't show. */
export function AvisosDasMaquinas(props: {
  readonly maquinas: ReadonlyArray<MaquinaDosAssistentes>;
  readonly className?: string;
}) {
  const avisos = props.maquinas.filter(({ aviso }) => aviso !== null && !aChegar(aviso));
  if (avisos.length === 0) return null;
  return (
    <div role="status" className={props.className}>
      {avisos.map((maquina) => (
        <p key={maquina.environmentId} className="text-xs text-muted-foreground">
          <TextoDoAviso maquina={maquina} />
        </p>
      ))}
    </div>
  );
}
