/**
 * An assistant's own skills. `.agents/skills` is the source, which Codex and Gemini read;
 * `.claude/skills` holds copies for Claude, not links: Windows may ask for rights to make one.
 */
import {
  type AssistantId,
  type JocaAssistantSkillsResult,
  JocaAssistantsError,
} from "@t3tools/contracts";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- a synchronous sha256 over files already read.
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ServerConfig from "../../config.ts";
import { MARCA, trocarPasta } from "../skills/trocar.ts";
import { erroDeDisco } from "./criar.ts";
import * as JocaAssistentes from "./JocaAssistentes.ts";

const NOME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;
const MAXIMO_DE_FICHEIROS = 500;
const MAXIMO_DE_BYTES = 20 * 1024 * 1024;
/** In the assistant's folder: skills it wrote, which do nothing until the person installs them. */
export const PASTA_DOS_RASCUNHOS = "skills-novas";

/** Null for one that was already in use before the app wrote down where they come from. */
const Origem = Schema.NullOr(Schema.Struct({ path: Schema.String, digest: Schema.String }));
/** By name in lower case, since Windows and macOS see `Foto` and `foto` as the same folder. */
const Aprovadas = Schema.Struct({
  skills: Schema.Record(Schema.String, Origem),
  /** The person's own in `.claude/skills`, which are not copies of the ones above. */
  soClaude: Schema.Array(Schema.String),
});
const AprovadasJson = Schema.fromJsonString(Aprovadas);
const decodeAprovadas = Schema.decodeUnknownEffect(AprovadasJson);
const encodeAprovadas = Schema.encodeSync(AprovadasJson);

/**
 * Which skills an assistant was given through the app, and how they were then. Out of its own
 * folder, so that writing there does not approve anything.
 */
export const ficheiroDasAprovadas = (path: Path.Path, baseDir: string, id: AssistantId) =>
  path.join(baseDir, "skills", ".aprovadas", `${encodeURIComponent(id)}.json`);

// One per process: the app's skills and the assistants' both set drafts apart.
const cadeado = Semaphore.makeUnsafe(1);

const Cabecalho = Schema.Struct({ description: Schema.optional(Schema.String) });
const decodeCabecalho = Schema.decodeUnknownOption(Cabecalho);

const invalida = (detail: string) => new JocaAssistantsError({ reason: "invalid", detail });

/** "" when the skill does not say what it is for, or says it in YAML that does not parse. */
const descricaoDaSkill = Effect.fnUntraced(function* (texto: string) {
  const bloco = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/u.exec(texto)?.[1];
  if (bloco === undefined) return "";
  const { parse } = yield* Effect.promise(() => import("yaml"));
  const lido = yield* Effect.try({
    try: () => parse(bloco) as unknown,
    catch: () => invalida("The skill's header does not parse."),
  }).pipe(Effect.option);
  return Option.getOrUndefined(Option.flatMap(lido, decodeCabecalho))?.description?.trim() ?? "";
});

const nomesEm = Effect.fnUntraced(function* (raiz: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const nomes = yield* fileSystem.readDirectory(raiz).pipe(
    Effect.catchIf(
      (error) => error.reason._tag === "NotFound",
      () => Effect.succeed<Array<string>>([]),
    ),
  );
  return yield* Effect.filter(nomes, (nome) =>
    NOME.test(nome) ? fileSystem.exists(path.join(raiz, nome, "SKILL.md")) : Effect.succeed(false),
  );
});
/** In `.claude/skills` and not a copy the app made. */
const semMarca = Effect.fnUntraced(function* (secretaria: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const raiz = path.join(secretaria, ".claude", "skills");
  return yield* Effect.filter(yield* nomesEm(raiz), (nome) =>
    Effect.map(fileSystem.exists(path.join(raiz, nome, MARCA)), (marcada) => !marcada),
  );
});

const gravarAprovadas = Effect.fnUntraced(function* (
  ficheiro: string,
  aprovadas: typeof Aprovadas.Type,
) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  yield* fileSystem.makeDirectory(path.dirname(ficheiro), { recursive: true, mode: 0o700 });
  yield* fileSystem.writeFileString(`${ficheiro}.tmp`, encodeAprovadas(aprovadas), { mode: 0o600 });
  yield* fileSystem.rename(`${ficheiro}.tmp`, ficheiro);
});

/**
 * The first time, before the assistant's next session, what it already uses goes on in use: the
 * person or an earlier version of the app put it there. One that cannot be read is an error.
 */
