#!/usr/bin/env node
// Joca Studio — ensaio da atualização no Windows SEM instalar nada: corre os ficheiros da app
// tirados do instalador, com perfil, pasta de dados e servidor de versões próprios. O «instalador»
// que a app chega a lançar é um executável a fingir (instalador-falso.cs). Ver LEIA-ME.md.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttp from "node:http";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

const AQUI = import.meta.dirname;
const VERSAO_A_FINGIR = "1.1.0";
const NOME_FALSO = `Joca-Studio-${VERSAO_A_FINGIR}-win-x64.exe`;
const MEMORIA_MINIMA_GB = 4;

const [comando, ...resto] = process.argv.slice(2);
const opcoes = {};
for (let i = 0; i < resto.length; i += 2) opcoes[resto[i].replace(/^--/, "")] = resto[i + 1];

const pasta = opcoes.pasta && NodePath.resolve(opcoes.pasta);
const falhar = (mensagem) => {
  console.error(`PAROU: ${mensagem}`);
  process.exit(1);
};
// oxlint-disable-next-line t3code/no-global-process-runtime -- Standalone Node script, no Effect runtime; it only refuses to run outside Windows.
if (NodeOS.platform() !== "win32") falhar("este ensaio é só para Windows.");
if (!pasta) falhar("falta --pasta <pasta de trabalho nova>.");

// Nunca por cima de dados ou da app verdadeiros.
const dentro = (filho, pai) => {
  const r = NodePath.relative(pai.toLowerCase(), filho.toLowerCase());
  return r === "" || (!r.startsWith("..") && !NodePath.isAbsolute(r));
};
for (const proibida of [
  NodePath.join(NodeOS.homedir(), ".joca-studio"),
  NodePath.join(NodeOS.homedir(), ".joca-studio-copias"),
  NodePath.join(NodeOS.homedir(), ".t3"),
  NodePath.join(NodeOS.homedir(), "AppData", "Roaming"),
  NodePath.join(NodeOS.homedir(), "AppData", "Local", "Programs"),
]) {
  if (dentro(pasta, proibida)) falhar(`a pasta de trabalho não pode estar em ${proibida}.`);
}

const P = {
  app: NodePath.join(pasta, "app"),
  perfil: NodePath.join(pasta, "perfil"),
  roaming: NodePath.join(pasta, "perfil", "AppData", "Roaming"),
  local: NodePath.join(pasta, "perfil", "AppData", "Local"),
  casa: NodePath.join(pasta, "perfil", ".joca-studio"),
  dados: NodePath.join(pasta, "perfil", ".joca-studio", "userdata"),
  copias: NodePath.join(pasta, "perfil", ".joca-studio-copias"),
  projetos: NodePath.join(pasta, "perfil", "projetos"),
  feed: NodePath.join(pasta, "feed"),
  registo: NodePath.join(pasta, "registo"),
  tmp: NodePath.join(pasta, "tmp"),
};

const espera = (ms) => new Promise((resolver) => setTimeout(resolver, ms));

async function ateQue(descricao, fn, prazoMs = 90_000) {
  const fim = Date.now() + prazoMs;
  let ultimo;
  while (Date.now() < fim) {
    try {
      const valor = await fn();
      if (valor) return valor;
    } catch (erro) {
      ultimo = erro;
    }
    await espera(500);
  }
  throw new Error(
    `Esgotou o tempo à espera de: ${descricao}${ultimo ? ` (${ultimo.message})` : ""}`,
  );
}

const portaLivre = () =>
  new Promise((resolver, rejeitar) => {
    const servidor = NodeNet.createServer();
    servidor.once("error", rejeitar);
    servidor.listen(0, "127.0.0.1", () => {
      const { port } = servidor.address();
      servidor.close(() => resolver(port));
    });
  });

