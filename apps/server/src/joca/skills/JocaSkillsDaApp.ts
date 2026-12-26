/**
 * The skills the app installs for the person. The original lives in `<baseDir>/skills/<name>`; each
 * agent reads a marked copy in its own user folder. A skill without the mark is the person's: the app
 * never writes over it or deletes it.
 */
import {
  type AssistantId,
  CommandId,
  type JocaInstalledSkill,
  type JocaSkillAskInput,
  type JocaSkillAskResult,
  type JocaSkillDraft,
  type JocaSkillGoBackInput,
  type JocaSkillInstallInput,
  type JocaSkillPreview,
  type JocaSkillPreviewResult,
  type JocaSkillRemoveInput,
  JocaSkillSource,
  JocaSkillsError,
  type JocaSkillsExplainInput,
  type JocaSkillsExplainResult,
  type JocaSkillsResult,
  type JocaSkillVersion,
  MessageId,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- ids and a synchronous hash
import * as NodeCrypto from "node:crypto";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import * as TextGeneration from "../../textGeneration/TextGeneration.ts";
import { procurarAmeaca } from "../assistente/memoria/ameacas.ts";
import * as JocaAssistentes from "../assistentes/JocaAssistentes.ts";
import {
  ficheiroDasAprovadas,
  PASTA_DOS_RASCUNHOS,
  separarRascunhos,
} from "../assistentes/skills.ts";
import { acessoDaSkill, type FicheiroDaSkill, lerCabecalho, NOME_DE_SKILL } from "./analisar.ts";
import {
  grande,
  insegura,
  MAXIMO_DE_BYTES,
  MAXIMO_DE_FICHEIROS,
  tirarSkillsDoZip,
} from "./arquivo.ts";
import { descarregar, destinoDoLink } from "./buscar.ts";
import { lerExplicacoes, pedidoDeExplicacao, type PorExplicar } from "./explicar.ts";
import { MARCA, trocarPasta } from "./trocar.ts";

const EXCERTO = 4_000;
const VALIDADE_MS = 60 * 60 * 1000;
const POR_PEDIDO = 40;
/** Of the ones as they were published: those with the person's changes all stay. */
const ANTERIORES_IGUAIS = 3;
const DE_NOVO_DEPOIS_DE_FALHAR_MS = 60 * 60 * 1000;
const DE_NOVO_DEPOIS_DE_NADA_MS = 7 * 24 * 60 * 60 * 1000;
/** Left in a folder by the computer or by running the skill, and not a change anyone made. */
const NAO_CONTA = /(?:^|\/)(?:__pycache__\/.*|\.DS_Store|Thumbs\.db|desktop\.ini|\.joca-copia)$/u;

const Instalada = Schema.Struct({
  source: JocaSkillSource,
  installedAt: Schema.String,
  /** Of its files as they were installed. */
  digest: Schema.optional(Schema.String),
});
const Instaladas = Schema.Record(Schema.String, Instalada);
const Anterior = Schema.Struct({
  ...Instalada.fields,
  digest: Schema.String,
  at: Schema.String,
  changed: Schema.Boolean,
});
const decodeAnterior = Schema.decodeUnknownOption(Schema.fromJsonString(Anterior));
const encodeAnterior = Schema.encodeEffect(Schema.fromJsonString(Anterior));
const decodeInstaladas = Schema.decodeUnknownOption(Schema.fromJsonString(Instaladas));
const encodeInstaladas = Schema.encodeEffect(Schema.fromJsonString(Instaladas));
const Explicacoes = Schema.Record(
  Schema.String,
  // The sentence, or when to ask again for one that did not come.
  Schema.Union([Schema.String, Schema.Struct({ again: Schema.Number })]),
);
const decodeExplicacoes = Schema.decodeUnknownOption(Schema.fromJsonString(Explicacoes));
const encodeExplicacoes = Schema.encodeEffect(Schema.fromJsonString(Explicacoes));
const porPedir = (guardada: (typeof Explicacoes.Type)[string] | undefined, agora: number) =>
  guardada === undefined || (typeof guardada !== "string" && guardada.again <= agora);

const erro = (reason: JocaSkillsError["reason"], detail: string) =>
  new JocaSkillsError({ reason, detail });
const disco = (detail: string) => () => erro("io", detail);

/** Null for anything that is not UTF-8 text through and through. */
function textoDe(conteudo: Uint8Array): string | null {
  if (conteudo.includes(0)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(conteudo);
  } catch {
    return null;
  }
}

export class JocaSkillsDaApp extends Context.Service<
  JocaSkillsDaApp,
  {
    readonly ler: Effect.Effect<JocaSkillsResult, JocaSkillsError>;
    /** Copies the skill to a waiting folder and says what is in it. Nothing in it runs. */
    readonly prever: (
      source: JocaSkillSource,
    ) => Effect.Effect<JocaSkillPreviewResult, JocaSkillsError>;
    /** Installs exactly the files the preview showed. */
    readonly instalar: (
      input: JocaSkillInstallInput,
    ) => Effect.Effect<JocaSkillsResult, JocaSkillsError>;
    readonly apagar: (
      input: JocaSkillRemoveInput,
    ) => Effect.Effect<JocaSkillsResult, JocaSkillsError>;
    /** Installs an earlier version again; the one in use now takes its place among them. */
    readonly voltar: (
      input: JocaSkillGoBackInput,
    ) => Effect.Effect<JocaSkillsResult, JocaSkillsError>;
    readonly explicar: (
      input: JocaSkillsExplainInput,
    ) => Effect.Effect<JocaSkillsExplainResult, JocaSkillsError>;
    /** Asks an assistant to write one in its own folder, where it waits for the person. */
    readonly pedir: (
      input: JocaSkillAskInput,
    ) => Effect.Effect<JocaSkillAskResult, JocaSkillsError>;
  }
>()("t3/joca/skills/JocaSkillsDaApp") {}

export const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const casa = yield* HostProcess.HomeDirectory;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const settings = yield* ServerSettings.ServerSettingsService;
  const cadeado = yield* Semaphore.make(1);
  const cadeadoDasExplicacoes = yield* Semaphore.make(1);

  const pasta = path.join(config.baseDir, "skills");
  const espera = path.join(pasta, ".espera");
  const anteriores = path.join(pasta, ".anteriores");
  const ficheiroDasInstaladas = path.join(pasta, ".instaladas.json");
  const ficheiroDasExplicacoes = path.join(pasta, ".explicacoes.json");
  /** Where Claude, Codex and Gemini look for the person's skills. */
  const pastasDosAgentes = [
    path.join(casa, ".claude", "skills"),
    path.join(casa, ".agents", "skills"),
    path.join(casa, ".gemini", "config", "skills"),
  ];

  const comDisco = Effect.provideContext(
    Context.make(FileSystem.FileSystem, fileSystem).pipe(Context.add(Path.Path, path)),
  );
  const existe = (caminho: string) =>
    fileSystem.exists(caminho).pipe(Effect.orElseSucceed(() => false));
  const lerJson = <A>(caminho: string, decode: (texto: string) => Option.Option<A>, vazio: A) =>
    fileSystem.readFileString(caminho).pipe(
      Effect.map((texto) => Option.getOrElse(decode(texto), () => vazio)),
      Effect.orElseSucceed(() => vazio),
    );
  const gravarJson = (caminho: string, texto: string) =>
    fileSystem
      .makeDirectory(pasta, { recursive: true, mode: 0o700 })
      .pipe(
        Effect.andThen(fileSystem.writeFileString(`${caminho}.tmp`, texto, { mode: 0o600 })),
        Effect.andThen(fileSystem.rename(`${caminho}.tmp`, caminho)),
      );
  /** One that is there and cannot be read is never taken for an empty list. */
  const lerInstaladas = Effect.gen(function* () {
    if (!(yield* fileSystem.exists(ficheiroDasInstaladas))) return {};
    const texto = yield* fileSystem.readFileString(ficheiroDasInstaladas);
    return yield* Effect.fromOption(decodeInstaladas(texto));
  }).pipe(
    Effect.mapError(
      disco(
        `The list of installed skills can't be read, so nothing is installed or deleted. Put ${ficheiroDasInstaladas} right, or move it out of there.`,
      ),
    ),
  );
  const gravarInstaladas = (instaladas: typeof Instaladas.Type) =>
    encodeInstaladas(instaladas).pipe(
      Effect.flatMap((json) => gravarJson(ficheiroDasInstaladas, json)),
      Effect.mapError(disco("Could not save the list of installed skills.")),
    );

  /** Refuses shortcuts before reading them, and more than fits. */
  const ficheirosDe = Effect.fnUntraced(function* (origem: string) {
    const ilegivel = disco("Could not read the skill.");
    const nomes = yield* fileSystem
      .readDirectory(origem, { recursive: true })
      .pipe(Effect.mapError(ilegivel));
    if (nomes.length > MAXIMO_DE_FICHEIROS) return yield* grande();
    let bytes = 0;
    const ficheiros: Array<{ readonly nome: string; readonly caminho: string }> = [];
    for (const nome of nomes) {
      const caminho = path.join(origem, nome);
      const atalho = yield* fileSystem.readLink(caminho).pipe(Effect.option);
      if (Option.isSome(atalho)) return yield* insegura("This skill has shortcuts to other files.");
      const info = yield* fileSystem.stat(caminho).pipe(Effect.mapError(ilegivel));
      if (info.type === "Directory") continue;
      if (info.type !== "File") return yield* insegura("This skill has files of an unknown kind.");
      bytes += Number(info.size);
      if (bytes > MAXIMO_DE_BYTES) return yield* grande();
      ficheiros.push({ nome: nome.replaceAll("\\", "/"), caminho });
    }
    return { ficheiros, bytes };
  });

  /** The same for the same files, wherever they are. */
  const digestDe = Effect.fnUntraced(function* (origem: string) {
    const { ficheiros } = yield* ficheirosDe(origem);
    const hash = NodeCrypto.createHash("sha256");
    for (const { nome, caminho } of ficheiros.toSorted((a, b) => (a.nome < b.nome ? -1 : 1))) {
      if (NAO_CONTA.test(nome)) continue;
      const conteudo = yield* fileSystem
        .readFile(caminho)
        .pipe(Effect.mapError(disco("Could not read the skill.")));
      hash.update(`${nome}\n${conteudo.length}\n`).update(conteudo);
    }
    return hash.digest("hex");
  });

  // Windows and macOS see `Foto` and `foto` as the same folder.
  const instaladaCom = (instaladas: typeof Instaladas.Type, nome: string) =>
    Object.entries(instaladas).find(([outra]) => outra.toLowerCase() === nome.toLowerCase());
  const eDaApp = (nome: string) =>
    Effect.map(lerInstaladas, (instaladas) => instaladaCom(instaladas, nome) !== undefined);

  /** Every copy the app has of one of its skills, and whether it still is what was installed. */
  const copiasDe = Effect.fnUntraced(function* (
    nome: string,
    instalada: typeof Instalada.Type | undefined,
  ) {
    const original = path.join(pasta, nome);
    const copias: Array<string> = (yield* existe(original)) ? [original] : [];
    for (const raiz of pastasDosAgentes) {
      const copia = path.join(raiz, nome);
      if (yield* existe(path.join(copia, MARCA))) copias.push(copia);
    }
    const comDigest = yield* Effect.forEach(copias, (copia) =>
      Effect.map(digestDe(copia), (digest) => ({ copia, digest })),
    );
    const publicado = instalada?.digest ?? comDigest[0]?.digest;
    // Out of the list there is no telling whose it is: it counts as the person's changes.
    return comDigest.map((uma) => ({
      ...uma,
      changed: instalada === undefined || uma.digest !== publicado,
    }));
  });
  /** One that can't be read is not taken for the one installed. */
  const mudou = (nome: string, instalada: typeof Instalada.Type | undefined) =>
    copiasDe(nome, instalada).pipe(
      Effect.map((copias) => copias.some(({ changed }) => changed)),
      Effect.orElseSucceed(() => true),
    );

  const anterioresDe = Effect.fnUntraced(function* (nome: string) {
    const ids = yield* fileSystem
      .readDirectory(path.join(anteriores, nome))
      .pipe(Effect.orElseSucceed((): Array<string> => []));
    const lidas: Array<typeof Anterior.Type & { readonly id: string }> = [];
    for (const id of ids) {
      const lida = yield* fileSystem
        .readFileString(path.join(anteriores, nome, id, "versao.json"))
        .pipe(Effect.map(decodeAnterior), Effect.orElseSucceed(Option.none));
      if (Option.isSome(lida)) lidas.push({ ...lida.value, id });
    }
    return lidas.toSorted((a, b) => (a.at < b.at ? 1 : -1));
  });
  const versoesDe = (nome: string) =>
    Effect.map(anterioresDe(nome), (lidas) =>
      lidas.map(({ id, at, changed }): JocaSkillVersion => ({ id, at, changed })),
    );

  /** What is about to be written over or deleted is kept first, or nothing is touched. */
  const guardarAnterior = Effect.fnUntraced(
    function* (nome: string) {
      const [chave, instalada] = instaladaCom(yield* lerInstaladas, nome) ?? [nome];
      const copias = yield* copiasDe(chave, instalada);
      const mudadas = copias.filter(({ changed }) => changed);
      const guardadas = yield* anterioresDe(chave);
      const at = DateTime.formatIso(yield* DateTime.now);
      const porGuardar = new Map(
        (mudadas.length > 0 ? mudadas : copias.slice(0, 1)).map((uma) => [uma.digest, uma]),
      );
      for (const { copia, digest, changed } of porGuardar.values()) {
        const id = guardadas.find((guardada) => guardada.digest === digest)?.id;
        const destino = path.join(anteriores, chave, id ?? NodeCrypto.randomUUID());
        if (id === undefined) {
          yield* fileSystem.makeDirectory(destino, { recursive: true, mode: 0o700 });
          yield* fileSystem.copy(copia, path.join(destino, "skill"));
          yield* fileSystem.remove(path.join(destino, "skill", MARCA), { force: true });
        }
        const dela = instalada ?? {
          source: { type: "folder" as const, path: copia },
          installedAt: at,
        };
        const json = yield* encodeAnterior({ ...dela, digest, at, changed });
        yield* fileSystem.writeFileString(path.join(destino, "versao.json"), json);
      }
    },
    Effect.mapError(
      disco("The version you have now could not be kept, so nothing was changed. Try again."),
    ),
  );
  const largarAnteriores = Effect.fnUntraced(
    function* (nome: string, usada?: string) {
      const iguais = (yield* anterioresDe(nome)).filter(({ changed }) => !changed);
      for (const id of [...iguais.slice(ANTERIORES_IGUAIS).map((uma) => uma.id), usada]) {
        if (id === undefined) continue;
        yield* fileSystem.remove(path.join(anteriores, nome, id), { recursive: true, force: true });
      }
    },
    (efeito) => Effect.ignore(efeito),
  );
  const donoDe = Effect.fnUntraced(function* (nome: string) {
    let marcada = false;
    for (const raiz of pastasDosAgentes) {
      const destino = path.join(raiz, nome);
      if (!(yield* existe(destino))) continue;
      if (!(yield* existe(path.join(destino, MARCA)))) return "person";
      marcada = true;
    }
    return marcada || (yield* eDaApp(nome)) ? "app" : null;
  });

  const verSkill = Effect.fnUntraced(function* (
    nome: string,
    origem: string,
    executaveis: ReadonlySet<string>,
  ) {
    const { ficheiros, bytes } = yield* ficheirosDe(origem);
    const lidos: Array<FicheiroDaSkill> = [];
    for (const { nome: ficheiro, caminho } of ficheiros) {
      const conteudo = yield* fileSystem
        .readFile(caminho)
        .pipe(Effect.mapError(disco("Could not read the skill.")));
      const { mode } = yield* fileSystem
        .stat(caminho)
        .pipe(Effect.mapError(disco("Could not read the skill.")));
      const texto = textoDe(conteudo);
      lidos.push({
        nome: ficheiro,
        texto,
        executavel: executaveis.has(caminho) || (mode & 0o111) !== 0,
        ...(texto === null ? { inicio: Buffer.from(conteudo.slice(0, 16)).toString("hex") } : {}),
      });
    }
    const principal = lidos.find((ficheiro) => ficheiro.nome === "SKILL.md")?.texto;
    if (principal === undefined || principal === null) {
      return yield* erro("not-a-skill", "There is no SKILL.md file there.");
    }
    const existing = yield* donoDe(nome);
    const [chave, instalada] = instaladaCom(yield* lerInstaladas, nome) ?? [];
    return {
      name: nome,
      description: lerCabecalho(principal)?.description ?? "",
      excerpt: principal.slice(0, EXCERTO),
      files: ficheiros.length,
      bytes,
      access: acessoDaSkill(lidos),
      existing,
      changed: existing === "app" && chave !== undefined && (yield* mudou(chave, instalada)),
      ...(existing === "app" && chave === undefined ? { unlisted: true } : {}),
    } satisfies JocaSkillPreview;
  });

  const limparEspera = Effect.gen(function* () {
    const limite = (yield* Clock.currentTimeMillis) - VALIDADE_MS;
    for (const id of yield* fileSystem.readDirectory(espera)) {
      const info = yield* fileSystem.stat(path.join(espera, id));
      if (Option.exists(info.mtime, (quando) => quando.getTime() < limite)) {
        yield* fileSystem.remove(path.join(espera, id), { recursive: true, force: true });
      }
    }
  }).pipe(Effect.ignore);

  const daPasta = Effect.fnUntraced(function* (caminho: string, destino: string) {
    if (!path.isAbsolute(caminho)) {
      return yield* erro("not-a-skill", "The folder needs its full path.");
    }
    const origem =
      path.basename(caminho) === "SKILL.md" ? path.dirname(caminho) : path.resolve(caminho);
    const nome = path.basename(origem);
    if (!NOME_DE_SKILL.test(nome) || !(yield* existe(path.join(origem, "SKILL.md")))) {
      return yield* erro("not-a-skill", "There is no SKILL.md file there.");
    }
    yield* ficheirosDe(origem);
    yield* fileSystem
      .copy(origem, path.join(destino, nome))
      .pipe(Effect.mapError(disco("Could not read the skill.")));
    return { nomes: [nome], executaveis: new Set<string>() };
  });

  const doLink = Effect.fnUntraced(function* (link: string, destino: string) {
    const alvo = destinoDoLink(link);
    if (alvo === null) {
      return yield* erro("invalid-link", "Only public https links can be opened.");
    }
    const bytes = yield* descarregar(alvo.url);
    const partes = new URL(link).pathname.split("/").filter((parte) => parte !== "");
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
      const zip = path.join(destino, ".descarregado.zip");
      yield* fileSystem
        .writeFile(zip, bytes)
        .pipe(Effect.mapError(disco("Could not save the download.")));
      const nomeDaRaiz = alvo.url.hostname === "codeload.github.com" ? partes[1] : partes.at(-1);
      const tiradas = yield* tirarSkillsDoZip({
        zip,
        destino,
        pasta: alvo.pasta,
        nomeDaRaiz: (nomeDaRaiz ?? "").replace(/\.(?:zip|git)$/u, ""),
      });
      yield* fileSystem.remove(zip).pipe(Effect.ignore);
      return tiradas;
    }
    const texto = bytes.includes(0) ? "" : new TextDecoder().decode(bytes);
    const cabecalho = lerCabecalho(texto);
    if (cabecalho === null || !NOME_DE_SKILL.test(cabecalho.name)) {
      return yield* erro("not-a-skill", "This link is a page, not a skill.");
    }
    yield* fileSystem
      .makeDirectory(path.join(destino, cabecalho.name))
      .pipe(
        Effect.andThen(
          fileSystem.writeFileString(path.join(destino, cabecalho.name, "SKILL.md"), texto),
        ),
        Effect.mapError(disco("Could not save the download.")),
      );
    return { nomes: [cabecalho.name], executaveis: new Set<string>() };
  });

  const prever: JocaSkillsDaApp["Service"]["prever"] = Effect.fn("JocaSkillsDaApp.prever")(
    function* (source) {
      yield* limparEspera;
      const previewId = NodeCrypto.randomUUID();
      const destino = path.join(espera, previewId);
      yield* fileSystem
        .makeDirectory(destino, { recursive: true, mode: 0o700 })
        .pipe(Effect.mapError(disco("Could not prepare a folder for the skill.")));
      return yield* Effect.gen(function* () {
        const { nomes, executaveis } =
          source.type === "folder"
            ? yield* daPasta(source.path, destino)
            : yield* doLink(source.url, destino);
        const skills = yield* Effect.forEach(nomes, (nome) =>
          verSkill(nome, path.join(destino, nome), executaveis),
        );
        yield* gravarOrigem(destino, source);
        return { previewId, skills };
      }).pipe(
        Effect.tapError(() =>
          fileSystem.remove(destino, { recursive: true, force: true }).pipe(Effect.ignore),
        ),
      );
    },
  );

  const encodeOrigem = Schema.encodeEffect(Schema.fromJsonString(JocaSkillSource));
  const decodeOrigem = Schema.decodeUnknownOption(Schema.fromJsonString(JocaSkillSource));
  const gravarOrigem = (destino: string, source: JocaSkillSource) =>
    encodeOrigem(source).pipe(
      Effect.flatMap((json) =>
        fileSystem.writeFileString(path.join(destino, ".origem.json"), json),
      ),
      Effect.mapError(disco("Could not prepare the skill.")),
    );

  const lerDescricao = (caminho: string) =>
    fileSystem.readFileString(path.join(caminho, "SKILL.md")).pipe(
      Effect.map((texto) => lerCabecalho(texto)?.description ?? ""),
      Effect.option,
    );

  const rascunhos = Effect.gen(function* () {
    const encontrados: Array<JocaSkillDraft> = [];
    const lista = yield* assistentes.listar;
    for (const { id, name, state } of lista) {
      if (state !== "ready") continue;
      const secretaria = yield* assistentes.secretaria(id);
      yield* separarRascunhos(secretaria, ficheiroDasAprovadas(path, config.baseDir, id)).pipe(
        comDisco,
      );
      const daqui = path.join(secretaria, PASTA_DOS_RASCUNHOS);
      const nomes = yield* fileSystem
        .readDirectory(daqui)
        .pipe(Effect.orElseSucceed((): Array<string> => []));
      for (const nome of nomes) {
        if (!NOME_DE_SKILL.test(nome)) continue;
        const caminho = path.join(daqui, nome);
        const description = yield* lerDescricao(caminho);
        if (Option.isNone(description)) continue;
        encontrados.push({
          assistantId: id,
          assistantName: name,
          name: nome,
          description: description.value,
          path: caminho,
        });
      }
    }
    return encontrados;
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not look for skills written by assistants", { cause }).pipe(
        Effect.as<ReadonlyArray<JocaSkillDraft>>([]),
      ),
    ),
  );

  const ler: JocaSkillsDaApp["Service"]["ler"] = Effect.gen(function* () {
    const instaladas = yield* lerInstaladas;
    const installed: Array<JocaInstalledSkill> = [];
    for (const [name, instalada] of Object.entries(instaladas)) {
      const description = yield* lerDescricao(path.join(pasta, name));
      if (Option.isNone(description)) continue;
      installed.push({
        name,
        description: description.value,
        source: instalada.source,
        installedAt: instalada.installedAt,
        changed: yield* mudou(name, instalada),
        previous: yield* versoesDe(name),
      });
    }
    const drafts: Array<JocaSkillDraft> = [];
    for (const rascunho of yield* rascunhos) {
      const dela = Object.values(instaladas).find(
        ({ source }) => source.type === "folder" && source.path === rascunho.path,
      );
      // One the assistant wrote again after it was installed waits for the person like a new one.
      const igual =
        dela !== undefined &&
        (yield* digestDe(rascunho.path).pipe(
          Effect.map((digest) => digest === dela.digest),
          Effect.orElseSucceed(() => false),
        ));
      if (!igual) drafts.push(rascunho);
    }
    const removed: Array<JocaSkillsResult["removed"][number]> = [];
    for (const name of yield* fileSystem
      .readDirectory(anteriores)
      .pipe(Effect.orElseSucceed((): Array<string> => []))) {
      if (instaladaCom(instaladas, name) !== undefined) continue;
      const previous = yield* versoesDe(name);
      if (previous.length > 0) removed.push({ name, previous });
    }
    return {
      installed: installed.toSorted((a, b) => a.name.localeCompare(b.name)),
      drafts,
      removed: removed.toSorted((a, b) => a.name.localeCompare(b.name)),
    };
  }).pipe(Effect.withSpan("JocaSkillsDaApp.ler"));

  const porEm = Effect.fnUntraced(function* (
    name: string,
    origem: string,
    source: JocaSkillSource,
  ) {
    if ((yield* donoDe(name)) === "person") {
      return yield* erro("exists", `You already have a skill of yours called ${name}.`);
    }
    const outras = Object.entries(yield* lerInstaladas).filter(
      ([outra]) => outra.toLowerCase() !== name.toLowerCase(),
    );
    yield* guardarAnterior(name);
    const trocas: Array<Effect.Success<ReturnType<typeof trocarPasta>>> = [];
    yield* Effect.gen(function* () {
      trocas.push(yield* trocarPasta(origem, path.join(pasta, name), false));
      // Two of them may be one folder with a link to it: a second swap would lose the first's copy.
      const trocadas = new Set<string>();
      for (const raiz of pastasDosAgentes) {
        yield* fileSystem.makeDirectory(raiz, { recursive: true, mode: 0o700 });
        const verdadeira = yield* fileSystem.realPath(raiz);
        if (trocadas.has(verdadeira)) continue;
        trocadas.add(verdadeira);
        trocas.push(yield* trocarPasta(origem, path.join(verdadeira, name), true));
      }
      yield* gravarInstaladas({
        ...Object.fromEntries(outras),
        [name]: {
          source,
          installedAt: DateTime.formatIso(yield* DateTime.now),
          digest: yield* digestDe(path.join(pasta, name)),
        },
      });
    }).pipe(
      comDisco,
      Effect.tapError(() =>
        Effect.forEach(trocas.toReversed(), ({ repor }) =>
          repor.pipe(
            Effect.catch((cause) =>
              Effect.logWarning("A skill's folder was not put back", { name, cause }),
            ),
          ),
        ),
      ),
      Effect.mapError(
        disco(
          `Could not install the skill ${name}, so everything is as it was. Another program may have its files open: close it and try again.`,
        ),
      ),
    );
    yield* Effect.forEach(trocas, ({ largar }) => largar);
  });

  const instalar: JocaSkillsDaApp["Service"]["instalar"] = Effect.fn("JocaSkillsDaApp.instalar")(
    function* ({ previewId, name }) {
      const vista = path.join(espera, previewId);
      const origem = path.join(vista, name);
      const source = /^[0-9a-f-]{36}$/u.test(previewId)
        ? yield* fileSystem.readFileString(path.join(vista, ".origem.json")).pipe(
            Effect.map(decodeOrigem),
            Effect.orElseSucceed(() => Option.none<JocaSkillSource>()),
          )
        : Option.none<JocaSkillSource>();
      if (
        Option.isNone(source) ||
        !NOME_DE_SKILL.test(name) ||
        !(yield* existe(path.join(origem, "SKILL.md")))
      ) {
        return yield* erro("expired", "This preview is no longer here. Open the skill again.");
      }
      yield* porEm(name, origem, source.value);
      yield* largarAnteriores(name);
      return yield* ler;
    },
    cadeado.withPermits(1),
  );

  const voltar: JocaSkillsDaApp["Service"]["voltar"] = Effect.fn("JocaSkillsDaApp.voltar")(
    function* ({ name, versionId }) {
      const versao = NOME_DE_SKILL.test(name)
        ? (yield* anterioresDe(name)).find(({ id }) => id === versionId)
        : undefined;
      if (versao === undefined) {
        return yield* erro("expired", "This version is no longer here.");
      }
      yield* porEm(name, path.join(anteriores, name, versao.id, "skill"), versao.source);
      yield* largarAnteriores(name, versao.id);
      return yield* ler;
    },
    cadeado.withPermits(1),
  );

  const apagarRascunho = Effect.fnUntraced(function* (id: AssistantId, nome: string) {
    const secretaria = yield* assistentes
      .secretaria(id)
      .pipe(Effect.mapError(() => erro("no-assistant", "This assistant is no longer here.")));
    yield* fileSystem
      .remove(path.join(secretaria, PASTA_DOS_RASCUNHOS, nome), { recursive: true, force: true })
      .pipe(Effect.mapError(disco("Could not delete the draft.")));
  });

  const apagar: JocaSkillsDaApp["Service"]["apagar"] = Effect.fn("JocaSkillsDaApp.apagar")(
    function* ({ name, draftOf, forget }) {
      if (!NOME_DE_SKILL.test(name)) return yield* erro("not-installed", "This skill is not here.");
      if (draftOf !== undefined) {
        yield* apagarRascunho(draftOf, name);
        return yield* ler;
      }
      const instaladas = yield* lerInstaladas;
      if (forget === true && instaladaCom(instaladas, name) === undefined) {
        yield* fileSystem
          .remove(path.join(anteriores, name), { recursive: true, force: true })
          .pipe(Effect.mapError(disco(`Could not delete the skill ${name}.`)));
        return yield* ler;
      }
      if (!Object.hasOwn(instaladas, name)) {
        return yield* erro("not-installed", "Only skills the app installed can be deleted here.");
      }
      yield* guardarAnterior(name);
      yield* Effect.gen(function* () {
        for (const raiz of pastasDosAgentes) {
          const destino = path.join(raiz, name);
          // The person may have put one of theirs in its place.
          if (yield* existe(path.join(destino, MARCA))) {
            yield* fileSystem.remove(destino, { recursive: true, force: true });
          }
        }
        yield* fileSystem.remove(path.join(pasta, name), { recursive: true, force: true });
      }).pipe(Effect.mapError(disco(`Could not delete the skill ${name}.`)));
      yield* gravarInstaladas(
        Object.fromEntries(Object.entries(instaladas).filter(([nome]) => nome !== name)),
      );
      return yield* ler;
    },
    cadeado.withPermits(1),
  );

  const explicar: JocaSkillsDaApp["Service"]["explicar"] = Effect.fn("JocaSkillsDaApp.explicar")(
    function* ({ skills, language }) {
      const chaveDe = ({ name, description }: PorExplicar) =>
        NodeCrypto.createHash("sha256")
          .update(`${language}\n${name}\n${description}`)
          .digest("hex")
          .slice(0, 24);
      const guardadas = yield* lerJson(ficheiroDasExplicacoes, decodeExplicacoes, {});
      const agora = yield* Clock.currentTimeMillis;
      const novas: Record<string, (typeof Explicacoes.Type)[string]> = {};
      const faltam = skills.filter(
        (skill) =>
          skill.description.trim() !== "" &&
          porPedir(guardadas[chaveDe(skill)], agora) &&
          procurarAmeaca(skill.description) === null,
      );
      const { textGenerationModelSelection } = yield* settings.getSettings.pipe(
        Effect.mapError(disco("Could not read the settings.")),
      );
      for (let i = 0; i < faltam.length; i += POR_PEDIDO) {
        const lote = faltam.slice(i, i + POR_PEDIDO);
        const resposta = yield* Effect.scoped(
          Effect.gen(function* () {
            // The model runs in an empty folder: it only gets the descriptions.
            const cwd = yield* fileSystem.makeTempDirectoryScoped({ prefix: "joca-skills-" });
            return yield* textGeneration.generateTranscriptionPostProcessing({
              cwd,
              prompt: pedidoDeExplicacao(lote, language),
              modelSelection: textGenerationModelSelection,
            });
          }),
        ).pipe(
          Effect.timeout("90 seconds"),
          Effect.catch((cause) =>
            Effect.logWarning("Skills were not explained", { cause }).pipe(Effect.as(null)),
          ),
        );
        // Without a model, the page keeps the author's words.
        if (resposta === null) {
          for (const skill of faltam.slice(i)) {
            novas[chaveDe(skill)] = { again: agora + DE_NOVO_DEPOIS_DE_FALHAR_MS };
          }
          break;
        }
        const porNome = new Map(lerExplicacoes(resposta.transcription, lote));
        for (const skill of lote) {
          novas[chaveDe(skill)] = porNome.get(skill.name) ?? {
            again: agora + DE_NOVO_DEPOIS_DE_NADA_MS,
          };
        }
      }
      const todas = { ...guardadas, ...novas };
      if (Object.keys(novas).length > 0) {
        yield* encodeExplicacoes(todas).pipe(
          Effect.flatMap((json) => gravarJson(ficheiroDasExplicacoes, json)),
          Effect.catch((cause) => Effect.logWarning("Explanations were not kept", { cause })),
        );
      }
      return {
        explanations: Object.fromEntries(
          skills.flatMap((skill) => {
            const frase = todas[chaveDe(skill)];
            return typeof frase === "string" ? [[skill.name, frase]] : [];
          }),
        ),
      };
    },
    cadeadoDasExplicacoes.withPermits(1),
  );

  const pedir: JocaSkillsDaApp["Service"]["pedir"] = Effect.fn("JocaSkillsDaApp.pedir")(function* ({
    assistantId,
    request,
  }) {
    const semAssistente = () => erro("no-assistant", "This assistant is not ready.");
    const assistente = yield* assistentes.obter(assistantId).pipe(Effect.mapError(semAssistente));
    if (assistente.mainThreadId === null || assistente.projectId === null) {
      return yield* semAssistente();
    }
    const secretaria = yield* assistentes
      .secretaria(assistantId)
      .pipe(Effect.mapError(semAssistente));
    const id = `joca-skill:${NodeCrypto.randomUUID()}`;
    yield* threads
      .sendToThread({
        threadId: assistente.mainThreadId,
        projectId: assistente.projectId,
        commandId: CommandId.make(id),
        messageId: MessageId.make(id),
        text: [
          `Escreve uma skill nova: ${request}`,
          "",
          `Guarda-a em ${path.join(secretaria, PASTA_DOS_RASCUNHOS, "<nome-curto>", "SKILL.md")}, com «name» e «description» no cabeçalho. A descrição diz numa frase simples o que faz e quando se usa.`,
          "Não a instales nem a copies para outra pasta: eu vejo-a e instalo-a em Definições → Skills.",
        ].join("\n"),
        attachments: [],
        mode: "auto",
        createdBy: "user",
        creationSource: "server",
      })
      .pipe(Effect.mapError(() => erro("io", "The request did not reach the assistant.")));
    return { threadId: assistente.mainThreadId };
  });

  return JocaSkillsDaApp.of({ ler, prever, instalar, apagar, voltar, explicar, pedir });
});

export const layer = Layer.effect(JocaSkillsDaApp, make).pipe(Layer.provide(JocaAssistentes.layer));
