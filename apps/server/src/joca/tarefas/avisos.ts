// JOCA: TAREFAS — what the person is told when a routine can't run without a connection, or when
// the old service could not be moved. No address, token or path ever goes in these words.
import type { Lingua } from "../gasto/frases.ts";
import type { RazaoDaSemente } from "./semente.ts";

/** Why the routine can't run: it was saved by another version, or no task service is connected. */
export type PorqueNaoCorre = "porConfigurar" | "semLigacao";

const RAZOES: Readonly<Record<RazaoDaSemente, Readonly<Record<Lingua, string>>>> = {
  ficheiro: {
    pt: "o ficheiro de passagem está mal escrito",
    en: "the migration file is not written correctly",
  },
  endereco: {
    pt: "o endereço indicado para o serviço não é um endereço https",
    en: "the address given for the service is not an https address",
  },
  outroEndereco: {
    pt: "já há um serviço de tarefas ligado noutro endereço",
    en: "a task service is already connected at another address",
  },
  ficha: { pt: "a ficha antiga não foi encontrada", en: "the old token was not found" },
  outra: { pt: "houve um erro ao guardar", en: "something went wrong while saving" },
};

const falhou = (lingua: Lingua, razao: RazaoDaSemente) =>
  lingua === "pt"
    ? `Não foi possível passar o serviço de tarefas da versão anterior: ${RAZOES[razao].pt}.`
    : `The task service of the previous version could not be moved: ${RAZOES[razao].en}.`;

const O_QUE_FAZER: Readonly<Record<PorqueNaoCorre, Readonly<Record<Lingua, string>>>> = {
  semLigacao: {
    pt: "O serviço de tarefas não está ligado. Pede no chat do assistente para o ligar.",
    en: "No task service is connected. Ask in the assistant's chat to connect it.",
  },
  porConfigurar: {
    pt: "Precisa de ser configurada. Pede no chat do assistente para a configurar, ou apaga-a.",
    en: "It needs to be set up. Ask in the assistant's chat to set it up, or delete it.",
  },
};

export const avisoDaRotinaParada = (
  lingua: Lingua,
  nome: string,
  porque: PorqueNaoCorre,
  razao: RazaoDaSemente | undefined,
) => ({
  title: (lingua === "pt"
    ? `A rotina «${nome.slice(0, 70)}» não está a correr`
    : `The routine «${nome.slice(0, 70)}» is not running`
  ).slice(0, 120),
  body: [...(razao === undefined ? [] : [falhou(lingua, razao)]), O_QUE_FAZER[porque][lingua]].join(
    " ",
  ),
});

export const avisoDaSemente = (lingua: Lingua, razao: RazaoDaSemente) => ({
  title:
    lingua === "pt"
      ? "O serviço de tarefas não foi passado"
      : "The task service was not moved over",
  body: [
    falhou(lingua, razao),
    lingua === "pt"
      ? "Para o usares, pede no chat do assistente para o ligar."
      : "To use it, ask in the assistant's chat to connect it.",
  ].join(" "),
});

/** One open notice per routine that can't run; bringing the routine back closes it. */
export const chaveSemLigacao = (routineId: string) => `no-connection:${routineId}`;

/** The private card for the token. The server writes it, so the domain shown is the real one. */
export const cartaoDaFicha = (lingua: Lingua, nome: string, dominio: string) => ({
  label: lingua === "pt" ? `Ficha de ${nome}` : `Token for ${nome}`,
  reason:
    lingua === "pt"
      ? `A ficha vai para ${dominio}. Escreve-a apenas se reconheceres este endereço.`
      : `The token goes to ${dominio}. Type it only if you recognise this address.`,
});
