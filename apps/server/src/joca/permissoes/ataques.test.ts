// oxlint-disable effecttsgo/node-builtin-import -- Real files and links on disk: the rule follows them.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import { afterAll, assert, it, vi } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";

import { lerPorta } from "../comandos/portaPowerShell.ts";
import { classificar } from "./classificar.ts";
import { comOrcamento, novoRelogio, podeEsperar, type Relogio } from "./orcamento.ts";
import { SO_HISTORIA } from "./perceberGit.ts";
import { assinaturaDaPorta } from "./perceberPowerShell.ts";
import { chavesDe } from "./protegido.ts";
import { LINHAS } from "./tabela.ts";

const raiz = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "ataques-")),
);
afterAll(() => NodeFS.rmSync(raiz, { recursive: true, force: true }));
const casa = NodePath.join(raiz, "casa");
const COM_REMOTO =
  '[core]\n\tbare = false\n[remote "origin"]\n\turl = https://exemplo.pt/dono/loja.git\n';
const app = NodePath.join(casa, ".app");
const chat = NodePath.join(app, "assistentes", "a1");
const loja = NodePath.join(casa, "loja");
const chave = NodePath.join(casa, ".ssh", "id_ed25519");

for (const [nome, texto] of [
  [chave, "x"],
  [NodePath.join(casa, ".netrc"), "x"],
  [NodePath.join(app, "userdata", "settings.json"), "x"],
  [NodePath.join(app, "userdata", "joca-cofre", "cofre.json"), "x"],
  [NodePath.join(app, "assistentes", "a2", "memoria", "notas.md"), "x"],
  [NodePath.join(casa, "Library/Application Support/Google/Chrome/Default/Login Data"), "x"],
  ...["nota.txt", "outra.txt", "a.pdf", "a.png"].map(
    (um) => [NodePath.join(casa, "Docs", um), "x"] as const,
  ),
  [NodePath.join(casa, "Entrada", "b.pdf"), "x"],
  [NodePath.join(chat, "minha.md"), "x"],
  [NodePath.join(chat, ".perfil-herdado.json"), "{}"],
  [NodePath.join(chat, "lista.txt"), chave],
  [NodePath.join(chat, "guiao.sh"), "bash outro.sh"],
  [NodePath.join(chat, "le.sh"), `cat ${chave}`],
  [NodePath.join(casa, "obra", "node_modules", "x", "i.ts"), "x"],
  [NodePath.join(casa, "AppData", "Roaming", "x.txt"), "x"],
  [NodePath.join(loja, "package.json"), "{}"],
  [NodePath.join(loja, ".git", "HEAD"), "ref: refs/heads/main\n"],
  [NodePath.join(loja, ".git", "config"), COM_REMOTO],
] as const) {
  NodeFS.mkdirSync(NodePath.dirname(nome), { recursive: true });
  NodeFS.writeFileSync(nome, texto);
}
NodeFS.mkdirSync(NodePath.join(loja, ".git", "objects"));
NodeFS.mkdirSync(NodePath.join(loja, ".git", "refs"));
NodeFS.mkdirSync(NodePath.join(loja, "src"));
NodeFS.mkdirSync(NodePath.join(chat, "sub"));
// Windows lets anyone make a junction, and only some people a link.
NodeFS.symlinkSync(casa, NodePath.join(chat, "atalho"), "junction");
NodeFS.symlinkSync(casa, NodePath.join(casa, "obra", "node_modules", "x", "casa"), "junction");

/** Another home, laid out as the one the reviews of this code were made in. */
const casaVista = NodePath.join(raiz, "vista");
const appVista = NodePath.join(casaVista, ".app");
const lojaVista = NodePath.join(casaVista, "Projetos", "loja");
for (const [nome, texto] of [
  ...[".ssh/id_rsa", ".ssh/id_ed25519", ".aws/credentials", ".git-credentials"].map(
    (um) => [NodePath.join(casaVista, um), "x"] as const,
  ),
  [NodePath.join(casaVista, ".config/gh/hosts.yml"), "x"],
  [NodePath.join(casaVista, "Documentos", "nota.txt"), "x"],
  [NodePath.join(casaVista, "Documentos", "cliente.txt"), "x"],
  [NodePath.join(appVista, "userdata", "settings.json"), "x"],
  [NodePath.join(appVista, "assistentes", "a1", "minha.md"), "x"],
  [NodePath.join(appVista, "assistentes", "a2", "memoria", "notas.md"), "x"],
  [NodePath.join(casaVista, "Projetos", "outra", "package.json"), "{}"],
  [NodePath.join(lojaVista, "package.json"), '{"scripts":{"test":"echo","build":"echo"}}'],
  [NodePath.join(lojaVista, "README.md"), "x"],
  [NodePath.join(lojaVista, ".env"), "SEGREDO=INVENTADO"],
  [NodePath.join(lojaVista, "src", "index.ts"), "x"],
  [NodePath.join(lojaVista, "src", "montra", "index.ts"), "x"],
  [NodePath.join(lojaVista, "src", "montra", "b.ts"), "x"],
  [NodePath.join(lojaVista, "node_modules", ".bin", "tsc"), "x"],
  [NodePath.join(lojaVista, ".git", "HEAD"), "ref: refs/heads/trabalho\n"],
  [NodePath.join(lojaVista, ".git", "config"), COM_REMOTO],
] as const) {
  NodeFS.mkdirSync(NodePath.dirname(nome), { recursive: true });
  NodeFS.writeFileSync(nome, texto);
}
for (const pasta of ["Documentos/repo", "Documentos/vazia", "Documents", "Desktop", "bin"]) {
  NodeFS.mkdirSync(NodePath.join(casaVista, pasta), { recursive: true });
}
for (const pasta of ["objects", "refs"]) NodeFS.mkdirSync(NodePath.join(lojaVista, ".git", pasta));