const lerAprovadas = Effect.fnUntraced(function* (secretaria: string, ficheiro: string) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  if (yield* fileSystem.exists(ficheiro)) {
    return yield* decodeAprovadas(yield* fileSystem.readFileString(ficheiro));
  }
  const nomes = yield* nomesEm(path.join(secretaria, ".agents", "skills"));
  const aprovadas: typeof Aprovadas.Type = {
    skills: Object.fromEntries(nomes.map((nome) => [nome.toLowerCase(), null])),
    soClaude: (yield* semMarca(secretaria)).map((nome) => nome.toLowerCase()),
  };
  yield* gravarAprovadas(ficheiro, aprovadas);
  return aprovadas;
});

const separarSemCadeado = Effect.fn("separarRascunhos")(
  function* (secretaria: string, ficheiro: string) {
    const fileSystem = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const rascunhos = path.join(secretaria, PASTA_DOS_RASCUNHOS);
    const { skills, soClaude } = yield* lerAprovadas(secretaria, ficheiro);
    const daFonte = path.join(secretaria, ".agents", "skills");
    const novas = [
      ...(yield* nomesEm(daFonte))
        .filter((nome) => !Object.hasOwn(skills, nome.toLowerCase()))
        .map((nome) => path.join(daFonte, nome)),
      ...(yield* semMarca(secretaria))
        .filter((nome) => !soClaude.includes(nome.toLowerCase()))
        .map((nome) => path.join(secretaria, ".claude", "skills", nome)),
    ];
    for (const pasta of novas) {
      const nome = path.basename(pasta);
      let destino = path.join(rascunhos, nome);
      for (let n = 2; yield* fileSystem.exists(destino); n += 1) {
        destino = path.join(rascunhos, `${nome.slice(0, 60)}-${n}`);
      }
      yield* fileSystem.makeDirectory(rascunhos, { recursive: true, mode: 0o700 });
      yield* fileSystem.rename(pasta, destino);
    }
  },
  Effect.catch((cause) => Effect.logWarning("New skills were not set apart", { cause })),
);
/** What appeared in its skill folders without the person's yes goes to the drafts, whole. */
export const separarRascunhos = (secretaria: string, ficheiro: string) =>
  separarSemCadeado(secretaria, ficheiro).pipe(cadeado.withPermits(1));

type Skills = JocaAssistantSkillsResult["skills"];

export class JocaSkillsDoAssistente extends Context.Service<
  JocaSkillsDoAssistente,
  {
    readonly ler: (id: AssistantId) => Effect.Effect<Skills, JocaAssistantsError>;
    /** The same, with where each came from and whether it changed since, which reads every file. */
    readonly lerComOrigem: (id: AssistantId) => Effect.Effect<Skills, JocaAssistantsError>;
    /**
     * `sourcePath`: the skill's folder, or its SKILL.md. Never writes over one that came from
     * elsewhere or that the assistant changed.
     */
    readonly juntar: (
      id: AssistantId,
      sourcePath: string,
    ) => Effect.Effect<void, JocaAssistantsError>;
    readonly retirar: (id: AssistantId, name: string) => Effect.Effect<void, JocaAssistantsError>;
    /**
     * When a session starts: renews the copies for Claude, and sets apart what the assistant wrote
     * there by itself.
     */
    readonly espelhar: (id: AssistantId) => Effect.Effect<void, JocaAssistantsError>;
  }
>()("t3/joca/assistentes/skills/JocaSkillsDoAssistente") {}

