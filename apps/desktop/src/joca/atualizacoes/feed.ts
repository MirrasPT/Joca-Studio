// Joca Studio — ATUALIZAR: o único feed de atualizações aceite pelo desktop é o repo público das
// versões. O `app-update.yml` do T3 original (`pingdotgg/t3code`) ou de qualquer outro repo conta
// como «sem feed»: as atualizações ficam desligadas em vez de irem buscar outra app.
import { REPO_VERSOES_DONO, REPO_VERSOES_NOME } from "@t3tools/shared/jocaVersoes";

export { REPO_VERSOES_DONO, REPO_VERSOES_NOME };

const igual = (valor: string | undefined, esperado: string) =>
  valor?.trim().toLowerCase() === esperado.toLowerCase();

/** `true` só para `provider: github` com o nosso dono e repo (sem distinguir maiúsculas). */
export function feedDasVersoes(config: Readonly<Record<string, string>>): boolean {
  return (
    igual(config.provider, "github") &&
    igual(config.owner, REPO_VERSOES_DONO) &&
    igual(config.repo, REPO_VERSOES_NOME)
  );
}
