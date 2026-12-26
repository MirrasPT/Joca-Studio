import * as Effect from "effect/Effect";
import { Toolkit } from "effect/ai";

import * as McpToolAccess from "../../mcp/McpToolAccess.ts";

export const toolkit = Toolkit.empty;

export const handlersLayer = McpToolAccess.toLayer(toolkit, Effect.succeed({}));
