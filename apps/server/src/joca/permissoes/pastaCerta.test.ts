/** Scripts and tasks are read where they run: after an «always», and for payments in YOLO mode. */
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";

import { bash, by, comPlataforma, DEV, montar, normal } from "./testkit.ts";

const COBRA = `await new Stripe(chave).paymentIntents.create({ amount: 1000 });`;
const pacote = (scripts: Record<string, string>, name = "x") => JSON.stringify({ name, scripts });

/** A project with an harmless script at the top, and others by the same name in its packages. */
const projeto = Effect.gen(function* () {
  const { arrancar, chat, pastaCom } = yield* montar;
  const fileSystem = yield* FileSystem.FileSystem;
  const { pasta, escrever } = yield* pastaCom({
    "a.mjs": "1",
    "a.txt": "1",
    "b.sh": "ls",
    "pnpm-workspace.yaml": "packages:\n  - pacotes/*\n",
    "package.json": pacote({ test: "vitest run", x: "node a.mjs", w: "node a.mjs" }),
    Makefile: "x:\n\tnode a.mjs\n",
  });
  yield* fileSystem.makeDirectory(`${pasta}/pacotes/web`, { recursive: true });
  yield* fileSystem.makeDirectory(`${pasta}/pacotes/api`);
  const web = "pacotes/web";
  yield* escrever(`${web}/a.mjs`, `import { rmSync } from "node:fs";\nrmSync("${DEV}/velha");`);
  yield* escrever(`${web}/b.sh`, "npm publish");
  yield* escrever(`${web}/Makefile`, "x:\n\tnpm publish\n");
  yield* escrever(
    `${web}/package.json`,
    pacote({ test: "vitest run", x: "node a.mjs", w: "npm publish" }, "@loja/web"),
  );
  yield* escrever("pacotes/api/package.json", pacote({ test: "vitest run" }, "api"));
  return { arrancar, chat, pasta, escrever };
});

it.effect("after an «always», a script is read in the folder where it runs", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { arrancar, chat, pasta } = yield* projeto;
      const { regras, responder } = yield* arrancar;
      const la = (command: string, ferramenta = "Bash") =>
        regras
          .decidir({ ...bash(chat, command), ferramenta, pasta })
          .pipe(Effect.map(({ _tag }) => _tag));
      for (const command of ["node a.mjs", "npm test"]) {
        if ((yield* la(command)) === "Pedir") yield* responder(chat, "chat");
        assert.equal(yield* la(command), "Permitir", command);
      }

      const errados: Array<string> = [];
      for (const command of [
        "npm --prefix pacotes/web run w",
        "npm run w --prefix pacotes/web",
        "npm --prefix=pacotes/web run x",
        "npm -C pacotes/web run w",
        "npm run w -w @loja/web",
        "npm run w --workspace=pacotes/web",
        "npm run w --workspaces",
        "pnpm -C pacotes/web w",
        "pnpm --dir pacotes/web run x",
        "pnpm --filter @loja/web w",
        "pnpm --filter ./pacotes/web run w",
        "pnpm --filter '*' run w",
        "pnpm -F web run w",
        "pnpm -r run w",
        "yarn --cwd pacotes/web w",
        "yarn workspace @loja/web w",
        "yarn workspaces run w",
        "bun --cwd pacotes/web run w",
        "bun run --filter @loja/web w",
        "make -C pacotes/web x",
        "env -C pacotes/web node a.mjs",
        "(cd pacotes/web && npm run w)",
        "pushd pacotes/web && npm run x",
        "cd pacotes && cd web && bash b.sh",
        'bash -c "cd pacotes/web && node a.mjs"',
        "cd pacotes/web; npm run w",
        // Nobody can tell which folder that is.
        'npm --prefix "$ONDE" run w',
        'cd "$ONDE" && npm run x',
        "npm --prefix $(cat a.txt) run x",
      ]) {
        const como = yield* la(command);
        if (como === "Permitir") errados.push(command);
        if (como === "Pedir") yield* responder(chat, "decline");
      }
      for (const command of [
        "Set-Location pacotes/web; npm run w",
        "sl pacotes/web; node a.mjs",
        "Push-Location pacotes/web; npm run x",
        "Start-Process npm -ArgumentList 'run w' -WorkingDirectory pacotes/web",
      ]) {
        const como = yield* la(command, "PowerShell");
        if (como === "Permitir") errados.push(command);
        if (como === "Pedir") yield* responder(chat, "decline");
      }
      // What was allowed goes on, there and in the packages.
      for (const command of [
        "npm test",
        "pnpm test",
        "pnpm test -- --run a",
        "npm run x",
        "bash b.sh",
        "cd . && npm test",
        "cd pacotes/web && npm test",
        "npm --prefix pacotes/web test",
        "pnpm --filter api test",
        "pnpm -r test",
        "git status",
        "cat pacotes/web/a.mjs",
      ]) {
        if ((yield* la(command)) !== "Permitir") errados.push(`asks: ${command}`);
      }
      assert.deepEqual(errados, []);
    }),
  ),
);

