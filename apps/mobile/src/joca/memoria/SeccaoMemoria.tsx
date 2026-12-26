/** What each one knows, on the phone: the person's memory, each project's, each assistant's, the linked folder. */
import { useAtomValue } from "@effect/atom-react";
import {
  memoryChoiceKey,
  memoryScopeKey,
  memoryVersionChanges,
  reviewModelLabel,
} from "@t3tools/client-runtime/state/joca-memoria";
import type {
  AssistantId,
  EnvironmentId,
  JocaMemoryEntry,
  JocaMemoryFolder,
  JocaMemoryFolderMode,
  JocaMemoryHistory,
  JocaMemoryOperation,
  JocaMemoryScope,
  JocaMemorySnapshot,
  JocaMemoryVersion,
  JocaMemoryWaitingResult,
  ServerSettingsPatch,
} from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { ListActionRow } from "../../components/ui/ListActionRow";
import { ListChoiceRow } from "../../components/ui/ListChoiceRow";
import { ListInputRow } from "../../components/ui/ListInputRow";
import { ListRow } from "../../components/ui/ListRow";
import { ListSection } from "../../components/ui/ListSection";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import { SheetScrollView } from "../../components/ui/SheetScrollView";
import { useProjects, useServerConfigs } from "../../state/entities";
import { serverEnvironment } from "../../state/server";
import { correr, type Resultado } from "../avisos/rpc";
import { formatarQuando } from "../avisos/logica";
import { useSavedEnvironmentLabels } from "../../state/use-remote-environment-registry";
import { useListaDosAssistentes } from "../assistentes/dados";
import { memoryCommands } from "./comandos";
import { Ficheiro, PorJuntar, Proposta, TextoTapado } from "./pecas";
import {
  operacaoJuntar,
  operacaoMudar,
  operacaoTirar,
  rotuloDaRevisao,
  textosDeAgora,
} from "./logica";
import {
  type AlvoDaMemoria,
  apagarVersao,
  decidirNoAmbito,
  largarPorJuntar,
  lerAmbito,
  lerAEspera,
  lerHistorico,
  lerPasta,
  ligarPasta,
  mudarAmbito,
  naoESegredo,
  reporVersao,
  resolverPasta,
} from "./rpc";

const INTERVALOS = [0, 5, 10, 20];
const FOLHA = { paddingHorizontal: 20, paddingTop: 12, paddingBottom: 32, gap: 20 };

interface Escolha {
  readonly environmentId: EnvironmentId;
  readonly valor: string;
  readonly nome: string;
  readonly scope: JocaMemoryScope;
}

