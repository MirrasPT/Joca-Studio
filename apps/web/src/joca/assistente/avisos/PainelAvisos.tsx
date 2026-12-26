// Joca Studio — ROT: a lista dos avisos do JOCA, ao vivo. Ao abrir, os «feito» por ver passam a vistos;
// os «precisa de ti» só saem de abertos com uma decisão do dono ou ao expirar.
import { maquinaDoAviso } from "@t3tools/client-runtime/state/joca-notificacoes";
import type { JocaNotice } from "@t3tools/contracts";
import { DECISOES_DO_BOTAO, idDaNotificacao, pedidoDoAviso } from "@t3tools/shared/jocaAvisos";
import { useGT } from "gt-react";
import { useEffect, useRef, useState } from "react";

import { Button } from "../../../components/ui/button";
import { Spinner } from "../../../components/ui/spinner";
import { CartaoAviso } from "./CartaoAviso";
import { avisarSeFalhou, decidirAviso, marcarVistos, useAvisosDoJoca, votarPonto } from "./rpc";

export function PainelAvisos(props: {
  readonly onAbrir: (target: NonNullable<JocaNotice["target"]>) => void;
}) {
  const gt = useGT();
  const avisos = useAvisosDoJoca();
  const [ocupado, setOcupado] = useState(false);
  const pedidos = useRef(new Set<string>());
  const notices = avisos.data?.notices;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- tells the server the owner has now seen the "done" notices on screen
  useEffect(() => {
    const porVer = (notices ?? [])
      .filter(
        (notice) =>
          notice.kind !== "needsYou" &&
          notice.status === "open" &&
          !pedidos.current.has(idDaNotificacao(notice.maquina, notice.id)),
      )
      .slice(0, 100);
    if (porVer.length === 0) return;
    for (const notice of porVer) pedidos.current.add(idDaNotificacao(notice.maquina, notice.id));
    void marcarVistos(porVer).then((resultado) => {
      if (resultado._tag === "Failure") {
        console.error("[joca-avisos] noticesMarkSeen failed", resultado.error);
        for (const nome of resultado.falhados) pedidos.current.delete(nome);
      }
    });
  }, [notices]);

  const agir = async (
    titulo: string,
    acao: () => Promise<Parameters<typeof avisarSeFalhou>[1]>,
  ) => {
    setOcupado(true);
    const feito = avisarSeFalhou(titulo, await acao());
    setOcupado(false);
    return feito;
  };

  if (avisos.error !== null && notices === undefined) {
    return (
      <div className="flex flex-col items-start gap-2 text-sm" role="alert">
        <p className="font-medium">{gt`Couldn't read the notices`}</p>
        <p className="whitespace-pre-wrap text-muted-foreground">{avisos.error}</p>
        <Button variant="outline" size="sm" onClick={avisos.refresh}>
          {gt`Try again`}
        </Button>
      </div>
    );
  }
  if (notices === undefined) {
    return (
      <div className="flex justify-center py-6">
        <Spinner size="md" />
      </div>
    );
  }
  if (notices.length === 0) {
    return <p className="py-4 text-center text-muted-foreground text-sm">{gt`No notices yet.`}</p>;
  }
  return (
    <ul className="flex flex-col gap-2">
      {notices.map((notice) => (
        <CartaoAviso
          key={idDaNotificacao(maquinaDoAviso(notice), notice.id)}
          notice={notice}
          ocupado={ocupado}
          onDecidir={(botao, como) =>
            agir(gt`Couldn't decide this notice`, () =>
              decidirAviso(
                {
                  id: notice.id,
                  seen: pedidoDoAviso(notice),
                  ...DECISOES_DO_BOTAO[botao],
                  ...como,
                },
                notice.maquina,
              ),
            )
          }
          onVotar={(pointId, vote) =>
            void agir(gt`Couldn't save the change`, () =>
              votarPonto({ id: notice.id, pointId, vote }, notice.maquina),
            )
          }
          onAbrir={props.onAbrir}
        />
      ))}
    </ul>
  );
}
