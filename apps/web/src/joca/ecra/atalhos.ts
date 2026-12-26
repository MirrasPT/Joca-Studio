/** The record shortcut, seen from the page: the same path as the record button of the chat. */
import { jocaScreenSession, type JocaScreenTarget } from "./sessao";

const chats: Array<JocaScreenTarget> = [];

/** A chat on screen that can be recorded for; the last one to appear gets the shortcut. */
export function offerScreenChat(chat: JocaScreenTarget): () => void {
  chats.push(chat);
  return () => {
    const index = chats.indexOf(chat);
    if (index >= 0) chats.splice(index, 1);
  };
}

/** `false`: there is no chat on screen to record for. */
export function pressRecordShortcut(input: {
  readonly openPicker: (chat: JocaScreenTarget) => void;
  readonly session?: typeof jocaScreenSession;
}): boolean {
  const { openPicker, session = jocaScreenSession } = input;
  const { status, reviewCapture } = session.getSnapshot();
  // Stops and opens the review: nothing is sent without the person pressing Send.
  if (status === "recording") void session.stopForReview();
  else if (reviewCapture) session.openReview();
  else if (!session.isStarting()) {
    const chat = chats.at(-1);
    if (!chat) return false;
    openPicker(chat);
  }
  return true;
}