/** Ambiente construído de raiz: nada da sessão de quem corre (chaves, CODEX_HOME, etc.) passa. */
function ambiente(extra = {}) {
  const raiz = process.env.SystemRoot ?? "C:\\Windows";
  const herdadas = [
    "SystemRoot",
    "SystemDrive",
    "windir",
    "ComSpec",
    "PATHEXT",
    "NUMBER_OF_PROCESSORS",
    "PROCESSOR_ARCHITECTURE",
    "ProgramData",
    "ProgramFiles",
    "USERNAME",
    "COMPUTERNAME",
    "OS",
  ];
  return {
    ...Object.fromEntries(herdadas.filter((n) => process.env[n]).map((n) => [n, process.env[n]])),
    PATH: [NodePath.join(raiz, "System32"), raiz].join(";"),
    USERPROFILE: P.perfil,
    HOME: P.perfil,
    HOMEDRIVE: NodePath.parse(P.perfil).root.slice(0, 2),
    HOMEPATH: P.perfil.slice(2),
    APPDATA: P.roaming,
    LOCALAPPDATA: P.local,
    TEMP: P.tmp,
    TMP: P.tmp,
    T3CODE_HOME: P.casa,
    T3CODE_TELEMETRY_ENABLED: "0",
    DO_NOT_TRACK: "1",
    // Outro identificador: os avisos e o ícone na barra não se juntam aos da app instalada.
    T3CODE_DESKTOP_APP_USER_MODEL_ID: "app.joca-os.studio.ensaio",
    ...extra,
  };
}

function exeDaApp(raiz = P.app) {
  const exe = NodePath.join(raiz, "Joca Studio.exe");
  if (!NodeFS.existsSync(exe)) falhar(`não há app em ${raiz}; corre primeiro «preparar».`);
  return exe;
}

function extrair(instalador, destino) {
  const seteZip =
    opcoes["7z"] ??
    NodePath.join(process.env.ProgramFiles ?? "C:\\Program Files", "7-Zip", "7z.exe");
  if (!NodeFS.existsSync(seteZip)) falhar("não encontro o 7z.exe; passa --7z <caminho>.");
  const corre = (args) => NodeChildProcess.execFileSync(seteZip, args, { stdio: "ignore" });
  const interior = NodePath.join(P.tmp, "nsis");
  corre(["e", instalador, `-o${interior}`, "$PLUGINSDIR\\app-64.7z", "-y"]);
  corre(["x", NodePath.join(interior, "app-64.7z"), `-o${destino}`, "-y"]);
  NodeFS.rmSync(interior, { recursive: true, force: true });
}

const sha256 = (ficheiro) =>
  NodeCrypto.createHash("sha256").update(NodeFS.readFileSync(ficheiro)).digest("hex");

/** Contagens do que a pessoa não pode perder. Lê sempre com o servidor parado. */
function contar(dados = P.dados) {
  const resultado = { tabelas: {}, ficheiros: {} };
  const base = NodePath.join(dados, "statev2.sqlite");
  if (NodeFS.existsSync(base)) {
    const db = new NodeSqlite.DatabaseSync(base, { readOnly: true });
    try {
      const tabelas = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all();
      for (const { name } of tabelas) {
        const { n } = db.prepare(`SELECT COUNT(*) AS n FROM "${name}"`).get();
        if (n > 0) resultado.tabelas[name] = n;
      }
      resultado.integridade = db.prepare("PRAGMA integrity_check").get().integrity_check;
    } finally {
      db.close();
    }
  }
  for (const nome of ["settings.json", "desktop-settings.json", "client-settings.json"]) {
    const ficheiro = NodePath.join(dados, nome);
    if (NodeFS.existsSync(ficheiro)) resultado.ficheiros[nome] = sha256(ficheiro).slice(0, 16);
  }
  const memoria = NodePath.join(P.perfil, "memoria-exemplo");
  if (NodeFS.existsSync(memoria)) {
    for (const nome of NodeFS.readdirSync(memoria)) {
      resultado.ficheiros[`memoria/${nome}`] = sha256(NodePath.join(memoria, nome)).slice(0, 16);
    }
  }
  return resultado;
}

/** Linhas que mudam só por a app arrancar (sessões, registos): não são perda de dados. */
const AS_QUE_INTERESSAM =
  /project|thread|message|run|turn|scheduled|task|assistant|memory|routine/i;

function comparar(antes, depois) {
  const diferencas = [];
  for (const [tabela, n] of Object.entries(antes.tabelas)) {
    const agora = depois.tabelas[tabela] ?? 0;
    if (AS_QUE_INTERESSAM.test(tabela) && agora < n) diferencas.push(`${tabela}: ${n} → ${agora}`);
  }
  for (const [nome, soma] of Object.entries(antes.ficheiros)) {
    if (nome.startsWith("memoria/") && depois.ficheiros[nome] !== soma)
      diferencas.push(`${nome}: mudou`);
  }
  return diferencas;
}

