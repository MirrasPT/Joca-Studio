// JOCA: TAREFAS — how the task tools describe themselves, with the name the owner gave the service.
export const descricaoDaFerramenta = (
  ferramenta: string,
  nome: string | undefined,
): string | undefined => {
  const servico = nome === undefined ? "the task service" : `«${nome}»`;
  switch (ferramenta) {
    case "tasks_list":
      return `Open tasks in ${servico}, by due date.`;
    case "tasks_request":
      return `Call the API of ${servico} by path; GET /openapi.json is the contract. Read a write back to confirm.`;
    case "save_tasks_credential":
      return `${
        nome === undefined
          ? "Connect the task service (name, https API address)"
          : `Replace the token of «${nome}»; another address needs disconnecting it first in Settings → Connections`
      }; a private card takes the token.`;
    default:
      return undefined;
  }
};
