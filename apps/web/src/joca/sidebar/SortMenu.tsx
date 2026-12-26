// Joca Studio — frente «ordenacao-sidebar»: o botão de ordenar no topo da barra por pastas. Muda as
// mesmas definições que as Definições e a paleta de comandos leem (`sidebarProjectSortOrder`,
// `sidebarThreadSortOrder`), num clique e sem sair da barra.

import {
  SidebarProjectSortOrder,
  SidebarThreadSortOrder,
  type ClientSettingsPatch,
} from "@t3tools/contracts/settings";
import { type Msg, msg, T, useGT, useMessages } from "gt-react";
import { ArrowDownUpIcon, EllipsisIcon } from "lucide-react";
import * as Schema from "effect/Schema";

import {
  Menu,
  MenuCheckboxItem,
  MenuGroup,
  MenuGroupLabel,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
  MenuTrigger,
} from "../../components/ui/menu";
import { SidebarHeaderIconButton } from "../../components/sidebar/SidebarThreadHeader";
import { toastManager } from "../../components/ui/toast";
import { updateClientSettings, useClientSettings } from "../../hooks/useSettings";
import { mudarGrupoDasRotinas, useGrupoDasRotinas } from "./barStore";
import { textoDoEcra } from "~/joca/i18n/texto";

// Pela ordem que o dono pediu: alfabética, mais recente, a trabalhar, manual, data de criação.
const PROJECT_ORDERS: ReadonlyArray<{ value: SidebarProjectSortOrder; label: string | Msg }> = [
  { value: "alphabetical", label: msg`Alphabetical` },
  { value: "updated_at", label: msg`Most recent` },
  { value: "working", label: msg`Working first` },
  { value: "manual", label: msg`Manual` },
  { value: "created_at", label: msg`Date created` },
];
// BARRA-CHATS: chats also sort by hand (the T3's `activeOrderKey`, the same on every device).
const THREAD_ORDERS: ReadonlyArray<{ value: SidebarThreadSortOrder; label: string | Msg }> =
  PROJECT_ORDERS;

const isProjectOrder = Schema.is(SidebarProjectSortOrder);
const isThreadOrder = Schema.is(SidebarThreadSortOrder);

function save(patch: ClientSettingsPatch, failedTitle: string) {
  updateClientSettings(patch).catch((error: unknown) => {
    toastManager.add({
      type: "error",
      title: failedTitle,
      description: error instanceof Error ? textoDoEcra(error.message) : textoDoEcra(String(error)),
    });
  });
}

export function JocaSidebarSortMenu() {
  const gt = useGT();
  const m = useMessages();
  const projectOrder = useClientSettings((settings) => settings.sidebarProjectSortOrder);
  const threadOrder = useClientSettings((settings) => settings.sidebarThreadSortOrder);
  const failedTitle = gt`Setting not saved`;
  return (
    <Menu>
      <MenuTrigger render={<SidebarHeaderIconButton label={gt`Sort projects and threads`} />}>
        <ArrowDownUpIcon />
      </MenuTrigger>
      <MenuPopup align="end" className="w-56">
        <MenuGroup>
          <MenuGroupLabel>
            <T>Sort projects</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            value={projectOrder}
            onValueChange={(value) => {
              if (isProjectOrder(value)) save({ sidebarProjectSortOrder: value }, failedTitle);
            }}
          >
            {PROJECT_ORDERS.map((order) => (
              <MenuRadioItem key={order.value} value={order.value}>
                {m(order.label)}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MenuGroup>
          <MenuGroupLabel>
            <T>Sort threads</T>
          </MenuGroupLabel>
          <MenuRadioGroup
            value={threadOrder}
            onValueChange={(value) => {
              if (isThreadOrder(value)) save({ sidebarThreadSortOrder: value }, failedTitle);
            }}
          >
            {THREAD_ORDERS.map((order) => (
              <MenuRadioItem key={order.value} value={order.value}>
                {m(order.label)}
              </MenuRadioItem>
            ))}
          </MenuRadioGroup>
        </MenuGroup>
        <MenuSeparator />
        <MostrarRotinas />
      </MenuPopup>
    </Menu>
  );
}

/** The flat list has no order to choose, but its routines hide and come back too. */
export function MenuDasRotinas() {
  const gt = useGT();
  return (
    <Menu>
      <MenuTrigger render={<SidebarHeaderIconButton label={gt`Options`} />}>
        <EllipsisIcon />
      </MenuTrigger>
      <MenuPopup align="end" className="w-56">
        <MostrarRotinas />
      </MenuPopup>
    </Menu>
  );
}

function MostrarRotinas() {
  const grupoDasRotinas = useGrupoDasRotinas();
  return (
    <MenuCheckboxItem
      checked={grupoDasRotinas !== "escondido"}
      onCheckedChange={(mostrar) => mudarGrupoDasRotinas(mostrar ? "fechado" : "escondido")}
    >
      <T>Show routine chats</T>
    </MenuCheckboxItem>
  );
}
