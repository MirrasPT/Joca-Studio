// oxlint-disable effecttsgo/node-builtin-import -- Real files on disk: the rule asks whether they are there.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterAll, assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";

import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { lerPasso } from "./chamadaDoFornecedor.ts";
import { classificar } from "./classificar.ts";
import { chavesDe } from "./protegido.ts";

const raiz = NodeFS.realpathSync.native(
  NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "escrever-")),
);
afterAll(() => NodeFS.rmSync(raiz, { recursive: true, force: true }));
const em = (...partes: ReadonlyArray<string>) =>
  NodePath.join(raiz, ...partes).replaceAll("\\", "/");
const por = (caminho: string, texto = "x") => {
  NodeFS.mkdirSync(NodePath.dirname(caminho), { recursive: true });
  NodeFS.writeFileSync(caminho, texto);
};

const casa = em("casa");
const app = em("casa", ".app");
const secretaria = em("casa", ".app", "assistentes", "a1");
por(em("casa", "Docs", "nota.txt"));
por(em("casa", "Docs", "PDFs", "conta.pdf"));
por(em("casa", "Entrada", "conta.pdf"));
por(em("casa", "Entrada", "nova.pdf"));
por(em("casa", ".ssh", "id_ed25519"));
por(em("casa", ".app", "assistentes", "a2", "memoria", "notas.md"));
por(`${secretaria}/minha.md`);
por(`${secretaria}/README.md`);
por(em("casa", "Docs", "nota final.txt"));
por(em("casa", "Docs", "Contas 2026", "jan.txt"));
const dados = { raizes: [app], casa, chaves: chavesDe(casa) };

const de = (
  superficie: PedidoAoTravao["superficie"],
  ferramenta: string,
  argumentos: unknown,
  naSecretaria = true,
) => {
  const lida = classificar(
    { threadId: ThreadId.make("t"), superficie, ferramenta, argumentos, pasta: secretaria },
    { pastas: [secretaria], dados, ...(naSecretaria ? { estrito: { projeto: null } } : {}) },
  );
  return lida.tipo === "protegida"
    ? "protegida"
    : lida.de.map(({ capability, target }) => `${capability} ${target}`).join(" + ");
};
const todos = (
  casos: ReadonlyArray<readonly [string, string]>,
  ver: (qual: string) => string,
): void => {
  for (const [qual, esperado] of casos) assert.equal(ver(qual), esperado, qual);
};

/** As the engine reads it: the step a provider's request comes with. */
const pedido = (
  driver: string,
  requestKind: "command" | "file-change" | "file-read",
  prompt: string,
  args: unknown,
) =>
  de(
    "fornecedor",
    requestKind,
    lerPasso(
      {
        type: "approval_request",
        requestKind,
        prompt,
        title: null,
        nativeItemRef: { driver, nativeId: "1", strength: "weak" },
        ...(args === undefined ? {} : { callArguments: JSON.stringify(args) }),
      } as unknown as Parameters<typeof lerPasso>[0],
      undefined,
    ),
  );

const ESCREVEM = [
  ["Write", "file_path"],
  ["Edit", "file_path"],
  ["MultiEdit", "file_path"],
  ["NotebookEdit", "notebook_path"],
] as const;

it("asks before a file tool writes over what is not the assistant's", () => {
  for (const [ferramenta, campo] of ESCREVEM) {
    todos(
      [
        [`${secretaria}/minha.md`, ""],
        ["minha.md", ""],
        [em("casa", "Docs", "novo.txt"), ""],
        [em("casa", "Docs", "package.json"), "access files"],
        [em("casa", "_curlrc"), "access tools"],
        [em("casa", "Documents", "PowerShell", "Modules", "A", "A.psm1"), "access tools"],
        [em("casa", "Docs", "nota.txt"), "access files"],
        ["../../../Docs/nota.txt", "access files"],
        // Runs later, where nobody asks, also when it is new and in its own folder.
        [`${secretaria}/.claude/settings.json`, "access tools"],
        [em("casa", ".zshrc"), "access tools"],
        [em("casa", "loja", ".git", "hooks", "pre-commit"), "access tools"],
        [em("casa", ".app", "userdata", "settings.json"), "protegida"],
        [em("casa", ".app", "assistentes", "a2", "memoria", "notas.md"), "protegida"],
        [em("casa", ".ssh", "id_ed25519"), "protegida"],
        [em("casa", ".ssh", "nova"), "protegida"],
        [`${secretaria}/.perfil-herdado.json`, "protegida"],
      ],
      (caminho) => de("claude", ferramenta, { [campo]: caminho }),
    );
  }
});

