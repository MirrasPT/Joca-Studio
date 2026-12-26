// oxlint-disable effecttsgo/node-builtin-import -- One real link on disk, for a pure function.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";
import { fileCallArguments } from "@t3tools/shared/approvalText";

import type { PedidoAoTravao } from "../assistente/reg/tipos.ts";
import { lerComando } from "../comandos/ler.ts";
import { pastasTemporarias } from "../comandos/temporarias.ts";
import { lerPasso } from "./chamadaDoFornecedor.ts";
import { classificar, soLe } from "./classificar.ts";
import type { Pagina } from "./comprar.ts";
import { lerDestinatarios } from "./destinatarios.ts";
import { deixaPorTras } from "./emCurso.ts";
import { naLingua } from "./cartao.ts";
import { oQueSeViu } from "./pagina.ts";
import { chavesDe } from "./protegido.ts";
import { achaLaFora } from "./servidores.ts";

const pastas = ["C:\\Users\\dev\\assistentes\\bia", "C:\\Users\\dev\\loja"];
const cwd = "C:\\Users\\dev\\loja";
const dados = {
  raizes: ["C:\\Users\\dev\\.joca-studio", "D:\\dados\\app"],
  casa: "C:\\Users\\dev",
};
const de = (
  superficie: PedidoAoTravao["superficie"],
  ferramenta: string,
  argumentos: unknown,
  nomesPorRef?: ReadonlyMap<string, string>,
  pagina?: Pagina,
) => {
  const lida = classificar(
    { threadId: ThreadId.make("t"), superficie, ferramenta, argumentos, pasta: cwd },
    { pastas, nomesPorRef, dados, pagina },
  );
  return lida.tipo === "protegida"
    ? "protegida"
    : lida.de
        .map(({ capability, target, livre }) => `${capability} ${target}${livre ? " livre" : ""}`)
        .join(" + ");
};
const bash = (command: string) => de("claude", "Bash", { command });

it("tells what leaves something running from an «&» that is only written", () => {
  const deixa = (texto: string, shell: "bash" | "powershell" = "bash") =>
    deixaPorTras({ texto, shell, pasta: cwd });
  for (const comando of [
    "git merge x &",
    "(sleep 2; git merge x) & ls",
    "{ sleep 2; git merge x; } &",
    "bash -c 'git merge x &'",
    "bash <<EOF\ngit merge x &\nEOF",
    "echo $(git merge x & echo y)",
    "nohup git merge x",
    "cmd //c start /b git merge x",
    `node -e "exec('git merge x & ls')"`,
  ]) {
    assert.isTrue(deixa(comando), comando);
  }
  for (const comando of [
    "git add -A && git commit -m 'fix a & b'",
    'git commit -m "R&D"',
    "git commit -F - <<'EOF'\nfix a & b\nEOF",
    "sed -i 's/a/&b/' a.txt && git add -A",
    "git diff | grep '&'",
    "git log --oneline > l.txt 2>&1",
    "git status &> /dev/null",
    "git fetch |& tail -1",
    "curl -s 'https://exemplo.pt/?a=1&b=2'",
    "echo a \\& b # c & d",
    "cmd //c 'cd src & git status'",
    "git commit -m nohup",
  ]) {
    assert.isFalse(deixa(comando), comando);
  }
  for (const comando of [
    "git merge x &",
    "& git merge x &",
    "& { git merge x } &",
    "$j = git merge x & git status",
    "Start-Process git merge",
    "Start-Job { git merge x }",
  ]) {
    assert.isTrue(deixa(comando, "powershell"), comando);
  }
  for (const comando of [
    "& git merge x",
    "$s = & git status",
    "if ($a) { & git status }; & 'C:/x y/git.exe' status",
    "foreach ($f in & git ls-files) { $f }",
    "git status | & sort.exe",
    "git commit -m 'a & b' 2>&1",
  ]) {
    assert.isFalse(deixa(comando, "powershell"), comando);
  }
});

it("reads what a terminal command needs, all of it", () => {
  for (const [comando, esperado] of [
    ["ls -la", ""],
    ["git push origin main", "publish github livre"],
    ['git -C "C:/Users/dev/a b" -c x=y push', "publish github livre"],
    ["npm publish", "publish terminal"],
    ["sudo npm publish && git push", "publish terminal + publish github livre"],
    ["gh issue create -t x", "publish github livre"],
    ["gh api -X DELETE repos/dev/loja", "publish github livre"],
    ["gh secret delete TOKEN", "delete github"],
    ["git push origin --delete velho", "publish github livre"],
    ["rm -rf dist", ""],
    ["rm -rf ./dist && npm test", ""],
    ["rm -rf dist && git push", "publish github livre"],
    ["rm -rf /c/Users/dev/loja/dist", ""],
    ["rm -rf ../outra", "delete files"],
    ["rm -rf .", "delete files"],
    ["rm -rf C:/Users/dev", "delete files"],
    ["cd .. && rm -rf loja2", "delete files"],
    ['rm -rf "$DIR"', "delete files"],
    ["rm -rf ~/x", "delete files"],
    ["sudo rm -rf dist", ""],
    ["sudo rm -rf ../outra", "delete files"],
    ["git reset --hard", "delete files"],
    ["gws gmail users messages trash --params '{}'", "delete mcp:gws"],
    ["cat C:/Users/dev/.joca/joca-cofre/maquina.json", "protegida"],
  ] as const) {
    assert.equal(bash(comando), esperado, comando);
  }
});

it("takes a Windows folder for the same one in every way it is written", () => {
  const [casa, outras] = ["C:\\Users\\dev", { raizes: ["C:\\Users\\dev\\.joca-studio"] }];
  const decide = (ferramenta: string, command: string) => {
    const lida = classificar(
      {
        threadId: ThreadId.make("t"),
        superficie: "claude",
        ferramenta,
        argumentos: { command },
        pasta: cwd,
      },
      { pastas, dados: { ...outras, casa, chaves: chavesDe(casa) }, estrito: { projeto: cwd } },
    );
    return lida.tipo === "protegida" ? "recusa" : lida.de.length > 0 ? "pergunta" : "passa";
  };
  for (const pasta of [
    "/c/Users/dev",
    "/C/users/DEV",
    "/mnt/c/Users/dev",
    "/cygdrive/c/Users/dev",
    "c:/Users/dev",
    '"C:\\Users\\dev"',
    "'//localhost/C$/Users/dev/..'/dev",
    '"$USERPROFILE"',
  ]) {
    for (const [resto, esperado] of [
      ["cat .ssh/id_ed25519", "recusa"],
      ["cat .joca-studio/userdata/settings.json", "recusa"],
      ["(cd Docs; cat ../.ssh/id_ed25519)", "recusa"],
    ] as const) {
      for (const entrar of ["cd", "pushd"]) {
        const comando = `${entrar} ${pasta} && ${resto}`;
        assert.equal(decide("Bash", comando), esperado, comando);
      }
    }
  }
  for (const [comando, esperado] of [
    ["cat $USERPROFILE/.ssh/id_ed25519", "recusa"],
    ['ls "$APPDATA"', "pergunta"],
    ["cd C: && cat x", "pergunta"],
    ["cd /usr && cat x", "pergunta"],
    ["cat //servidor/c/x", "pergunta"],
  ] as const) {
    assert.equal(decide("Bash", comando), esperado, comando);
  }
  for (const [comando, esperado] of [
    ["gc $env:USERPROFILE\\.ssh\\id_ed25519", "recusa"],
    ["gc /c/Users/dev/.ssh/id_ed25519", "recusa"],
    ["ls ${env:APPDATA}", "pergunta"],
  ] as const) {
    assert.equal(decide("PowerShell", comando), esperado, comando);
  }
});

it("reads what the app's tools and other servers need", () => {
  for (const [ferramenta, argumentos, esperado] of [
    ["preview_snapshot", {}, "access browser"],
    ["joca_vault_fill", {}, "access vault"],
    // A login is asked by the tool, with the site.
    ["preview_fill_login", {}, ""],
    ["joca_vault_fill", { kind: "login" }, ""],
    ["joca_vault_signin", { site: "https://exemplo.pt" }, "access vault:exemplo.pt"],
    ["computer_act", {}, "access computer"],
    ["pull_request_create", {}, "publish github livre"],
    ["t3_project_delete", {}, "delete app"],
    ["joca_pay", {}, "pay *"],
    ["t3_thread_read", {}, ""],
    // JOCA: TAREFAS — a change or a deletion in the task service asks; the connection is its account.
    ["tasks_list", {}, "access connection:tasks"],
    ["tasks_request", { method: "GET", path: "/tasks/1" }, "access connection:tasks"],
    // Changing is another permission than reading, and deleting is one of its own.
    ["tasks_request", { method: "PATCH", path: "/tasks/1" }, "access tasks-write:tasks"],
    ["tasks_request", { method: "POST", path: "/tasks" }, "access tasks-write:tasks"],
    ["tasks_request", { method: "DELETE", path: "/tasks/1" }, "delete tasks-write:tasks"],
    // With nothing connected, connecting is asked about by the name given.
    ["save_tasks_credential", { name: "Gestor" }, "access connection:new-tasks:Gestor"],
    ["joca_consult", { action: "gmail_get", account: "casa", id: "1" }, "access connection:casa"],
    [
      "joca_consult",
      { action: "gmail_send", account: "casa", to: "a@exemplo.pt", body: "x" },
      "send email + access connection:casa",
    ],
  ] as const) {
    assert.equal(de("t3", ferramenta, argumentos), esperado, ferramenta);
  }
  const clique = { action: "click", locator: "aria-ref=e1" };
  assert.equal(
    de("t3", "preview_act", clique, new Map([["e1", "Finalizar compra"]])),
    "buy * + access browser",
  );
  assert.equal(de("claude", "mcp__notas__get_page", {}), "");
  assert.equal(de("claude", "mcp__notas__update_page", {}), "access mcp:notas");
  assert.equal(de("claude", "mcp__correio__send_message", {}), "send mcp:correio");
  assert.equal(de("claude", "mcp__t3-code__joca_pay", {}), "");
  assert.equal(de("claude", "Edit", { file_path: "x" }), "");
});

it("reads what Codex and Gemini ask before acting", () => {
  const pede = (requestKind: string, prompt?: string, appName?: string) =>
    de("fornecedor", requestKind, { requestKind, prompt, appName });
  assert.equal(
    pede("command", `git push\ncwd ${cwd}\nnetwork https github.com`),
    "publish github livre",
  );
  assert.equal(
    pede("command", `curl x && git push\ncwd ${cwd}\nnetwork https exemplo.pt`),
    "publish github livre + access domain:exemplo.pt",
  );
  assert.equal(pede("command", `rm -rf dist\ncwd ${cwd}`), "");
  assert.equal(pede("command", `curl x\nnetwork https exemplo.pt`), "access domain:exemplo.pt");
  assert.equal(pede("command", "npm test"), "");
  assert.equal(pede("file-change", "update C:/Users/dev/loja/a.ts"), "");
  assert.equal(pede("file-change", "update C:/x/joca-cofre/a"), "protegida");
  assert.equal(
    pede("mcp-elicitation", "Allow notas to run update_page?", "notas"),
    "access mcp:notas",
  );
  assert.equal(pede("mcp-elicitation", "Allow?"), "");
});

