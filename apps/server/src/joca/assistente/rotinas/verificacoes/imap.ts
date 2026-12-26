// JOCA: ROT — IMAP mínimo, só de leitura: analisador puro das respostas e uma sessão por node:tls.
// RFC 9051 (literais {n}, respostas etiquetadas). O transporte é injetável (TransporteImap) para os
// testes; os erros dizem só o passo que falhou, nunca o utilizador nem a palavra-passe.
import * as NodeTls from "node:tls";

import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

export class ErroImap extends Schema.TaggedError<ErroImap>()("ErroImap", {
  passo: Schema.String,
}) {
  override get message(): string {
    return `IMAP ${this.passo} failed`;
  }
}

export interface RespostaImap {
  readonly tag: string;
  /** Text segments, each literal (as bytes) right after the segment that announced it. */
  readonly partes: ReadonlyArray<string | Uint8Array>;
}

export const textoDe = (resposta: RespostaImap): string =>
  resposta.partes.filter((parte): parte is string => typeof parte === "string").join("");

const LITERAL = /\{(\d+)\}$/;

/** Splits complete responses off the front of `buffer`; an incomplete one stays in `resto`. */
export function lerRespostasImap(buffer: Buffer): {
  readonly respostas: ReadonlyArray<RespostaImap>;
  readonly resto: Buffer;
} {
  const respostas: RespostaImap[] = [];
  let inicio = 0;
  completas: while (inicio < buffer.length) {
    const partes: Array<string | Uint8Array> = [];
    let cursor = inicio;
    for (;;) {
      const fimDaLinha = buffer.indexOf("\r\n", cursor);
      if (fimDaLinha < 0) break completas;
      const linha = buffer.subarray(cursor, fimDaLinha).toString("utf8");
      partes.push(linha);
      const literal = LITERAL.exec(linha);
      if (literal === null) {
        respostas.push({ tag: (partes[0] as string).split(" ", 1)[0] ?? "", partes });
        inicio = fimDaLinha + 2;
        break;
      }
      const fimDoLiteral = fimDaLinha + 2 + Number(literal[1]);
      if (fimDoLiteral > buffer.length) break completas;
      partes.push(buffer.subarray(fimDaLinha + 2, fimDoLiteral));
      cursor = fimDoLiteral;
    }
  }
  return { respostas, resto: buffer.subarray(inicio) };
}

