import type { JocaCapability } from "@t3tools/contracts";

import type { Lingua } from "../gasto/frases.ts";
import { ALVO_DE_LIGAR, ligacaoVisivel } from "../tarefas/ligacao.ts";

/** What the agent reads. It never says how to get around a refusal, only what to do next. */
export const MOTIVO_PEDIR =
  "Esta ação precisa da aprovação da pessoa. O pedido já lhe foi mostrado. Acaba aqui este turno: quando ela responder recebes uma mensagem e repetes exatamente a mesma chamada. Não tentes por outra via.";
export const MOTIVO_ORDEM_POR_CONFIRMAR =
  "A ordem deste turno não veio da pessoa, por isso ela tem de a confirmar uma vez antes desta ação. A pergunta já lhe foi mostrada. Ler continua possível. Acaba aqui este turno: quando ela responder recebes uma mensagem. Não tentes por outra via.";
export const MOTIVO_ORDEM_RECUSADA =
  "A pessoa não confirmou a ordem deste turno, que não veio dela, por isso esta ação não corre. Ler continua possível. Não tentes por outra via.";
export const MOTIVO_GUIAO_POR_VER =
  "Este comando corre um ficheiro que o Joca Studio não encontrou, por isso não correu e a pessoa não foi incomodada. Escreve o caminho inteiro do ficheiro, sem variáveis, curingas nem substituições, e tenta outra vez.";
export const MOTIVO_POR_DIZER =
  "O Joca Studio só recebeu o nome desta ação, sem os argumentos, por isso não correu e ninguém a pode aprovar. Faz o mesmo de outra forma que diga tudo: um comando inteiro no terminal, ou uma ferramenta da app.";
export const MOTIVO_CORTADO =
  "O Joca Studio não conseguiu ver a tempo tudo o que este comando faz, por isso não correu e a pessoa não foi incomodada. Parte-o em passos mais pequenos, com menos ficheiros, e tenta outra vez.";
/** The person was not asked: only the agent can do something about it. */
export const PEDE_DE_OUTRA_FORMA: ReadonlySet<string> = new Set([
  MOTIVO_GUIAO_POR_VER,
  MOTIVO_POR_DIZER,
  MOTIVO_CORTADO,
]);
export const MOTIVO_SUSPENSO =
  "A pessoa parou todos os assistentes. Só podes conversar e ler até ela retomar.";
export const MOTIVO_PROTEGIDO =
  "As permissões, o cofre e os dados da app só a pessoa os muda, na app. Nenhuma ferramenta o faz, nem lê esses ficheiros, os dos outros assistentes ou os que guardam palavras-passe e chaves. Segue sem isso.";
export const MOTIVO_COMPRIDO =
  "Este comando é comprido demais para o Joca Studio o ler, por isso não corre. Parte-o em vários mais curtos, ou escreve a lista num ficheiro.";
export const MOTIVO_LINHA_DA_APP =
  "A linha de comandos da app age como dona da máquina, por isso um assistente não a usa. Faz o mesmo com as ferramentas da app: t3_thread_launch para abrir um chat ou bot, t3_thread_send para escrever num.";
export const MOTIVO_ILEGIVEL =
  "Não consegui ver que assistente responde por este chat, por isso esta ação não corre. Diz isto à pessoa.";
export const MOTIVO_OCUPADO =
  "Outro pedido ainda está a trabalhar com estes ficheiros. Espera que ele acabe e repete a mesma chamada.";
export const MOTIVO_LONGE =
  "A máquina deste assistente não responde, por isso esta ação não corre. Diz isto à pessoa.";
export const MOTIVO_SEM_LIGACAO =
  "Esta máquina não tem uma ligação válida à máquina deste assistente, por isso não consegue ver o que ele pode fazer e esta ação não corre. Diz à pessoa para voltar a ligar as duas máquinas.";