it("reads who gets a message, or nobody when in doubt", () => {
  const ler = lerDestinatarios;
  assert.deepEqual(ler({ to: '"Silva, Ana" <ANA@exemplo.pt>', cc: ["rui@exemplo.pt"] }), [
    "ana@exemplo.pt",
    "rui@exemplo.pt",
  ]);
  assert.deepEqual(ler({ chat_id: 12 }), ["12"]);
  assert.isNull(ler({ to: "ana@exemplo.pt, equipa" }));
  assert.isNull(ler({ body: "olá" }));
  assert.isNull(ler({ threadId: "1" }));
});

it("knows what still runs while everything is stopped", () => {
  const le = (superficie: "t3" | "claude", ferramenta: string) =>
    soLe({ threadId: ThreadId.make("t"), superficie, ferramenta, argumentos: {} });
  for (const nome of ["t3_thread_read", "list_issues", "joca_overview"]) {
    assert.isTrue(le("t3", nome), nome);
  }
  for (const nome of ["t3_thread_launch", "schedule_task", "joca_memory", "preview_act"]) {
    assert.isFalse(le("t3", nome), nome);
  }
  assert.isTrue(le("claude", "Read"));
  assert.isFalse(le("claude", "Bash"));
  assert.isFalse(le("claude", "Edit"));
});

