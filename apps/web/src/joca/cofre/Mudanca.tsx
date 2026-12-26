// Joca Studio — mudar o cofre para outra máquina ligada. A origem só o larga depois de a outra confirmar que o
// tem; até lá diz em que ponto está e deixa parar.
import type { EnvironmentId, JocaVaultStatus } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { useState } from "react";

import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "~/components/ui/alert-dialog";
import { Button } from "~/components/ui/button";

import { cancelarMudanca, mudarCofre } from "./rpc";

export function DialogoMudar(props: {
  readonly destino: { readonly id: EnvironmentId; readonly nome: string } | null;
  readonly status: JocaVaultStatus;
  readonly vaultId: string;
  readonly onFechar: () => void;
  readonly onMudou: (status: JocaVaultStatus) => void;
}) {
  const { destino } = props;
  return (
    <AlertDialog open={destino !== null} onOpenChange={(open) => !open && props.onFechar()}>
      {destino === null ? null : <Conteudo {...props} destino={destino} />}
    </AlertDialog>
  );
}

function Conteudo(props: {
  readonly destino: { readonly id: EnvironmentId; readonly nome: string };
  readonly status: JocaVaultStatus;
  readonly vaultId: string;
  readonly onFechar: () => void;
  readonly onMudou: (status: JocaVaultStatus) => void;
}) {
  const gt = useGT();
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const mudar = async () => {
    setOcupado(true);
    setErro(null);
    const resultado = await mudarCofre(props.status, props.vaultId, props.destino.id);
    setOcupado(false);
    if (resultado._tag === "Success") props.onMudou(resultado.value);
    else setErro(resultado.error);
  };
  return (
    <AlertDialogPopup>
      <AlertDialogHeader>
        <AlertDialogTitle>{gt`Move the vault to ${{ name: props.destino.nome }}?`}</AlertDialogTitle>
        <AlertDialogDescription>
          {gt`Everything goes: passwords, cards, codes and the recovery phrase. This machine only lets go after the other one confirms.`}
        </AlertDialogDescription>
        {erro === null ? null : (
          <p role="alert" className="text-destructive-foreground text-sm">
            {erro}
          </p>
        )}
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogClose disabled={ocupado} render={<Button variant="outline" />}>
          {gt`Cancel`}
        </AlertDialogClose>
        <Button disabled={ocupado} onClick={() => void mudar()}>
          {ocupado ? gt`Moving…` : gt`Move`}
        </Button>
      </AlertDialogFooter>
    </AlertDialogPopup>
  );
}

export function MudancaAMeio(props: {
  readonly move: NonNullable<JocaVaultStatus["move"]>;
  readonly podeMudar: boolean;
  readonly onMudou: (status: JocaVaultStatus) => void;
}) {
  const gt = useGT();
  const { move } = props;
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const parar = async () => {
    setOcupado(true);
    setErro(null);
    const resultado = await cancelarMudanca({ moveId: move.id });
    setOcupado(false);
    if (resultado._tag === "Success") props.onMudou(resultado.value);
    else setErro(resultado.error);
  };
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex min-w-0 flex-1 flex-col">
        <p>{gt`Moving the vault to ${{ name: move.to.label }}`}</p>
        <p className="text-muted-foreground">
          {move.state === "sending"
            ? gt`Until it arrives, everything stays here.`
            : gt`Waiting for the other machine to confirm. It keeps trying by itself.`}
        </p>
        {erro === null ? null : (
          <p role="alert" className="text-destructive-foreground">
            {erro}
          </p>
        )}
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={!props.podeMudar || ocupado}
        onClick={() => void parar()}
      >
        {gt`Stop the move`}
      </Button>
    </div>
  );
}
