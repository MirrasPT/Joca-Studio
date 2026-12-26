import {
  buildThreadListItems,
  buildThreadListRowItems,
} from "@t3tools/client-runtime/state/thread-list";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

import type { ConfirmDialogRequest } from "../../components/ui/Dialog.types";
import { buildHomeProjectScopes } from "../../features/home/homeThreadList";
import { makeThreadShellFixture } from "../../test-fixtures";
import { acaoDoToqueLongo, confirmarEArquivar } from "./arquivarNoInicio";
import { botDeTeste } from "./botDeTeste";
import { jocaInicioItems } from "./pastas";

const membro = (environmentId: string, id: string) =>
  ({
    environmentId: EnvironmentId.make(environmentId),
    id: ProjectId.make(id),
    title: "app",
  }) as EnvironmentProject;

function abrir(acao: "arquivar" | "desarquivar", executar = vi.fn(() => Promise.resolve(true))) {
  const pedidos: ConfirmDialogRequest[] = [];
  confirmarEArquivar({
    titulo: "app",
    acao,
    confirmar: (pedido) => pedidos.push(pedido),
    executar,
  });
  return { pedido: pedidos[0]!, pedidos, executar };
}

describe("confirmarEArquivar", () => {
  it("archives nothing before the dialog's Archive", () => {
    const { pedidos, pedido, executar } = abrir("arquivar");
    expect(pedidos).toHaveLength(1);
    expect(pedido.title).toBe("Archive app?");
    expect(pedido.confirmText).toBe("Archive");
    expect(pedido.destructive).toBe(true);
    expect(executar).not.toHaveBeenCalled();
  });

  it("does nothing when the owner cancels", () => {
    const { pedido, executar } = abrir("arquivar");
    pedido.onCancel?.();
    expect(executar).not.toHaveBeenCalled();
  });

  it("archives once when the owner confirms", () => {
    const { pedido, executar } = abrir("arquivar");
    pedido.onConfirm();
    expect(executar).toHaveBeenCalledTimes(1);
  });

  it("archives every member, the one on a machine that is off included, only after confirming", () => {
    // The header passes `item.projects` to `useArquivoProjeto().arquivarProjeto`, which keeps the
    // archive pending (ARQ-P) for a machine that is off.
    const projects = [membro("mac", "app-mac"), membro("windows-desligado", "app-windows")];
    const arquivarProjeto = vi.fn((_projects: EnvironmentProject[], _chats: unknown[]) =>
      Promise.resolve(true),
    );
    const { pedido } = abrir(
      "arquivar",
      vi.fn(() => arquivarProjeto(projects, [])),
    );
    expect(arquivarProjeto).not.toHaveBeenCalled();
    pedido.onConfirm();
    expect(arquivarProjeto).toHaveBeenCalledTimes(1);
    expect(arquivarProjeto).toHaveBeenCalledWith(projects, []);
  });

  it("asks before unarchiving too", () => {
    const { pedido, executar } = abrir("desarquivar");
    expect(pedido.title).toBe("Unarchive project");
    expect(pedido.message).toBe(
      "Restore app to your projects? Its archived chats stay in the archive.",
    );
    expect(executar).not.toHaveBeenCalled();
    pedido.onConfirm();
    expect(executar).toHaveBeenCalledTimes(1);
  });
});

describe("acaoDoToqueLongo", () => {
  const projects = [membro("mac", "app")];
  it("offers nothing on the No project section", () => {
    expect(acaoDoToqueLongo({ loose: true, archived: false, projects })).toBeNull();
    expect(acaoDoToqueLongo({ loose: false, archived: false, projects: [] })).toBeNull();
  });

  it("offers unarchive on an archived folder and archive on an active one", () => {
    expect(acaoDoToqueLongo({ loose: false, archived: true, projects })).toBe("desarquivar");
    expect(acaoDoToqueLongo({ loose: false, archived: false, projects })).toBe("arquivar");
  });
});

// JOCA: BARRA-CHATS
describe("the project header's long press with bot groups in the list", () => {
  const mac = EnvironmentId.make("mac");
  const app = {
    environmentId: mac,
    id: ProjectId.make("app"),
    title: "app",
    workspaceRoot: "/mac/app",
    repositoryIdentity: null,
    defaultModelSelection: null,
    scripts: [],
    createdAt: "2026-06-01T00:00:00.000Z",
    updatedAt: "2026-06-01T00:00:00.000Z",
  } as EnvironmentProject;
  const chat = (id: string, extra: object = {}) =>
    makeThreadShellFixture({
      environmentId: mac,
      projectId: ProjectId.make("app"),
      id: ThreadId.make(id),
      createdAt: "2026-11-10T09:00:00.000Z",
      updatedAt: "2026-11-10T09:00:00.000Z",
      ...extra,
    });
  const scopes = buildHomeProjectScopes({
    projects: [app],
    environmentId: null,
    projectGroupingMode: "repository",
  });
  const layout = buildThreadListItems({
    threads: [chat("own"), chat("worker", { bot: botDeTeste })],
    environmentId: null,
    searchQuery: "",
    now: "2026-11-20T12:00:00.000Z",
    workingShelfEnabled: false,
    snoozedShelfExpanded: true,
    settledShelfExpanded: true,
  });
  const items = jocaInicioItems({
    items: buildThreadListRowItems({
      ...layout,
      pendingTasks: [],
      settledShelfExpanded: true,
      snoozedShelfExpanded: true,
    }),
    scopes,
    openKeys: new Set(scopes.map((scope) => scope.key)),
    searching: false,
    looseAvailable: false,
    rotinas: new Set(),
    grupoDasRotinas: "closed",
    reordenaveis: new Set([mac]),
    restauradas: [],
  });

  it("still archives the project, which takes its bot chats along", () => {
    const pasta = items.find((item) => item.type === "joca-pasta")!;
    if (pasta.type !== "joca-pasta") throw new Error("expected a folder");
    expect(acaoDoToqueLongo(pasta)).toBe("arquivar");
    expect(pasta.projects.map((project) => project.id)).toEqual(["app"]);
    expect(pasta.count).toBe(1);
  });
});