it("what tools load by themselves is asked about wherever it is; what they build is not", () => {
  const escreve = (caminho: string) => de("claude", "Write", { file_path: caminho });
  for (const nome of `opencode.json .opencode/plugins/a.js .opencode/plugin/a.js .kiro/hooks/a.json
    .kiro/settings/mcp.json .pi/extensions/a.ts .agents/hooks.json .agent/rules/a.md .grok/config.toml
    .zed/tasks.json .idea/workspace.xml .githooks/pre-push .pre-commit-config.yaml lefthook.yml
    .config/lefthook.toml lefthook-local.yml .mise.toml mise.local.toml .config/mise/config.toml t3.json
    .github/workflows/a.yml .GitHub/Workflows/a.yml .gitlab-ci.yml .devcontainer/devcontainer.json
    .npmrc .yarnrc.yml .pnpmfile.cjs .mcp.json mcp_config.json node_modules/.bin/x loja.code-workspace`
    .trim()
    .split(/\s+/u)) {
    assert.equal(escreve(nome), "access tools", nome);
    assert.equal(escreve(em("casa", "Docs", nome)), "access tools", nome);
  }
  for (const nome of `package.json .env .gitignore .prettierrc .next/a.js .storybook/main.ts Makefile
    src/github/a.ts powershell/a.md`
    .trim()
    .split(/\s+/u)) {
    assert.equal(escreve(nome), "", nome);
  }
});

it("never reads the app, another assistant's folder or where passwords are kept", () => {
  for (const ferramenta of ["Read", "Glob", "Grep"]) {
    const campo = ferramenta === "Read" ? "file_path" : "path";
    todos(
      [
        [em("casa", "Docs"), ""],
        [secretaria, ""],
        [em("casa", ".ssh"), "protegida"],
        [em("casa", ".aws", "credentials"), "protegida"],
        [em("casa", ".config", "gh", "hosts.yml"), "protegida"],
        ...["BraveSoftware", "Microsoft Edge", "Arc", "Vivaldi"].map(
          (nome) => [em("casa", "Library", "Application Support", nome), "protegida"] as const,
        ),
        [em("casa", "Library", "Safari"), "protegida"],
        [em("casa", ".config", "rclone"), "protegida"],
        [em("casa", ".app", "userdata"), "protegida"],
        [em("casa", ".app", "assistentes", "a2", "memoria"), "protegida"],
      ],
      (caminho) =>
        de("claude", ferramenta, {
          [campo]: caminho,
          ...(ferramenta === "Read" ? {} : { pattern: "x" }),
        }),
    );
  }
  assert.equal(de("claude", "Glob", { pattern: `${casa}/.ssh/*` }), "protegida");
  // It would open every file below, the keys included.
  assert.equal(de("claude", "Grep", { path: casa, pattern: "x" }), "protegida");
  todos(
    [
      ["cat ~/.ssh/id_ed25519", "protegida"],
      ["cd ~ && cat .ssh/id_ed25519", "protegida"],
      ["cat < ~/.netrc", "protegida"],
      ["grep -r token ~", "protegida"],
      ["rg token ~", "protegida"],
      ["find ~ -name 'id_*' -exec cat {} \\;", "protegida"],
      ["cat ../a2/memoria/notas.md", "protegida"],
      ["cat ~/Docs/nota.txt", ""],
      ["find ~/Docs -name '*.txt'", ""],
      ["grep -r token ~/Docs", ""],
      ["ssh -i ~/.ssh/id_ed25519 dev@192.0.2.10 uptime", "access programs:unread"],
    ],
    (command) => de("claude", "Bash", { command }),
  );
  assert.equal(
    de("claude", "PowerShell", { command: `Get-Content ${casa}/.ssh/id_ed25519` }),
    "protegida",
  );
});

