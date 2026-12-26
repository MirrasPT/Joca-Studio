// Joca Studio — a deleted assistant's screen is erased by the computer's service, which may be off
// or busy just then, or on a linked machine: what is left to erase waits here, one empty file each.
import type { AssistantId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

/** Screens of this machine's computer still to erase. */
export const forgetFolder = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "joca-virtual-forget");

/** Deleted assistants the linked machines have not all heard of yet. */
export const forgetLinkedFolder = (path: Path.Path, stateDir: string) =>
  path.join(stateDir, "joca-virtual-forget-linked");

const note = Effect.fn("JocaVirtual.note")(function* (folder: string, name: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fs.makeDirectory(folder, { recursive: true }).pipe(
    Effect.andThen(fs.writeFileString(path.join(folder, name), "")),
    Effect.catch((cause) =>
      Effect.logWarning("Could not note the screen to erase", { name, cause }),
    ),
  );
});

/** Erases one screen of this machine's computer, as soon as it can. */
export const forgetHere = Effect.fn("JocaVirtual.forgetHere")(function* (
  stateDir: string,
  screen: AssistantId,
) {
  const path = yield* Path.Path;
  yield* note(forgetFolder(path, stateDir), screen);
});

/** A deleted assistant: its screen here, and on every linked machine. */
export const forgetAssistant = Effect.fn("JocaVirtual.forgetAssistant")(function* (
  stateDir: string,
  assistantId: AssistantId,
) {
  const path = yield* Path.Path;
  yield* note(forgetFolder(path, stateDir), assistantId);
  yield* note(forgetLinkedFolder(path, stateDir), assistantId);
});
