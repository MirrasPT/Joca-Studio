// Joca Studio — códigos de dois passos, PINs, chaves e dados pessoais. A lista nunca traz valores; mostrar um
// pede a biometria e volta a esconder-se sozinho. O formulário só guarda o que se escreve até fechar.
import {
  JOCA_ITEM_KINDS,
  JOCA_PERSONAL_FIELDS,
  sitesWritten,
  readVaultContents,
  vaultContentsChanged,
} from "@t3tools/client-runtime/state/joca-cofre";
import type { JocaPersonalValues, JocaVaultItem, JocaVaultItemRevealed } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { useEffect, useId, useState } from "react";

import { SettingsRow } from "~/components/settings/settingsLayout";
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
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Input } from "~/components/ui/input";
import { Label } from "~/components/ui/label";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

import { avisarSeFalhou } from "../assistente/avisos/rpc";
import { apagarItem, guardarItem, lerItens, mostrarItem } from "./rpc";

const MOSTRAR_MS = 30_000;
const rotuloDoTipo = (kind: JocaVaultItem["kind"]) =>
  JOCA_ITEM_KINDS.find((tipo) => tipo.kind === kind)!.label;

export function LinhasDosItens(props: { readonly podeMudar: boolean }) {
  const gt = useGT();
  const [itens, setItens] = useState<ReadonlyArray<JocaVaultItem> | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  // `null` = closed; "novo" = a new one.
  const [aberto, setAberto] = useState<JocaVaultItem | "novo" | null>(null);
  const [aApagar, setAApagar] = useState<JocaVaultItem | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the names of the saved items from the server when the page opens
  useEffect(() => {
    let atual = true;
    const parar = readVaultContents(
      () =>
        void lerItens().then((resultado) => {
          if (!atual) return;
          if (resultado._tag === "Success") setItens(resultado.value.items);
          else setErro(resultado.error);
        }),
    );
    return () => {
      atual = false;
      parar();
    };
  }, []);

  return (
    <>
      <SettingsRow
        title={gt`Codes, PINs and personal details`}
        description={
          erro ??
          gt`The assistant can fill them in only on the sites you choose, and never sees them.`
        }
        control={
          <Button
            size="sm"
            type="button"
            variant="outline"
            disabled={!props.podeMudar || itens === null}
            onClick={() => setAberto("novo")}
          >
            {gt`Add`}
          </Button>
        }
      />
      {(itens ?? []).map((item) => (
        <LinhaDoItem
          key={item.id}
          item={item}
          podeMudar={props.podeMudar}
          onEditar={() => setAberto(item)}
          onApagar={() => setAApagar(item)}
        />
      ))}
      <Dialog open={aberto !== null} onOpenChange={(open) => !open && setAberto(null)}>
        {aberto === null ? null : (
          <DialogoDoItem
            item={aberto === "novo" ? null : aberto}
            onFechar={() => setAberto(null)}
            onGuardado={(novos) => {
              setItens(novos);
              setAberto(null);
              vaultContentsChanged();
            }}
          />
        )}
      </Dialog>
      <AlertDialog open={aApagar !== null} onOpenChange={(open) => !open && setAApagar(null)}>
        {aApagar === null ? null : (
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>{gt`Delete this item?`}</AlertDialogTitle>
              <AlertDialogDescription>
                <span data-joca-sem-traducao>{aApagar.label}</span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose
                render={<Button variant="outline" />}
              >{gt`Cancel`}</AlertDialogClose>
              <Button
                variant="destructive"
                onClick={async () => {
                  const { id } = aApagar;
                  setAApagar(null);
                  const resultado = await apagarItem(id);
                  if (avisarSeFalhou(gt`Couldn't save the change`, resultado)) {
                    if (resultado._tag === "Success") {
                      setItens(resultado.value.items);
                      vaultContentsChanged();
                    }
                  }
                }}
              >
                {gt`Delete`}
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        )}
      </AlertDialog>
    </>
  );
}

