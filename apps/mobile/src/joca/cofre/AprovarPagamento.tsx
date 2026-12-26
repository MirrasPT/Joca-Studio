// Joca Studio (COFRE-SRV): aprovar um pagamento no telemóvel. Os factos vêm do pedido gravado no servidor
// (`joca.paymentRead`); «Aprovar com impressão digital» lê a chave com biometria, assina o desafio e manda a
// prova. Recusar não pede biometria. Nada decide sem o toque do dono neste ecrã.
import type { EnvironmentId, JocaPaymentView } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { formatarQuando } from "../avisos/logica";
import { assinarAprovacao } from "./aprovador";
import { textoDoPagamento } from "./logica";
import { decidirPagamento, lerPagamento } from "./rpc";

type Lido =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly view: JocaPaymentView }
  | { readonly status: "error"; readonly message: string };

export function AprovarPagamento(props: {
  readonly environmentId: EnvironmentId;
  readonly paymentId: string;
  readonly onFechar: () => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [lido, setLido] = useState<Lido>({ status: "loading" });
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the saved payment request from the server when the screen opens
  useEffect(() => {
    let atual = true;
    void lerPagamento(props.environmentId, { paymentId: props.paymentId }).then((resultado) => {
      if (!atual) return;
      setLido(
        resultado._tag === "Success"
          ? { status: "ready", view: resultado.value }
          : { status: "error", message: resultado.error },
      );
    });
    return () => {
      atual = false;
    };
  }, [props.environmentId, props.paymentId]);

  if (lido.status !== "ready") {
    return (
      <View className="gap-2 rounded-xl border border-border p-3">
        <Text className="text-sm text-foreground-muted">
          {lido.status === "loading" ? gt`Loading…` : lido.message}
        </Text>
      </View>
    );
  }
  const { view } = lido;
  const texto = textoDoPagamento(view, messages);

  const decidir = async (decision: "approve" | "decline") => {
    setOcupado(true);
    setErro(null);
    try {
      let proof: { readonly deviceId: string; readonly signature: string } | undefined;
      if (decision === "approve") {
        if (view.challenge === null) return;
        const assinado = await assinarAprovacao(props.environmentId, view.challenge);
        if (!assinado.ok) {
          setErro(`${gt`Couldn't approve`}: ${assinado.error}`);
          return;
        }
        proof = assinado.proof;
      }
      const resultado = await decidirPagamento(props.environmentId, {
        paymentId: view.paymentId,
        decision,
        ...(proof === undefined ? {} : { proof }),
      });
      if (resultado._tag === "Failure") setErro(`${gt`Couldn't approve`}: ${resultado.error}`);
      else setLido({ status: "ready", view: resultado.value });
    } finally {
      setOcupado(false);
    }
  };

  const aberto = view.state === "asked" && view.challenge !== null;
  const fechado =
    view.state === "paid"
      ? gt`Submitted`
      : view.state === "uncertain"
        ? gt`Uncertain: check the order.`
        : view.state === "declined"
          ? gt`Declined`
          : view.state === "expired"
            ? gt`Expired`
            : view.state === "approved"
              ? gt`Approved`
              : view.state === "asked"
                ? null
                : gt`Couldn't approve`;

  return (
    <View className="gap-2 rounded-xl border border-border p-3">
      <Text className="text-xs text-foreground-muted">{gt`Approve payment`}</Text>
      <Text className="text-base font-t3-medium text-foreground">{texto.titulo}</Text>
      <Text className="text-sm text-foreground">
        {gt`Card`}: {texto.cartao}
      </Text>
      <Text className="text-sm text-foreground">{texto.destinos}</Text>
      <Text className="text-xs text-foreground-muted">{texto.loja}</Text>
      {fechado === null ? (
        <Text className="text-xs text-foreground-muted">
          {gt`Expires ${{ time: formatarQuando(view.expiresAt) }}`}
        </Text>
      ) : (
        <Text className="text-sm text-foreground">{fechado}</Text>
      )}
      {erro === null ? null : (
        <Text className="text-sm text-danger-foreground" accessibilityRole="alert">
          {erro}
        </Text>
      )}
      <View className="flex-row flex-wrap justify-end gap-2">
        <Button label={gt`Close`} size="compact" disabled={ocupado} onPress={props.onFechar} />
        {aberto ? (
          <>
            <Button
              label={gt`Decline`}
              size="compact"
              disabled={ocupado}
              onPress={() => void decidir("decline")}
            />
            <Button
              label={gt`Approve with fingerprint`}
              size="compact"
              tone="primary"
              disabled={ocupado}
              onPress={() => void decidir("approve")}
            />
          </>
        ) : null}
      </View>
    </View>
  );
}
