// Joca Studio — COFRE-SRV: a decisão de um aviso de pagamento ou de inscrição de aparelho. Os factos vêm do
// pedido gravado no servidor (`joca.paymentRead`/`joca.approverRead`), não do texto do aviso. Aprovar = a
// biometria do computador e a assinatura do desafio; recusar não pede nada. Sem ponte (browser comum) só recusa.
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  JocaApproverEnrollmentView,
  JocaPaymentView,
} from "@t3tools/contracts";
import { idDaNotificacao, lerIdDaNotificacao } from "@t3tools/shared/jocaAvisos";
import { useGT, useMessages } from "gt-react";
import { useEffect, useState } from "react";

import { Button } from "../../../components/ui/button";
import { Spinner } from "../../../components/ui/spinner";
import { localEnvironmentIdAtom } from "../../../state/primaryEnvironment";
import { type BiometriaCofre, ponteDeAprovacao } from "../../cofre/ponte";
import { formatarQuando } from "../avisos/logica";
import { avisarSeFalhou, type Resultado } from "../avisos/rpc";
import { ambienteDoJocaAtom } from "../casa";
import { aprovarNoComputador } from "./aprovar";
import { podeAprovarAqui, rotuloDoPagamento } from "./logica";
import {
  decidirInscricao,
  decidirPagamento,
  lerInscricao,
  lerPagamento,
  usePodeDecidirNoCofre,
} from "./rpc";

type Lido<A> =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: A }
  | { readonly status: "error"; readonly message: string };

const lido = <A,>(resultado: Resultado<A>): Lido<A> =>
  resultado._tag === "Success"
    ? { status: "ready", value: resultado.value }
    : { status: "error", message: resultado.error };

/** Lê o pedido gravado quando o aviso aparece; `ler` é uma função de módulo, fixa para o mesmo `chave`. */
function useLido<A>(chave: string, ler: (chave: string) => Promise<Resultado<A>>) {
  const [estado, setEstado] = useState<Lido<A>>({ status: "loading" });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the saved request from the server when the notice shows
  useEffect(() => {
    let atual = true;
    void ler(chave).then((resultado) => {
      if (atual) setEstado(lido(resultado));
    });
    return () => {
      atual = false;
    };
  }, [chave, ler]);
  return [estado, setEstado] as const;
}

// The key carries the machine: two can hold the same request id.
const lerPagamentoPorChave = (chave: string) => {
  const { maquina, id } = lerIdDaNotificacao(chave);
  return lerPagamento({ paymentId: id }, maquina as EnvironmentId | undefined);
};
const lerInscricaoPorChave = (chave: string) => {
  const { maquina, id } = lerIdDaNotificacao(chave);
  return lerInscricao({ enrollmentId: id }, maquina as EnvironmentId | undefined);
};

/** A biometria do computador; `null` enquanto pergunta ou quando não há ponte. */
function useBiometria(): BiometriaCofre | null {
  const [biometria, setBiometria] = useState<BiometriaCofre | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the desktop app whether Touch ID or Windows Hello can sign here
  useEffect(() => {
    const ponte = ponteDeAprovacao();
    if (ponte === undefined) return;
    let atual = true;
    void ponte.jocaBiometrics().then(
      (valor) => {
        if (atual) setBiometria(valor);
      },
      () => {
        if (atual) setBiometria({ available: false, kind: null });
      },
    );
    return () => {
      atual = false;
    };
  }, []);
  return biometria;
}

/** O botão de aprovar com o nome da biometria, ou a frase que diz porque não há botão. */
function Aprovacao(props: {
  readonly rotulo: "payment" | "device";
  readonly maquina: EnvironmentId | undefined;
  readonly ocupado: boolean;
  readonly onAprovar: () => void;
}) {
  const gt = useGT();
  const biometria = useBiometria();
  // MOVEL-JOCA: a chave do aprovador vive na máquina do cofre; noutro computador não há o que assinar.
  const casa = useAtomValue(ambienteDoJocaAtom);
  const casaEAqui = (props.maquina ?? casa) === useAtomValue(localEnvironmentIdAtom);
  if (!podeAprovarAqui(ponteDeAprovacao(), casaEAqui)) {
    return (
      <p className="text-muted-foreground text-xs">
        {casaEAqui
          ? gt`Approve in the desktop app or on the phone.`
          : gt`Approve in the vault computer's app or on the phone.`}
      </p>
    );
  }
  if (biometria === null) return <Spinner size="sm" />;
  if (!biometria.available) {
    return (
      <p className="text-muted-foreground text-xs">
        {gt`No biometrics on this device, so it can't approve payments.`}
      </p>
    );
  }
  const texto =
    props.rotulo === "device"
      ? gt`Authorise`
      : biometria.kind === "touchId"
        ? gt`Approve with Touch ID`
        : biometria.kind === "windowsHello"
          ? gt`Approve with Windows Hello`
          : gt`Approve`;
  return (
    <Button size="xs" disabled={props.ocupado} onClick={props.onAprovar}>
      {texto}
    </Button>
  );
}