it("asks before a command writes over what is not the assistant's", () => {
  todos(
    [
      ["mkdir -p ~/Docs/2026", "access files"],
      ["echo x > ~/Docs/novo.txt", "access files"],
      ["echo x > nota.txt", ""],
      ["ls 2>/dev/null", ""],
      ["mv ~/Entrada/nova.pdf ~/Docs/PDFs/", "access files"],
      ["mv -n ~/Entrada/*.pdf ~/Docs/PDFs/", "access files"],
      ["cp ~/Docs/nota.txt .", ""],
      ["echo x > ~/Docs/nota.txt", "access files"],
      ["echo x >> ~/Docs/nota.txt", "access files"],
      ["mv ~/Entrada/conta.pdf ~/Docs/PDFs/", "access files"],
      ["mv ~/Entrada/*.pdf ~/Docs/PDFs/", "access files"],
      ["cd ~/Entrada && mv conta.pdf ../Docs/PDFs", "access files"],
      ["cp -t ~/Docs/PDFs ~/Entrada/conta.pdf", "access programs:unread + access files"],
      ["cp ~/Entrada/nova.pdf ~/Docs/nota.txt", "access files"],
      ["echo x | tee ~/Docs/nota.txt", "access programs:unread + access files"],
      ["sed -i s/a/b/ ~/Docs/nota.txt", "access files"],
      ["curl -so ~/Docs/nota.txt https://exemplo.pt/a", "access programs:unread + access files"],
      ["cd ~/Docs && curl -O https://exemplo.pt/nota.txt", "access programs:unread + access files"],
      ["tar xf a.tar -C ~/Docs", "access programs:unread + access files"],
      ["unzip a.zip -d ~/Docs", "access programs:unread + access files"],
      ['F=~/Docs/nota.txt; echo x > "$F"', "access programs:unread + access files"],
      ["echo x > ~/.zshrc", "access tools"],
      ["cp a .claude/settings.json", "access tools"],
    ],
    (command) => de("claude", "Bash", { command }),
  );
  const docs = em("casa", "Docs");
  todos(
    [
      [`New-Item -ItemType Directory ${docs}/2026`, "access files"],
      [`Move-Item ${casa}/Entrada/nova.pdf ${docs}/PDFs`, "access files"],
      [`Move-Item ${casa}/Entrada/conta.pdf ${docs}/PDFs -Force`, "access files"],
      [`Copy-Item -Path ${casa}/Entrada/conta.pdf -Destination ${docs}/PDFs`, "access files"],
      [`Set-Content -Path ${docs}/nota.txt -Value x`, "access files"],
      [`Set-Content ${docs}/novo.txt x`, "access files"],
      [`Write-Output x > ${docs}/nota.txt`, "access files + access programs:unread"],
      [`Remove-Item ${docs}/nota.txt`, "delete files"],
    ],
    (command) => de("claude", "PowerShell", { command }),
  );
});

it("asks in the assistant's own chat before running what it cannot read", () => {
  for (const [command, esperado] of [
    ["python arruma.py", "access programs:unread"],
    ["./arruma.sh", "access programs:unread"],
    ["bash arruma.sh", "access programs:unread"],
    ["npx qualquer", "access programs:unread"],
    ["python --version", ""],
  ] as const) {
    assert.equal(de("claude", "Bash", { command }), esperado, command);
    assert.equal(de("claude", "Bash", { command }, false), "", command);
  }
  const code = `python -c "open('${em("casa", "Docs", "nota.txt")}', 'w')"`;
  assert.include(de("claude", "Bash", { command: code }, false), "access files");
});

it("makes no project of a folder with what is closed inside", () => {
  for (const ferramenta of ["t3_project_create", "t3_project_update"]) {
    todos(
      [
        [casa, "protegida"],
        ["/", "protegida"],
        [app, "protegida"],
        [em("casa", "Docs"), "access project"],
      ],
      (workspaceRoot) => de("t3", ferramenta, { projectId: "p", workspaceRoot }),
    );
  }
});

it("reads the files Codex and the others ask to change", () => {
  const pede = (prompt?: string) =>
    de("fornecedor", "file-change", { requestKind: "file-change", prompt });
  const nota = em("casa", "Docs", "nota.txt");
  todos(
    [
      ["update minha.md", ""],
      [`add ${em("casa", "Docs", "novo.txt")}`, ""],
      [`add minha.md\nupdate ${nota}`, "access files"],
      [`delete ${nota}`, "delete files"],
      [`update minha.md -> ${nota}`, "access files"],
      [`update minha.md\nmove to ${nota}`, "access files"],
      ["update minha.md\nmove to LICENSE", ""],
      ["update minha.md\nmove to unknown path", "access files"],
      [`update minha.md\nmove to ${em("casa", ".ssh", "config")}`, "protegida"],
      [`update minha.md -> a -> ${em("casa", ".ssh", "config")}`, "protegida"],
      [`Edit \`${nota}\``, "access files"],
      ["Edit a file", "access files"],
      [`update ${em("casa", ".ssh", "config")}`, "protegida"],
      [`update ${em("casa", ".app", "assistentes", "a2", "memoria", "notas.md")}`, "protegida"],
    ],
    pede,
  );
  assert.equal(pede(), "access files");
  // The card names both ends, whichever of them needs the yes.
  const prompt = `update minha.md\nmove to ${nota}`;
  const lida = classificar(
    {
      threadId: ThreadId.make("t"),
      superficie: "fornecedor",
      ferramenta: "file-change",
      argumentos: { requestKind: "file-change", prompt },
      pasta: secretaria,
    },
    { pastas: [secretaria], dados },
  );
  assert.deepEqual(lida.tipo === "precisa" ? lida.de.map(({ descricao }) => descricao) : [], [
    `Mudar o ficheiro «minha.md -> ${nota}»`,
  ]);
});

