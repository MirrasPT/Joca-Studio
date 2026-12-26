// Joca Studio — Arquivo pendente (ARQ-P): arquivar ou desarquivar um projeto numa máquina desligada
// fica guardado neste aparelho e aplica-se quando ela voltar a ligar. Até lá, a barra já mostra o
// pedido: os dados dessa máquina leem-se com ele por cima.

import type { EnvironmentId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, type AtomRegistry } from "effect/reactivity";

import type { EnvironmentShellState } from "./shell.ts";

export const PedidoDeArquivo = Schema.Struct({
  tipo: Schema.Literals(["projeto", "chat"]),
  environmentId: Schema.String,
  id: Schema.String,
  arquivado: Schema.Boolean,
  /** Quando foi pedido (ISO), para a barra ordenar e para não retirar um pedido mais novo. */
  em: Schema.String,
});
export type PedidoDeArquivo = typeof PedidoDeArquivo.Type;

const decodePedidos = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(PedidoDeArquivo)),
);

/** Lê os pedidos gravados; texto em falta ou estragado conta como nenhum pedido. */
export const lerPedidosGravados = (texto: string | null): ReadonlyArray<PedidoDeArquivo> =>
  texto === null ? [] : Option.getOrElse(decodePedidos(texto), () => []);

const chave = (pedido: PedidoDeArquivo) =>
  `${pedido.tipo}\u0000${pedido.environmentId}\u0000${pedido.id}`;

const SEM_PEDIDOS: ReadonlyArray<PedidoDeArquivo> = Object.freeze([]);

/** O estado de uma máquina com os pedidos dela por cima: o arquivado pedido manda no do servidor. */
export function aplicarPedidosDeArquivo(
  state: EnvironmentShellState,
  pedidos: ReadonlyArray<PedidoDeArquivo>,
): EnvironmentShellState {
  if (pedidos.length === 0 || Option.isNone(state.snapshot)) return state;
  const snapshot = state.snapshot.value;
  const projetos = new Map<string, PedidoDeArquivo>();
  const chats = new Map<string, PedidoDeArquivo>();
  for (const pedido of pedidos)
    (pedido.tipo === "projeto" ? projetos : chats).set(pedido.id, pedido);
  const projects =
    projetos.size === 0
      ? snapshot.projects
      : snapshot.projects.map((project) => {
          const pedido = projetos.get(project.id);
          if (pedido === undefined) return project;
          const archivedAt = pedido.arquivado ? (project.archivedAt ?? pedido.em) : null;
          return archivedAt === (project.archivedAt ?? null) ? project : { ...project, archivedAt };
        });
  const threads =
    chats.size === 0
      ? snapshot.threads
      : snapshot.threads.map((thread) => {
          const pedido = chats.get(thread.id);
          if (pedido === undefined || pedido.arquivado === (thread.archivedAt !== null)) {
            return thread;
          }
          return {
            ...thread,
            archivedAt: pedido.arquivado ? DateTime.makeUnsafe(pedido.em) : null,
          };
        });
  return { ...state, snapshot: Option.some({ ...snapshot, projects, threads }) };
}

export function criarArquivoPendente(input: {
  readonly ler: () => ReadonlyArray<PedidoDeArquivo>;
  readonly gravar: (pedidos: ReadonlyArray<PedidoDeArquivo>) => void;
}) {
  const pedidosAtom = Atom.make<ReadonlyArray<PedidoDeArquivo>>(input.ler()).pipe(
    Atom.keepAlive,
    Atom.withLabel("joca-arquivo-pendente"),
  );

  const porMaquinaAtom = Atom.family((environmentId: EnvironmentId) => {
    let anterior = SEM_PEDIDOS;
    return Atom.make((get) => {
      const desta = get(pedidosAtom).filter((pedido) => pedido.environmentId === environmentId);
      if (desta.length === anterior.length && desta.every((pedido, i) => pedido === anterior[i])) {
        return anterior;
      }
      anterior = desta.length === 0 ? SEM_PEDIDOS : desta;
      return anterior;
    }).pipe(Atom.withLabel(`joca-arquivo-pendente:${environmentId}`));
  });

  const escrever = (
    registry: AtomRegistry.AtomRegistry,
    pedidos: ReadonlyArray<PedidoDeArquivo>,
  ) => {
    registry.set(pedidosAtom, pedidos);
    input.gravar(pedidos);
  };

  /** Junta pedidos; um pedido novo para o mesmo projeto ou chat substitui o anterior. */
  const juntar = (registry: AtomRegistry.AtomRegistry, novos: ReadonlyArray<PedidoDeArquivo>) => {
    if (novos.length === 0) return;
    const chaves = new Set(novos.map(chave));
    escrever(registry, [
      ...registry.get(pedidosAtom).filter((pedido) => !chaves.has(chave(pedido))),
      ...novos,
    ]);
  };

  /** Retira pedidos tratados, só se ninguém os substituiu entretanto. */
  const retirar = (registry: AtomRegistry.AtomRegistry, feitos: ReadonlyArray<PedidoDeArquivo>) => {
    const atuais = registry.get(pedidosAtom);
    const seguintes = atuais.filter((pedido) => !feitos.includes(pedido));
    if (seguintes.length !== atuais.length) escrever(registry, seguintes);
  };

  return { pedidosAtom, porMaquinaAtom, juntar, retirar };
}

