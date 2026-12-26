// oxlint-disable effecttsgo/node-builtin-import -- o teste monta uma pasta de dados falsa em os.tmpdir().
// oxlint-disable effecttsgo/global-date -- datas fixas para os nomes das cópias.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSqlite from "node:sqlite";

import * as HostProcess from "@t3tools/shared/HostProcess";
import { afterEach, describe, expect, it } from "vite-plus/test";

import {
  MANTER_COPIAS,
  copiarDadosAntesDeInstalar,
  copiarSqliteNumWorker,
  copiasAApagar,
} from "./copiaDados.ts";
import { FICHEIRO_REGISTO, ligarRegistoJoca } from "./registo.ts";

const AGORA = new Date(2026, 11, 1, 9, 5, 7);
const pastas: string[] = [];
const pastaTemporaria = () => {
  const pasta = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "joca-copia-"));
  pastas.push(pasta);
  return pasta;
};
afterEach(() => {
  for (const pasta of pastas.splice(0)) NodeFS.rmSync(pasta, { recursive: true, force: true });
});

function escrever(caminho: string, conteudo: string) {
  NodeFS.mkdirSync(NodePath.dirname(caminho), { recursive: true });
  NodeFS.writeFileSync(caminho, conteudo);
}

/** Um stateDir falso com um sqlite verdadeiro, `logs/` e `speech/` (que ficam de fora). */
function prepararDados(raiz: string) {
  const dados = NodePath.join(raiz, "userdata");
  const electronDados = NodePath.join(raiz, "electron");
  escrever(NodePath.join(dados, "settings.json"), "{}");
  escrever(NodePath.join(dados, "attachments", "a.txt"), "anexo");
  escrever(NodePath.join(dados, "logs", "server.log"), "log");
  escrever(NodePath.join(dados, "speech", "modelo.bin"), "voz");
  const base = new NodeSqlite.DatabaseSync(NodePath.join(dados, "statev2.sqlite"));
  base.exec("CREATE TABLE t (x INTEGER); INSERT INTO t VALUES (1), (2), (3);");
  base.close();
  escrever(NodePath.join(dados, "statev2.sqlite-wal"), "wal");
  escrever(NodePath.join(electronDados, "Preferences"), "{}");
  escrever(NodePath.join(electronDados, "Cache", "x"), "cache");
  escrever(NodePath.join(electronDados, "GPUCache", "y"), "gpu");
  return { dados, casa: raiz, electronDados, copias: NodePath.join(raiz, "copias") };
}

describe("copiasAApagar", () => {
  const nomes = [
    "2026-11-01_100000_v1.0.1",
    "2026-11-05_100000_v1.0.5",
    "2026-11-02_100000_v1.0.2",
    "2026-11-04_100000_v1.0.4",
    "2026-11-03_100000_v1.0.3",
  ];

  it("devolve as mais antigas além das que ficam", () => {
    expect(copiasAApagar(nomes, MANTER_COPIAS)).toEqual([
      "2026-11-01_100000_v1.0.1",
      "2026-11-02_100000_v1.0.2",
    ]);
  });

  it("nunca devolve a mais recente, mesmo com manter=0", () => {
    expect(copiasAApagar(nomes, 0)).not.toContain("2026-11-05_100000_v1.0.5");
    expect(copiasAApagar(nomes, 0)).toHaveLength(4);
    expect(copiasAApagar(["2026-11-05_100000_v1.0.5"], -3)).toEqual([]);
  });

  it("ignora nomes fora do padrão", () => {
    expect(
      copiasAApagar(["app-anterior", "registo.tsv", "2026-11-01_100000_v1.0.1", "2026-11-01_x"], 1),
    ).toEqual([]);
  });
});

