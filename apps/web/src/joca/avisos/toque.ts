// Um só limite de toques para os avisos do JOCA e os dos chats desta janela.
import { criarToque } from "@t3tools/shared/jocaAvisos";

export const podeTocar = criarToque(() => Date.now());
