/** Recordings kept on this phone until their text is in the chat. */
import type { JocaAudioStorage } from "@t3tools/client-runtime/state/joca-audio";
import { Directory, File, Paths } from "expo-file-system";

import { writeFileAtomically } from "../../lib/atomic-file";

function directory() {
  const found = new Directory(Paths.document, "joca-audios");
  found.create({ idempotent: true, intermediates: true });
  return found;
}
const entryFile = (jobId: string) => new File(directory(), `${jobId}.json`);
const audioFile = (jobId: string) => new File(directory(), `${jobId}.audio`);

export const jocaAudioStorage: JocaAudioStorage = {
  load: () =>
    Promise.all(
      directory()
        .list()
        .filter((file) => file instanceof File)
        .filter((file) => file.name.endsWith(".json"))
        .map((file) => file.text()),
    ),
  save: async (jobId, entry, audio) => {
    // The entry comes last: once it exists, its audio is whole.
    if (audio) await writeFileAtomically(audioFile(jobId), audio);
    await writeFileAtomically(entryFile(jobId), entry);
  },
  readAudio: async (jobId) => {
    const file = audioFile(jobId);
    return file.exists ? file.bytes() : null;
  },
  remove: async (jobId) => {
    for (const file of [entryFile(jobId), audioFile(jobId)]) if (file.exists) file.delete();
  },
};
