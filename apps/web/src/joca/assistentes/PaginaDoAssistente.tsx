import type { JocaAssistantPatch } from "@t3tools/contracts";
import { part, plural, T, useGT } from "gt-react";
import { ArrowLeftIcon } from "lucide-react";
import { useId, useState } from "react";

import { useRawLocationSearch } from "../../components/promptLinks/useRawLocationSearch";
import { SettingsRow, SettingsSection } from "../../components/settings/settingsLayout";
import { Button } from "../../components/ui/button";
import {
  jocaAssistantsRefusal,
  jocaEmptyAssistantsList,
  type JocaRefusedChoice,
  saveJocaChoices,
} from "@t3tools/client-runtime/state/joca-assistentes";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "../../components/ui/empty";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Skeleton } from "../../components/ui/skeleton";
import { Spinner } from "../../components/ui/spinner";
import { useEnvironmentSettings } from "../../hooks/useSettings";
import { cn } from "../../lib/utils";
import { MudouNoutroAparelho, PainelEscritorio } from "../assistente/DefinicaoEscritorio";
import { OpcoesDeProatividade } from "../assistente/DefinicaoProatividade";
import { PainelMemoria } from "../assistente/memoria/PainelMemoria";
import { CalarAssistenteRow } from "../avisos/definicoes";
import { JocaAssistantAccounts } from "../permissoes/Contas";
import { JocaDoneAlone } from "../permissoes/FezSozinho";
import { JocaPermissionList } from "../permissoes/ListaDePermissoes";
import { GastoDoAssistente } from "../gasto/GastoDoAssistente";
import { useRenderedSettingsLocation } from "../definicoes/usePaginaDefinicoes";
import { SeccaoDasRotinas } from "../rotinas/SeccaoDasRotinas";
import { MAQUINA_NO_ENDERECO, useAbrirAssistente, useAbrirPaginaDosAssistentes } from "./abrir";
import { ApagarAssistente } from "./ApagarAssistente";
import { AvisosDasMaquinas, aChegar, useTextoDoAviso } from "./AvisoDaMaquina";
import { BotaoDaImagem, CampoDaVoz, CampoDoModelo } from "./campos";
import {
  mostrarApagado,
  mostrarJanelaDeCriar,
  mudarAssistente,
  mudarImagem,
  useApagado,
  useListaDosAssistentes,
  usePodeGerir,
} from "./dados";
import { escrever, lerEdicao } from "./edicao";
import { enviarImagem } from "./enviarImagem";
import { useEstadoDoAssistente } from "./estadoAoVivo";
import { ImagemDoAssistente } from "./ImagemDoAssistente";
import { EstadoEMaquina } from "./LinhaDoAssistente";
import {
  type AssistenteNaLista,
  assistentesDoEndereco,
  chaveDoAssistente,
  type ListaDosAssistentes,
} from "./lista";
import { AvisoDaPassagem, SeccaoDePassar, usePassagem } from "./PassarAssistente";
import { SkillsDoAssistente } from "./SkillsDoAssistente";
import { TudoParado } from "./TudoParado";
import { useAcabarDeApagar } from "./useAcabarDeApagar";
import { useEdicao } from "./useEdicao";
import { useImportacao } from "./useImportacao";

/** The anchors these had while the app knew a single assistant. */
const INSTRUCOES = "joca-office";
const MEMORIA = "joca-memory";

const chaveDe = ({ environmentId, assistente }: AssistenteNaLista) =>
  chaveDoAssistente(environmentId, assistente.id);

