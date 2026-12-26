/** Text that left the composer and is not in a safe place yet, for when the app closes meanwhile. */
import { ThreadId, EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import { readLocalStorageValue, writeLocalStorageValue } from "../../hooks/useLocalStorage";
import { randomUUID } from "../../lib/utils";
import { isOwned, own } from "./posse";

const Held = Schema.Struct({
  id: Schema.String,
  target: Schema.Struct({
    kind: Schema.Literal("thread"),
    environmentId: EnvironmentId,
    threadId: ThreadId,
    draftId: Schema.optionalKey(Schema.String),
  }),
  text: Schema.String,
});
type Held = typeof Held.Type;
const Texts = Schema.Array(Held);
const KEY = "joca:audio-held-text:v1";
const read = () => readLocalStorageValue(KEY, [], Texts);
const write = (texts: ReadonlyArray<Held>) => writeLocalStorageValue(KEY, texts, [], Texts);
const lockOf = (id: string) => `joca-held-text:${id}`;
const forget = (id: string) => write(read().filter((held) => held.id !== id));

/** Call the result once the text is somewhere else. */
export function holdText({ target, text }: Pick<Held, "target" | "text">): () => void {
  const id = randomUUID();
  const release = own(lockOf(id));
  write([...read(), { id, target, text }]);
  return () => {
    forget(id);
    release();
  };
}

/** Gives back what a page that ended was holding. */
export async function returnHeldTexts(
  putBack: (held: Pick<Held, "target" | "text">) => void,
): Promise<void> {
  for (const held of read()) {
    if (await isOwned(lockOf(held.id))) continue;
    putBack(held);
    forget(held.id);
  }
}