export function CartaoPagamento(props: {
  readonly paymentId: string;
  readonly maquina: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const messages = useMessages();
  const podeDecidir = usePodeDecidirNoCofre(props.maquina);
  const [estado, setEstado] = useLido(
    idDaNotificacao(props.maquina, props.paymentId),
    lerPagamentoPorChave,
  );
  const [ocupado, setOcupado] = useState(false);

  if (estado.status === "loading") return <Spinner size="sm" />;
  if (estado.status === "error") {
    return <p className="text-muted-foreground text-xs">{estado.message}</p>;
  }
  const view: JocaPaymentView = estado.value;

  const decidir = async (decision: "approve" | "decline") => {
    setOcupado(true);
    try {
      let proof: { readonly deviceId: string; readonly signature: string } | undefined;
      if (decision === "approve") {
        if (view.challenge === null) return;
        const assinado = await aprovarNoComputador(view.challenge);
        if (!assinado.ok) {
          avisarSeFalhou(gt`Couldn't approve`, { _tag: "Failure", error: assinado.error });
          return;
        }
        proof = assinado.proof;
      }
      const resultado = await decidirPagamento(
        { paymentId: view.paymentId, decision, ...(proof === undefined ? {} : { proof }) },
        props.maquina,
      );
      if (avisarSeFalhou(gt`Couldn't approve`, resultado) && resultado._tag === "Success") {
        setEstado({ status: "ready", value: resultado.value });
      }
    } finally {
      setOcupado(false);
    }
  };

  const fechado = rotuloDoPagamento(view.state, messages);
  return (
    <div className="flex flex-col gap-2 rounded-sm bg-muted/40 p-2">
      <p className="font-medium">
        {gt`${{ amount: view.amountText }} on ${{ host: view.pageHost }}`}
      </p>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-xs">
        <dt className="text-muted-foreground">{gt`Card`}</dt>
        <dd className="wrap-anywhere">
          {view.card.label === ""
            ? `${view.card.brand} ••${view.card.last4}`
            : `${view.card.label} · ${view.card.brand} ••${view.card.last4}`}
        </dd>
      </dl>
      <p className="text-xs wrap-anywhere">
        {gt`Card details go to: ${{ origins: view.destinations.join(", ") }}`}
      </p>
      <p className="text-muted-foreground text-xs wrap-anywhere">
        {gt`Shop named by the assistant: ${{ name: view.merchant }}`}
      </p>
      {fechado === null ? (
        <>
          <p className="text-muted-foreground text-xs">
            {gt`Expires ${{ time: formatarQuando(view.expiresAt) }}`}
          </p>
          {podeDecidir ? (
            <div className="flex flex-wrap items-center justify-end gap-2">
              <Button
                variant="outline"
                size="xs"
                disabled={ocupado}
                onClick={() => void decidir("decline")}
              >
                {gt`Decline`}
              </Button>
              {view.challenge === null ? null : (
                <Aprovacao
                  rotulo="payment"
                  maquina={props.maquina}
                  ocupado={ocupado}
                  onAprovar={() => void decidir("approve")}
                />
              )}
            </div>
          ) : null}
        </>
      ) : (
        <p className="text-muted-foreground text-xs">{fechado}</p>
      )}
    </div>
  );
}

export function CartaoAparelho(props: {
  readonly enrollmentId: string;
  readonly maquina: EnvironmentId | undefined;
}) {
  const gt = useGT();
  const podeDecidir = usePodeDecidirNoCofre(props.maquina);
  const chave = idDaNotificacao(props.maquina, props.enrollmentId);
  const [estado, setEstado] = useLido(chave, lerInscricaoPorChave);
  const [ocupado, setOcupado] = useState(false);

  if (estado.status === "loading") return <Spinner size="sm" />;
  if (estado.status === "error") {
    return <p className="text-muted-foreground text-xs">{estado.message}</p>;
  }
  const view: JocaApproverEnrollmentView = estado.value;

  const decidir = async (decision: "approve" | "decline") => {
    setOcupado(true);
    try {
      let proof: { readonly deviceId: string; readonly signature: string } | undefined;
      if (decision === "approve") {
        if (view.challenge === null) return;
        const assinado = await aprovarNoComputador(view.challenge);
        if (!assinado.ok) {
          avisarSeFalhou(gt`Couldn't approve`, { _tag: "Failure", error: assinado.error });
          return;
        }
        proof = assinado.proof;
      }
      const resultado = await decidirInscricao(
        { enrollmentId: view.enrollmentId, decision, ...(proof === undefined ? {} : { proof }) },
        props.maquina,
      );
      // A resposta é o estado do cofre; a inscrição lê-se outra vez para mostrar como ficou.
      if (avisarSeFalhou(gt`Couldn't approve`, resultado))
        setEstado(lido(await lerInscricaoPorChave(chave)));
    } finally {
      setOcupado(false);
    }
  };

  if (view.state !== "open") {
    return (
      <p className="text-muted-foreground text-xs">
        {view.state === "approved"
          ? gt`Approved`
          : view.state === "declined"
            ? gt`Declined`
            : gt`Expired`}
      </p>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <p className="text-muted-foreground text-xs">
        {gt`Expires ${{ time: formatarQuando(view.expiresAt) }}`}
      </p>
      {podeDecidir ? (
        <div className="flex flex-wrap items-center justify-end gap-2">
          <Button
            variant="outline"
            size="xs"
            disabled={ocupado}
            onClick={() => void decidir("decline")}
          >
            {gt`Decline`}
          </Button>
          {view.challenge === null ? null : (
            <Aprovacao
              rotulo="device"
              maquina={props.maquina}
              ocupado={ocupado}
              onAprovar={() => void decidir("approve")}
            />
          )}
        </div>
      ) : null}
    </div>
  );
}