const guardar = (nome, valor) =>
  NodeFS.writeFileSync(NodePath.join(P.registo, nome), `${JSON.stringify(valor, null, 2)}\n`);

function exigirMemoria() {
  const livre = NodeOS.freemem() / 2 ** 30;
  if (livre < MEMORIA_MINIMA_GB) {
    falhar(`só há ${livre.toFixed(1)} GB de memória livre; preciso de ${MEMORIA_MINIMA_GB}.`);
  }
}

/** Mata só a árvore de um processo que este guião arrancou. */
function matarArvore(filho) {
  if (filho.exitCode !== null || filho.signalCode !== null) return;
  NodeChildProcess.spawnSync("taskkill", ["/PID", String(filho.pid), "/T", "/F"], {
    stdio: "ignore",
  });
}

function arrancar(exe, args, env, nomeDoRegisto) {
  const saida = NodeFS.openSync(NodePath.join(P.registo, nomeDoRegisto), "a");
  const filho = NodeChildProcess.spawn(exe, args, {
    env,
    cwd: P.perfil,
    stdio: ["ignore", saida, saida],
    windowsHide: true,
  });
  NodeFS.closeSync(saida);
  return filho;
}

/** O servidor publicado, sem janela: o Electron da app a fazer de Node. */
async function comServidor(raiz, fn) {
  exigirMemoria();
  const exe = exeDaApp(raiz);
  const bin = NodePath.join(raiz, "resources", "server.asar", "apps", "server", "dist", "bin.mjs");
  const porta = await portaLivre();
  const env = ambiente({ ELECTRON_RUN_AS_NODE: "1" });
  const url = `http://127.0.0.1:${porta}`;
  const servidor = arrancar(
    exe,
    [bin, "serve", "--base-dir", P.casa, "--port", String(porta), "--host", "127.0.0.1"],
    env,
    "servidor.log",
  );
  const cli = (...args) =>
    NodeChildProcess.execFileSync(exe, [bin, ...args, "--base-dir", P.casa], {
      env,
      cwd: P.perfil,
      encoding: "utf8",
      timeout: 120_000,
      windowsHide: true,
    }).trim();
  try {
    await ateQue("o servidor", async () => {
      if (servidor.exitCode !== null) throw new Error("o servidor saiu; vê registo/servidor.log");
      return (await fetch(`${url}/.well-known/t3/environment`)).ok;
    });
    return await fn({ cli, url });
  } finally {
    matarArvore(servidor);
    await ateQue("o servidor a fechar", () => servidor.exitCode !== null || servidor.signalCode);
    await espera(1_000);
  }
}

/** Um pedido ao protocolo da app (Effect RPC em JSON sobre WebSocket). */
async function pedido(url, portador, tag, payload) {
  const resposta = await fetch(`${url}/api/auth/websocket-ticket`, {
    method: "POST",
    headers: { authorization: `Bearer ${portador}` },
  });
  if (!resposta.ok) throw new Error(`websocket-ticket respondeu ${resposta.status}`);
  const { ticket } = await resposta.json();
  const ws = new WebSocket(
    `${url.replace("http", "ws")}/ws?wsTicket=${ticket}&orchestrationProtocol=2`,
  );
  try {
    return await new Promise((resolver, rejeitar) => {
      const prazo = setTimeout(() => rejeitar(new Error(`${tag}: sem resposta`)), 30_000);
      ws.onerror = () => rejeitar(new Error(`${tag}: ligação falhou`));
      ws.onopen = () =>
        ws.send(JSON.stringify({ _tag: "Request", id: "1", tag, payload, headers: [] }));
      ws.onmessage = ({ data }) => {
        for (const m of [JSON.parse(data)].flat()) {
          if (m._tag !== "Exit" || String(m.requestId) !== "1") continue;
          clearTimeout(prazo);
          if (m.exit._tag === "Success") resolver(m.exit.value);
          else rejeitar(new Error(`${tag}: ${JSON.stringify(m.exit).slice(0, 600)}`));
        }
      };
    });
  } finally {
    ws.close();
  }
}

