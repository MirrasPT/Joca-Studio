/**
 * MCP tools by area. An area only edits its own `joca/<area>/mcp.ts`, which exports `toolkit` and
 * `handlersLayer`. Tools that return images, or run between linked machines, register in
 * `McpHttpServer.ts` instead. Area files never import `McpHttpServer.ts`.
 */
import * as Layer from "effect/Layer";

import type { toolkitRegistration } from "../../mcp/McpHttpServer.ts";
import * as assistentes from "../assistentes/mcp.ts";
import * as audio from "../audio/mcp.ts";
import * as bots from "../bots/mcp.ts";
import * as cofre from "../cofre/mcp.ts";
import * as conteudo from "../conteudo/mcp.ts";
import * as controlo from "../controlo/mcp.ts";
import * as definicoes from "../definicoes/mcp.ts";
import * as gasto from "../gasto/mcp.ts";
import * as github from "../github/mcp.ts";
import * as permissoes from "../permissoes/mcp.ts";
import * as rotinas from "../rotinas/mcp.ts";
import * as virtual from "../virtual/mcp.ts";
import * as VirtualScreens from "../virtual/screens.ts";

export const layerJocaAreaTools = (register: typeof toolkitRegistration) =>
  Layer.mergeAll(
    register(assistentes.toolkit, assistentes.handlersLayer),
    register(audio.toolkit, audio.handlersLayer),
    register(bots.toolkit, bots.handlersLayer),
    // The same screens the `joca_screen_*` tools drive: a layer is built once.
    register(cofre.toolkit, cofre.handlersLayer).pipe(Layer.provide(VirtualScreens.layer)),
    register(conteudo.toolkit, conteudo.handlersLayer),
    register(controlo.toolkit, controlo.handlersLayer),
    register(definicoes.toolkit, definicoes.handlersLayer),
    register(gasto.toolkit, gasto.handlersLayer),
    register(github.toolkit, github.handlersLayer),
    register(permissoes.toolkit, permissoes.handlersLayer),
    register(rotinas.toolkit, rotinas.handlersLayer),
    register(virtual.toolkit, virtual.handlersLayer),
  );
