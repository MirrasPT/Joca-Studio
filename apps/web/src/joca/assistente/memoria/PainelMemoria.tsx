import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  JocaMemoryEntry,
  JocaMemoryFile,
  JocaMemoryPending,
  JocaMemoryReview,
  JocaMemoryScope,
  JocaMemorySnapshot,
} from "@t3tools/contracts";
import { temSegredo } from "@t3tools/shared/jocaSegredos";
import { useRouter } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState, type ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { Button, InlineButton } from "../../../components/ui/button";
import { Checkbox } from "../../../components/ui/checkbox";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../../components/ui/select";
import { Spinner } from "../../../components/ui/spinner";
import { Textarea } from "../../../components/ui/textarea";
import { toastManager } from "../../../components/ui/toast";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../../hooks/useSettings";
import { ambienteDoJocaAtom } from "../casa";
import {
  alvoTitulo,
  motivoDaAmeaca,
  ocupacao,
  propostaDoPendente,
  rotuloDaRevisao,
} from "./logica";
import type { Resultado } from "../avisos/rpc";
import { HistoricoDaMemoria } from "../../memoria/HistoricoDaMemoria";
import { TextoTapado } from "../../memoria/TextoTapado";
import {
  type AlvoDaMemoria,
  aplicarNaMemoria,
  decidirPendente,
  largarPorJuntar,
  lerMemoria,
} from "./rpc";
import { textoDoEcra } from "~/joca/i18n/texto";

type Estado =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly snapshot: JocaMemorySnapshot; readonly lidoEm: number }
  | { readonly status: "error"; readonly message: string };

const INTERVALOS = [0, 5, 10, 20];

const lida = (resultado: Resultado<JocaMemorySnapshot>): Estado =>
  resultado._tag === "Success"
    ? { status: "ready", snapshot: resultado.value, lidoEm: Date.now() }
    : { status: "error", message: resultado.error };