export const MOTIVO_CASA_ANTIGA =
  "A máquina deste assistente tem uma versão do Joca Studio que ainda não responde pelas permissões dele, por isso esta ação não corre. Diz à pessoa para a atualizar.";

// JOCA: TAREFAS
export const MOTIVO_TROCA_DE_METODO =
  "O método de um pedido ao serviço de tarefas não se troca no endereço, no corpo nem em cabeçalhos (_method, X-HTTP-Method-Override). Repete com o método verdadeiro.";

export const MOTIVO_ERRO = "Não consegui ler as permissões, por isso esta ação não corre.";
export const MOTIVO_SEM_REGRA =
  "Não consegui ver a regra do GitHub deste projeto, por isso esta ação não corre. Diz isto à pessoa.";

/** `npm@/x/loja`: «npm» in «loja». */
const programaDito = (nome: string, em: string): string => {
  const [programa, pasta] = nome.split(/@(?=[\\/]|[a-z]:)/iu);
  const qual = pasta?.split(/[\\/]/u).findLast((parte) => parte !== "");
  return qual === undefined ? `«${programa}»` : `«${programa}» ${em} «${qual}»`;
};

// JOCA: TAREFAS — a task service not connected yet, by the name given for it.
const aLigar = (target: string) =>
  target.startsWith(ALVO_DE_LIGAR) ? target.slice(ALVO_DE_LIGAR.length) : undefined;

// JOCA: TAREFAS — the task service's account is shown with the name the owner gave it.
const nomeDaConta = (id: string) => {
  const servico = ligacaoVisivel();
  return servico?.id === id ? servico.nome : id;
};

/** Completes «wants to …». */
const fraseEmIngles = (capability: JocaCapability, target: string): string => {
  const [tipo, ...resto] = target.split(":");
  const nome = resto.join(":");
  switch (capability) {
    case "send":
      return tipo === "mcp"
        ? `send with «${nome}»`
        : tipo === "web"
          ? "send data to a site"
          : "send a message";
    case "publish":
      return tipo === "github"
        ? "publish to GitHub"
        : tipo === "preview"
          ? "put previews of this project online"
          : "publish";
    case "delete":
      return tipo === "files"
        ? nome
          ? `delete files in «${nome}»`
          : "delete files"
        : target === "github"
          ? "delete on GitHub"
          : tipo === "tasks-write"
            ? `delete in «${nomeDaConta(nome)}»`
            : "delete";
    case "pay":
      return "pay";
    case "buy":
      return "buy";
    case "access":
      switch (tipo) {
        case "screen":
          return nome === "unread"
            ? "press something without a name"
            : "use its screen on the virtual computer";
        case "browser":
          return nome === "app"
            ? "use Joca Studio itself in the browser"
            : nome === "press"
              ? "press something in the browser, on a page not seen"
              : nome === "outside"
                ? "act in a browser from outside the app"
                : nome === "look"
                  ? "open and see pages in a browser from outside the app"
                  : "use the browser";
        case "computer":
          return nome ? `use «${nome}» on the computer` : "use the computer";
        case "vault":
          return nome ? `use the vault on ${nome}` : "use the vault";
        case "terminal":
          return "work outside its folder";
        case "files":
          return nome ? `write over files in «${nome}»` : "change files that are not its own";
        case "private":
          return "read settings or a history that may have keys";
        case "network":
          return nome === "any" ? "use the network" : "read files on another computer";
        case "programs":
          return nome === "" || nome === "unread"
            ? "run a command Joca Studio cannot follow to the end"
            : `run ${programaDito(nome, "in")}`;
        case "project":
          return "choose the folder of a project";
        case "connection": {
          const novo = aLigar(target);
          if (novo === undefined) return `use the account «${nomeDaConta(nome)}»`;
          return novo === "" ? "connect a task service" : `connect the task service «${novo}»`;
        }
        case "tasks-write":
          return `change tasks in «${nomeDaConta(nome)}»`;
        case "tools":
          return "change what runs by itself later, or in every chat";
        case "later":
          return `leave work for later with «${nome}»`;
        case "domain":
          return `reach ${nome}`;
        case "mcp":
          return `use «${nome}»`;
        case "read":
          return `read with ${programaDito(nome, "in")}`;
        default:
          return "have a new access";
      }
  }
};