/** The assistants in Settings: all of them, or the one the address names. */
export function PaginaDosAssistentes() {
  const lista = useListaDosAssistentes();
  const endereco = new URLSearchParams(useRawLocationSearch());
  const assistantId = endereco.get("assistantId");
  const environmentId = endereco.get(MAQUINA_NO_ENDERECO);
  const abrirPagina = useAbrirPaginaDosAssistentes();
  const [paraApagar, setParaApagar] = useState<{
    readonly item: AssistenteNaLista;
    readonly aberto: boolean;
    readonly vez: number;
  } | null>(null);
  const linha = useRenderedSettingsLocation().location?.targetId;
  const veioDeAntes = linha === INSTRUCOES || linha === MEMORIA;
  // Old links name no assistant: with only one there is no doubt about which.
  const oUnico =
    assistantId === null && veioDeAntes && !lista.porDescobrir && lista.assistentes.length === 1;
  const encontrados = oUnico
    ? lista.assistentes
    : assistantId === null
      ? []
      : assistentesDoEndereco(lista.assistentes, { assistantId, environmentId });
  const [item] = encontrados;

  return (
    <>
      <TudoParado
        assistentes={encontrados.length > 0 ? encontrados : lista.assistentes}
        variasMaquinas={lista.maquinas.length > 1}
      />
      {veioDeAntes && lista.assistentes.length > 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          {oUnico || assistantId !== null ? (
            <T>Each assistant now has its own instructions and memory, here on its page.</T>
          ) : (
            <T>Each assistant now has its own instructions and memory. Choose which one to open.</T>
          )}
        </p>
      ) : null}
      {(assistantId === null && !oUnico) || encontrados.length > 1 ? (
        <Lista {...lista} assistentes={assistantId === null ? lista.assistentes : encontrados} />
      ) : item === undefined ? (
        <NaoEstaCa {...lista} environmentId={environmentId} />
      ) : item.assistente.state === "deleting" ? (
        <PorApagar key={chaveDe(item)} item={item} />
      ) : (
        <PaginaDoAssistente
          key={chaveDe(item)}
          item={item}
          onApagar={() =>
            setParaApagar((anterior) => ({ item, aberto: true, vez: (anterior?.vez ?? 0) + 1 }))
          }
        />
      )}
      {/* Here, not in the page: the assistant leaves the list before its folder is put away. */}
      {paraApagar === null ? null : (
        <ApagarAssistente
          key={paraApagar.vez}
          item={paraApagar.item}
          aberto={paraApagar.aberto}
          onFechar={() => setParaApagar({ ...paraApagar, aberto: false })}
          onApagado={() => {
            setParaApagar(null);
            abrirPagina();
          }}
        />
      )}
    </>
  );
}

function NaoEstaCa(props: ListaDosAssistentes & { readonly environmentId: string | null }) {
  const gt = useGT();
  const texto = useTextoDoAviso();
  const abrirPagina = useAbrirPaginaDosAssistentes();
  // An old address doesn't say the machine, so it may live on any that hasn't answered.
  const semLista = props.maquinas.filter(
    ({ aviso, environmentId }) =>
      aviso !== null && (props.environmentId === null || props.environmentId === environmentId),
  );
  if (props.porDescobrir || semLista.some(({ aviso }) => aChegar(aviso))) {
    return (
      <div role="status" aria-label={gt`Loading assistants`} className="flex flex-col gap-2">
        <Skeleton className="h-16 w-full" />
        {semLista.map((maquina) => (
          <p key={maquina.environmentId} className="px-3 text-sm text-muted-foreground sm:px-4">
            {texto(maquina)}
          </p>
        ))}
      </div>
    );
  }
  return (
    <Empty size="compact">
      <EmptyHeader>
        <EmptyTitle>
          {semLista.length > 0 ? (
            <T>This assistant can't be seen right now</T>
          ) : (
            <T>This assistant isn't here</T>
          )}
        </EmptyTitle>
        {semLista.length > 0 ? (
          semLista.map((maquina) => (
            <EmptyDescription key={maquina.environmentId}>{texto(maquina)}</EmptyDescription>
          ))
        ) : (
          <EmptyDescription>
            <T>It was deleted, or it lives on a machine this device doesn't know.</T>
          </EmptyDescription>
        )}
      </EmptyHeader>
      <EmptyContent>
        <Button size="sm" variant="outline" onClick={() => abrirPagina()}>
          <T>All assistants</T>
        </Button>
      </EmptyContent>
    </Empty>
  );
}

