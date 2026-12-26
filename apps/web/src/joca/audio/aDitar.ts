import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { hasActiveVoiceInput } from "../../speech/voiceInputSession";
import { asksAboutAudios } from "./apagarChat";

/** True while something said to that chat is not in it yet, or is still being said. */
export const isDictatingTo = (chat: ScopedThreadRef) =>
  asksAboutAudios(chat) || hasActiveVoiceInput(scopedThreadKey(chat));