async function preparar() {
  if (!opcoes.instalador) falhar("falta --instalador <Joca-Studio-1.0.30-win-x64.exe>.");
  if (NodeFS.existsSync(P.perfil)) falhar("a pasta já foi usada; escolhe outra.");
  for (const dir of [P.tmp, P.registo, P.feed, P.roaming, P.local, P.dados]) {
    NodeFS.mkdirSync(dir, { recursive: true });
  }
  extrair(NodePath.resolve(opcoes.instalador), P.app);

  // Sem estes dois ficheiros, o primeiro arranque acrescenta a pasta do ensaio ao PATH
  // VERDADEIRO do utilizador (registo do Windows, que o perfil a fingir não isola).
  NodeFS.writeFileSync(NodePath.join(P.dados, "desktop-settings.json"), "{}\n");
  NodeFS.writeFileSync(NodePath.join(P.dados, "cli-command-first-launch"), "");

  // Nenhum agente verdadeiro: todos desligados, e o Claude aponta para um programa que não existe.
  const desligados = ["codex", "cursor", "grok", "opencode", "antigravity", "kiro", "pi", "muse"];
  NodeFS.writeFileSync(
    NodePath.join(P.dados, "settings.json"),
    `${JSON.stringify(
      {
        enableProviderUpdateChecks: false,
        peerAutoLinkEnabled: false,
        providerInstances: {
          ...Object.fromEntries(desligados.map((id) => [id, { driver: id, enabled: false }])),
          claudeAgent: {
            driver: "claudeAgent",
            enabled: true,
            config: { binaryPath: NodePath.join(pasta, "nao-existe", "claude.exe") },
          },
        },
      },
      null,
      2,
    )}\n`,
  );

  const csc = NodePath.join(
    process.env.SystemRoot ?? "C:\\Windows",
    "Microsoft.NET",
    "Framework64",
    "v4.0.30319",
    "csc.exe",
  );
  NodeChildProcess.execFileSync(
    csc,
    [
      "/nologo",
      "/target:winexe",
      `/out:${NodePath.join(P.feed, NOME_FALSO)}`,
      NodePath.join(AQUI, "instalador-falso.cs"),
    ],
    { stdio: "inherit" },
  );
  console.log(`Pronto: app extraída e instalador falso em ${pasta}.`);
}

async function dados() {
  const memoria = NodePath.join(P.perfil, "memoria-exemplo");
  NodeFS.mkdirSync(memoria, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(memoria, "cliente-exemplo.md"),
    "# Cliente Exemplo\nPrefere azul.\n",
  );

  const projetos = ["loja-exemplo", "site-exemplo"].map((nome) => {
    const dir = NodePath.join(P.projetos, nome);
    NodeFS.mkdirSync(dir, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(dir, "LEIA-ME.md"), `# ${nome}\n`);
    return dir;
  });

  await comServidor(P.app, async ({ cli, url }) => {
    for (const dir of projetos) cli("project", "add", dir);
    const modelo = ["--provider", "claudeAgent", "--model", "claude-sonnet-5-6"];
    const chats = [
      [projetos[0], "Preparar a página de contactos"],
      [projetos[0], "Rever os preços"],
      [projetos[1], "Escrever o texto da página inicial"],
    ];
    for (const [dir, texto] of chats) cli("thread", "start", dir, texto, ...modelo);

    const portador = cli(
      "auth",
      "session",
      "issue",
      "--token-only",
      "--scope",
      "orchestration:read",
      "--scope",
      "orchestration:operate",
    );
    const lista = await (
      await fetch(`${url}/api/projects`, { headers: { authorization: `Bearer ${portador}` } })
    ).json();
    const projectId = lista.projects[0].id;
    for (const titulo of ["Resumo de sexta", "Cópia mensal"]) {
      await pedido(url, portador, "scheduledTasks.upsert", {
        title: titulo,
        prompt: "Exemplo: nada a fazer.",
        enabled: false,
        schedule: { type: "interval", everyMs: 3_600_000 },
        projectId,
        workspaceStrategy: { type: "root" },
        modelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-5-6" },
        runtimeMode: "approval-required",
        interactionMode: "default",
      });
    }
  });

  const contagens = contar();
  guardar("contagens-antes.json", contagens);
  console.log(JSON.stringify(contagens, null, 2));
}

