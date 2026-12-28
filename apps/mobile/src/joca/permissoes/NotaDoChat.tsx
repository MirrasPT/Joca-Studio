import type { notaDoChat } from "@t3tools/shared/jocaAvisos";
import { useGT } from "gt-react-native";

import { AppText as Text } from "../../components/ui/AppText";

/** What «Always allow in this chat» would let through, or that this one is asked every time. */
export function ChatNote({ note }: { readonly note: ReturnType<typeof notaDoChat> }) {
  const gt = useGT();
  return note === null ? null : (
    <Text className="text-xs text-foreground-muted">
      {note === "everyTime"
        ? gt`This is asked every time.`
        : gt`Always in this chat: ${{ phrase: note.phrase }}.`}
    </Text>
  );
}