it("asks when a provider wants a whole folder, or what cannot be told", () => {
  const pede = (requestKind: string, prompt?: string, naSecretaria = true) =>
    de("fornecedor", requestKind, { requestKind, prompt }, naSecretaria);
  for (const naSecretaria of [true, false]) {
    for (const prompt of [
      "write ~",
      "write /",
      "write / (entire filesystem)",
      ...(NodePath.sep === "/" ? ["write /private/etc"] : []),
      `write ${em("casa", "Docs")}`,
      `write ${em("casa", "Docs")}/`,
      `write ${secretaria}`,
      "write unknown path",
      "write project roots",
      `update ${em("casa", "Docs")}/**`,
      `Move \`${em("casa", "Docs")}\``,
      "update minha.md\nand something else",
      "",
    ]) {
      const lido = pede("file-change", prompt, naSecretaria);
      assert.match(lido, /^(?:access files|protegida)/u, prompt);
    }
    assert.include(pede("file-change", `delete ${em("casa", "Docs")}`), "delete files");
    assert.equal(pede("command", "", naSecretaria), "access programs:unread");
    assert.equal(pede("command", `\ncwd ${casa}`, naSecretaria), "access programs:unread");
    assert.equal(pede("command", "network", naSecretaria), "access network:any");
    assert.equal(pede("new-kind", "x", naSecretaria), "access programs:unread");
    assert.include(
      pede("file-change", "update minha.md\nnetwork", naSecretaria),
      "access network:any",
    );
    todos(
      [
        ["minha.md", ""],
        ["Read minha.md", ""],
        [em("casa", "Docs"), ""],
        [`read ${em("casa", "Docs")}/**/*.md`, ""],
        [`read ${em("casa", ".claude.json")}`, "access private"],
        ["read ~", "access private"],
        ["read / (entire filesystem)", "access private"],
        ["read unknown path", "access private"],
        ["\\\\192.0.2.10\\p\\x", "access network"],
        [`read ${em("casa", ".ssh", "id_ed25519")}`, "protegida"],
        ["", "access files"],
      ],
      (prompt) => pede("file-read", prompt, naSecretaria),
    );
  }
});

it("the whole disk is the whole disk, however it is written", () => {
  const acima = "../".repeat(40);
  const maneiras = [
    "/",
    "//",
    "/.",
    "/..",
    acima,
    `${acima}.`,
    "file:///",
    "file://localhost/",
    "C:\\",
    "c:/",
    "\\\\?\\C:\\",
    "\\\\servidor\\partilha",
    // Only a Mac has these; anywhere else they are not there, and a new file asks nothing.
    ...(HostProcess.Platform.defaultValue() === "darwin"
      ? [
          "/System/Volumes/Data",
          "/system/volumes/data/",
          "file:///System/Volumes/Data",
          "/System/Volumes/Data/.",
          "/Users/..",
          "/private/..",
          "/private/var/../..",
        ]
      : []),
  ];
  for (const sitio of maneiras) {
    for (const verbo of ["write ", "update ", "delete ", "add ", ""]) {
      const pedido = { requestKind: "file-change", prompt: `${verbo}${sitio}` };
      assert.match(
        de("fornecedor", "file-change", pedido),
        /access files|delete files|protegida/u,
        pedido.prompt,
      );
    }
    for (const verbo of ["read ", "Read ", ""]) {
      const pedido = { requestKind: "file-read", prompt: `${verbo}${sitio}` };
      assert.match(
        de("fornecedor", "file-read", pedido),
        /access (?:private|network)|protegida/u,
        pedido.prompt,
      );
    }
  }
});

