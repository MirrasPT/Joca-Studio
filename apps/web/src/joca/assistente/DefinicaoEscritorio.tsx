import { useAtomValue } from "@effect/atom-react";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type JocaOfficeFile,
  type JocaOfficeSnapshot,
} from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useId, useState } from "react";

import { Button } from "../../components/ui/button";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { toastManager } from "../../components/ui/toast";
import { useServerConfigs } from "../../state/entities";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { useEnvironmentScope } from "../../state/session";
import { shellEnvironment } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { escrever, lerEdicao } from "../assistentes/edicao";
import { useEdicao } from "../assistentes/useEdicao";
import type { Resultado } from "./avisos/rpc";
import { type AlvoDoAssistente, gravarEscritorio, lerEscritorio } from "./rpcEscritorio";

type Estado =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly snapshot: JocaOfficeSnapshot }
  | { readonly status: "error"; readonly message: string };

const lido = (resultado: Resultado<JocaOfficeSnapshot>): Estado =>
  resultado._tag === "Success"
    ? { status: "ready", snapshot: resultado.value }
    : { status: "error", message: resultado.error };

/** `desligada`: what was read and what is being written stay on screen; only saving waits. */
export function PainelEscritorio(props: {
  readonly environmentId: EnvironmentId;
  readonly assistantId?: AlvoDoAssistente["assistantId"];
  readonly desligada?: boolean;
}) {
  const gt = useGT();
  const { environmentId, assistantId, desligada = false } = props;
  const alvo = assistantId === undefined ? undefined : { environmentId, assistantId };
  const [estado, setEstado] = useState<Estado>({ status: "loading" });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the assistant's files from its machine when the panel opens and when the machine comes back
  useEffect(() => {
    if (desligada) return;
    let atual = true;
    void lerEscritorio(assistantId === undefined ? undefined : { environmentId, assistantId }).then(
      (resultado) => {
        if (!atual) return;
        setEstado((anterior) =>
          resultado._tag === "Failure" && anterior.status === "ready" ? anterior : lido(resultado),
        );
      },
    );
    return () => {
      atual = false;
    };
  }, [environmentId, assistantId, desligada]);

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
        <p className="font-medium">{gt`Couldn't read the instructions`}</p>
        <p className="text-muted-foreground whitespace-pre-wrap">{estado.message}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setEstado({ status: "loading" });
            void lerEscritorio(alvo).then((resultado) => setEstado(lido(resultado)));
          }}
        >
          {gt`Try again`}
        </Button>
      </div>
    );
  }

  const { snapshot } = estado;
  return (
    <div className="flex flex-col gap-6">
      {snapshot.files.map((file) => (
        <Editor
          key={file.name}
          file={file}
          alvo={alvo}
          desligada={desligada}
          maxLength={snapshot.maxLength}
          onLido={(novo) => setEstado({ status: "ready", snapshot: novo })}
        />
      ))}
      <Pasta environmentId={environmentId} folder={snapshot.folder} />
    </div>
  );
}

function Pasta(props: { readonly environmentId: EnvironmentId; readonly folder: string }) {
  const gt = useGT();
  const { environmentId } = props;
  const localId = useAtomValue(localEnvironmentIdAtom);
  const configs = useServerConfigs();
  const podeOperar = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const abrir = useAtomCommand(shellEnvironment.openInEditor);
  // Only this computer's file manager: a folder on another machine would open over there.
  const podeAbrir =
    environmentId === localId &&
    podeOperar &&
    configs.get(environmentId)?.availableEditors.includes("file-manager") === true;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <span className="text-muted-foreground text-xs">{gt`Assistant's folder`}</span>
        <code className="text-xs break-all select-all">{props.folder}</code>
      </div>
      {podeAbrir ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() =>
            void abrir({
              environmentId,
              input: { cwd: props.folder, editor: "file-manager" },
            })
          }
        >
          {gt`Open folder`}
        </Button>
      ) : null}
    </div>
  );
}

