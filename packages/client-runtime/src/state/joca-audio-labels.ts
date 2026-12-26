import { msg, part, plural } from "gt-i18n";

import type { JocaPendingAudio } from "./joca-audio.ts";

/** What the person reads beside an audio that is still on its way. */
export function jocaAudioLabel({ status, errorCode, waitingFor }: JocaPendingAudio) {
  switch (waitingFor) {
    case "connection":
      return msg("The chat's machine did not answer. It will be tried again");
    case "link":
      return msg("Waiting for one of your devices to connect to the chat's machine");
    case "agent":
      return msg("Waiting for the agent to stop, to change the chat's mode");
    case "access":
      return msg(
        "The link between the machines can't write in this chat. Open the app on a device connected to both",
      );
  }
  switch (status) {
    case "unsent":
      return msg("To be sent");
    case "sending":
      return msg("Sending the audio");
    case "waiting":
      return msg("In line");
    case "away":
      return msg("Its machine is off. It goes on when the machine is back");
    case "transcribing":
      return msg("Transcribing");
    case "cleaning":
      return msg("Cleaning up the text");
    case "delivering":
      return msg("Going into the chat");
    case "draft":
      return msg("Ready for you to review");
    case "failed":
      switch (errorCode) {
        case "no-speech":
          return msg("No speech was heard");
        case "delivery":
          return msg("The text could not get into the chat");
        case "storage":
          return msg("The audio could not be saved");
        default:
          return msg("The audio could not be transcribed");
      }
  }
}

/** What else the person must know before closing the app, or null. */
export function jocaAudioNote(
  { unsaved, sent, status, hasWritten }: JocaPendingAudio,
  sendsFromDraft: boolean,
) {
  if (unsaved && !sent)
    return msg("This device could not store it. Keep the app open until it is sent");
  if (sendsFromDraft && status !== "failed")
    return msg("If you close the app before it is sent, the text stays as a draft");
  if (hasWritten) return msg("It takes what you had typed with it");
  return null;
}

/** For the question before deleting a chat. */
export const jocaAudiosLostLabel = (count: number) =>
  msg`${plural({ count }, { one: part`${{ count }} audio has not reached this chat yet. It is deleted too.`, other: part`${{ count }} audios have not reached this chat yet. They are deleted too.` })}`;

/** For the question before deleting a project. */
export const jocaProjectAudiosLostLabel = (count: number) =>
  msg`${plural({ count }, { one: part`${{ count }} audio has not reached its chat yet. It is deleted too.`, other: part`${{ count }} audios have not reached their chats yet. They are deleted too.` })}`;

export const jocaAudioForgottenLabel = msg("An audio has been waiting for a month");
export const jocaAudioForgottenHint = msg(
  "It is not in its chat yet. Open the chat to listen to it, send it or delete it.",
);