export function SeccaoMemoria(props: {
  readonly environmentId: EnvironmentId;
  /** The memory to open with, as `memoryScopeKey` writes it. */
  readonly memoria?: string | undefined;
}) {
  const gt = useGT();
  const { environmentId } = props;
  const config = useServerConfigs().get(environmentId);
  const { assistants } = useListaDosAssistentes();
  const maquinas = useSavedEnvironmentLabels();
  const projetos = useProjects();
  const podeDefinir = useAtomValue(serverEnvironment.updateSettings.permissionAtom(environmentId));
  const [valor, setValor] = useState(props.memoria ?? "global");
  const [aEspera, setAEspera] = useState<JocaMemoryWaitingResult["waiting"]>([]);
  const [vez, setVez] = useState(0);
  const [aEscolher, setAEscolher] = useState<"memoria" | "revisao" | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the machine which memories have changes waiting, when it opens
  useEffect(() => {
    let atual = true;
    void lerAEspera(environmentId).then((resultado) => {
      if (atual && resultado._tag === "Success") setAEspera(resultado.value.waiting);
    });
    return () => {
      atual = false;
    };
  }, [environmentId]);

  const dosAssistentes = new Set<string>(config?.jocaAssistantProjectIds ?? []);
  const pessoa: Escolha = {
    environmentId,
    valor: "global",
    nome: gt`You, for every agent`,
    scope: { type: "global" },
  };
  const escolhas: ReadonlyArray<Escolha> = [
    pessoa,
    ...projetos
      .filter((item) => item.environmentId === environmentId && !dosAssistentes.has(item.id))
      .map(({ id, title }): Escolha => ({
        environmentId,
        valor: memoryScopeKey({ type: "project", projectId: id }),
        nome: gt`Project ${{ name: title }}`,
        scope: { type: "project", projectId: id },
      })),
    ...assistants
      .filter(({ assistant }) => assistant.state !== "deleting")
      .map(({ assistant, machine, ...item }): Escolha => {
        const scope: JocaMemoryScope = { type: "assistant", assistantId: assistant.id };
        const name = maquinas.size > 1 ? `${assistant.name} · ${machine}` : assistant.name;
        return {
          environmentId: item.environmentId,
          valor: memoryChoiceKey(item.environmentId, scope, environmentId),
          nome: gt`Assistant ${{ name }}`,
          scope,
        };
      }),
  ];
  const escolhida = escolhas.find((escolha) => escolha.valor === valor) ?? pessoa;
  const podeMudar = useAtomValue(memoryCommands.apply.permissionAtom(escolhida.environmentId));
  const ligada = assistants.find(
    (item) => item.environmentId === escolhida.environmentId,
  )?.connected;
  const mostrarAEspera = (resultado: Resultado<JocaMemoryWaitingResult>) => {
    if (resultado._tag === "Success") setAEspera(resultado.value.waiting);
  };
  const outras = aEspera.flatMap(({ scope, count, toAnswer = 0 }) => {
    const escolha = escolhas.find((candidata) => candidata.valor === memoryScopeKey(scope));
    return escolha === undefined || escolha.valor === escolhida.valor
      ? []
      : [{ escolha, mudancas: count - toAnswer, porResponder: toAnswer }];
  });
  const cada = config?.settings.jocaMemoryReviewEvery;
  const definir = (patch: ServerSettingsPatch) =>
    void correr(serverEnvironment.updateSettings, environmentId, { patch }).then((resultado) => {
      if (resultado._tag === "Failure") {
        Dialog.alert(gt`Couldn't save the change`, resultado.error);
      }
    });
  const rotulo = (n: number) => (n === 0 ? gt`Off` : gt`Every ${{ count: n }} messages`);

  return (
    <>
      <ListSection
        title={gt`Memory`}
        separated
        footer={gt`What agents remember from one conversation to the next. Claude, Codex and Gemini all get the same.`}
      >
        <ListRow
          label={gt`Whose memory`}
          description={escolhida.nome}
          onPress={() => setAEscolher("memoria")}
        />
        {outras.map(({ escolha, mudancas, porResponder }) => (
          <ListRow
            key={escolha.valor}
            label={escolha.nome}
            description={[
              ...(mudancas > 0 ? [gt`Changes waiting for your yes: ${{ count: mudancas }}`] : []),
              ...(porResponder > 0
                ? [gt`Look like a password, for you to say: ${{ count: porResponder }}`]
                : []),
            ].join("\n")}
            onPress={() => setValor(escolha.valor)}
          />
        ))}
        <Memoria
          key={`${escolhida.valor}:${vez}`}
          alvo={{ environmentId: escolhida.environmentId, scope: escolhida.scope }}
          podeMudar={podeMudar && ligada !== false}
          desligada={ligada === false}
          onMudada={() => void lerAEspera(environmentId).then(mostrarAEspera)}
        />
      </ListSection>
      <ListSection
        title={gt`How it fills`}
        separated
        footer={gt`In your assistants' chats, when a job ends, a quick model looks for facts worth keeping. The chat says what was saved, with Undo. Passwords and hidden orders are refused.`}
      >
        {cada === undefined ? null : (
          <ListRow
            label={gt`Save by itself`}
            description={rotulo(cada)}
            disabled={!podeDefinir}
            onPress={() => setAEscolher("revisao")}
          />
        )}
        {config === undefined ? null : (
          <ListToggleRow
            label={gt`Also in your other chats`}
            description={gt`Part of each conversation, up to 16,000 characters at a time, is sent to ${{ model: reviewModelLabel(config.providers, config.settings.textGenerationModelSelection) }}, the model the app writes its short texts with. Off, those chats are never sent.`}
            value={config.settings.jocaMemoryReviewAllChats}
            disabled={!podeDefinir}
            onValueChange={(on) => definir({ jocaMemoryReviewAllChats: on })}
          />
        )}
        <PastaLigada environmentId={environmentId} onMudada={() => setVez((vez) => vez + 1)} />
      </ListSection>
      {aEscolher === "memoria" ? (
        <Sheet title={gt`Whose memory`} onClose={() => setAEscolher(null)}>
          <SheetScrollView contentContainerStyle={FOLHA}>
            <ListSection separated>
              {escolhas.map((escolha) => (
                <ListChoiceRow
                  key={escolha.valor}
                  label={escolha.nome}
                  selected={escolha.valor === escolhida.valor}
                  onPress={() => {
                    setValor(escolha.valor);
                    setAEscolher(null);
                  }}
                />
              ))}
            </ListSection>
          </SheetScrollView>
        </Sheet>
      ) : null}
      {aEscolher === "revisao" ? (
        <Sheet title={gt`Save by itself`} onClose={() => setAEscolher(null)}>
          <SheetScrollView contentContainerStyle={FOLHA}>
            <ListSection separated>
              {INTERVALOS.map((n) => (
                <ListChoiceRow
                  key={n}
                  label={rotulo(n)}
                  selected={n === cada}
                  onPress={() => {
                    setAEscolher(null);
                    definir({ jocaMemoryReviewEvery: n });
                  }}
                />
              ))}
            </ListSection>
          </SheetScrollView>
        </Sheet>
      ) : null}
    </>
  );
}