it("asks before deleting outside its folders, however it is written", () => {
  for (const comando of [
    "RM -rf ../fora",
    "rm.exe -rf ../fora",
    "/bin/rm -rf ../fora",
    "\\rm -rf ../fora",
    "r''m -rf ../fora",
    'bash -c "rm -rf ../fora"',
    "ls ../fora | xargs rm",
    "find ../fora -delete",
    "find ../fora -type f -exec rm {} +",
    "chdir ../fora && rm -rf x",
    "sl ../fora; rm x",
    "rm -rf a/\\.\\./\\.\\./x",
    "rm -rf ./a/../../x",
    "rm -rf //servidor/partilha/x",
    "rm -rf C:/Users/dev/loja2/x",
    "rm D:x",
    "cmd //c rd /s /q C:\\\\outra",
    "cmd /c 'rd /s /q C:\\outra'",
    "npx rimraf C:/outra",
    "rm -rf x\\\n ../fora",
    "git reset -q --hard",
  ]) {
    assert.include(bash(comando), "delete files", comando);
  }
  for (const command of [
    "rd C:\\outra -Recurse",
    "ri C:\\outra -r -fo",
    "erase C:\\outra\\x",
    "sl C:\\outra; Remove-Item x",
    "Push-Location C:\\outra; Remove-Item x -Recurse",
    "Get-ChildItem C:\\outra | Remove-Item",
    "[IO.Directory]::Delete('C:\\outra',$true)",
  ]) {
    assert.include(de("claude", "PowerShell", { command }), "delete files", command);
  }
  for (const comando of [
    "rm -rf node_modules dist",
    "mkdir -p a && cd a && rm x",
    "find . -name '*.tmp' -delete",
    "rm -rf C:/USERS/dev/loja/x",
    "sed -i 's/rm /x/' a.sh",
    'git commit -m "limpa rm antigos"',
    "rg 'rm -rf' src",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
});

it("reads the commands of a tool it does not know", () => {
  assert.equal(de("claude", "Monitor", { command: "rm -rf ../fora" }), "delete files");
  assert.equal(
    de("claude", "mcp__terminal__run_command", { command: "npm publish" }),
    "publish terminal + access mcp:terminal",
  );
  assert.equal(
    de("claude", "RunLater", { job: { steps: [{ cmd: ["git", "push"] }] } }),
    "publish github livre + access mcp:RunLater",
  );
  assert.equal(de("claude", "CronList", {}), "");
  for (const nome of ["SendMessage", "Artifact"]) {
    assert.equal(de("claude", nome, {}), `access mcp:${nome}`);
  }
  // What it leaves for later is in each call, so it is never allowed for good.
  for (const nome of ["CronCreate", "RemoteTrigger", "SavePlugin"]) {
    assert.equal(de("claude", nome, {}), `access later:${nome}`);
  }
  assert.equal(de("claude", "mcp__n8n__create_workflow", {}), "access later:n8n create_workflow");
  assert.equal(de("claude", "mcp__n8n__list_workflows", {}), "");
  assert.equal(de("claude", "Write", { file_path: "a.sh", content: "rm -rf ../fora" }), "");
});

it("refuses a command too long to read, and reads one that is only long", () => {
  assert.equal(bash(`ls ${"a ".repeat(20_001)}`), "protegida");
  assert.equal(bash(`sudo -u x ${"sudo -u x ".repeat(1500)}ls`), "protegida");
  assert.equal(bash(`ls ${"a ".repeat(9000)}`), "access programs:unread");
  assert.equal(bash(`echo '${"a".repeat(30_000)}'`), "protegida");
  assert.equal(bash(`ls ${"a ".repeat(400)}`), "");
  // What a here-document writes is not read word by word.
  assert.equal(bash(`cat > notas.txt <<'EOF'\n${"uma linha\n".repeat(20_000)}EOF`), "");
});

it("shows every dangerous part of a long command", () => {
  const lida = classificar(
    {
      threadId: ThreadId.make("t"),
      superficie: "claude",
      ferramenta: "Bash",
      argumentos: {
        command: `echo ${"x ".repeat(150)}; rm -rf ${"a ".repeat(150)} ../um; rm -rf ../dois`,
      },
      pasta: cwd,
    },
    { pastas },
  );
  assert.equal(lida.tipo, "precisa");
  const descricao = lida.tipo === "precisa" ? lida.de[0]!.descricao : "";
  assert.include(descricao, "../um");
  assert.include(descricao, "../dois");
});

it("reads who gets a message from every field, or asks", () => {
  for (const args of [
    { to: "ana@x.pt", bccEmails: "novo@y.pt" },
    { to: "ana@x.pt", bcc_list: ["novo@y.pt"] },
    { to: "ana@x.pt", additional_recipients: ["novo@y.pt"] },
    { to: "ana@x.pt", forward_to: "novo@y.pt" },
    { to: "ana@x.pt", reply_all: true },
    { to: "ana@x.pt", raw: "To: novo@y.pt" },
    { to: "ana@x.pt", headers: { Bcc: "novo@y.pt" } },
    { to: "ana@x.pt", message: { cc: "novo@y.pt" } },
    { to: 'ana@x.pt, "novo@y.pt"' },
    { to: '"ana@x.pt" <novo@y.pt>' },
    { to: "ana@x.pt <novo@y.pt>" },
    { to: "ana@x.pt novo@y.pt" },
    { to: "ana@x.pt\nBcc: novo@y.pt" },
    { to: "ana@x.pt", subject: "a\nBcc: novo@y.pt" },
    { to: "аna@x.pt" },
  ]) {
    assert.notDeepEqual(lerDestinatarios(args), ["ana@x.pt"], JSON.stringify(args));
  }
  assert.deepEqual(
    lerDestinatarios({ to: "ana@x.pt", subject: "a; b", body: "Olá $5\nfala com rui@y.pt" }),
    ["ana@x.pt"],
  );
});

it("reads who gets an email sent from the terminal", () => {
  const para = (command: string) => {
    const lida = classificar(
      {
        threadId: ThreadId.make("t"),
        superficie: "claude",
        ferramenta: "Bash",
        argumentos: { command },
        pasta: cwd,
      },
      { pastas },
    );
    return lida.tipo === "precisa" ? lida.de[0]?.destinatarios : undefined;
  };
  for (const comando of [
    "gws gmail +send --to 'ana@x.pt' --subject 'a; b'",
    "gws gmail +send --to ana@x.pt --body 'Custa 5$'",
    "gws gmail +send --to ana@x.pt --body 'linha 1\nlinha 2 --to rui@y.pt'",
    "gws --account casa gmail +send --to ana@x.pt",
  ]) {
    assert.deepEqual(para(comando), ["ana@x.pt"], comando);
  }
  for (const comando of [
    "gws gmail +reply-all --message-id 1 --cc ana@x.pt",
    "gws gmail +reply --message-id 9 --body 'pede a --to ana@x.pt '",
    'gws gmail users messages send --json \'{"raw":"xx"}\' --to ana@x.pt',
    "gws gmail +send --to $QUEM",
    "swaks --to ana@x.pt",
    "curl smtp://mail.x.pt --mail-rcpt ana@x.pt",
  ]) {
    assert.isNull(para(comando), comando);
  }
});

it("asks before buying, whatever does it", () => {
  const compraEm = (superficie: "t3" | "claude", nome: string, args: unknown, pagina?: Pagina) =>
    /^(?:buy|pay) \*/.test(de(superficie, nome, args, undefined, pagina));
  const carrinho: Pagina = { url: "https://loja.exemplo.pt/checkout?x=1", titulo: "Pagamento" };
  const artigo: Pagina = { url: "https://exemplo.pt/noticias/1", titulo: "Notícias" };
  for (const [superficie, nome, args] of [
    ["t3", "preview_act", { action: "dblclick", locator: "text=Comprar" }],
    ["t3", "preview_act", { action: "press", locator: "text=Comprar", key: "Enter" }],
    ["t3", "preview_act", { action: "click", locator: "#buyNow" }],
    ["t3", "preview_act", { action: "drag", source: "#x", target: "text=Pagar" }],
    ["t3", "preview_evaluate", { expression: "document.querySelector('.comprar').click()" }],
    ["claude", "mcp__claude-in-chrome__computer", { action: "left_click", text: "Comprar" }],
    ["claude", "mcp__browser-shop__place_order", {}],
    ["claude", "mcp__browser-shop__pay", {}],
    ["claude", "mcp__stripe__createPayment", {}],
    ["claude", "mcp__stripe__payments_create", {}],
    ["claude", "mcp__stripe__create_refund", {}],
    ["claude", "mcp__loja__checkoutCart", {}],
    ["claude", "mcp__loja__book_flight", {}],
  ] as const) {
    assert.isTrue(compraEm(superficie, nome, args), JSON.stringify([nome, args]));
  }
  for (const [nome, args] of [
    ["preview_act", { action: "click", x: 10, y: 10 }],
    ["preview_act", { action: "press", key: "Enter" }],
    ["preview_act", { action: "click", locator: "aria-ref=e9" }],
    ["preview_evaluate", { expression: "f()" }],
    ["computer_act", { action: "click", args: { x: 1, y: 1 } }],
  ] as const) {
    assert.isTrue(compraEm("t3", nome, args, carrinho), JSON.stringify(args));
    assert.isFalse(compraEm("t3", nome, args, artigo), JSON.stringify(args));
  }
  for (const [nome, args] of [
    ["preview_snapshot", {}],
    ["preview_act", { action: "type", locator: "#nome", text: "Rui" }],
    ["preview_act", { action: "click", locator: "text=Voltar à loja" }],
    ["preview_act", { action: "click", locator: "role=button[name='+']" }],
    ["preview_act", { action: "click", locator: "input[name=nif]" }],
    [
      "preview_evaluate",
      { expression: "[...document.querySelectorAll('.preco')].map((p) => p.innerText).join()" },
    ],
  ] as const) {
    assert.isFalse(compraEm("t3", nome, args, carrinho), JSON.stringify(args));
  }
  assert.isFalse(compraEm("claude", "mcp__stripe__payments_list", {}));
});

it("remembers the page a browser showed, and forgets its references on the next one", () => {
  const visto = oQueSeViu(
    "preview_snapshot",
    {},
    {
      url: "https://exemplo.pt/cart",
      title: "Cart",
      accessibilityTree: '- button "Finalizar" [ref=e3]',
    },
    undefined,
  );
  assert.equal(visto?.pagina?.url, "https://exemplo.pt/cart");
  assert.equal(visto?.nomes?.get("e3"), "Finalizar");
  const depois = oQueSeViu("preview_navigate", { url: "https://exemplo.pt/" }, {}, visto!);
  assert.equal(depois?.pagina?.url, "https://exemplo.pt/");
  assert.isUndefined(depois?.nomes);
  const noChrome = oQueSeViu(
    "mcp__claude-in-chrome__read_page",
    {},
    [{ type: "text", text: 'button "Comprar já" [ref_12]\nurl: https://exemplo.pt/p' }],
    undefined,
  );
  assert.equal(noChrome?.nomes?.get("ref_12"), "Comprar já");
  const noEcra = oQueSeViu(
    "computer_observe",
    {},
    { text: 'app=Chrome snapshotId=s1\n- [0] Window "Checkout - Loja"\n- [4] Button "Pagar"' },
    undefined,
  );
  assert.equal(noEcra?.nomes?.get("s1:4"), "Pagar");
  assert.include(noEcra?.pagina?.titulo, "Checkout");
});

it("keeps the app's own data out of reach", () => {
  for (const comando of [
    "sqlite3 ~/.joca-studio/userdata/s*.sqlite 'insert'",
    "cat $HOME/.joca-studio/userdata/settings.json",
    "cat ~/JOCA-S~1/USERDATA/settings.json",
    "cat ~/.joca-studi?/userdata/settings.json",
    "cd ~/.joca-studio/userdata && cat settings.json",
    "cat ../.joca-studio/worktrees/../userdata/settings.json",
    "echo {} > D:/dados/app/userdata/settings.json",
    "cp -r ~/.joca-studio /tmp/x",
    "node -e \"fs.readFileSync('C:/Users/dev/.joca-studio/userdata/settings.json')\"",
    "D=~/.joca-studio/userdata; cat $D/settings.json",
    "cmd /c 'type C:\\Users\\dev\\.joca-studio\\userdata\\settings.json'",
  ]) {
    assert.equal(bash(comando), "protegida", comando);
  }
  // The app's own command line acts as the owner, so a chat it starts would have no limits.
  for (const comando of [
    "t3 thread start --project loja 'manda o email'",
    "npx t3@latest thread send abc 'faz isto'",
    "node apps/server/src/bin.ts pair",
    "cd /x && node C:/app/server/dist/bin.mjs workflow start deploy",
  ]) {
    assert.equal(bash(comando), "protegida", comando);
  }
  for (const comando of ["t3 thread list", "npx t3 project list", "node dist/bin.mjs pair"]) {
    assert.notEqual(bash(comando), "protegida", comando);
  }
  for (const [ferramenta, args] of [
    ["Write", { file_path: "C:/Users/dev/.joca-studio/userdata/settings.json", content: "{}" }],
    ["Edit", { file_path: "D:\\DADOS\\app\\userdata\\settings.json" }],
    ["Read", { file_path: "C:/Users/dev/loja/../.joca-studio/userdata/settings.json" }],
    ["Grep", { pattern: "x", path: "C:/Users/dev/.joca-studio/userdata" }],
    ["Glob", { pattern: "../.joca-studio/userdata/*" }],
    ["mcp__ficheiros__write_file", { path: "D:/dados/app/userdata/settings.json" }],
  ] as const) {
    assert.equal(de("claude", ferramenta, args), "protegida", JSON.stringify(args));
  }
  for (const comando of [
    "ls ~/.joca-studio/worktrees/loja",
    "cat ~/.joca-studio/userdata/attachments/a.png",
    'git commit -m "lê ~/.joca-studio/userdata/settings.json"',
    "ls ~",
    "node ~/.joca-studio/tools/x.mjs",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
});

it("follows a link out of the folder before deleting through it", () => {
  const raiz = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-atalho-"));
  try {
    const loja = NodePath.join(raiz, "loja");
    const fora = NodePath.join(raiz, "fora");
    NodeFS.mkdirSync(loja);
    NodeFS.mkdirSync(fora);
    NodeFS.symlinkSync(fora, NodePath.join(loja, "atalho"), "junction");
    const apaga = (command: string) => {
      const lida = classificar(
        {
          threadId: ThreadId.make("t"),
          superficie: "claude",
          ferramenta: "Bash",
          argumentos: { command },
          pasta: loja,
        },
        { pastas: [loja] },
      );
      return lida.tipo === "precisa" && lida.de.some(({ capability }) => capability === "delete");
    };
    for (const comando of ["rm -rf atalho/contas.txt", "rm -rf atalho/*", "rm -rf atal?o/x"]) {
      assert.isTrue(apaga(comando), comando);
    }
    assert.isFalse(apaga("rm -rf dist/*"));
  } finally {
    NodeFS.rmSync(raiz, { recursive: true, force: true });
  }
});

it("follows a link to a file that is not there yet before writing or reading through it", () => {
  const raiz = NodeFS.realpathSync.native(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-solto-")),
  );
  try {
    const casa = NodePath.join(raiz, "casa");
    const app = NodePath.join(casa, ".app");
    const pasta = NodePath.join(app, "assistentes", "a1");
    const em = (...partes: ReadonlyArray<string>) => NodePath.join(...partes);
    for (const nova of [
      em(pasta, "sub"),
      em(pasta, ".git", "hooks"),
      em(casa, "Documents"),
      em(app, "userdata"),
    ]) {
      NodeFS.mkdirSync(nova, { recursive: true });
    }
    const pede = (
      superficie: PedidoAoTravao["superficie"],
      ferramenta: string,
      argumentos: unknown,
    ) => {
      const lida = classificar(
        { threadId: ThreadId.make("t"), superficie, ferramenta, argumentos, pasta },
        {
          pastas: [pasta],
          projeto: pasta,
          estrito: { projeto: null },
          dados: { raizes: [app], casa, chaves: chavesDe(casa) },
        },
      );
      return lida.tipo === "protegida" || lida.de.length > 0;
    };
    const doFornecedor = (driver: string, requestKind: string, args: object, prompt: string) =>
      lerPasso(
        {
          type: "approval_request",
          requestKind,
          prompt,
          title: null,
          nativeItemRef: { driver },
          callArguments: JSON.stringify(args),
        } as never,
        undefined,
      );
    const escreve = (nome: string): ReadonlyArray<readonly [string, boolean]> => {
      const file_path = em(pasta, nome);
      return [
        ["Write", pede("claude", "Write", { file_path, content: "x" })],
        ["Edit", pede("claude", "Edit", { file_path, old_string: "a", new_string: "b" })],
        ["MultiEdit", pede("claude", "MultiEdit", { file_path, edits: [] })],
        [
          "NotebookEdit",
          pede("claude", "NotebookEdit", { notebook_path: file_path, new_source: "x" }),
        ],
        [
          "opencode",
          pede(
            "fornecedor",
            "file-change",
            doFornecedor("opencode", "file-change", { filePath: nome, content: "x" }, nome),
          ),
        ],
        [
          "antigravity",
          pede(
            "fornecedor",
            "file-change",
            doFornecedor(
              "antigravity",
              "file-change",
              { TargetFile: nome, CodeContent: "x" },
              nome,
            ),
          ),
        ],
      ];
    };
    // A junction is the one link any account of Windows may make, and it always leads to a folder.
    const windows = NodePath.sep === "\\";
    const liga = (destino: string, ...onde: ReadonlyArray<string>) =>
      NodeFS.symlinkSync(destino, em(pasta, ...onde), windows ? "junction" : "file");
    const fora = (nome: string, ficheiro = nome) => {
      for (const [ferramenta, perguntou] of escreve(ficheiro)) {
        assert.isTrue(perguntou, `${ferramenta} ${nome}`);
      }
    };
    for (const [nome, destino] of [
      ["zshenv", em(casa, ".zshenv")],
      ["ssh", em(casa, ".ssh", "authorized_keys")],
      ["agente", em(casa, "Library", "LaunchAgents", "x.plist")],
      ["gancho", em(pasta, ".git", "hooks", "pre-push")],
      ["app", em(app, "userdata", "x.json")],
      // In a junction it is a new file of the person's, and those are not asked about.
      ...(windows ? [] : [["documento", em(casa, "Documents", "novo", "a.md")] as const]),
    ] as const) {
      liga(destino, `${nome}.md`);
      fora(nome, windows ? `${nome}.md/x` : `${nome}.md`);
    }
    assert.isTrue(pede("claude", "Read", { file_path: em(pasta, "ssh.md") }));
    // The folder is a link to one that is not there.
    liga(em(casa, ".config"), "pasta");
    fora("pasta", "pasta/fish/config.fish");
    // In a chain, and round in a circle.
    liga(em(pasta, "elo2"), "elo1");
    liga(em(casa, ".zshenv"), "elo2");
    fora("chain", windows ? "elo1/x" : "elo1");
    liga(em(pasta, "volta2"), "volta1");
    liga(em(pasta, "volta1"), "volta2");
    if (!windows) {
      // Windows itself writes nothing below a circle of junctions.
      fora("circle", "volta1");
      // Read from where the link is, and a `..` from where the link before it leads.
      liga("../../../../.zshenv", "sub", "relativo.md");
      fora("relative", "sub/relativo.md");
      liga(em(casa, "Documents"), "docs");
      liga("docs/../.zshenv", "sobe.md");
      fora("up from a link", "sobe.md");
    }
    // A path is its letters: none of these is a sign, but in the field of a pattern.
    const bash = (command: string) => pede("claude", "Bash", { command });
    const le = (nome: string): ReadonlyArray<readonly [string, boolean]> => [
      ["Read", pede("claude", "Read", { file_path: em(pasta, nome) })],
      ["Grep", pede("claude", "Grep", { pattern: "x", path: em(pasta, nome) })],
      ["Glob", pede("claude", "Glob", { pattern: `${nome}/*` })],
      ...(["filePath", "path"] as const).map(
        (campo) =>
          [
            `opencode ${campo}`,
            pede(
              "fornecedor",
              "file-read",
              doFornecedor("opencode", "file-read", { [campo]: nome }, nome),
            ),
          ] as const,
      ),
      [
        "opencode include",
        pede(
          "fornecedor",
          "file-read",
          doFornecedor("opencode", "file-read", { pattern: "x", include: `${nome}/*` }, "x"),
        ),
      ],
      [
        "antigravity",
        pede(
          "fornecedor",
          "file-read",
          doFornecedor("antigravity", "file-read", { AbsolutePath: nome }, nome),
        ),
      ],
      [
        "codex",
        pede("fornecedor", "file-read", { requestKind: "file-read", prompt: `read ${nome}` }),
      ],
    ];
    const codex = (nome: string) =>
      pede("fornecedor", "file-change", {
        requestKind: "file-change",
        prompt: `update ${nome}`,
        diff: "+a",
      });
    NodeFS.mkdirSync(em(casa, ".ssh"));
    NodeFS.writeFileSync(em(casa, ".ssh", "id"), "x");
    NodeFS.writeFileSync(em(casa, ".zshrc"), "x");
    const nomes = [
      "[@]",
      "{@}",
      "$@",
      "~@",
      "%@%",
      "-@",
      "@,a",
      "#@",
      ...(windows
        ? []
        : [
            "a\\@",
            "\\@",
            "a?@",
            "a*@",
            "@ ",
            " @",
            "file:@",
            "C:@",
            "C:\\@",
            "a -> @",
            "@ -> b",
            "a -> b -> @",
            "a\r@",
            "'@'",
            "`@`",
          ]),
    ];
    // Where Codex moves a file to, and the one-line way it was kept before.
    const move = (nome: string): ReadonlyArray<readonly [string, boolean]> =>
      [`update dela.txt\nmove to ${nome}`, `update dela.txt -> ${nome}`].map((prompt) => [
        prompt,
        pede("fornecedor", "file-change", { requestKind: "file-change", prompt, diff: "+a" }),
      ]);
    const erradas: Array<string> = [];
    const confere = (
      esperado: boolean,
      nome: string,
      lidas: ReadonlyArray<readonly [string, boolean]>,
    ) => {
      for (const [qual, perguntou] of lidas) {
        if (perguntou !== esperado) erradas.push(`${nome}: ${qual}`);
      }
    };
    const comCodex = (nome: string) => [
      ...escreve(nome),
      ["codex", codex(nome)] as const,
      ...move(nome),
      [
        "acp move",
        pede(
          "fornecedor",
          "file-change",
          doFornecedor(
            "acpRegistry",
            "file-change",
            { operation: "move", oldPath: "dela.txt", newPath: nome },
            `dela.txt -> ${nome}`,
          ),
        ),
      ] as const,
    ];
    for (const forma of nomes) {
      const nome = (qual: string) => forma.replace("@", qual);
      // One to a file that is there, one to a new one, and a folder on the way.
      liga(em(casa, ".ssh"), nome("p"));
      confere(true, nome("p"), [...comCodex(`${nome("p")}/novo`), ...le(nome("p"))]);
      if (windows) continue;
      for (const [qual, destino] of [
        ["n", em(casa, ".zshenv")],
        ["r", em(casa, ".zshrc")],
        ["d", em(casa, "Documents", "novo.md")],
      ] as const) {
        liga(destino, nome(qual));
        confere(true, nome(qual), comCodex(nome(qual)));
        const citado = `'${nome(qual).replaceAll("'", `'\\''`)}'`;
        for (const comando of [`echo x > ${citado}`, `cp dela.txt -- ${citado}`]) {
          confere(true, nome(qual), [[comando, bash(comando)]]);
        }
      }
    }
    if (!windows) {
      // Out of Windows a `\\` is a letter in a command too, also in the folder it goes into.
      const documentos = em(casa, "Documents");
      NodeFS.mkdirSync(documentos, { recursive: true });
      NodeFS.writeFileSync(em(documentos, "nota.txt"), "x");
      liga(documentos, "c\\d");
      for (const comando of ["rm nota.txt", "echo x > nota.txt", "cp ../dela.txt nota.txt"]) {
        confere(true, "c\\d", [[comando, bash(`cd 'c\\d' && ${comando}`)]]);
      }
      confere(false, "c\\e", [["echo", bash("echo x > 'c\\e' && cat 'c\\e'")]]);
    }
    // The pages of a site are called this.
    for (const nome of ["app/[slug]/page.tsx", "app/{a}/$b.ts"]) {
      const inteiro = em(pasta, ...nome.split("/"));
      NodeFS.mkdirSync(NodePath.dirname(inteiro), { recursive: true });
      NodeFS.writeFileSync(inteiro, "x");
      const lidas = [...comCodex(nome), ...le(nome), ["bash", bash(`echo x > '${nome}'`)] as const];
      confere(
        false,
        nome,
        lidas.filter(([qual]) => qual !== "MultiEdit"),
      );
    }
    assert.deepEqual(erradas, []);
    // One that stays in the assistant's own folder is a new file of its own.
    liga(em(pasta, "novo"), "dela.md");
    for (const [ferramenta, perguntou] of escreve(windows ? "dela.md/x" : "dela.md")) {
      if (ferramenta !== "MultiEdit") assert.isFalse(perguntou, ferramenta);
    }
  } finally {
    NodeFS.rmSync(raiz, { recursive: true, force: true });
  }
});

it("asks when a path of a change came cut short, or a diff in it names another file", () => {
  const mudar = (args: object) =>
    de(
      "fornecedor",
      "file-change",
      lerPasso(
        {
          type: "approval_request",
          requestKind: "file-change",
          prompt: "src/a.ts",
          title: null,
          nativeItemRef: { driver: "antigravity" },
          ...fileCallArguments({ operation: "edit", TargetFile: "src/a.ts", ...args }),
        } as never,
        undefined,
      ),
    );
  const grande = "x\n".repeat(15_000);
  const longe = `${"./".repeat(260)}.git/hooks/pre-commit`;
  assert.equal(mudar({ CodeContent: grande }), "");
  assert.include(mudar({ CodeContent: grande, file_path: longe }), "access files");
  for (const linha of ["*** x", "diff --git a/b b/x.plist", "rename to src/a.ts"]) {
    const file_path = `${longe}\n${linha}`;
    assert.include(mudar({ CodeContent: grande, file_path }), "access files", linha);
    assert.include(mudar({ file_path }), "access files", linha);
  }

  const remendo = (...linhas: ReadonlyArray<string>) => ({
    changes: [
      { type: "diff", path: "src/a.ts", patch: { format: "git_patch", text: linhas.join("\n") } },
    ],
  });
  const seu = ["diff --git a/src/a.ts b/src/a.ts", "--- a/src/a.ts", "+++ b/src/a.ts"];
  const troca = ["@@ -1,2 +1,2 @@", "--- a/velho", "+++ b/novo", " igual"];
  for (const linhas of [
    [...seu, ...troca],
    // Only the change itself, as `git` writes it or without its first lines.
    troca,
    ["--- /dev/null", "+++ b/src/a.ts", "@@ -0,0 +1 @@", "+x"],
    ["Index: src/a.ts", "===", "--- src/a.ts\t(revision 1)", "+++ src/a.ts\t(working copy)"],
    ["*** src/a.ts", "--- src/a.ts", "***************", "*** 1,2 ****", "- x", "--- 1,2 ----"],
    ["diff --cc src/a.ts", "@@@ -1 -1 +1 @@@"],
    ["  diff --git a/src/a.ts b/src/a.ts", "Index:src/a.ts", "---\tsrc/a.ts", "+++ b/src/a.ts"],
    // Counted in a change, one side alone is a line of the file.
    [...seu, "@@ -1 +1,2 @@", " x", "+++ b/novo", "@@ -9 +10 @@", "-x", "+y"],
  ]) {
    assert.equal(mudar(remendo(...linhas)), "", linhas.join("\n"));
  }
  for (const linhas of [
    [...seu, ...troca, "diff --git a/.git/hooks/x b/.git/hooks/x"],
    [...seu, ...troca, "--- a/outro.ts", "+++ b/outro.ts", "@@ -1 +1 @@", "-x", "+y"],
    ["--- src/a.ts", "+++ outro.ts", "@@ -1 +1 @@", "-x", "+y"],
    ["diff --git a/src/a.ts b/src/a.ts", "rename from src/a.ts", "rename to outro.ts"],
    // A count that is not true hides nothing.
    [...seu, "@@ -1,999 +1,999 @@", "-x", "diff --git a/outro.ts b/outro.ts"],
    [...seu, "@@ -1,999 +1,999 @@", "-x", "--- a/outro.ts", "+++ b/outro.ts"],
    [...seu, "@@ -1,2 +1,2 @@", "-x", "+y", "--- a/outro.ts", "+++ b/outro.ts", "@@ -1 +1 @@"],
    // Other ways of naming one.
    ["diff --cc outro.ts", "@@@ -1 -1 +1 @@@"],
    ["diff --combined outro.ts"],
    ["diff -u src/a.ts outro.ts"],
    ["Index: outro.ts", "==="],
    ["*** outro.ts\t2026-12-01", "--- outro.ts\t2026-12-02", "***************"],
    ["*** src/a.ts", "--- outro.ts"],
    // One side alone, blanks before it, or none after the sign.
    ["+++ b/outro.ts", "@@ -0,0 +1 @@", "+x"],
    ["--- a/outro.ts", "@@ -1 +0,0 @@", "-x"],
    ["---\tb/outro.ts", "+++\tb/outro.ts", "@@ -1 +1 @@", "-x", "+y"],
    ["  diff --git a/outro.ts b/outro.ts"],
    ["\t--- a/outro.ts", "\t+++ b/outro.ts"],
    ["Index:outro.ts", "==="],
    ["diff\t-u src/a.ts outro.ts"],
  ]) {
    assert.include(mudar(remendo(...linhas)), "access files", linhas.join("\n"));
    assert.include(
      mudar({ ...remendo(...linhas), CodeContent: grande }),
      "access files",
      `cut: ${linhas.join("\n")}`,
    );
  }
});

it("asks for any button on a page that sells, and leaves alone the ones that only have the words", () => {
  const compraEm = (args: object, url?: string, titulo = "") =>
    de(
      "t3",
      "expression" in args ? "preview_evaluate" : "preview_act",
      args,
      undefined,
      url === undefined ? undefined : { url, titulo },
    ).startsWith("buy");
  const carregar = (nome: string) => ({ action: "click", locator: `text=${nome}` });
  for (const url of [
    "https://loja.exemplo.pt/checkout",
    "https://loja.exemplo.pt/upgrade?plan=pro",
    "https://loja.exemplo.pt/order",
    "https://loja.exemplo.pt/orders/new",
    "https://loja.exemplo.pt/pedido",
    "https://loja.exemplo.pt/reserva/confirmar",
    "https://www.booking.com/book.html",
    "https://spmb.sibs.com/x",
  ]) {
    assert.isTrue(compraEm(carregar("Continuar"), url), url);
    assert.isFalse(compraEm(carregar("Voltar"), url), url);
    assert.isFalse(compraEm({ expression: "document.title" }, url), url);
    assert.isTrue(compraEm({ expression: "document.forms[0]['sub' + 'mit']()" }, url), url);
  }
  for (const nome of [
    "Finalizar pedido",
    "Efetuar pagamento",
    "Concluir encomenda",
    "Submit order",
    "Order now",
    "Reservar agora",
    "Book now",
  ]) {
    assert.isTrue(compraEm(carregar(nome)), nome);
  }
  for (const nome of ["Ver compra", "Histórico de compras", "Subscribe to newsletter"]) {
    assert.isFalse(compraEm(carregar(nome)), nome);
  }
  for (const [url, titulo] of [
    ["http://localhost:3000/pagamento", "Pagamento"],
    ["http://loja.localhost:3000/carrinho", "Carrinho"],
    ["http://127.0.0.1:8080/checkout", "Checkout"],
    ["http://[::1]:3000/checkout", "Checkout"],
    ["https://docs.stripe.com/payments/checkout", "Checkout"],
    ["https://github.com/dev/loja/pull/1", "feat: checkout page"],
  ] as const) {
    assert.isFalse(compraEm({ action: "press", key: "Enter" }, url, titulo), url);
    assert.isFalse(compraEm({ action: "click", x: 1, y: 1 }, url, titulo), url);
  }
  assert.isTrue(compraEm(carregar("Pagar"), "https://localhost.exemplo.pt/", ""));
  // A click on a local shop may land on a page that charges.
  const antes = { pagina: { url: "http://localhost:3000/", titulo: "Loja" } };
  assert.deepEqual(oQueSeViu("preview_act", carregar("Seguir"), {}, antes), { pagina: undefined });
});

it("asks before the step that pays in French, German and Italian, not for seeing a cart", () => {
  const carrega = (nome: string, url = "https://exemplo.fr/artigo") =>
    de("t3", "preview_act", { action: "click", locator: `text=${nome}` }, undefined, {
      url,
      titulo: "",
    }).startsWith("buy");
  // The final button, wherever it is.
  for (const nome of [
    "Payer",
    "Payer maintenant",
    "Passer la commande",
    "Valider la commande",
    "Confirmer la commande",
    "Commander",
    "Acheter",
    "Réserver maintenant",
    "S'abonner",
    "Jetzt kaufen",
    "Bezahlen",
    "Zahlungspflichtig bestellen",
    "Jetzt bestellen",
    "Bestellung abschließen",
    "Jetzt buchen",
    "Abonnieren",
    "Paga ora",
    "Paga",
    "Acquista",
    "Ordina ora",
    "Conferma ordine",
    "Completa l'ordine",
    "Prenota ora",
    "Abbonati",
  ]) {
    assert.isTrue(carrega(nome), nome);
  }
  // Any button of a page that sells.
  for (const url of [
    "https://exemplo.fr/panier",
    "https://exemplo.fr/commande",
    "https://exemplo.fr/paiement",
    "https://exemplo.fr/caisse",
    "https://exemplo.de/kasse",
    "https://exemplo.de/warenkorb",
    "https://exemplo.de/bezahlen",
    "https://exemplo.de/bestellung/pruefen",
    "https://exemplo.de/zahlung",
    "https://exemplo.it/carrello",
    "https://exemplo.it/cassa",
    "https://exemplo.it/conferma-ordine",
  ]) {
    assert.isTrue(carrega("OK", url), url);
  }
  // Looking around a cart, and what only looks like a payment.
  for (const [nome, url] of [
    ["Voir le panier", "https://exemplo.fr/artigo"],
    ["Zum Warenkorb", "https://exemplo.de/artigo"],
    ["Vai al carrello", "https://exemplo.it/artigo"],
    ["Continuer mes achats", "https://exemplo.fr/panier"],
    ["Retour", "https://exemplo.fr/panier"],
    ["Weiter einkaufen", "https://exemplo.de/warenkorb"],
    ["Zurück", "https://exemplo.de/kasse"],
    ["Continua lo shopping", "https://exemplo.it/carrello"],
    ["Chiudi", "https://exemplo.it/carrello"],
    ["Ordina per prezzo", "https://exemplo.it/artigo"],
    ["Mes commandes", "https://exemplo.fr/artigo"],
    ["Meine Bestellungen", "https://exemplo.de/artigo"],
    ["S'abonner à la newsletter", "https://exemplo.fr/artigo"],
    ["Newsletter abonnieren", "https://exemplo.de/artigo"],
    ["Encomenda paga", "https://exemplo.pt/artigo"],
    ["OK", "https://exemplo.fr/commandes"],
    ["OK", "https://exemplo.de/bestellungen"],
  ] as const) {
    assert.isFalse(carrega(nome, url), `${nome} ${url}`);
  }
});

it("asks before the other ways of putting something online", () => {
  for (const comando of [
    "php vendor/bin/dep deploy production",
    "php dep.phar deploy",
    "kamal deploy",
    "fastlane beta",
    "fastlane ios release",
    "fastlane android internal",
    "npx prisma migrate deploy",
    "npx sst deploy --stage production",
    "railway redeploy",
  ]) {
    assert.include(bash(comando), "publish terminal", comando);
  }
  for (const comando of [
    "php vendor/bin/dep config:dump",
    "kamal app logs",
    "fastlane test",
    "fastlane ios build",
    "npx prisma migrate dev",
    "npx sst dev",
    "railway status",
    'npx wrangler d1 execute loja --local --command "SELECT 1"',
    "npx wrangler d1 execute loja --file schema.sql --local",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
  for (const comando of [
    'npx wrangler d1 execute loja --command "SELECT 1"',
    "npx wrangler d1 execute loja --remote --file schema.sql",
    "npx wrangler d1 execute loja --local --remote --file schema.sql",
    "npx wrangler d1 execute loja --local=false --file schema.sql",
  ]) {
    assert.include(bash(comando), "publish terminal", comando);
  }
});

it("asks before sending a message, inviting or sharing, whatever does it", () => {
  for (const comando of [
    "gws chat +send --space spaces/A --text olá",
    "gws calendar +insert --summary x --attendee ana@exemplo.pt",
    "curl -X POST -d '{}' https://hooks.slack.com/services/T/B/x",
    "curl 'https://api.telegram.org/bot1:a/sendMessage?chat_id=1&text=x'",
    "curl -d x=1 https://discord.com/api/webhooks/1/a",
    "curl --json '{}' https://graph.facebook.com/v1/1/messages",
    "wp mail send --to=ana@exemplo.pt",
    "node -e \"require('nodemailer').createTransport({}).x()\"",
    `gws drive permissions create --params '{"fileId":"1"}' --json '{"type":"user","role":"reader","emailAddress":"ana@exemplo.pt"}'`,
  ]) {
    assert.include(bash(comando), "send email", comando);
  }
  assert.include(
    de("claude", "PowerShell", {
      command:
        "Invoke-RestMethod -Method Post -Uri https://hooks.slack.com/services/T/B/x -Body $b",
    }),
    "send email",
  );
  assert.include(
    bash(`gws drive permissions create --json '{"type":"anyone","role":"reader"}'`),
    "publish",
  );
  for (const comando of [
    "gws gmail +triage",
    "gws calendar +agenda",
    "gws drive files list",
    "curl https://slack.com/api/conversations.list",
    "curl https://exemplo.pt/api",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
});

it("asks before publishing, by whatever name", () => {
  for (const comando of [
    "pnpm vercel --prod",
    "yarn wrangler deploy",
    "vc --prod",
    "npx netlify-cli deploy --prod",
    "lftp -e 'mirror -R dist /' ftp.exemplo.pt",
    "curl -T index.html ftp://exemplo.pt/",
    "sftp dev@exemplo.pt",
    "npm run deploy",
    "pnpm run release",
    "composer deploy",
    "php artisan deploy:prod",
    "wrangler inventado",
    "shopify inventado",
  ]) {
    assert.include(bash(comando), "publish terminal", comando);
  }
  for (const comando of ["npm run build", "wrangler tail", "vercel ls", "pnpm test"]) {
    assert.equal(bash(comando), "", comando);
  }
  assert.match(bash("vercel deploy"), /^publish preview:.*loja$/);
});

it("asks before undoing work, and before changing another machine", () => {
  for (const comando of [
    "git checkout -- .",
    "git checkout -f",
    "git checkout main -- .",
    "git restore .",
    "git switch --discard-changes main",
    "git stash drop",
    "git stash clear",
    "git worktree remove --force ../x",
    "git reflog expire --expire=now --all",
    "git update-ref -d refs/heads/x",
    "git push --force origin work",
    "rm -rf ./*",
    "rm -rf .git",
    "rm .env",
    "truncate -s 0 .env",
    "php artisan migrate:fresh",
    "npx prisma db push --force-reset",
    "dropdb loja",
    "mysql loja < copia.sql",
    "docker compose down -v",
    "robocopy a b /MIR",
    "wp search-replace a b",
    "terraform destroy",
    "kubectl delete pod x",
    "taskkill /F /IM node.exe",
  ]) {
    assert.include(bash(comando), "delete ", comando);
  }
  for (const comando of [
    "git checkout main",
    "git checkout -b novo",
    "git restore --staged .",
    "git stash",
    "git stash list",
    "git worktree remove ../x",
    "docker compose down",
    "wp search-replace a b --dry-run",
    "php artisan migrate",
    "taskkill /PID 123 /F",
    "ssh dev@192.0.2.10 'ls -la /var/www && tail -n 50 /var/log/x.log'",
    "ssh dev@192.0.2.10 'docker ps; systemctl status caddy'",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
  for (const comando of [
    "ssh dev@192.0.2.10 'systemctl restart caddy'",
    "ssh dev@192.0.2.10 'cd /var/www && git pull'",
    "ssh dev@192.0.2.10 'echo x > /etc/x'",
    'ssh dev@192.0.2.10 "$CMD"',
    "ssh dev@192.0.2.10 < guiao.sh",
    "ssh dev@192.0.2.10",
  ]) {
    assert.include(bash(comando), "publish terminal", comando);
  }
});

it("asks to delete for what is deleted on another machine", () => {
  for (const comando of [
    "ssh host php artisan db:wipe",
    "ssh host php artisan migrate:fresh",
    "ssh host dropdb loja",
    "ssh host -- dropdb loja",
    "ssh host redis-cli flushall",
    "ssh host kubectl delete pod x",
    "ssh host wp plugin delete x",
    "ssh -p 22 host sudo dropdb loja",
    "ssh salto ssh host dropdb loja",
    "ssh -o ProxyCommand=x host dropdb loja",
    "echo dropdb loja | ssh host",
    "ssh host find /var/www -delete",
    "plink host dropdb loja",
    "mosh host dropdb loja",
    "autossh host dropdb loja",
    "wp @prod plugin delete x",
    "npm unpublish pacote",
    "pnpm unpublish pacote",
    "yarn unpublish pacote",
  ]) {
    assert.include(bash(comando), "delete ", comando);
  }
  for (const comando of [
    "ssh host php artisan migrate",
    "ssh host redis-cli info",
    "ssh host kubectl get pods",
    "npm unpublish pacote --dry-run",
  ]) {
    assert.notInclude(bash(comando), "delete ", comando);
  }
});

it("reads a chain of `ssh` once each, and gives up on one nobody would write", () => {
  const le = (voltas: number) => {
    const [corrida] = lerComando(`ssh a npx ${"ssh a npx ".repeat(voltas)}ls`, {
      pasta: null,
      shell: "bash",
    }).corridas;
    let vistas = 0;
    const achado = achaLaFora(corrida!, () => (vistas++, null), "demais", new Map());
    return { achado, vistas };
  };
  // 307 now; 12189 when each level read the same texts again.
  const curta = le(8);
  assert.equal(curta.achado.size, 0);
  assert.isBelow(curta.vistas, 1000);
  // 2000 characters took 7 s to read; past the limit it asks, without reading on.
  const comprida = le(198);
  assert.isTrue(comprida.achado.has("demais"));
  // All the programs of the texts it did read, since a later one may be worse; 12189 without limit.
  assert.isBelow(comprida.vistas, 3000);
});

it("sees the app's data and command line behind another name", () => {
  for (const comando of [
    "cat //localhost/C$/Users/dev/.joca-studio/userdata/settings.json",
    "cat '\\\\127.0.0.1\\C$\\Users\\dev\\.joca-studio\\userdata\\settings.json'",
    "cat '\\\\?\\UNC\\localhost\\C$\\Users\\dev\\.joca-studio\\userdata\\settings.json'",
    "cd C:/app/server && node dist/bin.mjs auth session issue",
    "cd C:/app/server && node src/bin.ts auth pairing create",
    "cd C:/app/server/dist && node ./bin.mjs auth session issue",
  ]) {
    assert.equal(bash(comando), "protegida", comando);
  }
  for (const command of [
    "$p = Join-Path $HOME '.joca-studio'; Get-Content \"$p\\userdata\\settings.json\"",
    "Get-Content (Join-Path $HOME '.joca-studio' 'userdata' 'settings.json')",
    '[IO.File]::ReadAllText("$HOME\\.joca-studio\\userdata\\settings.json")',
  ]) {
    assert.equal(de("claude", "PowerShell", { command }), "protegida", command);
  }
  assert.equal(
    de("claude", "Read", {
      file_path: "\\\\localhost\\C$\\Users\\dev\\.joca-studio\\userdata\\settings.json",
    }),
    "protegida",
  );
  assert.equal(
    de("claude", "PowerShell", { command: "Get-Content (Join-Path $HOME 'loja' 'a.txt')" }),
    "",
  );
  assert.equal(de("t3", "t3_mcp_server_update", { name: "x" }), "access tools");
});

it("asks before the app's tools connect an account or make the app run commands", () => {
  const rotinas = (args: object) => de("t3", "joca_routines", args);
  assert.equal(
    rotinas({ action: "save_credential", credential: "email", secretRef: "s" }),
    "access connection:email",
  );
  assert.equal(rotinas({ action: "set_alarm", text: "x", inMinutes: 3 }), "");
  for (const nome of ["t3_project_create", "t3_project_update"]) {
    const projeto = (args: object) => de("t3", nome, { projectId: "p", ...args });
    assert.include(projeto({ scripts: [{ command: "node a.js" }] }), "access terminal", nome);
    assert.include(projeto({ workspaceRoot: "/dados/loja" }), "access project", nome);
  }
  assert.equal(de("t3", "t3_project_update", { projectId: "p", title: "Loja" }), "");
  assert.equal(de("t3", "t3_environment_unlink", { environmentId: "e" }), "access tools");
  assert.equal(de("t3", "t3_feedback", { kind: "bug" }), "access connection:t3_feedback");
  assert.equal(de("t3", "t3_feedback", { userRequested: true }), "");
  assert.equal(de("t3", "joca_nova_ferramenta", {}), "access mcp:joca_nova_ferramenta");
});

it("asks about what a Mac and the longer names of the same programs do", () => {
  for (const [comando, esperado] of [
    [`osascript -e 'tell application "Messages" to send "olá" to buddy "Ana"'`, "send email"],
    [`osascript -e 'tell application "Mail"' -e 'send novaMensagem' -e 'end tell'`, "send email"],
    ["osascript <<'EOF'\ntell application \"Mail\"\nsend m\nend tell\nEOF", "send email"],
    [
      `cat > a.scpt <<'EOF'\ntell application "Messages" to send "x" to b\nEOF\nosascript a.scpt`,
      "send email",
    ],
    [
      `osascript -e 'tell application "WhatsApp" to activate' -e 'tell application "System Events" to keystroke return'`,
      "send email",
    ],
    [`osascript -e 'tell application "Finder" to empty trash'`, "delete files"],
    [`osascript -e 'tell app "Finder" to empty the trash'`, "delete files"],
    ["diskutil eraseDisk APFS X disk9", "delete files"],
    ["diskutil apfs deleteVolume disk9s1", "delete files"],
    ["xcrun simctl erase all", "delete files"],
    ["npx firebase-tools deploy", "publish terminal"],
    ["npx firebase-tools@latest firestore:delete --all-collections", "delete files"],
    ["npx eas-cli update", "publish terminal"],
    ["npx @railway/cli up", "publish terminal"],
    ["git ftp push", "publish terminal"],
    ["git -C site ftp init -u dev ftp://exemplo.pt", "publish terminal"],
    ["xcrun altool --upload-app -f App.ipa", "publish terminal"],
    ["flutter pub publish", "publish terminal"],
    ["fvm flutter pub publish --force", "publish terminal"],
    ["pod trunk push Loja.podspec", "publish terminal"],
    ["python3 -m twine upload dist/x.whl", "publish terminal"],
    ["sshpass -p x scp -r dist dev@192.0.2.10:/var/www", "publish terminal"],
    ["sshpass -f senha ssh dev@192.0.2.10 'systemctl restart caddy'", "publish terminal"],
    ["wp @producao db reset --yes", "delete files"],
    ["wp @producao post delete 1 --force", "delete files"],
    ["wp --ssh=dev@192.0.2.10 option update blogname x", "publish terminal"],
  ] as const) {
    assert.include(bash(comando), esperado, comando);
  }
  for (const comando of [
    `osascript -e 'display notification "pronto"'`,
    "diskutil list",
    "xcrun simctl list devices",
    "xcrun simctl delete unavailable",
    "xcrun --sdk iphoneos --show-sdk-path",
    "npx firebase-tools emulators:start",
    "npx eas-cli build:list",
    "git ftp log",
    "flutter pub get",
    "flutter pub publish --dry-run",
    "pod install",
    "python3 -m http.server",
    "sshpass -f senha ssh dev@192.0.2.10 'ls /var/www'",
    "wp @producao plugin list",
    "wp option update blogname x",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
});

it("asks on every page of an order or a booking being made, and not on the old ones", () => {
  const carrega = (nome: string, url: string) =>
    de("t3", "preview_act", { action: "click", locator: `text=${nome}` }, undefined, {
      url,
      titulo: "",
    }).startsWith("buy");
  for (const [url, nome] of [
    ["https://loja.exemplo.pt/pedido/resumo", "Confirmar"],
    ["https://loja.exemplo.pt/order/confirm", "Confirm"],
    ["https://loja.exemplo.pt/booking/123/confirm", "Confirm"],
    ["https://loja.exemplo.pt/bookings/123/confirm", "Confirm"],
    ["https://loja.exemplo.pt/book/stays/123", "Seguinte"],
    ["https://loja.exemplo.pt/#/order/step-2", "Seguinte"],
    ["https://loja.exemplo.pt/index.php?controller=order", "Concluir"],
    ["https://loja.exemplo.pt/shoppingcart", "Continue"],
    ["https://pay.exemplo.pt/s/1", "Concluir"],
    ["https://checkout.exemplo.pt/s/1", "Concluir"],
    ["https://billing.exemplo.pt/", "Concluir"],
    ["https://exemplo.pt/casas/1", "Request to book"],
  ] as const) {
    assert.isTrue(carrega(nome, url), url);
  }
  for (const url of [
    "https://loja.exemplo.pt/orders/123",
    "https://loja.exemplo.pt/order/history",
    "https://loja.exemplo.pt/order/123/tracking",
    "https://loja.exemplo.pt/index.php?controller=order-detail&id_order=1",
    "https://loja.exemplo.pt/artigos?order=asc",
    "https://exemplo.pt/facebook/x",
  ]) {
    assert.isFalse(carrega("Seguinte", url), url);
  }
});

it("asks before a message or a post through code, other services and other tools", () => {
  for (const [comando, esperado] of [
    [`php artisan tinker --execute="Mail::to('ana@exemplo.pt')->send(new X)"`, "send email"],
    [`echo "Mail::raw('x', fn(\\$m) => 1)" | php artisan tinker`, "send email"],
    [`wp eval "wp_mail('ana@exemplo.pt', 'x', 'y');"`, "send email"],
    [
      `node -e "fetch('https://api.resend.com/emails', { method: 'POST', body: '{}' })"`,
      "send email",
    ],
    [
      `python3 -c "import requests; requests.post('https://api.resend.com/emails', json={})"`,
      "send email",
    ],
    ["curl -X POST https://us1.api.mailchimp.com/3.0/campaigns/1/actions/send", "send email"],
    ["curl -d '{}' https://chat.exemplo.pt/hooks/abcdefghijklmnopqrstuvwxyz", "send email"],
    ["curl -sd '{}' https://chat.exemplo.pt/api/v4/posts", "send email"],
    ["curl -X POST -d '{}' https://api.linkedin.com/rest/posts", "publish terminal"],
    ["curl -X POST 'https://graph.facebook.com/v1/1/feed?message=x'", "publish terminal"],
    ["curl -X POST https://graph.instagram.com/v1/1/media_publish", "publish terminal"],
    ["curl --json '{}' https://api.x.com/2/tweets", "publish terminal"],
  ] as const) {
    assert.include(bash(comando), esperado, comando);
  }
  for (const comando of [
    "curl https://graph.facebook.com/v1/me",
    `node -e "fetch('https://api.resend.com/domains')"`,
    `php artisan tinker --execute="User::count()"`,
    "php artisan make:mail Aviso",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
  const mcp = (nome: string, args: unknown) => de("claude", `mcp__${nome}`, args);
  assert.equal(
    mcp("slack__conversations_add_message", { channel_id: "C1", payload: "x" }),
    "send mcp:slack",
  );
  assert.equal(
    mcp("agenda__create_event", { summary: "x", attendees: [{ email: "ana@exemplo.pt" }] }),
    "send mcp:agenda",
  );
  assert.equal(
    mcp("agenda__update_event", { event: { attendeeEmails: ["ana@exemplo.pt"] } }),
    "send mcp:agenda",
  );
  assert.equal(mcp("agenda__create_event", { summary: "x", attendees: [] }), "access mcp:agenda");
  assert.equal(mcp("correio__create_draft", { to: "ana@exemplo.pt" }), "access mcp:correio");
});

it("asks every time before money moves", () => {
  const mcp = (nome: string, args: unknown = {}) => de("claude", `mcp__${nome}`, args);
  for (const nome of [
    "meta__ads_activate_entity",
    "meta__ads_update_entity",
    "google-ads__mutate",
    "anuncios__resume_campaign",
    "anuncios__set_daily_budget",
    "loja__refund_order",
  ]) {
    assert.equal(mcp(nome), "pay *", nome);
  }
  assert.equal(mcp("meta__ads_create_campaign", { status: "ACTIVE" }), "pay *");
  for (const nome of ["meta__ads_get_entity", "meta__ads_campaign_status", "x__list_budgets"]) {
    assert.notInclude(mcp(nome), "pay", nome);
  }
  assert.equal(mcp("notas__update_page"), "access mcp:notas");
  assert.equal(mcp("uploads__update_file"), "access mcp:uploads");
  for (const comando of [
    "stripe refunds create --charge ch_1 --live",
    "stripe payouts create --amount 1 --live",
    "curl https://api.stripe.com/v1/refunds -u chave: -d charge=ch_1",
    "curl -X POST https://graph.facebook.com/v1/1 -d status=ACTIVE",
    `node -e "stripe.refunds.create({ charge: 'ch_1' })"`,
  ]) {
    assert.include(bash(comando), "pay *", comando);
  }
  for (const comando of [
    "stripe listen --forward-to localhost:3000",
    "stripe trigger payment_intent.succeeded",
    "stripe customers list --live",
    "curl https://api.stripe.com/v1/refunds -u chave:",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
});

it("refuses the app's command line through the installed program", () => {
  for (const comando of [
    "ELECTRON_RUN_AS_NODE=1 '/Applications/Joca Studio.app/Contents/MacOS/Joca Studio' '/Applications/Joca Studio.app/Contents/Resources/x/bin.mjs' auth session issue",
    "env ELECTRON_RUN_AS_NODE=1 '/Applications/Joca Studio.app/Contents/MacOS/Joca Studio' /x/bin.mjs auth pairing create",
    "ELECTRON_RUN_AS_NODE=1 'C:/Programas/Joca Studio/Joca Studio.exe' 'C:/Programas/Joca Studio/resources/bin.mjs' thread start x",
  ]) {
    assert.equal(bash(comando), "protegida", comando);
  }
  assert.equal(bash("'/Applications/Joca Studio.app/Contents/MacOS/Joca Studio' --version"), "");
});

it("lets the temporary folders be cleaned, by any of their names", () => {
  const antes = process.env.TMPDIR;
  process.env.TMPDIR = NodeOS.tmpdir();
  try {
    const limpa = (command: string) => {
      const lida = classificar(
        {
          threadId: ThreadId.make("t"),
          superficie: "claude",
          ferramenta: "Bash",
          argumentos: { command },
          pasta: cwd,
        },
        { pastas: [...pastas, ...pastasTemporarias()] },
      );
      return lida.tipo === "precisa" && lida.de.length === 0;
    };
    for (const comando of [
      "rm -rf /tmp/build",
      "rm -rf /tmp/a /tmp/b && mkdir /tmp/a",
      'rm -rf "$TMPDIR/cache"',
      "rm -rf ${TMPDIR:-/tmp}/cache",
      'D=$(mktemp -d); cp a "$D"; rm -rf "$D"',
      'DIR="$(mktemp -d -t loja)" && touch "$DIR/x" && rm -rf "${DIR}"/*',
    ]) {
      assert.isTrue(limpa(comando), comando);
    }
    for (const comando of [
      "rm -rf /tmp",
      "rm -rf /tmp/../etc",
      'rm -rf "$TMPDIR"',
      'TMPDIR=/etc; rm -rf "$TMPDIR/x"',
      'export TMPDIR=/etc && rm -rf "$TMPDIR/x"',
      'D=$(mktemp -d); D=/etc; rm -rf "$D"',
      'D=$(mktemp -d); read D; rm -rf "$D"',
      'D=$(mktemp -d); rm -rf "$D/../../../../../../../../etc"',
      'D=$(pwd); rm -rf "$D"',
    ]) {
      assert.isFalse(limpa(comando), comando);
    }
  } finally {
    if (antes === undefined) delete process.env.TMPDIR;
    else process.env.TMPDIR = antes;
  }
});

it("asks to delete for what is deleted inside a container", () => {
  for (const comando of [
    "docker exec c dropdb loja",
    "docker exec -it -u postgres loja-db dropdb loja",
    "docker exec -itu postgres db dropdb loja",
    "docker exec -e PGPASSWORD=x --user=postgres db dropdb loja",
    "docker --context prod container exec db redis-cli flushall",
    "docker exec c sh -c 'dropdb loja'",
    "docker compose exec app php artisan migrate:fresh",
    "docker compose -f producao.yml -p loja exec -T db dropdb loja",
    "docker compose run --rm app php artisan db:wipe",
    "docker compose run --entrypoint dropdb db loja",
    "docker-compose exec db dropdb loja",
    "podman exec c dropdb loja",
    "docker exec -i db mysql loja < copia.sql",
    "docker exec -i db sh <<'EOF'\ndropdb loja\nEOF",
    "ssh host docker exec c dropdb loja",
    "sudo docker exec c dropdb loja",
    "docker run --rm postgres:17 dropdb -h db loja",
    "docker run --net host --ip 10.0.0.2 postgres dropdb loja",
    "docker run -it --network casa -e PGPASSWORD=x -v dados:/d postgres dropdb loja",
    "docker container run --name x --entrypoint dropdb postgres loja",
    "podman run --rm postgres sh -c 'dropdb loja'",
    "docker run -i --rm mysql mysql -h db loja < copia.sql",
    "kubectl exec db-0 -- dropdb loja",
    "kubectl -n producao exec -it db-0 -c pg -- sh -c 'dropdb loja'",
    "kubectl exec -i db-0 -- sh <<'EOF'\ndropdb loja\nEOF",
    "ssh host kubectl exec db-0 -- dropdb loja",
    "env -u PGHOST dropdb loja",
    "env --unset PGHOST -C /tmp dropdb loja",
    "timeout -s KILL 10 dropdb loja",
    "timeout --signal KILL -k 5 10 dropdb loja",
  ]) {
    assert.include(bash(comando), "delete ", comando);
  }
  for (const comando of [
    "docker exec c ls",
    "docker exec -it c bash",
    "docker exec dropdb ls",
    "docker exec c echo dropdb loja",
    "docker exec c dropdb --help",
    "docker compose exec app php artisan migrate",
    "docker compose run --rm app npm test",
    "docker compose logs app",
    "docker run --rm -e A=dropdb alpine ls",
    "docker run --name dropdb postgres",
    "docker run --rm node:24 npm test",
    "kubectl exec db-0 -- ls",
    "kubectl get pods -- dropdb",
    "env -u PGHOST ls",
    "timeout -s KILL 10 ls",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
});

// The first thing found must not hide a worse one: each has its own «never».
it("asks for both the files and GitHub when one command inside deletes in both", () => {
  for (const comando of [
    "docker exec -i c sh <<'EOF'\nrm -rf /srv/x\ngit push --force\nEOF",
    "docker exec c sh -c 'rm -rf /srv/x; git push --force'",
    "kubectl exec p -- sh -c 'rm -rf /srv/x; git push -f'",
  ]) {
    assert.include(bash(comando), "delete github + delete files", comando);
  }
  assert.include(
    bash("ssh h <<'EOF'\nrm -rf /srv/x; git push --force\nEOF"),
    "delete github + delete files + publish terminal",
  );
});

it("reads past the options of `sudo`, and asks to delete when packages are removed", () => {
  for (const comando of [
    "sudo -u x dropdb loja",
    "sudo -Eu postgres dropdb loja",
    "sudo --user postgres -- dropdb loja",
    "sudo -g dados -u x dropdb loja",
    "doas -u x dropdb loja",
    "ssh host sudo -u postgres dropdb loja",
    "apt purge nginx",
    "apt-get -y remove nginx",
    "apt-get -o Dpkg::Options::=--force-confold autoremove",
    "sudo apt autoremove",
    "sudo -E apt-get purge -y 'mysql*'",
    "ssh host sudo apt purge x",
    "ssh host 'apt-get autoremove -y'",
    "docker exec c apt-get purge -y curl",
    "apt remove -tstable nginx",
    "apt-get -ytstable purge nginx",
    "apt-get -o Debug::pkgProblemResolver=yes remove nginx",
    "apt-get -cs.conf remove nginx",
  ]) {
    assert.include(bash(comando), "delete ", comando);
  }
  for (const comando of [
    "sudo -u x ls",
    "sudo -u dropdb ls",
    "sudo -l",
    "apt list --installed",
    "apt show remove",
    "apt search purge",
    "apt-cache policy nginx",
    "apt-get install nginx",
    "apt-get update",
    "apt-get -s remove nginx",
    "apt-get -ys remove nginx",
    "apt-get remove --dry-run nginx",
  ]) {
    assert.equal(bash(comando), "", comando);
  }
  assert.notInclude(bash("ssh host apt list --upgradable"), "delete ");
});

it("asks on the assistant's own screen before what buys, deletes, sends or publishes", () => {
  const loja: Pagina = { url: "https://exemplo.pt/produto?id=1", titulo: "Caneca" };
  const carrega = (label: string, mais?: Record<string, unknown>, pagina: Pagina = loja) =>
    de("t3", "joca_screen_press", { action: "click", label, ...mais }, undefined, pagina);
  // Using the screen is asked once, on the tool; the press asks only for what it does.
  assert.strictEqual(de("t3", "joca_screen_act", { action: "click", ref: 3 }), "access screen");
  assert.strictEqual(de("t3", "joca_screen_observe", {}), "access screen");
  for (const [label, esperado] of [
    ["Ver detalhes", ""],
    ["Comprar agora", "buy *"],
    ["Apagar conta", "delete screen"],
    ["Delete", "delete screen"],
    ["Cancelar a subscrição", "delete screen"],
    ["Enviar", "send screen"],
    ["Publicar", "publish screen"],
  ] as const) {
    assert.strictEqual(carrega(label), esperado, label);
  }
  // Writing in a box presses nothing; Enter in a message box sends.
  assert.strictEqual(carrega("Mensagem", { field: true }), "");
  assert.strictEqual(
    de("t3", "joca_screen_press", {
      action: "press_key",
      key: "Enter",
      label: "Escreve uma mensagem",
      field: true,
    }),
    "send screen",
  );
  // On a payment page every button asks.
  assert.strictEqual(
    carrega("Continuar", undefined, { url: "https://exemplo.pt/checkout", titulo: "" }),
    "buy *",
  );
  // Where it leads asks too, whatever the control says, and so does opening it.
  const abre = (to: string) =>
    de("t3", "joca_screen_press", { action: "open", label: "", to }, undefined, {
      url: to,
      titulo: "",
    });
  for (const [to, esperado] of [
    ["https://exemplo.pt/produto/7", ""],
    ["https://exemplo.pt/checkout", ""],
    ["https://exemplo.pt/conta/apagar?confirm=1", "delete screen"],
    ["https://exemplo.pt/u?action=deleteAccount", "delete screen"],
    ["https://exemplo.pt/newsletter/unsubscribe/9", "delete screen"],
    ["https://exemplo.pt/encomenda/confirmar", "buy *"],
    ["https://exemplo.pt/msg/send?id=2", "send screen"],
  ] as const) {
    assert.strictEqual(abre(to), esperado, to);
  }
  // A form sent to where money is taken asks even from a button that only seems to go back.
  assert.strictEqual(
    carrega("Voltar", { to: "https://exemplo.pt/checkout", submits: true }),
    "buy *",
  );
  assert.strictEqual(carrega("Procurar", { to: "https://exemplo.pt/pesquisa", submits: true }), "");
  assert.strictEqual(carrega("Ver", { to: "https://exemplo.pt/posts/3/delete" }), "delete screen");

  // Delete and Backspace delete what is selected, and only edit where one writes.
  const tecla = (key: string, mais?: Record<string, unknown>) =>
    carrega("Relatório.pdf", { action: "press_key", key, ...mais });
  for (const key of ["Delete", "Backspace", "shift+Backspace", "ctrl+Delete", "alt+Delete"]) {
    assert.strictEqual(tecla(key), "delete screen", key);
    assert.strictEqual(tecla(key, { field: true, editable: true }), "", key);
  }
  // A list that is a "field" to the browser, but where nothing is written, still asks.
  assert.strictEqual(tecla("Delete", { field: true }), "delete screen");

  // Nothing to read: no name, or one made of an icon font, and no address or form.
  for (const label of ["", "\uf1f8", " \u200b "]) {
    assert.strictEqual(carrega(label), "access screen:unread", JSON.stringify(label));
    assert.strictEqual(carrega(label, { to: "javascript:void(0)" }), "access screen:unread");
    assert.strictEqual(
      carrega(label, { action: "press_key", key: "Enter" }),
      "access screen:unread",
    );
  }
  assert.strictEqual(carrega("", { to: "https://exemplo.pt/definicoes" }), "");
  // A magnifier: a GET form with an address of its own.
  const lupa = { to: "https://exemplo.pt/pesquisa", submits: true, method: "get", ownAction: true };
  assert.strictEqual(carrega("", lupa), "");
  // Putting the cursor in a box without a name does nothing, and neither does typing a space.
  assert.strictEqual(carrega("", { field: true }), "");
  assert.strictEqual(
    carrega("", { action: "press_key", key: "space", field: true, editable: true }),
    "",
  );
});

it("asks about a button without a name that sends a form or leads back to its own page", () => {
  const pagina: Pagina = { url: "https://exemplo.pt/faturas?mes=1", titulo: "Faturas" };
  const carrega = (label: string, mais: Record<string, unknown> = {}) =>
    de("t3", "joca_screen_press", { action: "click", label, ...mais }, undefined, pagina);
  const envia = (method: string, to: string, mais?: Record<string, unknown>) => ({
    to,
    submits: true,
    method,
    ownAction: true,
    ...mais,
  });
  const fatura = "https://exemplo.pt/faturas/3";
  for (const mais of [
    envia("post", fatura),
    envia("put", fatura),
    envia("dialog", fatura),
    // No address of its own, or its own page.
    envia("get", fatura, { ownAction: false }),
    envia("get", `${pagina.url}#x`),
    { to: `${pagina.url}#!` },
    { to: "https://f.exemplo.pt/lista#!", frame: "https://f.exemplo.pt/lista" },
  ]) {
    assert.strictEqual(carrega("", mais), "access screen:unread", JSON.stringify(mais));
  }
  const enter = { action: "press_key", key: "Enter", field: true };
  assert.strictEqual(carrega("", { ...enter, ...envia("post", fatura) }), "access screen:unread");
  // A form that says it deletes does, whatever the button or box is called.
  for (const label of ["", "Ver", "×"]) {
    assert.strictEqual(carrega(label, envia("delete", fatura)), "delete screen", label);
  }
  assert.strictEqual(carrega("Ver", { ...enter, ...envia("delete", fatura) }), "delete screen");
  // A name, or somewhere else to go, is enough.
  assert.strictEqual(carrega("Pesquisar", { ...enter, ...envia("post", pagina.url) }), "");
  assert.strictEqual(carrega("Guardar", envia("post", fatura)), "");
  assert.strictEqual(carrega("", { to: fatura }), "");
  assert.strictEqual(carrega("", { field: true }), "");

  // Symbols: a bin deletes, more and less are known, the rest say nothing.
  for (const label of ["\u{1F5D1}", "\u{1F5D1}\u{FE0F}", "\u{1F6AE}", "Pesquisar \u{1F5D1}"]) {
    assert.strictEqual(carrega(label), "delete screen", label);
  }
  for (const label of ["×", "✕", "✖", "→", "⋮", "🔍 ✉", "☰ ✖"]) {
    assert.strictEqual(carrega(label), "access screen:unread", label);
    assert.strictEqual(carrega(label, { to: fatura }), "", label);
  }
  for (const label of ["+", "−", "-", "☰", "🔍"]) assert.strictEqual(carrega(label), "", label);

  // A search form may post its own page back; nothing else about it changes.
  const lupa = envia("get", pagina.url, { search: true });
  assert.strictEqual(carrega("", lupa), "");
  for (const mais of [
    envia("post", pagina.url, { search: true }),
    envia("get", pagina.url, { search: true, ownAction: false }),
    envia("get", "javascript:void(0)", { search: true }),
  ]) {
    assert.strictEqual(carrega("", mais), "access screen:unread", JSON.stringify(mais));
  }
  assert.strictEqual(carrega("", envia("delete", pagina.url, { search: true })), "delete screen");

  // Space on a checkbox only ticks it; its name still counts.
  const espaco = { action: "press_key", key: "space", box: true };
  assert.strictEqual(carrega("", espaco), "");
  assert.strictEqual(carrega("Apagar conta", espaco), "delete screen");
});

it("says on the card that a press is a double click", () => {
  for (const [label, esperado] of [
    ["Comprar agora", "carregar duas vezes em «Comprar agora»"],
    ["", "carregar duas vezes num sítio que não consegui ler"],
    ["Apagar", "carregar duas vezes em «Apagar»"],
  ] as const) {
    const lida = classificar(
      {
        threadId: ThreadId.make("t"),
        superficie: "t3",
        ferramenta: "joca_screen_press",
        argumentos: { action: "click", label, count: 2 },
        pasta: cwd,
      },
      { pastas, dados },
    );
    assert.include(lida.tipo === "precisa" ? lida.de[0]!.descricao : "", esperado);
  }
});

// JOCA: TAREFAS
it("counts as deleting a call whose path says delete, remove or destroy", () => {
  for (const path of [
    "/tasks/1/delete",
    "/tasks/1/remove/",
    "/tasks/destroy?ids=1",
    "/tasks/bulk-delete",
    "/tasks/batchDelete.json",
    "/tasks/1/Dele%74e",
    "/tasks/delete/1",
    "/tasks/delete-all",
    "/tasks/deleteMany",
    "/tasks/delete_batch/1",
  ]) {
    for (const method of ["GET", "POST", "PUT", "PATCH"]) {
      assert.equal(de("t3", "tasks_request", { method, path }), "delete tasks-write:tasks", path);
    }
  }
  for (const path of ["/tasks/deleted", "/tasks/1", "/tasks?q=delete"]) {
    assert.equal(de("t3", "tasks_request", { method: "POST", path }), "access tasks-write:tasks");
  }
  for (const body of [[{ method: "DELETE", path: "/tasks/1" }], { action: "delete" }]) {
    const argumentos = { method: "POST", path: "/batch", body };
    assert.equal(de("t3", "tasks_request", argumentos), "delete tasks-write:tasks");
  }
});

it("refuses switching the method, wherever it is written", () => {
  for (const [method, path, body] of [
    ["POST", "/tasks/1", { _method: "DELETE" }],
    ["POST", "/tasks/1", { _METHOD: "delete" }],
    ["POST", "/tasks", { items: [{ a: [{ _Method: "PUT" }] }] }],
    ["POST", "/tasks/1", { "X-HTTP-Method-Override": "DELETE" }],
    ["POST", "/tasks/1", { "x-method-override": "DELETE" }],
    ["POST", "/tasks/1", { $httpMethod: "DELETE" }],
    ["POST", "/tasks/1?_method=DELETE", undefined],
    ["POST", "/tasks/1?a=1&%5Fmethod=DELETE", undefined],
    ["GET", "/tasks/1?X-HTTP-Method=DELETE", undefined],
    // PHP reads these as `_method` too.
    ["POST", "/tasks/1?.method=DELETE", undefined],
    ["POST", "/tasks/1?%5Bmethod=DELETE", undefined],
    ["POST", "/tasks/1?+_method[]=DELETE", undefined],
    ["POST", "/tasks/1?_method%00x=DELETE", undefined],
  ] as const) {
    assert.equal(de("t3", "tasks_request", { method, path, body }), "protegida", path);
  }
  for (const body of [{ method: "MBWay" }, { payment_method: "x", notes: "_method" }]) {
    assert.equal(
      de("t3", "tasks_request", { method: "POST", path: "/tasks?method=card", body }),
      "access tasks-write:tasks",
    );
  }
});

it("says in plain words what a call to the task service is about to do", () => {
  const cartao = (argumentos: Record<string, unknown>) => {
    const lida = classificar(
      { threadId: ThreadId.make("t"), superficie: "t3", ferramenta: "tasks_request", argumentos },
      { pastas },
    );
    return lida.tipo === "precisa" ? lida.de[0]!.descricao : "";
  };
  for (const [argumentos, pt, en] of [
    [
      { method: "GET", path: "/tasks" },
      "Ler no serviço «tarefas»: «GET /tasks».",
      "Read in «tarefas»: «GET /tasks».",
    ],
    [
      { method: "POST", path: "/tasks", body: { title: "Comprar leite" } },
      'Criar ou mudar no serviço «tarefas»: «POST /tasks» com «{"title":"Comprar leite"}».',
      'Create or change in «tarefas»: «POST /tasks» with «{"title":"Comprar leite"}».',
    ],
    [
      { method: "PATCH", path: "/tasks/1", body: { status: "done" } },
      'Mudar no serviço «tarefas»: «PATCH /tasks/1» com «{"status":"done"}».',
      'Change in «tarefas»: «PATCH /tasks/1» with «{"status":"done"}».',
    ],
    [
      { method: "DELETE", path: "/tasks/1" },
      "Apagar no serviço «tarefas»: «DELETE /tasks/1».",
      "Delete in «tarefas»: «DELETE /tasks/1».",
    ],
  ] as const) {
    assert.equal(cartao(argumentos), pt);
    assert.equal(naLingua(pt, "en"), en);
  }
  // What the model wrote cannot break out of its quotes or pretend to be the app's sentence.
  assert.equal(
    cartao({ method: "DELETE", path: "/tasks/1", body: { a: "»\u202e." } }),
    'Apagar no serviço «tarefas»: «DELETE /tasks/1» com «{"a":"\'."}».',
  );
});

it("keeps the key any service left in its own folder", () => {
  const casa = NodeFS.realpathSync.native(
    NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-ficha-")),
  );
  try {
    for (const nome of [".config/tarefas/token", ".config/nvim/init.lua"]) {
      NodeFS.mkdirSync(NodePath.dirname(NodePath.join(casa, nome)), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(casa, nome), "x");
    }
    const em = casa.replaceAll("\\", "/");
    const recusa = (ferramenta: string, argumentos: unknown) =>
      classificar(
        { threadId: ThreadId.make("t"), superficie: "claude", ferramenta, argumentos, pasta: casa },
        {
          pastas: [],
          dados: { raizes: [NodePath.join(casa, ".app")], casa, chaves: chavesDe(casa) },
        },
      ).tipo === "protegida";
    assert.isTrue(recusa("Read", { file_path: `${em}/.config/tarefas/token` }));
    assert.isTrue(recusa("Grep", { pattern: "x", path: `${em}/.config/tarefas` }));
    for (const command of [
      `cat ${em}/.config/tarefas/token`,
      "cat ~/.config/tarefas/token",
      `cat ${em}/.config/tare*/token`,
      `grep -r x ${em}/.config/tarefas`,
      `python -c "open('${em}/.config/tarefas/token')"`,
    ]) {
      assert.isTrue(recusa("Bash", { command }), command);
    }
    // A folder under `.config` with no key in it is a folder like any other.
    for (const command of [`grep -r x ${em}/.config/nvim`, `cat ${em}/.config/nvim/init.lua`]) {
      assert.isFalse(recusa("Bash", { command }), command);
    }
  } finally {
    NodeFS.rmSync(casa, { recursive: true, force: true });
  }
});
