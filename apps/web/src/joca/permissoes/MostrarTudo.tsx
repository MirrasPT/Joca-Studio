import { useGT } from "gt-react";

import { Button } from "../../components/ui/button";
import type { useWholeRequest } from "./inteiro";

/** Under a request whose card hides something: the yes only comes once all of it was shown. */
export function ShowWhole(props: {
  readonly reading: ReturnType<typeof useWholeRequest>;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { reading } = props;
  if (reading.shown) return null;
  if (reading.error !== null) {
    return (
      <div className="flex flex-wrap items-center gap-2" role="alert">
        <p className="min-w-0 flex-1 text-muted-foreground text-xs">{reading.error}</p>
        <Button size="xs" variant="outline" onClick={reading.again}>
          {gt`Try again`}
        </Button>
      </div>
    );
  }
  // On its way: without a word a slow link looks like a card that is stuck.
  if (reading.busy) {
    return (
      <p className="text-muted-foreground text-xs" role="status">
        {gt`Loading…`}
      </p>
    );
  }
  if (!reading.canShow) return null;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="min-w-0 flex-1 text-muted-foreground text-xs">
        {gt`Part of this is hidden because it may be a password. To approve it, show all of it first.`}
      </p>
      <Button size="xs" variant="outline" disabled={props.disabled} onClick={reading.show}>
        {gt`Show all`}
      </Button>
    </div>
  );
}
