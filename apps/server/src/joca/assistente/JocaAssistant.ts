// JOCA: ASSIST — a casa do assistente pessoal: uma pasta na pasta de dados, com a identidade
// semeada uma vez, e o projeto «JOCA» que a tem como workspace.
import type { ProjectId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import * as ServerConfig from "../../config.ts";
import * as ManagedProjectFolders from "../../project/ManagedProjectFolders.ts";
import * as ProjectService from "../../project/ProjectService.ts";
import * as ServerSettings from "../../serverSettings.ts";
import { MARCA_DE_APAGADO } from "../assistentes/apagar.ts";
import { jocaViveNoutraMaquina } from "./casa.ts";
import {
  JOCA_ASSISTANT_AGENTS_MD,
  JOCA_ASSISTANT_CLAUDE_MD,
  JOCA_ASSISTANT_INSTRUCOES_MD,
  JOCA_ASSISTANT_PREFERENCIAS_MD,
} from "./identidade.ts";
// JOCA: PERFIL
import { definirPastaDoJoca } from "./perfil.ts";

export class JocaAssistantError extends Schema.TaggedError<JocaAssistantError>()(
  "JocaAssistantError",
  {
    // JOCA: JOCA-CHEFE — "elsewhere": `maquina.json` names another machine as JOCA's home.
    reason: Schema.Literals(["unavailable", "folder", "project", "settings", "elsewhere"]),
    path: Schema.String,
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "unavailable":
        return "Assistants are not available on this machine: its data folder is inside a Git repository, or Git could not be checked.";
      case "folder":
        return "Failed to create the assistant's folder.";
      case "project":
        return "Failed to create the assistant's project.";
      case "settings":
        return "Failed to save the assistant project's settings.";
      case "elsewhere":
        return "The assistant lives on another machine; open it there.";
    }
  }
}

/** Where JOCA lives, whether or not this home allows it. */
export const jocaAssistantRoot = (baseDir: string, path: Path.Path) =>
  path.resolve(baseDir, "joca");

export class JocaAssistant extends Context.Service<
  JocaAssistant,
  {
    /** None where threads without a project are off too: the home sits inside a Git checkout. */
    readonly root: Effect.Effect<Option.Option<string>>;
    /**
     * JOCA's folder and project, where there is a JOCA. Never makes one: an assistant is created by
     * the person, and one made here would come in as the old JOCA, allowed to do everything.
     * Without it, the project of the chats without a project.
     */
    readonly ensure: Effect.Effect<
      { readonly projectId: ProjectId; readonly workspaceRoot: string },
      JocaAssistantError
    >;
  }