export type ArquivoPendente = ReturnType<typeof criarArquivoPendente>;

/**
 * Desarquivar em máquinas desligadas: um arquivo de projeto ainda por aplicar cancela-se (sem
 * mexer nos chats); um arquivo já aplicado lá fica com o pedido de desarquivar o projeto.
 */
export function desarquivarQuandoLigar(
  registry: AtomRegistry.AtomRegistry,
  arquivo: ArquivoPendente,
  projetos: ReadonlyArray<{ readonly environmentId: string; readonly id: string }>,
  em: string,
): void {
  for (const projeto of projetos) {
    const pedidos = registry.get(arquivo.pedidosAtom);
    const pendente = pedidos.find(
      (pedido) =>
        pedido.tipo === "projeto" &&
        pedido.arquivado &&
        pedido.environmentId === projeto.environmentId &&
        pedido.id === projeto.id,
    );
    if (pendente === undefined) {
      arquivo.juntar(registry, [
        {
          tipo: "projeto",
          environmentId: projeto.environmentId,
          id: projeto.id,
          arquivado: false,
          em,
        },
      ]);
      continue;
    }
    arquivo.retirar(registry, [pendente]);
  }
}

/**
 * Aplica os pedidos de cada máquina quando ela está ligada: o projeto antes dos chats, para os chats
 * ficarem arquivados depois dele (o desarquivar devolve os que foram com o projeto).
 * `aplicar` devolve se o servidor aceitou. Um pedido recusado com a máquina ligada sai da fila e
 * passa a `aoRecusar`; com a máquina caída a meio, fica para a próxima ligação.
 */
export function sincronizarArquivoPendente(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly arquivo: ArquivoPendente;
  readonly ligadaAtom: (environmentId: EnvironmentId) => Atom.Atom<boolean>;
  readonly aplicar: (pedido: PedidoDeArquivo) => Promise<boolean>;
  readonly aoTerminar?: (environmentIds: ReadonlySet<EnvironmentId>) => void;
  readonly aoRecusar?: (pedido: PedidoDeArquivo) => void;
}): () => void {
  const { registry, arquivo } = input;
  const prontosAtom = Atom.make((get) =>
    get(arquivo.pedidosAtom).filter((pedido) =>
      get(input.ligadaAtom(pedido.environmentId as EnvironmentId)),
    ),
  ).pipe(Atom.withLabel("joca-arquivo-pendente:prontos"));

  let aCorrer = false;
  let deNovo = false;
  let parado = false;
  const correr = async () => {
    if (parado) return;
    if (aCorrer) {
      deNovo = true;
      return;
    }
    aCorrer = true;
    deNovo = false;
    try {
      const tocadas = new Set<EnvironmentId>();
      for (;;) {
        const prontos = registry.get(prontosAtom);
        const pedido =
          prontos.find((candidato) => candidato.tipo === "projeto") ??
          prontos.find((candidato) => candidato.tipo === "chat");
        if (pedido === undefined || parado) break;
        const environmentId = pedido.environmentId as EnvironmentId;
        const aceite = await input.aplicar(pedido).catch(() => false);
        if (aceite) {
          arquivo.retirar(registry, [pedido]);
          tocadas.add(environmentId);
        } else if (registry.get(input.ligadaAtom(environmentId))) {
          arquivo.retirar(registry, [pedido]);
          input.aoRecusar?.(pedido);
        } else {
          break;
        }
      }
      if (tocadas.size > 0) input.aoTerminar?.(tocadas);
    } finally {
      aCorrer = false;
    }
    // Pedidos chegados depois da última leitura da fila.
    if (deNovo) void correr();
  };

  const parar = registry.subscribe(
    prontosAtom,
    (prontos) => {
      if (prontos.length > 0) void correr();
    },
    { immediate: true },
  );
  return () => {
    parado = true;
    parar();
  };
}
