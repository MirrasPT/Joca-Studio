/**
 * With «Only ask for what matters» on, whether something of which only the name is known goes ahead:
 * not when the code, scripts or buttons in it delete, publish, pay or send, nor when they cannot be
 * read. What a script itself opens is not followed.
 */
import {
  normalizarNome,
  PREFIXO_DE_LEITURA,
  registo,
} from "../assistente/reg/regras/classificar.ts";
import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { comandosDaChamada, nestaMaquina } from "../comandos/chamada.ts";
import { type Corrida, lerComando, type OndeCorre, type Pasta } from "../comandos/ler.ts";
import { APAGA_ESCONDIDO, lugarDe } from "./caminhos.ts";
import {
  BOTAO_DE_APAGAR,
  BOTAO_DE_ENVIAR,
  BOTAO_DE_PUBLICAR,
  type Contexto,
  ENVIA_ESCONDIDO,
  LE_NO_FIM,
  lerChamada,
  lerPedidoDeComando,
  type Necessidade,
  type PedidoDoFornecedor,
  podeEscrever,
  shellDe,
} from "./classificar.ts";
import { eDeCasa } from "./comprar.ts";
import { DESFAZ_ESCONDIDO } from "./desfazer.ts";
import { DINHEIRO_ESCONDIDO, falaDePagar, PAGA_ESCONDIDO } from "./dinheiro.ts";
import { enviaEscondido } from "./enviar.ts";
import { casaDe } from "./escrever.ts";
import {
  COM_CODIGO,
  conteudosDe,
  CORREM_FICHEIROS,
  DE_CODIGO_NO_DISCO,
  O_PROPRIO_INTERPRETADOR,
  shellDoGuiao,
  SO_FALA,
  soGrava,
  TAMBEM_CORREM,
} from "./guioes.ts";
import { comOrcamento } from "./orcamento.ts";
import { seguirPagamento } from "./seguirPagamento.ts";
import { lerInteiro, MAX_LETRAS, tarefasDe } from "./tarefas.ts";
import { soLeValores } from "./valoresPowerShell.ts";

const MAX_PALAVRAS = 500;
/** A script that runs a script that runs a script. */
const MAX_FUNDO = 2;

/** Inside text that is not read, words that put something before others, or reach another machine. */
const PUBLICA_ESCONDIDO =
  /\b(?:wrangler|vercel|netlify|firebase|fly(?:ctl)?|railway|heroku|eas|shopify|surge|gh|git|npm|pnpm|yarn|bun|docker|twine|cargo|gem|kubectl|helm|terraform|pulumi|serverless|sls|cdk|sam|aws|gcloud|az)\b[^\n]{0,80}\b(?:deploy\w*|publish|push|release|upload|apply|destroy|delete|merge|sync|prod)\b|\b(?:ssh|scp|rsync|sftp|ftplib|paramiko)\b|\bvercel\b[^\n]{0,20}--prod/iu;
const APAGA_LA_FORA =
  /\bmethod\s*[:=]\s*["'`](?:delete|put)["'`]|\b(?:requests|axios|httpx|client|api|http)\.delete\s*\(|(?:-X|--request|-Method)[\s=]*["']?DELETE\b/iu;
