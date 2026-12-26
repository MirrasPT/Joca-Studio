// Joca Studio — U3: regras do cofre de palavras-passe, sem Electron nem disco (testáveis à parte).
// A guarda principal: uma entrada só se preenche num frame cuja origem é exatamente a dela
// (esquema + anfitrião + porta), por isso http ≠ https e um subdomínio não serve.
import * as Schema from "effect/Schema";

/** O que a app pode ver de uma entrada: tudo menos a palavra-passe. */
export const EntradaVisivelSchema = Schema.Struct({
  id: Schema.String,
  origin: Schema.String,
  username: Schema.String,
  createdAt: Schema.Number,
  updatedAt: Schema.Number,
  lastUsedAt: Schema.optionalKey(Schema.Number),
});
export type EntradaVisivel = typeof EntradaVisivelSchema.Type;

export const EntradaSchema = Schema.Struct({
  ...EntradaVisivelSchema.fields,
  password: Schema.String,
});
export type Entrada = typeof EntradaSchema.Type;

export const CofreSchema = Schema.Struct({
  version: Schema.Literal(1),
  entradas: Schema.Array(EntradaSchema),
  /** Origens onde o dono escolheu «Nunca para este site». */
  nunca: Schema.Array(Schema.String),
});
export type Cofre = typeof CofreSchema.Type;

export const COFRE_VAZIO: Cofre = { version: 1, entradas: [], nunca: [] };

