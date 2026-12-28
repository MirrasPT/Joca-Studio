/** Where a normal push of the agents goes without asking, on this machine. */
import { TRUST_REFUSED, trustedPushWritten } from "@t3tools/client-runtime/state/joca-github";
import type { EnvironmentId, JocaTrustedPush } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { useServerConfigs } from "../../state/entities";
import { changeTrustedPush, useCanChangeTrustedPushes } from "./rpc";

export function TrustedPushesSection(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const { environmentId } = props;
  const pushes = useServerConfigs().get(environmentId)?.settings?.jocaTrustedPushes;
  const canChange = useCanChangeTrustedPushes(environmentId);
  const [address, setAddress] = useState("");
  const [branch, setBranch] = useState("main");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const written = trustedPushWritten(address, branch);
  // A machine from before this has no list to change.
  if (pushes === undefined) return null;

  const change = async (action: "add" | "remove", push: JocaTrustedPush) => {
    setBusy(true);
    setError(null);
    const result = await changeTrustedPush(environmentId, { action, push });
    setBusy(false);
    if (result._tag === "Failure") return setError(result.error);
    if (result.value.state !== "saved")
      return setError(messages(TRUST_REFUSED[result.value.state]));
    if (action === "add") setAddress("");
  };

  return (
    <ListSection
      title={gt`Where agents send without asking`}
      separated
      problem={
        error ??
        (written === null && address.trim() !== ""
          ? gt`Write the whole address, as the project has it and without a password, and one branch.`
          : undefined)
      }
      footer={gt`For private places of your own, such as a copy of your notes on another machine. Only new work on that exact branch goes there. Deleting, replacing history and tags still ask you.`}
    >
      {pushes.map((push) => (
        <ListRow
          key={`${push.address} ${push.branch}`}
          label={push.address}
          description={push.branch}
          disabled={busy || !canChange}
          onPress={() =>
            void Dialog.confirm({
              title: gt`Ask again before sending here?`,
              message: `${push.address} · ${push.branch}`,
              confirmText: gt`Remove`,
              onConfirm: () => void change("remove", push),
            })
          }
        />
      ))}
      <ListInputRow
        label={gt`Address`}
        accessibilityLabel={gt`Repository address`}
        value={address}
        placeholder="git@192.168.1.20:notes.git"
        keyboard="verbatim"
        disabled={busy || !canChange}
        onChangeText={(value) => {
          setAddress(value);
          setError(null);
        }}
      />
      <ListInputRow
        label={gt`Branch`}
        value={branch}
        keyboard="verbatim"
        disabled={busy || !canChange}
        onChangeText={(value) => {
          setBranch(value);
          setError(null);
        }}
      />
      <ListActionRow
        label={gt`Add`}
        loading={busy}
        disabled={written === null || !canChange}
        onPress={() => {
          if (written !== null) void change("add", written);
        }}
      />
    </ListSection>
  );
}