function LinhaDoItem(props: {
  readonly item: JocaVaultItem;
  readonly podeMudar: boolean;
  readonly onEditar: () => void;
  readonly onApagar: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { item } = props;
  const [mostrado, setMostrado] = useState<JocaVaultItemRevealed | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a shown value hides by itself, a code when it stops working
  useEffect(() => {
    if (mostrado === null) return;
    const prazo = setTimeout(() => setMostrado(null), mostrado.expiresInMs ?? MOSTRAR_MS);
    return () => clearTimeout(prazo);
  }, [mostrado]);

  const mostrar = async () => {
    if (mostrado !== null) return setMostrado(null);
    const resultado = await mostrarItem(item.id);
    if (avisarSeFalhou(gt`Not shown`, resultado) && resultado._tag === "Success") {
      setMostrado(resultado.value);
    }
  };

  return (
    <SettingsRow
      title={<span data-joca-sem-traducao>{item.label}</span>}
      description={
        <span className="flex flex-col gap-0.5">
          <span>{m(rotuloDoTipo(item.kind))}</span>
          <span data-joca-sem-traducao>{item.sites.join(", ")}</span>
          {mostrado?.secret === undefined ? null : (
            <span className="break-all font-mono text-foreground" data-joca-sem-traducao>
              {mostrado.secret}
            </span>
          )}
          {mostrado?.personal === undefined
            ? null
            : JOCA_PERSONAL_FIELDS.flatMap(({ field, label }) => {
                const valor = mostrado.personal?.[field];
                return valor === undefined
                  ? []
                  : [
                      <span key={field} className="flex gap-2 text-foreground">
                        <span className="text-muted-foreground">{m(label)}</span>
                        <span data-joca-sem-traducao>{valor}</span>
                      </span>,
                    ];
              })}
        </span>
      }
      control={
        <span className="flex items-center gap-1">
          <Button size="sm" variant="outline" type="button" onClick={() => void mostrar()}>
            {mostrado === null ? gt`Show` : gt`Hide`}
          </Button>
          <Button
            size="sm"
            variant="outline"
            type="button"
            disabled={!props.podeMudar}
            onClick={props.onEditar}
          >
            {gt`Edit`}
          </Button>
          <Button
            size="sm"
            variant="destructive-outline"
            type="button"
            disabled={!props.podeMudar}
            onClick={props.onApagar}
          >
            {gt`Delete`}
          </Button>
        </span>
      }
    />
  );
}

function DialogoDoItem(props: {
  readonly item: JocaVaultItem | null;
  readonly onFechar: () => void;
  readonly onGuardado: (itens: ReadonlyArray<JocaVaultItem>) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const id = useId();
  const { item } = props;
  const [kind, setKind] = useState<JocaVaultItem["kind"]>(item?.kind ?? "totp");
  const [label, setLabel] = useState(item?.label ?? "");
  const [sites, setSites] = useState(item?.sites.join(", ") ?? "");
  const [segredo, setSegredo] = useState("");
  const [dados, setDados] = useState<JocaPersonalValues>({});
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const tipo = JOCA_ITEM_KINDS.find((candidato) => candidato.kind === kind)!;
  const manter = item === null ? undefined : gt`Leave empty to keep the current one`;

  const guardar = async () => {
    setOcupado(true);
    setErro(null);
    const resultado = await guardarItem({
      ...(item === null ? {} : { id: item.id }),
      kind,
      label,
      sites: sitesWritten(sites),
      ...(kind === "personal"
        ? { personal: dados }
        : segredo.trim() === ""
          ? {}
          : { secret: segredo }),
    });
    setOcupado(false);
    if (resultado._tag === "Success") props.onGuardado(resultado.value.items);
    else setErro(resultado.error);
  };

  const campo = (
    nome: string,
    rotulo: string,
    valor: string,
    mudar: (valor: string) => void,
    extra: { readonly type?: "password"; readonly placeholder?: string | undefined } = {},
  ) => (
    <div className="flex flex-col gap-2">
      <Label htmlFor={`${id}-${nome}`}>{rotulo}</Label>
      <Input
        id={`${id}-${nome}`}
        type={extra.type ?? "text"}
        value={valor}
        placeholder={extra.placeholder}
        autoComplete={extra.type === "password" ? "new-password" : "off"}
        spellCheck={false}
        disabled={ocupado}
        data-joca-sem-traducao
        onChange={(event) => {
          mudar(event.target.value);
          setErro(null);
        }}
      />
    </div>
  );

  return (
    <DialogPopup className="sm:max-w-md">
      <form
        className="flex min-h-0 flex-col"
        autoComplete="off"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void guardar();
        }}
      >
        <DialogHeader>
          <DialogTitle>{item === null ? gt`Add to the vault` : gt`Edit item`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            {item === null ? (
              <Select
                value={kind}
                disabled={ocupado}
                onValueChange={(novo) => {
                  const escolhido = JOCA_ITEM_KINDS.find((candidato) => candidato.kind === novo);
                  if (escolhido === undefined) return;
                  setKind(escolhido.kind);
                  setSegredo("");
                }}
              >
                <SelectTrigger aria-label={gt`Type`}>
                  <SelectValue>{m(tipo.label)}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="start" alignItemWithTrigger={false}>
                  {JOCA_ITEM_KINDS.map((opcao) => (
                    <SelectItem key={opcao.kind} hideIndicator value={opcao.kind}>
                      {m(opcao.label)}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            ) : null}
            {campo("nome", gt`Name`, label, setLabel)}
            {tipo.secret === null
              ? JOCA_PERSONAL_FIELDS.map(({ field, label: rotulo }) => (
                  <div key={field}>
                    {campo(
                      field,
                      m(rotulo),
                      dados[field] ?? "",
                      (valor) => setDados((antes) => ({ ...antes, [field]: valor })),
                      { placeholder: item?.fields.includes(field) === true ? manter : undefined },
                    )}
                  </div>
                ))
              : campo("segredo", m(tipo.secret), segredo, setSegredo, {
                  type: "password",
                  placeholder: manter,
                })}
            {campo("sites", gt`Sites where it may be filled in`, sites, setSites, {
              placeholder: "exemplo.pt",
            })}
            <p className="text-muted-foreground text-xs">
              {gt`Separate them with commas. Without sites, only you can see it.`}
            </p>
            {erro === null ? null : (
              <p role="alert" className="text-destructive-foreground text-sm">
                {erro}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" disabled={ocupado} onClick={props.onFechar}>
            {gt`Cancel`}
          </Button>
          <Button type="submit" disabled={ocupado}>
            {gt`Save`}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
