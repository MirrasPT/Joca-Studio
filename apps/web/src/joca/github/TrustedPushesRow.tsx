import { useAtomValue } from "@effect/atom-react";
import { TRUST_REFUSED, trustedPushWritten } from "@t3tools/client-runtime/state/joca-github";
import type { EnvironmentId, JocaTrustedPush } from "@t3tools/contracts";
import { T, useGT, useMessages } from "gt-react";
import { useId, useState } from "react";

import { SettingsRow } from "~/components/settings/settingsLayout";
import { useOptionalSettingsScope } from "~/components/settings/SettingsScopeContext";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { useEnvironmentSettings } from "~/hooks/useSettings";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";
import { changeTrustedPush, useCanChangeTrustedPushes } from "./rpc";

/** Where a normal push of the agents goes without asking, on the machine the page shows. */
export function JocaTrustedPushesRow() {
  const scope = useOptionalSettingsScope();
  const local = useAtomValue(localEnvironmentIdAtom);
  const environmentId =
    scope?.environment?.connection.phase === "connected" ? scope.environment.environmentId : local;
  return environmentId === null ? null : (
    <TrustedPushes key={environmentId} environmentId={environmentId} />
  );
}

function TrustedPushes({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const pushes = useEnvironmentSettings(environmentId, (s) => s.jocaTrustedPushes);
  const canChange = useCanChangeTrustedPushes(environmentId);
  const [address, setAddress] = useState("");
  const [branch, setBranch] = useState("main");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const written = trustedPushWritten(address, branch);
  const incomplete = written === null && address.trim() !== "";

  const change = async (action: "add" | "remove", push: JocaTrustedPush) => {
    setBusy(true);
    setError(null);
    const result = await changeTrustedPush(environmentId, { action, push });
    setBusy(false);
    if (result._tag === "Failure") return setError(result.error);
    if (result.value.state !== "saved") return setError(m(TRUST_REFUSED[result.value.state]));
    if (action === "add") setAddress("");
  };

  return (
    <SettingsRow
      id="joca-trusted-pushes"
      title={gt`Where agents send without asking`}
      description={
        <T>
          For private places of your own, such as a copy of your notes on another machine. Only new
          work on that exact branch goes there. Deleting, replacing history and tags still ask you.
        </T>
      }
    >
      {pushes.length === 0 ? null : (
        <ul className="grid gap-1 pt-3">
          {pushes.map((push) => (
            <li key={`${push.address} ${push.branch}`} className="flex items-center gap-3 text-sm">
              <span className="min-w-0 flex-1 break-all" data-joca-sem-traducao>
                {push.address} · {push.branch}
              </span>
              <Button
                size="sm"
                variant="outline"
                disabled={busy || !canChange}
                aria-label={gt`Ask again before sending to ${{ address: push.address }}, ${{ branch: push.branch }}`}
                onClick={() => void change("remove", push)}
              >
                <T>Remove</T>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <form
        className="flex flex-wrap items-end gap-2 pt-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (written !== null && canChange && !busy) void change("add", written);
        }}
      >
        <div className="grid min-w-56 flex-1 gap-1">
          <Label htmlFor={`${id}-address`}>
            <T>Repository address</T>
          </Label>
          <Input
            id={`${id}-address`}
            value={address}
            placeholder="git@192.168.1.20:notes.git"
            disabled={busy || !canChange}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            aria-invalid={incomplete}
            aria-describedby={`${id}-help`}
            onChange={(event) => {
              setAddress(event.target.value);
              setError(null);
            }}
          />
        </div>
        <div className="grid w-36 gap-1">
          <Label htmlFor={`${id}-branch`}>
            <T>Branch</T>
          </Label>
          <Input
            id={`${id}-branch`}
            value={branch}
            disabled={busy || !canChange}
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            onChange={(event) => {
              setBranch(event.target.value);
              setError(null);
            }}
          />
        </div>
        <Button type="submit" variant="outline" disabled={written === null || busy || !canChange}>
          <T>Add</T>
        </Button>
      </form>
      <p id={`${id}-help`} className="pt-1 text-xs text-muted-foreground">
        {incomplete
          ? gt`Write the whole address, as the project has it and without a password, and one branch.`
          : null}
      </p>
      {error === null ? null : (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </SettingsRow>
  );
}