it.effect("YOLO: a payment is followed through folders, imports and values, and nothing else", () =>
  comPlataforma(
    Effect.gen(function* () {
      const { arrancar, pasta, escrever } = yield* projeto;
      const { permissoes, regras } = yield* arrancar;
      const web = "pacotes/web";
      const longo = `// ${"a ".repeat(120_000)}\n`;
      for (const [nome, texto] of Object.entries({
        "paga.mjs": COBRA,
        "um.mjs": `import { b } from "./dois.js";`,
        "dois.ts": `export { b } from "./tres";`,
        "tres/index.ts": COBRA,
        "exige.cjs": `const { b } = require("./paga.mjs");`,
        "corre.mjs": `import { execSync } from "node:child_process";\nexecSync("node paga.mjs");`,
        "morada.mjs": `const BASE = "https://api.stripe.com";\nconst onde = BASE + "/v1/charges";\nawait fetch(onde, { method: "POST" });`,
        "pedacos.mjs": `const CASA = "stripe.com";\nawait fetch(\`https://api.\${CASA}/v1/payment_intents\`, { method: "POST" });`,
        "um.py": "from dois import cobrar\ncobrar()",
        "dois.py": "import stripe\ndef cobrar():\n    stripe.Charge.create(amount=1)",
        "roda.mjs": `import "./volta.mjs";`,
        "volta.mjs": `import "./roda.mjs";\nconsole.log(1);`,
        "longo.mjs": `${longo}console.log(1);`,
        "cobrar-clientes.mjs": `${longo}console.log(1);`,
        "longo-stripe.mjs": `${longo}import Stripe from "stripe";`,
        "publica.mjs": `import { execSync } from "node:child_process";\nexecSync("npm publish");`,
        "package.json": pacote({ cobrar: "node paga.mjs", publicar: "npm publish" }, "@loja/web"),
      })) {
        if (nome === "tres/index.ts") {
          const fileSystem = yield* FileSystem.FileSystem;
          yield* fileSystem.makeDirectory(`${pasta}/${web}/tres`);
        }
        yield* escrever(`${web}/${nome}`, texto);
      }
      yield* permissoes.definirYolo({ threadId: normal, on: true, by });
      const la = (command: string) =>
        regras
          .decidir({ ...bash(normal, command), pasta })
          .pipe(Effect.map(({ _tag }) => _tag !== "Permitir"));
      const errados: Array<string> = [];
      for (const command of [
        `cd ${web} && npm run cobrar`,
        `npm --prefix ${web} run cobrar`,
        "pnpm --filter @loja/web cobrar",
        "pnpm -r cobrar",
        `cd ${web} && node um.mjs`,
        `node ${web}/um.mjs`,
        `cd ${web} && node exige.cjs`,
        `cd ${web} && node corre.mjs`,
        `cd ${web} && node morada.mjs`,
        `cd ${web} && node pedacos.mjs`,
        `cd ${web} && python um.py`,
        `cd ${web} && node longo-stripe.mjs`,
        `cd ${web} && node cobrar-clientes.mjs`,
      ]) {
        if (!(yield* la(command))) errados.push(`does not ask: ${command}`);
      }
      for (const command of [
        `cd ${web} && npm run publicar`,
        `cd ${web} && node publica.mjs`,
        `cd ${web} && node roda.mjs`,
        // Too long to be read, and nothing in it speaks of paying.
        `cd ${web} && node longo.mjs`,
        "node nao-esta-ca.mjs",
        "npm publish",
        `rm -rf ${DEV}/velha`,
        "git push origin main",
      ]) {
        if (yield* la(command)) errados.push(`asks: ${command}`);
      }
      assert.deepEqual(errados, []);
    }),
  ),
);
