import { AuthFilesystemReadScope } from "./auth.ts";
import { methods } from "./jocaConteudoRpc.ts";

export const clientScopes = {} as const;

export const serverScopes = {
  [methods.jocaPreviewResolve]: AuthFilesystemReadScope,
} as const;

export const aggregates = {
  [methods.jocaPreviewResolve]: "joca",
} as const;
