import type { JocaSkillVersion } from "@t3tools/contracts";
import { T, useLocale } from "gt-react";

import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";

/** The versions of a skill that an update or a deletion took the place of. */
export function VersoesDaSkill(props: {
  readonly name: string;
  readonly versoes: ReadonlyArray<JocaSkillVersion>;
  readonly onClose: () => void;
  readonly onVoltar: (versionId: string) => void;
}) {
  const locale = useLocale();
  const quando = new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" });
  return (
    <Dialog open onOpenChange={(aberto) => (aberto ? undefined : props.onClose())}>
      <DialogPopup className="max-w-lg">
        <DialogHeader>
          <DialogTitle>
            <T>Earlier versions</T>
          </DialogTitle>
          <DialogDescription>
            <span data-joca-sem-traducao>{props.name}</span>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <ul className="flex flex-col gap-2">
            {props.versoes.map(({ id, at, changed }) => (
              <li
                key={id}
                className="flex items-center justify-between gap-2 rounded-md border border-border p-2 text-sm"
              >
                <span className="flex flex-col">
                  {quando.format(Date.parse(at))}
                  {changed ? (
                    <span className="text-xs text-muted-foreground">
                      <T>With your changes</T>
                    </span>
                  ) : null}
                </span>
                <Button size="xs" variant="outline" onClick={() => props.onVoltar(id)}>
                  <T>Go back to this one</T>
                </Button>
              </li>
            ))}
          </ul>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
