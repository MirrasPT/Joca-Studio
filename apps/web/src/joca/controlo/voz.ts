// O que a conversa por voz diz ao controlo do computador: «pára» pára já, e uma frase a caminho
// segura o agente até chegar ao chat. Fora da app de computador não há nada a dizer.
import { ponteDoControlo } from "./ponte";

let presa = false;

const dizer = (heard: "stop" | "hold" | "release") => {
  void ponteDoControlo()
    ?.voice(heard)
    .catch((error: unknown) => console.warn("[joca] computer control did not hear", heard, error));
};

export const pararComputadorPorVoz = () => dizer("stop");

/** `aCaminho`: words were heard and have not reached their chat. Saying it again waits longer. */
export function segurarComputadorPorVoz(aCaminho: boolean) {
  if (!aCaminho && !presa) return;
  presa = aCaminho;
  dizer(aCaminho ? "hold" : "release");
}
