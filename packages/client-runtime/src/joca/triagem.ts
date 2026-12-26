// B3.14 (vaga 9): a triagem do T3 (`t3 triage`, «Triage an issue») monta um prompt que manda o agente
// investigar e abrir o issue no repositório do T3 (`pingdotgg/t3code`). Sai da interface (dono, 2026-11-16):
// paleta de comandos (web e telemóvel), hero do rascunho de triagem e ecrã de erro no arranque. Esconder, não apagar: o
// código do T3 fica, e o servidor continua a saber preparar a sessão (`t3 triage` no terminal).

/** `true` enquanto a triagem do T3 estiver fora da interface. */
export function jocaHideTriage(): boolean {
  return true;
}