function Lista(props: ListaDosAssistentes) {
  const gt = useGT();
  const apagado = useApagado();
  const { assistentes, maquinas, porDescobrir } = props;
  const vazia =
    assistentes.length > 0
      ? null
      : jocaEmptyAssistantsList({
          loading: porDescobrir || maquinas.some(({ aviso }) => aChegar(aviso)),
          failed: maquinas.some(({ aviso }) => aviso !== null && !aChegar(aviso)),
          machines: maquinas.filter(({ ligada }) => ligada),
        });
  return (
    <SettingsSection
      id="assistentes"
      // A plain string is marked as the person's own text, which the app never translates.
      title={<T>Assistants</T>}
      description={gt`Each one has its own chat, folder and memory.`}
      headerAction={
        vazia === "disconnected" ? undefined : (
          <Button size="sm" onClick={() => mostrarJanelaDeCriar(true)}>
            <T>Create assistant</T>
          </Button>
        )
      }
    >
      {apagado === null ? null : (
        <SettingsRow
          role="status"
          title={gt`${{ name: apagado.name }} was deleted`}
          description={
            apagado.pasta === null
              ? undefined
              : gt`Its folder is kept on ${{ machine: apagado.maquina }}:`
          }
          control={
            <Button size="sm" variant="ghost" onClick={() => mostrarApagado(null)}>
              <T>Close</T>
            </Button>
          }
        >
          {apagado.pasta === null ? null : (
            <code className="text-xs break-all select-all">{apagado.pasta}</code>
          )}
        </SettingsRow>
      )}
      {assistentes.map((item) => (
        <LinhaDaLista key={chaveDe(item)} item={item} mostrarMaquina={maquinas.length > 1} />
      ))}
      {vazia === "loading" ? (
        <div role="status" aria-label={gt`Loading assistants`} className="px-3 py-3 sm:px-4">
          <Skeleton className="h-10 w-full" />
        </div>
      ) : vazia === "disconnected" ? (
        <SettingsRow
          title={gt`No machine is connected`}
          description={gt`Your assistants show up when a machine is connected.`}
        />
      ) : vazia === "none" ? (
        <SettingsRow
          title={gt`You have no assistants yet`}
          description={gt`An assistant has its own chat, folder and memory, and works while you do other things.`}
        />
      ) : null}
      <AvisosDasMaquinas maquinas={maquinas} className="flex flex-col gap-1.5 px-3 py-3 sm:px-4" />
    </SettingsSection>
  );
}

/** Its bots, routines and chats are already gone, so all that is left is to finish. */
function PorApagar(props: { readonly item: AssistenteNaLista }) {
  const gt = useGT();
  const { assistente, environmentId, ligada, maquina } = props.item;
  const estado = useEstadoDoAssistente(props.item);
  const podeGerir = usePodeGerir(environmentId);
  const abrirPagina = useAbrirPaginaDosAssistentes();
  const acabarDeApagar = useAcabarDeApagar();
  const aApagar = estado === "aApagar";
  return (
    <div className="flex flex-col gap-4">
      <div>
        <Button size="sm" variant="ghost" onClick={() => abrirPagina()}>
          <ArrowLeftIcon aria-hidden />
          <T>All assistants</T>
        </Button>
      </div>
      <SettingsSection title={<T>Delete</T>}>
        <SettingsRow
          role="status"
          title={
            aApagar
              ? gt`Deleting ${{ name: assistente.name }}…`
              : gt`${{ name: assistente.name }} isn't fully deleted yet`
          }
          description={
            aApagar
              ? undefined
              : ligada
                ? gt`Its bots and routines already stopped and its chats are in the archive. Its folder on ${{ machine: maquina }} is still to be put away. Close whatever has it open and try again.`
                : gt`${{ machine: maquina }} is off. You can finish deleting it when it is back.`
          }
          control={
            <Button
              size="sm"
              disabled={!ligada || !podeGerir || aApagar}
              onClick={() => void acabarDeApagar(props.item)}
            >
              {aApagar ? <Spinner /> : null}
              <T>Try again</T>
            </Button>
          }
        />
      </SettingsSection>
    </div>
  );
}

