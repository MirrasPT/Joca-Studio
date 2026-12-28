// Joca Studio — Settings › Machines on the phone: the computer the assistants have on one machine,
// their screens and the folders they see.
import { useAtomValue } from "@effect/atom-react";
import {
  type JocaScreenEntry,
  jocaScreenEntries,
  jocaSize,
} from "@t3tools/client-runtime/state/joca-virtual";
import type { EnvironmentId, JocaVirtualMissing, JocaVirtualStatus } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { Image } from "expo-image";
import { useState } from "react";
import { Alert, TextInput, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { useEnvironments } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { useListaDosAssistentes } from "../assistentes/dados";
import { useAmbienteDoJoca, correr, type Resultado } from "../avisos/rpc";
import { PRAZO_DO_ECRA_MS, virtualAtoms, virtualComandos } from "./dados";
import { EcraAberto } from "./EcraAberto";

export function ComputadorDosAssistentes() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const casa = useAmbienteDoJoca();
  const [escolhida, setEscolhida] = useState<EnvironmentId | null>(null);
  const ligadas = environments.filter((ambiente) => ambiente.connection.phase === "connected");
  const maquina =
    ligadas.find((ambiente) => ambiente.environmentId === (escolhida ?? casa)) ?? ligadas[0];

  if (!maquina) {
    return (
      <ListSection title={gt`Assistants' computer`} footer={gt`Connect one to see its computer.`}>
        <Texto>{gt`No machine is connected`}</Texto>
      </ListSection>
    );
  }
  return (
    <View className="gap-6">
      {ligadas.length > 1 ? (
        <ListSection title={gt`Machine`}>
          {ligadas.map((ambiente) => (
            <ListChoiceRow
              key={ambiente.environmentId}
              label={ambiente.label}
              selected={ambiente.environmentId === maquina.environmentId}
              onPress={() => setEscolhida(ambiente.environmentId)}
            />
          ))}
        </ListSection>
      ) : null}
      <DaMaquina key={maquina.environmentId} environmentId={maquina.environmentId} />
    </View>
  );
}

function Texto({ children }: { readonly children: React.ReactNode }) {
  return (
    <View className="px-4 py-3">
      <Text textRole="body" className="text-foreground">
        {children}
      </Text>
    </View>
  );
}

type Mandar = (
  titulo: string,
  pedido: () => Promise<Resultado<JocaVirtualStatus>>,
) => Promise<boolean>;

