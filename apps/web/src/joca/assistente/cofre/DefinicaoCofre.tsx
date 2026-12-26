// Joca Studio — COFRE-SRV: «Cofre» nas Definições, a seguir aos limites. A máquina do cofre (esta ou uma
// ligada), o estado, os aparelhos que aprovam pagamentos e os cartões. Os cartões só se gerem na máquina do
// cofre aberta. O formulário nunca guarda o número fora do seu estado local: fechar ou gravar limpa-o, e um
// erro do servidor mostra-se sem repetir o que se escreveu.
import { useAtomValue } from "@effect/atom-react";
import {
  readVaultContents,
  vaultContentsChanged,
  vaultHasContent,
} from "@t3tools/client-runtime/state/joca-cofre";
import type {
  EnvironmentId,
  JocaVaultApprover,
  JocaVaultCard,
  JocaVaultStatus,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../../../components/settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../../components/ui/alert-dialog";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../../../components/ui/select";
import { Spinner } from "../../../components/ui/spinner";
import { useServerConfigs } from "../../../state/entities";
import { useLinkedEnvironments } from "../../../state/peerLinks";
import { localEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { DuasCasas } from "../../cofre/Gemea";
import { DialogoMudar, MudancaAMeio } from "../../cofre/Mudanca";
import { avisarSeFalhou, type Resultado } from "../avisos/rpc";
import { refrescarCasaDoJoca } from "../casa";
import {
  cartaoCurto,
  contagemDoCofre,
  erroDoFormulario,
  podeGerirCartoes,
  rotuloDoEstado,
  semCartoesPorque,
  textoDoErro,
} from "./logica";
import {
  definirCasaDoJoca,
  definirMaquinaDoCofre,
  juntarCartao,
  lerCartoes,
  lerEstadoDoCofre,
  mudarCartao,
  tirarAprovador,
  tirarCartao,
  usePodeMudarCofre,
} from "./rpc";
import { SemAssistente } from "../SemAssistente";

type Lido<A> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: A }
  | { readonly status: "error"; readonly message: string };

const lido = <A,>(resultado: Resultado<A>): Lido<A> =>
  resultado._tag === "Success"
    ? { status: "ready", value: resultado.value }
    : { status: "error", message: resultado.error };

const ESTA_MAQUINA = "this-machine";
// JOCA-CHEFE: sem `maquina.json`; escolher «This machine» grava-o.
const POR_ESCOLHER = "not-chosen";

export function JocaCofreRow() {
  const gt = useGT();
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  const configs = useServerConfigs();
  if (environmentId === null || !configs.get(environmentId)?.jocaWorkspaceRoot) {
    return <SemAssistente title={gt`Vault`} />;
  }
  return (
    <SettingsRow
      title={gt`Vault`}
      description={gt`Only the vault machine keeps passwords and cards. The others ask it over the link.`}
    >
      <Cofre environmentId={environmentId} />
    </SettingsRow>
  );
}

function Cofre(props: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const messages = useMessages();
  const podeMudar = usePodeMudarCofre();
  const ligadas = useLinkedEnvironments(props.environmentId);
  const [estado, setEstado] = useState<Lido<JocaVaultStatus>>({ status: "loading" });
  const [ocupado, setOcupado] = useState(false);
  const [aMudar, setAMudar] = useState<EnvironmentId | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the vault's state from the server when the row shows
  useEffect(() => {
    let atual = true;
    // Read again after an import or a change, for the counts.
    const parar = readVaultContents(
      () =>
        void lerEstadoDoCofre().then((resultado) => {
          if (atual) setEstado(lido(resultado));
        }),
    );
    return () => {
      atual = false;
      parar();
    };
  }, []);

  if (estado.status === "loading") {
    return (
      <div className="flex py-2">
        <Spinner size="sm" />
      </div>
    );
  }
  if (estado.status === "error") {
    return (
      <div className="flex flex-col items-start gap-2 pt-2 text-sm" role="alert">
        <p className="whitespace-pre-wrap text-muted-foreground">{estado.message}</p>
        <Button
          variant="outline"
          size="sm"
          onClick={() => {
            setEstado({ status: "loading" });
            void lerEstadoDoCofre().then((resultado) => setEstado(lido(resultado)));
          }}
        >
          {gt`Try again`}
        </Button>
      </div>
    );
  }

  const status = estado.value;
  const comEstado = async (titulo: string, pedido: Promise<Resultado<JocaVaultStatus>>) => {
    setOcupado(true);
    const resultado = await pedido;
    setOcupado(false);
    if (avisarSeFalhou(titulo, resultado) && resultado._tag === "Success") {
      setEstado({ status: "ready", value: resultado.value });
    }
  };

  // A máquina escolhida aparece mesmo que a ligação tenha saído da lista.
  const maquinas = new Map(ligadas);
  for (const host of [status.host, status.home?.host ?? null]) {
    if (host !== null && !maquinas.has(host.environmentId)) {
      maquinas.set(host.environmentId, host.label);
    }
  }
  const valorDe = (host: JocaVaultStatus["host"], chosen: boolean | undefined) =>
    chosen === false ? POR_ESCOLHER : (host?.environmentId ?? ESTA_MAQUINA);
  const hostDe = (novo: string) =>
    novo === ESTA_MAQUINA ? null : ([...maquinas.keys()].find((id) => id === novo) ?? undefined);
  // JOCA-CASA: servidor antigo sem `home` → a casa é a máquina do cofre.
  const casa = status.home ?? { host: status.host, chosen: status.chosen ?? true };

  const mudarMaquina = (host: EnvironmentId | null) =>
    void comEstado(
      gt`Couldn't save the change`,
      definirMaquinaDoCofre({ host }).then((resultado) => {
        if (resultado._tag === "Success") {
          vaultContentsChanged();
          void refrescarCasaDoJoca();
        }
        return resultado;
      }),
    );
  const { twin } = status;

  return (
    <div className="flex flex-col gap-3 pt-2 text-sm">
      {twin === undefined ? null : (
        <DuasCasas
          twin={twin}
          disabled={!podeMudar || ocupado}
          onUsarAOutra={() => mudarMaquina(twin.machine.environmentId)}
        />
      )}
      <EscolhaDeMaquina
        titulo={gt`The assistant's home`}
        valor={valorDe(casa.host, casa.chosen)}
        maquinas={maquinas}
        disabled={!podeMudar || ocupado}
        onEscolher={(novo) => {
          const host = hostDe(novo);
          if (host === undefined) return;
          void comEstado(
            gt`Couldn't save the change`,
            definirCasaDoJoca({ host }).then((resultado) => {
              if (resultado._tag === "Success") void refrescarCasaDoJoca();
              return resultado;
            }),
          );
        }}
      />
      <EscolhaDeMaquina
        titulo={gt`Vault machine`}
        valor={valorDe(status.host, status.chosen)}
        maquinas={maquinas}
        disabled={!podeMudar || ocupado || (status.move ?? null) !== null}
        onEscolher={(novo) => {
          const host = hostDe(novo);
          if (host === undefined) return;
          // What is inside goes along; an empty vault only changes the machine it points to.
          if (host !== null && status.host === null && vaultHasContent(status)) {
            setAMudar(host);
            return;
          }
          mudarMaquina(host);
        }}
      />
      {status.move === undefined || status.move === null ? null : (
        <MudancaAMeio
          move={status.move}
          podeMudar={podeMudar}
          onMudou={(value) => {
            setEstado({ status: "ready", value });
            vaultContentsChanged();
          }}
        />
      )}
      {status.vaultId === null ? null : (
        <DialogoMudar
          destino={aMudar === null ? null : { id: aMudar, nome: maquinas.get(aMudar) ?? aMudar }}
          status={status}
          vaultId={status.vaultId}
          onFechar={() => {
            setAMudar(null);
            // A move that failed half way shows where it stopped.
            void lerEstadoDoCofre().then((resultado) => setEstado(lido(resultado)));
          }}
          onMudou={(value) => {
            setAMudar(null);
            setEstado({ status: "ready", value });
            vaultContentsChanged();
            void refrescarCasaDoJoca();
          }}
        />
      )}
      <p className="text-muted-foreground">
        {rotuloDoEstado(status, messages)}
        {status.host === null && status.state === "open"
          ? contagemDoCofre(status, messages).flatMap((contagem) => [" · ", contagem])
          : null}
      </p>
      {status.host === null ? (
        <Aprovadores
          approvers={status.approvers}
          podeMudar={podeMudar}
          ocupado={ocupado}
          onTirar={(id) => void comEstado(gt`Couldn't save the change`, tirarAprovador({ id }))}
        />
      ) : null}
      {podeGerirCartoes(status) ? (
        <Cartoes podeMudar={podeMudar} />
      ) : (
        <p className="text-muted-foreground text-xs">{semCartoesPorque(status, messages)}</p>
      )}
    </div>
  );
}

function EscolhaDeMaquina(props: {
  readonly titulo: string;
  readonly valor: string;
  readonly maquinas: ReadonlyMap<EnvironmentId, string>;
  readonly disabled: boolean;
  readonly onEscolher: (novo: string) => void;
}) {
  const gt = useGT();
  const nomeDe = (valor: string) =>
    valor === POR_ESCOLHER
      ? gt`Not chosen yet`
      : valor === ESTA_MAQUINA
        ? gt`This machine`
        : ([...props.maquinas].find(([id]) => id === valor)?.[1] ?? valor);
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-48">{props.titulo}</span>
      <Select
        value={props.valor}
        disabled={props.disabled}
        onValueChange={(novo) => {
          if (novo === props.valor || typeof novo !== "string") return;
          props.onEscolher(novo);
        }}
      >
        <SelectTrigger size="sm" className="w-full sm:w-56" aria-label={props.titulo}>
          <SelectValue>{nomeDe(props.valor)}</SelectValue>
        </SelectTrigger>
        <SelectPopup align="start" alignItemWithTrigger={false}>
          <SelectItem hideIndicator value={ESTA_MAQUINA}>
            {gt`This machine`}
          </SelectItem>
          {[...props.maquinas].map(([id, nome]) => (
            <SelectItem key={id} hideIndicator value={id}>
              {nome}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

function Aprovadores(props: {
  readonly approvers: ReadonlyArray<JocaVaultApprover>;
  readonly podeMudar: boolean;
  readonly ocupado: boolean;
  readonly onTirar: (id: string) => void;
}) {
  const gt = useGT();
  return (
    <div className="flex flex-col gap-1">
      <p className="font-medium">{gt`Devices that approve payments`}</p>
      {props.approvers.length === 0 ? null : (
        <ul className="flex flex-col gap-1">
          {props.approvers.map((aprovador) => (
            <li key={aprovador.id} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 wrap-anywhere">
                {aprovador.platform === "desktop" ? gt`This computer` : aprovador.label}
              </span>
              {/* O computador vem do arranque da app: só os telemóveis se tiram daqui. */}
              {props.podeMudar && aprovador.platform !== "desktop" ? (
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={props.ocupado}
                  onClick={() => props.onTirar(aprovador.id)}
                >
                  {gt`Remove device`}
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A card has no old versions: it only goes after the person says which one, once more. */
export function TirarCartao(props: {
  readonly nome: string;
  readonly disabled: boolean;
  readonly onTirar: () => void;
}) {
  const gt = useGT();
  const [aConfirmar, setAConfirmar] = useState(false);
  return (
    <>
      <Button
        variant="ghost"
        size="xs"
        disabled={props.disabled}
        onClick={() => setAConfirmar(true)}
      >
        {gt`Remove card`}
      </Button>
      <AlertDialog open={aConfirmar} onOpenChange={setAConfirmar}>
        {aConfirmar ? (
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Remove this card?`}</AlertDialogTitle>
              <AlertDialogDescription>
                <span className="block wrap-anywhere" data-joca-sem-traducao>
                  {props.nome}
                </span>
                <span className="block">{gt`This can't be undone.`}</span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose
                render={<Button variant="outline" />}
              >{gt`Cancel`}</AlertDialogClose>
              <Button
                variant="destructive"
                onClick={() => {
                  setAConfirmar(false);
                  props.onTirar();
                }}
              >
                {gt`Remove card`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        ) : null}
      </AlertDialog>
    </>
  );
}

function Cartoes(props: { readonly podeMudar: boolean }) {
  const gt = useGT();
  const [lista, setLista] = useState<Lido<ReadonlyArray<JocaVaultCard>>>({ status: "loading" });
  // `null` = fechado; "novo" = juntar; um cartão = mudar esse.
  const [aberto, setAberto] = useState<JocaVaultCard | "novo" | null>(null);
  const [ocupado, setOcupado] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the saved cards (name, brand, last 4) from the server when the row shows
  useEffect(() => {
    let atual = true;
    const parar = readVaultContents(
      () =>
        void lerCartoes().then((resultado) => {
          if (!atual) return;
          setLista(
            resultado._tag === "Success"
              ? { status: "ready", value: resultado.value.cards }
              : { status: "error", message: resultado.error },
          );
        }),
    );
    return () => {
      atual = false;
      parar();
    };
  }, []);

  // The counts, this list and the spending limits read the vault again.
  const gravado = () => {
    setAberto(null);
    vaultContentsChanged();
  };

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2">
        <p className="flex-1 font-medium">{gt`Cards`}</p>
        {props.podeMudar && aberto === null ? (
          <Button variant="outline" size="xs" onClick={() => setAberto("novo")}>
            {gt`Add card`}
          </Button>
        ) : null}
      </div>
      {lista.status === "loading" ? <Spinner size="sm" /> : null}
      {lista.status === "error" ? (
        <p className="text-muted-foreground text-xs" role="alert">
          {lista.message}
        </p>
      ) : null}
      {lista.status === "ready" ? (
        <ul className="flex flex-col gap-1">
          {lista.value.map((card) => {
            const nome =
              card.label === "" ? cartaoCurto(card) : `${card.label} · ${cartaoCurto(card)}`;
            return (
              <li key={card.id} className="flex flex-wrap items-center gap-2">
                <span className="min-w-0 flex-1 wrap-anywhere">{nome}</span>
                {props.podeMudar && aberto === null ? (
                  <>
                    <Button variant="ghost" size="xs" onClick={() => setAberto(card)}>
                      {gt`Change card`}
                    </Button>
                    <TirarCartao
                      nome={nome}
                      disabled={ocupado}
                      onTirar={async () => {
                        setOcupado(true);
                        const resultado = await tirarCartao({ id: card.id });
                        setOcupado(false);
                        if (avisarSeFalhou(gt`Couldn't save the change`, resultado)) gravado();
                      }}
                    />
                  </>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {aberto === null ? null : (
        <FormularioCartao
          card={aberto === "novo" ? null : aberto}
          onFechar={() => setAberto(null)}
          onGravado={gravado}
        />
      )}
    </div>
  );
}

const VAZIO = { label: "", holder: "", number: "", expMonth: "", expYear: "", cvc: "" };

/**
 * Juntar ou mudar um cartão. Ao mudar, número, titular e CVC em branco ficam como estão (o servidor nunca
 * os devolve). Fechar desmonta o formulário e o estado vai com ele; gravar limpa antes de fechar.
 */
function FormularioCartao(props: {
  readonly card: JocaVaultCard | null;
  readonly onFechar: () => void;
  readonly onGravado: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const { card } = props;
  const [campos, setCampos] = useState(
    card === null
      ? VAZIO
      : {
          ...VAZIO,
          label: card.label,
          expMonth: String(card.expMonth).padStart(2, "0"),
          expYear: String(card.expYear),
        },
  );
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const mudar = (campo: keyof typeof VAZIO) => (event: { target: { value: string } }) =>
    setCampos((anterior) => ({ ...anterior, [campo]: event.target.value }));

  const fechar = () => {
    setCampos(VAZIO);
    props.onFechar();
  };

  const gravar = async () => {
    const opcional = (valor: string) => (valor.trim() === "" ? undefined : valor);
    const formaErrada =
      card === null
        ? erroDoFormulario(campos)
        : erroDoFormulario({
            ...(opcional(campos.number) === undefined ? {} : { number: campos.number }),
            expMonth: campos.expMonth,
            expYear: campos.expYear,
            ...(opcional(campos.cvc) === undefined ? {} : { cvc: campos.cvc }),
          });
    if (formaErrada !== null) {
      setErro(textoDoErro(formaErrada, messages));
      return;
    }
    setErro(null);
    setOcupado(true);
    const resultado: Resultado<unknown> =
      card === null
        ? await juntarCartao(campos)
        : await mudarCartao({
            id: card.id,
            label: campos.label,
            expMonth: campos.expMonth,
            expYear: campos.expYear,
            ...(opcional(campos.holder) === undefined ? {} : { holder: campos.holder }),
            ...(opcional(campos.number) === undefined ? {} : { number: campos.number }),
            ...(opcional(campos.cvc) === undefined ? {} : { cvc: campos.cvc }),
          });
    setOcupado(false);
    if (avisarSeFalhou(gt`Couldn't save the change`, resultado)) {
      setCampos(VAZIO);
      props.onGravado();
    }
  };

  const campo = (
    nome: keyof typeof VAZIO,
    rotulo: string,
    extra: { readonly type?: string; readonly inputMode?: "numeric"; readonly className?: string },
  ) => (
    <label className="flex flex-col gap-1">
      <span className="text-muted-foreground text-xs">{rotulo}</span>
      <Input
        size="sm"
        autoComplete="off"
        spellCheck={false}
        className={extra.className}
        type={extra.type ?? "text"}
        inputMode={extra.inputMode}
        value={campos[nome]}
        disabled={ocupado}
        onChange={mudar(nome)}
      />
    </label>
  );

  return (
    <form
      autoComplete="off"
      className="flex flex-col gap-2 rounded-md border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void gravar();
      }}
    >
      <div className="flex flex-wrap gap-2">
        {campo("label", gt`Name`, { className: "w-40" })}
        {campo("holder", gt`Cardholder`, { className: "w-56" })}
      </div>
      <div className="flex flex-wrap gap-2">
        {campo("number", gt`Card number`, { inputMode: "numeric", className: "w-56" })}
        {campo("expMonth", gt`Expiry month`, { inputMode: "numeric", className: "w-20" })}
        {campo("expYear", gt`Expiry year`, { inputMode: "numeric", className: "w-24" })}
        {campo("cvc", gt`Security code (CVC)`, {
          type: "password",
          inputMode: "numeric",
          className: "w-24",
        })}
      </div>
      {erro === null ? null : (
        <p className="text-destructive-foreground text-xs" role="alert">
          {erro}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" size="xs" disabled={ocupado} onClick={fechar}>
          {gt`Cancel`}
        </Button>
        <Button type="submit" size="xs" disabled={ocupado}>
          {gt`Save`}
        </Button>
      </div>
    </form>
  );
}