/** With `alvo`, one memory; without it, what the app's first assistant sees: the person's and its own. */
export function PainelMemoria(props: {
  readonly alvo?: AlvoDaMemoria;
  readonly desligada?: boolean;
  readonly onMudada?: () => void;
}) {
  const gt = useGT();
  const { alvo, desligada = false } = props;
  const environmentId = alvo?.environmentId;
  // As text, so that a parent drawing again does not read it again.
  const ambito = alvo === undefined ? undefined : JSON.stringify(alvo.scope);
  const [estado, setEstado] = useState<Estado>({ status: "loading" });
  const [ocupado, setOcupado] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the memory from its machine when the panel opens and when the machine comes back
  useEffect(() => {
    if (desligada) return;
    let atual = true;
    void lerMemoria(
      environmentId === undefined || ambito === undefined
        ? undefined
        : { environmentId, scope: JSON.parse(ambito) as JocaMemoryScope },
    ).then((resultado) => {
      if (!atual) return;
      setEstado((anterior) =>
        resultado._tag === "Failure" && anterior.status === "ready" ? anterior : lida(resultado),
      );
    });
    return () => {
      atual = false;
    };
  }, [environmentId, ambito, desligada]);

  const agir = async (acao: () => Promise<Resultado<JocaMemorySnapshot>>): Promise<boolean> => {
    setOcupado(true);
    const resultado = await acao();
    if (resultado._tag === "Failure") {
      toastManager.add({
        type: "error",
        title: gt`Couldn't save the change`,
        description: textoDoEcra(resultado.error),
      });
      // A memória pode ter mudado entretanto (revisão, outro ecrã): mostra o que lá está agora.
      const lido = await lerMemoria(alvo);
      if (lido._tag === "Success") setEstado(lida(lido));
      setOcupado(false);
      return false;
    }
    setEstado(lida(resultado));
    setOcupado(false);
    props.onMudada?.();
    return true;
  };

  if (estado.status !== "ready" && desligada) {
    return (
      <p className="text-muted-foreground text-sm">
        {gt`It shows up here when the machine is on.`}
      </p>
    );
  }

  if (estado.status === "loading") {
    return (
      <div className="flex justify-center py-6">
        <Spinner size="md" />
      </div>
    );
  }
  if (estado.status === "error") {
    return (
      <div className="flex flex-col items-start gap-2 text-sm" role="alert">
        <p className="font-medium">{gt`Couldn't read the memory`}</p>
        <p className="text-muted-foreground whitespace-pre-wrap">{estado.message}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setEstado({ status: "loading" });
            void lerMemoria(alvo).then((resultado) => setEstado(lida(resultado)));
          }}
        >
          {gt`Try again`}
        </Button>
      </div>
    );
  }

  const { snapshot, lidoEm } = estado;
  const parado = ocupado || desligada;
  return (
    <div className="flex flex-col gap-6">
      {snapshot.files.map((file) => (
        <SeccaoFicheiro
          key={file.target}
          file={file}
          ocupado={parado}
          extra={
            alvo === undefined ? null : (
              <HistoricoDaMemoria
                alvo={alvo}
                // Versions never keep a written password or key, so going back does not take it out.
                agora={file.entries.filter(({ secret }) => secret !== true).map(({ text }) => text)}
                disabled={parado}
                onReposta={(novo) =>
                  setEstado({ status: "ready", snapshot: novo, lidoEm: Date.now() })
                }
              />
            )
          }
          onJuntar={(novo) =>
            agir(() =>
              aplicarNaMemoria(
                { target: file.target, operations: [{ action: "add", content: novo }] },
                alvo,
              ),
            )
          }
          onEditar={(texto, novo, guardar) =>
            agir(() =>
              aplicarNaMemoria(
                {
                  target: file.target,
                  operations: [{ action: "patch", oldText: texto, content: novo }],
                  ...(guardar === undefined ? {} : { keepVersions: guardar }),
                },
                alvo,
              ),
            )
          }
          onApagar={(texto, guardar) =>
            agir(() =>
              aplicarNaMemoria(
                {
                  target: file.target,
                  operations: [{ action: "remove", oldText: texto }],
                  ...(guardar === undefined ? {} : { keepVersions: guardar }),
                },
                alvo,
              ),
            )
          }
        />
      ))}
      {alvo === undefined || snapshot.toAnswer === undefined ? null : (
        <p className="text-warning-foreground text-xs">
          {gt`Left the memory and look like a password: ${{ count: snapshot.toAnswer }}. Open “Earlier versions” and say what each one is.`}
        </p>
      )}
      {snapshot.unreadable === undefined ? null : (
        <div role="alert" className="flex flex-col gap-1 text-sm text-destructive-foreground">
          <p>{gt`These files can't be read, so nothing is saved until they are put right or moved out of there:`}</p>
          {snapshot.unreadable.map((ficheiro) => (
            <p key={ficheiro} className="font-mono text-xs wrap-anywhere" data-joca-sem-traducao>
              {ficheiro}
            </p>
          ))}
        </div>
      )}
      {snapshot.tooLong === undefined ? null : (
        <div className="flex flex-col gap-1 text-muted-foreground text-xs">
          <p>{gt`Too long for this memory, so they stayed on the machine they came from: ${{ count: snapshot.tooLong.length }}`}</p>
          <ul className="flex list-disc flex-col gap-1 pl-4">
            {snapshot.tooLong.map((inicio) => (
              <li key={inicio} className="wrap-anywhere" data-joca-sem-traducao>
                {inicio}…
              </li>
            ))}
          </ul>
        </div>
      )}
      {snapshot.staysHere === true ? (
        <p className="text-muted-foreground text-xs">
          {gt`This project's memory stays only on this machine: the others can't tell it is the same project.`}
        </p>
      ) : null}
      {alvo === undefined || (snapshot.left ?? []).length === 0 ? null : (
        <section className="flex flex-col gap-2">
          <h3 className="font-medium text-sm">
            {gt`${{ count: snapshot.left?.length ?? 0 }} not in the memory yet`}
          </h3>
          <p className="text-muted-foreground text-xs">
            {gt`They came from your other machines and there was no room. Make room above and add them, or delete them.`}
          </p>
          <ul className="flex flex-col gap-2">
            {snapshot.left?.map(({ id, text }) => (
              <li
                key={id}
                className="flex items-start gap-2 rounded-md border border-border p-2 text-sm"
              >
                <p
                  data-joca-sem-traducao
                  className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere"
                >
                  {temSegredo(text) ? <TextoTapado texto={text} /> : text}
                </p>
                <div className="flex shrink-0 gap-0.5">
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={parado}
                    onClick={() =>
                      void agir(() =>
                        aplicarNaMemoria(
                          { target: "owner", operations: [{ action: "add", content: text }] },
                          alvo,
                        ),
                      )
                    }
                  >
                    {gt({ context: "verb, adds a memory entry" })`Add`}
                  </Button>
                  <Button
                    variant="ghost"
                    size="xs"
                    disabled={parado}
                    onClick={() => void agir(() => largarPorJuntar(alvo, id))}
                  >
                    {gt`Delete`}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      {snapshot.pending.length === 0 ? null : (
        <section className="flex flex-col gap-2">
          <h3 className="font-medium text-sm">{gt`Waiting for your approval`}</h3>
          <ul className="flex flex-col gap-2">
            {snapshot.pending.map((pending) => (
              <Pendente
                key={pending.id}
                pending={pending}
                ocupado={parado}
                onDecidir={(approve) =>
                  void agir(() => decidirPendente({ id: pending.id, approve }, alvo))
                }
              />
            ))}
          </ul>
          {snapshot.dropped === undefined ? null : (
            <p className="text-muted-foreground text-xs">
              {gt`Oldest changes that left to make room, without your yes: ${{ count: snapshot.dropped }}`}
            </p>
          )}
        </section>
      )}
      {alvo === undefined ? <RevisaoAutomatica review={snapshot.review} lidoEm={lidoEm} /> : null}
    </div>
  );
}

function SeccaoFicheiro(props: {
  readonly file: JocaMemoryFile;
  readonly ocupado: boolean;
  readonly extra: ReactNode;
  readonly onJuntar: (texto: string) => Promise<boolean>;
  /** `guardar`: whether one that looks like a password stays in the versions; only when asked. */
  readonly onEditar: (texto: string, novo: string, guardar?: boolean) => Promise<boolean>;
  readonly onApagar: (texto: string, guardar?: boolean) => Promise<boolean>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [editar, setEditar] = useState<{
    readonly texto: string;
    readonly rascunho: string;
  } | null>(null);
  /** What is about to leave: deleted, or changed when it has a `novo`. */
  const [sai, setSai] = useState<{
    readonly entry: JocaMemoryEntry;
    readonly novo?: string;
  } | null>(null);
  const [guardar, setGuardar] = useState(false);
  const perguntar = (entry: JocaMemoryEntry, novo?: string) => {
    setGuardar(false);
    setSai({ entry, ...(novo === undefined ? {} : { novo }) });
  };
  const mudar = async (texto: string, novo: string, manter?: boolean) => {
    if (await props.onEditar(texto, novo, manter)) setEditar(null);
  };
  const [nova, setNova] = useState<string | null>(null);
  const titulo = alvoTitulo(props.file, messages);
  const uso = ocupacao(props.file.used, props.file.limit, messages);

  return (
    <section className="flex flex-col gap-2" aria-label={titulo}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="font-medium text-sm">{titulo}</h3>
        <span className="text-muted-foreground text-xs tabular-nums">{uso.label}</span>
      </div>
      <div
        className="h-1.5 w-full overflow-hidden rounded-full bg-muted"
        role="meter"
        aria-label={titulo}
        aria-valuemin={0}
        aria-valuemax={props.file.limit}
        aria-valuenow={props.file.used}
        aria-valuetext={uso.label}
      >
        <div
          className={`h-full rounded-full ${uso.percent >= 90 ? "bg-warning" : "bg-primary"}`}
          style={{ width: `${Math.min(uso.percent, 100)}%` }}
        />
      </div>
      {props.file.entries.length === 0 ? (
        <p className="py-2 text-muted-foreground text-sm">{gt`Nothing here yet.`}</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {props.file.entries.map((entry) => (
            <li
              key={entry.text}
              className="flex flex-col gap-2 rounded-md border border-border p-2 text-sm"
            >
              {editar?.texto === entry.text ? (
                <>
                  <Textarea
                    size="sm"
                    aria-label={gt`Edit`}
                    value={editar.rascunho}
                    onChange={(event) => {
                      const rascunho = event.target.value;
                      setEditar((anterior) => (anterior ? { ...anterior, rascunho } : anterior));
                    }}
                    autoFocus
                  />
                  <div className="flex justify-end gap-2">
                    <Button variant="outline" size="xs" onClick={() => setEditar(null)}>
                      {gt`Cancel`}
                    </Button>
                    <Button
                      size="xs"
                      disabled={
                        props.ocupado ||
                        editar.rascunho.trim() === "" ||
                        editar.rascunho.trim() === entry.text
                      }
                      onClick={() => {
                        const novo = editar.rascunho.trim();
                        if (entry.secret === true) perguntar(entry, novo);
                        else void mudar(entry.text, novo);
                      }}
                    >
                      {gt`Save`}
                    </Button>
                  </div>
                </>
              ) : (
                <div className="flex items-start gap-2">
                  <p
                    data-joca-sem-traducao
                    className="min-w-0 flex-1 whitespace-pre-wrap wrap-anywhere"
                  >
                    {entry.secret === true || entry.blocked === "secret" ? (
                      <TextoTapado texto={entry.text} />
                    ) : (
                      entry.text
                    )}
                  </p>
                  <div className="flex shrink-0 gap-0.5">
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={props.ocupado}
                      onClick={() => setEditar({ texto: entry.text, rascunho: entry.text })}
                    >
                      {gt`Edit`}
                    </Button>
                    <Button
                      variant="ghost"
                      size="xs"
                      disabled={props.ocupado}
                      onClick={() => perguntar(entry)}
                    >
                      {gt`Delete`}
                    </Button>
                  </div>
                </div>
              )}
              {entry.blocked === null ? null : (
                <div className="flex flex-col gap-1 rounded-sm bg-warning/8 px-2 py-1 text-warning-foreground text-xs">
                  <p>
                    {gt`Blocked: the assistant doesn't see this entry because ${{ reason: motivoDaAmeaca(entry.blocked, messages) }}.`}
                    {entry.blocked === "secret" ? <IrAoCofre /> : null}
                  </p>
                  <p>
                    {props.file.inFolder
                      ? gt`It stays in the linked folder's file and on your other machines until you delete it.`
                      : gt`It stays on your other machines until you delete it.`}{" "}
                    <InlineButton disabled={props.ocupado} onClick={() => perguntar(entry)}>
                      {gt`Delete`}
                    </InlineButton>
                  </p>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {nova === null ? (
        <div className="flex gap-1">
          <Button variant="outline" size="xs" disabled={props.ocupado} onClick={() => setNova("")}>
            {gt`Add something`}
          </Button>
          {props.extra}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Textarea
            size="sm"
            aria-label={gt`What to remember`}
            value={nova}
            onChange={(event) => setNova(event.target.value)}
            autoFocus
          />
          <div className="flex justify-end gap-2">
            <Button variant="outline" size="xs" onClick={() => setNova(null)}>
              {gt`Cancel`}
            </Button>
            <Button
              size="xs"
              disabled={props.ocupado || nova.trim() === ""}
              onClick={() => void props.onJuntar(nova.trim()).then((ok) => ok && setNova(null))}
            >
              {gt`Save`}
            </Button>
          </div>
        </div>
      )}
      <AlertDialog open={sai !== null} onOpenChange={(open) => !open && setSai(null)}>
        <AlertDialogPopup>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {sai?.novo === undefined ? gt`Delete this entry?` : gt`Change this entry?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {sai?.entry.secret === true
                ? gt`What was there looks like a password, so it also leaves the earlier versions, the changes waiting and your other machines. This can't be undone.`
                : gt`It is forgotten from the next conversation on.`}
            </AlertDialogDescription>
            {sai?.entry.secret === true ? (
              <label className="flex items-start gap-2 text-left text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={guardar}
                  onCheckedChange={(marcado) => setGuardar(marcado)}
                />
                {gt`It is no password: keep it in the earlier versions`}
              </label>
            ) : null}
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogClose render={<Button variant="outline" disabled={props.ocupado} />}>
              {gt`Cancel`}
            </AlertDialogClose>
            <Button
              variant="destructive"
              disabled={props.ocupado}
              onClick={() => {
                if (sai === null) return;
                const { entry, novo } = sai;
                const escolha = entry.secret === true ? guardar : undefined;
                const feito =
                  novo === undefined
                    ? props.onApagar(entry.text, escolha)
                    : mudar(entry.text, novo, escolha);
                void feito.then(() => setSai(null));
              }}
            >
              {sai?.novo === undefined ? gt`Delete` : gt`Change`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogPopup>
      </AlertDialog>
    </section>
  );
}

function IrAoCofre() {
  const gt = useGT();
  const router = useRouter();
  return (
    <>
      {" "}
      {gt`Keep it in the vault instead, and delete it here.`}{" "}
      <InlineButton onClick={() => router.history.push("/settings/passwords")}>
        {gt`Open the vault`}
      </InlineButton>
    </>
  );
}

function Pendente(props: {
  readonly pending: JocaMemoryPending;
  readonly ocupado: boolean;
  readonly onDecidir: (approve: boolean) => void;
}) {
  const gt = useGT();
  const proposta = propostaDoPendente(props.pending);
  return (
    <li className="flex flex-col gap-2 rounded-md border border-border p-2 text-sm">
      <p className="font-medium">
        {props.pending.entry === ""
          ? gt`The assistant wants to save this`
          : props.pending.action === "remove"
            ? gt`The assistant wants to delete this entry`
            : gt`The assistant wants to change this entry`}
      </p>
      {props.pending.entry === "" ? null : (
        <p
          data-joca-sem-traducao
          className="whitespace-pre-wrap wrap-anywhere text-muted-foreground line-through"
        >
          {temSegredo(props.pending.entry) ? (
            <TextoTapado texto={props.pending.entry} />
          ) : (
            props.pending.entry
          )}
        </p>
      )}
      {proposta === null ? null : (
        <p data-joca-sem-traducao className="whitespace-pre-wrap wrap-anywhere">
          {temSegredo(proposta) ? <TextoTapado texto={proposta} /> : proposta}
        </p>
      )}
      <p className="text-muted-foreground text-xs wrap-anywhere">
        {gt`Because you said: “${{ evidence: props.pending.evidence }}”`}
      </p>
      <div className="flex justify-end gap-2">
        <Button
          variant="outline"
          size="xs"
          disabled={props.ocupado}
          onClick={() => props.onDecidir(false)}
        >
          {gt`Reject`}
        </Button>
        <Button size="xs" disabled={props.ocupado} onClick={() => props.onDecidir(true)}>
          {gt`Approve`}
        </Button>
      </div>
    </li>
  );
}

function RevisaoAutomatica(props: {
  readonly review: JocaMemoryReview | null;
  readonly lidoEm: number;
}) {
  const gt = useGT();
  const messages = useMessages();
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  const linha = rotuloDaRevisao(props.review, props.lidoEm, messages);
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium text-sm">{gt`Automatic review`}</h3>
      <p className="text-muted-foreground text-xs">
        {gt`Every few of your messages, a quick model looks for facts worth keeping. It only adds; changes wait here for you.`}
      </p>
      {environmentId === null ? null : <IntervaloDaRevisao environmentId={environmentId} />}
      {linha === null ? null : (
        <p
          className={`text-xs ${props.review?.outcome === "failed" ? "text-destructive-foreground" : "text-muted-foreground"}`}
        >
          {linha}
        </p>
      )}
    </section>
  );
}

export function IntervaloDaRevisao(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const every = useEnvironmentSettings(props.environmentId, (s) => s.jocaMemoryReviewEvery);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const rotulo = (n: number) => (n === 0 ? gt`Off` : gt`Every ${{ count: n }} messages`);
  const opcoes = INTERVALOS.includes(every)
    ? INTERVALOS
    : [...INTERVALOS, every].sort((a, b) => a - b);
  return (
    <Select
      value={String(every)}
      onValueChange={(value) => {
        const n = Number(value);
        if (n !== every) updateSettings({ jocaMemoryReviewEvery: n });
      }}
    >
      <SelectTrigger size="sm" className="w-full sm:w-52" aria-label={gt`Automatic review`}>
        <SelectValue>{rotulo(every)}</SelectValue>
      </SelectTrigger>
      <SelectPopup align="start" alignItemWithTrigger={false}>
        {opcoes.map((n) => (
          <SelectItem key={n} hideIndicator value={String(n)}>
            {rotulo(n)}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}