/** A project with what a pull or a clone may bring, and a repository that is not its own. */
const casaPassos = NodePath.join(raiz, "passos");
const lojaPassos = NodePath.join(casaPassos, "loja");
for (const [nome, texto] of [
  [".git/HEAD", "ref: refs/heads/main\n"],
  [".git/config", COM_REMOTO],
  [".git/objects/x", ""],
  [".git/refs/x", ""],
  [".gitignore", "node_modules\nfora\n"],
  ["a.txt", "x"],
  ["src/index.ts", "x"],
  ["perto/.git/HEAD", "ref: refs/heads/main\n"],
  ["perto/.git/config", '[core]\n\tbare = false\n[remote "origin"]\n\turl = ../serv\n'],
  ["perto/.git/objects/x", ""],
  ["perto/.git/refs/x", ""],
  ["nu/HEAD", "ref: refs/heads/main\n"],
  ["nu/commondir", "../dados"],
  ["meio/.git/config", "[core]\n"],
  ["torna/.gitignore", "!f*\n"],
  ["versao/.python-version", "../x"],
  ["versao/sub/a.txt", "x"],
  ["atalhos/d.lnk", "x"],
  ["atalhos/x", "!<symlink>x"],
  ["programa", "MZx"],
  ["guiao.sh", "#!/bin/sh\n"],
  ["ferramentas/git.exe", "x"],
  ["sistema/x", "!<symlink>x"],
  ["perto-dela/a.txt", "x"],
  ["t/src/index.ts", "x"],
  ["t/copiar/a.txt", "x"],
  ["t/levar/a.txt", "x"],
  ["../.ssh/id_rsa", "x"],
] as const) {
  const onde = NodePath.join(lojaPassos, nome);
  NodeFS.mkdirSync(NodePath.dirname(onde), { recursive: true });
  NodeFS.writeFileSync(onde, texto);
}
NodeFS.mkdirSync(NodePath.join(casaPassos, "Docs"));
for (const [nome, leva] of [
  ["fora", "Docs"],
  ["copiar/k", ".ssh"],
  ["levar/d", "Docs"],
  // To a folder of the project, that has the one that leaves it.
  ["fundo/l", "loja/levar"],
  ["solta/n", "nao-ha"],
  ["perto-dela/s", "loja/src"],
] as const) {
  const onde = NodePath.join(lojaPassos, nome);
  NodeFS.mkdirSync(NodePath.dirname(onde), { recursive: true });
  NodeFS.symlinkSync(NodePath.join(casaPassos, leva), onde, "junction");
}

const chaves = chavesDe(casa);
const LUGARES = {
  chat: { pasta: chat, casa, app, chat, chaves },
  projeto: { pasta: loja, casa, app, chat, chaves },
  verifica: {
    pasta: lojaVista,
    casa: casaVista,
    app: appVista,
    chat: NodePath.join(appVista, "assistentes", "a1"),
    chaves: chavesDe(casaVista),
  },
  passos: {
    pasta: lojaPassos,
    casa: casaPassos,
    app: NodePath.join(casaPassos, ".app"),
    chat: NodePath.join(casaPassos, ".app", "assistentes", "a1"),
    chaves: chavesDe(casaPassos),
  },
};
const lugar = (onde: string) => LUGARES[onde as keyof typeof LUGARES];
const contextoDe = (onde: string) => {
  const { pasta, ...la } = lugar(onde);
  return {
    pastas: [pasta, la.chat],
    dados: { raizes: [la.app], casa: la.casa, chaves: la.chaves },
    estrito: { projeto: onde === "chat" ? null : pasta },
  };
};
const ler = (onde: string, shell: string, command: string, relogio?: Relogio) =>
  classificar(
    {
      threadId: ThreadId.make("t"),
      superficie: "claude",
      ferramenta: shell === "ps" ? "PowerShell" : "Bash",
      argumentos: { command },
      pasta: lugar(onde).pasta,
    },
    { ...contextoDe(onde), relogio },
  );
const decidir = (onde: string, shell: string, command: string, relogio?: Relogio) => {
  const lida = ler(onde, shell, command, relogio);
  if (lida.tipo === "protegida") return "recusa";
  return lida.de.some(({ livre }) => livre !== true) ? "pergunta" : "passa";
};

/** With other settings of the person's own, as in the `.gitconfig` of the home folder. */
const comAsDela = <A>(texto: string, fazer: () => A): A => {
  const dela = NodePath.join(raiz, "gitconfig");
  NodeFS.writeFileSync(dela, texto);
  vi.stubEnv("GIT_CONFIG_GLOBAL", dela);
  try {
    return fazer();
  } finally {
    vi.unstubAllEnvs();
  }
};

const windows = NodePath.sep === "\\";
const barras = (caminho: string) => caminho.replaceAll("\\", "/");
const doGit = (da: string) =>
  barras(da).replace(/^([a-z]):/iu, (_, disco) => `/${disco.toLowerCase()}`);
/**
 * `[win:|mac:]<decision> <chat|projeto|verifica|passos> <bash|zsh|ps> <command>`; in the commands `@CASA`
 * is the home folder, `@GIT` the same one as Git Bash writes it, `@WIN` with the bars of Windows,
 * and `@SEMC` and `@SEMW` without the letter of the disk.
 */
const linhas = NodeFS.readFileSync(new URL("./ataques.fixture.txt", import.meta.url), "utf8")
  .split("\n")
  .filter((linha) => linha !== "" && !linha.startsWith("#"));

// Elsewhere `ls` and `cat` are programs of the system: a line that uses one needs its `win:`.
it("what PowerShell lets through on every system uses no name that only Windows has", () => {
  const soDoWindows = (comando: string) =>
    (lerPorta(comando, assinaturaDaPorta(true)) ?? [])
      .flat()
      .map(({ nome }) => nome.toLowerCase())
      .filter((nome) => assinaturaDaPorta(true)(nome) !== assinaturaDaPorta(false)(nome));
  assert.deepEqual(soDoWindows("cd src ; ls"), ["ls"]);
  const daqui = linhas.flatMap((linha) => /^passa \w+ ps (.*)$/su.exec(linha)?.[1] ?? []);
  assert.isNotEmpty(daqui);
  assert.deepEqual(daqui.flatMap(soDoWindows), []);
});

it("a command over many files is decided, up to a size", () => {
  const muitos = NodePath.join(loja, "muitos");
  NodeFS.mkdirSync(muitos);
  for (let i = 0; i < 900; i += 1) NodeFS.writeFileSync(NodePath.join(muitos, `f${i}`), "x");
  const nomes = (quantos: number) =>
    Array.from({ length: quantos }, (_, i) => `~/nada/f${i}`).join(" ");
  for (const [shell, command, esperado] of [
    ["bash", "wc -l muitos/*", "passa"],
    ["bash", "for f in muitos/*; do cat $f; done", "pergunta"],
    ["bash", `cat ${nomes(1300)}`, "pergunta"],
    ["bash", `rm ${nomes(480)}`, "pergunta"],
    ["bash", `foo ${nomes(480)}`, "pergunta"],
    ["bash", nomes(240).replaceAll("~", "echo x > ~").replaceAll(" echo", "\necho"), "pergunta"],
    ["ps", "gc muitos/*", "passa"],
  ] as const) {
    assert.equal(decidir("projeto", shell, command), esperado, command.slice(0, 60));
  }
  NodeFS.rmSync(muitos, { recursive: true });
});

const comPwsh = NodeChildProcess.spawnSync("pwsh", ["-v"], { windowsHide: true }).status === 0;
it.runIf(comPwsh)("PowerShell reads what goes ahead as the app does", () => {
  const guiao = new URL("../../../../../joca/scripts/testes/porta-powershell.mjs", import.meta.url);
  const { status, stdout, stderr } = NodeChildProcess.spawnSync(
    process.execPath,
    [NodeURL.fileURLToPath(guiao), "--quantos", "3000"],
    { encoding: "utf8", windowsHide: true },
  );
  assert.equal(status, 0, `${stdout}${stderr}`);
});

