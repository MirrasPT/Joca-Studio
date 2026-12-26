/** Text that left the composer and is not in a safe place yet, for when the app closes meanwhile. */
import { JocaAudioTarget } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { Directory, File, Paths } from "expo-file-system";

import { uuidv4 } from "../../lib/uuid";

const Held = Schema.fromJsonString(Schema.Struct({ target: JocaAudioTarget, text: Schema.String }));
type Held = typeof Held.Type;
const encode = Schema.encodeSync(Held);
const decode = Schema.decodeSync(Held);

function directory() {
  const found = new Directory(Paths.document, "joca-held-texts");
  found.create({ idempotent: true, intermediates: true });
  return found;
}

/** Call the result once the text is somewhere else. */
export function holdText(held: Held): () => void {
  try {
    const file = new File(directory(), `${uuidv4()}.json`);
    file.writeSync(encode(held));
    return () => {
      if (file.exists) file.delete();
    };
  } catch (error) {
    // Sending goes on: this copy only matters if the app closes now.
    console.warn("[joca] the text could not be held", error);
    return () => {};
  }
}

/** What an app that ended was holding. Call `release` once it is back in its draft. */
export const heldTexts = () =>
  directory()
    .list()
    .filter((file) => file instanceof File)
    .flatMap((file) => {
      const release = () => file.delete();
      try {
        return [{ ...decode(file.textSync()), release }];
      } catch {
        release();
        return [];
      }
    });
