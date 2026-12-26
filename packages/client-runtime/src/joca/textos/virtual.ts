import type { JocaTexts } from "./tipos.ts";

export const texts: JocaTexts = {
  exatas: {
    "This computer is missing something the assistants' computer needs.":
      "Falta neste computador algo de que o computador dos assistentes precisa.",
    "The assistants' computer is not set up yet.":
      "O computador dos assistentes ainda não está montado.",
    "The assistants' computer is being set up. Wait for it to finish.":
      "O computador dos assistentes está a ser montado. Espera que acabe.",
    "Not enough free memory to open another screen. Close some programs and try again.":
      "Não há memória livre para abrir mais um ecrã. Fecha alguns programas e tenta de novo.",
    "That folder cannot be shared: it holds the app's data, saved passwords or the whole disk.":
      "Essa pasta não se pode partilhar: tem os dados da app, palavras-passe guardadas ou o disco inteiro.",
    "That assistant has no screen open.": "Esse assistente não tem nenhum ecrã aberto.",
    "Take control of the screen first.": "Primeiro assume o controlo do ecrã.",
    "The user is using this screen. Wait for them to give it back.":
      "A pessoa está a usar este ecrã. Espera que o devolva.",
    "The assistants' computer did not answer. Try again.":
      "O computador dos assistentes não respondeu. Tenta de novo.",
    "The assistants' computer could not be updated, so it started as it was. It will try again next time.":
      "Não deu para atualizar o computador dos assistentes, por isso ligou como estava. Volta a tentar da próxima vez.",
    "Connect one to see its computer.": "Liga uma para veres o computador dela.",
    "A separate computer inside this machine. Each assistant has its own screen and browser there, and sees only the folders you share.":
      "Um computador à parte dentro desta máquina. Cada assistente tem lá o seu ecrã e o seu browser, e só vê as pastas que partilhares.",
    "Couldn't read the computer": "Não deu para ler o computador",
    "Setting up…": "A montar…",
    "Adding the browser.": "A juntar o browser.",
    "Downloading the base system.": "A descarregar o sistema de base.",
    "The setup failed": "A montagem falhou",
    "Couldn't set up the computer": "Não deu para montar o computador",
    "Computer on": "Computador ligado",
    "Computer off": "Computador desligado",
    "It turns itself off after 15 minutes without use.":
      "Desliga-se sozinho ao fim de 15 minutos sem uso.",
    "It turns on by itself when a screen is opened.": "Liga-se sozinho quando se abre um ecrã.",
    "Couldn't turn the computer off": "Não deu para desligar o computador",
    "Couldn't turn the computer on": "Não deu para ligar o computador",
    "Remove the assistants' computer?": "Remover o computador dos assistentes?",
    "Everything inside is erased, including every site the assistants are signed in to. The folders you share stay as they are.":
      "Apaga tudo o que está lá dentro, incluindo os sites onde os assistentes têm sessão iniciada. As pastas partilhadas ficam como estão.",
    "Couldn't remove the computer": "Não deu para remover o computador",
    "It needs WSL, the part of Windows that runs Linux.":
      "Precisa do WSL, a parte do Windows que corre Linux.",
    "It needs bubblewrap, a small Linux program that keeps each screen apart.":
      "Precisa do bubblewrap, um pequeno programa de Linux que separa os ecrãs.",
    "This Linux blocks what keeps each screen apart.": "Este Linux bloqueia o que separa os ecrãs.",
    "It needs Lima, a program that runs Linux on a Mac.":
      "Precisa do Lima, um programa que corre Linux no Mac.",
    "This kind of machine cannot run it.": "Este tipo de máquina não o consegue correr.",
    "Whoever administers this machine has to install or allow it. Joca Studio never does it on its own.":
      "Quem administra esta máquina tem de o instalar ou autorizar. O Joca Studio nunca o faz sozinho.",
    "Run the command in a terminal of that machine. Joca Studio never installs it on its own.":
      "Corre o comando num terminal dessa máquina. O Joca Studio nunca o instala sozinho.",
    "This machine is missing something": "Falta algo nesta máquina",
    "Assistant from another machine": "Assistente de outra máquina",
    "Couldn't open the screen": "Não deu para abrir o ecrã",
    Screens: "Ecrãs",
    "Switch on": "Ligar",
    Machine: "Máquina",
    "Reading…": "A ler…",
    "Not set up": "Por configurar",
    "Set up": "Configurar",
    Command: "Comando",
    "Folder path": "Caminho da pasta",
    Share: "Partilhar",
    "Each assistant has its own screen, mouse and keyboard. Open one to watch, or take control to sign in for it.":
      "Cada assistente tem o seu ecrã, rato e teclado. Abre um para ver, ou assume o controlo para iniciar sessão por ele.",
    "Set up the computer to give each assistant a screen.":
      "Monta o computador para dar um ecrã a cada assistente.",
    "This machine has no assistants yet.": "Esta máquina ainda não tem assistentes.",
    "Screen closed": "Ecrã fechado",
    "You have it": "Contigo",
    "Couldn't give the screen back": "Não deu para devolver o ecrã",
    "Give back": "Devolver",
    "Couldn't close the screen": "Não deu para fechar o ecrã",
    "Close screen": "Fechar ecrã",
    "Couldn't take control": "Não deu para assumir o controlo",
    "Couldn't change the shared folders": "Não deu para mudar as pastas partilhadas",
    "Folders the assistants see": "Pastas que os assistentes veem",
    "Only these, inside Shared. Changing the list closes the open screens.":
      "Só estas, dentro de Shared. Mudar a lista fecha os ecrãs abertos.",
    "Can change files": "Pode alterar ficheiros",
    "Share a folder": "Partilhar uma pasta",
    "Nothing is shared: the assistants only see their own files.":
      "Não há nada partilhado: os assistentes só veem os próprios ficheiros.",
    "Choose folder…": "Escolher pasta…",
    "Folder path on that machine": "Caminho da pasta nessa máquina",
    "The screen didn't receive that": "O ecrã não recebeu isso",
    "You have the mouse and keyboard. The assistant waits until you give them back.":
      "Tens o rato e o teclado. O assistente espera até os devolveres.",
    "You are watching. Take the mouse and keyboard to sign in or to help.":
      "Estás a ver. Assume o rato e o teclado para iniciar sessão ou ajudar.",
    "Address to open": "Endereço a abrir",
    "Open address": "Abrir endereço",
    "Opening the screen…": "A abrir o ecrã…",
    "Give back to the assistant": "Devolver ao assistente",
    "Take mouse and keyboard": "Assumir o rato e o teclado",
    "Text to type on the screen": "Texto a escrever no ecrã",
    "Text to type": "Texto a escrever",
    "Type it": "Escrever",
    "Hide what I type": "Esconder o que escrevo",
    "Delete a letter": "Apagar uma letra",
    "Scroll up": "Subir",
    "Scroll down": "Descer",
  },
  padroes: {
    "Downloads about {0} and takes about {1} on disk.":
      "Descarrega cerca de {0} e ocupa cerca de {1} no disco.",
    "Memory in use: {0}": "Memória em uso: {0}",
    "On disk: {0}": "No disco: {0}",
    "Open the screen of {0}": "Abrir o ecrã de {0}",
    "Screen of {0}": "Ecrã de {0}",
    "Can change files in {0}": "Pode alterar ficheiros em {0}",
    "Stop sharing {0}": "Deixar de partilhar {0}",
  },
};
