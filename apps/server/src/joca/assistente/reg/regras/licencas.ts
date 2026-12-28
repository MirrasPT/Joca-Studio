// JOCA: REG — licenças de uso único: o OK do dono vale para a chamada IDÊNTICA (mesmo fio,
// superfície, ferramenta e argumentos), uma vez, durante 24 h. Puro.
// oxlint-disable-next-line effecttsgo/node-builtin-import -- A synchronous digest inside a pure helper.
import * as NodeCrypto from "node:crypto";

import type { PedidoAoTravao, PedidoDeRegra } from "../tipos.ts";
import { FERRAMENTAS_DE_TERMINAL } from "./classificar.ts";

type Pedido = PedidoDeRegra;

const MAX_PEDIDOS = 200;
const GUARDAR_FECHADOS_MS = 24 * 60 * 60 * 1000;

const canonico = (valor: unknown): unknown => {
  if (Array.isArray(valor)) return valor.map(canonico);
  if (typeof valor !== "object" || valor === null) return valor;
  const objeto = valor as Record<string, unknown>;
  return Object.fromEntries(
    Object.keys(objeto)
      .toSorted()
      .map((chave) => [chave, canonico(objeto[chave])]),
  );
};

// Claude rewrites a terminal call's `description` on each try; what it runs makes it the same.
const argumentosDaChave = (pedido: PedidoAoTravao): unknown => {
  const { superficie, ferramenta, argumentos, pasta } = pedido;
  if (
    superficie !== "claude" ||
    !FERRAMENTAS_DE_TERMINAL.has(ferramenta) ||
    typeof argumentos !== "object" ||
    argumentos === null
  ) {
    return argumentos;
  }
  const { command, dangerouslyDisableSandbox } = argumentos as {
    readonly command?: unknown;
    readonly dangerouslyDisableSandbox?: unknown;
  };
  return {
    command,
    // Out of the sandbox is another call than the one that was approved.
    ...(dangerouslyDisableSandbox ? { dangerouslyDisableSandbox } : {}),
    // `git push` in another folder is another push.
    ...(pasta === undefined ? {} : { pasta }),
  };
};

/** Where a push goes, kept to be told again and not read: an address may hold a password. */
export const marcaDoEnvio = (envio: string): string =>
  NodeCrypto.createHash("sha256").update(envio).digest("hex");

export const chaveDoPedido = (
  pedido: PedidoAoTravao,
  versoes: ReadonlyArray<string> = [],
): string =>
  NodeCrypto.createHash("sha256")
    .update(
      JSON.stringify([
        // What runs behind the chats comes back in whichever is open then.
        pedido.deFundo === true ? null : pedido.threadId,
        pedido.superficie,
        pedido.ferramenta,
        canonico(argumentosDaChave(pedido) ?? null),
        ...(versoes.length === 0 ? [] : [versoes]),
      ]),
    )
    .digest("hex");

const vivo = (pedido: Pedido, agora: number) => Date.parse(pedido.expiraEm) > agora;

/** The approved licence for this key first, else the open request; closed or expired never. */
export const procurar = (
  pedidos: ReadonlyArray<Pedido>,
  chave: string,
  agora: number,
): Pedido | undefined => {
  const iguais = pedidos.filter(
    (pedido) => (pedido.chave === chave || pedido.tambem === chave) && vivo(pedido, agora),
  );
  return (
    iguais.find((pedido) => pedido.estado === "aprovado") ??
    iguais.find((pedido) => pedido.estado === "aberto")
  );
};

export const consumir = (pedidos: ReadonlyArray<Pedido>, id: string): ReadonlyArray<Pedido> =>
  pedidos.map((pedido) =>
    pedido.id === id && pedido.estado === "aprovado" ? { ...pedido, estado: "usado" } : pedido,
  );

/** Open or approved past their time expire; closed ones go a day later; at most 200 kept. */
export const podar = (
  pedidos: ReadonlyArray<Pedido>,
  agora: number,
): { readonly pedidos: ReadonlyArray<Pedido>; readonly expirados: ReadonlyArray<Pedido> } => {
  const expirados: Array<Pedido> = [];
  const restantes: Array<Pedido> = [];
  for (const pedido of pedidos) {
    const aberto = pedido.estado === "aberto" || pedido.estado === "aprovado";
    if (aberto && !vivo(pedido, agora)) {
      const expirado: Pedido = { ...pedido, estado: "expirou" };
      expirados.push(expirado);
      restantes.push(expirado);
    } else if (aberto || Date.parse(pedido.expiraEm) + GUARDAR_FECHADOS_MS > agora) {
      restantes.push(pedido);
    }
  }
  return { pedidos: restantes.slice(-MAX_PEDIDOS), expirados };
};