function DaMaquina({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const estado = useEnvironmentQuery(virtualAtoms.status({ environmentId, input: {} }));
  const podeMontar = useAtomValue(virtualComandos.computer.permissionAtom(environmentId));
  const podeOperar = useAtomValue(virtualComandos.session.permissionAtom(environmentId));
  const [ocupado, setOcupado] = useState(false);
  const status = estado.data;

  const mandar: Mandar = async (titulo, pedido) => {
    setOcupado(true);
    const resultado = await pedido();
    setOcupado(false);
    estado.refresh();
    if (resultado._tag === "Failure") Alert.alert(titulo, resultado.error);
    return resultado._tag === "Success";
  };

  if (!status) {
    return (
      <ListSection title={gt`Assistants' computer`} problem={estado.error ?? undefined}>
        <Texto>{estado.error ? gt`Couldn't read the computer` : gt`Reading…`}</Texto>
      </ListSection>
    );
  }
  const montado = status.state === "stopped" || status.state === "running";
  return (
    <>
      <Estado
        environmentId={environmentId}
        status={status}
        pode={podeMontar && !ocupado}
        mandar={mandar}
      />
      {montado ? (
        <>
          <Ecras
            environmentId={environmentId}
            status={status}
            podeOperar={podeOperar}
            ocupado={ocupado}
            mandar={mandar}
          />
          <Pastas
            environmentId={environmentId}
            status={status}
            pode={podeMontar && !ocupado}
            mandar={mandar}
          />
        </>
      ) : null}
    </>
  );
}

function Estado(props: {
  readonly environmentId: EnvironmentId;
  readonly status: JocaVirtualStatus;
  readonly pode: boolean;
  readonly mandar: Mandar;
}) {
  const gt = useGT();
  const { status, environmentId, pode } = props;
  const pedir = (action: "setup" | "start" | "stop" | "remove", titulo: string) =>
    props.mandar(titulo, () =>
      correr(virtualComandos.computer, environmentId, { action }, PRAZO_DO_ECRA_MS),
    );
  const ajuda = gt`A separate computer inside this machine. Each assistant has its own screen and browser there, and sees only the folders you share.`;

  if (status.state === "unavailable") return <Falta falta={status.missing} />;

  if (status.state === "installing") {
    const percent = status.progress?.percent ?? null;
    const passo =
      status.progress?.step === "packages"
        ? gt`Adding the browser.`
        : gt`Downloading the base system.`;
    return (
      <ListSection title={gt`Assistants' computer`} footer={ajuda}>
        <Texto>{percent === null ? passo : `${passo} ${percent}%`}</Texto>
      </ListSection>
    );
  }

  if (status.state === "absent") {
    return (
      <ListSection
        title={gt`Assistants' computer`}
        problem={status.error ?? undefined}
        footer={ajuda}
      >
        <Texto>
          {gt`Downloads about ${{ download: jocaSize(status.downloadBytes) }} and takes about ${{ disk: jocaSize(status.installedBytes) }} on disk.`}
        </Texto>
        <ListActionRow
          label={status.error ? gt`Try again` : gt`Set up`}
          disabled={!pode}
          onPress={() => void pedir("setup", gt`Couldn't set up the computer`)}
        />
      </ListSection>
    );
  }

  const ligado = status.state === "running";
  const linhas = [
    ligado
      ? gt`It turns itself off after 15 minutes without use.`
      : gt`It turns on by itself when a screen is opened.`,
    status.memoryBytes === null
      ? null
      : gt`Memory in use: ${{ size: jocaSize(status.memoryBytes) }}`,
    status.diskBytes === null ? null : gt`On disk: ${{ size: jocaSize(status.diskBytes) }}`,
  ].filter((linha) => linha !== null);
  return (
    <ListSection
      title={gt`Assistants' computer`}
      problem={status.error ?? undefined}
      footer={ajuda}
    >
      <Texto>{ligado ? gt`Computer on` : gt`Computer off`}</Texto>
      <Texto>{linhas.join("\n")}</Texto>
      <ListActionRow
        label={ligado ? gt`Turn off` : gt`Switch on`}
        disabled={!pode}
        onPress={() =>
          void (ligado
            ? pedir("stop", gt`Couldn't turn the computer off`)
            : pedir("start", gt`Couldn't turn the computer on`))
        }
      />
      <ListActionRow
        label={gt`Remove`}
        tone="danger"
        disabled={!pode}
        onPress={() =>
          Alert.alert(
            gt`Remove the assistants' computer?`,
            gt`Everything inside is erased, including every site the assistants are signed in to. The folders you share stay as they are.`,
            [
              { text: gt`Cancel`, style: "cancel" },
              {
                text: gt`Remove`,
                style: "destructive",
                onPress: () => void pedir("remove", gt`Couldn't remove the computer`),
              },
            ],
          )
        }
      />
    </ListSection>
  );
}

/** What this machine lacks, in plain words, and who can install it. The app never installs it. */
export function Falta({ falta }: { readonly falta: JocaVirtualMissing | null }) {
  const gt = useGT();
  const oQue = {
    wsl: gt`It needs WSL, the part of Windows that runs Linux.`,
    bubblewrap: gt`It needs bubblewrap, a small Linux program that keeps each screen apart.`,
    userNamespaces: gt`This Linux blocks what keeps each screen apart.`,
    lima: gt`It needs Lima, a program that runs Linux on a Mac.`,
    platform: gt`This kind of machine cannot run it.`,
  }[falta?.what ?? "platform"];
  const quem =
    !falta || falta.what === "platform"
      ? undefined
      : falta.needsAdmin
        ? gt`Whoever administers this machine has to install or allow it. Joca Studio never does it on its own.`
        : gt`Run the command in a terminal of that machine. Joca Studio never installs it on its own.`;
  return (
    <ListSection title={gt`This machine is missing something`} footer={quem}>
      <Texto>{oQue}</Texto>
      {falta?.command ? (
        <View className="px-4 py-3">
          <Text textRole="footnote" selectable className="font-mono text-foreground">
            {falta.command}
          </Text>
        </View>
      ) : null}
    </ListSection>
  );
}

function Ecras(props: {
  readonly environmentId: EnvironmentId;
  readonly status: JocaVirtualStatus;
  readonly podeOperar: boolean;
  readonly ocupado: boolean;
  readonly mandar: Mandar;
}) {
  const gt = useGT();
  const { environmentId, status, mandar } = props;
  const [aberto, setAberto] = useState<string | null>(null);
  const assistentes = useListaDosAssistentes()
    .assistants.filter((item) => item.environmentId === environmentId)
    .map((item) => item.assistant);
  const entradas = jocaScreenEntries(status, assistentes);
  const nomeDe = (entrada: JocaScreenEntry) =>
    entrada.assistant?.name ?? gt`Assistant from another machine`;
  const sessao = (
    entrada: JocaScreenEntry,
    action: "open" | "take" | "release" | "close",
    titulo: string,
  ) =>
    mandar(titulo, () =>
      correr(
        virtualComandos.session,
        environmentId,
        { assistantId: entrada.screenId, action },
        PRAZO_DO_ECRA_MS,
      ),
    );
  const abrir = async (entrada: JocaScreenEntry) => {
    setAberto(entrada.screenId);
    if (entrada.open) return;
    if (!(await sessao(entrada, "open", gt`Couldn't open the screen`))) setAberto(null);
  };
  const entradaAberta = entradas.find((entrada) => entrada.screenId === aberto) ?? null;

  return (
    <ListSection
      title={gt`Screens`}
      footer={gt`Each assistant has its own screen, mouse and keyboard. Open one to watch, or take control to sign in for it.`}
      separated
    >
      {entradas.length === 0 ? <Texto>{gt`This machine has no assistants yet.`}</Texto> : null}
      {entradas.map((entrada) => (
        <View key={entrada.screenId}>
          <ListActionRow
            label={nomeDe(entrada)}
            description={
              entrada.inControl ? gt`You have it` : entrada.open ? undefined : gt`Screen closed`
            }
            disabled={!props.podeOperar || props.ocupado}
            onPress={() => void abrir(entrada)}
          />
          {entrada.open ? (
            <View className="gap-2 px-4 pb-3">
              <Miniatura environmentId={environmentId} entrada={entrada} />
              {entrada.inControl ? (
                <Button
                  label={gt`Give back`}
                  size="compact"
                  disabled={!props.podeOperar || props.ocupado}
                  onPress={() => void sessao(entrada, "release", gt`Couldn't give the screen back`)}
                />
              ) : (
                <Button
                  label={gt`Close screen`}
                  size="compact"
                  tone="secondary"
                  disabled={!props.podeOperar || props.ocupado}
                  onPress={() => void sessao(entrada, "close", gt`Couldn't close the screen`)}
                />
              )}
            </View>
          ) : null}
        </View>
      ))}
      {entradaAberta ? (
        <EcraAberto
          key={entradaAberta.screenId}
          environmentId={environmentId}
          entry={entradaAberta}
          nome={nomeDe(entradaAberta)}
          podeOperar={props.podeOperar}
          ocupado={props.ocupado}
          onAssumir={() => void sessao(entradaAberta, "take", gt`Couldn't take control`)}
          onDevolver={() =>
            void sessao(entradaAberta, "release", gt`Couldn't give the screen back`)
          }
          onFechar={() => setAberto(null)}
        />
      ) : null}
    </ListSection>
  );
}

function Miniatura(props: {
  readonly environmentId: EnvironmentId;
  readonly entrada: JocaScreenEntry;
}) {
  const imagem = useEnvironmentQuery(
    virtualAtoms.screen({
      environmentId: props.environmentId,
      input: { assistantId: props.entrada.screenId },
    }),
  );
  return (
    <View
      className="w-full overflow-hidden rounded-xl bg-subtle-strong"
      style={{ aspectRatio: 1.6 }}
    >
      {imagem.data ? (
        <Image
          source={{ uri: `data:image/jpeg;base64,${imagem.data.jpeg}` }}
          contentFit="contain"
          style={{ width: "100%", height: "100%" }}
        />
      ) : null}
    </View>
  );
}

function Pastas(props: {
  readonly environmentId: EnvironmentId;
  readonly status: JocaVirtualStatus;
  readonly pode: boolean;
  readonly mandar: Mandar;
}) {
  const gt = useGT();
  const [nova, setNova] = useState("");
  const atuais = props.status.shares.map(({ path, writable }) => ({ path, writable }));
  const gravar = (shares: ReadonlyArray<{ path: string; writable: boolean }>) =>
    props.mandar(gt`Couldn't change the shared folders`, () =>
      correr(virtualComandos.shares, props.environmentId, { shares }, PRAZO_DO_ECRA_MS),
    );
  // Read only until the person says otherwise.
  const juntar = async () => {
    const path = nova.trim();
    if (!path || atuais.some((share) => share.path === path)) return;
    if (await gravar([...atuais, { path, writable: false }])) setNova("");
  };

  return (
    <ListSection
      title={gt`Folders the assistants see`}
      footer={gt`Only these, inside Shared. Changing the list closes the open screens.`}
      separated
    >
      {props.status.shares.map((share) => (
        <View key={share.path}>
          <ListToggleRow
            label={gt`Can change files in ${{ name: share.name }}`}
            description={share.path}
            value={share.writable}
            disabled={!props.pode}
            onValueChange={(writable) =>
              void gravar(
                atuais.map((outra) => (outra.path === share.path ? { ...outra, writable } : outra)),
              )
            }
          />
          <ListActionRow
            label={gt`Stop sharing ${{ name: share.name }}`}
            disabled={!props.pode}
            onPress={() => void gravar(atuais.filter((outra) => outra.path !== share.path))}
          />
        </View>
      ))}
      {props.status.shares.length === 0 ? (
        <Texto>{gt`Nothing is shared: the assistants only see their own files.`}</Texto>
      ) : null}
      <View className="flex-row items-center gap-2 px-4 py-3">
        <TextInput
          className="min-h-12 flex-1 text-base text-foreground"
          value={nova}
          onChangeText={setNova}
          onSubmitEditing={() => void juntar()}
          accessibilityLabel={gt`Folder path on that machine`}
          placeholder={gt`Folder path`}
          editable={props.pode}
          autoCapitalize="none"
          autoCorrect={false}
        />
        <Button
          label={gt`Share`}
          size="compact"
          disabled={!props.pode || !nova.trim()}
          onPress={() => void juntar()}
        />
      </View>
    </ListSection>
  );
}