function Editor(props: {
  readonly file: JocaOfficeFile;
  readonly alvo: AlvoDoAssistente | undefined;
  readonly desligada: boolean;
  readonly maxLength: number;
  readonly onLido: (snapshot: JocaOfficeSnapshot) => void;
}) {
  const gt = useGT();
  const id = useId();
  const { file } = props;
  const { alvo } = props;
  const [edicao, setEdicao] = useEdicao(
    `${alvo?.environmentId ?? ""}:${alvo?.assistantId ?? ""}:${file.name}`,
  );
  const [aGuardar, setAGuardar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  const { valor, mudou, conflito } = lerEdicao(edicao, file.content);
  const titulo = file.name === "INSTRUCOES.md" ? gt`Instructions` : gt`Your preferences`;

  const descartar = () => {
    setEdicao(() => null);
    setFalha(null);
  };
  const guardar = async () => {
    if (edicao === null) return;
    setAGuardar(true);
    setFalha(null);
    const lido = (snapshot: JocaOfficeSnapshot) =>
      snapshot.files.find(({ name }) => name === file.name);
    const antes = await lerEscritorio(props.alvo);
    if (antes._tag === "Success") {
      const agora = lido(antes.value)?.content;
      if (agora !== undefined && agora !== file.content) {
        setAGuardar(false);
        props.onLido(antes.value);
        return;
      }
    }
    const resultado =
      antes._tag === "Failure"
        ? antes
        : await gravarEscritorio(
            {
              name: file.name,
              content: edicao.texto,
              readUpdatedAt: lido(antes.value)?.updatedAt ?? null,
              readRevision: lido(antes.value)?.revision,
            },
            props.alvo,
          );
    if (resultado._tag === "Failure" && antes._tag === "Success") {
      // The machine refuses when the file changed in between: show both versions.
      const depois = await lerEscritorio(props.alvo);
      if (depois._tag === "Success" && lido(depois.value)?.content !== file.content) {
        setAGuardar(false);
        props.onLido(depois.value);
        return;
      }
    }
    setAGuardar(false);
    if (resultado._tag === "Failure") {
      setFalha(resultado.error);
      return;
    }
    setEdicao(() => null);
    props.onLido(resultado.value);
    toastManager.add({ type: "success", title: gt`Saved. It applies from the next message on.` });
  };

  return (
    <section className="flex flex-col gap-2">
      <label htmlFor={id} className="flex items-baseline justify-between gap-2 text-sm">
        <span className="font-medium">{titulo}</span>
        <code className="text-muted-foreground text-xs">{file.name}</code>
      </label>
      <Textarea
        id={id}
        rows={10}
        value={valor}
        maxLength={props.maxLength}
        disabled={aGuardar}
        onChange={(event) => {
          const texto = event.target.value;
          setEdicao((anterior) => escrever(anterior, file.content, texto));
          // Undone by hand, there is nothing left that wasn't saved.
          if (texto === file.content) setFalha(null);
        }}
      />
      {conflito ? (
        <MudouNoutroAparelho
          nova={file.content}
          onUsarNova={descartar}
          onFicarComAMinha={() => setEdicao(() => ({ base: file.content, texto: valor }))}
        />
      ) : null}
      {file.blockedLines === 0 ? null : (
        <p className="text-warning-foreground text-xs">
          {gt`Lines it doesn't see, because they look like a secret or a hidden order: ${{ count: file.blockedLines }}`}
        </p>
      )}
      {falha === null ? null : (
        <p role="alert" className="text-destructive-foreground text-xs whitespace-pre-wrap">
          {gt`It wasn't saved, and your text is still here: ${{ reason: falha }}`}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-muted-foreground text-xs">
          {mudou && props.desligada
            ? gt`That machine is off. You can save when it is back.`
            : gt`${{ used: valor.length }} of ${{ limit: props.maxLength }} characters`}
        </span>
        <div className="flex gap-2">
          {mudou ? (
            <Button size="sm" variant="ghost" disabled={aGuardar} onClick={descartar}>
              {gt`Discard`}
            </Button>
          ) : null}
          <Button
            size="sm"
            disabled={!mudou || conflito || aGuardar || props.desligada}
            onClick={() => void guardar()}
          >
            {aGuardar ? <Spinner /> : null}
            {falha === null ? gt`Save` : gt`Try again`}
          </Button>
        </div>
      </div>
    </section>
  );
}

/** Two versions of the same thing: the new one is shown and what was written here is kept. */
export function MudouNoutroAparelho(props: {
  readonly nova: string;
  readonly onUsarNova: () => void;
  readonly onFicarComAMinha: () => void;
}) {
  const gt = useGT();
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm">
      <p className="font-medium">{gt`It changed on another device`}</p>
      <p className="text-muted-foreground text-xs">
        {gt`This is the new version. What you wrote is still in the box.`}
      </p>
      <pre
        tabIndex={0}
        aria-label={gt`New version`}
        className="max-h-48 overflow-auto font-sans whitespace-pre-wrap wrap-anywhere"
      >
        {props.nova === "" ? gt`(empty)` : props.nova}
      </pre>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="xs" variant="outline" onClick={props.onUsarNova}>
          {gt`Use the new version`}
        </Button>
        <Button size="xs" onClick={props.onFicarComAMinha}>
          {gt`Keep mine`}
        </Button>
      </div>
    </div>
  );
}
