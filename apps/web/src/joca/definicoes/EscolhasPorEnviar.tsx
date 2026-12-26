import { useAtomValue } from "@effect/atom-react";
import { personChoiceName } from "@t3tools/client-runtime/state/joca-definicoes";
import { useGT } from "gt-react";

import { environmentCatalog } from "~/connection/catalog";
import { inLanguage, usePersonSyncStatus } from "./pessoa";

/** Choices of the person that did not reach every connected machine, and what to do about it. */
export function EscolhasPorEnviar() {
  const gt = useGT();
  const { pending, unsendable } = usePersonSyncStatus();
  const { entries } = useAtomValue(environmentCatalog.catalogValueAtom);
  if (pending.length === 0 && unsendable.length === 0) return null;
  const names = (keys: ReadonlyArray<string>) =>
    keys.map((key) => inLanguage(personChoiceName(key))).join(", ");
  const line = ({ environmentId, reason, keys }: (typeof pending)[number]) => {
    const machine = entries.get(environmentId)?.target.label ?? environmentId;
    const settings = names(keys);
    switch (reason) {
      case "retrying":
        return gt`${{ machine }} did not take these yet, and the app keeps trying: ${{ settings }}.`;
      case "outdated":
        return gt`${{ machine }} has an older version of the app. Update it there to share your choices.`;
      case "denied":
        return gt`This device may not change settings on ${{ machine }}, so your choices do not go there.`;
      case "partial":
        return gt`${{ machine }} does not know these yet: ${{ settings }}. Update the app there.`;
    }
  };
  return (
    <div role="status" className="shrink-0 border-b px-4 py-3 text-sm">
      <p className="font-medium">{gt`Choices still to send`}</p>
      <ul className="text-muted-foreground">
        {pending.map((one) => (
          <li key={one.environmentId}>{line(one)}</li>
        ))}
        {unsendable.length > 0 ? (
          <li>
            {gt`Too big to send, so they stay on this device: ${{ settings: names(unsendable) }}.`}
          </li>
        ) : null}
      </ul>
    </div>
  );
}
