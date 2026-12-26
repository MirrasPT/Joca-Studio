// Joca Studio — «Já tenho uma cópia»: escolher onde está, qual é, escrever a frase, ver o que traz e só então
// repor. Até ao último botão nada muda nesta máquina.
import { backupSectionLabel } from "@t3tools/client-runtime/state/joca-cofre";
import { JOCA_BACKUP_LEFT_OUT, JOCA_BACKUP_NEVER } from "@t3tools/client-runtime/state/joca-passar";
import type {
  EnvironmentId,
  JocaBackupCopy,
  JocaBackupOpened,
  JocaBackupPlace,
  JocaBackupRestored,
  JocaAssistantsInBackupResult,
} from "@t3tools/contracts";
import { formatBytes } from "@t3tools/shared/formatBytes";
import { useGT, useMessages } from "gt-react";
import { useEffect, useId, useRef, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import { Radio, RadioGroup } from "~/components/ui/radio-group";
import { randomUUID } from "~/lib/utils";

import { assistentesNaCopia, trazerDaCopia, useAvisoDoQueFicou } from "../assistentes/passar";
import { FolderField } from "../sidebar/FolderField";
import { EscolhaDoLugar } from "./Copias";
import { dataCurta } from "./datas";
import { abrirCopia, comProva, largarCopia, listarCopias, reporCopia } from "./rpc";

type Passo =
  | { readonly tipo: "lugar" }
  | { readonly tipo: "copias"; readonly copias: ReadonlyArray<JocaBackupCopy> }
  | { readonly tipo: "aberta"; readonly copia: JocaBackupCopy; readonly aberta: JocaBackupOpened }
  | {
      readonly tipo: "assistentes";
      readonly aberta: JocaBackupOpened;
      readonly assistentes: JocaAssistantsInBackupResult["assistants"];
    }
  | { readonly tipo: "reposta"; readonly reposta: JocaBackupRestored };

/** «I already have a backup», for the first run: the whole restore behind one button. */
export function JaTenhoUmaCopia(props: {
  readonly environmentId: EnvironmentId;
  readonly disabled?: boolean;
  /** Said as soon as a restore works, its window still open: restarting then loses nothing. */
  readonly onReposta?: (reposta: JocaBackupRestored) => void;
  /** Said when that window closes, however it went. */
  readonly onFechada?: () => void;
  /** The restore window; a test stands in for it, as only a server can say a restore worked. */
  readonly janela?: typeof DialogoRepor;
}) {
  const gt = useGT();
  const [aberto, setAberto] = useState(false);
  const Janela = props.janela ?? DialogoRepor;
  const fechar = () => {
    setAberto(false);
    props.onFechada?.();
  };
  return (
    <>
      <Button
        type="button"
        size="sm"
        variant="ghost"
        disabled={props.disabled}
        onClick={() => setAberto(true)}
      >
        {gt`I already have a backup`}
      </Button>
      <Dialog open={aberto} onOpenChange={(abrir) => (abrir ? setAberto(true) : fechar())}>
        {aberto ? (
          <Janela
            environmentId={props.environmentId}
            inicial={null}
            onFechar={fechar}
            onReposta={(feita) => props.onReposta?.(feita)}
          />
        ) : null}
      </Dialog>
    </>
  );
}

export function DialogoRepor(props: {
  readonly environmentId: EnvironmentId;
  readonly inicial: JocaBackupPlace | null;
  readonly onFechar: () => void;
  readonly onReposta: (reposta: JocaBackupRestored) => void;
}) {
  const gt = useGT();
  const avisarDoQueFicou = useAvisoDoQueFicou();
  const id = useId();
  const [lugar, setLugar] = useState(props.inicial?.environmentId ?? props.environmentId);
  const [pasta, setPasta] = useState(props.inicial?.folderRef ?? "");
  const [passo, setPasso] = useState<Passo>({ tipo: "lugar" });
  const [escolhida, setEscolhida] = useState("");
  const [frase, setFrase] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const porLargar = useRef<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closing half way tells the server to forget the open backup
  useEffect(
    () => () => {
      if (porLargar.current !== null) void largarCopia(porLargar.current);
    },
    [],
  );

  const nesta = lugar === props.environmentId;
  const comErro = async (run: () => Promise<string | null>) => {
    setOcupado(true);
    setErro(null);
    setErro(await run());
    setOcupado(false);
  };
  const procurar = async () => {
    const resultado = await listarCopias({
      environmentId: lugar,
      folderRef: nesta ? pasta.trim() : null,
    });
    if (resultado._tag === "Failure") return resultado.error;
    const { copies } = resultado.value;
    if (copies.length === 0) return gt`There are no backups there.`;
    setEscolhida(copies[0]!.ref.name);
    setPasso({ tipo: "copias", copias: copies });
    return null;
  };
  const abrir = async (copia: JocaBackupCopy) => {
    const requestId = randomUUID();
    const resultado = await abrirCopia({ backupRef: copia.ref, requestId, phrase: frase });
    if (resultado._tag === "Failure") return resultado.error;
    porLargar.current = requestId;
    setFrase("");
    setPasso({ tipo: "aberta", copia, aberta: resultado.value });
    return null;
  };
  const repor = async ({ copia, aberta }: Extract<Passo, { tipo: "aberta" }>) => {
    const pedido = { backupRef: copia.ref, requestId: aberta.requestId, replace: true };
    const resultado = aberta.needsProof
      ? await comProva("restore", aberta.requestId, (proof) => reporCopia({ ...pedido, proof }))
      : await reporCopia(pedido);
    if (resultado._tag === "Failure") return resultado.error;
    porLargar.current = null;
    setPasso({ tipo: "reposta", reposta: resultado.value });
    props.onReposta(resultado.value);
    return null;
  };

  const escolherAssistente = async ({ aberta }: Extract<Passo, { tipo: "aberta" }>) => {
    const resultado = await assistentesNaCopia(aberta.requestId);
    if (resultado._tag === "Failure") return resultado.error;
    setPasso({ tipo: "assistentes", aberta, assistentes: resultado.value.assistants });
    return null;
  };
  const trazer = async (
    passoAtual: Extract<Passo, { tipo: "assistentes" }>,
    escolhidoId: string,
  ) => {
    const assistente = passoAtual.assistentes.find(({ id }) => id === escolhidoId);
    if (assistente === undefined) return null;
    const resultado = await trazerDaCopia(passoAtual.aberta.requestId, assistente.id);
    if (resultado._tag === "Failure") return resultado.error;
    avisarDoQueFicou(resultado.value.leftOut);
    setPasso({
      ...passoAtual,
      assistentes: passoAtual.assistentes.map((item) =>
        item.id === assistente.id ? { ...item, here: true } : item,
      ),
    });
    return null;
  };

  const seguir = () => {
    switch (passo.tipo) {
      case "lugar":
        return void comErro(procurar);
      case "copias": {
        const copia = passo.copias.find(({ ref }) => ref.name === escolhida);
        return copia === undefined ? undefined : void comErro(() => abrir(copia));
      }
      case "aberta":
        return void comErro(() => repor(passo));
      case "assistentes":
      case "reposta":
        return props.onFechar();
    }
  };
  const faltaAlgo =
    (passo.tipo === "lugar" && nesta && pasta.trim() === "") ||
    (passo.tipo === "copias" && frase.trim() === "");

  return (
    <DialogPopup className="sm:max-w-lg">
      <form
        className="flex min-h-0 flex-col"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          seguir();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {passo.tipo === "reposta"
              ? gt`Backup restored`
              : passo.tipo === "assistentes"
                ? gt`Bring one assistant`
                : gt`Restore a backup`}
          </DialogTitle>
          <DialogDescription>
            {passo.tipo === "lugar"
              ? gt`Where is the backup?`
              : passo.tipo === "copias"
                ? gt`Pick the backup and type its recovery phrase.`
                : passo.tipo === "aberta"
                  ? gt`The backup is complete and wasn’t changed. Nothing on this machine changed yet.`
                  : passo.tipo === "assistentes"
                    ? gt`It comes with its instructions, memory, chat and routines. The routines stay stopped until you turn them on.`
                    : passo.reposta.restartNeeded
                      ? gt`Restart the app to finish. Routines, alarms and waiting messages arrive stopped: turn them on when the old computer is off.`
                      : gt`Everything is ready.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {passo.tipo === "lugar" ? (
              <>
                <EscolhaDoLugar
                  environmentId={props.environmentId}
                  valor={lugar}
                  disabled={ocupado}
                  onEscolher={setLugar}
                />
                {nesta ? (
                  <FolderField
                    value={pasta}
                    onChange={setPasta}
                    hint={gt`The folder where the .jocacopia files are.`}
                  />
                ) : null}
              </>
            ) : null}
            {passo.tipo === "copias" ? (
              <>
                <RadioGroup
                  value={escolhida}
                  disabled={ocupado}
                  aria-label={gt`Backups`}
                  className="max-h-56 overflow-y-auto"
                  onValueChange={(valor) => setEscolhida(String(valor))}
                >
                  {passo.copias.map((copia) => (
                    <label
                      key={copia.ref.name}
                      className="flex cursor-pointer items-center gap-2 py-1 text-sm"
                    >
                      <Radio value={copia.ref.name} />
                      <span className="flex-1">{dataCurta(copia.createdAt)}</span>
                      <span className="text-muted-foreground">{formatBytes(copia.sizeBytes)}</span>
                    </label>
                  ))}
                </RadioGroup>
                <div className="flex flex-col gap-2">
                  <Label htmlFor={`${id}-frase`}>{gt`Recovery phrase`}</Label>
                  <Input
                    id={`${id}-frase`}
                    type="password"
                    value={frase}
                    autoComplete="off"
                    spellCheck={false}
                    placeholder={gt`The 12 words, with spaces between them`}
                    disabled={ocupado}
                    onChange={(event) => {
                      setFrase(event.target.value);
                      setErro(null);
                    }}
                  />
                </div>
              </>
            ) : null}
            {passo.tipo === "aberta" ? (
              <>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
                  <dt className="text-muted-foreground">{gt`Machine`}</dt>
                  <dd data-joca-sem-traducao>{passo.aberta.machine}</dd>
                  <dt className="text-muted-foreground">{gt`Date`}</dt>
                  <dd>{dataCurta(passo.aberta.createdAt)}</dd>
                  {passo.aberta.sections.map((seccao) => (
                    <Secao key={seccao.id} seccao={seccao} />
                  ))}
                </dl>
                <NaoVem />
                <p className="text-sm">
                  {gt`Routines, alarms and waiting messages arrive stopped, so they never run on two computers at once.`}
                </p>
                {passo.aberta.needsProof ? (
                  <p className="text-sm">
                    {gt`What is on this machine will be replaced. The current version stays saved in the app’s folder.`}
                  </p>
                ) : null}
                {passo.aberta.sections.some(({ id: seccao }) => seccao === "assistentes") ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="self-start"
                    disabled={ocupado}
                    onClick={() => void comErro(() => escolherAssistente(passo))}
                  >
                    {gt`Bring just one assistant`}
                  </Button>
                ) : null}
              </>
            ) : null}
            {passo.tipo === "assistentes" ? (
              <ul className="flex flex-col gap-2">
                {passo.assistentes.length === 0 ? (
                  <li className="text-muted-foreground text-sm">{gt`There are no assistants in this backup.`}</li>
                ) : null}
                {passo.assistentes.map((assistente) => (
                  <li key={assistente.id} className="flex items-center gap-3 text-sm">
                    <span className="min-w-0 flex-1 truncate" data-joca-sem-traducao>
                      {assistente.name}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      disabled={ocupado || assistente.here}
                      onClick={() => void comErro(() => trazer(passo, assistente.id))}
                    >
                      {assistente.here ? gt`Already here` : gt`Bring`}
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {erro === null ? null : (
              <p role="alert" className="text-destructive-foreground text-sm">
                {erro}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          {passo.tipo === "reposta" || passo.tipo === "assistentes" ? null : (
            <Button type="button" variant="outline" disabled={ocupado} onClick={props.onFechar}>
              {gt`Cancel`}
            </Button>
          )}
          <Button type="submit" disabled={ocupado || faltaAlgo}>
            {ocupado
              ? gt`Working…`
              : passo.tipo === "lugar"
                ? gt`Find backups`
                : passo.tipo === "copias"
                  ? gt`Check the backup`
                  : passo.tipo === "aberta"
                    ? gt`Restore`
                    : gt`Close`}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}

function NaoVem() {
  const gt = useGT();
  const m = useMessages();
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">{gt`What doesn’t come back`}</summary>
      <ul className="mt-2 list-disc ps-5">
        {JOCA_BACKUP_NEVER.map((fora) => (
          <li key={fora}>{m(JOCA_BACKUP_LEFT_OUT[fora])}</li>
        ))}
      </ul>
    </details>
  );
}

function Secao(props: { readonly seccao: JocaBackupOpened["sections"][number] }) {
  const gt = useGT();
  const m = useMessages();
  const { seccao } = props;
  const nome = backupSectionLabel(seccao.id);
  return (
    <>
      <dt className="text-muted-foreground">{nome === null ? seccao.id : m(nome)}</dt>
      <dd>
        {seccao.known
          ? seccao.items === 1
            ? gt`1 item`
            : gt`${{ count: seccao.items }} items`
          : gt`Not known by this version, so it is skipped`}
      </dd>
    </>
  );
}
