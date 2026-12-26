// Joca Studio — REG: «Limites de gasto» nas Definições, a seguir às regras. Por cartão guardado: máximo
// por pagamento, máximo por mês e moeda; sem os dois limites o cartão fica inativo. Os cartões chegam
// com a onda 3; até lá o servidor diz que não há (`cardsAvailable: false`).
import { useAtomValue } from "@effect/atom-react";
import { readVaultContents } from "@t3tools/client-runtime/state/joca-cofre";
import type { JocaCardSpend, JocaSpendLimitsSnapshot } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../../../components/settings/settingsLayout";
import { Button } from "../../../components/ui/button";
import { Input } from "../../../components/ui/input";
import { Spinner } from "../../../components/ui/spinner";
import { useServerConfigs } from "../../../state/entities";
import { ambienteDoJocaAtom } from "../casa";
import { avisarSeFalhou, type Resultado } from "../avisos/rpc";
import { formatarValor, minorParaTexto, textoParaMinor } from "./logica";
import { definirLimites, lerLimites, usePodeDefinirLimites } from "./rpc";

type Estado =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly snapshot: JocaSpendLimitsSnapshot }
  | { readonly status: "error"; readonly message: string };

const lido = (resultado: Resultado<JocaSpendLimitsSnapshot>): Estado =>
  resultado._tag === "Success"
    ? { status: "ready", snapshot: resultado.value }
    : { status: "error", message: resultado.error };

const MOEDAS: ReadonlySet<string> = new Set(Intl.supportedValuesOf("currency"));

export function JocaLimitesRow() {
  const gt = useGT();
  const environmentId = useAtomValue(ambienteDoJocaAtom);
  const configs = useServerConfigs();
  if (environmentId === null || !configs.get(environmentId)?.jocaWorkspaceRoot) return null;
  return (
    <SettingsRow title={gt`Spending limits`}>
      <Limites />
    </SettingsRow>
  );
}

export function Limites({ ler = lerLimites }: { readonly ler?: typeof lerLimites }) {
  const gt = useGT();
  const [estado, setEstado] = useState<Estado>({ status: "loading" });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the cards' spending limits from the server when the row shows
  useEffect(() => {
    let atual = true;
    // Read again when a card is added, changed or removed.
    const parar = readVaultContents(
      () =>
        void ler().then((resultado) => {
          if (atual) setEstado(lido(resultado));
        }),
    );
    return () => {
      atual = false;
      parar();
    };
  }, [ler]);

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
            void ler().then((resultado) => setEstado(lido(resultado)));
          }}
        >
          {gt`Try again`}
        </Button>
      </div>
    );
  }

  const { snapshot } = estado;
  if (!snapshot.cardsAvailable || snapshot.cards.length === 0) {
    return <p className="pt-2 text-muted-foreground text-sm">{gt`No saved cards yet.`}</p>;
  }
  return (
    <ul className="flex flex-col gap-3 pt-2">
      {snapshot.cards.map((card) => (
        <CartaoLimites
          key={card.cardId}
          card={card}
          onSnapshot={(novo) => setEstado({ status: "ready", snapshot: novo })}
        />
      ))}
    </ul>
  );
}

function CartaoLimites(props: {
  readonly card: JocaCardSpend;
  readonly onSnapshot: (snapshot: JocaSpendLimitsSnapshot) => void;
}) {
  const gt = useGT();
  const podeDefinir = usePodeDefinirLimites();
  const { card } = props;
  const [moeda, setMoeda] = useState(card.limits?.currency ?? "EUR");
  const [porPagamento, setPorPagamento] = useState(
    card.limits === null ? "" : minorParaTexto(card.limits.perPaymentMinor, card.limits.currency),
  );
  const [porMes, setPorMes] = useState(
    card.limits === null ? "" : minorParaTexto(card.limits.perMonthMinor, card.limits.currency),
  );
  const [ocupado, setOcupado] = useState(false);

  const moedaValida = MOEDAS.has(moeda);
  const pagamentoMinor = moedaValida ? textoParaMinor(porPagamento, moeda) : null;
  const mesMinor = moedaValida ? textoParaMinor(porMes, moeda) : null;
  const moedaDoGasto = card.limits?.currency ?? moeda;

  const enviar = async (limits: Parameters<typeof definirLimites>[0]["limits"]) => {
    setOcupado(true);
    const resultado = await definirLimites({ cardId: card.cardId, limits });
    setOcupado(false);
    if (avisarSeFalhou(gt`Couldn't save the change`, resultado) && resultado._tag === "Success") {
      if (limits === null) {
        setPorPagamento("");
        setPorMes("");
      }
      props.onSnapshot(resultado.value);
    }
  };

  return (
    <li
      className="flex flex-col gap-2 rounded-md border border-border p-3 text-sm"
      aria-label={card.label}
    >
      <p className="font-medium wrap-anywhere">
        {card.label}
        {card.last4 === null ? null : ` · •••• ${card.last4}`}
      </p>
      {card.active ? null : (
        <p className="text-muted-foreground text-xs">
          {gt`Inactive: set both limits to use this card.`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{gt`Per payment`}</span>
          <Input
            size="sm"
            inputMode="decimal"
            className="w-28"
            value={porPagamento}
            disabled={!podeDefinir || ocupado}
            onChange={(event) => setPorPagamento(event.target.value)}
          />
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{gt`Per month`}</span>
          <Input
            size="sm"
            inputMode="decimal"
            className="w-28"
            value={porMes}
            disabled={!podeDefinir || ocupado}
            onChange={(event) => setPorMes(event.target.value)}
          />
        </label>
        <label className="flex items-center gap-2">
          <span className="text-muted-foreground">{gt`Currency`}</span>
          <Input
            size="sm"
            className="w-20"
            maxLength={3}
            value={moeda}
            disabled={!podeDefinir || ocupado}
            onChange={(event) => setMoeda(event.target.value.toUpperCase())}
          />
        </label>
      </div>
      {moeda.length === 3 && !moedaValida ? (
        <p className="text-destructive-foreground text-xs" role="alert">
          {gt`The currency ${{ currency: moeda }} doesn't exist. Use a code such as EUR or USD.`}
        </p>
      ) : null}
      <p className="text-muted-foreground text-xs">
        {gt`Spent this month: ${{ amount: formatarValor(card.spentThisMonthMinor, moedaDoGasto) }}`}
        {card.pausedCount > 0 ? ` · ${gt`${{ count: card.pausedCount }} paused`}` : null}
      </p>
      {podeDefinir ? (
        <div className="flex justify-end gap-2">
          {card.limits === null ? null : (
            <Button variant="ghost" size="xs" disabled={ocupado} onClick={() => void enviar(null)}>
              {gt`Remove limits`}
            </Button>
          )}
          <Button
            size="xs"
            disabled={ocupado || pagamentoMinor === null || mesMinor === null}
            onClick={() => {
              if (pagamentoMinor === null || mesMinor === null) return;
              void enviar({
                currency: moeda,
                perPaymentMinor: pagamentoMinor,
                perMonthMinor: mesMinor,
              });
            }}
          >
            {gt`Save`}
          </Button>
        </div>
      ) : null}
    </li>
  );
}