>()("t3/joca/assistente/JocaAssistant") {}

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const projects = yield* ProjectService.ProjectService;
  const managedFolders = yield* ManagedProjectFolders.ManagedProjectFolders;
  const serverSettings = yield* ServerSettings.ServerSettingsService;

  const folder = jocaAssistantRoot(config.baseDir, path);
  // JOCA: PERFIL — threads running in this folder get the assistant profile (perfil.ts).
  yield* Effect.acquireRelease(
    Effect.sync(() => definirPastaDoJoca(folder)),
    () => Effect.sync(() => definirPastaDoJoca(undefined)),
  );

  const root: JocaAssistant["Service"]["root"] = managedFolders.scratchRoot.pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeedNone,
        onSome: () =>
          projects.getByWorkspaceRoot(folder).pipe(
            Effect.map(Option.map((project) => project.workspaceRoot)),
            Effect.catch((error) =>
              // Before the first ensure the folder is missing, which is not worth a warning.
              error.operation === "normalize-workspace"
                ? Effect.succeedNone
                : Effect.logWarning("Could not look up the JOCA project.", error).pipe(
                    Effect.as(Option.none<string>()),
                  ),
            ),
            Effect.map(Option.getOrElse(() => folder)),
            Effect.asSome,
          ),
      }),
    ),
  );

  // `wx` keeps what is already there: the owner may have rewritten the identity.
  const seed = (file: string, contents: string) =>
    fileSystem.writeFileString(file, contents, { flag: "wx" }).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "AlreadyExists",
        () => Effect.void,
      ),
    );

  const ensure: JocaAssistant["Service"]["ensure"] = Effect.gen(function* () {
    // JOCA: JOCA-CHEFE — never a second JOCA off its home (older clients still call ensure).
    const noutraMaquina = yield* jocaViveNoutraMaquina.pipe(
      Effect.provideService(ServerConfig.ServerConfig, config),
      Effect.provideService(Path.Path, path),
      Effect.provideService(FileSystem.FileSystem, fileSystem),
    );
    if (noutraMaquina) {
      return yield* new JocaAssistantError({ reason: "elsewhere", path: folder });
    }
    const available = yield* root;
    if (Option.isNone(available)) {
      return yield* new JocaAssistantError({ reason: "unavailable", path: folder });
    }
    const workspaceRoot = available.value;
    const projectError = (cause: unknown) =>
      new JocaAssistantError({ reason: "project", path: workspaceRoot, cause });
    const project = yield* Effect.gen(function* () {
      if (!(yield* fileSystem.exists(workspaceRoot))) return null;
      if (yield* fileSystem.exists(path.join(workspaceRoot, MARCA_DE_APAGADO))) return null;
      return Option.getOrNull(yield* projects.getByWorkspaceRoot(workspaceRoot));
    }).pipe(Effect.mapError(projectError));
    if (project === null) {
      return yield* managedFolders.ensureScratchProject.pipe(
        Effect.flatMap(({ projectId }) => projects.getById(projectId)),
        Effect.flatMap(Effect.fromOption),
        Effect.map((solto) => ({ projectId: solto.id, workspaceRoot: solto.workspaceRoot })),
        Effect.mapError(projectError),
      );
    }
    yield* fileSystem.makeDirectory(workspaceRoot, { recursive: true }).pipe(
      Effect.andThen(
        fileSystem.makeDirectory(path.join(workspaceRoot, "memoria"), { recursive: true }),
      ),
      Effect.andThen(seed(path.join(workspaceRoot, "AGENTS.md"), JOCA_ASSISTANT_AGENTS_MD)),
      Effect.andThen(seed(path.join(workspaceRoot, "CLAUDE.md"), JOCA_ASSISTANT_CLAUDE_MD)),
      // JOCA: JOCA-V2 — also where AGENTS.md already was: `wx` per file, never over the owner's edits.
      Effect.andThen(seed(path.join(workspaceRoot, "INSTRUCOES.md"), JOCA_ASSISTANT_INSTRUCOES_MD)),
      Effect.andThen(
        seed(path.join(workspaceRoot, "PREFERENCIAS.md"), JOCA_ASSISTANT_PREFERENCIAS_MD),
      ),
      Effect.mapError(
        (cause) => new JocaAssistantError({ reason: "folder", path: workspaceRoot, cause }),
      ),
    );
    // JOCA's chat is permanent: put the exception back each time, in case it was changed.
    yield* serverSettings.getSettings.pipe(
      Effect.flatMap(({ projectSettingsOverrides }) => {
        const current = projectSettingsOverrides[project.id];
        return current?.sidebarAutoSettleAfterDays === null &&
          current.sidebarAutoSettleOnMerge === false
          ? Effect.void
          : serverSettings.updateSettings({
              projectSettingsOverrides: {
                [project.id]: {
                  ...current,
                  sidebarAutoSettleAfterDays: null,
                  sidebarAutoSettleOnMerge: false,
                },
              },
            });
      }),
      Effect.mapError(
        (cause) => new JocaAssistantError({ reason: "settings", path: workspaceRoot, cause }),
      ),
    );
    return { projectId: project.id, workspaceRoot: project.workspaceRoot };
  }).pipe(Effect.withSpan("JocaAssistant.ensure"));

  return JocaAssistant.of({ root, ensure });
});

export const layer = Layer.effect(JocaAssistant, make);
