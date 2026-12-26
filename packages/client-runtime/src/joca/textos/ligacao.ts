import type { JocaTexts } from "./tipos.ts";

export const texts: JocaTexts = {
  exatas: {
    "Some access is still open": "Ainda há um acesso aberto",
    "Anyone on the same network could read what goes through it, the pairing code included. Continue only on a network you trust.":
      "Quem estiver na mesma rede pode ler o que passa, incluindo o código de emparelhamento. Continua só numa rede em que confies.",
    "Switch it off instead to keep it saved.": "Para o manter guardado, desliga-o em vez disso.",
    "Couldn't reach that computer. Check the address, and that Joca Studio is open there with Network access turned on.":
      "Não deu para chegar a esse computador. Confirma o endereço, e que o Joca Studio está aberto lá com o Acesso à rede ligado.",
  },
  padroes: {
    "The connection to {0} is not encrypted. Continue?":
      "A ligação a {0} não é cifrada. Continuar?",
    "Some access to {0} is still open": "Ainda há acesso aberto a {0}",
    "{0} is not connected. This app forgets it, but it may keep this app and your agents signed in until you end that there; the app tells you how. To end it all now, connect it first.":
      "{0} não está ligado. Esta app esquece-o, mas ele pode continuar a aceitar esta app e os teus agentes até acabares com isso lá; a app diz-te como. Para acabar já com tudo, liga-o primeiro.",
    "This app signs out of {0} and clears its cached threads here. Switch it off instead to keep it saved.":
      "Esta app deixa de ter acesso a {0} e limpa os chats dele guardados aqui. Para o manter guardado, desliga-o em vez disso.",
    "This app signs out of {0}, and agents there and on {1} can no longer work on each other. Devices paired through that computer are signed out too. Its cached threads here are cleared. Switch it off instead to keep it saved.":
      "Esta app deixa de ter acesso a {0}, e os agentes de lá e de {1} deixam de poder trabalhar um no outro. Os aparelhos emparelhados através desse computador também perdem o acesso. Os chats dele guardados aqui são limpos. Para o manter guardado, desliga-o em vez disso.",
    "This app is still signed in on {0}. There, open Settings → Machines and phone → Sharing & access and revoke it.":
      "Esta app ainda tem acesso a {0}. Nesse computador, abre Definições → Máquinas e telemóvel → Partilha e acesso e revoga-o.",
    "Agents on {0} may still work on {1}. There, in Sharing & access, revoke the client whose name ends in {2}.":
      "Os agentes de {0} ainda podem trabalhar em {1}. Nesse computador, em Partilha e acesso, revoga o cliente cujo nome acaba em {2}.",
    "Couldn't check what {0} still has on {1}. Look for its name in Sharing & access.":
      "Não deu para ver que acessos {0} ainda tem a {1}. Procura o nome dele em Partilha e acesso.",
    "{0} may still get into {1} through these. Revoke in Sharing & access the ones that are not from another computer of yours.":
      "{0} ainda pode entrar em {1} por aqui. Revoga em Partilha e acesso os que não são de outro computador teu.",
    "Forget {0}? Agents here stop working there, and their session on {1} ends too if it answers. Agents on {2} can still work here if they are in Sharing & access.":
      "Esquecer {0}? Os agentes daqui deixam de trabalhar lá, e a sessão deles em {1} também acaba, se ele responder. Os agentes de {2} podem continuar a trabalhar aqui, se estiverem em Partilha e acesso.",
    "This app signs out of {0} and clears its cached threads on this device. Links between your computers stay as they are.":
      "Esta app deixa de ter acesso a {0} e limpa os chats dele guardados neste aparelho. As ligações entre os teus computadores ficam como estão.",
    "{0} is not connected. This app forgets it, but it may keep this app signed in until you revoke it there. To end it now, connect it first.":
      "{0} não está ligado. Esta app esquece-o, mas ele pode continuar a aceitá-la até a revogares lá. Para acabar já com isso, liga-o primeiro.",
  },
};
