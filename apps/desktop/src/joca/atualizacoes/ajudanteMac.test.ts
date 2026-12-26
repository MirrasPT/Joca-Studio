// oxlint-disable effecttsgo/node-builtin-import -- corre o guião a sério, com `ps` e `open` falsos.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { describe, expect, it } from "vite-plus/test";

import { AJUDANTE_MAC } from "./ajudanteMac.ts";
import { falhaDoAjudante } from "./resultadoAjudante.ts";

describe("AJUDANTE_MAC", () => {
  it("fecha a app pelo PID que ela passou, primeiro com TERM e depois com KILL", () => {
    expect(AJUDANTE_MAC).toContain('PID="$JOCA_PID"');
    expect(AJUDANTE_MAC).toContain('kill -TERM "$PID"');
    expect(AJUDANTE_MAC).toContain('kill -KILL "$PID"');
    expect(AJUDANTE_MAC.indexOf('kill -TERM "$PID"')).toBeLessThan(
      AJUDANTE_MAC.indexOf('kill -KILL "$PID"'),
    );
    expect(AJUDANTE_MAC).toContain("espera_fechar 60");
  });

  it("nunca procura processos por nome nem padrão", () => {
    for (const proibido of ["pkill", "killall", "pgrep"]) {
      expect(AJUDANTE_MAC).not.toContain(proibido);
    }
  });

  it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "volta a abrir a app quando desiste por ainda haver processos dela abertos",
    () => {
      const raiz = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-ajudante-"));
      try {
        const app = NodePath.join(raiz, "Joca Studio.app");
        const falso = (nome: string, corpo: string) =>
          NodeFS.writeFileSync(NodePath.join(raiz, nome), `#!/bin/sh\n${corpo}\n`, {
            mode: 0o755,
          });
        falso("ps", `echo "${app}/Contents/MacOS/Joca Studio servidor.mjs"`);
        falso("open", `echo aberta >> "${raiz}/abertas"`);
        falso("sleep", "exit 0");
        NodeFS.writeFileSync(NodePath.join(raiz, "ajudante.sh"), AJUDANTE_MAC);

        const resultado = NodeChildProcess.spawnSync(
          "/bin/bash",
          [NodePath.join(raiz, "ajudante.sh")],
          {
            encoding: "utf8",
            env: {
              PATH: `${raiz}:/usr/bin:/bin`,
              // Um PID que não existe: a app já fechou.
              JOCA_PID: "999999",
              JOCA_APP: app,
              JOCA_NOVA: NodePath.join(raiz, "nova.app"),
              JOCA_DE: "1.0.0",
              JOCA_PARA: "1.0.1",
              JOCA_COPIAS: NodePath.join(raiz, "copias"),
              JOCA_DADOS: NodePath.join(raiz, "dados"),
              JOCA_CASA: raiz,
              JOCA_ELECTRON_DADOS: NodePath.join(raiz, "electron"),
              JOCA_REABRIR_ENV: "",
            },
          },
        );

        expect(resultado.stdout).toContain("nada mudou");
        expect(NodeFS.readFileSync(NodePath.join(raiz, "abertas"), "utf8")).toBe("aberta\n");
        expect(resultado.status).toBe(1);
        // A app lê ao abrir a linha que o guião escreveu.
        const registo = NodeFS.readFileSync(NodePath.join(raiz, "copias", "registo.tsv"), "utf8");
        expect(falhaDoAjudante(registo, { de: "1.0.0", para: "1.0.1", desde: 0 })).toEqual({});
      } finally {
        NodeFS.rmSync(raiz, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "darwin")(
    "copia as rotinas e a memória, que vivem ao lado dos dados",
    () => {
      const raiz = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-ajudante-"));
      try {
        const memoria = NodePath.join(raiz, "casa", "joca", "memoria");
        NodeFS.mkdirSync(memoria, { recursive: true });
        NodeFS.mkdirSync(NodePath.join(raiz, "casa", "userdata"));
        NodeFS.writeFileSync(NodePath.join(memoria, "notas.md"), "nota");
        const funcao = /^copiar_dados\(\) \{\n[\s\S]*?^\}$/m.exec(AJUDANTE_MAC)?.[0];
        const resultado = NodeChildProcess.spawnSync(
          "/bin/bash",
          ["-uc", `diz() { :; }\n${funcao}\ncopiar_dados "$COPIA"`],
          {
            env: {
              PATH: "/usr/bin:/bin",
              DADOS: NodePath.join(raiz, "casa", "userdata"),
              CASA: NodePath.join(raiz, "casa"),
              ELECTRON_DADOS: NodePath.join(raiz, "nenhuma"),
              COPIA: NodePath.join(raiz, "copia"),
            },
          },
        );
        expect(resultado.status).toBe(0);
        expect(
          NodeFS.readFileSync(NodePath.join(raiz, "copia", "joca", "memoria", "notas.md"), "utf8"),
        ).toBe("nota");
      } finally {
        NodeFS.rmSync(raiz, { recursive: true, force: true });
      }
    },
  );

  it.skipIf(HostProcess.Platform.defaultValue() !== "darwin").each([
    ["o ajudante", AJUDANTE_MAC],
    [
      "o atualizar-mac.sh",
      NodeFS.readFileSync(
        NodePath.join(import.meta.dirname, "../../../../../joca/scripts/atualizar-mac.sh"),
        "utf8",
      ),
    ],
  ])("%s recusa uma pasta ligada a um disco que não está lá, sem começar a cópia", (_, guiao) => {
    const raiz = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-ajudante-"));
    try {
      const ligacao = NodePath.join(raiz, "casa", "memoria");
      NodeFS.mkdirSync(NodePath.join(raiz, "casa", "userdata"), { recursive: true });
      NodeFS.symlinkSync(NodePath.join(raiz, "disco-desligado"), ligacao);
      const funcao = /^copiar_dados\(\) \{\n[\s\S]*?^\}$/m.exec(guiao)?.[0];
      const resultado = NodeChildProcess.spawnSync(
        "/bin/bash",
        ["-euc", `diz() { echo "$*"; }\n${funcao}\ncopiar_dados "$COPIA"`],
        {
          encoding: "utf8",
          env: {
            PATH: "/usr/bin:/bin",
            DADOS: NodePath.join(raiz, "casa", "userdata"),
            CASA: NodePath.join(raiz, "casa"),
            PASTAS_DA_CASA: "joca memoria skills assistentes",
            ELECTRON_DADOS: NodePath.join(raiz, "nenhuma"),
            COPIA: NodePath.join(raiz, "copia"),
          },
        },
      );
      expect(resultado.status).toBe(1);
      expect(resultado.stdout + resultado.stderr).toContain(ligacao);
      expect(NodeFS.existsSync(NodePath.join(raiz, "copia"))).toBe(false);
    } finally {
      NodeFS.rmSync(raiz, { recursive: true, force: true });
    }
  });

  it("regista cada passo no atualizacoes.log", () => {
    expect(AJUDANTE_MAC).toContain('>> "$COPIAS/atualizacoes.log"');
    expect(AJUDANTE_MAC).toContain("a pedir TERM");
    expect(AJUDANTE_MAC).toContain("a forçar com KILL");
  });
});
