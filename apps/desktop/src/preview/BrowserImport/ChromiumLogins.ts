// Joca Studio — U3: palavras-passe de um perfil Chromium para o cofre. `Login Data` e
// `Login Data For Account`, tabela `logins` (relatório U3 §2.1, meta version 43); a cifra é a dos
// cookies (`v10`, a mesma chave, sem o prefixo de domínio). Lê-se sempre uma cópia num temporário
// que é apagado no fim, também em erro; os valores decifrados nunca vão para disco nem para logs.
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as SqlClient from "effect/sql/SqlClient";

import type { CredencialImportada } from "../../joca/cofre/regras.ts";
import { origemPreenchivel } from "../../joca/cofre/regras.ts";
import { decryptChromiumValue } from "./ChromiumCookies.ts";
import {
  type ChromiumKeyRequest,
  type ChromiumKeyMaterial,
  readWindowsKey,
} from "./ChromiumKeys.ts";
import { resolverChavesRecentes } from "./chaveRecente.ts";
import { snapshotCookieDatabase } from "./CookieDatabase.ts";

const FICHEIROS = ["Login Data", "Login Data For Account"] as const;
const CHROMIUM_EPOCH_OFFSET_MS = 11_644_473_600_000;

/** A mesma chave que os cookies usam (`ChromiumCookies.readChromiumCookies`). */
export const chavesChromium = (
  request: ChromiumKeyRequest & { readonly windowsLocalStatePath: string | undefined },
) =>
  request.platform === "win32" && request.windowsLocalStatePath
    ? readWindowsKey(request.windowsLocalStatePath).pipe(
        Effect.map((gcmV10): ChromiumKeyMaterial => ({ gcmV10 })),
      )
    : resolverChavesRecentes(request);

const zerarChaves = (keys: ChromiumKeyMaterial): void => {
  for (const key of [keys.cbcV10, keys.cbcV11, keys.cbcEmpty, keys.gcmV10]) key?.fill(0);
};

export interface IgnoradasPorMotivo {
  /** Sites que o dono marcou «Nunca» no outro browser. */
  readonly neverSaved: number;
  /** Federados (Google, etc.) ou sem valor. */
  readonly noPassword: number;
  /** android://, federation:// e afins: não há origem web onde preencher. */
  readonly notWebsite: number;
  /** A mesma origem e utilizador mais de uma vez; fica a mais recente. */
  readonly duplicate: number;
}

interface Linha {
  readonly origin: string | null;
  readonly username: string | null;
  readonly password: Uint8Array | null;
  readonly blacklisted: number | null;
  readonly changedMs: number | null;
}

// Os µs desde 1601 passam de 2^53; o SQL divide por 1000 antes de chegarem ao JS.
const lerLinhas = Effect.fn("BrowserImport.lerLinhasLogin")(function* (copia: string) {
  return yield* Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const colunas = yield* sql<{ readonly name: string }>`
      select name from pragma_table_info('logins')`;
    if (colunas.length === 0) return [];
    // `date_password_modified` só existe em esquemas mais novos; sem ela conta a criação.
    return colunas.some((coluna) => coluna.name === "date_password_modified")
      ? yield* sql<Linha>`select origin_url as origin, username_value as username,
          password_value as password, blacklisted_by_user as blacklisted,
          max(coalesce(date_created, 0), coalesce(date_password_modified, 0)) / 1000 as changedMs
          from logins`
      : yield* sql<Linha>`select origin_url as origin, username_value as username,
          password_value as password, blacklisted_by_user as blacklisted,
          coalesce(date_created, 0) / 1000 as changedMs from logins`;
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: copia, readonly: true })));
});

/** Origem exata (esquema + anfitrião + porta) como o cofre a exige; senão `undefined`. */
export const origemDoLogin = (url: string): string | undefined => {
  try {
    const { origin } = new URL(url);
    return origemPreenchivel(origin) ? origin : undefined;
  } catch {
    return undefined;
  }
};