/** Só origens http(s) serializadas («https://a.test», «http://localhost:5173»); nunca «null». */
export const origemPreenchivel = (origin: string): boolean => {
  if (!/^https?:\/\/[^/?#]+$/.test(origin)) return false;
  try {
    return new URL(origin).origin === origin;
  } catch {
    return false;
  }
};

interface FrameRemetente {
  readonly origin: string;
  readonly detached?: boolean;
}

/**
 * A origem de uma mensagem do convidado, lida do frame que a enviou (a página não a escolhe).
 * Só o frame principal de uma `<webview>` conta: o preload não corre em iframes, e uma mensagem
 * de outro frame é recusada na mesma.
 */
export const origemDoRemetente = (event: {
  readonly sender: { getType(): string; readonly mainFrame: FrameRemetente | null };
  readonly senderFrame: FrameRemetente | null | undefined;
}): string | undefined => {
  const frame = event.senderFrame;
  if (event.sender.getType() !== "webview") return undefined;
  if (!frame || frame !== event.sender.mainFrame || frame.detached) return undefined;
  return origemPreenchivel(frame.origin) ? frame.origin : undefined;
};

export interface Credencial {
  readonly origin: string;
  readonly username: string;
  readonly password: string;
}

/** «nova», «atualizar» ou nada a oferecer (site em «Nunca» ou credencial já igual). */
export const ofertaPara = (
  cofre: Cofre,
  credencial: Credencial,
): "nova" | "atualizar" | undefined => {
  if (cofre.nunca.includes(credencial.origin)) return undefined;
  const existente = cofre.entradas.find(
    (entrada) => entrada.origin === credencial.origin && entrada.username === credencial.username,
  );
  if (!existente) return "nova";
  return existente.password === credencial.password ? undefined : "atualizar";
};

export const guardarCredencial = (
  cofre: Cofre,
  credencial: Credencial,
  agora: number,
  novoId: () => string,
): Cofre => {
  const existente = cofre.entradas.find(
    (entrada) => entrada.origin === credencial.origin && entrada.username === credencial.username,
  );
  if (existente) {
    return {
      ...cofre,
      entradas: cofre.entradas.map((entrada) =>
        entrada === existente
          ? { ...entrada, password: credencial.password, updatedAt: agora }
          : entrada,
      ),
    };
  }
  return {
    ...cofre,
    entradas: [
      ...cofre.entradas,
      {
        id: novoId(),
        origin: credencial.origin,
        username: credencial.username,
        password: credencial.password,
        createdAt: agora,
        updatedAt: agora,
      },
    ],
  };
};

/** Um login vindo de outro browser, com a data da última alteração da palavra-passe lá. */
export interface CredencialImportada extends Credencial {
  readonly alteradaEm: number;
}

/**
 * «Import from»: mesma origem + utilizador não duplica. A importada só substitui a do cofre se foi
 * alterada no outro browser depois da última alteração no cofre (e for diferente); senão fica a do
 * cofre. Gravar marca `updatedAt = agora`, por isso importar duas vezes não muda nada.
 */
export const juntarImportadas = (
  cofre: Cofre,
  credenciais: ReadonlyArray<CredencialImportada>,
  agora: number,
  novoId: () => string,
): {
  readonly cofre: Cofre;
  readonly contagem: { readonly imported: number; readonly updated: number; readonly kept: number };
} => {
  let atual = cofre;
  let imported = 0;
  let updated = 0;
  let kept = 0;
  for (const credencial of credenciais) {
    const existente = atual.entradas.find(
      (entrada) => entrada.origin === credencial.origin && entrada.username === credencial.username,
    );
    if (
      existente &&
      (existente.password === credencial.password || credencial.alteradaEm <= existente.updatedAt)
    ) {
      kept += 1;
      continue;
    }
    if (existente) updated += 1;
    else imported += 1;
    atual = guardarCredencial(atual, credencial, agora, novoId);
  }
  return { cofre: atual, contagem: { imported, updated, kept } };
};

export type Escolha = { readonly id: string } | { readonly username?: string | undefined };

export type Escolhida =
  | { readonly ok: true; readonly entrada: Entrada }
  | {
      readonly ok: false;
      readonly reason: "noLogin" | "ambiguous";
      readonly usernames?: ReadonlyArray<string>;
    };

/** A entrada a preencher num frame de `origemFrame`; nunca uma de outra origem. */
export const escolherParaPreencher = (
  cofre: Cofre,
  origemFrame: string,
  escolha: Escolha,
): Escolhida => {
  const daOrigem = cofre.entradas.filter((entrada) => entrada.origin === origemFrame);
  if ("id" in escolha) {
    const entrada = daOrigem.find((candidata) => candidata.id === escolha.id);
    return entrada ? { ok: true, entrada } : { ok: false, reason: "noLogin" };
  }
  const candidatas =
    escolha.username === undefined
      ? daOrigem
      : daOrigem.filter((entrada) => entrada.username === escolha.username);
  if (candidatas.length === 1) return { ok: true, entrada: candidatas[0]! };
  if (candidatas.length === 0) return { ok: false, reason: "noLogin" };
  return {
    ok: false,
    reason: "ambiguous",
    usernames: candidatas.map((entrada) => entrada.username),
  };
};

export type Alteracao =
  | { readonly ok: true; readonly cofre: Cofre }
  | { readonly ok: false; readonly motivo: "nao-encontrada" | "duplicada" };

export const editarEntrada = (
  cofre: Cofre,
  id: string,
  mudanca: { readonly username?: string | undefined; readonly password?: string | undefined },
  agora: number,
): Alteracao => {
  const alvo = cofre.entradas.find((entrada) => entrada.id === id);
  if (!alvo) return { ok: false, motivo: "nao-encontrada" };
  const username = mudanca.username ?? alvo.username;
  // Dois logins iguais na mesma origem tornariam a escolha por utilizador ambígua.
  if (
    cofre.entradas.some(
      (entrada) =>
        entrada !== alvo && entrada.origin === alvo.origin && entrada.username === username,
    )
  ) {
    return { ok: false, motivo: "duplicada" };
  }
  return {
    ok: true,
    cofre: {
      ...cofre,
      entradas: cofre.entradas.map((entrada) =>
        entrada === alvo
          ? {
              ...entrada,
              username,
              password: mudanca.password ?? entrada.password,
              updatedAt: agora,
            }
          : entrada,
      ),
    },
  };
};

export const marcarNunca = (cofre: Cofre, origin: string): Cofre =>
  cofre.nunca.includes(origin) ? cofre : { ...cofre, nunca: [...cofre.nunca, origin] };
