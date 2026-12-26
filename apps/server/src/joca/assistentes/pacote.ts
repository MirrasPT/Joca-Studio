// oxlint-disable effecttsgo/node-builtin-import -- Reads real folders and a database file, also of a copy.
// Joca Studio — o pacote de um assistente que passa para outro computador: o nome e as escolhas, a
// secretária (instruções, memória, skills, imagem), as rotinas e alarmes e a conversa do chat principal.
// Lê-se igual desta máquina e de uma cópia aberta. As permissões não viajam (contrato dos assistentes).
import {
  AssistantId,
  EnvironmentId,
  JocaAssistantLeftOut,
  JocaAssistantsError,
  OrchestratorMcpImportedMessage,
  ThreadId,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import * as NodeUtil from "node:util";

import { lerIndice, relativoA } from "../copias/assistentes.ts";
import { PERFIL_HERDADO, TEXTO_DO_PERFIL_HERDADO } from "./herdado.ts";
import { PASSAGEM } from "./mudado.ts";

/** What goes over the link in one piece; a bigger desk goes by a backup. */
export const MAXIMO_DOS_FICHEIROS = 25 * 1024 * 1024;
const MAXIMO_DE_MENSAGENS = 2_000;
const MAXIMO_DE_TEXTO = 200_000;

const Rotina = Schema.Struct({
  id: Schema.String,
  title: Schema.String,
  prompt: Schema.String,
  /** Whether it ran on the machine it left: only these are turned on where it arrives. */
  enabled: Schema.Boolean,
  // As the database keeps them; checked against the current shapes where it arrives.
  schedule: Schema.String,
  modelSelection: Schema.String,
  sendMode: Schema.String,
  runtimeMode: Schema.String,
  interactionMode: Schema.String,
  gateScript: Schema.NullOr(Schema.String),
  delivery: Schema.NullOr(Schema.String),
  /** The routine's own file (checks, state, limits), when it has one. */
  guardada: Schema.NullOr(Schema.String),
});
export type RotinaDoPacote = typeof Rotina.Type;

export const Pacote = Schema.Struct({
  versao: Schema.Literal(1),
  app: Schema.String,
  ambiente: EnvironmentId,
  maquina: Schema.String,
  assistente: Schema.Struct({
    id: AssistantId,
    name: Schema.String,
    voice: Schema.NullOr(Schema.String),
    modelSelection: Schema.NullOr(Schema.String),
    image: Schema.NullOr(Schema.String),
    proactivity: Schema.NullOr(Schema.String),
    chat: Schema.NullOr(ThreadId),
  }),
  /** Paths inside the desk, with "/". */
  ficheiros: Schema.Array(Schema.Struct({ caminho: Schema.String, dados: Schema.String })),
  vazias: Schema.Array(Schema.String),
  rotinas: Schema.Array(Rotina),
  mensagens: Schema.Array(OrchestratorMcpImportedMessage),
  /** What of the conversation couldn't be read, when something couldn't. */
  deFora: Schema.optionalKey(JocaAssistantLeftOut),
});
export type Pacote = typeof Pacote.Type;

const PacoteJson = Schema.fromJsonString(Pacote);
export const lerPacote = Schema.decodeUnknownEffect(PacoteJson);
export const escreverPacote = Schema.encodeSync(PacoteJson);

interface FicheiroDaSecretaria {
  readonly caminho: string;
  readonly noDisco: string;
}

/** One read of the database the assistant is in: the one in use, or the one in a backup. */
export type Consultar = (
  consulta: string,
  valores: ReadonlyArray<string | number>,
) => Promise<ReadonlyArray<Record<string, unknown>>>;

export interface FonteDoPacote {
  readonly consultar: Consultar;
  /** The desk kept at `workspaceRoot` on the machine the data is from. */
  readonly secretaria: (workspaceRoot: string) => Promise<{
    readonly ficheiros: ReadonlyArray<FicheiroDaSecretaria>;
    readonly vazias: ReadonlyArray<string>;
  }>;
  readonly rotina: (taskId: string) => Promise<string | null>;
}

const nomesDaRotina = (id: string) => [`${encodeURIComponent(id)}.json`, `${id}.json`];

const andar = async (
  noDisco: string,
  caminho: string,
  ficheiros: Array<FicheiroDaSecretaria>,
  vazias: Array<string>,
): Promise<void> => {
  const info = await NodeFSP.lstat(noDisco).catch(() => null);
  // Shortcuts could lead anywhere, so they stay.
  if (info?.isFile() === true && caminho !== PASSAGEM) ficheiros.push({ caminho, noDisco });
  if (info?.isDirectory() !== true) return;
  const nomes = await NodeFSP.readdir(noDisco);
  if (nomes.length === 0 && caminho !== "") vazias.push(caminho);
  for (const nome of nomes.toSorted()) {
    await andar(
      NodePath.join(noDisco, nome),
      caminho === "" ? nome : `${caminho}/${nome}`,
      ficheiros,
      vazias,
    );
  }
};

export const fonteDaqui = (baseDir: string, consultar: Consultar): FonteDoPacote => ({
  consultar,
  secretaria: async (workspaceRoot) => {
    const ficheiros: Array<FicheiroDaSecretaria> = [];
    const vazias: Array<string> = [];
    await andar(workspaceRoot, "", ficheiros, vazias);
    return { ficheiros, vazias };
  },
  rotina: async (id) => {
    for (const nome of nomesDaRotina(id)) {
      const texto = await NodeFSP.readFile(
        NodePath.join(baseDir, "joca", "rotinas", nome),
        "utf8",
      ).catch(() => null);
      if (texto !== null) return texto;
    }
    return null;
  },
});

/** `conteudo`: the folder an opened backup was taken out into. */
export const fonteDaCopia = async (conteudo: string): Promise<FonteDoPacote> => {
  const pasta = NodePath.join(conteudo, "assistentes");
  const indice = await lerIndice(pasta);
  const noDisco = (n: number) => NodePath.join(pasta, "f", String(n));
  const { DatabaseSync } = await import("node:sqlite");
  const base = NodePath.join(conteudo, "conversas", "conversas.sqlite");
  return {
    consultar: async (consulta, valores) => {
      const db = new DatabaseSync(base, { readOnly: true });
      try {
        return db.prepare(consulta).all(...valores);
      } finally {
        db.close();
      }
    },
    secretaria: async (workspaceRoot) => {
      const para = indice.secretarias.find(({ de }) => de === workspaceRoot)?.para;
      if (para === undefined) return { ficheiros: [], vazias: [] };
      const dentro = (caminho: string) => relativoA(`/${para}`, `/${caminho}`);
      return {
        ficheiros: indice.ficheiros.flatMap(({ n, raiz, caminho }) => {
          const relativo = raiz === "dados" ? dentro(caminho) : null;
          return relativo === null || relativo === PASSAGEM
            ? []
            : [{ caminho: relativo, noDisco: noDisco(n) }];
        }),
        vazias: indice.vazias.flatMap((caminho) => dentro(caminho) ?? []),
      };
    },
    rotina: async (id) => {
      const nomes = nomesDaRotina(id).map((nome) => `joca/rotinas/${nome}`);
      const achado = indice.ficheiros.find(
        ({ raiz, caminho }) => raiz === "dados" && nomes.includes(caminho),
      );
      return achado === undefined ? null : NodeFSP.readFile(noDisco(achado.n), "utf8");
    },
  };
};

/** The assistants a database holds, with how many routines and alarms each has. */
export const listarDaFonte = async (fonte: FonteDoPacote) =>
  (
    await fonte.consultar(
      `SELECT a.assistant_id AS id, a.name,
         (SELECT COUNT(*) FROM scheduled_tasks AS t WHERE t.assistant_id = a.assistant_id) AS n
       FROM assistants AS a WHERE a.state = 'ready' ORDER BY a.created_at, a.assistant_id`,
      [],
    )
  ).map((linha) => ({
    id: AssistantId.make(String(linha.id)),
    name: String(linha.name),
    routines: Number(linha.n),
  }));

const texto = (valor: unknown) => (valor === null || valor === undefined ? null : String(valor));

export const fazerPacote = async (
  fonte: FonteDoPacote,
  assistantId: AssistantId,
  de: { readonly app: string; readonly ambiente: EnvironmentId; readonly maquina: string },
  /** `ligadas`: the routines that ran before they were stopped to leave. */
  opcoes: { readonly maximo?: number; readonly ligadas?: ReadonlySet<string> } = {},
): Promise<Pacote> => {
  const [linha] = await fonte.consultar(
    `SELECT name, workspace_root AS pasta, main_thread_id AS chat, voice_json AS voice,
         model_selection_json AS modelo, image_json AS imagem, proactivity_json AS proatividade,
         origin AS origem
       FROM assistants WHERE assistant_id = ? AND state = 'ready'`,
    [assistantId],
  );
  if (linha === undefined) {
    throw new JocaAssistantsError({
      reason: "not-found",
      detail: "That assistant is not there.",
    });
  }
  const secretaria = await fonte.secretaria(String(linha.pasta));
  const ficheiros: Array<Pacote["ficheiros"][number]> = [];
  let total = 0;
  for (const { caminho, noDisco } of secretaria.ficheiros) {
    const bytes = await NodeFSP.readFile(noDisco);
    total += bytes.length;
    if (opcoes.maximo !== undefined && total > opcoes.maximo) {
      throw new JocaAssistantsError({
        reason: "invalid",
        detail:
          "This assistant's folder is too big to send over the link. Make a backup and bring it from there.",
      });
    }
    ficheiros.push({ caminho, dados: bytes.toString("base64") });
  }
  // A backup from a version that did not leave the file yet.
  if (linha.origem === "legacy" && !ficheiros.some(({ caminho }) => caminho === PERFIL_HERDADO)) {
    const dados = Buffer.from(TEXTO_DO_PERFIL_HERDADO).toString("base64");
    ficheiros.push({ caminho: PERFIL_HERDADO, dados });
  }
  const chat = texto(linha.chat);
  // `json_extract` on a broken message fails the whole query, so CASE asks it only of whole ones.
  // Null: the database can't give the conversation at all.
  const linhas =
    chat === null
      ? []
      : await fonte
          .consultar(
            `SELECT role, created_at AS quando,
                 CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.text') END AS texto
               FROM orchestration_v2_projection_messages
               WHERE thread_id = ? AND role IN ('user', 'assistant') AND streaming = 0
                 AND CASE WHEN json_valid(payload_json)
                   THEN COALESCE(json_extract(payload_json, '$.text'), '') <> '' ELSE 1 END
               ORDER BY created_at DESC, message_id DESC LIMIT ?`,
            [chat, MAXIMO_DE_MENSAGENS],
          )
          .catch((erro: unknown) => {
            // Only what no second try would read is left behind; a busy database fails the move.
            if (!/malformed|not a database/i.test(NodeUtil.inspect(erro, { depth: 8 }))) throw erro;
            return null;
          });
  const mensagens = (linhas ?? [])
    .filter((mensagem) => mensagem.texto !== null)
    .toReversed()
    .map((mensagem) => ({
      role: mensagem.role === "user" ? ("user" as const) : ("assistant" as const),
      text: String(mensagem.texto).slice(0, MAXIMO_DE_TEXTO),
      createdAt: String(mensagem.quando),
    }));
  const deFora = linhas === null ? ("chat" as const) : linhas.length - mensagens.length;
  const rotinas: Array<RotinaDoPacote> = [];
  for (const rotina of await fonte.consultar(
    `SELECT task_id AS id, title, prompt, enabled, schedule_json, model_selection_json, send_mode,
         runtime_mode, interaction_mode, gate_script, assistant_delivery
       FROM scheduled_tasks WHERE assistant_id = ? ORDER BY created_at, task_id`,
    [assistantId],
  )) {
    const id = String(rotina.id);
    rotinas.push({
      id,
      title: String(rotina.title),
      prompt: String(rotina.prompt),
      enabled: opcoes.ligadas?.has(id) === true || rotina.enabled === 1,
      schedule: String(rotina.schedule_json),
      modelSelection: String(rotina.model_selection_json),
      sendMode: String(rotina.send_mode),
      runtimeMode: String(rotina.runtime_mode),
      interactionMode: String(rotina.interaction_mode),
      gateScript: texto(rotina.gate_script),
      delivery: texto(rotina.assistant_delivery),
      guardada: await fonte.rotina(id),
    });
  }
  return {
    versao: 1,
    ...de,
    assistente: {
      id: assistantId,
      name: String(linha.name),
      voice: texto(linha.voice),
      modelSelection: texto(linha.modelo),
      image: texto(linha.imagem),
      proactivity: texto(linha.proatividade),
      chat: chat === null ? null : ThreadId.make(chat),
    },
    ficheiros,
    vazias: [...secretaria.vazias],
    rotinas,
    mensagens,
    ...(deFora === 0 ? {} : { deFora }),
  };
};