/** O servidor de versões a fingir: latest.yml e o instalador falso, com falhas à escolha. */
async function servirVersoes(falha) {
  const conteudo = NodeFS.readFileSync(NodePath.join(P.feed, NOME_FALSO));
  const sha512 = NodeCrypto.createHash("sha512").update(conteudo).digest("base64");
  const latest = [
    `version: ${VERSAO_A_FINGIR}`,
    "files:",
    `  - url: ${NOME_FALSO}`,
    `    sha512: ${sha512}`,
    `    size: ${conteudo.length}`,
    `path: ${NOME_FALSO}`,
    `sha512: ${sha512}`,
    `releaseDate: '${new Date().toISOString()}'`,
    "",
  ].join("\n");
  const pedidos = [];
  const servidor = NodeHttp.createServer((pedidoHttp, resposta) => {
    const nome = decodeURIComponent(new URL(pedidoHttp.url, "http://x").pathname.slice(1));
    pedidos.push(nome);
    if (nome === "latest.yml") return resposta.end(latest);
    if (nome !== NOME_FALSO) return resposta.writeHead(404).end();
    if (falha === "corte") {
      resposta.writeHead(200, { "content-length": conteudo.length });
      resposta.write(conteudo.subarray(0, 100), () => resposta.destroy());
      return;
    }
    if (falha === "descarga") {
      const estragado = Buffer.from(conteudo);
      estragado[estragado.length - 1] ^= 0xff;
      return resposta.end(estragado);
    }
    resposta.writeHead(200, { "content-length": conteudo.length }).end(conteudo);
  });
  const porta = await portaLivre();
  await new Promise((resolver) => servidor.listen(porta, "127.0.0.1", resolver));
  return { porta, sha512, pedidos, fechar: () => servidor.close() };
}

/** Fala com a janela pela porta de depuração: não mexe no rato nem no teclado. */
async function ligarAJanela(porta) {
  const pagina = await ateQue("a janela da app", async () => {
    const lista = await (await fetch(`http://127.0.0.1:${porta}/json/list`)).json();
    return lista.find((alvo) => alvo.type === "page" && alvo.url.startsWith("t3code://app"));
  });
  const ws = new WebSocket(pagina.webSocketDebuggerUrl);
  await new Promise((resolver, rejeitar) => {
    ws.onopen = resolver;
    ws.onerror = () => rejeitar(new Error("sem ligação à janela"));
  });
  const espera_ = new Map();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    espera_.get(m.id)?.(m);
    espera_.delete(m.id);
  };
  let id = 0;
  const avaliar = (expression) =>
    new Promise((resolver, rejeitar) => {
      id += 1;
      const prazo = setTimeout(() => rejeitar(new Error("a janela não respondeu")), 30_000);
      espera_.set(id, (m) => {
        clearTimeout(prazo);
        if (m.error || m.result?.exceptionDetails)
          rejeitar(new Error(JSON.stringify(m.error ?? m.result.exceptionDetails).slice(0, 400)));
        else resolver(m.result.result.value);
      });
      ws.send(
        JSON.stringify({
          id,
          method: "Runtime.evaluate",
          params: { expression, awaitPromise: true, returnByValue: true },
        }),
      );
    });
  return { avaliar, fechar: () => ws.close() };
}

const minimizar = (pid) =>
  NodeChildProcess.spawnSync(
    "powershell.exe",
    [
      "-NoProfile",
      "-Command",
      `$p = Get-Process -Id ${Number(pid)}; if ($p.MainWindowHandle -ne 0) { (Add-Type -Name J -Namespace E -PassThru -MemberDefinition '[DllImport("user32.dll")] public static extern bool ShowWindow(System.IntPtr h, int c);')::ShowWindow($p.MainWindowHandle, 7) }`,
    ],
    { stdio: "ignore", windowsHide: true },
  );

// A app regista-se como dona dos links t3code:// em CADA arranque (o @clerk/electron chama
// setAsDefaultProtocolClient), e isso é o registo verdadeiro. Guarda-se antes e repõe-se depois.
const CHAVE_LINKS = "HKCU\\Software\\Classes\\t3code";
const reg = (...args) =>
  NodeChildProcess.spawnSync("reg.exe", args, { encoding: "utf8", windowsHide: true });
