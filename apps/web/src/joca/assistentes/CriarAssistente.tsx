import {
  AssistantId,
  type EnvironmentId,
  type JocaAssistant,
  type JocaAssistantVoice,
  type ModelSelection,
} from "@t3tools/contracts";
import { isJocaMachineRefusal } from "@t3tools/client-runtime/state/joca-assistentes-ao-vivo";
import { T, useGT } from "gt-react";
import { type FormEvent, useId, useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Button } from "../../components/ui/button";
import { CollapsibleSectionHeader } from "../../components/ui/collapsible-section-header";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { Spinner } from "../../components/ui/spinner";
import { Textarea } from "../../components/ui/textarea";
import { randomUUID } from "../../lib/utils";
import { usePrimaryEnvironmentId } from "../../state/environments";
import { useAbrirAssistente } from "./abrir";
import { aChegar, useTextoDoAviso } from "./AvisoDaMaquina";
import {
  BotaoDaImagem,
  CampoDaVoz,
  CampoDoModelo,
  EscolhaDeSkills,
  useSkillsDaMaquina,
} from "./campos";
import {
  criarAssistente,
  mostrarJanelaDeCriar,
  useJanelaDeCriar,
  useListaDosAssistentes,
  useMaquinasQueSeGerem,
} from "./dados";
import { useExplicacoes } from "../skills/useExplicacoes";
import { enviarImagem } from "./enviarImagem";
import type { ListaDosAssistentes, MaquinaDosAssistentes } from "./lista";

const MAXIMO_DO_NOME = 60;
const MAXIMO_DAS_INSTRUCOES = 20_000;

interface Rascunho {
  readonly name: string;
  readonly instructions: string;
  readonly imagem: File | null;
}
const VAZIO: Rascunho = { name: "", instructions: "", imagem: null };

interface Casa {
  readonly lista: Pick<ListaDosAssistentes, "assistentes" | "maquinas">;
  readonly gerem: ReadonlySet<EnvironmentId>;
  readonly criar: typeof criarAssistente;
  readonly abrir: ReturnType<typeof useAbrirAssistente>;
}

/** Mounted once, beside the app's pages. */
export function CriarAssistente() {
  const casa = {
    lista: useListaDosAssistentes(),
    gerem: useMaquinasQueSeGerem(),
    criar: criarAssistente,
    abrir: useAbrirAssistente(),
  };
  return (
    <JanelaDeCriar
      {...casa}
      aberta={useJanelaDeCriar()}
      onFechar={() => mostrarJanelaDeCriar(false)}
    />
  );
}

export function JanelaDeCriar({
  aberta,
  onFechar,
  inicial,
  ...casa
}: Casa & {
  readonly aberta: boolean;
  readonly onFechar: () => void;
  /** An example to start from, such as the guide's. */
  readonly inicial?: { readonly name: string; readonly instructions: string } | undefined;
}) {
  const [rascunho, setRascunho] = useState<Rascunho>(() => ({ ...VAZIO, ...inicial }));
  const [aCriar, setACriar] = useState(false);
  const [aPerguntar, setAPerguntar] = useState(false);
  const temTexto = rascunho.name.trim() !== "" || rascunho.instructions.trim() !== "";
  const fechar = () => {
    setAPerguntar(false);
    setRascunho(VAZIO);
    onFechar();
  };
  /** What Escape, the backdrop and «Cancel» do. */
  const desistir = () => {
    // Closing halfway would open the new chat later, or lose why it failed.
    if (aCriar) return;
    if (temTexto) setAPerguntar(true);
    else fechar();
  };
  return (
    <Dialog open={aberta} onOpenChange={(aberto) => (aberto ? undefined : desistir())}>
      <DialogPopup className="sm:max-w-xl">
        {aberta ? (
          <Formulario
            {...casa}
            rascunho={rascunho}
            onRascunho={(mudanca) => setRascunho((anterior) => ({ ...anterior, ...mudanca }))}
            aCriar={aCriar}
            onACriar={setACriar}
            onDesistir={desistir}
            onFechar={fechar}
          />
        ) : null}
        <AlertDialog open={aPerguntar} onOpenChange={setAPerguntar}>
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>
                <T>Close without creating?</T>
              </AlertDialogTitle>
              <AlertDialogDescription>
                <T>What you wrote is lost.</T>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button type="button" variant="outline" />}>
                <T>Keep writing</T>
              </AlertDialogClose>
              <Button type="button" variant="destructive" onClick={fechar}>
                <T>Close and discard</T>
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        </AlertDialog>
      </DialogPopup>
    </Dialog>
  );
}

