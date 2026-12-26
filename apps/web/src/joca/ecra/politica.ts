import type { JocaScreenPreparationPolicy } from "@t3tools/contracts";
import { useGT } from "gt-react";

export const SCREEN_POLICIES: ReadonlyArray<JocaScreenPreparationPolicy> = [
  "gemini-if-connected",
  "antigravity",
  "local",
];

/** Who prepares a recording and what leaves the computer, in the same words everywhere. */
export function useScreenPolicyTexts(): {
  readonly labels: Record<JocaScreenPreparationPolicy, string>;
  readonly leaves: Record<JocaScreenPreparationPolicy, string>;
} {
  const gt = useGT();
  return {
    labels: {
      "gemini-if-connected": gt`Gemini, if connected`,
      antigravity: gt`Antigravity`,
      local: gt`Always on this computer`,
    },
    leaves: {
      "gemini-if-connected": gt`With Gemini connected, Google receives the video without sound, the text of what you said, your clicks, and the name of the program and window. Your voice is not sent to Google: the computer where the chat runs turns it into text. Without Gemini, everything is prepared there. With transcript clean-up on, its model also gets the part of the text you keep, when you send.`,
      antigravity: gt`Antigravity sends to Google, with the account signed in to it, the video without sound, the text of what you said, your clicks, and the name of the program and window. Your voice is not sent to Google: the computer where the chat runs turns it into text. With transcript clean-up on, its model also gets the part of the text you keep, when you send.`,
      local: gt`Nothing goes to Google: the pictures and the text are prepared on the computer where the chat runs.`,
    },
  };
}
