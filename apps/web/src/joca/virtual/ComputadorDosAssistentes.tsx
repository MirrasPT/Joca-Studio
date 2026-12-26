// Joca Studio — Settings › Machines: the computer the assistants have on one machine, their screens
// side by side and the folders they see.
import { useAtomValue } from "@effect/atom-react";
import {
  type JocaScreenEntry,
  jocaScreenEntries,
  jocaSize,
} from "@t3tools/client-runtime/state/joca-virtual";
import type {
  EnvironmentId,
  JocaAssistant,
  JocaVirtualMissing,
  JocaVirtualStatus,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { XIcon } from "lucide-react";
import { type FormEvent, useState } from "react";

import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { Switch } from "../../components/ui/switch";
import { writeTextToClipboard } from "../../hooks/useCopyToClipboard";
import { useEnvironments, usePrimaryEnvironmentId } from "../../state/environments";
import { useEnvironmentQuery } from "../../state/query";
import { avisarSeFalhou, correrEm, type Resultado } from "../assistente/avisos/rpc";
import { useListaDosAssistentes } from "../assistentes/dados";
import { ImagemDoAssistente } from "../assistentes/ImagemDoAssistente";
import { PRAZO_DO_ECRA_MS, virtualAtoms, virtualComandos } from "./dados";
import { EcraAberto } from "./EcraAberto";

const TITULO = "assistants-computer";

export function ComputadorDosAssistentes() {
  const gt = useGT();
  const { environments } = useEnvironments();
  const principal = usePrimaryEnvironmentId();
  const [escolhida, setEscolhida] = useState<EnvironmentId | null>(null);
  const ligadas = environments.filter((ambiente) => ambiente.connection.phase === "connected");
  const maquina =
    ligadas.find((ambiente) => ambiente.environmentId === (escolhida ?? principal)) ?? ligadas[0];

  if (!maquina) {
    return (
      <SettingsSection id={TITULO} title={gt`Assistants' computer`}>
        <SettingsRow
          title={gt`No machine is connected`}
          description={gt`Connect one to see its computer.`}
        />
      </SettingsSection>
    );
  }
  const seletor =
    ligadas.length > 1 ? (
      <Select
        value={maquina.label}
        onValueChange={(label) => {
          const outra = ligadas.find((ambiente) => ambiente.label === label);
          if (outra) setEscolhida(outra.environmentId);
        }}
      >
        <SelectTrigger size="sm" className="w-48" aria-label={gt`Machine`}>
          <SelectValue>{maquina.label}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="end" alignItemWithTrigger={false}>
          {ligadas.map((ambiente) => (
            <SelectItem key={ambiente.environmentId} value={ambiente.label}>
              {ambiente.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    ) : undefined;
  return (
    <DaMaquina
      key={maquina.environmentId}
      environmentId={maquina.environmentId}
      esteComputador={maquina.environmentId === principal}
      seletor={seletor}
    />
  );
}

type Mandar = (
  titulo: string,
  pedido: () => Promise<Resultado<JocaVirtualStatus>>,
) => Promise<boolean>;

function DaMaquina(props: {
  readonly environmentId: EnvironmentId;
  readonly esteComputador: boolean;
  readonly seletor: React.ReactNode;
}) {
  const gt = useGT();
  const m = useMessages();
  const { environmentId } = props;
  const estado = useEnvironmentQuery(virtualAtoms.status({ environmentId, input: {} }), m);
  const podeMontar = useAtomValue(virtualComandos.computer.permissionAtom(environmentId));
  const podeOperar = useAtomValue(virtualComandos.session.permissionAtom(environmentId));
  const [ocupado, setOcupado] = useState(false);
  const status = estado.data;

  const mandar: Mandar = async (titulo, pedido) => {
    setOcupado(true);
    const resultado = await pedido();
    setOcupado(false);
    estado.refresh();
    return avisarSeFalhou(titulo, resultado);
  };

  return (
    <div className="space-y-6">
      <SettingsSection
        id={TITULO}
        title={gt`Assistants' computer`}
        description={gt`A separate computer inside this machine. Each assistant has its own screen and browser there, and sees only the folders you share.`}
        headerAction={props.seletor}
      >
        {status ? (
          <Estado
            environmentId={environmentId}
            status={status}
            pode={podeMontar}
            ocupado={ocupado}
            mandar={mandar}
          />
        ) : (
          <SettingsRow
            title={estado.error ? gt`Couldn't read the computer` : gt`Reading…`}
            description={estado.error ?? undefined}
            control={estado.error ? undefined : <Spinner />}
          />
        )}
      </SettingsSection>
      <Ecras
        environmentId={environmentId}
        status={status}
        podeOperar={podeOperar}
        ocupado={ocupado}
        mandar={mandar}
      />
      {status && (status.state === "stopped" || status.state === "running") ? (
        <Pastas
          environmentId={environmentId}
          status={status}
          esteComputador={props.esteComputador}
          pode={podeMontar}
          ocupado={ocupado}
          mandar={mandar}
        />
      ) : null}
    </div>
  );
}

function Estado(props: {
  readonly environmentId: EnvironmentId;
  readonly status: JocaVirtualStatus;
  readonly pode: boolean;
  readonly ocupado: boolean;
  readonly mandar: Mandar;
}) {
  const gt = useGT();
  const { status, environmentId } = props;
  const [aRemover, setARemover] = useState(false);
  const travado = !props.pode || props.ocupado;
  const pedir = (action: "setup" | "start" | "stop" | "remove", titulo: string) =>
    props.mandar(titulo, () =>
      correrEm(environmentId, virtualComandos.computer, { action }, PRAZO_DO_ECRA_MS),
    );

  if (status.state === "unavailable") return <Falta falta={status.missing} />;

  if (status.state === "installing") {
    const percent = status.progress?.percent ?? null;
    return (
      <SettingsRow
        title={gt`Setting up…`}
        description={
          status.progress?.step === "packages"
            ? gt`Adding the browser.`
            : gt`Downloading the base system.`
        }
        control={
          percent === null ? (
            <Spinner />
          ) : (
            <span className="text-muted-foreground text-sm tabular-nums">{percent}%</span>
          )
        }
      >
        <div
          role="progressbar"
          aria-label={gt`Setting up…`}
          aria-valuenow={percent ?? undefined}
          aria-valuemin={0}
          aria-valuemax={100}
          className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted"
        >
          <div className="h-full bg-primary" style={{ width: `${percent ?? 0}%` }} />
        </div>
      </SettingsRow>
    );
  }

  if (status.state === "absent") {
    return (
      <SettingsRow
        title={status.error ? gt`The setup failed` : gt`Not set up`}
        description={
          <>
            {status.error ? <span className="block text-destructive">{status.error}</span> : null}
            {gt`Downloads about ${{ download: jocaSize(status.downloadBytes) }} and takes about ${{ disk: jocaSize(status.installedBytes) }} on disk.`}
          </>
        }
        control={
          <Button
            size="sm"
            disabled={travado}
            onClick={() => void pedir("setup", gt`Couldn't set up the computer`)}
          >
            {status.error ? gt`Try again` : gt`Set up`}
          </Button>
        }
      />
    );
  }

  const ligado = status.state === "running";
  const disco = status.diskBytes === null ? null : jocaSize(status.diskBytes);
  const memoria = status.memoryBytes === null ? null : jocaSize(status.memoryBytes);
  return (
    <>
      <SettingsRow
        title={ligado ? gt`Computer on` : gt`Computer off`}
        description={
          <>
            {status.error ? <span className="block text-destructive">{status.error}</span> : null}
            <span className="block">
              {ligado
                ? gt`It turns itself off after 15 minutes without use.`
                : gt`It turns on by itself when a screen is opened.`}
            </span>
            {memoria ? (
              <span className="block">{gt`Memory in use: ${{ size: memoria }}`}</span>
            ) : null}
            {disco ? <span className="block">{gt`On disk: ${{ size: disco }}`}</span> : null}
          </>
        }
        control={
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={travado}
              onClick={() =>
                void (ligado
                  ? pedir("stop", gt`Couldn't turn the computer off`)
                  : pedir("start", gt`Couldn't turn the computer on`))
              }
            >
              {ligado ? gt`Turn off` : gt`Switch on`}
            </Button>
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={travado}
              onClick={() => setARemover(true)}
            >
              {gt`Remove`}
            </Button>
          </>
        }
      />
      <AlertDialog open={aRemover} onOpenChange={setARemover}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>{gt`Remove the assistants' computer?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {gt`Everything inside is erased, including every site the assistants are signed in to. The folders you share stay as they are.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="ghost" />}>{gt`Cancel`}</AlertDialogClose>
            <AlertDialogClose
              render={<Button variant="destructive" />}
              onClick={() => void pedir("remove", gt`Couldn't remove the computer`)}
            >
              {gt`Remove`}
            </AlertDialogClose>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </>
  );
}

/** What this machine lacks, in plain words, and who can install it. The app never installs it. */
function Falta({ falta }: { readonly falta: JocaVirtualMissing | null }) {
  const gt = useGT();
  const [copiado, setCopiado] = useState(false);
  const oQue = {
    wsl: gt`It needs WSL, the part of Windows that runs Linux.`,
    bubblewrap: gt`It needs bubblewrap, a small Linux program that keeps each screen apart.`,
    userNamespaces: gt`This Linux blocks what keeps each screen apart.`,
    lima: gt`It needs Lima, a program that runs Linux on a Mac.`,
    platform: gt`This kind of machine cannot run it.`,
  }[falta?.what ?? "platform"];
  const comando = falta?.command ?? null;
  const quem =
    !falta || falta.what === "platform"
      ? null
      : falta.needsAdmin
        ? gt`Whoever administers this machine has to install or allow it. Joca Studio never does it on its own.`
        : gt`Run the command in a terminal of that machine. Joca Studio never installs it on its own.`;
  return (
    <>
      <SettingsRow
        title={gt`This machine is missing something`}
        description={
          <>
            <span className="block">{oQue}</span>
            {quem ? <span className="block">{quem}</span> : null}
          </>
        }
      />
      {comando ? (
        <SettingsRow
          title={gt`Command`}
          description={<code className="break-all font-mono">{comando}</code>}
          control={
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void writeTextToClipboard(comando).then(
                  () => setCopiado(true),
                  () => setCopiado(false),
                )
              }
            >
              {copiado ? gt`Copied` : gt`Copy`}
            </Button>
          }
        />
      ) : null}
    </>
  );
}

function Ecras(props: {
  readonly environmentId: EnvironmentId;
  readonly status: JocaVirtualStatus | null;
  readonly podeOperar: boolean;
  readonly ocupado: boolean;
  readonly mandar: Mandar;
}) {
  const gt = useGT();
  const { environmentId, status, mandar } = props;
  const [aberto, setAberto] = useState<string | null>(null);
  const assistentes = useListaDosAssistentes()
    .assistentes.filter((item) => item.environmentId === environmentId)
    .map((item) => item.assistente);
  const montado = status?.state === "stopped" || status?.state === "running";
  const entradas = status && montado ? jocaScreenEntries(status, assistentes) : [];
  const nomeDe = (entrada: JocaScreenEntry) =>
    entrada.assistant?.name ?? gt`Assistant from another machine`;

  const sessao = (
    entrada: JocaScreenEntry,
    action: "open" | "take" | "release" | "close",
    titulo: string,
  ) =>
    mandar(titulo, () =>
      correrEm(
        environmentId,
        virtualComandos.session,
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
    <SettingsSection
      id={`${TITULO}-screens`}
      title={gt`Screens`}
      description={gt`Each assistant has its own screen, mouse and keyboard. Open one to watch, or take control to sign in for it.`}
      variant="plain"
    >
      {!montado ? (
        <p className="px-3 text-muted-foreground text-sm sm:px-4">{gt`Set up the computer to give each assistant a screen.`}</p>
      ) : entradas.length === 0 ? (
        <p className="px-3 text-muted-foreground text-sm sm:px-4">{gt`This machine has no assistants yet.`}</p>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {entradas.map((entrada) => (
            <li key={entrada.screenId} className="overflow-hidden rounded-lg border bg-card">
              <button
                type="button"
                className="flex aspect-[16/10] w-full items-center justify-center bg-muted text-muted-foreground text-sm disabled:cursor-default"
                aria-label={gt`Open the screen of ${{ name: nomeDe(entrada) }}`}
                disabled={!props.podeOperar || props.ocupado}
                onClick={() => void abrir(entrada)}
              >
                {entrada.open ? (
                  <Miniatura environmentId={environmentId} entrada={entrada} />
                ) : (
                  gt`Screen closed`
                )}
              </button>
              <div className="flex min-h-11 items-center gap-2 px-2 py-1.5">
                {entrada.assistant ? (
                  <ImagemDoAssistente
                    environmentId={environmentId}
                    assistente={entrada.assistant}
                  />
                ) : null}
                <span className="min-w-0 flex-1 truncate text-sm">{nomeDe(entrada)}</span>
                {entrada.inControl ? (
                  <>
                    <Badge variant="info">{gt`You have it`}</Badge>
                    <Button
                      size="xs"
                      disabled={!props.podeOperar || props.ocupado}
                      onClick={() =>
                        void sessao(entrada, "release", gt`Couldn't give the screen back`)
                      }
                    >
                      {gt`Give back`}
                    </Button>
                  </>
                ) : entrada.open ? (
                  <Button
                    size="xs"
                    variant="ghost"
                    disabled={!props.podeOperar || props.ocupado}
                    onClick={() => void sessao(entrada, "close", gt`Couldn't close the screen`)}
                  >
                    {gt`Close screen`}
                  </Button>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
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
    </SettingsSection>
  );
}

function Miniatura(props: {
  readonly environmentId: EnvironmentId;
  readonly entrada: JocaScreenEntry;
}) {
  const m = useMessages();
  const imagem = useEnvironmentQuery(
    virtualAtoms.screen({
      environmentId: props.environmentId,
      input: { assistantId: props.entrada.screenId as JocaAssistant["id"] },
    }),
    m,
  );
  return imagem.data ? (
    <img
      src={`data:image/jpeg;base64,${imagem.data.jpeg}`}
      alt=""
      className="size-full object-contain"
    />
  ) : (
    <Spinner />
  );
}

function Pastas(props: {
  readonly environmentId: EnvironmentId;
  readonly status: JocaVirtualStatus;
  readonly esteComputador: boolean;
  readonly pode: boolean;
  readonly ocupado: boolean;
  readonly mandar: Mandar;
}) {
  const gt = useGT();
  const [nova, setNova] = useState("");
  const atuais = props.status.shares.map(({ path, writable }) => ({ path, writable }));
  const travado = !props.pode || props.ocupado;
  const escolher = props.esteComputador ? window.desktopBridge?.pickFolder : undefined;

  const gravar = (shares: ReadonlyArray<{ path: string; writable: boolean }>) =>
    props.mandar(gt`Couldn't change the shared folders`, () =>
      correrEm(props.environmentId, virtualComandos.shares, { shares }, PRAZO_DO_ECRA_MS),
    );
  // Read only until the person says otherwise.
  const juntar = async (path: string) => {
    if (atuais.some((share) => share.path === path)) return;
    if (await gravar([...atuais, { path, writable: false }])) setNova("");
  };
  const submeter = (event: FormEvent) => {
    event.preventDefault();
    if (nova.trim()) void juntar(nova.trim());
  };

  return (
    <SettingsSection
      id={`${TITULO}-folders`}
      title={gt`Folders the assistants see`}
      description={gt`Only these, inside Shared. Changing the list closes the open screens.`}
    >
      {props.status.shares.map((share) => (
        <SettingsRow
          key={share.path}
          title={<span data-joca-sem-traducao>{share.name}</span>}
          description={
            <span data-joca-sem-traducao className="break-all">
              {share.path}
            </span>
          }
          control={
            <>
              <span className="text-muted-foreground text-xs">{gt`Can change files`}</span>
              <Switch
                checked={share.writable}
                disabled={travado}
                aria-label={gt`Can change files in ${{ name: share.name }}`}
                onCheckedChange={(writable) =>
                  void gravar(
                    atuais.map((outra) =>
                      outra.path === share.path ? { ...outra, writable } : outra,
                    ),
                  )
                }
              />
              <Button
                size="icon-sm"
                variant="ghost"
                disabled={travado}
                aria-label={gt`Stop sharing ${{ name: share.name }}`}
                onClick={() => void gravar(atuais.filter((outra) => outra.path !== share.path))}
              >
                <XIcon />
              </Button>
            </>
          }
        />
      ))}
      <SettingsRow
        title={gt`Share a folder`}
        description={
          props.status.shares.length === 0
            ? gt`Nothing is shared: the assistants only see their own files.`
            : undefined
        }
        control={
          escolher ? (
            <Button
              size="sm"
              variant="outline"
              disabled={travado}
              onClick={() =>
                void escolher().then(
                  (path) => (path === null ? undefined : juntar(path)),
                  () => undefined,
                )
              }
            >
              {gt`Choose folder…`}
            </Button>
          ) : (
            <form className="flex gap-2" onSubmit={submeter}>
              <Input
                value={nova}
                onChange={(event) => setNova(event.target.value)}
                aria-label={gt`Folder path on that machine`}
                placeholder={gt`Folder path`}
                disabled={travado}
              />
              <Button type="submit" size="sm" variant="outline" disabled={travado || !nova.trim()}>
                {gt`Share`}
              </Button>
            </form>
          )
        }
      />
    </SettingsSection>
  );
}
