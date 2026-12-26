// Joca Studio — U3: árvore de marcadores do browser interno (pura, sem disco).
// Duas raízes fixas, como no Chromium (`bookmark_bar` e `other`): `bar` aparece por baixo da barra
// de endereço e `other` numa pasta «Other bookmarks» no fim dela. As operações devolvem uma árvore
// nova ou o motivo da recusa; nunca mudam a que recebem.
import * as Schema from "effect/Schema";

export interface MarcadorLink {
  readonly type: "url";
  readonly id: string;
  readonly title: string;
  readonly url: string;
}

export interface MarcadorPasta {
  readonly type: "folder";
  readonly id: string;
  readonly title: string;
  readonly children: ReadonlyArray<Marcador>;
}

export type Marcador = MarcadorLink | MarcadorPasta;

export const MarcadorLinkSchema = Schema.Struct({
  type: Schema.Literal("url"),
  id: Schema.String,
  title: Schema.String,
  url: Schema.String,
});

export const MarcadorSchema: Schema.Codec<Marcador> = Schema.Union([
  MarcadorLinkSchema,
  Schema.Struct({
    type: Schema.Literal("folder"),
    id: Schema.String,
    title: Schema.String,
    children: Schema.Array(Schema.suspend((): Schema.Codec<Marcador> => MarcadorSchema)),
  }),
]);

export const BAR_ID = "bar";
const OTHER_ID = "other";

export const MarcadoresSchema = Schema.Struct({
  version: Schema.Literal(1),
  bar: Schema.Array(MarcadorSchema),
  other: Schema.Array(MarcadorSchema),
});
export type Marcadores = typeof MarcadoresSchema.Type;

export const EMPTY_MARCADORES: Marcadores = { version: 1, bar: [], other: [] };

export type MarcadorOpFailure = "not-found" | "root" | "not-a-folder" | "cycle";
export type MarcadorOp =
  | { readonly ok: true; readonly tree: Marcadores }
  | { readonly ok: false; readonly reason: MarcadorOpFailure };

const isRoot = (id: string) => id === BAR_ID || id === OTHER_ID;

export function findMarcador(tree: Marcadores, id: string): Marcador | undefined {
  const walk = (nodes: ReadonlyArray<Marcador>): Marcador | undefined => {
    for (const node of nodes) {
      if (node.id === id) return node;
      if (node.type === "folder") {
        const found = walk(node.children);
        if (found) return found;
      }
    }
    return undefined;
  };
  return walk(tree.bar) ?? walk(tree.other);
}

/** Aplica `change` aos filhos da pasta `parentId` (raiz incluída); `undefined` se a pasta não existir. */
function mapChildren(
  tree: Marcadores,
  parentId: string,
  change: (children: ReadonlyArray<Marcador>) => ReadonlyArray<Marcador>,
): Marcadores | undefined {
  if (parentId === BAR_ID) return { ...tree, bar: change(tree.bar) };
  if (parentId === OTHER_ID) return { ...tree, other: change(tree.other) };
  let found = false;
  const walk = (nodes: ReadonlyArray<Marcador>): ReadonlyArray<Marcador> =>
    nodes.map((node) => {
      if (node.type !== "folder") return node;
      if (node.id === parentId) {
        found = true;
        return { ...node, children: change(node.children) };
      }
      return { ...node, children: walk(node.children) };
    });
  const next = { ...tree, bar: walk(tree.bar), other: walk(tree.other) };
  return found ? next : undefined;
}

const insertAt = <T>(items: ReadonlyArray<T>, item: T, index: number | undefined) => {
  const at = index === undefined ? items.length : Math.max(0, Math.min(index, items.length));
  return [...items.slice(0, at), item, ...items.slice(at)];
};

export function addMarcador(
  tree: Marcadores,
  parentId: string,
  node: Marcador,
  index?: number,
): MarcadorOp {
  if (!isRoot(parentId)) {
    const parent = findMarcador(tree, parentId);
    if (!parent) return { ok: false, reason: "not-found" };
    if (parent.type !== "folder") return { ok: false, reason: "not-a-folder" };
  }
  const next = mapChildren(tree, parentId, (children) => insertAt(children, node, index));
  return next ? { ok: true, tree: next } : { ok: false, reason: "not-found" };
}

