// Joca Studio — CONEXOES: «Adicionar com um clique». Os servidores mais usados, já configurados: o dono
// escolhe, cola a chave se o serviço a pedir, e inicia sessão num chat novo do JOCA (o aviso de entrada
// do agente aparece lá). A Google entra pelas contas do gws (o MCP dela exige um cliente OAuth próprio).
import type {
  EnvironmentId,
  JocaConnectionLoginInput,
  JocaGoogleAccountView,
  McpServerConfig,
} from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT, useMessages } from "gt-react";
import { CheckIcon, ExternalLinkIcon, SearchIcon } from "lucide-react";
import { useId, useState } from "react";

import { SettingsSection } from "../../components/settings/settingsLayout";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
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
import { InputGroup, InputGroupAddon, InputGroupInput } from "../../components/ui/input-group";
import { Label } from "../../components/ui/label";
import { toastManager } from "../../components/ui/toast";
import { buildThreadRouteParams } from "../../threadRoutes";
import { avisarSeFalhou } from "../assistente/avisos/rpc";
import { CATALOGO, configDoCatalogo, pedeConta, type ServidorDoCatalogo } from "./catalogo";
import { tentarLigacao } from "./rpc";

const abrirFora = (endereco: string) => window.open(endereco, "_blank", "noopener,noreferrer");

export function CatalogoMcp(props: {
  readonly environmentId: EnvironmentId;
  readonly servidores: Readonly<Record<string, McpServerConfig>>;
  readonly contasGoogle: ReadonlyArray<JocaGoogleAccountView>;
  readonly gwsInstalado: boolean;
  readonly onGravar: (nome: string, config: McpServerConfig) => Promise<boolean>;
  readonly onEntrarGoogle: (input: JocaConnectionLoginInput) => Promise<void>;
  /**
   * The first-run guide: Google has its own step, and nothing opens a chat, which would leave the
   * guide. The agent asks to sign in the first time it uses the service.
   */
  readonly naGuia?: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const [filtro, setFiltro] = useState("");
  const [aPedirChave, setAPedirChave] = useState<ServidorDoCatalogo | null>(null);
  const [aEntrar, setAEntrar] = useState<string | null>(null);

  const termo = filtro.trim().toLowerCase();
  const visiveis = CATALOGO.filter(
    (s) =>
      !(props.naGuia && s.entrada.tipo === "google") &&
      (termo === "" ||
        s.nome.toLowerCase().includes(termo) ||
        m(s.descricao).toLowerCase().includes(termo)),
  );
  const contasLigadas = props.contasGoogle.filter((c) => c.status === "connected");

  const entrar = async (servidor: ServidorDoCatalogo) => {
    setAEntrar(servidor.id);
    const resultado = await tentarLigacao({ server: servidor.id, label: servidor.nome });
    setAEntrar(null);
    if (!avisarSeFalhou(gt`Couldn't open the sign-in chat`, resultado)) return;
    if (resultado._tag !== "Success") return;
    toastManager.add({
      type: "info",
      title: gt`The assistant is trying ${{ name: servidor.nome }}`,
      description: gt`If it asks you to sign in, press Sign in on the notice in the chat.`,
    });
    void navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(scopeThreadRef(props.environmentId, resultado.value.threadId)),
    });
  };

  const gravar = async (servidor: ServidorDoCatalogo, chave: string | null) => {
    const config = configDoCatalogo(servidor, chave);
    if (config === null || !(await props.onGravar(servidor.id, config))) return false;
    toastManager.add({ type: "success", title: gt`${{ name: servidor.nome }} added` });
    if (pedeConta(servidor) && !props.naGuia) void entrar(servidor);
    return true;
  };

  const adicionar = (servidor: ServidorDoCatalogo) => {
    if (servidor.entrada.tipo === "google") {
      // A first account is the gws main folder; more are added under Google accounts.
      void props.onEntrarGoogle({
        cli: "gws",
        accountId: props.contasGoogle[0]?.id ?? "personal",
      });
      return;
    }
    if (servidor.entrada.tipo === "chave") {
      setAPedirChave(servidor);
      return;
    }
    void gravar(servidor, null);
  };

  const rotuloDaEntrada = (servidor: ServidorDoCatalogo): string => {
    switch (servidor.entrada.tipo) {
      case "nenhuma":
        return gt`No account`;
      case "conta":
        return gt`Sign in with your account`;
      case "chave":
        return gt`Needs a key`;
      case "google":
        return gt`Google account`;
    }
  };

  const estado = (servidor: ServidorDoCatalogo) => {
    if (servidor.entrada.tipo !== "google") {
      return props.servidores[servidor.id] === undefined ? null : gt`Added`;
    }
    if (contasLigadas.length === 0) return null;
    return contasLigadas.map((c) => c.user ?? c.label).join(", ");
  };

  return (
    <SettingsSection id="joca-connections-catalog" title={gt`Add with one click`}>
      <div className="flex flex-col gap-3 p-3">
        <InputGroup>
          <InputGroupAddon>
            <SearchIcon aria-hidden />
          </InputGroupAddon>
          <InputGroupInput
            type="text"
            role="searchbox"
            value={filtro}
            onChange={(event) => setFiltro(event.target.value)}
            placeholder={gt`Search services`}
            aria-label={gt`Search services`}
          />
        </InputGroup>
        <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {visiveis.map((servidor) => {
            const ligado = estado(servidor);
            const google = servidor.entrada.tipo === "google";
            return (
              <li key={servidor.id} className="flex flex-col gap-2 rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <span className="font-medium text-sm" data-joca-sem-traducao>
                    {servidor.nome}
                  </span>
                  <Badge variant="outline" className="shrink-0">
                    {rotuloDaEntrada(servidor)}
                  </Badge>
                </div>
                <p className="text-muted-foreground text-xs">{m(servidor.descricao)}</p>
                <div className="mt-auto flex items-center gap-1">
                  {ligado === null ? (
                    <Button size="xs" onClick={() => adicionar(servidor)}>
                      {google ? gt`Sign in` : gt`Add`}
                    </Button>
                  ) : (
                    <span className="flex min-w-0 items-center gap-1 text-success-foreground text-xs">
                      <CheckIcon aria-hidden className="size-3.5 shrink-0" />
                      <span className="truncate" data-joca-sem-traducao={google ? "" : undefined}>
                        {ligado}
                      </span>
                    </span>
                  )}
                  {ligado !== null && !props.naGuia && (pedeConta(servidor) || google) ? (
                    <Button
                      size="xs"
                      variant="outline"
                      className="ml-auto"
                      disabled={aEntrar === servidor.id}
                      onClick={() => (google ? adicionar(servidor) : void entrar(servidor))}
                    >
                      {google ? gt`Add account` : gt`Sign in`}
                    </Button>
                  ) : null}
                  {servidor.docs === null ? null : (
                    <Button
                      size="xs"
                      variant="ghost"
                      className={ligado !== null && pedeConta(servidor) ? "" : "ml-auto"}
                      aria-label={gt`${{ name: servidor.nome }} documentation`}
                      onClick={() => abrirFora(servidor.docs!)}
                    >
                      <ExternalLinkIcon aria-hidden className="size-3.5" />
                    </Button>
                  )}
                </div>
                {google && !props.gwsInstalado ? (
                  <p className="text-muted-foreground text-xs">
                    {gt`Signing in installs gws (Google Workspace CLI) on this machine.`}
                  </p>
                ) : null}
              </li>
            );
          })}
        </ul>
        {props.naGuia ? (
          <p className="text-muted-foreground text-xs">
            {gt`Services with an account ask you to sign in the first time they are used.`}
          </p>
        ) : null}
        {visiveis.length === 0 ? (
          <p className="text-center text-muted-foreground text-sm">{gt`No service matches.`}</p>
        ) : null}
      </div>
      <Dialog
        open={aPedirChave !== null}
        onOpenChange={(open) => {
          if (!open) setAPedirChave(null);
        }}
      >
        {aPedirChave === null ? null : (
          <DialogoChave
            key={aPedirChave.id}
            servidor={aPedirChave}
            onFechar={() => setAPedirChave(null)}
            onGravar={gravar}
          />
        )}
      </Dialog>
    </SettingsSection>
  );
}