const lerLinks = () => {
  const r = reg("query", `${CHAVE_LINKS}\\shell\\open\\command`, "/ve");
  return r.status === 0 ? r.stdout.trim() : "";
};
const COPIA_LINKS = () => NodePath.join(P.registo, "links-t3code.reg");

function guardarLinks() {
  if (lerLinks().toLowerCase().includes(pasta.toLowerCase())) {
    falhar("os links t3code:// já apontam para o ensaio; corre «repor-links» primeiro.");
  }
  NodeFS.rmSync(COPIA_LINKS(), { force: true });
  if (reg("query", CHAVE_LINKS).status !== 0) return;
  if (reg("export", CHAVE_LINKS, COPIA_LINKS(), "/y").status !== 0) {
    falhar("não consegui guardar os links t3code://.");
  }
}

function reporLinks() {
  if (NodeFS.existsSync(COPIA_LINKS())) reg("import", COPIA_LINKS());
  else if (lerLinks().toLowerCase().includes(pasta.toLowerCase())) reg("delete", CHAVE_LINKS, "/f");
}

async function abrirApp(portaDoFeed) {
  exigirMemoria();
  const depuracao = await portaLivre();
  const app = arrancar(
    exeDaApp(),
    [
      `--remote-debugging-port=${depuracao}`,
      // Cinto de segurança: a janela só resolve o próprio PC, nunca o GitHub verdadeiro.
      "--host-resolver-rules=MAP * 0.0.0.0, EXCLUDE localhost, EXCLUDE 127.0.0.1",
    ],
    ambiente({
      T3CODE_PORT: String(await portaLivre()),
      T3CODE_DESKTOP_MOCK_UPDATES: "true",
      T3CODE_DESKTOP_MOCK_UPDATE_SERVER_PORT: String(portaDoFeed),
      JOCA_ENSAIO_REGISTO: NodePath.join(P.registo, "instalador-falso.log"),
    }),
    "app.log",
  );
  try {
    const janela = await ligarAJanela(depuracao);
    minimizar(app.pid);
    // O perfil do Chromium tem de ter nascido na pasta do ensaio, nunca no verdadeiro.
    if (!NodeFS.existsSync(NodePath.join(P.roaming, "t3code-v2", "Local State"))) {
      await ateQue(
        "o perfil da app dentro do ensaio",
        () => NodeFS.existsSync(NodePath.join(P.roaming, "t3code-v2")),
        20_000,
      );
    }
    return { app, janela };
  } catch (erro) {
    matarArvore(app);
    throw erro;
  }
}

const registoDeInstalacao = () => NodePath.join(P.casa, "runtime", "desktop-update-install.json");

