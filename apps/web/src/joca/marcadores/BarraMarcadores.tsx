// Joca Studio — U3: barra de marcadores por baixo da barra de endereço e a estrela dentro dela.
// Clique abre no separador atual; as pastas abrem em menu; botão direito edita, remove, cria pasta e
// esconde a barra (volta pelo menu «More» ou pelo botão direito da estrela). Só na app de computador.
// Os títulos são do utilizador ou de outro browser: ficam fora da camada de tradução.
import { Folder, Globe, Star } from "lucide-react";
import * as Schema from "effect/Schema";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { T, useGT, useMessages } from "gt-react";
import { type MouseEvent, useId, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Menu,
  MenuCheckboxItem,
  MenuItem,
  MenuItemLabel,
  MenuPopup,
  MenuSeparator,
  MenuSub,
  MenuSubPopup,
  MenuSubTrigger,
  MenuTrigger,
} from "~/components/ui/menu";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { toastManager } from "~/components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useLocalStorage } from "~/hooks/useLocalStorage";
import { cn } from "~/lib/utils";

import {
  BAR_ID,
  canOpenInPreview,
  defaultTitle,
  findByUrl,
  listFolders,
  type Marcador,
  type Marcadores,
  OTHER_ID,
  parentIdOf,
} from "./arvore";
import { bookmarksAvailable, changeBookmarks, reloadBookmarks, useBookmarks } from "./ponte";

const BAR_VISIBLE_KEY = "joca:marcadores:barra-visivel";
const useBarVisible = () => useLocalStorage(BAR_VISIBLE_KEY, true, Schema.Boolean);

function useFailureToast() {
  const gt = useGT();
  const messages = useMessages();
  return (title: string, error: unknown) =>
    toastManager.add({
      type: "error",
      title,
      description: thrownErrorMessage(error, messages) ?? gt`Unknown error`,
    });
}

const countLinks = (nodes: ReadonlyArray<Marcador>): number =>
  nodes.reduce((sum, node) => sum + (node.type === "url" ? 1 : countLinks(node.children)), 0);

function indexIn(tree: Marcadores, parentId: string, id: string): number {
  const siblings =
    parentId === BAR_ID
      ? tree.bar
      : parentId === OTHER_ID
        ? tree.other
        : (listChildren(tree, parentId) ?? []);
  return siblings.findIndex((node) => node.id === id);
}

function listChildren(tree: Marcadores, folderId: string): ReadonlyArray<Marcador> | undefined {
  const walk = (nodes: ReadonlyArray<Marcador>): ReadonlyArray<Marcador> | undefined => {
    for (const node of nodes) {
      if (node.type !== "folder") continue;
      if (node.id === folderId) return node.children;
      const found = walk(node.children);
      if (found) return found;
    }
    return undefined;
  };
  return walk(tree.bar) ?? walk(tree.other);
}

// ── Pedidos de diálogo ────────────────────────────────────────────────────────

type DialogRequest =
  | {
      readonly mode: "edit";
      readonly node: Marcador;
      readonly parentId: string;
      readonly heading: string;
    }
  | { readonly mode: "new-folder"; readonly parentId: string };

/** Remover: um link sai logo com «Undo»; uma pasta com marcadores pede confirmação. */
function useRemove() {
  const gt = useGT();
  const failureToast = useFailureToast();
  const [confirming, setConfirming] = useState<Marcador | null>(null);

  const removeNow = async (tree: Marcadores, node: Marcador) => {
    const parentId = parentIdOf(tree, node.id) ?? BAR_ID;
    const index = indexIn(tree, parentId, node.id);
    try {
      await changeBookmarks((api) => api.removeBookmark({ id: node.id }));
    } catch (error) {
      failureToast(gt`Couldn’t remove the bookmark`, error);
      return;
    }
    if (node.type !== "url") return;
    const id = toastManager.add({
      type: "info",
      title: gt`Bookmark removed`,
      actionProps: {
        children: gt`Undo`,
        onClick: () => {
          toastManager.close(id);
          changeBookmarks((api) =>
            api.addBookmark({ parentId, index, title: node.title, url: node.url }),
          ).catch((error: unknown) => failureToast(gt`Couldn’t restore the bookmark`, error));
        },
      },
    });
  };

  const remove = (tree: Marcadores, node: Marcador) => {
    if (node.type === "folder" && countLinks(node.children) > 0) setConfirming(node);
    else void removeNow(tree, node);
  };

  const dialog = (
    <RemoveFolderDialog
      node={confirming}
      onClose={() => setConfirming(null)}
      onConfirm={(tree, node) => {
        setConfirming(null);
        void removeNow(tree, node);
      }}
    />
  );
  return { remove, dialog };
}

