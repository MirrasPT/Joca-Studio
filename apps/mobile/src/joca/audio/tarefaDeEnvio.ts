/**
 * The work Android starts without a screen while recordings wait to be sent. `index.ts` imports
 * this first: a task Android asks for before it is registered is dropped.
 */
import { AppRegistry } from "react-native";

let ready: (send: () => Promise<void>) => void = () => {};
const sender = new Promise<() => Promise<void>>((resolve) => {
  ready = resolve;
});

/** Called once the queue is running. */
export const setJocaAudioSender = (send: () => Promise<void>) => ready(send);

AppRegistry.registerHeadlessTask("JocaEnvioAudio", () => async () => {
  const send = await sender;
  await send();
});
