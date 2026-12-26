// Joca Studio (M-INICIO): cabeçalho de uma pasta do Início (projeto ou «Sem projeto»). Toca no nome
// para abrir/fechar; o «+» abre um chat novo nessa pasta. Fechada, mostra quantos chats tem e se
// algum espera pelo dono ou está a trabalhar (o mesmo ícone e cor das linhas).
// MOVEL-JOCA: o toque longo arquiva ou desarquiva a pasta, com confirmação; o sino passou para a entrada do JOCA.
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import { useGT, useMessages } from "gt-react-native";
import { memo, type ReactElement } from "react";
import { Pressable, View } from "react-native";

import { ProjectFavicon } from "../../components/ProjectFavicon";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { Menu } from "../../components/ui/Menu";
import { cn } from "../../lib/cn";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells } from "../../state/threads";
import { useArquivoProjeto } from "../arquivo/useArquivoProjeto";
import { acaoDoToqueLongo, confirmarEArquivar } from "./arquivarNoInicio";

export const JocaPastaCabecalho = memo(function JocaPastaCabecalho(props: {
  readonly scopeKey: string;
  readonly title: string;
  readonly loose: boolean;
  readonly count: number;
  readonly expanded: boolean;
  readonly attention: number;
  readonly project: EnvironmentProject | null;
  /** Every project of the group, also on machines that are off. */
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly archived: boolean;
  readonly pane: "screen" | "sidebar";
  readonly newThreadDisabled: boolean;
  readonly onToggle: (scopeKey: string) => void;
  readonly onNewThread: (project: EnvironmentProject | null) => void;
}) {
  const gt = useGT();
  const sidebarPane = props.pane === "sidebar";
  const muted = sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted";
  const mutedTint = sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted";
  const leading = props.loose ? (
    <SymbolView name="text.bubble" size={16} tintColorClassName={mutedTint} type="monochrome" />
  ) : props.project ? (
    <ProjectFavicon
      environmentId={props.project.environmentId}
      faviconPath={props.project.faviconPath}
      projectIcon={props.project.projectIcon}
      size={18}
      projectTitle={props.project.title}
      workspaceRoot={props.project.workspaceRoot}
    />
  ) : null;
  const label = (
    <>
      {leading}
      <Text
        className={cn(
          "shrink text-sm font-t3-semibold",
          sidebarPane ? "text-drawer-foreground" : "text-foreground",
        )}
        numberOfLines={1}
      >
        {props.title}
      </Text>
      {props.count > 0 ? <Text className={cn("text-xs", muted)}>{props.count}</Text> : null}
      {!props.expanded && props.attention === 2 ? (
        <SymbolView
          name="exclamationmark.shield"
          size={13}
          tintColorClassName="accent-warning-foreground"
          type="monochrome"
        />
      ) : !props.expanded && props.attention === 1 ? (
        <SymbolView
          name="circle.dashed"
          size={13}
          tintColorClassName="accent-adaptive-sky-600-400"
          type="monochrome"
        />
      ) : null}
      <View className="flex-1" />
      {props.loose ? null : (
        <SymbolView
          name="chevron.right"
          size={12}
          tintColorClassName={mutedTint}
          type="monochrome"
          style={{ transform: [{ rotate: props.expanded ? "90deg" : "0deg" }] }}
        />
      )}
    </>
  );
  const rowClassName = cn(
    "min-h-11 flex-1 flex-row items-center gap-2 pr-1",
    sidebarPane ? "pl-3" : "pl-4",
  );
  const acao = acaoDoToqueLongo(props);
  const pasta = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${props.title}, ${props.count}`}
      accessibilityHint={props.expanded ? gt`Closes the folder.` : gt`Opens the folder.`}
      accessibilityState={{ expanded: props.expanded }}
      className={rowClassName}
      onPress={() => props.onToggle(props.scopeKey)}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      {label}
    </Pressable>
  );
  return (
    <View className={cn("flex-row items-center", props.loose ? "mt-2" : "mt-1")}>
      {props.loose ? (
        <View accessibilityRole="header" className={rowClassName}>
          {label}
        </View>
      ) : acao === "arquivar" ? (
        <MenuArquivar title={props.title} projects={props.projects}>
          {pasta}
        </MenuArquivar>
      ) : acao === "desarquivar" ? (
        <MenuDesarquivar title={props.title} projects={props.projects}>
          {pasta}
        </MenuDesarquivar>
      ) : (
        pasta
      )}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt`New thread in ${{ project: props.title }}`}
        accessibilityState={{ disabled: props.newThreadDisabled }}
        disabled={props.newThreadDisabled}
        hitSlop={4}
        className={cn(
          "h-11 w-11 items-center justify-center",
          sidebarPane ? "mr-1" : "mr-3",
          props.newThreadDisabled && "opacity-45",
        )}
        onPress={() => props.onNewThread(props.project)}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <SymbolView name="plus" size={16} tintColorClassName={mutedTint} type="monochrome" />
      </Pressable>
    </View>
  );
});

function MenuArquivar(props: {
  readonly title: string;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly children: ReactElement;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { arquivarProjeto } = useArquivoProjeto();
  return (
    <Menu
      shouldOpenOnLongPress
      style={{ flex: 1 }}
      title={props.title}
      actions={[
        { id: "joca-arquivar", title: gt`Archive project`, attributes: { destructive: true } },
      ]}
      onPressAction={() =>
        confirmarEArquivar(
          {
            titulo: props.title,
            acao: "arquivar",
            confirmar: Dialog.confirm,
            // Read at the moment of archiving: a subscription per folder header would cost every render.
            executar: () =>
              arquivarProjeto(
                props.projects,
                appAtomRegistry.get(environmentThreadShells.threadShellsAtom),
              ),
          },
          messages,
        )
      }
    >
      {props.children}
    </Menu>
  );
}

/** Mounted only on archived folders: unarchiving restores the project without unarchiving chats. */
function MenuDesarquivar(props: {
  readonly title: string;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly children: ReactElement;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { desarquivarProjeto } = useArquivoProjeto();
  return (
    <Menu
      shouldOpenOnLongPress
      style={{ flex: 1 }}
      title={props.title}
      actions={[
        {
          id: "joca-desarquivar",
          title: gt`Unarchive project`,
        },
      ]}
      onPressAction={() => {
        confirmarEArquivar(
          {
            titulo: props.title,
            acao: "desarquivar",
            confirmar: Dialog.confirm,
            executar: () => desarquivarProjeto(props.projects),
          },
          messages,
        );
      }}
    >
      {props.children}
    </Menu>
  );
}