describe("copiarDadosAntesDeInstalar", () => {
  it("copia os dados sem logs/, speech/ nem caches, e o sqlite abre com as linhas", async () => {
    const dep = prepararDados(pastaTemporaria());
    const destino = await copiarDadosAntesDeInstalar({
      ...dep,
      versaoDe: "1.0.8",
      agora: AGORA,
      copiarSqlite: copiarSqliteNumWorker,
    });

    expect(NodePath.basename(destino)).toBe("2026-12-01_090507_v1.0.8");
    const userdata = NodePath.join(destino, "userdata");
    expect(NodeFS.readFileSync(NodePath.join(userdata, "attachments", "a.txt"), "utf8")).toBe(
      "anexo",
    );
    expect(NodeFS.existsSync(NodePath.join(userdata, "settings.json"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(userdata, "logs"))).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(userdata, "speech"))).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(userdata, "statev2.sqlite-wal"))).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(destino, "electron", "Preferences"))).toBe(true);
    expect(NodeFS.existsSync(NodePath.join(destino, "electron", "Cache"))).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(destino, "electron", "GPUCache"))).toBe(false);
    const marcador = NodeFS.readFileSync(NodePath.join(destino, "copia-ok.json"), "utf8");
    expect(JSON.parse(marcador)).toEqual({ de: "1.0.8", data: AGORA.toISOString() });

    const copia = new NodeSqlite.DatabaseSync(NodePath.join(userdata, "statev2.sqlite"), {
      readOnly: true,
    });
    expect({ ...copia.prepare("SELECT COUNT(*) AS n FROM t").get() }).toEqual({ n: 3 });
    copia.close();
    expect(NodeFS.readFileSync(NodePath.join(dep.copias, "registo.tsv"), "utf8")).toContain(
      `\tcopia de=v1.0.8 ${destino}\n`,
    );
  });

  it("leva a memória, as rotinas, as skills e os assistentes, que vivem ao lado do stateDir", async () => {
    const raiz = pastaTemporaria();
    const dep = prepararDados(raiz);
    const ficheiros = [
      ["joca", "rotinas", "r1", "rotina.json"],
      ["joca", "memoria", "notas.md"],
      ["memoria", "global.md"],
      ["skills", "uma", "SKILL.md"],
      ["assistentes", "a1", "memoria", "notas.md"],
    ];
    for (const partes of ficheiros) escrever(NodePath.join(raiz, ...partes), partes.join("/"));
    escrever(NodePath.join(raiz, "worktrees", "x"), "fica de fora");
    const destino = await copiarDadosAntesDeInstalar({
      ...dep,
      versaoDe: "1.1.0",
      agora: AGORA,
      copiarSqlite: copiarSqliteNumWorker,
    });
    for (const partes of ficheiros) {
      expect(NodeFS.readFileSync(NodePath.join(destino, ...partes), "utf8")).toBe(partes.join("/"));
    }
    expect(NodeFS.existsSync(NodePath.join(destino, "worktrees"))).toBe(false);
  });

  it("se a própria pasta é uma ligação para fora, segue-a e o registo diz para onde", async () => {
    const raiz = pastaTemporaria();
    const dep = prepararDados(raiz);
    const fora = pastaTemporaria();
    escrever(NodePath.join(fora, "notas.md"), "noutro disco");
    NodeFS.symlinkSync(fora, NodePath.join(raiz, "memoria"), "junction");
    const registo = pastaTemporaria();
    ligarRegistoJoca(registo, "1.1.0");

    const destino = await copiarDadosAntesDeInstalar({
      ...dep,
      versaoDe: "1.1.0",
      agora: AGORA,
      copiarSqlite: copiarSqliteNumWorker,
    });

    expect(NodeFS.readFileSync(NodePath.join(destino, "memoria", "notas.md"), "utf8")).toBe(
      "noutro disco",
    );
    const linhas = NodeFS.readFileSync(NodePath.join(registo, FICHEIRO_REGISTO), "utf8");
    expect(linhas).toContain("a pasta é uma ligação");
    expect(linhas).toContain(JSON.stringify(NodeFS.realpathSync.native(fora)));
  });

  it("se a pasta é uma ligação para um disco que não está lá, recusa e diz qual", async () => {
    const raiz = pastaTemporaria();
    const dep = prepararDados(raiz);
    const ligacao = NodePath.join(raiz, "memoria");
    const disco = NodePath.join(raiz, "disco-desligado", "memoria");
    NodeFS.symlinkSync(disco, ligacao, "junction");

    await expect(
      copiarDadosAntesDeInstalar({
        ...dep,
        versaoDe: "1.1.0",
        agora: AGORA,
        copiarSqlite: copiarSqliteNumWorker,
      }),
    ).rejects.toThrow(`The folder ${ligacao} is a link to ${disco}`);
    expect(NodeFS.readdirSync(dep.copias)).toEqual(["registo.tsv"]);
  });

  describe("um ficheiro de um assistente aberto por outro programa", () => {
    // Um trinco verdadeiro: no Windows, aberto sem partilha (EBUSY), o `UV_FS_O_EXLOCK` do libuv, que o
    // Node não publica em `constants`; fora dele, sem permissão de leitura (EACCES, que o root ignora).
    function trancar(ficheiro: string): () => void {
      escrever(ficheiro, "notas");
      if (HostProcess.Platform.defaultValue() !== "win32") {
        NodeFS.chmodSync(ficheiro, 0o000);
        return () => NodeFS.chmodSync(ficheiro, 0o600);
      }
      const aberto = NodeFS.openSync(ficheiro, NodeFS.constants.O_RDONLY | 0x10000000);
      return () => NodeFS.closeSync(aberto);
    }

    function preparar() {
      const raiz = pastaTemporaria();
      const dep = prepararDados(raiz);
      const ficheiro = NodePath.join(raiz, "assistentes", "a1", "memoria", "notas.md");
      const largar = trancar(ficheiro);
      // `aoEsperar` corre no lugar de cada pausa: a cópia está então às voltas com o ficheiro.
      const copiar = (aoEsperar: (ms: number) => void) =>
        copiarDadosAntesDeInstalar({
          ...dep,
          versaoDe: "1.1.0",
          agora: AGORA,
          copiarSqlite: copiarSqliteNumWorker,
          esperar: async (ms) => aoEsperar(ms),
        });
      return { dep, ficheiro, largar, copiar };
    }

    const semRoot = it.skipIf(process.getuid?.() === 0);

    semRoot("se não o largar, recusa, diz qual é e não deixa meia cópia", async () => {
      const { dep, ficheiro, largar, copiar } = preparar();
      const pausas: number[] = [];
      try {
        // O trinco do Windows dá EBUSY (aberto); a falta de permissão não é um programa com ele aberto.
        await expect(copiar((ms) => pausas.push(ms))).rejects.toThrow(
          HostProcess.Platform.defaultValue() === "win32"
            ? `Another program has this file open: ${ficheiro}.`
            : `Cannot read ${ficheiro}.`,
        );
        expect(NodeFS.readdirSync(dep.copias)).toEqual(["registo.tsv"]);
        const total = pausas.reduce((soma, ms) => soma + ms, 0);
        expect(total).toBeGreaterThanOrEqual(2_000);
        expect(total).toBeLessThanOrEqual(5_000);
      } finally {
        largar();
      }
    });

    semRoot("se o largar a meio, a cópia leva-o", async () => {
      const { largar, copiar } = preparar();
      let pausas = 0;
      const destino = await copiar(() => {
        if (++pausas === 1) largar();
      });
      const copiado = NodePath.join(destino, "assistentes", "a1", "memoria", "notas.md");
      expect(NodeFS.readFileSync(copiado, "utf8")).toBe("notas");
      expect(pausas).toBe(1);
    });

    semRoot("se desaparecer entretanto, a cópia faz-se sem ele", async () => {
      const { ficheiro, largar, copiar } = preparar();
      const destino = await copiar(() => {
        largar();
        NodeFS.rmSync(ficheiro);
      });
      const memoria = NodePath.join(destino, "assistentes", "a1", "memoria");
      expect(NodeFS.existsSync(NodePath.join(destino, "copia-ok.json"))).toBe(true);
      expect(NodeFS.readdirSync(memoria)).toEqual([]);
    });
  });

  it("se o sqlite falha, rejeita e não deixa a cópia parcial", async () => {
    const dep = prepararDados(pastaTemporaria());
    await expect(
      copiarDadosAntesDeInstalar({
        ...dep,
        versaoDe: "1.0.8",
        agora: AGORA,
        copiarSqlite: () => Promise.reject(new Error("disco cheio")),
      }),
    ).rejects.toThrow("disco cheio");
    expect(NodeFS.readdirSync(dep.copias)).toEqual(["registo.tsv"]);
    expect(NodeFS.readFileSync(NodePath.join(dep.copias, "registo.tsv"), "utf8")).toContain(
      "\tfalhou copia de=v1.0.8: disco cheio\n",
    );
  });

  it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "no Linux: segue a base ligada a outro disco, salta os trincos do Chromium e só o dono entra",
    async () => {
      const raiz = pastaTemporaria();
      const dep = prepararDados(raiz);
      const base = NodePath.join(dep.dados, "statev2.sqlite");
      NodeFS.renameSync(base, NodePath.join(raiz, "outro-disco.sqlite"));
      NodeFS.symlinkSync(NodePath.join(raiz, "outro-disco.sqlite"), base);
      // O Chromium aponta-o para «máquina-pid», que não existe no disco.
      NodeFS.symlinkSync("maquina-123", NodePath.join(dep.electronDados, "SingletonLock"));

      const destino = await copiarDadosAntesDeInstalar({
        ...dep,
        versaoDe: "1.0.30",
        agora: AGORA,
        copiarSqlite: copiarSqliteNumWorker,
      });

      const copia = NodePath.join(destino, "userdata", "statev2.sqlite");
      expect(NodeFS.lstatSync(copia).isFile()).toBe(true);
      expect(NodeFS.readdirSync(NodePath.join(destino, "electron"))).toEqual(["Preferences"]);
      expect(NodeFS.statSync(destino).mode & 0o777).toBe(0o700);
    },
  );

  // O root lê tudo: a falta de permissão só existe para uma pessoa normal.
  it.skipIf(HostProcess.Platform.defaultValue() === "win32" || process.getuid?.() === 0)(
    "sem permissão: salta o que é dos agentes e do Chromium, mas nunca os dados do Studio",
    async () => {
      const dep = prepararDados(pastaTemporaria());
      const fechadas = [
        NodePath.join(dep.dados, "providers", "agente"),
        NodePath.join(dep.electronDados, "blob_storage"),
      ];
      for (const pasta of fechadas) {
        NodeFS.mkdirSync(pasta, { recursive: true });
        NodeFS.chmodSync(pasta, 0o000);
      }
      const chave = NodePath.join(dep.electronDados, "chave");
      escrever(chave, "x");
      NodeFS.chmodSync(chave, 0o000);
      const copiar = (segundos: number) =>
        copiarDadosAntesDeInstalar({
          ...dep,
          versaoDe: "1.0.30",
          agora: new Date(2026, 11, 1, 9, 5, segundos),
          copiarSqlite: copiarSqliteNumWorker,
        });
      try {
        const destino = await copiar(1);
        expect(NodeFS.existsSync(NodePath.join(destino, "copia-ok.json"))).toBe(true);

        const anexos = NodePath.join(dep.dados, "attachments");
        fechadas.push(anexos);
        NodeFS.chmodSync(anexos, 0o000);
        await expect(copiar(2)).rejects.toThrow("EACCES");
      } finally {
        for (const pasta of fechadas) NodeFS.chmodSync(pasta, 0o700);
      }
    },
  );

  it("com o servidor a correr, salta o trinco server-owner.sqlite", async () => {
    const dep = prepararDados(pastaTemporaria());
    const trinco = new NodeSqlite.DatabaseSync(NodePath.join(dep.dados, "server-owner.sqlite"));
    trinco.exec("BEGIN EXCLUSIVE");
    try {
      const destino = await copiarDadosAntesDeInstalar({
        ...dep,
        versaoDe: "1.0.11",
        agora: AGORA,
        copiarSqlite: copiarSqliteNumWorker,
      });
      const userdata = NodePath.join(destino, "userdata");
      expect(NodeFS.existsSync(NodePath.join(userdata, "server-owner.sqlite"))).toBe(false);
      expect(NodeFS.existsSync(NodePath.join(userdata, "statev2.sqlite"))).toBe(true);
    } finally {
      trinco.exec("ROLLBACK");
      trinco.close();
    }
  });

  it("os .sqlite dentro de subpastas (providers/) copiam-se como ficheiros, não pelo sqlite", async () => {
    const dep = prepararDados(pastaTemporaria());
    const funda = NodePath.join(dep.dados, "providers", "agente", "arvore", "fixtures");
    escrever(NodePath.join(funda, "statev2.sqlite"), "fixture");
    escrever(NodePath.join(funda, "statev2.sqlite-wal"), "wal");
    const peloSqlite: string[] = [];

    const destino = await copiarDadosAntesDeInstalar({
      ...dep,
      versaoDe: "1.0.11",
      agora: AGORA,
      copiarSqlite: (origem, para) => {
        peloSqlite.push(origem);
        return copiarSqliteNumWorker(origem, para);
      },
    });

    expect(peloSqlite).toEqual([NodePath.join(dep.dados, "statev2.sqlite")]);
    const copiaFunda = NodePath.join(
      destino,
      "userdata",
      "providers",
      "agente",
      "arvore",
      "fixtures",
    );
    expect(NodeFS.readFileSync(NodePath.join(copiaFunda, "statev2.sqlite"), "utf8")).toBe(
      "fixture",
    );
    expect(NodeFS.readFileSync(NodePath.join(copiaFunda, "statev2.sqlite-wal"), "utf8")).toBe(
      "wal",
    );
  });

  it("guarda 3 cópias completas e a nova é uma delas", async () => {
    const dep = prepararDados(pastaTemporaria());
    for (const nome of [
      "2026-11-01_100000_v1.0.4",
      "2026-11-02_100000_v1.0.5",
      "2026-11-03_100000_v1.0.6",
      "2026-11-04_100000_v1.0.7",
    ]) {
      escrever(NodePath.join(dep.copias, nome, "copia-ok.json"), "{}");
    }
    // Sem marcador: uma cópia que não acabou não entra na conta nem é apagada aqui.
    escrever(NodePath.join(dep.copias, "2026-10-01_100000_v1.0.1", "userdata", "x"), "x");

    const destino = await copiarDadosAntesDeInstalar({
      ...dep,
      versaoDe: "1.0.8",
      agora: AGORA,
      copiarSqlite: copiarSqliteNumWorker,
    });

    const completas = NodeFS.readdirSync(dep.copias).filter((nome) =>
      NodeFS.existsSync(NodePath.join(dep.copias, nome, "copia-ok.json")),
    );
    expect(completas.sort()).toEqual([
      "2026-11-03_100000_v1.0.6",
      "2026-11-04_100000_v1.0.7",
      NodePath.basename(destino),
    ]);
    expect(NodeFS.existsSync(NodePath.join(dep.copias, "2026-10-01_100000_v1.0.1"))).toBe(true);
  });
});
