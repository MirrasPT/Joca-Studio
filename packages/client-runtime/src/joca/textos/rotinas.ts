import type { JocaTexts } from "./tipos.ts";

export const texts: JocaTexts = {
  exatas: {
    "Turned off: the project it worked in was removed.":
      "Desligada: o projeto onde trabalhava foi retirado.",
    "The project they worked in was removed. They now work in this assistant's folder.":
      "O projeto onde trabalhavam foi retirado. Agora trabalham na pasta deste assistente.",
    "Couldn't turn on a routine": "Não deu para ligar uma rotina",
    "A routine repeats at the hours you choose. An alarm rings once and is done. You can also ask for them in the chat.":
      "Uma rotina repete-se às horas que escolheres. Um alarme toca uma vez e fica feito. Também os podes pedir no chat.",
    Alarm: "Alarme",
    Assistant: "Assistente",
    "Bot does it": "Um bot faz",
    "Couldn't read the routines": "Não foi possível ler as rotinas",
    "Couldn't resume": "Não foi possível retomar",
    "Couldn't save the answer": "Não foi possível guardar a resposta",
    "Everything is stopped. Routines don't run until you resume.":
      "Tudo parado. As rotinas não correm até retomares.",
    "Hasn't run yet": "Ainda não correu",
    "How it works": "Como trabalha",
    "Last run": "Última vez",
    "Message in the chat": "Mensagem no chat",
    "New alarm": "Novo alarme",
    "New routine": "Nova rotina",
    "No routines": "Sem rotinas",
    "No routines. A routine repeats at the hours you choose. An alarm rings once and is done. You can also ask for them in the chat.":
      "Sem rotinas. Uma rotina repete-se às horas que escolheres. Um alarme toca uma vez e fica feito. Também os podes pedir no chat.",
    "Routines and alarms": "Rotinas e alarmes",
    "The assistant's chat": "O chat do assistente",
    "They show up when the machine is back.": "Aparecem quando a máquina voltar.",
    "This changed on another device. Saving replaces it with what is here.":
      "Mudou noutro aparelho. Se guardares, fica o que está aqui.",
    "Waiting for the assistant": "À espera do assistente",
    "Without an assistant": "Sem assistente",
    "Create alarm": "Criar alarme",
    "Create routine": "Criar rotina",
    "Save alarm": "Guardar alarme",
    "Save routine": "Guardar rotina",
    "Edit alarm": "Editar alarme",
    "Edit routine": "Editar rotina",
    "It rings once, at the time you choose.": "Toca uma vez, à hora que escolheres.",
    "Something that repeats at the hours you choose.":
      "Algo que se repete às horas que escolheres.",
    "e.g. Morning summary": "p. ex. Resumo da manhã",
    "e.g. Drink water": "p. ex. Beber água",
    "What to remind you of": "O que te devo lembrar",
    "What to do": "O que fazer",
    "What should be done each time?": "O que deve ser feito de cada vez?",
    "Rings on": "Toca a",
    "Something is missing": "Falta alguma coisa",
    "Write what the alarm should remind you of.": "Escreve o que o alarme te deve lembrar.",
    "Give the routine a name and say what it should do.":
      "Dá um nome à rotina e diz o que ela deve fazer.",
    "Start it when another app calls": "Começar quando outra app chamar",
    "When an app calls": "Quando uma app chama",
    "Turned off, it stays saved and does not run.": "Desligada, fica guardada e não corre.",
    "What it can do alone": "O que pode fazer sozinho",
    "It starts by asking before it changes anything. Once saved, you can change this here.":
      "Começa por pedir licença antes de mudar alguma coisa. Depois de guardar, podes mudar isto aqui.",
    "It reads and prepares on its own. Before it sends, deletes, publishes or pays, it asks you.":
      "Lê e prepara sozinho. Antes de enviar, apagar, publicar ou pagar, pede-te.",
    "It didn't run": "Não correu",
    "It runs next": "Corre já a seguir",
    "The assistant is busy in its chat. It runs on its own as soon as that ends.":
      "O assistente está ocupado no chat. A rotina corre sozinha assim que ele acabar.",
    "The run going on now ends with the access it had.":
      "A corrida de agora acaba com o acesso antigo.",
    "Use the time here": "Usar a hora daqui",
    "You said yes, but it reached its limit of runs per hour. Answer again later, or raise the limit.":
      "Disseste que sim, mas já chegou ao limite de corridas por hora. Responde outra vez mais tarde, ou sobe o limite.",
    "You said yes, but it couldn't start. You can try again.":
      "Disseste que sim, mas não conseguiu começar. Podes tentar outra vez.",
    "It didn't run: it reached its limit of runs per hour. Try again later, or raise the limit.":
      "Chegou ao limite de corridas por hora. Tenta mais tarde ou aumenta o limite.",
    "It didn't run: it already reached the end you set for it. Change when it stops to run it again.":
      "Já chegou ao fim que lhe marcaste. Para voltar a correr, muda quando ela para.",
    "It checked, and there was nothing new. No need to do anything.":
      "Foi ver e não havia nada de novo. Não precisas de fazer nada.",
    "It checked, and the result is already in its last run. No need to do anything.":
      "Foi ver, e o resultado já está na última corrida. Não precisas de fazer nada.",
    Notice: "Aviso",
    "Couldn't read the notices": "Não foi possível ler os avisos",
    "Notices and activity": "Avisos e atividade",
    "Notices and routines": "Avisos e rotinas",
    "Quiet hours are set under Notices and routines.":
      "As horas de silêncio definem-se em Avisos e rotinas.",
    "News goes to the assistant's chat": "As novidades vão para o chat do assistente",
    "News goes to notices": "As novidades vão para os avisos",
    "News goes to the chat and to notices": "As novidades vão para o chat e para os avisos",
    Instructions: "Instruções",
    "The assistant this belongs to no longer exists on this machine.":
      "O assistente desta rotina já não existe nesta máquina. Dá-a a outro.",
    "This assistant has no permanent chat yet.": "Este assistente ainda não tem um chat próprio.",
    "Skipped: everything was stopped at that time.": "Não correu: a essa hora estava tudo parado.",
    "A previous occurrence is held in the thread queue. Resume or remove it to run this task again.":
      "A corrida anterior ainda está à espera na fila do chat. Retoma-a ou tira-a para voltar a correr.",
    "The run failed.": "A corrida falhou.",
    "The run was stopped.": "A corrida foi parada.",
    "The run was cancelled.": "A corrida foi cancelada.",
    "The run was rolled back.": "A corrida foi desfeita.",
    "The run could not start.": "A corrida não conseguiu começar.",
    "The run failed to start.": "A corrida não conseguiu começar.",
    "The run time has passed. Pick a time in the future.":
      "Essa hora já passou. Escolhe uma hora que ainda não chegou.",
    "The turn ended without reading this prompt.": "O chat acabou sem ler esta mensagem.",
    "Schedule task not found.": "Esta rotina já não existe.",
    "Schedule task is already running.": "Esta rotina já está a correr.",
    "Could not save schedule task.": "Não foi possível guardar a rotina.",
    "Could not update schedule task.": "Não foi possível mudar a rotina.",
    "Could not delete schedule task.": "Não foi possível apagar a rotina.",
    "Could not run schedule task.": "Não foi possível correr a rotina.",
    "Could not list schedule tasks.": "Não foi possível ler as rotinas.",
    "Missed a scheduled run because the server was not running at that time.":
      "Não correu: a essa hora a app estava fechada.",
    "That thread no longer exists.": "Esse chat já não existe.",
    "That thread is archived. Unarchive it or pick another destination.":
      "Esse chat está no arquivo. Tira-o de lá ou escolhe outro.",
    "That thread belongs to a different project.": "Esse chat é de outro projeto.",
    "Routines and alarms belong to an assistant. Choose one.":
      "Uma rotina ou um alarme é sempre de um assistente. Escolhe um.",
    "This was already answered on another device.": "Já respondeste a isto noutro aparelho.",
    "This notice was already decided.": "Este aviso já teve resposta.",
    "This notice expired.": "Este aviso já passou do prazo.",
    "It didn't run: it isn't known whether this assistant arrived on another computer, so it is stopped here. Check there, or turn it on from its page to run it here.":
      "Não correu: não sabemos se este assistente chegou ao outro computador, por isso está parado aqui. Vê lá, ou liga-o na página dele para correr aqui.",
    "It didn't run: this assistant moved to another computer and is stopped here. Turn it on from its page to run it here.":
      "Não correu: este assistente mudou de computador e está parado aqui. Para correr aqui, liga-o na página dele.",
  },
  padroes: {
    "{0} · Everything is stopped": "{0} · Tudo parado",
    "{0} routine is off": "{0} rotina está desligada",
    "{0} routines are off": "{0} rotinas estão desligadas",
    "A bot does the work apart and {0} gets only the result.":
      "Um bot faz o trabalho à parte e {0} recebe só o resultado.",
    "At that time {0} gets this message and answers in its chat.":
      "A essa hora {0} recebe esta mensagem e responde no próprio chat.",
    "Give to {0}": "Dar a {0}",
    "It didn't ring on {0}. Run it now?": "Não tocou a {0}. Correr agora?",
    "It didn't run on {0}. Run it now?": "Não correu a {0}. Correr agora?",
    "It didn't run {0} times, the last on {1}. Run it once now?":
      "Não correu {0} vezes, a última a {1}. Correr uma vez agora?",
    "Last run on {0}": "Última vez a {0}",
    "Last run on {0}: {1}": "Última vez a {0}: {1}",
    "Resume {0}": "Retomar {0}",
    "Stop {0}": "Parar {0}",
    "{0} needs you": "{0} precisa de ti",
  },
};
