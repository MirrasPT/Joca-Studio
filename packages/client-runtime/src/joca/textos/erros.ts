import type { JocaTexts } from "./tipos.ts";

type Pair = readonly [english: string, portuguese: string];

// `failure.ts` builds a turn's error from parts, so its entries are built from the same parts:
// «stage[: reason]. guidance» and «stage: the provider process exited[ how]. guidance».
const TRY_AGAIN_SETUP: Pair = [
  "Retry the turn; if it keeps failing, check the provider and server logs.",
  "Tenta outra vez; se continuar a falhar, vê a configuração em Definições → Inteligência.",
];
/** What the server says it was doing, the advice that follows, and the same while the program died. */
const STAGES: ReadonlyArray<readonly [stage: Pair, guidance: Pair, exitStage: Pair]> = [
  [
    ["The provider could not start this turn", "O agente não conseguiu começar a resposta"],
    [
      "Retry the turn; if it keeps failing, check the provider setup and server logs.",
      TRY_AGAIN_SETUP[1],
    ],
    [
      "The provider could not start this turn: the provider process exited",
      "O agente não conseguiu começar a resposta: o programa dele fechou",
    ],
  ],
  [
    ["The provider event stream closed unexpectedly", "A ligação ao agente fechou sem aviso"],
    TRY_AGAIN_SETUP,
    [
      "The provider event stream closed unexpectedly: the provider process exited",
      "A ligação ao agente fechou sem aviso: o programa dele fechou",
    ],
  ],
  [
    ["The provider session could not be opened", "Não foi possível abrir a sessão do agente"],
    [
      "Check that the provider is installed and signed in, then retry the turn.",
      "Confirma que está instalado e com a sessão iniciada, e tenta outra vez.",
    ],
    [
      "The provider session could not be opened: the provider process exited",
      "Não foi possível abrir a sessão do agente: o programa dele fechou",
    ],
  ],
  [
    [
      "The provider conversation could not be resumed",
      "Não foi possível retomar a conversa do agente",
    ],
    TRY_AGAIN_SETUP,
    [
      "The provider conversation could not be resumed: the provider process exited",
      "Não foi possível retomar a conversa do agente: o programa dele fechou",
    ],
  ],
];
const REASONS: ReadonlyArray<Pair> = [
  ["the previous turn is still running", "a resposta anterior ainda está a correr"],
  ["an attachment could not be read", "não foi possível ler um anexo"],
];
const EXITS: ReadonlyArray<Pair> = [
  ["", ""],
  [" with code {0}", " com o código {0}"],
  [" after signal {0}", " depois do sinal {0}"],
];
// What to do after a program closed: `providerProcessExitGuidance` in `failure.ts`.
const EXIT_GUIDANCE: ReadonlyArray<Pair> = [
  ["Check the server logs for the provider's output, then retry the turn.", "Tenta outra vez."],
  [
    "It was denied access to a file or folder (EPERM). On macOS, allow Joca Studio under System Settings > Privacy & Security > Files and Folders, or move the project out of Desktop, Documents, or Downloads, then retry the turn.",
    "Foi-lhe recusado o acesso a um ficheiro ou pasta (EPERM). No Mac, dá acesso ao Joca Studio em Definições do Sistema > Privacidade e segurança > Ficheiros e pastas, ou tira o projeto da Secretária, dos Documentos ou das Transferências, e tenta outra vez.",
  ],
];

const categories = STAGES.flatMap(([stage, guidance]) => [
  [`${stage[0]}. ${guidance[0]}`, `${stage[1]}. ${guidance[1]}`],
  ...REASONS.map((reason) => [
    `${stage[0]}: ${reason[0]}. ${guidance[0]}`,
    `${stage[1]}: ${reason[1]}. ${guidance[1]}`,
  ]),
]);
const exits = [
  ["The provider process exited", "O programa do agente fechou"] as Pair,
  ...STAGES.map(([, , exitStage]) => exitStage),
].flatMap((stage) =>
  EXITS.flatMap((how) =>
    EXIT_GUIDANCE.map((guidance) => [
      `${stage[0]}${how[0]}. ${guidance[0]}`,
      `${stage[1]}${how[1]}. ${guidance[1]}`,
    ]),
  ),
);
// Claude Code's own exit line, which the server puts before the same guidance.
const claudeExits = [
  ["Claude Code process exited with code {0}", "O Claude Code fechou com o código {0}"] as Pair,
  [
    "Claude Code process terminated by signal {0}",
    "O Claude Code foi terminado pelo sinal {0}",
  ] as Pair,
].flatMap((exit) => [
  [`${exit[0]}.`, `${exit[1]}.`],
  ...EXIT_GUIDANCE.map((guidance) => [
    `${exit[0]} before it started. ${guidance[0]}`,
    `${exit[1]} antes de arrancar. ${guidance[1]}`,
  ]),
]);