/** One assistant's memory alone, as its page shows it. */
export function MemoriaDoAssistente(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId: AssistantId;
  readonly desligada: boolean;
}) {
  const { environmentId, assistantId, desligada } = props;
  const podeMudar = useAtomValue(memoryCommands.apply.permissionAtom(environmentId));
  return (
    <ListSection separated>
      <Memoria
        alvo={{ environmentId, scope: { type: "assistant", assistantId } }}
        podeMudar={podeMudar && !desligada}
        desligada={desligada}
        onMudada={() => {}}
      />
    </ListSection>
  );
}

function Memoria(props: {
  readonly alvo: AlvoDaMemoria;
  readonly podeMudar: boolean;
  /** Its machine is off: keeps what was read, and reads again when it is back. */
  readonly desligada?: boolean;
  readonly onMudada: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { alvo, desligada = false } = props;
  const { environmentId } = alvo;
  // As text, so that a parent drawing again does not read it again.
  const ambito = JSON.stringify(alvo.scope);
  const [lida, setLida] = useState<Resultado<JocaMemorySnapshot> | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [historico, setHistorico] = useState(false);
  const navigation = useNavigation();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the memory from its machine when it is chosen
  useEffect(() => {
    if (desligada) return;
    let atual = true;
    void lerAmbito({ environmentId, scope: JSON.parse(ambito) as JocaMemoryScope }).then(
      (resultado) => {
        if (!atual) return;
        setLida((anterior) =>
          resultado._tag === "Failure" && anterior?._tag === "Success" ? anterior : resultado,
        );
      },
    );
    return () => {
      atual = false;
    };
  }, [environmentId, ambito, desligada]);

  if (desligada && lida?._tag !== "Success") {
    return (
      <Text className="px-4 py-3 text-sm text-foreground-muted">
        {gt`It shows up here when the machine is on.`}
      </Text>
    );
  }
  if (lida === null || lida._tag === "Failure") {
    return (
      <ListActionRow
        label={lida === null ? gt`Loading…` : gt`Try again`}
        {...(lida === null ? {} : { description: lida.error })}
        loading={lida === null}
        onPress={() => {
          setLida(null);
          void lerAmbito(alvo).then(setLida);
        }}
      />
    );
  }
  const correrEMostrar = async (acao: Promise<Resultado<JocaMemorySnapshot>>) => {
    setOcupado(true);
    const resultado = await acao;
    setOcupado(false);
    if (resultado._tag === "Success") {
      setLida(resultado);
      props.onMudada();
    } else Dialog.alert(gt`Couldn't save the change`, resultado.error);
  };
  const aplicar = (operation: JocaMemoryOperation | null, guardar?: boolean) => {
    if (operation !== null) void correrEMostrar(mudarAmbito(alvo, operation, guardar));
  };
  /** What takes an entry out: one that looks like a password is destroyed, unless they say it is none. */
  const tirar = (entry: JocaMemoryEntry, operation: JocaMemoryOperation | null) => {
    if (operation === null) return;
    if (entry.secret !== true) return aplicar(operation);
    Dialog.alert(
      operation.action === "remove" ? gt`Delete this entry?` : gt`Change this entry?`,
      gt`What was there looks like a password, so it also leaves the earlier versions, the changes waiting and your other machines. This can't be undone.`,
      [
        { text: gt`Cancel`, style: "cancel" },
        {
          text: gt`It is no password: keep it in the earlier versions`,
          onPress: () => aplicar(operation, true),
        },
        {
          text:
            operation.action === "remove"
              ? gt`Delete`
              : gt({ context: "verb, edits a memory entry" })`Change`,
          style: "destructive",
          onPress: () => aplicar(operation, false),
        },
      ],
    );
  };
  const {
    files,
    pending,
    review,
    left = [],
    staysHere,
    toAnswer,
    tooLong,
    unreadable,
  } = lida.value;
  const file = files[0];
  const parado = ocupado || !props.podeMudar;
  const revisao = rotuloDaRevisao(review, messages);
  return (
    <View className="gap-3 px-4 pb-4">
      {file === undefined ? null : (
        <Ficheiro
          file={file}
          titulo={
            alvo.scope.type === "global"
              ? gt`About you`
              : alvo.scope.type === "project"
                ? gt`About this project`
                : gt`The assistant's notes`
          }
          ocupado={parado}
          onMudar={(entry) =>
            void Dialog.prompt({
              title: gt({ context: "verb, edits a memory entry" })`Change`,
              initialValue: entry.text,
              confirmText: gt`Save`,
              onConfirm: (novo) => tirar(entry, operacaoMudar(entry.text, novo)),
            })
          }
          onTirar={(entry) =>
            entry.secret === true
              ? tirar(entry, operacaoTirar(entry.text))
              : void Dialog.confirm({
                  title: gt`Delete this entry?`,
                  message: gt`It is forgotten from the next conversation on.`,
                  confirmText: gt`Delete`,
                  destructive: true,
                  onConfirm: () => aplicar(operacaoTirar(entry.text)),
                })
          }
          onJuntar={() =>
            void Dialog.prompt({
              title: gt`What to remember`,
              initialValue: "",
              confirmText: gt`Save`,
              onConfirm: (novo) => aplicar(operacaoJuntar(novo)),
            })
          }
          onAbrirCofre={() => navigation.navigate("SettingsGroup", { groupId: "vault" })}
        />
      )}
      {toAnswer === undefined ? null : (
        <Text textRole="footnote" className="text-warning-foreground">
          {gt`Left the memory and look like a password: ${{ count: toAnswer }}. Open “Earlier versions” and say what each one is.`}
        </Text>
      )}
      {unreadable === undefined ? null : (
        <Text className="text-danger-foreground" accessibilityRole="alert">
          {[
            gt`These files can't be read, so nothing is saved until they are put right or moved out of there:`,
            ...unreadable,
          ].join("\n")}
        </Text>
      )}
      {tooLong === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {[
            gt`Too long for this memory, so they stayed on the machine they came from: ${{ count: tooLong.length }}`,
            ...tooLong.map((inicio) => `${inicio}…`),
          ].join("\n")}
        </Text>
      )}
      {staysHere === true ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`This project's memory stays only on this machine: the others can't tell it is the same project.`}
        </Text>
      ) : null}
      {left.length === 0 ? null : (
        <View className="gap-2">
          <Text className="text-sm font-t3-medium text-foreground">
            {gt`${{ count: left.length }} not in the memory yet`}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`They came from your other machines and there was no room. Make room above and add them, or delete them.`}
          </Text>
          {left.map(({ id, text }) => (
            <PorJuntar
              key={id}
              texto={text}
              ocupado={parado}
              onJuntar={() => aplicar({ action: "add", content: text })}
              onApagar={() => void correrEMostrar(largarPorJuntar(alvo, id))}
            />
          ))}
        </View>
      )}
      {pending.map((item) => (
        <Proposta
          key={item.id}
          pending={item}
          ocupado={parado}
          onDecidir={(approve) => void correrEMostrar(decidirNoAmbito(alvo, item.id, approve))}
        />
      ))}
      {lida.value.dropped === undefined ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {gt`Oldest changes that left to make room, without your yes: ${{ count: lida.value.dropped }}`}
        </Text>
      )}
      {revisao === null ? null : (
        <Text textRole="footnote" className="text-foreground-muted">
          {revisao}
        </Text>
      )}
      <View className="-mx-4 -mb-4">
        <ListRow label={gt`Earlier versions`} onPress={() => setHistorico(true)} />
      </View>
      {historico ? (
        <FolhaHistorico
          alvo={alvo}
          agora={textosDeAgora(file?.entries ?? [])}
          podeMudar={!parado}
          onClose={() => setHistorico(false)}
          onReposta={(value) => setLida({ _tag: "Success", value })}
        />
      ) : null}
    </View>
  );
}