/** The machine it opens with: this computer's own, also while connecting, unless it can't hold one. */
function primeiraMaquina(
  maquinas: ReadonlyArray<MaquinaDosAssistentes>,
  principal: EnvironmentId | null,
) {
  const propria = maquinas.find(({ environmentId }) => environmentId === principal);
  if (propria !== undefined && (propria.pronta || aChegar(propria.aviso))) return propria;
  return maquinas.find(({ pronta }) => pronta);
}

function Formulario(
  props: Casa & {
    readonly rascunho: Rascunho;
    readonly onRascunho: (mudanca: Partial<Rascunho>) => void;
    readonly aCriar: boolean;
    readonly onACriar: (aCriar: boolean) => void;
    readonly onDesistir: () => void;
    readonly onFechar: () => void;
  },
) {
  const gt = useGT();
  const id = useId();
  const textoDoAviso = useTextoDoAviso();
  const { assistentes, maquinas } = props.lista;
  const principal = usePrimaryEnvironmentId();
  const { aCriar } = props;
  const { name, instructions, imagem } = props.rascunho;
  // Once one is ready, only the person changes it: a model and skills belong to their machine.
  const [escolhida, setEnvironmentId] = useState<EnvironmentId | null>(null);
  const primeira = escolhida === null ? primeiraMaquina(maquinas, principal) : undefined;
  if (primeira?.pronta === true) setEnvironmentId(primeira.environmentId);
  const environmentId = escolhida ?? primeira?.environmentId ?? null;
  // One per machine and kept across retries: a repeated request answers with the same assistant,
  // and two machines never hold the same one.
  const [pedidos, setPedidos] = useState<
    Readonly<Record<string, { readonly id: AssistantId; readonly enviado: ReadonlyArray<unknown> }>>
  >({});
  const [maisOpcoes, setMaisOpcoes] = useState(false);
  const [voice, setVoice] = useState<JocaAssistantVoice | null>(null);
  const [porMaquina, setPorMaquina] = useState<{
    readonly environmentId: EnvironmentId | null;
    readonly modelSelection: ModelSelection | null;
    readonly skills: ReadonlySet<string>;
  }>({ environmentId, modelSelection: null, skills: new Set() });
  const [problema, setProblema] = useState<{
    readonly texto: string;
    readonly tentado: boolean;
  } | null>(null);
  const podeGerir = environmentId !== null && props.gerem.has(environmentId);
  const daMaquina =
    porMaquina.environmentId === environmentId
      ? porMaquina
      : { environmentId, modelSelection: null, skills: new Set<string>() };

  const maquina = maquinas.find((entrada) => entrada.environmentId === environmentId);
  const paraEscolher = maquinas.filter(
    (entrada) => entrada.pronta || entrada.environmentId === environmentId,
  );
  const motivo =
    maquina === undefined
      ? gt`No connected machine can hold an assistant right now.`
      : !maquina.ligada && !aChegar(maquina.aviso) && !isJocaMachineRefusal(maquina.aviso)
        ? gt`The connection to ${{ machine: maquina.label }} is down. What you wrote stays here, and you can create it when it is back.`
        : maquina.aviso !== null
          ? textoDoAviso(maquina)
          : podeGerir
            ? null
            : gt`This device can't create assistants on that machine.`;
  // The answer got lost, but the machine made it.
  const feito =
    environmentId === null || aCriar
      ? undefined
      : assistentes.find(
          (item) =>
            item.environmentId === environmentId &&
            item.assistente.id === pedidos[environmentId]?.id &&
            item.assistente.state === "ready",
        )?.assistente;

  /** What a request carries, to tell whether the window changed since the last one. */
  const conteudo = [
    name.trim(),
    instructions,
    imagem,
    voice,
    daMaquina.modelSelection,
    ...[...daMaquina.skills].sort(),
  ];
  const enviado = environmentId === null ? undefined : pedidos[environmentId]?.enviado;
  const semMudancas =
    enviado !== undefined &&
    enviado.length === conteudo.length &&
    enviado.every((valor, indice) => Object.is(valor, conteudo[indice]));

  const criar = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (aCriar || motivo !== null || environmentId === null) return;
    const falta = (texto: string, campo: string) => {
      setProblema({ texto, tentado: false });
      document.getElementById(campo)?.focus();
    };
    // Sending again would write the window's text over what was changed since, on another device.
    if (feito !== undefined && semMudancas) return abrirFeito(environmentId, feito);
    if (name.trim() === "") return falta(gt`Give it a name.`, `${id}-nome`);
    if (instructions.trim() === "") return falta(gt`Say what it does.`, `${id}-instrucoes`);
    const requestId = pedidos[environmentId]?.id ?? AssistantId.make(randomUUID());
    setPedidos({ ...pedidos, [environmentId]: { id: requestId, enviado: conteudo } });
    setProblema(null);
    props.onACriar(true);
    const enviada = imagem === null ? null : await enviarImagem(environmentId, imagem);
    if (enviada?._tag === "Failure") {
      props.onACriar(false);
      setProblema({
        texto: gt`The image wasn't sent: ${{ reason: enviada.error }}`,
        tentado: true,
      });
      return;
    }
    const resultado = await props.criar(environmentId, {
      requestId,
      name: name.trim(),
      instructions,
      ...(enviada === null ? {} : { image: enviada.value }),
      ...(voice === null ? {} : { voice }),
      ...(daMaquina.modelSelection === null ? {} : { modelSelection: daMaquina.modelSelection }),
      ...(daMaquina.skills.size === 0 ? {} : { skillPaths: [...daMaquina.skills] }),
    });
    props.onACriar(false);
    if (resultado._tag === "Failure") {
      setProblema({
        texto: gt`It wasn't created: ${{ reason: resultado.error }}`,
        tentado: true,
      });
      return;
    }
    abrirFeito(environmentId, resultado.value.assistant);
  };
  const abrirFeito = (
    environmentId: EnvironmentId,
    assistant: Pick<JocaAssistant, "id" | "name" | "mainThreadId">,
  ) => {
    props.onFechar();
    void props.abrir({
      environmentId,
      assistantId: assistant.id,
      name: assistant.name,
      mainThreadId: assistant.mainThreadId,
    });
  };

  const seletorDaMaquina =
    paraEscolher.length < 2 || maquina === undefined ? null : (
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-maquina`}>
          <T>Machine it lives on</T>
        </Label>
        <Select
          value={maquina.environmentId}
          disabled={aCriar}
          onValueChange={(valor) => {
            setEnvironmentId(valor);
            setProblema(null);
          }}
        >
          <SelectTrigger id={`${id}-maquina`} size="sm" aria-label={gt`Machine it lives on`}>
            <SelectValue>{maquina.label}</SelectValue>
          </SelectTrigger>
          <SelectPopup>
            {paraEscolher.map((entrada) => (
              <SelectItem key={entrada.environmentId} value={entrada.environmentId}>
                {entrada.label}
              </SelectItem>
            ))}
          </SelectPopup>
        </Select>
      </div>
    );

  return (
    <form className="contents" onSubmit={(event) => void criar(event)}>
      <DialogHeader>
        <DialogTitle>
          <T>Create assistant</T>
        </DialogTitle>
        <DialogDescription>
          <T>It asks you for what it needs, when it needs it.</T>
        </DialogDescription>
      </DialogHeader>
      {/* Without the fade, which blanks the panel when a lost connection makes it grow. */}
      <DialogPanel scrollFade={false}>
        <div className="flex flex-col gap-5">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-nome`}>
              <T>Name</T>
            </Label>
            <Input
              id={`${id}-nome`}
              nativeInput
              autoFocus
              autoComplete="off"
              maxLength={MAXIMO_DO_NOME}
              value={name}
              disabled={aCriar}
              onChange={(event) => props.onRascunho({ name: event.currentTarget.value })}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${id}-instrucoes`}>
              <T>What it does</T>
            </Label>
            <Textarea
              id={`${id}-instrucoes`}
              rows={5}
              maxLength={MAXIMO_DAS_INSTRUCOES}
              value={instructions}
              disabled={aCriar}
              placeholder={gt`Example: reads the news about my field every morning and tells me what matters.`}
              onChange={(event) => props.onRascunho({ instructions: event.target.value })}
            />
          </div>
          <div className="flex flex-col gap-4">
            <CollapsibleSectionHeader
              variant="panel"
              expanded={maisOpcoes}
              onClick={() => setMaisOpcoes((abertas) => !abertas)}
            >
              <T>More options</T>
            </CollapsibleSectionHeader>
            {maisOpcoes ? (
              <>
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">
                    <T>Image</T>
                  </span>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <BotaoDaImagem
                      disabled={aCriar}
                      onChange={(ficheiro) => props.onRascunho({ imagem: ficheiro })}
                    />
                    {imagem === null ? (
                      <span className="text-xs text-muted-foreground">
                        <T>Without one, it shows the first letter of the name.</T>
                      </span>
                    ) : (
                      <>
                        <span data-joca-sem-traducao className="min-w-0 truncate text-xs">
                          {imagem.name}
                        </span>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={aCriar}
                          onClick={() => props.onRascunho({ imagem: null })}
                        >
                          <T>Remove</T>
                        </Button>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex flex-col gap-1.5">
                  <span className="text-sm font-medium">
                    <T>Voice</T>
                  </span>
                  <CampoDaVoz value={voice} onChange={setVoice} disabled={aCriar} />
                </div>
                {motivo === null ? seletorDaMaquina : null}
                {environmentId === null ? null : (
                  <OpcoesDaMaquina
                    environmentId={environmentId}
                    modelSelection={daMaquina.modelSelection}
                    escolhidas={daMaquina.skills}
                    disabled={aCriar || maquina?.ligada !== true}
                    onChange={(mudanca) => setPorMaquina({ ...daMaquina, ...mudanca })}
                  />
                )}
              </>
            ) : null}
          </div>
        </div>
      </DialogPanel>
      {/* Outside the panel, which scrolls: why it can't be created is always in sight. */}
      {(motivo === null || aCriar) && feito === undefined && problema === null ? null : (
        <div className="flex flex-col gap-3 px-6 pt-2 pb-4">
          {motivo === null || aCriar ? null : (
            <>
              <p role="status" className="text-sm text-muted-foreground">
                {motivo}
              </p>
              {seletorDaMaquina}
            </>
          )}
          {feito !== undefined ? (
            <p role="status" className="text-sm">
              {semMudancas
                ? gt`${{ name: feito.name }} was created after all.`
                : gt`${{ name: feito.name }} was created after all. What you changed since then goes along.`}
            </p>
          ) : problema === null ? null : (
            <p role="alert" className="text-sm text-destructive-foreground">
              {problema.texto}
            </p>
          )}
        </div>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={aCriar} onClick={props.onDesistir}>
          <T>Cancel</T>
        </Button>
        <Button type="submit" disabled={aCriar || motivo !== null}>
          {aCriar ? <Spinner /> : null}
          {feito !== undefined ? (
            <T>Open the assistant</T>
          ) : problema?.tentado === true ? (
            <T>Try again</T>
          ) : (
            <T>Create assistant</T>
          )}
        </Button>
      </DialogFooter>
    </form>
  );
}

/** A model and a skill's folder only exist on the machine they were chosen for. */
function OpcoesDaMaquina(props: {
  readonly environmentId: EnvironmentId;
  readonly modelSelection: ModelSelection | null;
  readonly escolhidas: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly onChange: (mudanca: {
    readonly modelSelection?: ModelSelection | null;
    readonly skills?: ReadonlySet<string>;
  }) => void;
}) {
  const skills = useSkillsDaMaquina(props.environmentId);
  const explicadas = useExplicacoes(props.environmentId, skills);
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium">
          <T>Model</T>
        </span>
        <CampoDoModelo
          environmentId={props.environmentId}
          value={props.modelSelection}
          onChange={(modelSelection) => props.onChange({ modelSelection })}
          disabled={props.disabled}
        />
      </div>
      {skills.length === 0 ? null : (
        <fieldset className="flex min-w-0 flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-medium">
            <T>Skills</T>
          </legend>
          <EscolhaDeSkills
            skills={skills}
            explicadas={explicadas}
            escolhidas={props.escolhidas}
            disabled={props.disabled}
            onChange={(path, escolhida) => {
              const seguintes = new Set(props.escolhidas);
              if (escolhida) seguintes.add(path);
              else seguintes.delete(path);
              props.onChange({ skills: seguintes });
            }}
          />
        </fieldset>
      )}
    </>
  );
}