function LinhaDaLista(props: {
  readonly item: AssistenteNaLista;
  readonly mostrarMaquina: boolean;
}) {
  const gt = useGT();
  const { assistente, environmentId, ligada } = props.item;
  const abrirPagina = useAbrirPaginaDosAssistentes();
  return (
    <div className="flex items-center gap-3 px-3 py-3 sm:px-4">
      <div className={cn("flex min-w-0 flex-1 items-center gap-3", !ligada && "opacity-60")}>
        <ImagemDoAssistente environmentId={environmentId} assistente={assistente} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 className="truncate text-sm font-medium" dir="auto">
            {assistente.name}
          </h3>
          <p className="truncate text-xs text-muted-foreground">
            <EstadoEMaquina item={props.item} mostrarMaquina={props.mostrarMaquina} />
          </p>
        </div>
      </div>
      <Button
        size="sm"
        variant="outline"
        aria-label={
          assistente.state === "deleting"
            ? gt`See ${{ name: assistente.name }}`
            : gt`Edit ${{ name: assistente.name }}`
        }
        onClick={() => abrirPagina({ environmentId, assistantId: assistente.id })}
      >
        {assistente.state === "deleting" ? <T>See</T> : <T>Edit</T>}
      </Button>
    </div>
  );
}

interface Tentativa {
  /** Saved, or being saved: shown until the live list reaches `revision`. */
  readonly enviado: JocaAssistantPatch;
  readonly revision: number | null;
  /** Turned down by the machine: still shown, and tried again with the next choice. */
  readonly recusadas: ReadonlyArray<JocaRefusedChoice>;
  /** Another device changed the assistant first: what it has now is shown instead. */
  readonly conflito: string | null;
}