/** Completes «quer …», or «wants to …». */
export const fraseDaAcao = (
  capability: JocaCapability,
  target: string,
  lingua: Lingua = "pt",
): string => {
  if (lingua === "en") return fraseEmIngles(capability, target);
  const [tipo, ...resto] = target.split(":");
  const nome = resto.join(":");
  switch (capability) {
    case "send":
      return tipo === "mcp"
        ? `enviar por «${nome}»`
        : tipo === "web"
          ? "enviar dados para um site"
          : "enviar uma mensagem";
    case "publish":
      return tipo === "github"
        ? "publicar no GitHub"
        : tipo === "preview"
          ? "pôr pré-visualizações deste projeto online"
          : "publicar";
    case "delete":
      return tipo === "files"
        ? nome
          ? `apagar ficheiros em «${nome}»`
          : "apagar ficheiros"
        : target === "github"
          ? "apagar no GitHub"
          : tipo === "tasks-write"
            ? `apagar em «${nomeDaConta(nome)}»`
            : "apagar";
    case "pay":
      return "pagar";
    case "buy":
      return "comprar";
    case "access":
      switch (tipo) {
        case "screen":
          return nome === "unread"
            ? "carregar num sítio sem nome"
            : "usar o ecrã dele no computador virtual";
        case "browser":
          return nome === "app"
            ? "mexer no próprio Joca Studio no browser"
            : nome === "press"
              ? "carregar numa página do browser que não foi vista"
              : nome === "outside"
                ? "mexer num browser de fora da app"
                : nome === "look"
                  ? "abrir e ver páginas num browser de fora da app"
                  : "usar o browser";
        case "computer":
          return nome ? `usar «${nome}» no computador` : "mexer no computador";
        case "vault":
          return nome ? `usar o cofre em ${nome}` : "usar o cofre";
        case "terminal":
          return "trabalhar fora da pasta dele";
        case "files":
          return nome
            ? `escrever por cima de ficheiros em «${nome}»`
            : "mudar ficheiros que não são dele";
        case "private":
          return "ler definições ou um histórico que podem ter chaves";
        case "network":
          return nome === "any" ? "usar a rede" : "ler ficheiros de outro computador";
        case "programs":
          return nome === "" || nome === "unread"
            ? "correr um comando que o Joca Studio não consegue seguir até ao fim"
            : `correr ${programaDito(nome, "em")}`;
        case "project":
          return "escolher a pasta de um projeto";
        case "connection": {
          const novo = aLigar(target);
          if (novo === undefined) return `usar a conta «${nomeDaConta(nome)}»`;
          return novo === ""
            ? "ligar um serviço de tarefas"
            : `ligar o serviço de tarefas «${novo}»`;
        }
        case "tasks-write":
          return `mudar tarefas em «${nomeDaConta(nome)}»`;
        case "tools":
          return "mudar o que corre sozinho mais tarde, ou em todos os chats";
        case "later":
          return `deixar trabalho para mais tarde com «${nome}»`;
        case "domain":
          return `aceder a ${nome}`;
        case "mcp":
          return `usar «${nome}»`;
        case "read":
          return `ler com ${programaDito(nome, "em")}`;
        default:
          return "ter um acesso novo";
      }
  }
};

export const motivoNunca = (capability: JocaCapability, target: string): string =>
  `A pessoa decidiu que este assistente nunca pode ${fraseDaAcao(capability, target)}. Segue sem isso.`;

export const MOTIVO_SEM_LEITURA =
  "O Joca Studio não conseguiu verificar este comando, por isso não o correu. Diz à pessoa que não foi corrido e tenta um comando mais simples.";