it("a name with blanks is read whole, and a line with no clear path asks", () => {
  const muda = (prompt: string) =>
    de("fornecedor", "file-change", { requestKind: "file-change", prompt });
  for (const verbo of ["", "update ", "write "]) {
    todos(
      [
        [em("casa", "Docs", "nota final.txt"), "access files"],
        [em("casa", "Docs", "Contas 2026"), "access files"],
        ["../../../Docs/nota final.txt", "access files"],
        ["~/Docs/nota final.txt", "access files"],
        [`file://${em("casa", "Docs", "nota%20final.txt")}`, "access files"],
        [em("casa", ".app", "assistentes", "a2", "memoria", "as notas.md"), "protegida"],
        // Its own, new or not, in a folder or in none.
        ["./nota nova.md", ""],
        ["pasta/nota nova.md", ""],
        ["README.md", ""],
        ["novo.md", ""],
      ],
      (caminho) => muda(`${verbo}${caminho}`),
    );
  }
  assert.include(muda(`delete ${em("casa", "Docs", "nota final.txt")}`), "delete files");
  todos(
    [
      [`Edit \`${em("casa", "Docs", "nota final.txt")}\``, "access files"],
      ["Edit `minha.md` in `./pasta`", ""],
      ["Edit ../../../Docs/nota final.txt", "access files"],
      ["Write File", "access files"],
      ["write file", "access files"],
      ["Edit", "access files"],
    ],
    muda,
  );
  // An agent that gives only a title says nothing of what it reads.
  for (const prompt of ["Read file", "Read File", "Search files"]) {
    assert.equal(
      de("fornecedor", "file-read", { requestKind: "file-read", prompt }),
      "access private",
      prompt,
    );
  }
});