export const lerLoginsChromium = Effect.fn("BrowserImport.lerLoginsChromium")(function* (input: {
  readonly profilePath: string;
  readonly keys: ChromiumKeyMaterial;
  readonly platform: NodeJS.Platform;
  readonly tempPrefix?: string;
}) {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const porChave = new Map<string, CredencialImportada>();
  const ignoradas = { neverSaved: 0, noPassword: 0, notWebsite: 0, duplicate: 0 };
  let indecifraveis = 0;
  for (const nome of FICHEIROS) {
    const original = path.join(input.profilePath, nome);
    if (!(yield* fileSystem.exists(original))) continue;
    const copia = yield* snapshotCookieDatabase(original, input.tempPrefix ?? "joca-logins-");
    for (const linha of yield* lerLinhas(copia)) {
      if (linha.blacklisted === 1) {
        ignoradas.neverSaved += 1;
        continue;
      }
      const cifrada = linha.password instanceof Uint8Array ? linha.password : undefined;
      if (!cifrada || cifrada.length === 0) {
        ignoradas.noPassword += 1;
        continue;
      }
      const origin = origemDoLogin(linha.origin ?? "");
      if (origin === undefined) {
        ignoradas.notWebsite += 1;
        continue;
      }
      // Só valores cifrados: o ramo «texto simples» de `decryptChromiumValue` é dos cookies antigos.
      const prefixo = Buffer.from(cifrada.subarray(0, 3)).toString("latin1");
      const password =
        prefixo === "v10" || prefixo === "v11"
          ? decryptChromiumValue(cifrada, input.keys, "", 0, input.platform)
          : null;
      if (password === null) {
        indecifraveis += 1;
        continue;
      }
      if (password === "") {
        ignoradas.noPassword += 1;
        continue;
      }
      const username = linha.username ?? "";
      const alteradaEm =
        linha.changedMs !== null && linha.changedMs > 0
          ? linha.changedMs - CHROMIUM_EPOCH_OFFSET_MS
          : 0;
      const chave = `${origin}\n${username}`;
      const anterior = porChave.get(chave);
      if (anterior) {
        ignoradas.duplicate += 1;
        if (anterior.alteradaEm >= alteradaEm) continue;
      }
      porChave.set(chave, { origin, username, password, alteradaEm });
    }
  }
  return { credenciais: [...porChave.values()], ignoradas, indecifraveis };
}, Effect.scoped);

export interface ContagemLogins {
  readonly imported: number;
  readonly updated: number;
  readonly skipped: number;
  readonly failed: number;
  readonly skippedBy: IgnoradasPorMotivo & { readonly alreadySaved: number };
}

/**
 * Lê e grava num passo; devolve só contagens (nunca valores). A chave é zerada no fim, com
 * sucesso, erro ou prazo esgotado. Sem logins não se toca no cofre.
 */
export const importarLoginsChromium = Effect.fn("BrowserImport.importarLoginsChromium")(function* <
  E,
  R,
>(
  input: Parameters<typeof lerLoginsChromium>[0],
  gravar: (
    credenciais: ReadonlyArray<CredencialImportada>,
  ) => Effect.Effect<
    { readonly imported: number; readonly updated: number; readonly kept: number },
    E,
    R
  >,
) {
  return yield* Effect.gen(function* () {
    const lidos = yield* lerLoginsChromium(input);
    const gravadas =
      lidos.credenciais.length === 0
        ? { imported: 0, updated: 0, kept: 0 }
        : yield* gravar(lidos.credenciais);
    const { neverSaved, noPassword, notWebsite, duplicate } = lidos.ignoradas;
    return {
      imported: gravadas.imported,
      updated: gravadas.updated,
      skipped: neverSaved + noPassword + notWebsite + duplicate + gravadas.kept,
      failed: lidos.indecifraveis,
      skippedBy: { ...lidos.ignoradas, alreadySaved: gravadas.kept },
    } satisfies ContagemLogins;
  }).pipe(Effect.ensuring(Effect.sync(() => zerarChaves(input.keys))));
});