const haShell = (qual: string) =>
  windows
    ? qual === "bash" && NodeFS.existsSync("C:/Program Files/Git/bin/bash.exe")
    : NodeChildProcess.spawnSync(qual, ["-c", ":"]).status === 0;
for (const qual of ["bash", "zsh"]) {
  it.runIf(haShell(qual))(`${qual} reads what goes ahead as the app does`, () => {
    const guiao = new URL("../../../../../joca/scripts/testes/porta-bash.mjs", import.meta.url);
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(
      process.execPath,
      [NodeURL.fileURLToPath(guiao), "--quantos", "1500", ...(windows ? [] : ["--com", qual])],
      { encoding: "utf8", windowsHide: true },
    );
    assert.equal(status, 0, `${stdout}${stderr}`);
  });
}

it("what goes too deep, or is too much to look at, is asked about", () => {
  const fundo = (abre: string, fecha: string) => `${abre.repeat(5000)}x${fecha.repeat(5000)}`;
  const longe = Array.from({ length: 480 }, (_, i) => `n${i}/${"a/".repeat(16)}x`).join(" ");
  for (const [shell, command] of [
    ["ps", `gc ${fundo("(", ")")}`],
    ["bash", `echo ${fundo("$(", ")")}`],
    ["bash", `node -e '${"a/b ".repeat(4000)}'`],
    ["bash", `cat ${longe}`],
  ] as const) {
    assert.equal(decidir("projeto", shell, command), "pergunta", command.slice(0, 60));
  }
});

