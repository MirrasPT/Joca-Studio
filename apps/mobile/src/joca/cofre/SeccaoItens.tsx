// Joca Studio — códigos de dois passos, PINs, chaves e dados pessoais no telemóvel. A lista nunca traz
// valores; mostrar um pede a impressão digital e volta a esconder-se sozinho.
import {
  JOCA_ITEM_KINDS,
  JOCA_PERSONAL_FIELDS,
  readVaultContents,
  sitesWritten,
  vaultContentsChanged,
} from "@t3tools/client-runtime/state/joca-cofre";
import type {
  EnvironmentId,
  JocaPersonalValues,
  JocaVaultItem,
  JocaVaultItemRevealed,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { comProva } from "./prova";
import { CAMPOS, TIPOS } from "./rotulos";
import { apagarItem, guardarItem, lerItens, mostrarItem } from "./rpc";

const MOSTRAR_MS = 30_000;

export function SeccaoItens(props: { readonly ambiente: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const { ambiente } = props;
  const [itens, setItens] = useState<ReadonlyArray<JocaVaultItem> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [aberto, setAberto] = useState<JocaVaultItem | "novo" | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the names of the saved items from the vault machine when the screen opens
  useEffect(() => {
    let atual = true;
    const parar = readVaultContents(
      () =>
        void lerItens(ambiente).then((resultado) => {
          if (!atual) return;
          if (resultado._tag === "Success") setItens(resultado.value.items);
          else setErro(resultado.error);
        }),
    );
    return () => {
      atual = false;
      parar();
    };
  }, [ambiente]);

  return (
    <>
      <ListSection
        title={gt`Codes, PINs and personal details`}
        problem={erro ?? undefined}
        separated
        footer={gt`The assistant can fill them in only on the sites you choose, and never sees them.`}
      >
        {(itens ?? []).map((item) => (
          <ListRow
            key={item.id}
            label={item.label}
            description={[messages(TIPOS[item.kind].nome), ...item.sites].join(" · ")}
            onPress={() => setAberto(item)}
          />
        ))}
        <ListActionRow
          label={gt`Add`}
          disabled={itens === null}
          onPress={() => setAberto("novo")}
        />
      </ListSection>
      {aberto === null ? null : (
        <FolhaDoItem
          key={aberto === "novo" ? "novo" : aberto.id}
          ambiente={ambiente}
          item={aberto === "novo" ? null : aberto}
          onFechar={() => setAberto(null)}
          onMudou={(novos) => {
            setItens(novos);
            setAberto(null);
            vaultContentsChanged();
          }}
        />
      )}
    </>
  );
}

function FolhaDoItem(props: {
  readonly ambiente: EnvironmentId;
  readonly item: JocaVaultItem | null;
  readonly onFechar: () => void;
  readonly onMudou: (itens: ReadonlyArray<JocaVaultItem>) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { ambiente, item } = props;
  const [kind, setKind] = useState<JocaVaultItem["kind"]>(item?.kind ?? "totp");
  const [label, setLabel] = useState(item?.label ?? "");
  const [sites, setSites] = useState(item?.sites.join(", ") ?? "");
  const [segredo, setSegredo] = useState("");
  const [dados, setDados] = useState<JocaPersonalValues>({});
  const [mostrado, setMostrado] = useState<JocaVaultItemRevealed | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const tipo = TIPOS[kind];

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a shown value hides by itself, a code when it stops working
  useEffect(() => {
    if (mostrado === null) return;
    const prazo = setTimeout(() => setMostrado(null), mostrado.expiresInMs ?? MOSTRAR_MS);
    return () => clearTimeout(prazo);
  }, [mostrado]);

  const guardar = async () => {
    setOcupado(true);
    setErro(null);
    const resultado = await guardarItem(ambiente, {
      ...(item === null ? {} : { id: item.id }),
      kind,
      label,
      sites: sitesWritten(sites),
      ...(kind === "personal"
        ? { personal: dados }
        : segredo.trim() === ""
          ? {}
          : { secret: segredo }),
    });
    setOcupado(false);
    if (resultado._tag === "Success") props.onMudou(resultado.value.items);
    else setErro(resultado.error);
  };
  const mostrar = async (id: string) => {
    if (mostrado !== null) return setMostrado(null);
    setOcupado(true);
    setErro(null);
    const resultado = await comProva(ambiente, "reveal", id, (proof) =>
      mostrarItem(ambiente, { id, proof }),
    );
    setOcupado(false);
    if (resultado._tag === "Success") setMostrado(resultado.value);
    else setErro(resultado.error);
  };
  const apagar = async (id: string) => {
    setOcupado(true);
    const resultado = await apagarItem(ambiente, id);
    setOcupado(false);
    if (resultado._tag === "Success") props.onMudou(resultado.value.items);
    else setErro(resultado.error);
  };

  return (
    <Sheet
      title={item === null ? gt`Add to the vault` : gt`Edit item`}
      fullHeight
      onClose={props.onFechar}
      dismissDisabled={ocupado}
      confirm={{
        label: gt`Save`,
        loading: ocupado,
        disabled: label.trim() === "",
        onPress: () => void guardar(),
      }}
    >
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: 20, paddingTop: 12, gap: 20 }}
      >
        {item === null ? (
          <ListSection title={gt`Type`} separated>
            {JOCA_ITEM_KINDS.map((opcao) => (
              <ListChoiceRow
                key={opcao.kind}
                label={messages(TIPOS[opcao.kind].nome)}
                selected={opcao.kind === kind}
                disabled={ocupado}
                onPress={() => {
                  setKind(opcao.kind);
                  setSegredo("");
                }}
              />
            ))}
          </ListSection>
        ) : (
          <ListSection separated>
            <ListActionRow
              label={mostrado === null ? gt`Show` : gt`Hide`}
              {...(mostrado?.secret === undefined ? {} : { description: mostrado.secret })}
              disabled={ocupado}
              onPress={() => void mostrar(item.id)}
            />
            {JOCA_PERSONAL_FIELDS.flatMap(({ field }) => {
              const valor = mostrado?.personal?.[field];
              return valor === undefined
                ? []
                : [
                    <Text key={field} textRole="body" className="px-4 py-3 text-foreground">
                      {messages(CAMPOS[field])}: {valor}
                    </Text>,
                  ];
            })}
          </ListSection>
        )}
        <ListSection
          separated
          problem={erro ?? undefined}
          footer={gt`Separate them with commas. Without sites, only you can see it.`}
        >
          <ListInputRow
            label={gt`Name`}
            value={label}
            disabled={ocupado}
            onChangeText={(valor) => {
              setLabel(valor);
              setErro(null);
            }}
          />
          {tipo.segredo === null ? (
            JOCA_PERSONAL_FIELDS.map(({ field }) => (
              <ListInputRow
                key={field}
                label={messages(CAMPOS[field])}
                value={dados[field] ?? ""}
                stored={item?.fields.includes(field) === true}
                keyboard="verbatim"
                disabled={ocupado}
                onChangeText={(valor) => setDados((antes) => ({ ...antes, [field]: valor }))}
              />
            ))
          ) : (
            <ListInputRow
              label={messages(tipo.segredo)}
              value={segredo}
              stored={item !== null}
              secret
              disabled={ocupado}
              onChangeText={(valor) => {
                setSegredo(valor);
                setErro(null);
              }}
            />
          )}
          <ListInputRow
            label={gt`Sites`}
            value={sites}
            placeholder="exemplo.pt"
            keyboard="verbatim"
            disabled={ocupado}
            onChangeText={setSites}
          />
        </ListSection>
        {item === null ? null : (
          <ListSection>
            <ListActionRow
              label={gt`Delete`}
              tone="danger"
              disabled={ocupado}
              onPress={() =>
                void Dialog.confirm({
                  title: gt`Delete this item?`,
                  message: item.label,
                  confirmText: gt`Delete`,
                  destructive: true,
                  onConfirm: () => void apagar(item.id),
                })
              }
            />
          </ListSection>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