function DialogoChave(props: {
  readonly servidor: ServidorDoCatalogo;
  readonly onFechar: () => void;
  readonly onGravar: (servidor: ServidorDoCatalogo, chave: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const id = useId();
  const { servidor } = props;
  const [chave, setChave] = useState("");
  const [aGravar, setAGravar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const ondeObter = servidor.entrada.tipo === "chave" ? servidor.entrada.ondeObter : null;

  const gravar = async () => {
    if (chave.trim() === "") return setErro(gt`Paste the key.`);
    setAGravar(true);
    const ok = await props.onGravar(servidor, chave);
    setAGravar(false);
    if (ok) props.onFechar();
  };

  return (
    <DialogPopup className="sm:max-w-md">
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          void gravar();
        }}
      >
        <DialogHeader>
          <DialogTitle>{gt`Add ${{ name: servidor.nome }}`}</DialogTitle>
          <DialogDescription>
            {gt`Paste the key from your account. It's kept in this machine's secret store.`}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-2">
            <Label htmlFor={`${id}-chave`}>{gt`Key`}</Label>
            <Input
              id={`${id}-chave`}
              type="password"
              autoComplete="new-password"
              value={chave}
              onChange={(event) => {
                setChave(event.target.value);
                setErro(null);
              }}
            />
            {ondeObter === null ? null : (
              <Button
                type="button"
                size="xs"
                variant="link"
                className="self-start"
                onClick={() => abrirFora(ondeObter)}
              >
                {gt`Get the key`}
                <ExternalLinkIcon aria-hidden className="size-3.5" />
              </Button>
            )}
            {erro === null ? null : (
              <p role="alert" className="text-destructive text-sm">
                {erro}
              </p>
            )}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onFechar}>
            {gt`Cancel`}
          </Button>
          <Button type="submit" disabled={aGravar}>
            {gt`Add`}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
