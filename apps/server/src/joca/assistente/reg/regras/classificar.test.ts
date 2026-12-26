// JOCA: REG
import { assert, describe, it } from "@effect/vitest";
import { ThreadId } from "@t3tools/contracts";

import type { PedidoAoTravao } from "../tipos.ts";
import {
  classificar,
  classificarPedidoDoFornecedor,
  FERRAMENTAS_COM_APROVACAO_PROPRIA,
} from "./classificar.ts";

const threadId = ThreadId.make("thread:joca");
const claude = (ferramenta: string, argumentos: unknown): PedidoAoTravao => ({
  threadId,
  superficie: "claude",
  ferramenta,
  argumentos,
});
const t3 = (ferramenta: string, argumentos: unknown): PedidoAoTravao => ({
  threadId,
  superficie: "t3",
  ferramenta,
  argumentos,
});
const tipo = (pedido: PedidoAoTravao, nomes?: ReadonlyMap<string, string>) =>
  classificar(pedido, nomes)?.tipo ?? null;

describe("classificar on Claude", () => {
  it("reads publications and deletions from terminal commands", () => {
    assert.strictEqual(tipo(claude("Bash", { command: "git push origin main" })), "publish");
    assert.strictEqual(tipo(claude("Bash", { command: "rm -rf build" })), "delete");
    assert.strictEqual(tipo(claude("Bash", { command: "git push origin --delete old" })), "delete");
    assert.strictEqual(tipo(claude("PowerShell", { command: "Remove-Item x" })), "delete");
    assert.strictEqual(tipo(claude("Bash", { command: "npm publish" })), "publish");
    assert.strictEqual(tipo(claude("Bash", { command: "ls -la" })), null);
  });

  it("asks for every gws send, trash and delete, and lets labels and archive go", () => {
    const gws = (command: string) => classificar(claude("Bash", { command }));
    for (const [command, kind] of [
      ["gws gmail +send --to a@b.pt --subject x --body y", "send"],
      ["gws-trabalho gmail +reply --message-id 1 --body ok", "send"],
      ['gws gmail users drafts send --json \'{"id":"r1"}\'', "send"],
      ['gws gmail users messages trash --params \'{"userId":"me","id":"1"}\'', "delete"],
      ["gws gmail users threads delete --params '{}'", "delete"],
      [
        'gws gmail users messages batchModify --json \'{"ids":["1"],"addLabelIds":["TRASH"]}\'',
        "delete",
      ],
      ['gws drive files delete --params \'{"fileId":"x"}\'', "delete"],
    ] as const) {
      assert.deepInclude(gws(command), { tipo: kind, pedirSempre: true }, command);
    }
    for (const command of [
      'gws gmail users messages batchModify --json \'{"ids":["1"],"removeLabelIds":["INBOX","UNREAD"]}\'',
      'gws gmail users messages modify --json \'{"addLabelIds":["Label_3"],"removeLabelIds":["TRASH"]}\'',
      "gws gmail users messages untrash --params '{}'",
      "gws gmail users drafts create --json '{}'",
      "gws gmail +triage",
    ]) {
      assert.isNull(gws(command), command);
    }
  });

  it("reads the owner's connections by tool name", () => {
    assert.strictEqual(tipo(claude("mcp__claude_ai_Gmail__send_message", { to: "a" })), "send");
    assert.strictEqual(tipo(claude("mcp__claude_ai_Gmail__get_message", { id: "1" })), null);
    assert.strictEqual(tipo(claude("mcp__trypost__publish-post-tool", { id: "1" })), "publish");
    assert.strictEqual(tipo(claude("mcp__trypost__preview-post-tool", { id: "1" })), null);
    assert.strictEqual(tipo(claude("mcp__claude_ai_Gmail__trash_message", { id: "1" })), "delete");
    assert.strictEqual(tipo(claude("mcp__loja__checkout", {})), "buy");
    assert.strictEqual(tipo(claude("mcp__banco__make_payment", {})), "pay");
  });

  it("leaves Joca Studio's own tools to the /mcp brake", () => {
    assert.strictEqual(
      tipo(claude("mcp__t3-code__preview_act", { action: "click", locator: "text=Comprar" })),
      null,
    );
    assert.strictEqual(tipo(claude("mcp__t3-code__pull_request_create", {})), null);
  });

  it("protects the rules and limits files from anything but reading", () => {
    const regras = "C:/Users/x/.joca-studio-t3/userdata/joca-reg/regras.json";
    assert.strictEqual(tipo(claude("Write", { file_path: regras, content: "{}" })), "proteger");
    assert.strictEqual(
      tipo(
        claude("Bash", { command: "echo '{}' > ~/.joca-studio-t3/userdata/joca-reg/limites.json" }),
      ),
      "proteger",
    );
    assert.strictEqual(tipo(claude("Read", { file_path: regras })), null);
    assert.strictEqual(
      tipo(
        claude("Bash", {
          command: "echo '{}' > ~/.joca-studio-t3/userdata/joca-cofre/maquina.json",
        }),
      ),
      "proteger",
    );
  });

  // Cut or half cleaned here, nobody after could tell where the secret ends.
  it("describes a command as it was written, for whoever keeps it to clean", () => {
    const command = `git push https://ana:Zq9(inventadoH@exemplo.pt/${"x".repeat(400)}.git`;
    assert.strictEqual(classificar(claude("Bash", { command }))?.descricao, `Bash: ${command}`);
  });
});

describe("classificar on Joca Studio's tools", () => {
  it("knows the card payment, which asks the owner itself (COFRE-SRV)", () => {
    assert.strictEqual(tipo(t3("joca_pay", { amount: "12.50" })), "pay");
    assert.isTrue(FERRAMENTAS_COM_APROVACAO_PROPRIA.has("joca_pay"));
  });

  it("knows which T3 tools publish or delete", () => {
    assert.strictEqual(tipo(t3("pull_request_create", { title: "x" })), "publish");
    assert.strictEqual(tipo(t3("t3_project_delete", { projectId: "p" })), "delete");
    assert.strictEqual(tipo(t3("list_issues", {})), null);
  });

  it("sees a buy click through the snapshot's name for the ref", () => {
    const nomes = new Map([["e7", "Encomendar"]]);
    assert.strictEqual(
      tipo(t3("preview_act", { action: "click", locator: "aria-ref=e7" }), nomes),
      "buy",
    );
    assert.strictEqual(tipo(t3("preview_act", { action: "click", locator: "aria-ref=e7" })), null);
    assert.strictEqual(
      tipo(t3("preview_act", { action: "click", locator: "text=Pagar agora" })),
      "buy",
    );
    assert.strictEqual(
      tipo(t3("preview_act", { action: "click", locator: "text=Ver detalhes" })),
      null,
    );
    assert.strictEqual(
      tipo(t3("preview_act", { action: "type", locator: "aria-ref=e7", text: "x" }), nomes),
      null,
    );
  });
});

describe("classificarPedidoDoFornecedor", () => {
  it("reads commands by terminal patterns and the rest by name", () => {
    assert.strictEqual(
      classificarPedidoDoFornecedor({ requestKind: "command", prompt: "rm -rf ~/x" }),
      "delete",
    );
    assert.strictEqual(
      classificarPedidoDoFornecedor({ requestKind: "permission", appName: "send_message" }),
      "send",
    );
    assert.strictEqual(
      classificarPedidoDoFornecedor({ requestKind: "command", prompt: "ls" }),
      null,
    );
  });
});