async function atualizar() {
  const falha = opcoes.falha ?? "nenhuma";
  if (!["nenhuma", "descarga", "corte", "copia"].includes(falha)) falhar("--falha desconhecida.");
  const antes = contar();
  // Uma cópia que não se consegue escrever: um ficheiro onde devia estar a pasta das cópias.
  if (falha === "copia") {
    if (NodeFS.existsSync(P.copias)) NodeFS.renameSync(P.copias, `${P.copias}-guardadas`);
    NodeFS.writeFileSync(P.copias, "ocupado\n");
  }
  NodeFS.rmSync(NodePath.join(P.local, "t3code-updater"), { recursive: true, force: true });
  // Cada ensaio começa sem a instalação por acabar do anterior.
  NodeFS.rmSync(registoDeInstalacao(), { force: true });
  const registoDoInstalador = NodePath.join(P.registo, "instalador-falso.log");
  NodeFS.rmSync(registoDoInstalador, { force: true });

  guardarLinks();
  const linksAntes = lerLinks();
  const feed = await servirVersoes(falha);
  const relatorio = { falha, passos: [] };
  const anotar = (passo, valor) => {
    relatorio.passos.push({ passo, ...valor });
    console.log(passo, JSON.stringify(valor));
  };
  let app;
  try {
    let janela;
    ({ app, janela } = await abrirApp(feed.porta));
    const estado = () => janela.avaliar("window.desktopBridge.getUpdateState()");
    const ate = (descricao, condicao) =>
      ateQue(descricao, async () => {
        const e = await estado();
        return condicao(e) ? e : null;
      });
    const resumo = (e) => ({
      estado: e.status,
      instalada: e.currentVersion,
      disponivel: e.availableVersion,
      descarregada: e.downloadedVersion,
      mensagem: e.message,
    });

    await ate("o atualizador ligado", (e) => e.status !== "disabled");
    await janela.avaliar("window.desktopBridge.checkForUpdate()");
    const visto = await ate("a versão nova", (e) => e.availableVersion === VERSAO_A_FINGIR);
    anotar("procurar", resumo(visto));

    // A interface também pode começar a descarga sozinha, e a app recusa um pedido enquanto
    // procura: pede-se só quando está parada. Se não acabar nem falhar, anota-se como ficou.
    const descarga = await ateQue("o fim da descarga", async () => {
      const e = await estado();
      if (e.status === "downloaded" || (e.status !== "downloading" && e.message !== null)) return e;
      if (e.status === "available") await janela.avaliar("window.desktopBridge.downloadUpdate()");
      return null;
    }).catch(() => estado());
    anotar("descarregar", resumo(descarga));

    if (descarga.status === "downloaded") {
      // Só se instala se o que está descarregado for, byte a byte, o nosso instalador falso.
      const pendente = NodePath.join(P.local, "t3code-updater", "pending");
      const exe = NodeFS.readdirSync(pendente).find((nome) => nome.endsWith(".exe"));
      const soma =
        exe &&
        NodeCrypto.createHash("sha512")
          .update(NodeFS.readFileSync(NodePath.join(pendente, exe)))
          .digest("base64");
      if (soma !== feed.sha512) throw new Error("o descarregado não é o instalador falso: parei.");
      await janela.avaliar(
        `void window.desktopBridge.installUpdate(${JSON.stringify(VERSAO_A_FINGIR)})`,
      );
      if (falha === "copia") {
        const depoisDoErro = await ate("o erro da cópia", (e) => e.message !== null);
        anotar("instalar", resumo(depoisDoErro));
      } else {
        await ateQue("a app a fechar para instalar", () => app.exitCode !== null, 180_000);
        await ateQue(
          "o instalador falso",
          () => NodeFS.existsSync(registoDoInstalador),
          20_000,
        ).catch(() => null);
        anotar("instalar", {
          appFechou: app.exitCode,
          instaladorChamado: NodeFS.existsSync(registoDoInstalador)
            ? NodeFS.readFileSync(registoDoInstalador, "utf8").trim().replace(/^\S+ /, "")
            : null,
        });
        janela.fechar();
        // A app só dá a instalação por falhada passados 5 minutos (o instalador pode demorar):
        // recua-se a hora do registo para não esperar por eles.
        const registo = registoDeInstalacao();
        if (NodeFS.existsSync(registo)) {
          const r = JSON.parse(NodeFS.readFileSync(registo, "utf8"));
          NodeFS.writeFileSync(
            registo,
            JSON.stringify({ ...r, startedAt: Date.now() - 6 * 60_000 }),
          );
        }
        ({ app, janela } = await abrirApp(feed.porta));
        const reaberta = await ateQue(
          "a app reaberta a dizer que a versão não se aplicou",
          async () => {
            const e = await janela.avaliar("window.desktopBridge.getUpdateState()");
            return e.notAppliedVersion ? e : null;
          },
          120_000,
        ).catch(() => janela.avaliar("window.desktopBridge.getUpdateState()"));
        anotar("reabrir", {
          instalada: reaberta.currentVersion,
          naoSeAplicou: reaberta.notAppliedVersion ?? null,
        });
      }
    }
    janela.fechar();
  } finally {
    if (app) matarArvore(app);
    feed.fechar();
    reporLinks();
    if (falha === "copia") {
      NodeFS.rmSync(P.copias, { force: true });
      if (NodeFS.existsSync(`${P.copias}-guardadas`))
        NodeFS.renameSync(`${P.copias}-guardadas`, P.copias);
    }
    await espera(3_000);
  }

  relatorio.linksRepostos = lerLinks() === linksAntes;
  relatorio.pedidosAoServidor = feed.pedidos;
  const completas = NodeFS.existsSync(P.copias)
    ? NodeFS.readdirSync(P.copias).filter((nome) =>
        NodeFS.existsSync(NodePath.join(P.copias, nome, "copia-ok.json")),
      )
    : [];
  relatorio.copias = completas;
  const ultima = completas.sort().at(-1);
  if (ultima) {
    const copia = contar(NodePath.join(P.copias, ultima, "userdata"));
    relatorio.copiaTemTudo = comparar(antes, copia);
  }
  relatorio.dadosDepois = comparar(antes, contar());
  guardar(`atualizar-${falha}.json`, relatorio);
  console.log(JSON.stringify(relatorio, null, 2));
  if (!relatorio.linksRepostos || relatorio.dadosDepois.length || relatorio.copiaTemTudo?.length) {
    process.exitCode = 1;
  }
}