/** A quoted string; null for line breaks, which a quoted string cannot carry. */
export function citar(valor: string): string | null {
  if (/[\r\n\0]/.test(valor)) return null;
  return `"${valor.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export function lerExamine(respostas: ReadonlyArray<RespostaImap>): {
  readonly uidValidity: number | null;
  readonly uidNext: number | null;
} {
  const texto = respostas.map(textoDe).join("\n");
  const numero = (padrao: RegExp) => {
    const encontrado = padrao.exec(texto);
    return encontrado === null ? null : Number(encontrado[1]);
  };
  return { uidValidity: numero(/\[UIDVALIDITY (\d+)\]/i), uidNext: numero(/\[UIDNEXT (\d+)\]/i) };
}

export function lerSearch(respostas: ReadonlyArray<RespostaImap>): ReadonlyArray<number> {
  return respostas
    .map(textoDe)
    .filter((texto) => /^\* SEARCH\b/i.test(texto))
    .flatMap((texto) => texto.slice("* SEARCH".length).trim().split(/\s+/))
    .filter((parte) => /^\d+$/.test(parte))
    .map(Number);
}

export interface MensagemImap {
  readonly uid: number;
  readonly cabecalho: string;
  readonly texto: string;
}

export function lerFetch(respostas: ReadonlyArray<RespostaImap>): ReadonlyArray<MensagemImap> {
  const mensagens: MensagemImap[] = [];
  for (const resposta of respostas) {
    if (!/^\* \d+ FETCH\b/i.test(textoDe(resposta))) continue;
    const uid = /\bUID (\d+)/i.exec(textoDe(resposta));
    if (uid === null) continue;
    let cabecalho = "";
    let texto = "";
    resposta.partes.forEach((parte, indice) => {
      if (typeof parte === "string") return;
      const anterior = resposta.partes[indice - 1];
      const secao =
        typeof anterior === "string" ? anterior.slice(anterior.lastIndexOf("BODY[")) : "";
      const valor = Buffer.from(parte).toString("utf8");
      if (/HEADER/i.test(secao)) cabecalho = valor;
      else if (/TEXT/i.test(secao)) texto = valor;
    });
    mensagens.push({ uid: Number(uid[1]), cabecalho, texto });
  }
  return mensagens;
}

function decodificar(charset: string, bytes: Uint8Array): string {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder().decode(bytes);
  }
}

/** RFC 2047 encoded words (`=?utf-8?B?…?=` and `=?…?Q?…?=`). */
export function decodificarPalavras(valor: string): string {
  return valor
    .replace(/(\?=)\s+(=\?)/g, "$1$2")
    .replace(/=\?([^?]+)\?([bBqQ])\?([^?]*)\?=/g, (_inteira, charset: string, tipo, dados) => {
      if (tipo.toUpperCase() === "B") return decodificar(charset, Buffer.from(dados, "base64"));
      const bytes = (dados as string)
        .replace(/_/g, " ")
        .replace(/=([0-9A-Fa-f]{2})/g, (_c, hex: string) => String.fromCharCode(parseInt(hex, 16)));
      return decodificar(charset, Buffer.from(bytes, "latin1"));
    });
}

/** Header fields by lower-case name, unfolded and decoded. */
export function lerCabecalhos(cabecalho: string): Readonly<Record<string, string>> {
  const campos: Record<string, string> = {};
  for (const linha of cabecalho.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const separador = linha.indexOf(":");
    if (separador <= 0) continue;
    const nome = linha.slice(0, separador).trim().toLowerCase();
    campos[nome] ??= decodificarPalavras(linha.slice(separador + 1).trim());
  }
  return campos;
}

export interface CanalImap {
  readonly enviar: (texto: string) => Effect.Effect<void, ErroImap>;
  readonly receber: Effect.Effect<Uint8Array, ErroImap>;
}

export type AbrirCanalImap = (
  host: string,
  porta: number,
) => Effect.Effect<CanalImap, ErroImap, Scope.Scope>;

function canalDe(socket: NodeTls.TLSSocket): CanalImap {
  const recebidos: Uint8Array[] = [];
  let fechado = false;
  let espera: ((efeito: Effect.Effect<Uint8Array, ErroImap>) => void) | null = null;
  const entregar = (efeito: Effect.Effect<Uint8Array, ErroImap>) => {
    const retomar = espera;
    espera = null;
    retomar?.(efeito);
  };
  socket.on("data", (dados: Buffer) => {
    if (espera === null) recebidos.push(dados);
    else entregar(Effect.succeed(dados));
  });
  const fechar = () => {
    fechado = true;
    entregar(Effect.fail(new ErroImap({ passo: "ler" })));
  };
  socket.on("error", fechar);
  socket.on("close", fechar);
  return {
    enviar: (texto) =>
      Effect.callback<void, ErroImap>((retomar) => {
        socket.write(texto, (erro) =>
          retomar(erro ? Effect.fail(new ErroImap({ passo: "escrever" })) : Effect.void),
        );
      }),
    receber: Effect.callback<Uint8Array, ErroImap>((retomar) => {
      const proximo = recebidos.shift();
      if (proximo !== undefined) return retomar(Effect.succeed(proximo));
      if (fechado) return retomar(Effect.fail(new ErroImap({ passo: "ler" })));
      espera = retomar;
      return Effect.sync(() => {
        if (espera === retomar) espera = null;
      });
    }),
  };
}

const abrirCanalTls: AbrirCanalImap = (host, porta) =>
  Effect.acquireRelease(
    Effect.callback<NodeTls.TLSSocket, ErroImap>((retomar) => {
      const socket = NodeTls.connect({ host, port: porta, servername: host });
      const falhou = () => retomar(Effect.fail(new ErroImap({ passo: "ligar" })));
      socket.once("error", falhou);
      socket.once("secureConnect", () => {
        socket.off("error", falhou);
        retomar(Effect.succeed(socket));
      });
      return Effect.sync(() => socket.destroy());
    }),
    (socket) => Effect.sync(() => socket.destroy()),
  ).pipe(Effect.map(canalDe));

export const TransporteImap = Context.Reference<AbrirCanalImap>(
  "t3/joca/assistente/rotinas/TransporteImap",
  { defaultValue: () => abrirCanalTls },
);

export interface SessaoImap {
  /** Sends one tagged command; returns its untagged responses, or fails unless it ends in OK. */
  readonly comando: (
    passo: string,
    texto: string,
  ) => Effect.Effect<ReadonlyArray<RespostaImap>, ErroImap>;
}

export const abrirSessaoImap = Effect.fn("abrirSessaoImap")(function* (
  host: string,
  porta: number,
) {
  const abrir = yield* TransporteImap;
  const canal = yield* abrir(host, porta);
  let buffer: Buffer = Buffer.alloc(0);
  const prontas: RespostaImap[] = [];
  const proxima = Effect.gen(function* () {
    while (prontas.length === 0) {
      buffer = Buffer.concat([buffer, yield* canal.receber]);
      const lidas = lerRespostasImap(buffer);
      prontas.push(...lidas.respostas);
      buffer = lidas.resto;
    }
    return prontas.shift()!;
  });
  const saudacao = yield* proxima;
  if (!/^\* (OK|PREAUTH)\b/i.test(textoDe(saudacao))) {
    return yield* new ErroImap({ passo: "ligar" });
  }
  let contador = 0;
  const sessao: SessaoImap = {
    comando: Effect.fn("SessaoImap.comando")(function* (passo: string, texto: string) {
      contador += 1;
      const tag = `J${contador}`;
      yield* canal.enviar(`${tag} ${texto}\r\n`);
      const respostas: RespostaImap[] = [];
      for (;;) {
        const resposta = yield* proxima;
        if (resposta.tag !== tag) {
          respostas.push(resposta);
          continue;
        }
        if (!new RegExp(`^${tag} OK\\b`, "i").test(textoDe(resposta))) {
          return yield* new ErroImap({ passo });
        }
        return respostas;
      }
    }),
  };
  return sessao;
});
