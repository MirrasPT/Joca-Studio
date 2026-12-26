// Joca Studio — `joca_vault_fill`: an assistant asks for something saved in the vault (a login, a
// one-time code, a PIN, an API key, personal details) to be typed into the open page. It works only on
// that login's site or the sites the owner listed for the item, and the assistant gets "filled", never
// the value. A login is typed on the assistant's own screen; the rest into the desktop browser.
import {
  JocaVaultFillInput,
  JocaVaultFillResult,
  OrchestratorMcpFailure,
  type ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import * as ThreadManagementService from "../../orchestration-v2/ThreadManagementService.ts";
import { eChatDoDono } from "../assistente/rotinas/ferramenta.ts";
import * as JocaPermissoes from "../permissoes/JocaPermissoes.ts";
import { makeOwner } from "../virtual/screenHandlers.ts";
import * as VirtualScreens from "../virtual/screens.ts";
import { esperaDaCasa, maosDoCofre } from "./ligacoes.ts";
import { JOCA_SEGREDOS_TTL_MS, JocaCofre } from "./tipos.ts";

/** A one-time code is worthless soon after; the page may be read again then. */
const CODIGO_VALIDO_MS = 2 * 60 * 1000;

const soNoChatDoDono = (): boolean => {
  const fiber = Fiber.getCurrent();
  return eChatDoDono(
    fiber
      ? Context.getOrUndefined(fiber.context, McpInvocationContext.McpInvocationContext)
      : undefined,
  );
};

const JocaVaultFillTool = Tool.make("joca_vault_fill", {
  description:
    "Fill a page from the user's vault; you never see the value. kind login: the saved username and password for the site open on your own virtual screen (open the sign-in page with joca_screen_act first; no tabId or fields; `item` is the username when the site has several), then press Enter there. Other kinds fill a desktop browser tab: a two-step code (totp), PIN, API key or personal details; take preview_snapshot first and pass tabId and the field refs (personal: each with its `value`; a code split into boxes: one ref per box), then submit yourself. Works only on sites the user allowed. Never ask for these values in chat.",
  parameters: JocaVaultFillInput,
  success: JocaVaultFillResult,
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
})
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, soNoChatDoDono);

export const toolkit = Toolkit.make(JocaVaultFillTool);

export const handlersLayer = McpToolAccess.toLayer(
  toolkit,
  Effect.gen(function* () {
    const cofre = yield* Effect.serviceOption(JocaCofre);
    const screens = yield* Effect.serviceOption(VirtualScreens.AssistantScreens);
    const owner = yield* makeOwner;
    const permissions = yield* Effect.serviceOption(JocaPermissoes.JocaPermissoes);

    /** Why the assistant may not sign in on this site yet; null: the person lets it. */
    const refusal = (threadId: ThreadId, username: string | undefined) => (origin: string) =>
      Effect.gen(function* () {
        const verdict = Option.isNone(permissions)
          ? undefined
          : yield* permissions.value.avaliar({
              threadId,
              superficie: "t3",
              ferramenta: "joca_vault_signin",
              argumentos: { site: origin, ...(username === undefined ? {} : { username }) },
            });
        if (verdict?._tag === "Permitir") return null;
        return verdict === undefined || verdict._tag === "Fora"
          ? "Permissions are not available."
          : verdict.motivo;
      }).pipe(Effect.orElseSucceed(() => "Could not read the permissions."));

    /** Waits for the vault's machine, when that is why nothing was typed. */
    const answer = Effect.fnUntraced(function* (
      threadId: ThreadId,
      refused: { readonly reason: string; readonly vaultAway: boolean } | null,
    ) {
      const espera = esperaDaCasa();
      if (refused === null) {
        yield* Effect.promise(async () => espera?.acabar(threadId));
        return { status: "filled" as const };
      }
      const waiting = refused.vaultAway
        ? yield* Effect.promise(async () => (await espera?.esperar(threadId)) ?? null)
        : null;
      return { status: "refused" as const, reason: (waiting ?? refused.reason).slice(0, 400) };
    });

    /** The login for the site open on the calling assistant's own screen. */
    const signIn = Effect.fnUntraced(function* (threadId: ThreadId, username: string | undefined) {
      if (Option.isNone(screens)) {
        return yield* new OrchestratorMcpFailure({
          code: "provider_unavailable",
          message: "The assistants' computer is not available on this server.",
        });
      }
      const done = yield* screens.value.signIn(yield* owner, username, refusal(threadId, username));
      return yield* answer(
        threadId,
        done.filled ? null : { reason: done.reason, vaultAway: done.vaultAway === true },
      );
    });

    return {
      joca_vault_fill: McpToolAccess.writes((input) =>
        Effect.gen(function* () {
          const scope = yield* McpInvocationContext.McpInvocationContext;
          if (!eChatDoDono(scope) || scope.thread === undefined) {
            return yield* new OrchestratorMcpFailure({
              code: "capability_denied",
              message: "The vault fills pages only from the owner's own chats.",
            });
          }
          const { threadId } = scope.thread;
          if (input.kind === "login") return yield* signIn(threadId, input.item);
          const { tabId, fields, kind } = input;
          if (tabId === undefined || fields === undefined) {
            return yield* new OrchestratorMcpFailure({
              code: "invalid_request",
              message: "Pass `tabId` and `fields` for this kind.",
            });
          }
          const maos = maosDoCofre();
          if (Option.isNone(cofre) || maos === undefined) {
            return yield* new OrchestratorMcpFailure({
              code: "orchestration_error",
              message: "The vault is not available on this server.",
            });
          }
          const correr = Effect.runPromiseWith(yield* Effect.context<never>());
          let semCasa = false;
          const resultado = yield* Effect.promise(() =>
            maos.preencherItem({
              threadId,
              tabId,
              refs: fields.map(({ ref }) => ref),
              valores: (origin) =>
                correr(
                  cofre.value.itemParaPreencher({
                    kind,
                    origin,
                    ...(input.item === undefined ? {} : { nome: input.item }),
                    campos: fields.flatMap(({ value }) => (value === undefined ? [] : [value])),
                  }),
                ).then((item) => {
                  semCasa = !item.ok && item.reason === "unavailable";
                  return item;
                }),
              validoMs: kind === "totp" ? CODIGO_VALIDO_MS : JOCA_SEGREDOS_TTL_MS,
            }),
          );
          return yield* answer(
            threadId,
            "erro" in resultado ? { reason: resultado.erro, vaultAway: semCasa } : null,
          );
        }),
      ),
    };
  }),
);