const composed = [...categories, ...exits, ...claudeExits];
const withValues = Object.fromEntries(composed.filter(([english]) => english!.includes("{0}")));
const whole = Object.fromEntries(composed.filter(([english]) => !english!.includes("{0}")));

/**
 * What the app says when an agent cannot answer: no account, no program, no network, still
 * downloading, or a turn that failed. Written by the computer, so each entry is the server's English
 * exactly; what a program wrote stays as it came. In a pattern, `{0:agente}` only takes one of the
 * app's providers and `{1:id}` no spaces, so a longer text keeps its cause.
 */
export const texts: JocaTexts = {
  exatas: {
    ...whole,
    "Installation cancelled.": "Instalação cancelada.",
    "Claude could not authenticate. Sign in to Claude Code in this provider's settings, or run `claude auth login` on this environment's machine, then start a new thread. For API-key authentication, check this instance's configured credentials.":
      "O Claude não conseguiu iniciar sessão. Inicia sessão nas definições do Claude Code, ou corre `claude auth login` neste computador, e começa um chat novo. Se usas uma chave da API, confirma a que está configurada.",
    "Claude usage limit reached. Send the message again once the limit resets.":
      "Chegaste ao limite de utilização do Claude. Envia a mensagem outra vez quando o limite for reposto.",
    "The provider needs you to sign in. Sign in from its provider settings or with its own CLI or app, then retry the turn.":
      "O agente precisa que inicies sessão. Inicia-a nas definições dele, ou no programa dele, e tenta outra vez.",
    "Everything is stopped, so this chat did not start. Press Resume in Settings → Assistants, then send the message again.":
      "Está tudo travado, por isso este chat não arrancou. Carrega em Retomar em Definições → Assistentes e envia a mensagem outra vez.",
    "Provider turn failed.": "A resposta do agente falhou.",
    "Run preparation failed.": "Não foi possível preparar a resposta.",
    "Joca Studio could not start this turn. Send the message again; if it keeps failing, check the server logs.":
      "O Joca Studio não conseguiu começar a resposta. Envia a mensagem outra vez; se continuar a falhar, vê os registos do servidor.",
    "This thread's request is too large for the provider (HTTP 413), so retrying fails the same way. Start a fresh session with /clear, or continue in a new thread.":
      "O pedido deste chat é grande demais para o agente (HTTP 413), por isso tentar outra vez falha da mesma maneira. Começa uma sessão nova com /clear, ou continua num chat novo.",
    "The request leaves too little context for a provider handoff. Shorten the request or use a larger-context model; the current request has not been truncated.":
      "O pedido deixa pouco espaço para passar a conversa a outro agente. Encurta o pedido ou usa um modelo com mais contexto; o pedido não foi cortado.",
    "The target provider still has background work running. Wait for it to finish or stop it before retrying the handoff.":
      "O agente de destino ainda tem trabalho em segundo plano. Espera que acabe, ou para-o, antes de passares a conversa outra vez.",
    "Joca Studio could not confirm whether conversation history reached the provider. Retry the turn to recover the session.":
      "Não deu para confirmar se o histórico da conversa chegou ao agente. Tenta outra vez para recuperar a sessão.",
    "OpenCode has no paused goal to resume.":
      "O OpenCode não tem nenhum objetivo em pausa para retomar.",
    "This provider cannot resume without a new message. Send a message to continue.":
      "Este agente só retoma com uma mensagem nova. Envia uma mensagem para continuar.",
    "This provider does not support /compact. Start a new thread to continue with a fresh context.":
      "Este agente não tem /compact. Começa um chat novo para continuar com o contexto limpo.",
    "Start a conversation before compacting this thread.":
      "Começa uma conversa antes de compactar este chat.",
    "This thread's worktree was removed. Send a message to recreate it before compacting.":
      "A cópia de trabalho deste chat foi apagada. Envia uma mensagem para a recriar antes de compactar.",

    "Claude Code exited before it started: --dangerously-skip-permissions cannot be used with root/sudo privileges for security reasons":
      "O Claude Code fechou antes de arrancar: --dangerously-skip-permissions não pode ser usado com privilégios root/sudo, por segurança",
    "Claude Code could not find this conversation to resume. Send the message again to continue in a new Claude session with this thread's history.":
      "O Claude Code não encontrou esta conversa para retomar. Envia a mensagem outra vez para continuar numa sessão nova do Claude, com o histórico deste chat.",
    "Claude timed out while starting up. Retry the turn; if it keeps failing, check Claude and the server logs.":
      "O Claude demorou demasiado a arrancar. Tenta outra vez; se continuar a falhar, vê o Claude e os registos do servidor.",
    "Claude timed out while registering its MCP tools. Retry the turn; if it keeps failing, check Claude and the server logs.":
      "O Claude demorou demasiado a registar as ferramentas MCP. Tenta outra vez; se continuar a falhar, vê o Claude e os registos do servidor.",
    "Claude has background or scheduled work that this model or setting change would cancel. Wait for it to finish, or press Stop, then send the message again.":
      "O Claude tem trabalho em segundo plano ou agendado que esta mudança de modelo ou de definição cancelava. Espera que acabe, ou carrega em Parar, e envia a mensagem outra vez.",
    "The --append-system-prompt launch argument has no text. Add it after the flag in the Claude launch arguments, then send the message again.":
      "A opção de arranque --append-system-prompt não tem texto. Acrescenta-o a seguir à opção nos argumentos de arranque do Claude e envia a mensagem outra vez.",
    "The --append-system-prompt-file launch argument has no file path. Add it after the flag in the Claude launch arguments, then send the message again.":
      "A opção de arranque --append-system-prompt-file não tem o caminho do ficheiro. Acrescenta-o a seguir à opção nos argumentos de arranque do Claude e envia a mensagem outra vez.",
    "Claude could not read the --settings launch argument as a JSON object. Fix it in the Claude launch arguments, then send the message again.":
      "O Claude não conseguiu ler a opção de arranque --settings como um objeto JSON. Corrige-a nos argumentos de arranque do Claude e envia a mensagem outra vez.",
    // While the Claude API retries: `providerFailureFromApiRetry`, one per kind of error.
    "Claude API authentication failed.": "A API do Claude não aceitou a sessão.",
    "Claude API oauth org not allowed.": "A tua organização não tem acesso à API do Claude.",
    "Claude API account on hold.": "A tua conta do Claude está suspensa.",
    "Claude API verification required.": "A API do Claude pede que confirmes a tua conta.",
    "Claude API billing error.": "Há um problema com a faturação da conta do Claude.",
    "Claude API rate limit.": "O Claude chegou ao limite de pedidos.",
    "Claude API overloaded.": "O Claude está sobrecarregado.",
    "Claude API invalid request.": "A API do Claude recusou o pedido.",
    "Claude API model not found.": "A API do Claude não encontrou o modelo.",
    "Claude API server error.": "A API do Claude teve um erro no servidor.",
    "Claude API unknown.": "A API do Claude deu um erro desconhecido.",
    "Claude API max output tokens.": "A resposta do Claude chegou ao limite de tamanho.",
    "Claude API cloud credential error.": "Há um problema com as credenciais da nuvem do Claude.",
    "Claude API rate limit reached. Try again later.":
      "O Claude chegou ao limite de pedidos. Tenta mais tarde.",
    "Claude API is overloaded (529). Try again shortly.":
      "O Claude está sobrecarregado (529). Tenta daqui a pouco.",
    "Claude gave up after repeated API errors.": "O Claude desistiu depois de vários erros da API.",
    "Claude gave up after repeated malformed tool calls.":
      "O Claude desistiu depois de várias chamadas de ferramentas mal feitas.",
    "Claude stopped: the turn's token budget was exhausted.":
      "O Claude parou: a resposta gastou todos os tokens que tinha.",
    "Claude could not produce the requested structured output.":
      "O Claude não conseguiu responder no formato pedido.",
    "Claude could not resume a deferred tool call: the tool is no longer available.":
      "O Claude não conseguiu retomar o uso de uma ferramenta adiado: a ferramenta já não está disponível.",
    "Claude could not start the turn.": "O Claude não conseguiu começar a resposta.",
    "Claude stopped: the prompt exceeds the model's context window. Run /compact or start a new thread.":
      "O Claude parou: o pedido não cabe no contexto do modelo. Usa /compact ou começa um chat novo.",
    "Claude stopped: the context refilled too quickly after compaction.":
      "O Claude parou: o contexto voltou a encher depressa demais depois de compactar.",
    "Claude stopped: an image in the conversation could not be processed.":
      "O Claude parou: não foi possível tratar uma imagem da conversa.",
    "Claude stopped: the model returned an error.": "O Claude parou: o modelo devolveu um erro.",
    "Claude acknowledged the message but never started a turn for it.":
      "O Claude recebeu a mensagem, mas nunca começou a responder.",
    "Claude Agent SDK query failed.": "O pedido ao Claude falhou.",

    "Codex app-server was retired and accepts no new work.":
      "Esta sessão do Codex foi encerrada e não aceita mais pedidos.",
    "This conversation is open in another Codex client, such as the Codex app, the Codex CLI, or an IDE extension. Codex lets one client write to a conversation at a time. Quit that client, then send your message again.":
      "Esta conversa está aberta noutro programa do Codex, como a app do Codex, o Codex no terminal ou uma extensão do editor. O Codex só deixa um de cada vez escrever numa conversa. Fecha esse programa e envia a mensagem outra vez.",

    "Antigravity could not save the turn because its disk or database was full. Check free space on the machine running Joca Studio before retrying.":
      "O Antigravity não conseguiu guardar a resposta porque o disco ou a base de dados está cheio. Vê o espaço livre no computador onde corre o Joca Studio antes de tentares outra vez.",
    "You have reached your Antigravity quota for this period.":
      "Chegaste ao limite do Antigravity neste período.",
    "Antigravity's saved conversation can no longer be sent to the model. The next message starts a fresh Antigravity session with this thread's context.":
      "A conversa guardada do Antigravity já não pode ser enviada ao modelo. A próxima mensagem começa uma sessão nova do Antigravity com o contexto deste chat.",
    "Antigravity's saved conversation holds more images, audio or video than it can send to the model. The next message starts a fresh Antigravity session with this thread's context.":
      "A conversa guardada do Antigravity tem mais imagens, áudio ou vídeo do que consegue enviar ao modelo. A próxima mensagem começa uma sessão nova do Antigravity com o contexto deste chat.",
    "Antigravity's saved conversation contains empty or corrupted media and can no longer be sent to the model. The next message starts a fresh Antigravity session with this thread's context.":
      "A conversa guardada do Antigravity tem ficheiros vazios ou estragados e já não pode ser enviada ao modelo. A próxima mensagem começa uma sessão nova do Antigravity com o contexto deste chat.",
    "Verify your Google account, then retry this turn.":
      "Confirma a tua conta Google e tenta outra vez.",
    "Antigravity timed out waiting for a response from the server. Retry this turn.":
      "O Antigravity esperou demasiado pela resposta do servidor. Tenta outra vez.",
    "There was a network issue connecting to Antigravity. Retry this turn.":
      "Houve um problema de rede a ligar ao Antigravity. Tenta outra vez.",
    "Antigravity stopped this turn because of an error.":
      "O Antigravity parou a resposta por causa de um erro.",

    "Kimi stopped this turn because of an error.": "O Kimi parou a resposta por causa de um erro.",
    "The agent refused this request. The agent's next turn won't include this message or its reply.":
      "O agente recusou este pedido. Na próxima resposta, o agente não leva esta mensagem nem o que respondeu.",
    "The agent stopped because its reply reached the output token limit.":
      "O agente parou porque a resposta chegou ao limite de tamanho.",
    "The agent stopped because it reached its request limit for this turn.":
      "O agente parou porque chegou ao limite de pedidos desta resposta.",

    "OpenCode cancellation failed before native idle; reconnect the provider session.":
      "Não foi possível cancelar a resposta do OpenCode; volta a ligar a sessão do agente.",
    "OpenCode buffered replay failed; reconnect the provider session.":
      "O OpenCode não conseguiu repor o que faltava; volta a ligar a sessão do agente.",
    "OpenCode session failed without an error payload.":
      "A sessão do OpenCode falhou sem dizer porquê.",
    "OpenCode event stream ended unexpectedly.": "A ligação ao OpenCode fechou sem aviso.",
    "OpenCode is waiting on a request Joca Studio couldn't answer.":
      "O OpenCode está à espera de uma resposta que o Joca Studio não conseguiu dar.",
    "OpenCode ended the turn with an error this version cannot read.":
      "O OpenCode acabou a resposta com um erro que esta versão não consegue ler.",
    "OpenCode ended the turn with an error while Joca Studio was reconnecting.":
      "O OpenCode acabou a resposta com um erro enquanto o Joca Studio voltava a ligar.",
    "Joca Studio couldn't confirm how the OpenCode command ended.":
      "O Joca Studio não conseguiu confirmar como acabou o comando do OpenCode.",
    "OpenCode is still stopping the previous turn. Send the message again in a moment.":
      "O OpenCode ainda está a parar a resposta anterior. Envia a mensagem outra vez daqui a pouco.",
    "The OpenCode session no longer exists. Send the message again to continue in a new session.":
      "A sessão do OpenCode já não existe. Envia a mensagem outra vez para continuar numa sessão nova.",

    "Pi reported a model error.": "O Pi avisou de um erro do modelo.",
    "Pi provider request failed.": "O pedido do Pi ao modelo falhou.",
    "Pi auto-retry failed.": "O Pi tentou outra vez sozinho e falhou.",
    "Pi compact failed.": "O Pi não conseguiu compactar a conversa.",
    "Pi rejected the prompt.": "O Pi recusou o pedido.",
    "Pi process exited unexpectedly.": "O programa do Pi fechou sem aviso.",
    "Muse turn failed.": "A resposta do Muse falhou.",

    "Sign in with Google to use Antigravity.":
      "Inicia sessão com a Google para usar o Antigravity.",
    "Antigravity is installed. Google account access is not checked yet.":
      "O Antigravity está instalado. O acesso à conta Google ainda não foi verificado.",
    "Antigravity is not installed.": "O Antigravity não está instalado.",
    "Antigravity ACP runtime is not installed or its executable could not be found.":
      "O Antigravity não está instalado, ou não encontrei o programa.",
    "Antigravity could not complete its local health check.":
      "O Antigravity falhou a verificação neste computador.",
    "Antigravity is disabled in T3 Code settings.": "O Antigravity está desligado nas definições.",
    "Checking Antigravity availability.": "A verificar o Antigravity…",
    "Could not download Antigravity from Google. Check the network connection and any proxy settings, then try again.":
      "Não foi possível descarregar o Antigravity da Google. Vê a ligação à internet e o proxy, e tenta outra vez.",
    "Grok Build is disabled in T3 Code settings.": "O Grok Build está desligado nas definições.",
    "Sign in with Grok Build or add CURSOR_API_KEY in provider settings.":
      "Inicia sessão no Grok Build, ou junta a CURSOR_API_KEY nas definições dele.",
    "Grok Build sign-in expired or was rejected. Sign in again in provider settings.":
      "A sessão do Grok Build expirou ou foi recusada. Volta a iniciar sessão nas definições dele.",
    "Cursor SDK authentication failed. Check CURSOR_API_KEY.":
      "O Grok Build recusou a chave. Confirma a CURSOR_API_KEY.",
    "Cursor SDK catalog request failed. Check server logs for details.":
      "Não foi possível ler a lista de modelos do Grok Build.",
    "Grok Build sign-in failed or timed out. Check that this machine can reach Grok Build, then start sign-in again.":
      "Não foi possível iniciar sessão no Grok Build. Confirma que este computador lhe chega e começa outra vez.",
    "Grok Build sign-in failed. Start sign-in again.":
      "O início de sessão no Grok Build falhou. Começa outra vez.",
    "Could not load the Cursor SDK. Try signing in again.":
      "Não foi possível carregar o Grok Build. Tenta iniciar sessão outra vez.",

    // Signing an agent's MCP server in: `McpSignIn.ts`, `McpClientOAuth.ts` and the adapters.
    "This agent can't sign MCP servers in from T3 Code.":
      "Este agente não permite iniciar sessão em servidores MCP a partir do Joca Studio.",
    "That isn't an address. Paste the whole address from your browser.":
      "Isso não é um endereço. Cola o endereço inteiro do teu browser.",
    "That address isn't from this sign-in. Paste the address your browser went to after you approved.":
      "Esse endereço não é deste início de sessão. Cola o endereço para onde o browser foi depois de aprovares.",
    "Claude didn't accept that address. Paste the address your browser went to after you approved, or start again.":
      "O Claude não aceitou esse endereço. Cola o endereço para onde o browser foi depois de aprovares, ou começa outra vez.",
  },
  padroes: {
    ...withValues,
    // Signing an agent's MCP server in: `McpSignIn.ts`, `McpClientOAuth.ts` and the adapters.
    "The sign-in to {0} expired. Close this window and sign in again.":
      "O início de sessão em {0} expirou. Fecha esta janela e inicia sessão outra vez.",
    "This thread was archived or deleted. Start a new thread with this agent, send a message, then sign in to {0} there.":
      "Este chat foi arquivado ou apagado. Começa um chat novo com este agente, envia uma mensagem e inicia sessão em {0} a partir daí.",
    "This thread can't reach its agent anymore. Start a new thread with this agent, send a message, then sign in to {0} there.":
      "Este chat já não consegue falar com o agente. Começa um chat novo com este agente, envia uma mensagem e inicia sessão em {0} a partir daí.",
    "Couldn't start the sign-in to {0}. Try again; if it keeps failing, check the agent in Settings → Providers.":
      "Não foi possível começar o início de sessão em {0}. Tenta outra vez; se continuar a falhar, vê o agente em Definições → Inteligência.",
    "Claude couldn't start the sign-in to {0}. Try again; if it keeps failing, check Claude in Settings → Providers.":
      "O Claude não conseguiu começar o início de sessão em {0}. Tenta outra vez; se continuar a falhar, vê o Claude em Definições → Inteligência.",
    "Couldn't finish the sign-in to {0}.": "Não foi possível acabar o início de sessão em {0}.",
    "Claude couldn't finish the sign-in to {0}.":
      "O Claude não conseguiu acabar o início de sessão em {0}.",
    "Start the sign-in to {0} again.": "Começa outra vez o início de sessão em {0}.",
    "Signed in, but {0} didn't reconnect. Restart the agent session to use it.":
      "Sessão iniciada, mas {0} não voltou a ligar. Reinicia a sessão do agente para o usares.",
    "Codex returned a sign-in page for {0} that T3 Code can't open.":
      "O Codex devolveu uma página de início de sessão para {0} que o Joca Studio não consegue abrir.",
    "Codex takes this sign-in at {0}. Finish it in a browser that can reach that address.":
      "O Codex recebe este início de sessão em {0}. Acaba-o num browser que chegue a esse endereço.",
    "Codex didn't finish the sign-in to {0}. Start again.":
      "O Codex não acabou o início de sessão em {0}. Começa outra vez.",
    "Codex didn't take the sign-in to {0}. Start again.":
      "O Codex não recebeu o início de sessão em {0}. Começa outra vez.",
    "{0} didn't accept the sign-in. Start again.":
      "O serviço {0} não aceitou o início de sessão. Começa outra vez.",
    "{0} didn't accept the sign-in ({1}). Start again.":
      "O serviço {0} não aceitou o início de sessão ({1}). Começa outra vez.",
    "{0} didn't finish the sign-in. Start again.":
      "O serviço {0} não acabou o início de sessão. Começa outra vez.",
    "The sign-in to {0} was declined.": "O início de sessão em {0} foi recusado.",
    "Couldn't save the sign-in to {0}.": "Não foi possível guardar o início de sessão em {0}.",
    "Couldn't reach {0}'s sign-in server.":
      "Não foi possível chegar ao servidor de início de sessão de {0}.",

    // The vendor installer's results (`VendorCliInstallation.ts`).
    "Could not download the {0} installer. Check your internet connection, then try again.":
      "Não foi possível descarregar o instalador do {0}. Vê a ligação à internet e tenta outra vez.",
    "The {0} installer finished, but Joca Studio cannot find the CLI.":
      "O instalador do {0} acabou, mas o Joca Studio não encontra o programa.",
    "The {0} CLI was installed but does not start.": "O {0} ficou instalado, mas não arranca.",
    "The {0} installer failed (exit code {1}).": "O instalador do {0} falhou (código {1}).",
    "The {0} installer took too long and was stopped.":
      "O instalador do {0} demorou demasiado e foi parado.",
    "Could not run the {0} installer.": "Não foi possível correr o instalador do {0}.",
    "Another {0} install is running on this computer. Try again when it finishes.":
      "Já há uma instalação do {0} a correr neste computador. Tenta outra vez quando acabar.",
    "Claude could not authenticate. Sign in to Claude Code in this provider's settings, or run `claude auth login` on this environment's machine from {0}, with CLAUDE_CONFIG_DIR set to {1}, then start a new thread. For API-key authentication, check this instance's configured credentials.":
      "O Claude não conseguiu iniciar sessão. Inicia sessão nas definições do Claude Code, ou corre `claude auth login` neste computador a partir de {0}, com CLAUDE_CONFIG_DIR definido como {1}, e começa um chat novo. Se usas uma chave da API, confirma a que está configurada.",
    "Timed out after {0}s while checking Claude account status.":
      "O Claude demorou mais de {0} s a confirmar a conta.",
    "Could not start Codex CLI (`{0}`). Check Settings → Providers → Codex → Binary path on the server. Installing ChatGPT or Codex desktop may not add codex to PATH.":
      "Não foi possível arrancar o Codex (`{0}`). Confirma o caminho do programa em Definições → Inteligência → Codex. Instalar o ChatGPT ou o Codex para computador pode não acrescentar o codex ao PATH.",
    "Could not start Codex CLI (`{0}`). Check Settings → Providers → Codex → Binary path on the server. Make sure the configured executable exists and can be run.":
      "Não foi possível arrancar o Codex (`{0}`). Confirma o caminho do programa em Definições → Inteligência → Codex e que ele existe e pode ser executado.",
    "Codex app-server provider probe failed: {0}.": "O Codex não respondeu à verificação: {0}.",
    "Antigravity did not respond to its local health check within {0} seconds.":
      "O Antigravity não respondeu à verificação em {0} segundos.",

    // The errors of `ProviderAdapter.ts`. The ids are the computer's own: nothing a person can act on.
    "Failed to read {0:agente} provider capabilities.":
      "Não foi possível ler o que este agente sabe fazer.",
    "Failed to open {0:agente} provider session {1:id}.":
      "Não foi possível abrir a sessão do agente. Confirma que está instalado e com a sessão iniciada, e tenta outra vez.",
    "Failed to close {0:agente} provider session {1:id}.":
      "Não foi possível fechar a sessão do agente.",
    "Failed to resume {0:agente} provider thread {1:id}.":
      "Não foi possível retomar a conversa do agente. Tenta outra vez.",
    "Failed to ensure {0:agente} provider thread for app thread {1:id}.":
      "Não foi possível preparar a conversa do agente para este chat.",
    "Failed to read {0:agente} provider thread snapshot {1:id}.":
      "Não foi possível ler a conversa do agente.",
    "Failed to roll back {0:agente} provider thread {1:id}.":
      "Não foi possível voltar atrás na conversa do agente.",
    "Failed to fork {0:agente} provider thread {1:id}.":
      "Não foi possível criar uma cópia da conversa do agente.",
    "Failed to start run {0:id} on {1:agente} provider thread {2:id}.":
      "Não foi possível começar a resposta do agente.",
    "{0:agente} provider thread {1:id} does not support active-run steering.":
      "Este agente não aceita mensagens a meio da resposta.",
    "Failed to steer active run {0:id} on {1:agente} provider thread {2:id}.":
      "Não foi possível mudar o rumo da resposta em curso.",
    "Failed to interrupt {0:agente} provider turn {1:id}.":
      "Não foi possível parar a resposta do agente.",
    "The {0:agente} provider did not confirm stopping turn {1:id} within {2} ms.":
      "O agente não confirmou que parou a resposta em {2} ms.",
    "Failed to respond to {0:agente} runtime request {1:id}.":
      "Não foi possível responder ao pedido do agente.",
    "Failed while streaming {0:agente} provider session {1:id} events.":
      "A ligação ao agente falhou a meio.",
    "{0:agente} provider protocol error: {1}.": "Erro na ligação ao agente: {1}.",
    "No running {0:agente} session owns this thread.":
      "Nenhuma sessão do agente está ligada a este chat.",
    "Provider driver '{0:id}' failed to create instance '{1:id}': {2}":
      "Não foi possível criar o agente «{1}» ({0}): {2}",
    "Failed to create orchestration-v2 provider adapter {0:id} ({1:id}): {2}":
      "Não foi possível criar o agente «{0}» ({1}): {2}",
    "Failed to allocate orchestration {0:id} id.": "Não foi possível criar um identificador ({0}).",
    "Could not {0:id} stored provider credentials.":
      "Não foi possível tratar as credenciais guardadas do agente ({0}).",
    "Provider command {0} was not found (exit code {1}).":
      "Não encontrei o programa {0} (código de saída {1}).",
    "Provider status check produced too much {0:id} (limit {1} bytes). Check the configured executable or wrapper in this environment's terminal.":
      "A verificação do agente escreveu demasiado em {0} (limite de {1} bytes). Confirma no terminal o programa configurado.",

    "Codex rejected the goal: goal objective must not be empty.":
      "O Codex recusou o objetivo: o texto não pode estar vazio.",
    "Codex rejected the goal: goal objective must be at most {0} characters.":
      "O Codex recusou o objetivo: tem de ter no máximo {0} caracteres.",
    "Codex's managed requirements do not allow `{0}` `{1}`, which this thread's access mode uses. Switch the thread to an access mode the policy allows.":
      "As regras geridas do Codex não permitem `{0}` `{1}`, que o modo de acesso deste chat usa. Muda o chat para um modo de acesso que as regras permitam.",
    "Codex's managed requirements do not allow the `{0}` permission profile, which this thread's access mode uses. Switch the thread to an access mode the policy allows.":
      "As regras geridas do Codex não permitem o perfil de permissões `{0}`, que o modo de acesso deste chat usa. Muda o chat para um modo de acesso que as regras permitam.",
    "The goal objective is {0} characters; Codex supports at most {1}. Shorten it and send /goal again. The current goal was not changed.":
      "O objetivo tem {0} caracteres; o Codex aceita no máximo {1}. Encurta-o e envia /goal outra vez. O objetivo atual não mudou.",
    "Codex app-server did not answer {0} within 2 minutes.":
      "O Codex não respondeu a {0} em 2 minutos.",
    "OpenCode rejected the goal: A goal objective is limited to {0} characters (got {1}). Shorten it and send /goal again.":
      "O OpenCode recusou o objetivo: o limite é de {0} caracteres (tinha {1}). Encurta-o e envia /goal outra vez.",
    'The agent did not accept the model "{0}". Choose another model for this provider, then retry.':
      "O agente não aceitou o modelo «{0}». Escolhe outro modelo para este agente e tenta outra vez.",
    'Grok Build cannot run the model "{0}". Choose a model available in your Grok Build account, or use OpenCode for OpenRouter and other API-key models.':
      "O Grok Build não consegue usar o modelo «{0}». Escolhe um modelo da tua conta Grok Build, ou usa o OpenCode para o OpenRouter e outros modelos com chave da API.",
    "Cursor Agent SDK {0:id} failed.": "O Grok Build falhou ({0}).",
    "Cursor Agent SDK {0:id} failed: {1}": "O Grok Build falhou ({0}): {1}",
    "Claude could not read the --append-system-prompt-file launch argument at {0}. Fix the path in the Claude launch arguments, then send the message again.":
      "O Claude não conseguiu ler o ficheiro da opção --append-system-prompt-file em {0}. Corrige o caminho nos argumentos de arranque do Claude e envia a mensagem outra vez.",
    "Claude could not read the --settings launch argument at {0} as a JSON object. Fix it in the Claude launch arguments, then send the message again.":
      "O Claude não conseguiu ler a opção de arranque --settings em {0} como um objeto JSON. Corrige-a nos argumentos de arranque do Claude e envia a mensagem outra vez.",
    "The Claude API returned an error: {0}.": "A API do Claude devolveu um erro: {0}.",
    "Claude sent nothing for {0} minutes. The API or a gateway in front of it is not responding.":
      "O Claude não enviou nada durante {0} minutos. A API, ou um intermediário à frente dela, não responde.",
    "The custom API endpoint {0} reported Claude Code {1}, but this session runs Claude Code {2}. Running claude update will not fix this; the endpoint or a proxy behind it rewrote the version.":
      "O servidor de API {0} indicou o Claude Code {1}, mas esta sessão corre o Claude Code {2}. O comando claude update não resolve: o servidor, ou um proxy atrás dele, trocou a versão.",
    'The Claude Code mod "{0}" is waiting for input in its terminal pane, which Joca Studio cannot show. Disable the mod for sessions run from Joca Studio, or run the task in the Claude Code terminal.':
      "O mod «{0}» do Claude Code está à espera de resposta no painel dele no terminal, que o Joca Studio não consegue mostrar. Desliga o mod nas sessões do Joca Studio, ou corre a tarefa no terminal do Claude Code.",
    "{0} sent nothing for {1} minutes, so Joca Studio stopped the turn and restarted the agent. Send a message to continue.":
      "{0} não enviou nada durante {1} minutos, por isso o Joca Studio parou a resposta e reiniciou o agente. Envia uma mensagem para continuar.",
    "{0} sent nothing for {1} minute, so Joca Studio stopped the turn and restarted the agent. Send a message to continue.":
      "{0} não enviou nada durante {1} minuto, por isso o Joca Studio parou a resposta e reiniciou o agente. Envia uma mensagem para continuar.",
    "{0}. Trying the request again in {1}.": "{0}. Nova tentativa dentro de {1}.",
    "The provider rate-limited the request and the retry timed out. {0}":
      "O agente travou o pedido por excesso de utilização e a nova tentativa demorou demasiado. {0}",
    "OpenCode server exited unexpectedly ({0}).": "O servidor do OpenCode fechou sem aviso ({0}).",
    "OpenCode asked for {0}, which Joca Studio can't show. The question was declined.":
      "O OpenCode pediu {0}, que o Joca Studio não consegue mostrar. A pergunta foi recusada.",
    "OpenCode model '{0}' must use provider/model format":
      "O modelo «{0}» do OpenCode tem de estar no formato fornecedor/modelo",
    "Message exceeds {0} characters after expanding quotes. Shorten it and try again.":
      "Com as citações, a mensagem passa dos {0} caracteres. Encurta-a e tenta outra vez.",
    "Workspace preparation failed during {0}: {1}":
      "Não foi possível preparar a pasta de trabalho ({0}): {1}",
    "Workspace preparation failed: {0}": "Não foi possível preparar a pasta de trabalho: {0}",
  },
};