function FolhaHistorico(props: {
  readonly alvo: AlvoDaMemoria;
  readonly agora: ReadonlyArray<string>;
  readonly podeMudar: boolean;
  readonly onClose: () => void;
  readonly onReposta: (snapshot: JocaMemorySnapshot) => void;
}) {
  const gt = useGT();
  const [lido, setLido] = useState<Resultado<JocaMemoryHistory> | null>(null);
  const [alvo] = useState(props.alvo);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the versions from the machine when the sheet opens
  useEffect(() => {
    let atual = true;
    void lerHistorico(alvo).then((resultado) => {
      if (atual) setLido(resultado);
    });
    return () => {
      atual = false;
    };
  }, [alvo]);

  const apagar = ([versao, ...outras]: ReadonlyArray<JocaMemoryVersion>) =>
    versao !== undefined &&
    void Dialog.confirm({
      title:
        outras.length === 0
          ? gt`Delete this entry?`
          : gt`Delete the ${{ count: outras.length + 1 }} facts left out?`,
      message:
        outras.length === 0
          ? versao.secret === true
            ? gt`It is deleted for good, on your other machines too. This can't be undone.`
            : versao.entries.join("\n")
          : gt`They are deleted for good, on your other machines too. This can't be undone.`,
      confirmText: outras.length === 0 ? gt`Delete for good` : gt`Delete all`,
      destructive: true,
      onConfirm: () =>
        void largarPorJuntar(
          alvo,
          versao.id,
          outras.map(({ id }) => id),
        ).then(async (resultado) => {
          if (resultado._tag === "Failure") {
            return Dialog.alert(gt`Couldn't save the change`, resultado.error);
          }
          props.onReposta(resultado.value);
          setLido(await lerHistorico(alvo));
        }),
    });
  const marcarNormal = (id: string) =>
    void naoESegredo(alvo, id).then(async (resultado) => {
      if (resultado._tag === "Failure") {
        return Dialog.alert(gt`Couldn't save the change`, resultado.error);
      }
      props.onReposta(resultado.value);
      setLido(await lerHistorico(alvo));
    });
  const apagarAnterior = (id: string) =>
    void Dialog.confirm({
      title: gt`Delete this version?`,
      message: gt`It is deleted for good on this machine. This can't be undone.`,
      confirmText: gt`Delete`,
      destructive: true,
      onConfirm: () =>
        void apagarVersao(alvo, id).then((resultado) => {
          if (resultado._tag === "Success") setLido(resultado);
          else Dialog.alert(gt`Couldn't save the change`, resultado.error);
        }),
    });
  const linha = (versao: JocaMemoryVersion, deFora: boolean) => {
    const { brings, takes } = memoryVersionChanges(versao, props.agora, deFora);
    const muda = brings.length + takes.length > 0;
    const quando = formatarQuando(versao.updatedAt);
    const tapada = versao.secret === true;
    return (
      <ListRow
        key={versao.id}
        label={quando}
        description={
          versao.reason === "gone-from-file" || muda
            ? [
                ...(versao.reason === "gone-from-file" ? [gt`No longer in the file`] : []),
                ...(tapada ? [] : brings.map((texto) => `${gt`Brings back`} ${texto}`)),
                ...takes.map((texto) => `${gt`Takes out`} ${texto}`),
              ].join("\n")
            : gt`The same as now.`
        }
        disabled={!props.podeMudar || !muda}
        onPress={() =>
          void Dialog.confirm({
            title: deFora ? gt`Bring this fact back?` : gt`Go back to this one?`,
            message: deFora
              ? tapada
                ? gt`It looks like a password, so agents still won't see it.`
                : versao.entries.join("\n")
              : gt`Going back keeps the version you have now in this list.`,
            confirmText: deFora
              ? gt({ context: "puts a fact back in the memory" })`Bring back`
              : gt`Go back`,
            onConfirm: () =>
              void reporVersao(alvo, versao.id).then((resultado) => {
                if (resultado._tag === "Success") {
                  props.onReposta(resultado.value);
                  props.onClose();
                } else Dialog.alert(gt`Couldn't save the change`, resultado.error);
              }),
          })
        }
      />
    );
  };
  const versoes = lido?._tag === "Success" ? lido.value : { previous: [], replaced: [] };
  return (
    <Sheet title={gt`Earlier versions`} onClose={props.onClose}>
      <SheetScrollView contentContainerStyle={FOLHA}>
        {lido === null || lido._tag === "Failure" ? (
          <Text className="text-foreground-muted">{lido === null ? gt`Loading…` : lido.error}</Text>
        ) : versoes.previous.length + versoes.replaced.length === 0 ? (
          <Text className="text-foreground-muted">{gt`Nothing here yet.`}</Text>
        ) : null}
        {versoes.replaced.length === 0 ? null : (
          <ListSection
            title={gt`Facts left out: ${{ count: versoes.replaced.length }}`}
            separated
            footer={[
              gt`Changed on two machines at once, where the one with more changes stayed, turned down by you, or gone from the linked folder's file.`,
              ...(versoes.replaced.some(({ secret }) => secret === true)
                ? [
                    gt`The covered ones look like a password. No agent sees them, and nothing is deleted until you say. Once you say one is not a password and bring it back, agents see that exact text.`,
                  ]
                : []),
            ].join(" ")}
          >
            {versoes.replaced.map((versao) => (
              <View key={versao.id}>
                {linha(versao, true)}
                {versao.secret === true ? (
                  <>
                    <View className="px-4 py-2">
                      <TextoTapado texto={versao.entries.join("\n")} />
                    </View>
                    <ListActionRow
                      label={gt`Not a password`}
                      disabled={!props.podeMudar}
                      onPress={() => marcarNormal(versao.id)}
                    />
                  </>
                ) : null}
                <ListActionRow
                  label={gt`Delete for good`}
                  disabled={!props.podeMudar}
                  onPress={() => apagar([versao])}
                />
              </View>
            ))}
            {versoes.replaced.length < 2 ? null : (
              <ListActionRow
                label={gt`Delete all`}
                disabled={!props.podeMudar}
                onPress={() => apagar(versoes.replaced)}
              />
            )}
          </ListSection>
        )}
        {versoes.previous.length === 0 ? null : (
          <ListSection title={gt`Before`} separated>
            {versoes.previous.map((versao) => (
              <View key={versao.id}>
                {linha(versao, false)}
                <ListActionRow
                  label={gt`Delete this version`}
                  disabled={!props.podeMudar}
                  onPress={() => apagarAnterior(versao.id)}
                />
              </View>
            ))}
          </ListSection>
        )}
      </SheetScrollView>
    </Sheet>
  );
}

