import type { JocaMemoryEntry, JocaMemoryFile, JocaMemoryPending } from "@t3tools/contracts";
import { temSegredo } from "@t3tools/shared/jocaSegredos";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { motivoDaAmeaca, ocupacao, propostaDoPendente } from "./logica";

export function Ficheiro(props: {
  readonly file: JocaMemoryFile;
  readonly titulo: string;
  readonly ocupado: boolean;
  readonly onMudar: (entry: JocaMemoryEntry) => void;
  readonly onTirar: (entry: JocaMemoryEntry) => void;
  readonly onJuntar: () => void;
  readonly onAbrirCofre: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { file } = props;
  return (
    <View className="gap-2 pt-2">
      <View className="flex-row items-center justify-between gap-2">
        <View className="shrink gap-0.5">
          <Text className="text-sm font-t3-medium text-foreground">{props.titulo}</Text>
          <Text className="text-xs text-foreground-muted">
            {ocupacao(file.used, file.limit, messages).label}
          </Text>
        </View>
        <Button
          label={gt({ context: "verb, adds a memory entry" })`Add`}
          disabled={props.ocupado}
          onPress={props.onJuntar}
        />
      </View>
      {file.entries.length === 0 ? (
        <Text className="text-sm text-foreground-muted">{gt`Nothing here yet.`}</Text>
      ) : (
        file.entries.map((entry) => (
          <View key={entry.text} className="gap-2 rounded-xl border border-border p-3">
            {entry.secret === true || entry.blocked === "secret" ? (
              <TextoTapado texto={entry.text} />
            ) : (
              <Text className="text-sm text-foreground">{entry.text}</Text>
            )}
            {entry.blocked === null ? null : (
              <Text className="text-xs text-warning-foreground">
                {gt`Blocked: the assistant doesn't see this entry because ${{ reason: motivoDaAmeaca(entry.blocked, messages) }}.`}
              </Text>
            )}
            {entry.blocked === "secret" ? (
              <View className="gap-2">
                <Text className="text-xs text-warning-foreground">
                  {gt`Keep it in the vault instead, and delete it here.`}
                </Text>
                <Button label={gt`Open the vault`} onPress={props.onAbrirCofre} />
              </View>
            ) : null}
            {entry.blocked === null ? null : (
              <Text className="text-xs text-warning-foreground">
                {file.inFolder
                  ? gt`It stays in the linked folder's file and on your other machines until you delete it.`
                  : gt`It stays on your other machines until you delete it.`}
              </Text>
            )}
            <View className="flex-row justify-end gap-2">
              <Button
                label={
                  entry.blocked === null
                    ? gt({ context: "verb, removes a memory entry" })`Remove`
                    : gt`Delete`
                }
                disabled={props.ocupado}
                onPress={() => props.onTirar(entry)}
              />
              <Button
                label={gt({ context: "verb, edits a memory entry" })`Change`}
                disabled={props.ocupado}
                onPress={() => props.onMudar(entry)}
              />
            </View>
          </View>
        ))
      )}
    </View>
  );
}

/** A fact that is out of the memory, for the person to put in it or delete. */
export function PorJuntar(props: {
  readonly texto: string;
  /** It was in the memory before. */
  readonly saiu?: boolean;
  readonly ocupado: boolean;
  readonly onJuntar: () => void;
  readonly onApagar: () => void;
}) {
  const gt = useGT();
  return (
    <View className="gap-2 rounded-xl border border-border p-3">
      {temSegredo(props.texto) ? (
        <TextoTapado texto={props.texto} />
      ) : (
        <Text className="text-sm text-foreground">{props.texto}</Text>
      )}
      <View className="flex-row justify-end gap-2">
        <Button
          label={props.saiu ? gt`Delete for good` : gt`Delete`}
          disabled={props.ocupado}
          onPress={props.onApagar}
        />
        <Button
          label={
            props.saiu
              ? gt({ context: "puts a fact back in the memory" })`Bring back`
              : gt({ context: "verb, adds a memory entry" })`Add`
          }
          disabled={props.ocupado}
          onPress={props.onJuntar}
        />
      </View>
    </View>
  );
}

/** What looks like a password, out of sight until the person asks to see it. */
export function TextoTapado({ texto }: { readonly texto: string }) {
  const gt = useGT();
  const [aVista, setAVista] = useState(false);
  return (
    <View className="flex-row items-center justify-between gap-2">
      <Text className="shrink text-sm text-foreground">{aVista ? texto : "••••••••"}</Text>
      <Button
        label={
          aVista
            ? gt({ context: "covers a password again" })`Hide`
            : gt({ context: "uncovers what looks like a password" })`Show`
        }
        onPress={() => setAVista((antes) => !antes)}
      />
    </View>
  );
}

export function Proposta(props: {
  readonly pending: JocaMemoryPending;
  readonly ocupado: boolean;
  readonly onDecidir: (approve: boolean) => void;
}) {
  const gt = useGT();
  const { pending } = props;
  const proposta = propostaDoPendente(pending);
  return (
    <View className="gap-2 rounded-xl border border-border p-3">
      <Text className="text-xs text-foreground-muted">
        {pending.entry === ""
          ? gt`The assistant wants to save this`
          : pending.action === "remove"
            ? gt`The assistant wants to delete this entry`
            : gt`The assistant wants to change this entry`}
      </Text>
      {pending.entry === "" ? null : temSegredo(pending.entry) ? (
        <TextoTapado texto={pending.entry} />
      ) : (
        <Text className="text-sm text-foreground-muted">{pending.entry}</Text>
      )}
      {proposta === null ? null : temSegredo(proposta) ? (
        <TextoTapado texto={proposta} />
      ) : (
        <Text className="text-sm text-foreground">{proposta}</Text>
      )}
      <Text className="text-xs text-foreground-muted">
        {gt`Because you said: “${{ evidence: pending.evidence }}”`}
      </Text>
      <View className="flex-row justify-end gap-2">
        <Button
          label={gt`Reject`}
          disabled={props.ocupado}
          onPress={() => props.onDecidir(false)}
        />
        <Button
          label={gt`Approve`}
          tone="primary"
          disabled={props.ocupado}
          onPress={() => props.onDecidir(true)}
        />
      </View>
    </View>
  );
}
