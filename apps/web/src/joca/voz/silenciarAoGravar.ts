// Joca Studio — U2: o som do sistema fica sem som enquanto alguma gravação de voz está a gravar.
// Cada controlador de voz é um dono; o som volta quando o último deixa de gravar. Só na app de
// computador (ponte `jocaDesktop`); o processo principal repõe o som se a janela morrer a meio.
type SetSystemAudioMuted = (muted: boolean) => Promise<unknown>;

const recording = new Set<object>();

function setSystemAudioMuted(): SetSystemAudioMuted | undefined {
  return (globalThis as { jocaDesktop?: { setSystemAudioMuted?: SetSystemAudioMuted } }).jocaDesktop
    ?.setSystemAudioMuted;
}

export function setRecordingForSystemMute(owner: object, isRecording: boolean): void {
  const before = recording.size > 0;
  if (isRecording) recording.add(owner);
  else recording.delete(owner);
  const after = recording.size > 0;
  if (before === after) return;
  setSystemAudioMuted()?.(after).catch((error: unknown) =>
    console.warn("[joca:voz] could not change the system mute", error),
  );
}
