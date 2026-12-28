import type { BotaoDoAviso } from "@t3tools/shared/jocaAvisos";
import { msg, mSource } from "gt-react-native";

import type { MessageResolver } from "../../i18n/messages";

/** O texto de cada botão, igual no cartão e no aviso do sistema. */
export function rotuloDoBotao(botao: BotaoDoAviso, resolve: MessageResolver = mSource): string {
  switch (botao) {
    case "approve":
      return resolve(msg`Approve`);
    case "decline":
      return resolve(msg`Decline`);
    case "once":
      return resolve(msg`Just this once`);
    case "chat":
      return resolve(msg`Always allow in this chat`);
    case "always":
      return resolve(msg`Always allow`);
    case "no":
      return resolve(msg`Don't allow`);
    case "run":
      return resolve(msg`Run it now`);
    case "skip":
      return resolve(msg`Don't run it`);
    case "stop":
      return resolve(msg`Stop it`);
    case "keep":
      return resolve(msg`Let it go on`);
    case "stopWaiting":
      return resolve(msg`Stop waiting`);
    case "confirmOrder":
      return resolve(msg`Confirm this order`);
    case "refuseOrder":
      return resolve(msg`No`);
  }
}