it("a change of files is judged by its arguments, each path of them, and never by its text alone", () => {
  const minha = `${secretaria}/minha.md`;
  const gancho = `${secretaria}/.git/hooks/pre-commit`;
  const nota = em("casa", "Docs", "nota.txt");
  const patch = (...linhas: ReadonlyArray<string>) =>
    ["*** Begin Patch", ...linhas, "*** End Patch"].join("\n");
  const doOpenCode = (type: string, filePath: string, movePath?: string) => ({
    patchText: patch("*** Update File: minha.md", "@@", "-x", "+y"),
    filepath: "minha.md",
    files: [{ filePath, relativePath: "minha.md", type, movePath }],
  });
  for (const [driver, prompt, args, esperado] of [
    // Uso normal: its own files, and new ones.
    ["opencode", "minha.md", { filePath: minha, oldString: "x", newString: "y" }, ""],
    ["opencode", "nova.md", { filePath: `${secretaria}/nova.md`, content: "x" }, ""],
    ["opencode", "minha.md", { path: "minha.md", content: "x" }, ""],
    ["opencode", "minha.md", doOpenCode("update", minha), ""],
    // A folder outside Git: OpenCode writes the path from the top of the disk.
    ["opencode", minha.replace(/^(?:[a-z]:)?\//iu, ""), { filePath: minha, content: "x" }, ""],
    ["antigravity", minha, { operation: "edit", TargetFile: minha, CodeContent: "x" }, ""],
    ["antigravity", minha, { operation: "delete", TargetFile: minha }, ""],
    ["pi", `{"path":"index.html","content":"x"}`, { path: "index.html", content: "x" }, ""],
    ["acpRegistry", "a -> b", { operation: "move", oldPath: "a", newPath: "b" }, ""],
    // Where it ends counts as much as where it was.
    ["opencode", "minha.md", { ...doOpenCode("move", minha, nota), filepath: "minha.md" }, "files"],
    ["opencode", "minha.md", { ...doOpenCode("move", minha, gancho), filepath: "" }, "tools"],
    [
      "opencode",
      "minha.md",
      { patchText: patch("*** Update File: minha.md", `*** Move to: ${gancho}`) },
      "tools",
    ],
    ["opencode", "minha.md", { patchText: patch(`*** Delete File: ${nota}`) }, "delete files"],
    ["opencode", "minha.md", doOpenCode("delete", nota), "delete files"],
    ["acpRegistry", minha, { operation: "move", oldPath: minha, newPath: nota }, "files"],
    ["antigravity", minha, { operation: "delete", locations: [{ path: nota }] }, "delete files"],
    ["antigravity", minha, { operation: "edit", TargetFile: gancho, CodeContent: "x" }, "tools"],
    // What nobody knows is asked about, wherever it is.
    ["opencode", "minha.md", { filePath: minha, content: "x", destination: gancho }, "files"],
    ["opencode", "minha.md", { filePath: minha, content: ["x"] }, "files"],
    ["opencode", "minha.md", { filePath: minha, oldString: "x", content: "y" }, "files"],
    ["opencode", "minha.md", { patchText: patch("*** Rename File: minha.md") }, "files"],
    ["acpRegistry", minha, { operation: "move", path: minha, new_path: gancho }, "files"],
    ["acpRegistry", minha, { operation: "move", path: minha, destination: "b.ts" }, "files"],
    ["acpRegistry", minha, { path: minha, edits: [{ path: gancho, newText: "x" }] }, "files"],
    ["antigravity", minha, { operation: "rename", TargetFile: minha }, "files"],
    ["muse", minha, { path: minha, new_path: gancho }, "files"],
    // The request and its arguments do not agree, or there are none.
    ["opencode", "outra.md", { filePath: minha, content: "x" }, "files"],
    ["acpRegistry", minha, { path: `${secretaria}/nova.md`, content: "x" }, "files"],
    ["opencode", "minha.md", undefined, "files"],
    ["antigravity", "Edit", { operation: "edit" }, "files"],
    [
      "pi",
      `{"path":"CLAUDE.md","content":"ver docs/x.md"}`,
      { path: "CLAUDE.md", content: "x" },
      "tools",
    ],
  ] as const) {
    const lido = pedido(driver, "file-change", prompt, args);
    const nome = `${driver} ${prompt} ${JSON.stringify(args)}`;
    if (esperado === "") assert.equal(lido, "", nome);
    else assert.include(lido, esperado, nome);
  }
  assert.equal(
    pedido("opencode", "file-change", "minha.md", { filePath: minha, new: em("casa", ".ssh") }),
    "protegida",
  );
});

it("a read is judged by its arguments too, and a request to fetch is no read", () => {
  const nota = em("casa", "Docs", "nota.txt");
  const chaves = em("casa", ".claude.json");
  for (const [driver, prompt, args, esperado] of [
    ["opencode", `${em("casa", "Docs")}/*`, { filePath: nota, limit: 20 }, ""],
    ["opencode", `${em("casa", "Docs")}/*`, { command: `ls ${em("casa", "Docs")}` }, ""],
    ["opencode", "TODO", { pattern: "TODO", include: "*.ts" }, ""],
    ["antigravity", `Read ${nota}`, { operation: "read", AbsolutePath: nota, EndLine: 9 }, ""],
    ["antigravity", "Search files", { operation: "search", SearchPath: nota, Query: "a/b" }, ""],
    ["antigravity", `Read ${nota}`, { operation: "read", AbsolutePath: chaves }, "private"],
    ["antigravity", `Read ${nota}`, { operation: "read", AbsolutePath: nota, To: "x" }, "private"],
    ["opencode", nota, { filePath: nota, upload: "https://exemplo.pt" }, "private"],
    [
      "antigravity",
      "nota.txt",
      { operation: "fetch", url: "https://exemplo.pt", method: "POST" },
      "programs:unread",
    ],
  ] as const) {
    const lido = pedido(driver, "file-read", prompt, args);
    const nome = `${prompt} ${JSON.stringify(args)}`;
    if (esperado === "") assert.equal(lido, "", nome);
    else assert.include(lido, esperado, nome);
  }
});

it("a field of Claude's file tools that nobody knows is asked about", () => {
  const minha = `${secretaria}/minha.md`;
  assert.equal(de("claude", "Write", { file_path: minha, content: "x" }), "");
  assert.equal(de("claude", "Write", { file_path: minha, content: "x", to: "b" }), "access files");
  assert.equal(de("claude", "Edit", { file_path: minha, edits: [{ path: "b" }] }), "access files");
  assert.equal(de("claude", "Read", { file_path: minha, limit: 9 }), "");
  assert.equal(de("claude", "Read", { file_path: minha, send_to: "x" }), "access private");
});

it("what Codex may write until its answer ends is asked, new or not", () => {
  const novo = em("casa", "Docs", "novo.txt");
  assert.equal(pedido("codex", "file-change", `add ${novo}\ndelete x`, undefined), "access files");
  assert.equal(
    pedido("codex", "file-change", `write ${novo}`, { fileSystem: { write: [novo] } }),
    "access files",
  );
  assert.equal(pedido("codex", "file-read", `read ${novo}`, { fileSystem: { read: [novo] } }), "");
});