function RemoveFolderDialog(props: {
  readonly node: Marcador | null;
  readonly onClose: () => void;
  readonly onConfirm: (tree: Marcadores, node: Marcador) => void;
}) {
  const gt = useGT();
  const state = useBookmarks();
  const node = props.node;
  return (
    <AlertDialog
      open={node !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      {node && node.type === "folder" ? (
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <T>Delete folder?</T>
            </AlertDialogTitle>
            <AlertDialogDescription>
              {gt`${{ count: countLinks(node.children) }} bookmarks inside it will be deleted too.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" />}>
              <T>Cancel</T>
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={state.status !== "ready"}
              onClick={() => {
                if (state.status === "ready") props.onConfirm(state.tree, node);
              }}
            >
              <T>Delete</T>
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      ) : null}
    </AlertDialog>
  );
}

/** Aceita «example.com» como o Chrome: sem esquema, tenta https. */
function parseAddress(value: string): string | null {
  for (const candidate of [value, `https://${value}`]) {
    try {
      const url = new URL(candidate);
      if (url.host.length > 0 || url.protocol !== "https:") return url.href;
    } catch {}
  }
  return null;
}

function BookmarkDialog(props: {
  readonly request: DialogRequest | null;
  readonly onClose: () => void;
  readonly onRemove: (tree: Marcadores, node: Marcador) => void;
}) {
  return (
    <Dialog
      open={props.request !== null}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      {props.request ? (
        <BookmarkDialogPopup
          key={props.request.mode === "edit" ? props.request.node.id : "new-folder"}
          request={props.request}
          onClose={props.onClose}
          onRemove={props.onRemove}
        />
      ) : null}
    </Dialog>
  );
}

function BookmarkDialogPopup(props: {
  readonly request: DialogRequest;
  readonly onClose: () => void;
  readonly onRemove: (tree: Marcadores, node: Marcador) => void;
}) {
  const id = useId();
  const gt = useGT();
  const messages = useMessages();
  const state = useBookmarks();
  const { request } = props;
  const node = request.mode === "edit" ? request.node : null;
  const [title, setTitle] = useState(node?.title ?? "");
  const [url, setUrl] = useState(node?.type === "url" ? node.url : "");
  const [parentId, setParentId] = useState(request.parentId);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Só as duas raízes têm nome nosso; as outras pastas são da pessoa.
  const folders =
    state.status === "ready"
      ? listFolders(state.tree, node?.id).map((folder) =>
          folder.depth === 0 ? { ...folder, title: messages(folder.title) } : folder,
        )
      : [];

  const save = async () => {
    const name = title.trim();
    let address: string | undefined;
    if (node?.type === "url") {
      const trimmed = url.trim();
      address = trimmed === node.url ? node.url : (parseAddress(trimmed) ?? undefined);
      if (address === undefined) {
        setError(gt`Enter a full address, like https://example.com.`);
        return;
      }
    }
    if (request.mode === "new-folder" && name.length === 0) {
      setError(gt`Enter a folder name.`);
      return;
    }
    setBusy(true);
    try {
      if (!node) {
        await changeBookmarks((api) => api.addBookmark({ parentId, title: name }));
      } else {
        const urlChanged = node.type === "url" && address !== node.url;
        if (name !== node.title || urlChanged) {
          await changeBookmarks((api) =>
            api.editBookmark({
              id: node.id,
              title: name,
              ...(urlChanged && address !== undefined ? { url: address } : {}),
            }),
          );
        }
        if (parentId !== request.parentId) {
          await changeBookmarks((api) => api.moveBookmark({ id: node.id, parentId }));
        }
      }
      props.onClose();
    } catch (cause) {
      setError(thrownErrorMessage(cause, messages) ?? gt`Couldn’t save the bookmark.`);
    }
    setBusy(false);
  };

  return (
    <DialogPopup className="sm:max-w-md">
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          // Os eventos do React atravessam o portal: sem isto submetia também a barra de endereço.
          event.stopPropagation();
          void save();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {request.mode === "new-folder" ? gt`New folder` : request.heading}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-name`}>
                <T>Name</T>
              </Label>
              <Input
                id={`${id}-name`}
                value={title}
                autoFocus
                data-joca-sem-traducao
                onChange={(event) => {
                  setTitle(event.target.value);
                  setError(null);
                }}
              />
            </div>
            {node?.type === "url" ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-url`}>URL</Label>
                <Input
                  id={`${id}-url`}
                  value={url}
                  spellCheck={false}
                  data-joca-sem-traducao
                  onChange={(event) => {
                    setUrl(event.target.value);
                    setError(null);
                  }}
                />
              </div>
            ) : null}
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-folder`}>
                <T>Folder</T>
              </Label>
              <Select
                value={parentId}
                items={Object.fromEntries(folders.map((folder) => [folder.id, folder.title]))}
                onValueChange={(value) => {
                  if (typeof value === "string") setParentId(value);
                }}
              >
                <SelectTrigger id={`${id}-folder`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectPopup>
                  {folders.map((folder) => (
                    <SelectItem key={folder.id} value={folder.id}>
                      <span
                        style={{ paddingInlineStart: `${folder.depth * 0.75}rem` }}
                        {...(folder.depth > 0 ? { "data-joca-sem-traducao": true } : {})}
                      >
                        {folder.title}
                      </span>
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            </div>
            {error ? (
              <p role="alert" className="text-destructive">
                {error}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          {node ? (
            <Button
              type="button"
              variant="destructive-outline"
              className="sm:mr-auto"
              disabled={busy || state.status !== "ready"}
              onClick={() => {
                if (state.status !== "ready") return;
                props.onClose();
                props.onRemove(state.tree, node);
              }}
            >
              <T>Remove</T>
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={props.onClose} disabled={busy}>
            <T>Cancel</T>
          </Button>
          <Button type="submit" disabled={busy}>
            <T>Save</T>
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}

// ── Estrela na barra de endereço ──────────────────────────────────────────────

export function BookmarkStar(props: { readonly url: string; readonly title: string }) {
  return bookmarksAvailable() ? <BookmarkStarButton {...props} /> : null;
}

function BookmarkStarButton({ url, title }: { readonly url: string; readonly title: string }) {
  const gt = useGT();
  const failureToast = useFailureToast();
  const state = useBookmarks();
  const [barVisible, setBarVisible] = useBarVisible();
  const [request, setRequest] = useState<DialogRequest | null>(null);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  const { remove, dialog } = useRemove();
  const tree = state.status === "ready" ? state.tree : null;
  const existing = tree ? findByUrl(tree, url) : undefined;

  const toggle = async () => {
    if (!tree || url.length === 0) return;
    if (existing) {
      const parentId = parentIdOf(tree, existing.id) ?? BAR_ID;
      setRequest({ mode: "edit", node: existing, parentId, heading: gt`Edit bookmark` });
      return;
    }
    try {
      const next = await changeBookmarks((api) =>
        api.addBookmark({ title: defaultTitle(title, url), url }),
      );
      const added = findByUrl(next, url);
      if (added)
        setRequest({ mode: "edit", node: added, parentId: BAR_ID, heading: gt`Bookmark added` });
    } catch (error) {
      failureToast(gt`Couldn’t save the bookmark`, error);
    }
  };

  const label = existing ? gt`Edit bookmark` : gt`Bookmark this page`;
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              type="button"
              aria-label={label}
              aria-pressed={existing ? "true" : "false"}
              disabled={!tree || url.length === 0}
              onClick={() => void toggle()}
              onContextMenu={(event) => {
                event.preventDefault();
                setMenuAnchor(event.currentTarget);
              }}
            />
          }
        >
          <Star className={cn(existing && "fill-current text-primary")} />
        </TooltipTrigger>
        <TooltipPopup>{label}</TooltipPopup>
      </Tooltip>
      <Menu
        open={menuAnchor !== null}
        onOpenChange={(next) => {
          if (!next) setMenuAnchor(null);
        }}
      >
        {menuAnchor ? (
          <MenuPopup anchor={menuAnchor} align="end">
            <MenuCheckboxItem
              checked={barVisible}
              onCheckedChange={(checked) => setBarVisible(checked === true)}
            >
              <T>Show bookmarks bar</T>
            </MenuCheckboxItem>
          </MenuPopup>
        ) : null}
      </Menu>
      <BookmarkDialog request={request} onClose={() => setRequest(null)} onRemove={remove} />
      {dialog}
    </>
  );
}

// ── Barra ─────────────────────────────────────────────────────────────────────

interface ContextTarget {
  readonly node: Marcador | null;
  readonly parentId: string;
  readonly anchor: { readonly getBoundingClientRect: () => DOMRect };
}

export function BookmarksBar(props: { readonly onOpen: (url: string) => void }) {
  return bookmarksAvailable() ? <BookmarksBarContent {...props} /> : null;
}

/** Entrada do menu «More» do browser, como no Chrome; a mesma preferência da barra. */
export function BookmarksBarMenuItem() {
  return bookmarksAvailable() ? <BookmarksBarMenuCheckbox /> : null;
}

function BookmarksBarMenuCheckbox() {
  const [visible, setVisible] = useBarVisible();
  return (
    <MenuCheckboxItem checked={visible} onCheckedChange={(checked) => setVisible(checked === true)}>
      <T>Show bookmarks bar</T>
    </MenuCheckboxItem>
  );
}

function BookmarksBarContent({ onOpen }: { readonly onOpen: (url: string) => void }) {
  const gt = useGT();
  const messages = useMessages();
  const state = useBookmarks();
  const [visible, setVisible] = useBarVisible();
  const [openFolderId, setOpenFolderId] = useState<string | null>(null);
  const [context, setContext] = useState<ContextTarget | null>(null);
  const [request, setRequest] = useState<DialogRequest | null>(null);
  const { remove, dialog } = useRemove();
  if (!visible) return null;
  const tree = state.status === "ready" ? state.tree : null;
  const target = context?.node ?? null;

  const open = (url: string) => {
    setOpenFolderId(null);
    if (canOpenInPreview(url)) onOpen(url);
    else
      toastManager.add({
        type: "error",
        title: gt`This bookmark can’t open in the built-in browser`,
        description: url,
      });
  };

  const openContext = (event: MouseEvent, node: Marcador | null) => {
    event.preventDefault();
    event.stopPropagation();
    if (!tree) return;
    const { clientX: x, clientY: y } = event;
    setOpenFolderId(null);
    setContext({
      node,
      parentId: node ? (parentIdOf(tree, node.id) ?? BAR_ID) : BAR_ID,
      anchor: { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) },
    });
  };

  const folderMenu = (
    folderId: string,
    title: string,
    children: ReadonlyArray<Marcador>,
    node: Marcador | null,
  ) => (
    <Menu
      key={folderId}
      open={openFolderId === folderId}
      onOpenChange={(next) => setOpenFolderId(next ? folderId : null)}
    >
      <MenuTrigger
        render={<Button variant="ghost" size="xs" type="button" />}
        onContextMenu={(event) => openContext(event, node)}
      >
        <Folder />
        <span className="max-w-40 truncate" {...(node ? { "data-joca-sem-traducao": true } : {})}>
          {title}
        </span>
      </MenuTrigger>
      <MenuPopup align="start">
        <FolderItems nodes={children} onOpen={open} onContext={openContext} />
      </MenuPopup>
    </Menu>
  );

  return (
    <div
      role="toolbar"
      aria-label={gt`Bookmarks`}
      className="flex h-8 min-h-8 shrink-0 items-center gap-0.5 overflow-x-auto border-b border-border/60 bg-background px-2 in-data-[preview-panel-mode=inline]:hidden"
      onContextMenu={(event) => {
        // Menus e diálogos em portal também chegam aqui pelo React; só conta a própria barra.
        if (event.currentTarget.contains(event.target as Node)) openContext(event, null);
      }}
    >
      {state.status === "error" ? (
        <>
          <span role="alert" className="truncate text-xs text-muted-foreground">
            {gt`Couldn’t load bookmarks: ${{ message: messages(state.message) }}`}
          </span>
          <Button variant="ghost" size="xs" type="button" onClick={() => void reloadBookmarks()}>
            <T>Retry</T>
          </Button>
        </>
      ) : null}
      {tree && tree.bar.length === 0 && tree.other.length === 0 ? (
        <span className="truncate text-xs text-muted-foreground">
          <T>Bookmark pages with the star in the address bar.</T>
        </span>
      ) : null}
      {tree?.bar.map((node) =>
        node.type === "url" ? (
          <Tooltip key={node.id}>
            <TooltipTrigger
              render={
                <Button
                  variant="ghost"
                  size="xs"
                  type="button"
                  onClick={() => open(node.url)}
                  onContextMenu={(event) => openContext(event, node)}
                />
              }
            >
              <Globe />
              <span className="max-w-40 truncate" data-joca-sem-traducao>
                {node.title || node.url}
              </span>
            </TooltipTrigger>
            <TooltipPopup>
              <span data-joca-sem-traducao>{node.url}</span>
            </TooltipPopup>
          </Tooltip>
        ) : (
          folderMenu(node.id, node.title, node.children, node)
        ),
      )}
      {tree && tree.other.length > 0 ? (
        <div className="ms-auto flex shrink-0">
          {folderMenu(OTHER_ID, gt`Other bookmarks`, tree.other, null)}
        </div>
      ) : null}

      <Menu
        open={context !== null}
        onOpenChange={(next) => {
          if (!next) setContext(null);
        }}
      >
        {context ? (
          <MenuPopup anchor={context.anchor} align="start" sideOffset={0}>
            {target?.type === "url" ? (
              <MenuItem onClick={() => open(target.url)}>
                <T>Open</T>
              </MenuItem>
            ) : null}
            {target ? (
              <>
                <MenuItem
                  onClick={() =>
                    setRequest({
                      mode: "edit",
                      node: target,
                      parentId: context.parentId,
                      heading: target.type === "url" ? gt`Edit bookmark` : gt`Edit folder`,
                    })
                  }
                >
                  <T>Edit…</T>
                </MenuItem>
                <MenuItem
                  variant="destructive"
                  onClick={() => {
                    if (tree) remove(tree, target);
                  }}
                >
                  <T>Remove</T>
                </MenuItem>
                <MenuSeparator />
              </>
            ) : null}
            <MenuItem
              onClick={() =>
                setRequest({
                  mode: "new-folder",
                  parentId: target?.type === "folder" ? target.id : context.parentId,
                })
              }
            >
              <T>New folder…</T>
            </MenuItem>
            <MenuItem onClick={() => setVisible(false)}>
              <T>Hide bookmarks bar</T>
            </MenuItem>
          </MenuPopup>
        ) : null}
      </Menu>
      <BookmarkDialog request={request} onClose={() => setRequest(null)} onRemove={remove} />
      {dialog}
    </div>
  );
}

function FolderItems(props: {
  readonly nodes: ReadonlyArray<Marcador>;
  readonly onOpen: (url: string) => void;
  readonly onContext: (event: MouseEvent, node: Marcador) => void;
}) {
  if (props.nodes.length === 0)
    return (
      <MenuItem disabled>
        <T>Empty folder</T>
      </MenuItem>
    );
  return props.nodes.map((node) =>
    node.type === "url" ? (
      <MenuItem
        key={node.id}
        onClick={() => props.onOpen(node.url)}
        onContextMenu={(event) => props.onContext(event, node)}
      >
        <Globe />
        <MenuItemLabel data-joca-sem-traducao>{node.title || node.url}</MenuItemLabel>
      </MenuItem>
    ) : (
      <MenuSub key={node.id}>
        <MenuSubTrigger onContextMenu={(event) => props.onContext(event, node)}>
          <Folder />
          <MenuItemLabel data-joca-sem-traducao>{node.title}</MenuItemLabel>
        </MenuSubTrigger>
        <MenuSubPopup>
          <FolderItems nodes={node.children} onOpen={props.onOpen} onContext={props.onContext} />
        </MenuSubPopup>
      </MenuSub>
    ),
  );
}