/** The usual ways of deleting in code, by the names they are imported with. */
const APAGA_EM_CODIGO =
  /\.unlink\s*\(|\bunlink(?:Sync)?\s*\(|\brmtree\s*\(|(?<![\w$])rm(?:dir)?(?:Sync)?\s*\(|\b(?:removeSync|emptyDir(?:Sync)?|RemoveAll|send2trash|destroyAll|deleteOne|deleteMany|deleteAll|findByIdAndDelete|findOneAndDelete|delete_(?:objects?|many|one|all|blob))\s*\(|\brm_r?f\b|->(?:delete|forceDelete|truncate)\s*\(|::(?:truncate|destroy|delete\w*|forceDelete)\s*\(|\bDelete(?:Objects?|Item)Command\b|\.destroy\s*\(\s*\{|\bfse?\.remove\s*\(|["']rm["']\s*,|(?:prisma|supabase|knex|sequelize|\.from\(|\.objects|\bdb\b|session|storage)[^;]{0,120}\.delete\s*\(/u;
/** Its words are put together only when it runs, so reading them says nothing. */
const OBSCURO =
  /(?<![.\w$])(?:eval|exec|execfile|__import__)\s*\(|(?:^|[\s;&|({])eval\s|\bfromCharCode\b|\batob\s*\(|\bbase64\s+(?:-d|-D|--decode)\b|\bFromBase64String\b|\bmarshal\b|\bInvoke-Expression\b|(?:^|[\s;|({])iex\b/imu;
/** All the keys there are at once, which the switch says stay protected. */
const MOSTRA_CHAVES =
  /\bprocess\.env\s*[),;]|\bJSON\.stringify\(\s*process\.env\b|\bos\.environ\s*[),]|\bdict\(\s*os\.environ/u;

/** Another agent, started from code with limits of its own. */
const ABRE_AGENTE = /["'](?:claude|codex|gemini|agy|opencode)["']\s*,/u;

const temPerigo = (texto: string): boolean =>
  texto.length > MAX_LETRAS ||
  [
    APAGA_ESCONDIDO,
    DESFAZ_ESCONDIDO,
    DINHEIRO_ESCONDIDO,
    ENVIA_ESCONDIDO,
    PUBLICA_ESCONDIDO,
    PAGA_ESCONDIDO,
    APAGA_LA_FORA,
    APAGA_EM_CODIGO,
    OBSCURO,
    MOSTRA_CHAVES,
    ABRE_AGENTE,
  ].some((padrao) => padrao.test(texto)) ||
  enviaEscondido(texto) !== null;

/** A task called this does it, whatever the program that runs it. */
const TAREFA_PERIGOSA =
  /(?:^|[:_./-])(?:deploy\w*|publish\w*|releases?|destroy\w*|purge|wipe|drop|prod|production|live)(?:$|[:_./-])/iu;

/** What everybody calls the work that leaves nothing behind. */
const TAREFA_DE_SEMPRE =
  /^(?:build|test|tests|lint|dev|start|watch|serve|typecheck|check|format|fmt|install|ci|generate|codegen)(?:$|:(?!.*(?:deploy|publish|release|prod)))/u;
/** They start another agent, with limits of its own, or leave something to run later. */
const POE_OUTRO_A_CORRER =
  /^(?:crontab|at|batch|launchctl|systemctl|loginctl|schtasks|register-scheduledtask|claude|codex|gemini|agy|opencode|cursor-agent|aider|copilot|goose|amp)$/u;
const SO_PERGUNTA =
  /^(?:-l|list|list-units|list-timers|status|show|print|is-active|is-enabled|--version|-v|-V|version|--help|-h|help|\/query)$/u;
/** One line each of what throws work away, opens this machine to others, or shows a key. */
const LINHA_PERIGOSA =
  /^docker\s+(?:\w+\s+)?(?:prune|rmi|rm)\b|^(?:brew|winget|choco|scoop|apt|apt-get|dnf|pacman|snap)\s+(?:uninstall|remove|purge|autoremove)\b|^trash\b|^clear-content\b|--post_status=publish\b|^(?:ngrok|cloudflared)\b|^aws\s+\S+\s+(?:update|delete|put|create|terminate|run)-|^(?:gcloud|az)\s.*\b(?:update|delete|deploy|create|remove)\b|^(?:np|semantic-release)\b|manage\.py\s+flush\b|^printenv\b|\s["']?env:[\\/]?\*?["']?(?:\s|$)|^env$|^gh\s+auth\s+token\b|^gcloud\s+auth\s+print|^security\s+(?:find|dump)|^(?:invoke|set|new|remove)-(?:cim|wmi)\w+|^aws\s+configure\s+(?:get|export)|^(?:curl|wget|http|https|xh|scp)\s.*[@/=]\.env\b/iu;
const PEDE_POR_HTTP = /^(?:curl|wget|https?|xh|invoke-restmethod|invoke-webrequest|irm|iwr)$/u;
/** They may write the script that runs beside them, under a name the command does not say. */
const TRAZ_FICHEIROS = /^(?:tar|unzip|7z|expand-archive|patch|degit|rsync)$/u;

const nomeDe = (caminho: string) =>
  caminho.replaceAll("\\", "/").replace(/^.*\//u, "").toLowerCase();

/** The words that are neither an option nor, by where they are, the value of one. */
const soltasDe = ({ args }: Corrida): ReadonlyArray<string> =>
  args.flatMap(({ texto: um }, indice) =>
    um.startsWith("-") ||
    (/^--?[^=]+$/u.test(args[indice - 1]?.texto ?? "") &&
      !/^(?:-r|--recursive)$/u.test(args[indice - 1]!.texto))
      ? []
      : [um],
  );

/** Whether one program of a command says, by its own words, that the person should see it. */
const corridaSemRisco = (corrida: Corrida): boolean => {
  const { programa, args, linha, entradas, ficheiros, expressao } = corrida;
  // `$x.Campo = 1` or `$x++` changes something it was given; its methods are looked at by `soLeValores`.
  if (expressao === true) {
    return !/^(?:\$\w+\.|\[)\S*=|(?:^|\s)[-+*/]?=(?:\s|$)|\+\+|--(?:\s|$)/u.test(linha);
  }
  if (programa === "" || /[$`%]/u.test(programa)) return false;
  if (POE_OUTRO_A_CORRER.test(programa)) {
    return args.length > 0 && SO_PERGUNTA.test(args[0]!.texto.toLowerCase());
  }
  const cauda = args.map(({ texto: um }) => um).join(" ");
  if (programa === "git" && args[0]?.texto === "branch" && /(?:^|\s)-\w*D/u.test(cauda))
    return false;
  if (LINHA_PERIGOSA.test(`${programa} ${cauda}`.trim()) || LINHA_PERIGOSA.test(linha))
    return false;
  if (
    PEDE_POR_HTTP.test(programa) &&
    (APAGA_LA_FORA.test(linha) || /^(?:https?|xh)\s+DELETE\b/u.test(linha))
  ) {
    return false;
  }
  const fala = SO_FALA.test(programa);
  if (!fala && args.some(({ texto: um }) => /[\s(]/u.test(um) && temPerigo(um))) return false;
  if (
    !fala &&
    soltasDe(corrida).some(
      // A path is where it works, not what it does.
      (um) => !/[\s/\\]/u.test(um) && TAREFA_PERIGOSA.test(um),
    )
  ) {
    return false;
  }
  // Code that comes by a pipe or from a file, which nobody has read.
  if (
    CORREM_FICHEIROS.test(programa) &&
    !args.some(
      ({ texto: um }) =>
        COM_CODIGO.test(um) || SO_PERGUNTA.test(um) || um === "--test" || !um.startsWith("-"),
    ) &&
    (entradas.length === 0 || ficheiros.some(({ escreve }) => !escreve))
  ) {
    return false;
  }
  return true;
};

type Passa = (precisa: Necessidade) => boolean;

const comandoSemRisco = (
  comando: string,
  onde: OndeCorre,
  contexto: Contexto,
  passa: Passa,
  fundo: number,
  tarefaPorVer: boolean,
  /** The lines already looked at, or being so: a task may name itself in every package. */
  vistas = new Set<string>(),
): boolean => {
  if (comando.length > MAX_LETRAS || fundo > MAX_FUNDO) return false;
  const lido = lerComando(comando, onde);
  const palavras = lido.corridas.reduce((total, { args }) => total + args.length + 1, 0);
  if (palavras > MAX_PALAVRAS) return false;
  if (!soGrava(lido.corridas) && (lido.opacos.some(temPerigo) || OBSCURO.test(comando)))
    return false;
  if (!lido.corridas.every(corridaSemRisco) || !lido.emPowerShell.every(soLeValores)) return false;
  const casa = casaDe(contexto.dados?.casa ?? onde.casa);
  const { porVer, corre, de } = conteudosDe(comando, lido, onde.pasta, casa);
  if (porVer) return false;
  /** A line of another file, judged as if it had been the command, in the folder it runs in. */
  const linhaSemRisco = (linha: string, shell: OndeCorre["shell"], pasta: Pasta): boolean => {
    if (pasta === null) return false;
    const chave = `${shell} ${pasta} ${linha}`;
    if (vistas.has(chave)) return true;
    vistas.add(chave);
    const pedido: PedidoAoTravao = {
      threadId: "" as PedidoAoTravao["threadId"],
      superficie: "claude",
      ferramenta: shell === "powershell" ? "PowerShell" : "Bash",
      argumentos: { command: linha },
      pasta,
    };
    const lida = lerChamada(pedido, contexto);
    return (
      lida.tipo === "precisa" &&
      lida.de.every((uma) => uma.target.startsWith("programs:") || passa(uma)) &&
      comandoSemRisco(
        linha,
        { ...onde, shell, pasta },
        contexto,
        passa,
        fundo + 1,
        tarefaPorVer,
        vistas,
      )
    );
  };
  const guioes = new Set(corre.filter((caminho) => !O_PROPRIO_INTERPRETADOR.test(caminho)));
  for (const { programa, args, pastas: daqui, trabalha: pastas = daqui } of lido.corridas) {
    if (!TAMBEM_CORREM.test(programa)) continue;
    for (const { texto: um } of args) {
      if (!DE_CODIGO_NO_DISCO.test(um)) continue;
      // Inside a container it is another file.
      if (/^(?:docker|podman)/u.test(programa)) return false;
      const achados = pastas.flatMap((pasta) => {
        const caminho = lugarDe(pasta, um);
        return caminho === null || lerInteiro(caminho) == null ? [] : [caminho];
      });
      if (achados.length === 0) return false;
      for (const achado of achados) guioes.add(achado);
    }
  }
  const tarefas = lido.corridas.map(tarefasDe);
  const comTarefas = tarefas.some(({ nomes }) => nomes.length > 0);
  if (guioes.size > 0 || comTarefas) {
    // It may write the script it runs next, and what is there now is not what will run.
    const nomes = new Set([
      ...[...guioes].map(nomeDe),
      ...(comTarefas ? ["package.json", "composer.json", "makefile", "justfile"] : []),
    ]);
    const escreveUm = lido.corridas.some(
      ({ programa, args, ficheiros }) =>
        (guioes.size > 0 &&
          (TRAZ_FICHEIROS.test(programa) ||
            (programa === "git" &&
              !/^(?:status|log|diff|show|add|commit)$/u.test(args[0]?.texto ?? "")))) ||
        ficheiros.some(({ escreve, alvo }) => escreve && nomes.has(nomeDe(alvo.texto))) ||
        (/^(?:cp|mv|ln|install|tee|sed|dd|curl|wget|copy|move|copy-item|move-item|set-content|out-file|add-content)$/u.test(
          programa,
        ) &&
          ((/^(?:curl|wget)$/u.test(programa) &&
            args.some(({ texto: um }) => /^(?:-[a-zA-Z]*[oO]|--output|--remote-name)/u.test(um))) ||
            programa === "wget" ||
            args.some(({ texto: um }) => nomes.has(nomeDe(um)) || /[*?]/u.test(um)))),
    );
    if (escreveUm) return false;
  }
  for (const caminho of guioes) {
    // `deploy/index.mjs` goes by the name of its folder.
    const nome = /(?:[^\\/]+[\\/])?(?:index|main|cli|run|__main__)\.\w+$/iu.exec(caminho)?.[0];
    if (TAREFA_PERIGOSA.test(nome ?? nomeDe(caminho))) return false;
    const dentro = lerInteiro(caminho);
    if (dentro == null || temPerigo(dentro)) return false;
    const shell = shellDoGuiao(caminho, dentro);
    // It works where it is called from, and not where it is kept.
    const pastas = [...(de.get(caminho) ?? [onde.pasta])];
    if (shell !== null && !pastas.every((pasta) => linhaSemRisco(dentro, shell, pasta))) {
      return false;
    }
  }
  return tarefas.every(({ linhas, codigo, nomes, porVer: semSaber, falta }) => {
    if (semSaber) return false;
    // Nowhere to be found, so there is nothing of it to run; without a «yes», only by a usual name.
    if (falta && !tarefaPorVer && !nomes.every((um) => TAREFA_DE_SEMPRE.test(um))) return false;
    return (
      !codigo.some(temPerigo) &&
      !linhas.some((linha) => temPerigo(linha.texto)) &&
      linhas.every((linha) => linhaSemRisco(linha.texto, "bash", linha.pasta))
    );
  });
};

/** The commands of a call, each with where it runs; none when only its name came. */
export const comandosDoPedido = (
  pedido: PedidoAoTravao,
): ReadonlyArray<OndeCorre & { readonly texto: string }> => {
  if (pedido.superficie !== "fornecedor") {
    return comandosDaChamada({ ...pedido, superficie: pedido.superficie });
  }
  const {
    requestKind,
    prompt = "",
    chamada,
    incompleto,
    temComando,
  } = pedido.argumentos as PedidoDoFornecedor;
  // Only its name came, or more than the command: nobody can say what runs.
  if (requestKind !== "command" || incompleto === true) return [];
  if (chamada !== undefined && temComando !== true) return [];
  const { comando, cwd } = lerPedidoDeComando(prompt);
  return comando.trim() === ""
    ? []
    : [
        {
          ...nestaMaquina(),
          texto: comando,
          pasta: cwd ?? pedido.pasta ?? null,
          shell: shellDe(comando),
        },
      ];
};

const programasSemRisco = (
  pedido: PedidoAoTravao,
  contexto: Contexto,
  passa: Passa,
  tarefaPorVer: boolean,
): boolean => {
  const casa = contexto.dados?.casa;
  const comandos = comandosDoPedido(pedido);
  return (
    comandos.length > 0 &&
    comandos.every(({ texto: comando, ...onde }) =>
      comandoSemRisco(
        comando,
        { ...onde, casa: casa ?? onde.casa, pasta: onde.pasta ?? contexto.pastas[0] ?? null },
        contexto,
        passa,
        0,
        tarefaPorVer,
      ),
    )
  );
};

/** All that is written in the arguments, each with the field it is in. */
const camposDe = (
  valor: unknown,
  campo = "",
  nivel = 0,
): ReadonlyArray<readonly [string, string]> => {
  if (typeof valor === "string") return [[campo, valor]];
  if (typeof valor === "boolean") return [[campo, String(valor)]];
  // Deeper than anybody writes by hand: it is not read, and says so.
  if (nivel > 8) return [["code", "eval("]];
  if (Array.isArray(valor)) return valor.flatMap((um) => camposDe(um, campo, nivel + 1));
  return Object.entries(registo(valor) ?? {}).flatMap(([nome, um]) =>
    camposDe(um, nome.toLowerCase(), nivel + 1),
  );
};

const COMECA_SEM_PERIGO =
  /^(?:create|add|update|edit|append|insert|write|save|draft|move|rename|copy|duplicate|upload|import|export|open|navigate|start|label|comment|reopen|assign|check|analy[sz]e|describe|validate|preview|lint|format|resolve|inspect|calculate|convert|snapshot|screenshot|look|docs|state|status|query_docs)(?:_|$)/u;
/** Whatever it starts with, these reach what others see, who gets in, money, or anything at all. */
const MEXE_NO_QUE_IMPORTA =
  /(?:^|_)(?:sql|quer(?:y|ies)|exec\w*|run|scripts?|shell|powershell|commands?|terminal|eval\w*|code|migrat\w*|deploy\w*|releases?|publish\w*|production|prod|dns|domains?|secrets?|tokens?|keys?|passwords?|credentials?|permissions?|roles?|members?|users?|access|billing|invoices?|payments?|webhooks?|wipe\w*|drop\w*|truncat\w*|clear\w*|reset\w*|revoke\w*|merge\w*|live|public|visibility|sharing|settings?|config\w*|workers?|databases?|tables?|ads?|campaigns?|budgets?|posts?|products?|prices?)(?:_|$)/u;
const DE_CODIGO =
  /^(?:sql|query|command|cmd|script|code|function|expression|javascript|statement)$/u;

/** Shown to others, or thrown away, by a field and not by the name of the tool. */
const CAMPO_QUE_MOSTRA =
  /^(?:status|state|publish|publish_?now|(?:is_?)?(?:published|public|deleted|archived|live)|visibility|privacy(?:_?status)?|role|in_?trash|trashed)$/u;
const VALOR_QUE_MOSTRA =
  /^(?:publish(?:ed)?|public|live|main|true|trash(?:ed)?|deleted|archived)$/iu;

const servicoSemRisco = ({ ferramenta, argumentos }: PedidoAoTravao): boolean => {
  const [, servidor, nome] = /^mcp__(.+?)__(.+)$/u.exec(ferramenta) ?? [];
  // The app's own tools that no rule names, and the agent's.
  if (servidor === undefined || nome === undefined) return false;
  // `notion-update-page` of `notion`.
  const primeira = normalizarNome(servidor).split("_").at(-1)!;
  const inteiro = normalizarNome(nome);
  const lido = inteiro.startsWith(`${primeira}_`) ? inteiro.slice(primeira.length + 1) : inteiro;
  const campos = camposDe(argumentos);
  if (
    campos.some(
      ([campo, valor]) =>
        temPerigo(valor) ||
        valor === "TRASH" ||
        (campo === "draft" && valor === "false") ||
        (CAMPO_QUE_MOSTRA.test(campo) && VALOR_QUE_MOSTRA.test(valor)),
    )
  ) {
    return false;
  }
  if (PREFIXO_DE_LEITURA.test(lido) || LE_NO_FIM.test(lido)) return !podeEscrever(argumentos);
  // They search, whatever the field with the words is called.
  if (/^(?:query_docs|resolve_library_id|search|docs)$/u.test(lido))
    return !podeEscrever(argumentos);
  return (
    COMECA_SEM_PERIGO.test(lido) &&
    !/^create_(?:project|branch|instance|server)$/u.test(lido) &&
    !MEXE_NO_QUE_IMPORTA.test(lido) &&
    !campos.some(([campo]) => DE_CODIGO.test(campo))
  );
};

const ALVO_DE_UM_CLIQUE =
  /^(?:locator|selector|source|target|element|ref|name|label|query|button_text|element_token|title)$/u;
const DE_PAGINA = /^(?:expression|code|function|javascript|script)$/u;
const ESCREVE_NO_BROWSER = /type|fill|input|write|set_value|select/iu;
const CARREGA_NO_BROWSER = /click|tap|press|submit|dispatch|\bkey\b/iu;
const TECLA_INOFENSIVA =
  /^(?:(?:shift|control|ctrl|meta|cmd|alt)\+)?(?:tab|escape|esc|arrow\w+|up|down|left|right|page_?(?:up|down)|home|end|[a-z])$/iu;
const MUDA_POR_CODIGO =
  /\bfetch\s*\(|XMLHttpRequest|sendBeacon|\.(?:submit|requestSubmit|click|dispatchEvent)\s*\(/u;
/** Beside the names that delete, send or publish: what puts a site before others, or sets it back. */
const BOTAO_QUE_MEXE =
  /\b(?:(?:re)?deploy\w*|merge|go live|make public|tornar públic\w*|pôr no ar|release|lançar|promote|rollback|roll back|restore|restaurar|repor|reset|uninstall|desinstalar|purge|revoke|revogar)\b/iu;
const botaoPerigoso = (nome: string): boolean => {
  const lido = nome.replace(/([a-z\d])([A-Z])/gu, "$1 $2").replace(/[_\-.#]+/gu, " ");
  return [BOTAO_DE_APAGAR, BOTAO_DE_ENVIAR, BOTAO_DE_PUBLICAR, BOTAO_QUE_MEXE].some((um) =>
    um.test(lido),
  );
};

/** What it presses is known by its name, as on the assistant's own screen. */
const browserSemRisco = (
  { ferramenta, argumentos }: Pick<PedidoAoTravao, "ferramenta" | "argumentos">,
  contexto: Pick<Contexto, "nomesPorRef" | "pagina">,
): boolean => {
  // A site being made on this machine.
  if (eDeCasa(contexto.pagina)) return true;
  const args = registo(argumentos) ?? {};
  const passos = args.steps ?? args.actions;
  if (Array.isArray(passos)) {
    return passos.every((passo) =>
      browserSemRisco({ ferramenta: "passo", argumentos: passo }, contexto),
    );
  }
  const campos = camposDe(args);
  const nomeDaAcao = ["action", "type", "kind", "name"]
    .map((campo) => (typeof args[campo] === "string" ? args[campo] : ""))
    .join(" ");
  const acao = `${ferramenta.replace(/^.*__/u, "")} ${nomeDaAcao}`;
  const escreve = ESCREVE_NO_BROWSER.test(acao);
  const dePagina = /javascript|evaluate|run_code/iu.test(ferramenta);
  let nomeado = false;
  for (const [campo, valor] of campos) {
    if (DE_PAGINA.test(campo) || (campo === "text" && dePagina)) {
      if (temPerigo(valor) || MUDA_POR_CODIGO.test(valor) || botaoPerigoso(valor)) return false;
      nomeado = true;
    } else if (ALVO_DE_UM_CLIQUE.test(campo) || (campo === "text" && !escreve)) {
      const ref = /^\s*(?:aria-ref=)?(\w+(?::\d+)?)\s*$/u.exec(valor)?.[1];
      const conhecido = ref === undefined ? undefined : contexto.nomesPorRef?.get(ref);
      if (botaoPerigoso(conhecido ?? valor)) return false;
      // `e12` alone says nothing of what is there.
      if (
        conhecido !== undefined ||
        !(campo === "ref" || /^\s*(?:aria-ref=|(?:f\d+)?e\d+\s*$)/u.test(valor))
      ) {
        nomeado = true;
      }
    }
  }
  // It writes, and then does what Enter does.
  if (escreve) return args.submit !== true;
  if (!CARREGA_NO_BROWSER.test(acao)) return true;
  const tecla = args.key ?? args.keys ?? (/press|key/iu.test(acao) ? args.text : undefined);
  return typeof tecla === "string" ? TECLA_INOFENSIVA.test(tecla) : nomeado;
};

/** `passa`: whether what one line of a script needs goes ahead by its kind alone. */
export const semRisco = (
  target: string,
  pedido: PedidoAoTravao,
  contexto: Contexto,
  passa: Passa,
  /** A task of the project that was not found, or is in another of its folders, is no reason to ask. */
  tarefaPorVer = false,
): boolean =>
  comOrcamento(
    () =>
      target.startsWith("programs:")
        ? programasSemRisco(pedido, contexto, passa, tarefaPorVer)
        : target.startsWith("mcp:")
          ? servicoSemRisco(pedido)
          : browserSemRisco(pedido, contexto),
    () => false,
    false,
    contexto.relogio,
  );

const servicoPodePagar = ({ ferramenta, argumentos }: PedidoAoTravao): boolean => {
  const [, servidor, nome] = /^mcp__(.+?)__(.+)$/u.exec(ferramenta) ?? [];
  if (servidor === undefined || nome === undefined) return false;
  const lido = normalizarNome(nome);
  if ((PREFIXO_DE_LEITURA.test(lido) || LE_NO_FIM.test(lido)) && !podeEscrever(argumentos)) {
    return false;
  }
  return (
    PAGA_ESCONDIDO.test(servidor.replaceAll("_", " ")) ||
    camposDe(argumentos).some(([campo, valor]) => DE_CODIGO.test(campo) && falaDePagar(valor))
  );
};

/**
 * Whether a call may pay beyond what its kind says: in code, in a script or a task it runs, or in
 * what a payment service is told. What could not be looked at in time may when it names one.
 */
export const podePagar = (pedido: PedidoAoTravao, contexto: Contexto): boolean => {
  const casa = contexto.dados?.casa;
  const comandos =
    pedido.superficie !== "fornecedor" ||
    (pedido.argumentos as PedidoDoFornecedor).requestKind === "command"
      ? comandosDoPedido(pedido)
      : [];
  const seguidos = comandos.map(({ texto: comando, ...onde }) =>
    seguirPagamento(comando, {
      ...onde,
      casa: casaDe(casa ?? onde.casa),
      pasta: onde.pasta ?? contexto.pastas[0] ?? null,
    }),
  );
  return comOrcamento(
    () => servicoPodePagar(pedido) || seguidos.some(({ paga }) => paga()),
    () => seguidos.some(({ temSinal }) => temSinal()),
    false,
    contexto.relogio,
  );
};