/** A app 1.1.0 verdadeira (tirada do instalador dela) sobre os mesmos dados, sem a instalar. */
async function migrar() {
  if (!opcoes.instalador) falhar("falta --instalador <Joca-Studio-1.1.0-win-x64.exe>.");
  const nova = NodePath.join(pasta, "app-nova");
  NodeFS.rmSync(nova, { recursive: true, force: true });
  extrair(NodePath.resolve(opcoes.instalador), nova);
  const antes = contar();
  await comServidor(nova, async () => {});
  const depois = contar();
  const relatorio = { antes, depois, perdido: comparar(antes, depois) };
  guardar("migrar.json", relatorio);
  console.log(JSON.stringify(relatorio, null, 2));
  if (relatorio.perdido.length) process.exitCode = 1;
}

/** Volta atrás: repõe a cópia mais recente e abre a 1.0.30 sobre ela. */
async function voltar() {
  const ultima = NodeFS.existsSync(P.copias)
    ? NodeFS.readdirSync(P.copias)
        .filter((nome) => NodeFS.existsSync(NodePath.join(P.copias, nome, "copia-ok.json")))
        .sort()
        .at(-1)
    : undefined;
  if (!ultima) falhar("não há cópia completa para repor.");
  const antes = JSON.parse(
    NodeFS.readFileSync(NodePath.join(P.registo, "contagens-antes.json"), "utf8"),
  );
  NodeFS.renameSync(P.dados, `${P.dados}.depois-${Date.now()}`);
  NodeFS.cpSync(NodePath.join(P.copias, ultima, "userdata"), P.dados, { recursive: true });
  await comServidor(P.app, async () => {});
  const depois = contar();
  const relatorio = { copia: ultima, depois, perdido: comparar(antes, depois) };
  guardar("voltar.json", relatorio);
  console.log(JSON.stringify(relatorio, null, 2));
  if (relatorio.perdido.length) process.exitCode = 1;
}

/** Para o ensaio com instalador verdadeiro (dentro do Windows Sandbox): serve uma pasta de versões. */
async function servir() {
  if (!opcoes.feed) falhar("falta --feed <pasta com latest.yml e o instalador>.");
  const feed = NodePath.resolve(opcoes.feed);
  const porta = Number(opcoes.porta ?? 3000);
  NodeHttp.createServer((pedidoHttp, resposta) => {
    const nome = NodePath.basename(
      decodeURIComponent(new URL(pedidoHttp.url, "http://x").pathname.slice(1)),
    );
    const ficheiro = NodePath.join(feed, nome);
    console.log(new Date().toISOString(), nome);
    if (!nome || !NodeFS.existsSync(ficheiro)) return resposta.writeHead(404).end();
    resposta.writeHead(200, { "content-length": NodeFS.statSync(ficheiro).size });
    NodeFS.createReadStream(ficheiro).pipe(resposta);
  }).listen(porta, "127.0.0.1", () => console.log(`A servir ${feed} em http://localhost:${porta}`));
}

const comandos = {
  servir,
  preparar,
  dados,
  atualizar,
  migrar,
  voltar,
  "repor-links": async () => {
    reporLinks();
    console.log(lerLinks());
  },
  contar: async () => console.log(JSON.stringify(contar(opcoes.dados), null, 2)),
};
if (!comandos[comando]) falhar(`comandos: ${Object.keys(comandos).join(", ")}.`);
await comandos[comando]();