function PastaLigada({
  environmentId,
  onMudada,
}: {
  readonly environmentId: EnvironmentId;
  readonly onMudada: () => void;
}) {
  const gt = useGT();
  const podeMudar = useAtomValue(memoryCommands.folderSet.permissionAtom(environmentId));
  const [folder, setFolder] = useState<JocaMemoryFolder | null>(null);
  const [aberta, setAberta] = useState(false);
  const [asDuas, setAsDuas] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the linked folder from the machine when the screen opens
  useEffect(() => {
    let atual = true;
    void lerPasta(environmentId).then((resultado) => {
      if (atual && resultado._tag === "Success") setFolder(resultado.value.folder);
    });
    return () => {
      atual = false;
    };
  }, [environmentId]);

  const estado =
    folder === null
      ? gt`Already keep notes for your agents in a folder? Link it and they read it too. The app works the same without it.`
      : folder.state === "missing"
        ? gt`The folder isn't there now. The memory goes on without it, and picks it up when it comes back.`
        : folder.state === "too-long"
          ? gt`What is in ${{ file: folder.file }} and what the app remembers don't fit together, so neither was changed. Shorten one of them and try again.`
          : folder.state === "empty"
            ? gt`The file ${{ file: folder.file }} is empty or gone. The memory is still in the app. Did you delete it?`
            : folder.state === "no-answer"
              ? gt`The folder isn't answering. Agents go on with what was last read from it.`
              : folder.state === "unreadable"
                ? gt`The file ${{ file: folder.file }} can't be read now, so the app writes nothing there. What is new stays in the app.`
                : folder.mode === "read"
                  ? gt`Agents read it. The app never changes anything in it.`
                  : gt`Agents read it. The app keeps a copy of the memory about you there, in ${{ file: folder.file }}, and touches nothing else.`;
  const [ocupado, setOcupado] = useState(false);
  const pedir = async (pedido: ReturnType<typeof lerPasta>) => {
    setOcupado(true);
    const resultado = await pedido;
    setOcupado(false);
    if (resultado._tag === "Success") setFolder(resultado.value.folder);
    else Dialog.alert(gt`Couldn't save the change`, resultado.error);
  };
  const decidir = async (acao: typeof reporVersao, id: string) => {
    setOcupado(true);
    const resultado = await acao({ environmentId, scope: { type: "global" } }, id);
    setOcupado(false);
    if (resultado._tag === "Failure") {
      return Dialog.alert(gt`Couldn't save the change`, resultado.error);
    }
    await pedir(lerPasta(environmentId));
    onMudada();
  };
  const { apart, gone = [] } = folder ?? {};
  return (
    <>
      <ListRow
        label={gt`Folder of yours`}
        description={folder === null ? estado : `${folder.path}\n${estado}`}
        disabled={!podeMudar}
        onPress={() => setAberta(true)}
      />
      {folder === null || folder.state === "ok" ? null : folder.state === "empty" ? (
        <>
          <ListActionRow
            label={gt`Write the memory there again`}
            loading={ocupado}
            disabled={!podeMudar}
            onPress={() => void pedir(resolverPasta(environmentId, "app"))}
          />
          <ListActionRow
            label={gt`Empty the memory too`}
            loading={ocupado}
            disabled={!podeMudar}
            onPress={() => void pedir(resolverPasta(environmentId, "file"))}
          />
        </>
      ) : (
        <ListActionRow
          label={gt`Try again`}
          loading={ocupado}
          onPress={() => void pedir(lerPasta(environmentId))}
        />
      )}
      {gone.length === 0 ? null : (
        <View className="gap-2 px-4 pb-4">
          <Text className="text-sm font-t3-medium text-foreground">
            {gt`No longer in the file: ${{ count: gone.length }}`}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {gt`Agents here no longer get them. They stay in this list until you choose.`}
          </Text>
          {gone.map(({ id, text }) => (
            <PorJuntar
              key={id}
              saiu
              texto={text}
              ocupado={ocupado || !podeMudar}
              onJuntar={() => void decidir(reporVersao, id)}
              onApagar={() => void decidir(largarPorJuntar, id)}
            />
          ))}
        </View>
      )}
      {apart === undefined ? null : (
        <ListRow label={gt`See both versions`} onPress={() => setAsDuas(true)} />
      )}
      {asDuas && apart !== undefined ? (
        <Sheet title={gt`The two versions`} onClose={() => setAsDuas(false)}>
          <SheetScrollView contentContainerStyle={FOLHA}>
            {[
              { titulo: gt`In the app`, texto: apart.app },
              { titulo: gt`In your file`, texto: apart.file },
            ].map(({ titulo, texto }) => (
              <View key={titulo} className="gap-2">
                <Text className="text-sm font-t3-medium text-foreground">{titulo}</Text>
                <Text className="text-sm text-foreground-muted">
                  {texto === "" ? gt`Nothing here yet.` : texto}
                </Text>
              </View>
            ))}
          </SheetScrollView>
        </Sheet>
      ) : null}
      {aberta ? (
        <FolhaDaPasta
          environmentId={environmentId}
          folder={folder}
          onClose={() => setAberta(false)}
          onMudada={(nova) => {
            setFolder(nova);
            setAberta(false);
          }}
        />
      ) : null}
    </>
  );
}