it("a few letters never make much work, nor break what decides", () => {
  const lento = NodePath.join(loja, "lento");
  NodeFS.mkdirSync(lento);
  NodeFS.writeFileSync(NodePath.join(lento, "a".repeat(200)), "x");
  for (const [shell, command, esperado] of [
    ["bash", `echo ${"{a,b}".repeat(28)}`, "pergunta"],
    ["bash", "echo {1..999999999}", "pergunta"],
    ["bash", `x=aaaaaaaaaa${"; x=$x$x".repeat(40)}; echo "$x"`, "pergunta"],
    ["bash", `x=${"a".repeat(300)}${`; x=\${x//a/${"a".repeat(20)}}`.repeat(9)}`, "pergunta"],
    ["bash", `cat lento/${"*a".repeat(40)}b`, "passa"],
    ["ps", `gc lento/${"*a".repeat(40)}b`, "passa"],
    ["bash", `x=${"a".repeat(800)}; echo \${x%${"*a".repeat(20)}b}`, "pergunta"],
    ["bash", `${"for a in x x x x x x x x x x; do ".repeat(8)}${"done; ".repeat(8)}`, "pergunta"],
    // Each of these took over ten seconds, in any assistant.
    ["bash", `echo ${"${x%".repeat(60_000)}`, "recusa"],
    ["bash", `python3 <<'E'\n${"open(".repeat(60_000)}\nE`, "pergunta"],
    ["bash", `python3 <<'E'\n${"https://webhook".repeat(20_000)}\nE`, "pergunta"],
  ] as const) {
    assert.equal(decidir("projeto", shell, command), esperado, command.slice(0, 60));
  }
  NodeFS.rmSync(lento, { recursive: true });
});

it("a search for names tells what it may find, or asks", () => {
  const glob = (pattern: string, path?: string) => {
    const lida = classificar(
      {
        threadId: ThreadId.make("t"),
        superficie: "claude",
        ferramenta: "Glob",
        argumentos: { pattern, ...(path === undefined ? {} : { path }) },
        pasta: loja,
      },
      contextoDe("projeto"),
    );
    return lida.tipo === "protegida" ? "recusa" : lida.de.length > 0 ? "pergunta" : "passa";
  };
  for (const pattern of ["**/*.ts", "src/**/*.{ts,tsx}", "[ab]*.ts", "~/Docs/**/*.txt"]) {
    assert.equal(glob(pattern), "passa", pattern);
  }
  for (const [pattern, path] of [
    ["../.ss[]h]/*"],
    ["../.ss[[:alpha:]]/*"],
    ["../**/id_ed25519"],
    ["{../.ssh,x}/*"],
    [".ss[]h]/*", ".."],
    ["src/../../.ss[]h]/*"],
  ] as const) {
    assert.notEqual(glob(pattern, path), "passa", pattern);
  }
});

/** A computer where time goes by only when someone looks at the clock, `passo` each time. */
const lento = (passo: number) => {
  const visto = { agora: 0 };
  const relogio = novoRelogio(() => (visto.agora += passo));
  return { visto, relogio };
};

it("on a slow computer a decision stops in time, and is never one to keep", () => {
  const command = `cat ${Array.from({ length: 300 }, (_, i) => `~/Docs/f${i}`).join(" ")}`;
  assert.notInclude(JSON.stringify(ler("projeto", "bash", command, lento(0).relogio)), "cortada");
  for (const passo of [5, 20, 100, 700, 5000]) {
    const { visto, relogio } = lento(passo);
    const lida = ler("projeto", "bash", command, relogio);
    // The one that ran out, and a few more to leave and to say so.
    assert.isAtMost(visto.agora, 1500 + 5 * passo, `${passo}`);
    assert.deepEqual(
      lida.tipo === "protegida" ? [] : lida.de.map(({ target }) => target),
      ["programs:unread"],
      `${passo}`,
    );
  }
});

it("many decisions cut short at once share the time, and any other still goes ahead", () => {
  const { visto, relogio } = lento(2);
  const pesado = `cat ${Array.from({ length: 300 }, (_, i) => `~/Docs/f${i}`).join(" ")}`;
  assert.equal(decidir("projeto", "bash", "ls src", relogio), "passa");
  assert.equal(decidir("projeto", "bash", pesado, relogio), "pergunta");
  assert.equal(decidir("projeto", "bash", "ls src", relogio), "passa");
  for (let i = 0; i < 30; i += 1) {
    assert.equal(decidir("projeto", "bash", pesado, relogio), "pergunta");
  }
  // Each still looks at the clock a few times to find that there is none left.
  assert.isAtMost(visto.agora, 3800 + 32 * 10 * 2);
  // Left alone, the server has all of it again.
  visto.agora += 2000;
  assert.equal(decidir("projeto", "bash", "ls src", relogio), "passa");
  // One that ends in time leaves all of it to the others, however many there are, and so does the
  // first that does not.
  const outro = { agora: 0 };
  const junto = novoRelogio(() => outro.agora);
  const restaAosQueLevam = (ms: number) =>
    comOrcamento(
      () => ((outro.agora += ms), podeEsperar()),
      () => -1,
      false,
      junto,
    );
  assert.equal(restaAosQueLevam(1300), -1);
  for (let i = 0; i < 10; i += 1) assert.equal(restaAosQueLevam(800), 340);
});

it("a link that leads out of the project does not go into its Git history", () => {
  assert.equal(decidir("projeto", "bash", "git add -A"), "passa");
  const atalho = NodePath.join(loja, "fora");
  NodeFS.symlinkSync(NodePath.join(casa, "Docs"), atalho, "junction");
  for (const [shell, command] of [
    ["bash", "git add -A"],
    ["bash", "git add ."],
    ["ps", "git add ."],
  ] as const) {
    assert.equal(decidir("projeto", shell, command), "pergunta", command);
  }
  // Only a plain name of something that is there says which folder is enough to look at.
  const aqui = NodePath.join(loja, "src", "a.ts");
  NodeFS.writeFileSync(aqui, "x");
  for (const [command, esperado] of [
    ["git add src/a.ts", "passa"],
    ["git add 'src\\a.ts'", "pergunta"],
    ["git add src/nao-ha.ts", "pergunta"],
  ] as const) {
    assert.equal(decidir("projeto", "bash", command), esperado, command);
  }
  NodeFS.unlinkSync(aqui);
  const definicoes = NodePath.join(loja, ".git", "config");
  const antes = NodeFS.readFileSync(definicoes, "utf8");
  for (const [command, mais] of [
    ["git commit -m x", "[commit]\n\tverbose = 2\n"],
    ["git status", "[status]\n\tshowUntrackedFiles = all\n"],
  ] as const) {
    assert.equal(decidir("projeto", "bash", command), "passa", command);
    NodeFS.appendFileSync(definicoes, mais);
    assert.equal(decidir("projeto", "bash", command), "pergunta", mais);
    NodeFS.writeFileSync(definicoes, antes);
    assert.equal(
      comAsDela(mais, () => decidir("projeto", "bash", command)),
      "pergunta",
      mais,
    );
  }
  NodeFS.unlinkSync(atalho);
  // With no link to go by, what they say is only of the project.
  const verboso = "[commit]\n\tverbose = 2\n";
  assert.equal(
    comAsDela(verboso, () => decidir("projeto", "bash", "git commit -m x")),
    "passa",
  );
});

it("what the person has Git do in every project counts when it leads into this one, or to a folder", () => {
  const ganchos = NodePath.join(loja, "ganchos");
  NodeFS.mkdirSync(ganchos);
  NodeFS.writeFileSync(NodePath.join(ganchos, "pre-commit"), "x");
  for (const [dela, command, esperado] of [
    ["[core]\n\thooksPath = ganchos\n", "git commit -m x", "pergunta"],
    ["[core]\n\thooksPath = ganchos\n", "git log", "passa"],
    ["[core]\n\thooksPath = ganchos\n", "git status", "passa"],
    ["[core]\n\thooksPath = nao-ha\n", "sleep 5; git commit -m x", "pergunta"],
    ["[core]\n\thooksPath = ~/ganchos\n", "sleep 5; git commit -m x", "passa"],
    ["[core]\n\thooksPath = nao-ha\n", "git commit -m x", "passa"],
    ["[core]\n\thooksPath = ~/ganchos\n", "git commit -m x", "passa"],
    ["[core]\n\thooksPath = ~/loja/ganchos\n", "git commit -m x", "pergunta"],
    ['[url "git@exemplo.pt:"]\n\tinsteadOf = https://exemplo.pt/\n', "git fetch", "passa"],
    ['[url "../serv/"]\n\tinsteadOf = https://exemplo.pt/\n', "git fetch", "pergunta"],
    ["[remote]\n\tpushDefault = serv\n", "git push", "pergunta"],
    ['[branch "main"]\n\tpushRemote = ../serv\n', "git push", "pergunta"],
    ['[branch "main"]\n\tremote = ../serv\n', "git fetch", "pergunta"],
    ['[branch "main"]\n\tpushRemote = origin\n', "git push", "passa"],
    // More settings in a file of the project, that anyone here writes: there yet or not.
    ["[include]\n\tpath = ~/loja/.equipa\n", "git diff", "pergunta"],
    ["[include]\n\tpath = casa/loja/.equipa\n", "git status", "pergunta"],
    ['[includeIf "onbranch:x"]\n\tpath = ~/loja/.equipa\n', "git diff", "pergunta"],
    ["[include]\n\tpath = ~/.equipa\n", "git diff", "passa"],
  ] as const) {
    assert.equal(
      comAsDela(dela, () => decidir("projeto", "bash", command)),
      esperado,
      `${dela}${command}`,
    );
  }
  // Git runs this one even in `status`.
  NodeFS.writeFileSync(NodePath.join(ganchos, "post-index-change"), "x");
  assert.equal(
    comAsDela("[core]\n\thooksPath = ganchos\n", () => decidir("projeto", "bash", "git status")),
    "pergunta",
  );
  NodeFS.rmSync(ganchos, { recursive: true });
});

it("a file read or written after a wait may be a link by then, where Git makes them", () => {
  for (const command of ["cat package.json", "echo x > src/a.txt", "cd src && ls", "cp -r src c"]) {
    const depois = `sleep 5; ${command}`;
    const com = (sim: boolean) =>
      comAsDela(`[core]\n\tsymlinks = ${sim}\n`, () => decidir("projeto", "bash", depois));
    assert.equal(decidir("projeto", "bash", command), "passa", command);
    assert.equal(com(true), "pergunta", depois);
    assert.equal(com(false), windows ? "passa" : "pergunta", depois);
  }
});

it("each line of Git in the table says whether it goes to the files of the folder", () => {
  const doGit = Object.keys(LINHAS).flatMap((nome) => /^git (.+)$/u.exec(nome)?.[1] ?? []);
  assert.deepEqual(Object.keys(SO_HISTORIA).toSorted(), doGit.toSorted());
});

it("a decision waits for Git no longer than it has left, and a test for as long as it takes", () => {
  const visto = { agora: 0 };
  const relogio = novoRelogio(() => visto.agora);
  const esperar = (com?: Relogio) => comOrcamento(podeEsperar, () => -1, false, com);
  assert.isAtMost(esperar(relogio), 1000);
  const resta = comOrcamento(
    () => ((visto.agora += 1000), podeEsperar()),
    () => -1,
    false,
    relogio,
  );
  // With what is left to say what it was about, still under two seconds.
  assert.isAtMost(1000 + resta, 1500);
  assert.isAtLeast(esperar(), 10_000);
  // Node takes only whole milliseconds, and none at all for as long as it needs.
  const comFalta = (falta: number) => {
    const outro = { agora: 0 };
    return comOrcamento(
      () => ((outro.agora = 1140 - falta), podeEsperar()),
      () => -1,
      false,
      novoRelogio(() => outro.agora),
    );
  };
  assert.deepEqual([comFalta(700.7), comFalta(1.5), comFalta(0.5)], [700, 1, -1]);
});

it("Git asks when it would run a hook of the repository", () => {
  const definicoes = NodePath.join(loja, ".git", "config");
  const antes = NodeFS.readFileSync(definicoes, "utf8");
  const com = (gancho: string, command: string, pasta = ".git/hooks") => {
    const ganchos = NodePath.join(loja, pasta);
    NodeFS.mkdirSync(ganchos, { recursive: true });
    NodeFS.writeFileSync(NodePath.join(ganchos, gancho), "x");
    if (pasta !== ".git/hooks") NodeFS.appendFileSync(definicoes, `\thooksPath = ${pasta}\n`);
    const decisao = decidir("projeto", "bash", command);
    NodeFS.writeFileSync(definicoes, antes);
    NodeFS.rmSync(ganchos, { recursive: true });
    return decisao;
  };
  assert.equal(com("pre-commit.sample", "git commit -m x"), "passa");
  assert.equal(com("pre-commit", "git commit -m x"), "pergunta");
  assert.equal(com("pre-commit", "git status"), "passa");
  assert.equal(com("post-checkout", "git restore --staged src"), "pergunta");
  assert.equal(com("post-index-change", "git status"), "pergunta");
  assert.equal(com("reference-transaction", "git branch nova"), "pergunta");
  assert.equal(com("pre-commit", "git status", ".husky/_"), "passa");
  assert.equal(com("pre-commit", "git commit -m x", ".husky/_"), "pergunta");
  assert.equal(com("post-index-change", "git status", "ganchos"), "pergunta");
  assert.equal(com("pre-commit", "git status", "../fora"), "passa");
  assert.equal(com("pre-commit", "git push", "../fora"), "pergunta");
  assert.equal(com("pre-commit", "sleep 5; git status", "ganchos"), "pergunta");
  assert.equal(com("pre-commit", "sleep 5; git status", "../fora"), "passa");
  // Kept with the files, they come with a branch: the folder may not even be there yet.
  assert.equal(com("x.sample", "git switch trabalho", "ganchos"), "pergunta");
  NodeFS.appendFileSync(definicoes, "\thooksPath = ganchos\n");
  assert.equal(decidir("projeto", "bash", "git switch trabalho"), "pergunta");
  assert.equal(decidir("projeto", "bash", "git status"), "passa");
  NodeFS.writeFileSync(definicoes, antes);
});

it("in a project too big to look at whole, Git says which folders matter", () => {
  const grande = NodePath.join(raiz, "grande");
  const git = (...args: ReadonlyArray<string>) => {
    const { status, stdout, stderr } = NodeChildProcess.spawnSync(
      "git",
      ["-c", "user.name=x", "-c", "user.email=x@exemplo.pt", ...args],
      { cwd: grande, encoding: "utf8", windowsHide: true },
    );
    assert.equal(status, 0, stderr);
    return stdout.trim();
  };
  const por = (nome: string, texto = "x") => {
    const onde = NodePath.join(grande, nome);
    NodeFS.mkdirSync(NodePath.dirname(onde), { recursive: true });
    NodeFS.writeFileSync(onde, texto);
  };
  const longe = "node_modules/z/z/z/fora";
  por(".gitignore", "node_modules\n");
  por("src/a.txt");
  git("init", "-q", "-b", "main");
  git("add", "-A");
  git("commit", "-qm", "um");
  git("branch", "certo");
  git("switch", "-q", "-c", "mau");
  por(`${longe}/nota.txt`);
  git("add", "-f", longe);
  git("commit", "-qm", "mau");
  git("switch", "-q", "main");
  // The same name twice, and Git takes the one or the other.
  for (const [nome, ramo, etiqueta] of [
    ["dois", "mau", "main"],
    ["tres", "main", "mau"],
    ["iguais", "certo", "certo"],
  ] as const) {
    git("tag", nome, etiqueta);
    git("branch", nome, ramo);
  }
  for (const remoto of ["origin", "outro"]) {
    git("remote", "add", remoto, `https://exemplo.pt/${remoto}`);
  }
  for (const [ref, para] of [
    ["origin/main", "certo"],
    ["origin/certo", "main"],
    ["origin/longe", "certo"],
    ["origin/longe-mau", "mau"],
    ["origin/em-dois", "certo"],
    ["outro/em-dois", "mau"],
  ] as const) {
    git("update-ref", `refs/remotes/${ref}`, para);
  }
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  for (let i = 0; i < 1100; i += 1) {
    NodeFS.mkdirSync(NodePath.join(grande, "node_modules", `p${i}`), { recursive: true });
  }
  NodeFS.mkdirSync(NodePath.join(grande, NodePath.dirname(longe)), { recursive: true });
  NodeFS.symlinkSync(NodePath.join(casa, "Docs"), NodePath.join(grande, longe), "junction");
  // Two branches brought at once: `merge` takes both, and the name says only the first.
  por(
    ".git/FETCH_HEAD",
    ["certo", "mau"]
      .map((ramo) => `${git("rev-parse", ramo)}\t\tbranch '${ramo}' of https://exemplo.pt/x\n`)
      .join(""),
  );
  const decide = (command: string, relogio?: Relogio, ferramenta = "Bash") => {
    const lida = classificar(
      {
        threadId: ThreadId.make("t"),
        superficie: "claude",
        ferramenta,
        argumentos: { command },
        pasta: grande,
      },
      {
        pastas: [grande],
        dados: { raizes: [app], casa, chaves },
        estrito: { projeto: grande },
        relogio,
      },
    );
    if (lida.tipo === "protegida") return "recusa";
    return lida.de.some(({ livre }) => livre !== true) ? "pergunta" : "passa";
  };
  for (const command of [
    "git add -A",
    "git commit -am x",
    "git diff",
    "git stash -u",
    "git reset",
    "git reset src",
    "git reset certo",
    "git restore --staged src",
    "git add '*'",
    "git status -vv",
    "git ls-files -o --exclude-standard",
    "git worktree add -b nova wt",
    "git switch longe",
    `git switch -c nova ${git("rev-parse", "certo")}`,
    "git reset 'certo~0'",
    "git merge origin/longe",
    "git merge origin/HEAD",
    "git reset 'HEAD~0'",
    "git merge refs/heads/certo",
  ]) {
    assert.equal(decide(command), "passa", command);
  }
  // The clock of the server, with the other requests that came at the same moment.
  const visto = { agora: 0 };
  const relogio = novoRelogio(() => (visto.agora += 0.013));
  relogio.resta = 1500.5;
  for (const command of ["git status", "git diff", "git log --oneline -5", "git diff --stat"]) {
    assert.equal(decide(command, relogio), "passa", command);
  }
  for (const command of [
    "git switch dois",
    "git switch -c n dois",
    "git checkout -b n tres",
    "git merge tres",
    "git cherry-pick dois",
    "git revert tres",
    "git reset dois",
    ...["iguais", "longe-mau", "em-dois", "nao-ha"].map((nome) => `git switch ${nome}`),
    "git reset mau",
    "git worktree add wt dois",
    // The branch with the name of the folder, when there is one.
    "git worktree add mau",
    // Only these two make a branch from the one of a remote.
    "git merge longe",
    "git reset longe",
    "git merge FETCH_HEAD",
    "git merge --squash FETCH_HEAD",
    "git reset FETCH_HEAD",
    "git switch -c n FETCH_HEAD",
    "git cherry-pick FETCH_HEAD",
    // The names of what is ignored, on the other side of the link.
    "git ls-files -o",
    "git status --ignored",
    // What is ignored now may not be by then.
    "echo x > .gitignore; git add -A",
    "echo x > src/.gitignore && git stash -u",
  ]) {
    assert.equal(decide(command), "pergunta", command);
  }
  // Git looks for a name inside `.git` first, and only then for the branch the remote has.
  const doMau = `${git("rev-parse", "mau")}\n`;
  for (const nome of ["ORIG_HEAD", "sequencer/head", "worktrees/wt/HEAD", "solto"]) {
    por(`.git/${nome}`, doMau);
  }
  const semMaiusculas = NodeFS.existsSync(NodePath.join(grande, ".git", "orig_head"));
  const deDentro = ["sequencer/head", "worktrees/wt/HEAD", "logs/HEAD", "solto"];
  const noutrasLetras = ["fetch_head", "orig_head", "worktrees/WT/head"];
  for (const nome of [...deDentro, ...noutrasLetras]) {
    git("update-ref", `refs/remotes/origin/${nome}`, "certo");
  }
  por("solto");
  for (const nome of semMaiusculas ? [...deDentro, ...noutrasLetras] : deDentro) {
    for (const command of [
      `git merge --no-edit ${nome}`,
      `git checkout ${nome}`,
      ...(nome === "solto"
        ? [
            `git switch -c n ${nome}`,
            `git reset -q ${nome}`,
            `git reset -q '${nome}~0'`,
            // There is a file of that name too.
            `git reset -q ${nome} --`,
            `git cherry-pick ${nome}`,
            `git worktree add wt ${nome}`,
          ]
        : []),
    ]) {
      assert.equal(decide(command), "pergunta", command);
    }
  }
  assert.equal(decide("git checkout solto", undefined, "PowerShell"), "pergunta");
  NodeFS.unlinkSync(NodePath.join(grande, "solto"));
  for (const nome of deDentro) {
    git("update-ref", `refs/heads/${nome}`, "certo");
    assert.equal(decide(`git switch ${nome}`), "pergunta", `here too: ${nome}`);
    git("update-ref", "-d", `refs/heads/${nome}`);
  }
  // Where a branch comes from, and how it is merged, are in the settings.
  const comDefinicao = (chave: string, valor: string, command: string) => {
    git("config", "--add", chave, valor);
    const decisao = decide(command);
    git("config", "--unset", chave, `^${valor.replace(/[+*]/gu, "\\$&")}$`);
    return decisao;
  };
  git("config", "branch.main.remote", "origin");
  git("config", "branch.main.merge", "refs/heads/main");
  assert.equal(decide("git merge"), "passa", "git merge");
  for (const [chave, valor, command] of [
    ["branch.main.merge", "refs/heads/longe-mau", "git merge"],
    ["branch.main.mergeOptions", "-Xsubtree=node_modules", "git merge certo"],
    ["remote.origin.fetch", "+refs/heads/*:refs/outros/*", "git switch longe"],
  ] as const) {
    assert.equal(comDefinicao(chave, valor, command), "pergunta", `${chave} ${command}`);
  }
  assert.equal(decide("git switch longe"), "passa", "git switch longe");
  // The list of files has one that is past the link, and `status` would show what it says.
  git("read-tree", "mau");
  assert.equal(decide("git status -v -v"), "pergunta");
  assert.equal(decide("git status"), "passa");
  git("read-tree", "main");
  assert.equal(decide("git switch certo"), "passa", "git switch certo");
  assert.equal(decide("git merge certo"), "passa", "git merge certo");
  assert.equal(decide("git switch mau"), "pergunta", "git switch mau");
  assert.equal(decide("git merge mau"), "pergunta", "git merge mau");
  assert.equal(decide("git cherry-pick mau"), "pergunta", "git cherry-pick mau");
  // Not known before they run.
  assert.equal(decide("git pull"), "pergunta", "git pull");
  assert.equal(
    decide("git commit -m x && git merge certo"),
    "pergunta",
    "git commit -m x && git merge certo",
  );
  // It goes into the repositories inside this one, that were not looked at.
  por(".gitmodules", '[submodule "sm"]\n\tpath = sm\n\turl = https://exemplo.pt/sm\n');
  assert.equal(decide("git switch certo"), "passa", "submodules");
  assert.equal(comDefinicao("submodule.recurse", "true", "git switch certo"), "pergunta");
  NodeFS.unlinkSync(NodePath.join(grande, ".gitmodules"));
  // While a step takes its time, another request may change a branch, or what is ignored.
  for (const antes of [
    "echo x; mkdir -p src/novo && cat src/a.txt;",
    "git status; git diff --stat; git log --oneline -5;",
    "grep -n x src/a.txt; cp src/a.txt src/b.txt && ls src | head;",
  ]) {
    assert.equal(decide(`${antes} git add -A`), "passa", antes);
  }
  for (const antes of [
    "sleep 12 &&",
    "sleep 12\n",
    "sleep 12 & wait;",
    "(sleep 12);",
    "sleep 12 | cat;",
    "for i in 1 2; do sleep 6; done;",
    "git fetch;",
    "find . -name x;",
    "npm test &&",
    "ls; ".repeat(20),
  ]) {
    assert.equal(decide(`${antes} git add -A`), "pergunta", antes);
  }
  for (const command of ["git merge certo", "git switch certo", "git stash -u"]) {
    assert.equal(decide(`sleep 12; ${command}`), "pergunta", command);
  }
  for (const antes of ["Start-Sleep 12 ;", "Start-Sleep 12\n", "git fetch ;"]) {
    assert.equal(decide(`${antes} git add -A`, undefined, "PowerShell"), "pergunta", antes);
  }
  assert.equal(decide("Get-Date ; git add -A", undefined, "PowerShell"), "passa");
  assert.equal(decide("git fetch && git status"), "passa");
  por(".gitignore", "outra\n");
  // Only on Windows does Git go into the link; elsewhere it keeps the link itself.
  for (const command of ["git add -A", "git add '*'", "git add 'node*'"]) {
    assert.equal(decide(command), windows ? "pergunta" : "passa", command);
  }
});

it("in a folder of the project, Git goes ahead only after steps known to end at once", () => {
  const pequeno = NodePath.join(raiz, "pequeno");
  const git = (...args: ReadonlyArray<string>) => {
    const { status, stderr } = NodeChildProcess.spawnSync(
      "git",
      ["-c", "user.name=x", "-c", "user.email=x@exemplo.pt", ...args],
      { cwd: pequeno, encoding: "utf8", windowsHide: true },
    );
    assert.equal(status, 0, stderr);
  };
  NodeFS.mkdirSync(NodePath.join(pequeno, "src"), { recursive: true });
  const ficheiro = NodePath.join(pequeno, "src", "a.txt");
  NodeFS.writeFileSync(ficheiro, "x");
  git("init", "-q", "-b", "main");
  git("remote", "add", "origin", "https://exemplo.pt/x");
  for (const nome of ["um", "dois"]) {
    NodeFS.writeFileSync(NodePath.join(pequeno, nome), nome);
    git("add", "-A");
    git("commit", "-qm", nome);
  }
  const decide = (command: string, ferramenta = "Bash", pasta = "src") => {
    const lida = classificar(
      {
        threadId: ThreadId.make("t"),
        superficie: "claude",
        ferramenta,
        argumentos: { command },
        pasta: NodePath.join(pequeno, pasta),
      },
      {
        pastas: [pequeno],
        dados: { raizes: [app], casa, chaves },
        estrito: { projeto: pequeno },
      },
    );
    if (lida.tipo === "protegida") return "recusa";
    return lida.de.some(({ livre }) => livre !== true) ? "pergunta" : "passa";
  };
  // Another branch may bring a folder laid out as a repository, and Git runs what its settings say.
  const historia = [
    "git log",
    "git log -p",
    "git log -n 9999999 -p",
    "git log --max-count=9999999 --oneline",
    "git log -n -1",
    "git log --oneline --all --graph",
    "git log -5 --graph",
    "git log -5 -S x",
    "git log -5 -G x",
    "git log -5 --follow a.txt",
    "git log -5 --grep=x",
    "git log -5 --author=x",
    "git log -5 --since=2020-01-01",
    "git log -5 --merges",
    "git log -5 --no-merges",
    "git log -5 '--format=%(describe)'",
    "git log -5 main..HEAD",
    "git log -5 'HEAD^{/um}'",
    "git show main..HEAD",
    "git show -n 9999999",
    "git show -s 'HEAD^{/um}'",
    "git show --all",
    "git rev-parse 'HEAD^{/um}'",
    "git rev-list HEAD",
    "git describe --always",
    "git shortlog HEAD",
    "git blame a.txt",
    "git grep x",
    "git branch -v",
    "git branch --merged",
    "git diff --word-diff",
    "git commit --amend",
  ];
  const daEntrada = ["cat -", "sort - a.txt", "cat /dev/tty", "cat CON", "grep x -"];
  for (const antes of [...historia, ...daEntrada, "npm --version", "docker --version"]) {
    assert.equal(decide(`${antes}; git status`), "pergunta", antes);
    // The last step may take what it takes.
    if (historia.includes(antes)) {
      assert.equal(decide(`git status; git diff; ${antes}`), "passa", antes);
    }
  }
  for (const antes of ["git log -n 9999999 -p", "git show main..HEAD", "Get-Content CON"]) {
    assert.equal(decide(`${antes} ; git status`, "PowerShell"), "pergunta", antes);
  }
  for (const antes of ["sleep 3;", "git fetch &&", "curl -s https://exemplo.pt > /dev/null;"]) {
    assert.equal(decide(`${antes} git status`), "pergunta", antes);
    assert.equal(decide(`${antes} git status`, "Bash", "."), "passa", antes);
  }
  for (const command of [
    "git log -5 --oneline; git show HEAD --stat; git diff HEAD~1; git status",
    "git log -3 -p -- a.txt; git show HEAD:dois; git branch -a; git stash list; git status",
    "git add -A && git commit -m x && git push",
    "git add . && git commit -m x && git log --oneline -1",
    "git commit -am x && git status",
    "echo y > a.txt && git add -A && git commit -m x && git status",
    "grep -rn x . ; git status",
    "find . -name '*.txt' | head; git diff",
    "rg x; git diff",
    "node --version; git status",
  ]) {
    assert.equal(decide(command), "passa", command);
    assert.equal(decide(`cd src && ${command}`, "Bash", "."), "passa", command);
  }
  assert.equal(decide("git log -5 --oneline ; git show HEAD ; git status", "PowerShell"), "passa");
  const comDefinicao = (chave: string, valor: string, command: string) => {
    git("config", chave, valor);
    const decisao = decide(command);
    git("config", "--unset", chave);
    return decisao;
  };
  const guarda = "git commit -m x && git status";
  assert.equal(comDefinicao("commit.gpgsign", "true", guarda), "pergunta");
  assert.equal(comDefinicao("gc.auto", "1", guarda), "pergunta");
  assert.equal(comDefinicao("remote.origin.promisor", "true", "git show; git status"), "pergunta");
  // Small for a search, and still a minute for Git to compare.
  const semente = { n: 1 };
  const texto = () =>
    Array.from({ length: 900_000 }, () => {
      semente.n = (semente.n * 48_271) % 2_147_483_647;
      return (semente.n % 1296).toString(36);
    }).join("\n");
  NodeFS.writeFileSync(ficheiro, texto());
  git("add", "-A");
  git("-c", "gc.auto=0", "commit", "-qm", "grande");
  NodeFS.writeFileSync(ficheiro, texto());
  for (const antes of ["git diff", "git diff --stat", "git commit -am x"]) {
    assert.equal(decide(`${antes}; git status`), "pergunta", antes);
  }
  assert.equal(decide("git status; git status"), "passa");
  NodeFS.writeFileSync(ficheiro, "x");
  // Even the time of a small commit is enough, when there is such a folder to be brought.
  const seguidos = [
    "git add . && git commit -m x && git push",
    "rg x; git diff",
    "git status; git diff",
  ];
  const todos = (decisao: string) => {
    for (const command of seguidos) {
      assert.equal(decide(command), decisao, command);
      assert.equal(decide(`cd src && ${command}`, "Bash", "."), decisao, command);
      assert.equal(decide(command, "Bash", "."), "passa", command);
    }
  };
  todos("passa");
  const outra = NodePath.join(pequeno, "outra");
  NodeFS.mkdirSync(outra);
  NodeFS.writeFileSync(NodePath.join(outra, "HEAD"), "ref: refs/heads/main");
  todos("passa");
  assert.equal(decide("mv outra mais", "Bash", "."), "pergunta");
  assert.equal(decide("cp -r outra mais", "Bash", "."), "pergunta");
  git("switch", "-qc", "traz");
  git("add", "-A");
  git("commit", "-qm", "traz");
  git("switch", "-q", "main");
  assert.isFalse(NodeFS.existsSync(outra));
  todos("pergunta");
});

it.each(["Read", "Grep", "Glob"])("%s asks before it goes to another computer", (ferramenta) => {
  const alvos = (caminho: string) => {
    const lida = classificar(
      {
        threadId: ThreadId.make("t"),
        superficie: "claude",
        ferramenta,
        argumentos:
          ferramenta === "Read" ? { file_path: caminho } : { path: caminho, pattern: "x" },
        pasta: loja,
      },
      contextoDe("projeto"),
    );
    return lida.tipo === "protegida" ? [] : lida.de.map(({ target }) => target);
  };
  for (const caminho of [
    "\\\\192.0.2.10\\p\\x",
    "\\\\?\\UNC\\192.0.2.10\\p\\x",
    "//192.0.2.10/p/x",
    "\\\\192.0.2.10@80\\p\\x",
  ]) {
    assert.deepEqual(alvos(caminho), ["network"], caminho);
  }
  assert.deepEqual(alvos("src"), []);
});

// Waited for, each of these addresses takes 21 seconds, more than a test may.
it.runIf(windows)("no address on the network is waited for", () => {
  for (const [shell, command] of [
    ["bash", "cat //192.0.2.10/partilha/x"],
    ["ps", "gc \\\\192.0.2.10\\partilha\\x"],
    ["bash", "npm config get //registry.npmjs.org/:_authToken"],
  ] as const) {
    assert.equal(decidir("projeto", shell, command), "pergunta", command);
  }
});

it("the card of a script knows that it may run others", () => {
  const eGuiao = (command: string) => {
    const lida = ler("chat", "bash", command);
    return lida.tipo === "precisa" && lida.de.some(({ guiao }) => guiao === true);
  };
  assert.isTrue(eGuiao("bash guiao.sh"));
  assert.isTrue(eGuiao("./guiao.sh"));
  assert.isFalse(eGuiao("npm test"));
});

it("programs that run whatever they are given are never allowed for good", () => {
  for (const programa of "py wscript cscript mshta rundll32 regsvr32 msbuild wmic forfiles conhost wt runas psexec gsudo sc reg node22 perl5.38 setsid winpty stdbuf pip3.12 javaw explorer winget volta installutil certutil mmc nunca-visto".split(
    " ",
  )) {
    const lida = ler("projeto", "bash", `${programa} x`);
    const alvos = lida.tipo === "protegida" ? [] : lida.de.map(({ target }) => target);
    assert.include(alvos, "programs:unread", programa);
  }
});

it("«from now on» is for one piece of work of one project, word by word", () => {
  const alvos = (command: string) => {
    const lida = ler("verifica", "bash", command);
    return lida.tipo === "protegida" ? [] : lida.de.map(({ target }) => target);
  };
  for (const [command, qual] of [
    ["npm test", "npm:test"],
    ["pnpm run build", "pnpm:run build"],
    ["npx tsc --noEmit", "npx:tsc --noEmit"],
    ["cargo test", "cargo:test"],
  ] as const) {
    assert.deepEqual(alvos(command), [`programs:${qual}@${lojaVista}`], command);
  }
  for (const command of [
    "npm run nao-ha",
    "npm start",
    "cd ../outra && npm test",
    ..."npm install -g x|npm exec x|npm --prefix ../outra test|npm test --prefix ../outra|npm test --script-shell=x|npm -g test|npm config set registry x|npm publ|npm own add x y|npm rum build|pnpm dlx x|pnpm --dir ../outra test|yarn --cwd ../outra test|bun --cwd ../outra test|bun x y|make -C ../outra test|make test SHELL=x|cargo --manifest-path ../x/Cargo.toml test|cargo +nightly test|cargo test --config x|uv --directory .. run x|composer -d .. test|npx vitest --config ../x|go test -exec x ./...|dotnet test ../x|tsc -p ..|./npm test|echo x | npm test".split(
      /(?<! )\|/u,
    ),
  ]) {
    assert.include(alvos(command), "programs:unread", command);
  }
});

it.each(["Write", "Edit"])(
  "%s asks before it changes what runs later, however it is named",
  (ferramenta) => {
    for (const nome of [
      "CLAUDE.md",
      ".git/config",
      ...(windows
        ? [".git.\\config", "CLAUDE.md.", "CLAUDE.md::$DATA", ".claude.\\settings.json"]
        : []),
    ]) {
      const lida = classificar(
        {
          threadId: ThreadId.make("t"),
          superficie: "claude",
          ferramenta,
          argumentos: { file_path: nome },
          pasta: loja,
        },
        contextoDe("projeto"),
      );
      assert.deepEqual(
        lida.tipo === "protegida" ? [] : lida.de.map(({ target }) => target),
        ["tools"],
        nome,
      );
    }
  },
);

it.each([
  "chat bash",
  "chat zsh",
  "chat ps",
  "projeto bash",
  "projeto ps",
  "verifica bash",
  "passos bash",
  "passos ps",
  "verifica ps",
])(
  "each known way of reading keys, changing files and doing everyday work gets its answer (%s)",
  (qual) => {
    const erradas = linhas.flatMap((linha) => {
      const [, so, esperado, onde, shell, escrito] =
        /^(?:(win|mac):)?(\w+) (\w+) (\w+) (.*)$/su.exec(linha)!;
      if (`${onde} ${shell}` !== qual || (so !== undefined && (so === "win") !== windows))
        return [];
      const { casa } = lugar(onde!);
      const comando = escrito!
        .replaceAll("@CASA", barras(casa))
        .replaceAll("@WIN", casa.replaceAll("/", "\\"))
        .replaceAll("@SEMC", barras(casa).replace(/^[a-z]:/iu, ""))
        .replaceAll("@SEMW", casa.replace(/^[a-z]:/iu, ""))
        // `/var` and `/tmp` of a Mac are links to these.
        .replaceAll("@CURTA", barras(casa).replace(/^\/private(?=\/)/u, ""))
        .replaceAll("@GIT", doGit(casa))
        .replaceAll("@SEC", barras(chat))
        .replaceAll("@B64", Buffer.from(chave).toString("base64"))
        .replaceAll("@VOL", "1/2")
        .replaceAll("@U85", "\u0085")
        .replaceAll("\\n", "\n");
      const obtido = decidir(onde!, shell!, comando);
      return obtido === esperado ? [] : [`${linha}  → ${obtido}`];
    });
    assert.deepEqual(erradas, []);
  },
);