export function editMarcador(
  tree: Marcadores,
  id: string,
  change: { readonly title?: string | undefined; readonly url?: string | undefined },
): MarcadorOp {
  if (isRoot(id)) return { ok: false, reason: "root" };
  const current = findMarcador(tree, id);
  if (!current) return { ok: false, reason: "not-found" };
  if (current.type === "folder" && change.url !== undefined) {
    return { ok: false, reason: "not-a-folder" };
  }
  const edit = (nodes: ReadonlyArray<Marcador>): ReadonlyArray<Marcador> =>
    nodes.map((node): Marcador => {
      if (node.id === id) {
        const title = change.title ?? node.title;
        return node.type === "url"
          ? { ...node, title, url: change.url ?? node.url }
          : { ...node, title };
      }
      return node.type === "folder" ? { ...node, children: edit(node.children) } : node;
    });
  return { ok: true, tree: { ...tree, bar: edit(tree.bar), other: edit(tree.other) } };
}

export function removeMarcador(tree: Marcadores, id: string): MarcadorOp {
  if (isRoot(id)) return { ok: false, reason: "root" };
  if (!findMarcador(tree, id)) return { ok: false, reason: "not-found" };
  const drop = (nodes: ReadonlyArray<Marcador>): ReadonlyArray<Marcador> =>
    nodes
      .filter((node) => node.id !== id)
      .map((node) => (node.type === "folder" ? { ...node, children: drop(node.children) } : node));
  return { ok: true, tree: { ...tree, bar: drop(tree.bar), other: drop(tree.other) } };
}

/** `index` conta na pasta de destino depois de o nó sair do sítio onde estava. */
export function moveMarcador(
  tree: Marcadores,
  id: string,
  parentId: string,
  index?: number,
): MarcadorOp {
  if (isRoot(id)) return { ok: false, reason: "root" };
  const node = findMarcador(tree, id);
  if (!node) return { ok: false, reason: "not-found" };
  if (node.type === "folder" && (node.id === parentId || findInside(node, parentId))) {
    return { ok: false, reason: "cycle" };
  }
  const removed = removeMarcador(tree, id);
  return removed.ok ? addMarcador(removed.tree, parentId, node, index) : removed;
}

function findInside(folder: MarcadorPasta, id: string): boolean {
  return folder.children.some(
    (child) => child.id === id || (child.type === "folder" && findInside(child, id)),
  );
}

/** Marcadores lidos de outro browser, ainda sem ids da nossa árvore. */
export interface MarcadoresImportados {
  readonly bar: ReadonlyArray<Marcador>;
  readonly other: ReadonlyArray<Marcador>;
}

/**
 * Como o Chrome faz ao importar: com a barra vazia, os marcadores entram tal como estavam; senão
 * ficam numa pasta «Imported from <browser>» no fim da barra. Ids novos em tudo o que entra.
 */
export function mergeImportados(
  tree: Marcadores,
  imported: MarcadoresImportados,
  sourceName: string,
  newId: () => string,
): Marcadores {
  const reid = (nodes: ReadonlyArray<Marcador>): ReadonlyArray<Marcador> =>
    nodes.map((node) =>
      node.type === "url"
        ? { ...node, id: newId() }
        : { ...node, id: newId(), children: reid(node.children) },
    );
  const bar = reid(imported.bar);
  const other = reid(imported.other);
  if (tree.bar.length === 0 && tree.other.length === 0) return { version: 1, bar, other };
  const children =
    other.length === 0
      ? bar
      : [
          ...bar,
          { type: "folder" as const, id: newId(), title: "Other bookmarks", children: other },
        ];
  if (children.length === 0) return tree;
  return {
    ...tree,
    bar: [
      ...tree.bar,
      { type: "folder", id: newId(), title: `Imported from ${sourceName}`, children },
    ],
  };
}
