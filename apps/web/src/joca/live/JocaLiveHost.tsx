import { FalarComOControlo } from "../controlo/FalarComOControlo";
import { ConversaPorVozAnfitriao } from "../conversaVoz/ConversaPorVozAnfitriao";

/** Mounted once outside the chat, so a live session survives changing chats. */
export function JocaLiveHost() {
  return (
    <>
      <FalarComOControlo />
      <ConversaPorVozAnfitriao />
    </>
  );
}
