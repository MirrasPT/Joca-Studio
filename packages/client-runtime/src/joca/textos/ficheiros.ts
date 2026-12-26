import type { JocaTexts } from "./tipos.ts";

export const texts: JocaTexts = {
  exatas: {
    Files: "Ficheiros",
    "This project": "Este projeto",
    Folders: "Pastas",
    Drives: "Discos",
    Machines: "Máquinas",
    "Assistants' computer": "Computador dos assistentes",
    "Desktop folder": "Secretária",
    Downloads: "Transferências",
    Documents: "Documentos",
    "Not ready yet": "Ainda não está pronto",
    "Not connected": "Desligada",
    "Go back": "Recuar",
    "Go forward": "Avançar",
    "Go up one folder": "Subir uma pasta",
    "Refresh files": "Atualizar ficheiros",
    "Filter this folder": "Filtrar esta pasta",
    "Icon view": "Ver em ícones",
    "List view": "Ver em lista",
    "Tree view": "Ver em árvore",
    Name: "Nome",
    "Date modified": "Data de alteração",
    "File size": "Tamanho",
    "New folder": "Nova pasta",
    "New file": "Novo ficheiro",
    Rename: "Mudar o nome",
    Copy: "Copiar",
    Cut: "Cortar",
    Paste: "Colar",
    "Open folder": "Abrir pasta",
    "Open beside the chat": "Abrir ao lado do chat",
    "Send to chat": "Enviar para o chat",
    "Copy path": "Copiar caminho",
    "Move to Recycle Bin": "Apagar para a Reciclagem",
    "You can restore it from the computer's Recycle Bin.":
      "Podes recuperar na Reciclagem do computador.",
    Cancel: "Cancelar",
    Save: "Guardar",
    "Allow access": "Permitir acesso",
    "Stop access": "Retirar acesso",
    "This folder is empty.": "Esta pasta está vazia.",
    "Loading files…": "A carregar ficheiros…",
    "Try again": "Tentar novamente",
    "Load more": "Carregar mais",
    "Show hidden files": "Mostrar ficheiros escondidos",
    "Hide hidden files": "Não mostrar ficheiros escondidos",
    "No date": "Sem data",
    "Files cannot be pasted on another machine yet.":
      "Ainda não é possível colar ficheiros noutra máquina.",
    "Files on another machine open only in a chat on that machine.":
      "Os ficheiros de outra máquina só abrem num chat dessa máquina.",
    "No open chat. The file reference was copied.":
      "Não há um chat aberto. A referência do ficheiro foi copiada.",
    "This connection does not have permission for that.":
      "Esta ligação não tem permissão para isso.",
    "Something went wrong. Try again.": "Algo correu mal. Tenta novamente.",
    "This folder has not been allowed yet.": "Esta pasta ainda não tem acesso permitido.",
    "This item is protected and cannot be opened or changed here.":
      "Este item está protegido e não pode ser aberto nem alterado aqui.",
    "That name cannot be used.": "Esse nome não pode ser usado.",
    "That name is too long. Choose a shorter one.":
      "Esse nome é comprido demais. Escolhe um mais curto.",
    "This item no longer exists.": "Este item já não existe.",
    "This is not a folder.": "Isto não é uma pasta.",
    "An item with that name already exists here.": "Já existe aqui um item com esse nome.",
    "A folder cannot go inside itself.": "Uma pasta não pode ir para dentro de si própria.",
    "Confirm before moving this to the Recycle Bin.": "Confirma antes de apagar para a Reciclagem.",
    "This location is read-only.": "Este local é só de leitura.",
    "It could not be moved to the Recycle Bin. Nothing was erased.":
      "Não foi possível mover para a Reciclagem. Nada foi apagado.",
    "The computer took too long to answer.": "O computador demorou demasiado a responder.",
    "The assistants' computer is not ready yet.":
      "O computador dos assistentes ainda não está pronto.",
    "The computer could not finish this. The file may be in use.":
      "O computador não conseguiu acabar isto. O ficheiro pode estar a ser usado.",
    "This drive's Recycle Bin does not accept this file. Nothing was erased.":
      "A Reciclagem deste disco não aceita este ficheiro. Não apaguei nada.",
    "This is Joca Studio's own data.": "São os dados do Joca Studio",
    "This item is locked, or you do not have permission to remove it. Nothing was erased.":
      "Este item está trancado ou não tens permissão para o tirar daqui. Não apaguei nada.",
    "Everything was copied. The original stayed: a file is open in another program, or it cannot be removed.":
      "Copiei tudo. O original ficou: um ficheiro está aberto noutro programa ou não pode ser retirado.",
    "Everything was copied. The original stayed because you do not have permission to remove it.":
      "Copiei tudo. O original ficou porque não tens permissão para o retirar.",
    "Everything was copied, but part of the original is gone.":
      "Copiei tudo, mas parte do original já saiu.",
    "Something changed during the copy. Nothing was lost: the original stayed, beside an older copy.":
      "Houve alterações durante a cópia. Nada se perdeu: o original ficou, e há também uma cópia mais antiga.",
    "Files from outside this list cannot be dropped here yet. Nothing changed.":
      "Ainda não dá para largar aqui ficheiros de fora desta lista. Nada mudou.",
    "The connection to this machine dropped. Try again.":
      "A ligação a esta máquina caiu. Tenta novamente.",
    "This machine has an earlier version. Update Joca Studio there to see its files.":
      "Esta máquina tem uma versão anterior. Atualiza lá o Joca Studio para veres os ficheiros.",
    "This folder has too many files to sort by date.":
      "Esta pasta tem demasiados ficheiros para ordenar por data.",
    "This folder has too many files to sort by size.":
      "Esta pasta tem demasiados ficheiros para ordenar por tamanho.",
  },
  padroes: {
    'Move "{0}" to the Recycle Bin?': "Apagar «{0}» para a Reciclagem?",
    "Move {0} items to the Recycle Bin?": "Apagar {0} itens para a Reciclagem?",
    'Allow access to "{0}"?': "Permitir acesso a «{0}»?",
    "{0} is outside this project. Only connections that can change settings will see it, not assistants.":
      "{0} está fora deste projeto. Só as ligações que podem mudar definições vão ver esta pasta, não os assistentes.",
    "{0} of {1} items": "{0} de {1} itens",
    '"{0}" sent to the chat': "«{0}» enviado para o chat",
    "{0} (on {1})": "{0} (em {1})",
    "Machine: {0}": "Máquina: {0}",
    'Nothing was lost, but something changed during the copy. The original, with the changes, is in "{0}". The copy made before them is in "{1}".':
      "Nada se perdeu, mas houve alterações durante a cópia. O original, com as alterações, está em «{0}». A cópia feita antes delas está em «{1}».",
    'The original is incomplete. The whole copy is in "{0}".':
      "O original ficou incompleto. A cópia inteira está em «{0}».",
    "The connection dropped. {0} of {1} items were left to do. Check the folder before trying again.":
      "A ligação caiu. Ficaram por fazer {0} de {1} itens. Vê a pasta antes de repetir.",
  },
};