const make = Effect.gen(function* () {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const assistentes = yield* JocaAssistentes.JocaAssistentes;
  const { baseDir } = yield* ServerConfig.ServerConfig;

  const fonteDe = (secretaria: string) => path.join(secretaria, ".agents", "skills");
  const copiaDe = (secretaria: string) => path.join(secretaria, ".claude", "skills");

  const listar = (pasta: string) =>
    fileSystem.readDirectory(pasta).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.succeed<Array<string>>([]),
      ),
      Effect.flatMap(
        Effect.filter((nome) =>
          NOME.test(nome)
            ? fileSystem.exists(path.join(pasta, nome, "SKILL.md"))
            : Effect.succeed(false),
        ),
      ),
      Effect.map((nomes) => nomes.toSorted((a, b) => a.localeCompare(b))),
      Effect.mapError(() => erroDeDisco("Could not read the assistant's skills.")),
    );

  const comDisco = Effect.provide(
    Layer.merge(Layer.succeed(FileSystem.FileSystem, fileSystem), Layer.succeed(Path.Path, path)),
  );
  const aprovadasDe = Effect.fnUntraced(function* (id: AssistantId, secretaria: string) {
    const ficheiro = ficheiroDasAprovadas(path, baseDir, id);
    const registo = yield* lerAprovadas(secretaria, ficheiro).pipe(
      comDisco,
      Effect.mapError(() =>
        erroDeDisco(
          `The list of this assistant's skills can't be read. Put ${ficheiro} right, or move it out of there.`,
        ),
      ),
    );
    return {
      registo,
      gravar: (skills: typeof registo.skills) =>
        gravarAprovadas(ficheiro, { ...registo, skills }).pipe(
          comDisco,
          Effect.mapError(() => erroDeDisco("Could not save the list of the assistant's skills.")),
        ),
    };
  });
  const aprovadas = Effect.fnUntraced(function* (id: AssistantId, secretaria: string) {
    const { registo } = yield* aprovadasDe(id, secretaria);
    return (yield* listar(fonteDe(secretaria))).filter((nome) =>
      Object.hasOwn(registo.skills, nome.toLowerCase()),
    );
  });

  const naoSeLe =
    (origem: string) =>
    <A, R>(leitura: Effect.Effect<A, PlatformError.PlatformError, R>) =>
      leitura.pipe(
        Effect.tapError((cause) => Effect.logWarning("Could not read a skill", { cause, origem })),
        Effect.mapError(() => invalida("Could not read the skill.")),
      );

  /** Refuses links and oversized folders before anything is copied. */
  const verificar = Effect.fn("JocaSkillsDoAssistente.verificar")(function* (origem: string) {
    const nomes = yield* fileSystem
      .readDirectory(origem, { recursive: true })
      .pipe(naoSeLe(origem));
    if (nomes.length > MAXIMO_DE_FICHEIROS) {
      return yield* invalida(`This skill has more than ${MAXIMO_DE_FICHEIROS} files.`);
    }
    let total = 0;
    for (const nome of nomes) {
      const caminho = path.join(origem, nome);
      const ligacao = yield* fileSystem.readLink(caminho).pipe(Effect.option);
      if (Option.isSome(ligacao)) {
        return yield* invalida("This skill has links to other files, which are not copied.");
      }
      const info = yield* fileSystem.stat(caminho).pipe(naoSeLe(origem));
      if (info.type === "File") total += Number(info.size);
    }
    if (total > MAXIMO_DE_BYTES) return yield* invalida("This skill is larger than 20 MB.");
  });

  const resumoDe = Effect.fnUntraced(
    function* (pasta: string) {
      const nomes = yield* fileSystem.readDirectory(pasta, { recursive: true });
      const hash = NodeCrypto.createHash("sha256");
      for (const nome of nomes.toSorted()) {
        const caminho = path.join(pasta, nome);
        if (nome === MARCA || (yield* fileSystem.stat(caminho)).type !== "File") continue;
        hash.update(`${nome.replaceAll("\\", "/")}\0`).update(yield* fileSystem.readFile(caminho));
      }
      return hash.digest("hex");
    },
    Effect.mapError(() => erroDeDisco("Could not read the assistant's skills.")),
  );

  const espelharPasta = Effect.fn("JocaSkillsDoAssistente.espelharPasta")(function* (
    id: AssistantId,
    secretaria: string,
  ) {
    const fonte = fonteDe(secretaria);
    const copia = copiaDe(secretaria);
    const skills = yield* aprovadas(id, secretaria);
    const copiadas = yield* listar(copia);
    if (skills.length === 0 && copiadas.length === 0) return;
    const eCopia = (nome: string) => fileSystem.exists(path.join(copia, nome, MARCA));
    yield* Effect.gen(function* () {
      for (const nome of copiadas) {
        if (!skills.includes(nome) && (yield* eCopia(nome))) {
          yield* fileSystem.remove(path.join(copia, nome), { recursive: true });
        }
      }
      for (const nome of skills) {
        if (copiadas.includes(nome) && !(yield* eCopia(nome))) continue;
        const troca = yield* trocarPasta(path.join(fonte, nome), path.join(copia, nome), true);
        yield* troca.largar;
      }
    }).pipe(
      comDisco,
      Effect.mapError(() => erroDeDisco("Could not copy the skills for Claude.")),
    );
  });

  const ler = Effect.fn("JocaSkillsDoAssistente.ler")(function* (id: AssistantId) {
    const secretaria = yield* assistentes.secretaria(id);
    const fonte = fonteDe(secretaria);
    return yield* Effect.forEach(yield* aprovadas(id, secretaria), (nome) => {
      const caminho = path.join(fonte, nome, "SKILL.md");
      return fileSystem.readFileString(caminho).pipe(
        Effect.mapError(() => erroDeDisco(`Could not read the skill ${nome}.`)),
        // Named by its folder, which is what `retirar` takes.
        Effect.flatMap(descricaoDaSkill),
        Effect.map((description) => ({ name: nome, description, path: caminho })),
      );
    });
  });

  return JocaSkillsDoAssistente.of({
    ler,
    lerComOrigem: Effect.fn("JocaSkillsDoAssistente.lerComOrigem")(function* (id) {
      const { registo } = yield* aprovadasDe(id, yield* assistentes.secretaria(id));
      return yield* Effect.forEach(yield* ler(id), (skill) =>
        Effect.gen(function* () {
          const pasta = path.dirname(skill.path);
          const origem = registo.skills[skill.name.toLowerCase()] ?? null;
          const changed = origem === null || origem.digest !== (yield* resumoDe(pasta));
          return { ...skill, origin: origem?.path ?? null, changed };
        }),
      );
    }),
    juntar: Effect.fn("JocaSkillsDoAssistente.juntar")(function* (id, sourcePath) {
      const secretaria = yield* assistentes.secretaria(id);
      const limpo = sourcePath.trim();
      if (!path.isAbsolute(limpo)) return yield* invalida("The skill needs its full path.");
      const origem =
        path.basename(limpo) === "SKILL.md" ? path.dirname(limpo) : path.resolve(limpo);
      const nome = path.basename(origem);
      const temSkill = yield* fileSystem
        .exists(path.join(origem, "SKILL.md"))
        .pipe(Effect.orElseSucceed(() => false));
      if (!NOME.test(nome) || !temSkill) {
        return yield* invalida("This is not a skill: it needs a SKILL.md file.");
      }
      const destino = path.join(fonteDe(secretaria), nome);
      if (path.resolve(origem) !== path.resolve(destino)) {
        yield* verificar(origem);
        const nova = { path: path.join(origem, "SKILL.md"), digest: yield* resumoDe(origem) };
        const { registo, gravar } = yield* aprovadasDe(id, secretaria);
        const jaTem = yield* fileSystem
          .exists(path.join(destino, "SKILL.md"))
          .pipe(Effect.orElseSucceed(() => false));
        if (jaTem) {
          const antes = registo.skills[nome.toLowerCase()];
          const agora = yield* resumoDe(destino);
          const igual = agora === nova.digest;
          if (!igual && antes?.path !== nova.path) {
            return yield* invalida(
              `The assistant already has another skill called ${nome}. Take that one away first.`,
            );
          }
          if (!igual && antes?.digest !== agora) {
            return yield* invalida(
              `The assistant changed its skill ${nome}. Take it away first if you want the original back.`,
            );
          }
        }
        const troca = yield* trocarPasta(origem, destino, false).pipe(
          comDisco,
          Effect.mapError(() => erroDeDisco(`Could not copy the skill ${nome}.`)),
        );
        yield* gravar({ ...registo.skills, [nome.toLowerCase()]: nova }).pipe(
          Effect.tapError(() => Effect.ignore(troca.repor)),
        );
        yield* troca.largar;
      }
      yield* espelharPasta(id, secretaria);
    }, cadeado.withPermits(1)),
    retirar: Effect.fn("JocaSkillsDoAssistente.retirar")(function* (id, name) {
      if (!NOME.test(name)) return yield* invalida("This skill does not exist.");
      const secretaria = yield* assistentes.secretaria(id);
      const { registo, gravar } = yield* aprovadasDe(id, secretaria);
      yield* fileSystem
        .remove(path.join(fonteDe(secretaria), name), { recursive: true, force: true })
        .pipe(Effect.mapError(() => erroDeDisco(`Could not remove the skill ${name}.`)));
      yield* gravar(
        Object.fromEntries(
          Object.entries(registo.skills).filter(([nome]) => nome !== name.toLowerCase()),
        ),
      );
      yield* espelharPasta(id, secretaria);
    }, cadeado.withPermits(1)),
    espelhar: Effect.fn("JocaSkillsDoAssistente.espelhar")(function* (id) {
      const secretaria = yield* assistentes.secretaria(id);
      yield* separarSemCadeado(secretaria, ficheiroDasAprovadas(path, baseDir, id)).pipe(comDisco);
      yield* espelharPasta(id, secretaria);
    }, cadeado.withPermits(1)),
  });
});

export const layer = Layer.effect(JocaSkillsDoAssistente, make).pipe(
  Layer.provide(JocaAssistentes.layer),
);
