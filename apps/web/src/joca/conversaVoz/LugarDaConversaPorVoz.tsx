// JOCA: VOZ-LIVE — the place in a chat where the call box is drawn, in the composer's stead. The
// conversation itself lives outside the chat (`ConversaPorVozAnfitriao`).
import { lugares } from "./estado";

export function LugarDaConversaPorVoz(props: { readonly threadKey: string }) {
  const { threadKey } = props;
  return <div ref={(lugar) => (lugar === null ? undefined : lugares.registar(threadKey, lugar))} />;
}
