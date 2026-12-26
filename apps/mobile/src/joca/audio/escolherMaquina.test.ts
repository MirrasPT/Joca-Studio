import { EnvironmentId, type EnvironmentMachineKind } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { pickJocaAudioMachine } from "./escolherMaquina";

const machine = (name: string, kind: EnvironmentMachineKind) => ({
  id: EnvironmentId.make(name),
  kind,
});
const vps = machine("vps", "server");
const laptop = machine("laptop", "laptop");
const desktop = machine("desktop", "desktop");

it.each([
  { from: [vps, laptop, desktop], ready: ["vps", "laptop", "desktop"], expected: "laptop" },
  { from: [vps, laptop, desktop], ready: ["vps", "desktop"], expected: "desktop" },
  { from: [vps, laptop], ready: ["vps"], expected: "vps" },
  { from: [laptop], ready: [], expected: null },
])("sends the audio to $expected when $ready can transcribe", async ({ from, ready, expected }) => {
  const isReady = async (id: EnvironmentId) => ready.some((name) => name === id);
  expect(await pickJocaAudioMachine(null, from, isReady)).toBe(expected);
});

it("picks no machine until the choice in Settings was read", async () => {
  expect(await pickJocaAudioMachine(undefined, [laptop], async () => true)).toBeNull();
});