function FolhaDaPasta(props: {
  readonly environmentId: EnvironmentId;
  readonly folder: JocaMemoryFolder | null;
  readonly onClose: () => void;
  readonly onMudada: (folder: JocaMemoryFolder | null) => void;
}) {
  const gt = useGT();
  const [path, setPath] = useState(props.folder?.path ?? "");
  const [mode, setMode] = useState<JocaMemoryFolderMode>(props.folder?.mode ?? "read");
  const [ocupado, setOcupado] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const ligar = async (folder: { path: string; mode: JocaMemoryFolderMode } | null) => {
    setOcupado(true);
    const resultado = await ligarPasta(props.environmentId, { folder });
    setOcupado(false);
    if (resultado._tag === "Failure") setFalha(resultado.error);
    else props.onMudada(resultado.value.folder);
  };
  return (
    <Sheet
      title={gt`Link a folder`}
      onClose={props.onClose}
      dismissDisabled={ocupado}
      confirm={{
        label: gt`Link`,
        loading: ocupado,
        disabled: path.trim() === "",
        onPress: () => void ligar({ path: path.trim(), mode }),
      }}
    >
      <SheetScrollView
        automaticallyAdjustKeyboardInsets
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={FOLHA}
      >
        <ListSection
          title={gt`Folder`}
          problem={falha ?? undefined}
          footer={gt`Where it is on the computer. It stays yours; unlinking it later leaves it as it was.`}
        >
          <ListInputRow
            accessibilityLabel={gt`Folder`}
            value={path}
            onChangeText={setPath}
            keyboard="verbatim"
            disabled={ocupado}
          />
        </ListSection>
        <ListSection separated>
          <ListChoiceRow
            label={gt`Only read`}
            description={gt`Nothing in the folder is ever changed.`}
            selected={mode === "read"}
            onPress={() => setMode("read")}
          />
          <ListChoiceRow
            label={gt`Read and write`}
            description={gt`The app keeps one file of its own there with the memory about you. If you edit that file, the memory follows.`}
            selected={mode === "write"}
            onPress={() => setMode("write")}
          />
        </ListSection>
        {props.folder === null ? null : (
          <ListSection>
            <ListActionRow
              label={gt`Unlink this folder`}
              loading={ocupado}
              onPress={() => void ligar(null)}
            />
          </ListSection>
        )}
      </SheetScrollView>
    </Sheet>
  );
}