function PaginaDoAssistente(props: {
  readonly item: AssistenteNaLista;
  readonly onApagar: () => void;
}) {
  const gt = useGT();
  const { assistente, environmentId, ligada, maquina } = props.item;
  const estado = useEstadoDoAssistente(props.item);
  const podeGerir = usePodeGerir(environmentId);
  const daMaquina = useEnvironmentSettings(environmentId, (s) => s.jocaProactivity);
  const abrir = useAbrirAssistente();
  const abrirPagina = useAbrirPaginaDosAssistentes();
  const passagem = usePassagem(props.item);
  const [tentativa, setTentativa] = useState<Tentativa | null>(null);
  // One save at a time, whichever the field: each starts from the revision the last one left.
  const [aGravar, setAGravar] = useState(false);
  // What this page saved last: the live list may still be on its way.
  const [gravada, setGravada] = useState(0);
  const revisao = Math.max(assistente.revision, gravada);

  const motivo = !ligada
    ? gt`${{ machine: maquina }} is off. You can look, and change things when it is back.`
    : assistente.state !== "ready"
      ? gt`It is still being prepared. You can change it in a moment.`
      : podeGerir
        ? null
        : gt`This device can look at this assistant, but not change it.`;
  const bloqueado = motivo !== null || aGravar;
  const porGravar: JocaAssistantPatch = Object.assign(
    {},
    ...(tentativa?.recusadas.map(({ patch }) => patch) ?? []),
  );
  // What was chosen stays on screen while it is saved, and after the machine turns it down.
  const escolhido = {
    ...assistente,
    ...(tentativa !== null &&
    (tentativa.revision === null || assistente.revision < tentativa.revision)
      ? tentativa.enviado
      : {}),
    ...porGravar,
  };

  const gravar = async (mudanca: JocaAssistantPatch) => {
    // A choice that didn't get saved goes along with the next one instead of being forgotten.
    const patch = { ...porGravar, ...mudanca };
    setAGravar(true);
    setTentativa({ enviado: patch, revision: null, recusadas: [], conflito: null });
    const resultado = await saveJocaChoices(patch, revisao, async (uma, baseRevision) => {
      const resposta = await mudarAssistente(environmentId, {
        assistantId: assistente.id,
        baseRevision,
        patch: uma,
      });
      return resposta._tag === "Success"
        ? { revision: resposta.value.assistant.revision }
        : {
            error: resposta.error,
            conflict: jocaAssistantsRefusal(resposta.cause) === "conflict",
          };
    });
    setAGravar(false);
    setGravada(resultado.revision);
    setTentativa({
      enviado: resultado.saved,
      revision: resultado.revision,
      recusadas: resultado.refused,
      conflito: resultado.conflict,
    });
  };

  return (
    <>
      <div className="flex flex-col gap-4">
        <div>
          <Button size="sm" variant="ghost" onClick={() => abrirPagina()}>
            <ArrowLeftIcon aria-hidden />
            <T>All assistants</T>
          </Button>
        </div>
        <div className="flex flex-wrap items-center gap-4 px-3 sm:px-4">
          <ImagemDoAssistente
            environmentId={environmentId}
            assistente={assistente}
            tamanho="pagina"
          />
          <div className="flex min-w-0 flex-1 flex-col">
            <h2 className="truncate text-lg font-semibold" dir="auto">
              {assistente.name}
            </h2>
            <p className="truncate text-sm text-muted-foreground">
              <EstadoEMaquina item={props.item} mostrarMaquina />
            </p>
          </div>
          <Button
            size="sm"
            variant="outline"
            disabled={estado === "preparar"}
            onClick={() =>
              void abrir({
                environmentId,
                assistantId: assistente.id,
                name: assistente.name,
                mainThreadId: assistente.mainThreadId,
              })
            }
          >
            <T>Open chat</T>
          </Button>
        </div>
        {motivo === null ? null : (
          <p role="status" className="px-3 text-sm text-muted-foreground sm:px-4">
            {motivo}
          </p>
        )}
        <AvisoDaPassagem item={props.item} passagem={passagem} />
        <OQueVeioDeAntes item={props.item} bloqueado={!ligada || !podeGerir} />
      </div>

      <SettingsSection title={<T>Image and name</T>}>
        <div className="flex flex-col gap-4 px-3 py-3 sm:px-4">
          <CampoDoNome
            item={props.item}
            bloqueado={bloqueado}
            revisao={revisao}
            onAGravar={setAGravar}
            onGravada={setGravada}
          />
          <CampoDaImagem
            item={props.item}
            bloqueado={bloqueado}
            onAGravar={setAGravar}
            onGravada={setGravada}
          />
        </div>
      </SettingsSection>

      <SettingsSection id={INSTRUCOES} title={<T>Instructions</T>}>
        <div className="px-3 py-3 sm:px-4">
          <PainelEscritorio
            environmentId={environmentId}
            assistantId={assistente.id}
            desligada={!ligada}
          />
        </div>
      </SettingsSection>

      <SettingsSection title={<T>Voice and model</T>}>
        <SettingsRow
          title={gt`Voice`}
          description={gt`The one it reads its answers with.`}
          control={
            <CampoDaVoz
              value={escolhido.voice}
              disabled={bloqueado}
              onChange={(voice) => void gravar({ voice })}
            />
          }
        />
        <SettingsRow
          title={gt`Model`}
          description={gt`The one its chat works with.`}
          control={
            <CampoDoModelo
              environmentId={environmentId}
              value={escolhido.modelSelection}
              disabled={bloqueado}
              onChange={(modelSelection) => void gravar({ modelSelection })}
            />
          }
        />
        <SettingsRow
          title={gt`When it may talk to you`}
          description={gt`What makes the assistant write without being asked, and how often.`}
          control={
            escolhido.proactivity === null ? null : (
              <Button
                size="sm"
                variant="ghost"
                disabled={bloqueado}
                onClick={() => void gravar({ proactivity: null })}
              >
                <T>Same as the others</T>
              </Button>
            )
          }
        >
          <div className="pb-2">
            <OpcoesDeProatividade
              value={escolhido.proactivity ?? daMaquina}
              disabled={bloqueado}
              onChange={(proactivity) => void gravar({ proactivity })}
            />
          </div>
        </SettingsRow>
        <CalarAssistenteRow assistantId={assistente.id} />
        {tentativa === null ||
        (tentativa.conflito === null && tentativa.recusadas.length === 0) ? null : (
          <NaoFicouGravado
            conflito={tentativa.conflito}
            recusadas={tentativa.recusadas}
            ocupado={bloqueado}
            onDesistir={() => setTentativa({ ...tentativa, recusadas: [], conflito: null })}
            onRepetir={() => void gravar({})}
          />
        )}
      </SettingsSection>

      <SettingsSection title={<T>Permissions</T>}>
        <div className="px-3 py-3 sm:px-4">
          {ligada ? (
            <JocaPermissionList environmentId={environmentId} assistantId={assistente.id} />
          ) : (
            <SoComAMaquinaLigada />
          )}
        </div>
      </SettingsSection>

      <SettingsSection title={<T>Accounts</T>}>
        <div className="px-3 py-3 sm:px-4">
          {ligada ? (
            <JocaAssistantAccounts environmentId={environmentId} assistantId={assistente.id} />
          ) : (
            <SoComAMaquinaLigada />
          )}
        </div>
      </SettingsSection>

      <SeccaoDasRotinas
        environmentId={environmentId}
        assistantId={assistente.id}
        desligada={!ligada}
      />

      <GastoDoAssistente environmentId={environmentId} assistantId={assistente.id} />

      <SettingsSection id={MEMORIA} title={<T>Memory</T>}>
        <div className="px-3 py-3 sm:px-4">
          <PainelMemoria
            alvo={{ environmentId, scope: { type: "assistant", assistantId: assistente.id } }}
            desligada={!ligada}
          />
        </div>
      </SettingsSection>

      <SettingsSection title={<T>Skills</T>}>
        <div className="px-3 py-3 sm:px-4">
          <SkillsDoAssistente
            environmentId={environmentId}
            assistantId={assistente.id}
            bloqueado={motivo !== null}
            desligada={!ligada}
          />
        </div>
      </SettingsSection>

      <SettingsSection title={<T>What it did on its own</T>}>
        <div className="px-3 py-3 sm:px-4">
          {ligada ? (
            <JocaDoneAlone environmentId={environmentId} assistantId={assistente.id} />
          ) : (
            <SoComAMaquinaLigada />
          )}
        </div>
      </SettingsSection>

      <SeccaoDePassar item={props.item} passagem={passagem} />

      <SettingsSection title={<T>Delete</T>}>
        <SettingsRow
          title={gt`Delete this assistant`}
          description={gt`Its bots and routines stop. Its folder is kept, and you see where.`}
          control={
            <Button
              size="sm"
              variant="destructive-outline"
              disabled={motivo !== null}
              onClick={props.onApagar}
            >
              <T>Delete…</T>
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}

function SoComAMaquinaLigada() {
  return (
    <p className="text-muted-foreground text-sm">
      <T>It shows up here when the machine is on.</T>
    </p>
  );
}

/** For the assistant from before there were several: what came along, or that something is missing. */
function OQueVeioDeAntes(props: { readonly item: AssistenteNaLista; readonly bloqueado: boolean }) {
  const gt = useGT();
  const { environmentId, importacao, assistente } = props.item;
  const { aPedir, falha, pedir } = useImportacao(environmentId);
  if (importacao === null) return null;
  const { canEnd, checks, error, missingMemories = [], step } = importacao;

  if (error === null && canEnd === undefined) {
    if (step !== "done" || checks === null) return null;
    return (
      <p className="px-3 text-sm text-muted-foreground sm:px-4">
        {checks.messages === 0
          ? gt`It brought ${plural(
              { memories: checks.memories },
              {
                one: part`${{ memories: checks.memories }} memory`,
                other: part`${{ memories: checks.memories }} memories`,
              },
            )} and ${plural(
              { routines: checks.routines },
              {
                one: part`${{ routines: checks.routines }} routine`,
                other: part`${{ routines: checks.routines }} routines`,
              },
            )}.`
          : gt`It brought your conversation, ${plural(
              { memories: checks.memories },
              {
                one: part`${{ memories: checks.memories }} memory`,
                other: part`${{ memories: checks.memories }} memories`,
              },
            )} and ${plural(
              { routines: checks.routines },
              {
                one: part`${{ routines: checks.routines }} routine`,
                other: part`${{ routines: checks.routines }} routines`,
              },
            )}.`}
      </p>
    );
  }
  const parado = props.bloqueado || aPedir !== null;
  return (
    <div role="alert" className="flex flex-col items-start gap-2 px-3 text-sm sm:px-4">
      {error === null ? null : (
        <div>
          <p className="font-medium">
            {canEnd === "leave" ? (
              gt`${{ name: assistente.name }} came without everything it had`
            ) : (
              <T>Not everything from before came along. Nothing was deleted.</T>
            )}
          </p>
          <p className="text-xs wrap-anywhere text-muted-foreground">{error}</p>
        </div>
      )}
      {missingMemories.length === 0 || canEnd !== "accept" ? null : (
        <div>
          <p className="font-medium">
            <T>It knew this before, and its memory doesn't have it now</T>
          </p>
          <p className="text-xs text-muted-foreground">
            <T>If you deleted it, leave it as it is.</T>
          </p>
          <ul className="mt-1.5 flex max-h-48 list-disc flex-col gap-1 overflow-auto ps-5 text-xs">
            {missingMemories.map((memoria) => (
              <li key={memoria} dir="auto" className="wrap-anywhere">
                {memoria}
              </li>
            ))}
          </ul>
        </div>
      )}
      {falha === null ? null : (
        <p className="text-xs wrap-anywhere text-destructive-foreground">{falha}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {missingMemories.length === 0 || canEnd !== "accept" ? null : (
          <Button size="sm" disabled={parado} onClick={() => void pedir("bring")}>
            {aPedir === "bring" ? <Spinner /> : null}
            <T>Bring these</T>
          </Button>
        )}
        {error === null ? null : (
          <Button size="sm" variant="outline" disabled={parado} onClick={() => void pedir("check")}>
            {aPedir === "check" ? <Spinner /> : null}
            <T>Check it again</T>
          </Button>
        )}
        {canEnd === undefined ? null : (
          <Button size="sm" variant="ghost" disabled={parado} onClick={() => void pedir(canEnd)}>
            {aPedir === canEnd ? <Spinner /> : null}
            {canEnd === "accept" ? <T>It's fine as it is</T> : <T>Go on without it</T>}
          </Button>
        )}
      </div>
    </div>
  );
}

/** Says which choices were left out, and why. After a conflict there is nothing to resend. */
function NaoFicouGravado(props: {
  readonly conflito: string | null;
  readonly recusadas: ReadonlyArray<JocaRefusedChoice>;
  readonly ocupado: boolean;
  readonly onRepetir: () => void;
  readonly onDesistir: () => void;
}) {
  const gt = useGT();
  const frase = ({ patch, error: reason }: JocaRefusedChoice) =>
    "voice" in patch
      ? gt`The voice wasn't saved: ${{ reason }}`
      : "modelSelection" in patch
        ? gt`The model wasn't saved: ${{ reason }}`
        : gt`When it may talk to you wasn't saved: ${{ reason }}`;
  const frases =
    props.conflito === null
      ? props.recusadas.map(frase)
      : [gt`It wasn't saved: ${{ reason: props.conflito }}`];
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 px-3 py-3 text-sm sm:px-4">
      <div className="min-w-0 flex-1 text-destructive-foreground">
        {frases.map((texto) => (
          <p key={texto}>{texto}</p>
        ))}
      </div>
      <Button size="sm" variant="ghost" disabled={props.ocupado} onClick={props.onDesistir}>
        <T>Discard</T>
      </Button>
      {props.conflito === null ? (
        <Button size="sm" disabled={props.ocupado} onClick={props.onRepetir}>
          <T>Try again</T>
        </Button>
      ) : null}
    </div>
  );
}

function CampoDoNome(props: {
  readonly item: AssistenteNaLista;
  readonly bloqueado: boolean;
  readonly revisao: number;
  readonly onAGravar: (aGravar: boolean) => void;
  readonly onGravada: (revisao: number) => void;
}) {
  const gt = useGT();
  const id = useId();
  const { assistente, environmentId } = props.item;
  const [edicao, setEdicao] = useEdicao(`${chaveDe(props.item)}:nome`);
  const [aGravar, setAGravar] = useState(false);
  const [falha, setFalha] = useState<string | null>(null);
  // The name is saved without the spaces around it, so those never make a difference.
  const { mudou, conflito } = lerEdicao(
    edicao && { ...edicao, texto: edicao.texto.trim() },
    assistente.name,
  );
  const valor = edicao?.texto ?? assistente.name;
  const vazio = valor.trim() === "";

  const gravar = async () => {
    if (!mudou || conflito || aGravar || props.bloqueado || vazio) return;
    setAGravar(true);
    props.onAGravar(true);
    setFalha(null);
    const resultado = await mudarAssistente(environmentId, {
      assistantId: assistente.id,
      baseRevision: props.revisao,
      patch: { name: valor.trim() },
    });
    setAGravar(false);
    props.onAGravar(false);
    if (resultado._tag === "Failure") return setFalha(resultado.error);
    props.onGravada(resultado.value.assistant.revision);
    setEdicao(() => null);
  };

  return (
    <form
      className="flex flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        void gravar();
      }}
    >
      <Label htmlFor={id}>
        <T>Name</T>
      </Label>
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-48 flex-1">
          <Input
            id={id}
            nativeInput
            autoComplete="off"
            maxLength={60}
            value={valor}
            disabled={aGravar}
            onChange={(event) => {
              const texto = event.currentTarget.value;
              setEdicao((anterior) =>
                escrever(
                  anterior?.texto.trim() === assistente.name ? null : anterior,
                  assistente.name,
                  texto,
                ),
              );
            }}
          />
        </div>
        {mudou ? (
          <>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={aGravar}
              onClick={() => {
                setEdicao(() => null);
                setFalha(null);
              }}
            >
              <T>Discard</T>
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={conflito || aGravar || props.bloqueado || vazio}
            >
              {aGravar ? <Spinner /> : null}
              {falha === null ? <T>Save</T> : <T>Try again</T>}
            </Button>
          </>
        ) : null}
      </div>
      {conflito ? (
        <MudouNoutroAparelho
          nova={assistente.name}
          onUsarNova={() => {
            setEdicao(() => null);
            setFalha(null);
          }}
          onFicarComAMinha={() => setEdicao(() => ({ base: assistente.name, texto: valor }))}
        />
      ) : null}
      {falha === null || !mudou ? null : (
        <p role="alert" className="text-sm text-destructive-foreground">
          {gt`It wasn't saved: ${{ reason: falha }}`}
        </p>
      )}
    </form>
  );
}

function CampoDaImagem(props: {
  readonly item: AssistenteNaLista;
  readonly bloqueado: boolean;
  readonly onAGravar: (aGravar: boolean) => void;
  readonly onGravada: (revisao: number) => void;
}) {
  const gt = useGT();
  const { assistente, environmentId } = props.item;
  const [aGravar, setAGravar] = useState(false);
  const [falhou, setFalhou] = useState<{
    readonly ficheiro: File | null;
    readonly razao: string;
  } | null>(null);
  const parado = props.bloqueado || aGravar;

  const gravar = async (ficheiro: File | null) => {
    setAGravar(true);
    props.onAGravar(true);
    setFalhou(null);
    const enviada = ficheiro === null ? null : await enviarImagem(environmentId, ficheiro);
    const resultado =
      enviada?._tag === "Failure"
        ? enviada
        : await mudarImagem(environmentId, {
            assistantId: assistente.id,
            image: enviada?.value ?? null,
          });
    setAGravar(false);
    props.onAGravar(false);
    if (resultado._tag === "Failure") setFalhou({ ficheiro, razao: resultado.error });
    else props.onGravada(resultado.value.assistant.revision);
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium">
        <T>Image</T>
      </span>
      <div className="flex flex-wrap items-center gap-2">
        <BotaoDaImagem disabled={parado} onChange={(ficheiro) => void gravar(ficheiro)} />
        {assistente.image === null ? null : (
          <Button size="sm" variant="ghost" disabled={parado} onClick={() => void gravar(null)}>
            <T>Remove</T>
          </Button>
        )}
        {aGravar ? <Spinner /> : null}
      </div>
      {falhou === null ? null : (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
          <p className="min-w-0 flex-1 text-destructive-foreground">
            {gt`The image wasn't saved: ${{ reason: falhou.razao }}`}
          </p>
          <Button size="sm" disabled={parado} onClick={() => void gravar(falhou.ficheiro)}>
            <T>Try again</T>
          </Button>
        </div>
      )}
    </div>
  );
}
