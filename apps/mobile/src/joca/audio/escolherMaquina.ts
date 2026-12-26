import type {
  EnvironmentId,
  EnvironmentMachineKind,
  VoiceTranscriptionDestination,
} from "@t3tools/contracts";

const isRented = (kind: EnvironmentMachineKind) => kind === "server" || kind === "cloud";

/**
 * The one chosen in Settings, even if it has to be waited for; otherwise the first computer ready to
 * transcribe, and a server only when no computer is. `undefined` is a choice not read yet.
 */
export async function pickJocaAudioMachine(
  chosen: VoiceTranscriptionDestination | null | undefined,
  machines: ReadonlyArray<{ readonly id: EnvironmentId; readonly kind: EnvironmentMachineKind }>,
  isReady: (id: EnvironmentId) => Promise<boolean>,
): Promise<EnvironmentId | null> {
  if (chosen === undefined) return null;
  if (chosen)
    return chosen.kind === "environment" && machines.some(({ id }) => id === chosen.environmentId)
      ? chosen.environmentId
      : null;
  const computersFirst = [...machines].sort(
    (a, b) => Number(isRented(a.kind)) - Number(isRented(b.kind)),
  );
  for (const { id } of computersFirst) if (await isReady(id)) return id;
  return null;
}
