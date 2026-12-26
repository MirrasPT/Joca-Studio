// Joca Studio — CONEXOES: Definições → Conexões. Num sítio só, o que os agentes desta máquina têm
// ligado: servidores MCP (`mcpServers`, iguais para todos os fornecedores), chaves de API (variáveis
// de ambiente em todas as sessões), contas Google do gws e CLIs com sessão. Nomes, comandos e emails
// são dados do dono: ficam fora da camada de tradução. Nenhum segredo volta do servidor.
import { useMcpSignInDialog } from "../../components/chat/McpSignInDialog";
import { SecretsSettingsSections } from "../../components/settings/SecretsSettings";
import { useHasSecretProvidersEnvironment } from "../../components/settings/useAvailableSettingsSearchItems";
import { useAtomValue } from "@effect/atom-react";
import type {
  EnvironmentId,
  JocaApiKeyView,
  JocaConnectionLoginFinishInput,
  JocaConnectionLoginInput,
  JocaConnectionsSnapshot,
  JocaGoogleAccountView,
  McpServerConfig,
} from "@t3tools/contracts";
import { mcpServerProblem, mcpServerTransportSummary } from "@t3tools/contracts";
import {
  SLOW_CONNECTIONS,
  type SlowConnection,
  withConnectionPart,
} from "@t3tools/client-runtime/state/joca-conexoes";
import { useGT } from "gt-react";
import { Fragment, useEffect, useId, useRef, useState } from "react";

import { useStableCallback } from "~/hooks/useStableCallback";

import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
} from "../../components/settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../../components/ui/alert-dialog";
import { Badge } from "../../components/ui/badge";
import { Button } from "../../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../../components/ui/dialog";
import { Input } from "../../components/ui/input";
import { Label } from "../../components/ui/label";
import { Spinner } from "../../components/ui/spinner";
import { Switch } from "../../components/ui/switch";
import { Textarea } from "../../components/ui/textarea";
import { useEnvironmentSettings, useUpdateEnvironmentSettings } from "../../hooks/useSettings";
import { useEnvironmentProviders } from "../../state/environments";
import { localEnvironmentIdAtom } from "../../state/primaryEnvironment";
import { avisarSeFalhou, type Resultado } from "../assistente/avisos/rpc";
import {
  configDoFormulario,
  type FormularioMcp,
  formularioDe,
  nomeSugerido,
  nomeValido,
  nomesDosFornecedores,
} from "./logica";
import { CatalogoMcp } from "./CatalogoMcp";
import { useEntradaGitHub } from "./EntradaGitHub";
import { abrirLogin, acabarLogin, lerConexoes, mudarConexoes } from "./rpc";

type Lido =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly value: JocaConnectionsSnapshot }
  | { readonly status: "error"; readonly message: string };

const lidoDe = (resultado: Resultado<JocaConnectionsSnapshot>): Lido =>
  resultado._tag === "Success"
    ? { status: "ready", value: resultado.value }
    : { status: "error", message: resultado.error };

/** A service still answering, or why it did not. One missing here has answered. */
type Servicos = Readonly<
  Partial<Record<SlowConnection, "a-ler" | { readonly erro: string } | undefined>>
>;
const A_LER: Servicos = { google: "a-ler", github: "a-ler" };

type Remover =
  | { readonly tipo: "mcp"; readonly nome: string }
  | { readonly tipo: "chave"; readonly chave: JocaApiKeyView }
  | { readonly tipo: "google"; readonly conta: JocaGoogleAccountView }
  | { readonly tipo: "tarefas"; readonly nome: string };

const Dado = (props: { readonly children: string }) => (
  <span data-joca-sem-traducao>{props.children}</span>
);

export function PaginaConexoes() {
  const gt = useGT();
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  if (environmentId === null) {
    return (
      <SettingsPageContainer>
        <SettingsSection id="joca-connections" title={gt`Connections`}>
          <SettingsRow title={gt`No server is connected.`} />
        </SettingsSection>
      </SettingsPageContainer>
    );
  }
  return <Conexoes environmentId={environmentId} />;
}

/** `parte`: the Google accounts or the one-click tools alone, without the settings page around. */
export function Conexoes(props: {
  readonly environmentId: EnvironmentId;
  readonly parte?: "google" | "ferramentas";
}) {
  const { parte } = props;
  const Moldura = parte === undefined ? SettingsPageContainer : Fragment;
  const gt = useGT();
  const [lido, setLido] = useState<Lido>({ status: "loading" });
  const [servicos, setServicos] = useState<Servicos>(A_LER);
  // An answer to an older reading never lands on a newer one.
  const leitura = useRef(0);
  const [remover, setRemover] = useState<Remover | null>(null);
  const mcpServers = useEnvironmentSettings(props.environmentId, (s) => s.mcpServers);
  const updateSettings = useUpdateEnvironmentSettings(props.environmentId);
  const temSegredos = useHasSecretProvidersEnvironment();
  const fornecedores = nomesDosFornecedores(
    useEnvironmentProviders().get(props.environmentId) ?? [],
  );

  const lerServico = async (servico: SlowConnection, desta: number) => {
    const resultado = await lerConexoes(servico);
    if (leitura.current !== desta) return;
    if (resultado._tag === "Success") {
      setLido((atual) =>
        atual.status === "ready"
          ? { status: "ready", value: withConnectionPart(atual.value, servico, resultado.value) }
          : atual,
      );
    }
    setServicos((atual) => ({
      ...atual,
      [servico]: resultado._tag === "Success" ? undefined : { erro: resultado.error },
    }));
  };
  // What is known shows at once; each service fills in its own part when it answers.
  const lerTudo = useStableCallback(async () => {
    const desta = ++leitura.current;
    const sabido = await lerConexoes("known");
    if (leitura.current !== desta) return;
    setLido(lidoDe(sabido));
    if (sabido._tag === "Success") {
      for (const servico of SLOW_CONNECTIONS) void lerServico(servico, desta);
    }
  });
  const reler = () => {
    setServicos(A_LER);
    if (lido.status === "error") setLido({ status: "loading" });
    void lerTudo();
  };
  const relerServico = (servico: SlowConnection) => {
    setServicos((atual) => ({ ...atual, [servico]: "a-ler" }));
    void lerServico(servico, leitura.current);
  };
  const mudar = async (titulo: string, pedido: Parameters<typeof mudarConexoes>[0]) => {
    const resultado = await mudarConexoes(pedido);
    if (avisarSeFalhou(titulo, resultado)) {
      setLido(lidoDe(resultado));
      // An answer from before the change would bring back an account just removed.
      if (pedido.action === "googleAccountSave" || pedido.action === "googleAccountRemove") {
        const desta = ++leitura.current;
        setServicos(A_LER);
        for (const servico of SLOW_CONNECTIONS) void lerServico(servico, desta);
      }
    }
    return resultado._tag === "Success";
  };
  // gws: approve in the browser and paste the address back, so it works on a machine without a screen too.
  const contaAEntrar = useRef<
    Extract<JocaConnectionLoginFinishInput, { cli: "gws" }>["accountId"] | null
  >(null);
  const entradaGoogle = useMcpSignInDialog({
    server: "Google",
    start: async () => {
      if (contaAEntrar.current === null)
        return { ok: false, message: gt`Start the sign-in again.` };
      const resultado = await abrirLogin({ cli: "gws", accountId: contaAEntrar.current });
      return resultado._tag === "Success"
        ? { ok: true, value: resultado.value.authorizationUrl ?? null }
        : { ok: false, message: resultado.error };
    },
    complete: async (callbackUrl) => {
      if (contaAEntrar.current === null)
        return { ok: false, message: gt`Start the sign-in again.` };
      const resultado = await acabarLogin({
        cli: "gws",
        accountId: contaAEntrar.current,
        callbackUrl,
      });
      if (resultado._tag !== "Success") return { ok: false, message: resultado.error };
      reler();
      return { ok: true, value: resultado.value };
    },
  });
  const entradaGitHub = useEntradaGitHub(reler);
  const entrar = async (input: JocaConnectionLoginInput) => {
    if (input.cli === "gws") {
      contaAEntrar.current = input.accountId;
      await entradaGoogle.begin();
      return;
    }
    await entradaGitHub.comecar();
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the connections from the server when the page opens
  useEffect(() => {
    queueMicrotask(() => void lerTudo());
    return () => {
      leitura.current++;
    };
  }, [lerTudo]);

  const chegaA =
    fornecedores.length === 0
      ? gt`Reaches every agent provider you turn on.`
      : gt`Reaches every agent: ${{ providers: fornecedores.join(", ") }}.`;

  return (
    <Moldura>
      {entradaGoogle.dialog}
      {entradaGitHub.dialogo}
      {parte === undefined ? (
        <SeccaoMcp
          servidores={mcpServers}
          chegaA={chegaA}
          onGravar={(nome, config) => updateSettings({ mcpServers: { [nome]: config } })}
          onRemover={(nome) => setRemover({ tipo: "mcp", nome })}
        />
      ) : null}
      {lido.status === "loading" ? (
        <SettingsSection id="joca-connections-loading" title={gt`API keys and accounts`}>
          <SettingsRow title={gt`Reading the connections…`} control={<Spinner size="sm" />} />
        </SettingsSection>
      ) : lido.status === "error" ? (
        <SettingsSection id="joca-connections-error" title={gt`API keys and accounts`}>
          <SettingsRow
            title={gt`Couldn't read the connections`}
            description={lido.message}
            control={
              <Button size="sm" variant="outline" onClick={reler}>
                {gt`Try again`}
              </Button>
            }
          />
        </SettingsSection>
      ) : (
        <>
          {parte === "google" ? null : (
            <CatalogoMcp
              naGuia={parte === "ferramentas"}
              environmentId={props.environmentId}
              servidores={mcpServers}
              contasGoogle={lido.value.googleAccounts}
              gwsInstalado={lido.value.clis.some((c) => c.id === "gws" && c.installed)}
              onEntrarGoogle={entrar}
              onGravar={(nome, config) =>
                new Promise<boolean>((resolve) =>
                  updateSettings(
                    { mcpServers: { [nome]: config } },
                    { onSaved: () => resolve(true), onFailed: () => resolve(false) },
                  ),
                )
              }
            />
          )}
          {parte === undefined ? (
            <SeccaoChaves
              chaves={lido.value.apiKeys}
              chegaA={chegaA}
              onMudar={mudar}
              onRemover={(chave) => setRemover({ tipo: "chave", chave })}
            />
          ) : null}
          {parte === "ferramentas" ? null : (
            <SeccaoGoogle
              contas={lido.value.googleAccounts}
              servico={servicos.google}
              gwsInstalado={lido.value.clis.some((c) => c.id === "gws" && c.installed)}
              onMudar={mudar}
              onEntrar={entrar}
              onReler={reler}
              onRemover={(conta) => setRemover({ tipo: "google", conta })}
            />
          )}
          {/* JOCA: TAREFAS — connected from the chat; here it only shows and disconnects. */}
          {parte === undefined && lido.value.tasks !== undefined ? (
            <SettingsSection id="joca-connections-tasks" title={gt`Task service`}>
              <SettingsRow
                title={<Dado>{lido.value.tasks.name}</Dado>}
                description={
                  <>
                    {lido.value.tasks.domain === undefined ? null : (
                      <Dado>{`${lido.value.tasks.domain} · `}</Dado>
                    )}
                    {gt`Its routines and tools use it. To use another address, disconnect it first.`}
                  </>
                }
                control={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setRemover({ tipo: "tarefas", nome: lido.value.tasks?.name ?? "" })
                    }
                  >
                    {gt`Disconnect`}
                  </Button>
                }
              />
            </SettingsSection>
          ) : null}
          {parte === undefined ? (
            <SettingsSection id="joca-connections-clis" title={gt`Command-line tools`}>
              {lido.value.clis.map((cli) => {
                const servico = cli.id === "gh" ? servicos.github : undefined;
                // Once it fails, what it said before may no longer be true: only the failure shows.
                if (servico !== undefined && (servico !== "a-ler" || !cli.installed)) {
                  return (
                    <SettingsRow
                      key={cli.id}
                      title={<Dado>{cli.id}</Dado>}
                      description={
                        servico === "a-ler" ? (
                          gt`Checking…`
                        ) : (
                          <>
                            {gt`Could not confirm this account.`} {servico.erro}
                          </>
                        )
                      }
                      control={
                        servico === "a-ler" ? (
                          <Spinner size="sm" />
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => relerServico("github")}
                          >
                            {gt`Try again`}
                          </Button>
                        )
                      }
                    />
                  );
                }
                return (
                  <SettingsRow
                    key={cli.id}
                    title={<Dado>{cli.id}</Dado>}
                    description={
                      !cli.installed
                        ? gt`Not installed on this machine.`
                        : cli.id === "gws"
                          ? gt`Installed. Its accounts are under Google accounts.`
                          : cli.accounts.length === 0
                            ? gt`Installed, not signed in.`
                            : gt`Signed in as ${{ accounts: cli.accounts.map((a) => a.login).join(", ") }}.`
                    }
                    status={
                      <Badge variant={cli.installed ? "success" : "outline"}>
                        {cli.installed ? gt`Installed` : gt`Missing`}
                      </Badge>
                    }
                    control={
                      cli.installed && cli.id === "gh" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => void entrar({ cli: "gh" })}
                        >
                          {cli.accounts.length === 0 ? gt`Sign in` : gt`Add account`}
                        </Button>
                      ) : undefined
                    }
                  />
                );
              })}
            </SettingsSection>
          ) : null}
        </>
      )}
      <AlertDialog
        open={remover !== null}
        onOpenChange={(open) => {
          if (!open) setRemover(null);
        }}
      >
        {remover === null ? null : (
          <ConfirmarRemover
            remover={remover}
            onConfirmar={() => {
              setRemover(null);
              if (remover.tipo === "mcp") updateSettings({ mcpServers: { [remover.nome]: null } });
              else if (remover.tipo === "chave")
                void mudar(gt`Couldn't remove the key`, {
                  action: "apiKeyRemove",
                  id: remover.chave.id,
                });
              else if (remover.tipo === "tarefas")
                void mudar(gt`Couldn't disconnect the service`, { action: "tasksRemove" });
              else
                void mudar(gt`Couldn't remove the account`, {
                  action: "googleAccountRemove",
                  id: remover.conta.id,
                });
            }}
          />
        )}
      </AlertDialog>
      {/* JOCA: DEF — 1Password and other secret providers, when an environment turns them on. */}
      {temSegredos && parte === undefined ? <SecretsSettingsSections /> : null}
    </Moldura>
  );
}

function ConfirmarRemover(props: { readonly remover: Remover; readonly onConfirmar: () => void }) {
  const gt = useGT();
  const { remover } = props;
  const nome =
    remover.tipo === "mcp" || remover.tipo === "tarefas"
      ? remover.nome
      : remover.tipo === "chave"
        ? remover.chave.label
        : remover.conta.label;
  const explicacao =
    remover.tipo === "mcp"
      ? gt`Agents stop getting this server in new sessions. Its stored secrets are deleted.`
      : remover.tipo === "chave"
        ? gt`The key is deleted from this machine and agents stop getting it.`
        : remover.tipo === "tarefas"
          ? gt`Its address and token are deleted, along with what assistants were allowed to do with it.`
          : gt`Only the name goes. The gws folder and its sign-in stay on this machine.`;
  return (
    <AlertDialogPopup>
      <AlertDialogHeader>
        <AlertDialogTitle>{gt`Remove ${{ name: nome }}?`}</AlertDialogTitle>
        <AlertDialogDescription>{explicacao}</AlertDialogDescription>
      </AlertDialogHeader>
      <AlertDialogFooter>
        <AlertDialogClose render={<Button variant="outline" />}>{gt`Cancel`}</AlertDialogClose>
        <Button variant="destructive" onClick={props.onConfirmar}>
          {gt`Remove`}
        </Button>
      </AlertDialogFooter>
    </AlertDialogPopup>
  );
}

function SeccaoMcp(props: {
  readonly servidores: Readonly<Record<string, McpServerConfig>>;
  readonly chegaA: string;
  readonly onGravar: (nome: string, config: McpServerConfig) => void;
  readonly onRemover: (nome: string) => void;
}) {
  const gt = useGT();
  const [aEditar, setAEditar] = useState<{ readonly nome: string | null } | null>(null);
  const nomes = Object.keys(props.servidores).toSorted();
  return (
    <SettingsSection
      id="joca-connections-mcp"
      title={gt`MCP servers`}
      headerAction={
        <Button size="sm" variant="outline" onClick={() => setAEditar({ nome: null })}>
          {gt`Add server`}
        </Button>
      }
    >
      <SettingsRow title={gt`Every agent gets these tools`} description={props.chegaA} />
      {nomes.length === 0 ? (
        <SettingsRow
          title={gt`No MCP servers`}
          description={gt`Add one from a URL or the command its page gives.`}
        />
      ) : (
        nomes.map((nome) => {
          const config = props.servidores[nome]!;
          // Saved before the form refused it.
          const problema = mcpServerProblem(config.transport);
          return (
            <SettingsRow
              key={nome}
              title={<Dado>{nome}</Dado>}
              status={
                problema === undefined
                  ? null
                  : problema === "url"
                    ? gt`The address needs a site name, such as https://example.com/mcp.`
                    : gt`A variable or header name has spaces or signs it cannot have.`
              }
              description={
                <span className="break-all font-mono text-xs" data-joca-sem-traducao>
                  {mcpServerTransportSummary(config.transport)}
                </span>
              }
              control={
                <span className="flex items-center gap-1">
                  <Switch
                    size="sm"
                    checked={config.enabled}
                    aria-label={gt`Turn ${{ name: nome }} on or off`}
                    onCheckedChange={(ligado) =>
                      ligado && problema !== undefined
                        ? setAEditar({ nome })
                        : props.onGravar(nome, { ...config, enabled: ligado })
                    }
                  />
                  <Button size="sm" variant="outline" onClick={() => setAEditar({ nome })}>
                    {gt`Edit`}
                  </Button>
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    onClick={() => props.onRemover(nome)}
                  >
                    {gt`Remove`}
                  </Button>
                </span>
              }
            />
          );
        })
      )}
      <Dialog
        open={aEditar !== null}
        onOpenChange={(open) => {
          if (!open) setAEditar(null);
        }}
      >
        {aEditar === null ? null : (
          <DialogoMcp
            key={aEditar.nome ?? "novo"}
            nome={aEditar.nome}
            anterior={aEditar.nome === null ? undefined : props.servidores[aEditar.nome]}
            usados={nomes}
            onFechar={() => setAEditar(null)}
            onGravar={(nome, config) => {
              props.onGravar(nome, config);
              setAEditar(null);
            }}
          />
        )}
      </Dialog>
    </SettingsSection>
  );
}

function DialogoMcp(props: {
  readonly nome: string | null;
  readonly anterior: McpServerConfig | undefined;
  readonly usados: ReadonlyArray<string>;
  readonly onFechar: () => void;
  readonly onGravar: (nome: string, config: McpServerConfig) => void;
}) {
  const gt = useGT();
  const id = useId();
  const [form, setForm] = useState<FormularioMcp>(() => formularioDe(props.anterior));
  const [nome, setNome] = useState(props.nome ?? "");
  const [erro, setErro] = useState<string | null>(null);
  const http = /^https?:\/\//i.test(form.destino.trim());
  const mudarForm = (patch: Partial<FormularioMcp>) => {
    setForm({ ...form, ...patch });
    setErro(null);
  };

  const gravar = () => {
    const final = props.nome ?? (nome.trim() || nomeSugerido(form.destino));
    if (!nomeValido(final)) {
      return setErro(gt`The name uses lowercase letters, digits, - and _, starting with a letter.`);
    }
    if (props.nome === null && props.usados.includes(final)) {
      return setErro(gt`Another server already has this name.`);
    }
    const config = configDoFormulario(form, props.anterior);
    if (!("erro" in config)) return props.onGravar(final, config);
    setErro(
      config.erro === "linha"
        ? gt`Line ${{ line: config.linha }} needs the form NAME=value, with no spaces in the name.`
        : config.erro === "endereco"
          ? gt`The address needs a site name, such as https://example.com/mcp.`
          : gt`Paste the server's URL or its command.`,
    );
  };

  return (
    <DialogPopup className="sm:max-w-lg">
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          gravar();
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {props.nome === null ? gt`Add MCP server` : gt`Edit MCP server`}
          </DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-destino`}>{gt`URL or command`}</Label>
              <Input
                id={`${id}-destino`}
                value={form.destino}
                spellCheck={false}
                autoComplete="off"
                placeholder="https://… / npx -y …"
                data-joca-sem-traducao
                onChange={(event) => mudarForm({ destino: event.target.value })}
              />
            </div>
            {props.nome === null ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={`${id}-nome`}>{gt`Name`}</Label>
                <Input
                  id={`${id}-nome`}
                  value={nome}
                  spellCheck={false}
                  autoComplete="off"
                  placeholder={form.destino.trim() === "" ? undefined : nomeSugerido(form.destino)}
                  data-joca-sem-traducao
                  onChange={(event) => {
                    setNome(event.target.value);
                    setErro(null);
                  }}
                />
              </div>
            ) : null}
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-variaveis`}>
                {http
                  ? gt`Headers (NAME=value, one per line)`
                  : gt`Environment variables (NAME=value, one per line)`}
              </Label>
              <Textarea
                id={`${id}-variaveis`}
                rows={3}
                value={form.variaveis}
                spellCheck={false}
                autoComplete="off"
                data-joca-sem-traducao
                onChange={(event) => mudarForm({ variaveis: event.target.value })}
              />
              <p className="text-muted-foreground text-xs">
                {gt`Values are kept as secrets. A stored one shows as NAME= and stays if you leave it empty.`}
              </p>
            </div>
            {http ? (
              <div className="flex flex-col gap-2">
                <Label
                  htmlFor={`${id}-client`}
                >{gt`OAuth client ID (only if the server asks for one)`}</Label>
                <Input
                  id={`${id}-client`}
                  value={form.clientId}
                  spellCheck={false}
                  autoComplete="off"
                  data-joca-sem-traducao
                  onChange={(event) => mudarForm({ clientId: event.target.value })}
                />
                {form.clientId.trim() === "" ? null : (
                  <Input
                    aria-label={gt`OAuth client secret`}
                    type="password"
                    value={form.clientSecret}
                    autoComplete="new-password"
                    placeholder={gt`Client secret (empty keeps the stored one)`}
                    onChange={(event) => mudarForm({ clientSecret: event.target.value })}
                  />
                )}
                <p className="text-muted-foreground text-xs">
                  {gt`Servers that need a sign-in ask for it in the chat the first time an agent uses them.`}
                </p>
              </div>
            ) : null}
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
          <Button type="submit">{gt`Save`}</Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}

type Mudar = (titulo: string, pedido: Parameters<typeof mudarConexoes>[0]) => Promise<boolean>;

function SeccaoChaves(props: {
  readonly chaves: ReadonlyArray<JocaApiKeyView>;
  readonly chegaA: string;
  readonly onMudar: Mudar;
  readonly onRemover: (chave: JocaApiKeyView) => void;
}) {
  const gt = useGT();
  const [aEditar, setAEditar] = useState<{ readonly chave: JocaApiKeyView | null } | null>(null);
  return (
    <SettingsSection
      id="joca-connections-keys"
      title={gt`API keys`}
      headerAction={
        <Button size="sm" variant="outline" onClick={() => setAEditar({ chave: null })}>
          {gt`Add key`}
        </Button>
      }
    >
      <SettingsRow
        title={gt`Every agent session gets these as environment variables`}
        description={`${props.chegaA} ${gt`New sessions get a change. If one doesn't, restart Joca Studio.`}`}
      />
      {props.chaves.length === 0 ? (
        <SettingsRow
          title={gt`No API keys`}
          description={gt`Paste a key once, for example OPENAI_API_KEY, and every agent can use it.`}
        />
      ) : (
        props.chaves.map((chave) => (
          <SettingsRow
            key={chave.id}
            title={<Dado>{chave.label}</Dado>}
            description={
              <span className="font-mono text-xs" data-joca-sem-traducao>
                {`${chave.variable} · ••••${chave.last4}`}
              </span>
            }
            status={chave.stored ? null : <Badge variant="warning">{gt`No value stored`}</Badge>}
            control={
              <span className="flex items-center gap-1">
                <Switch
                  size="sm"
                  checked={chave.enabled}
                  aria-label={gt`Turn ${{ name: chave.label }} on or off`}
                  onCheckedChange={(ligado) =>
                    void props.onMudar(gt`Couldn't change the key`, {
                      action: "apiKeySave",
                      id: chave.id,
                      label: chave.label,
                      variable: chave.variable,
                      enabled: ligado,
                    })
                  }
                />
                <Button size="sm" variant="outline" onClick={() => setAEditar({ chave })}>
                  {gt`Edit`}
                </Button>
                <Button
                  size="sm"
                  variant="destructive-outline"
                  onClick={() => props.onRemover(chave)}
                >
                  {gt`Remove`}
                </Button>
              </span>
            }
          />
        ))
      )}
      <Dialog
        open={aEditar !== null}
        onOpenChange={(open) => {
          if (!open) setAEditar(null);
        }}
      >
        {aEditar === null ? null : (
          <DialogoChave
            key={aEditar.chave?.id ?? "nova"}
            chave={aEditar.chave}
            onFechar={() => setAEditar(null)}
            onMudar={props.onMudar}
          />
        )}
      </Dialog>
    </SettingsSection>
  );
}

const VARIAVEL_EXEMPLO = "OPENAI_API_KEY";

const variavelSugerida = (nome: string) => {
  const base = nome
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return base === "" ? "" : `${base}_API_KEY`;
};

function DialogoChave(props: {
  readonly chave: JocaApiKeyView | null;
  readonly onFechar: () => void;
  readonly onMudar: Mudar;
}) {
  const gt = useGT();
  const id = useId();
  const [label, setLabel] = useState(props.chave?.label ?? "");
  const [variable, setVariable] = useState(props.chave?.variable ?? "");
  const [valor, setValor] = useState("");
  const [aGravar, setAGravar] = useState(false);

  const gravar = async () => {
    setAGravar(true);
    const ok = await props.onMudar(gt`Couldn't save the key`, {
      action: "apiKeySave",
      ...(props.chave === null ? {} : { id: props.chave.id }),
      label,
      variable: variable.trim() === "" ? variavelSugerida(label) : variable,
      ...(valor === "" ? {} : { value: valor }),
    });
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
          <DialogTitle>{props.chave === null ? gt`Add API key` : gt`Edit API key`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-nome`}>{gt`Name`}</Label>
              <Input
                id={`${id}-nome`}
                value={label}
                autoComplete="off"
                placeholder={gt`e.g. Higgsfield`}
                data-joca-sem-traducao
                onChange={(event) => setLabel(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-variavel`}>{gt`Environment variable`}</Label>
              <Input
                id={`${id}-variavel`}
                value={variable}
                spellCheck={false}
                autoComplete="off"
                placeholder={variavelSugerida(label) || VARIAVEL_EXEMPLO}
                data-joca-sem-traducao
                onChange={(event) => setVariable(event.target.value.toUpperCase())}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-valor`}>{gt`Key`}</Label>
              <Input
                id={`${id}-valor`}
                type="password"
                value={valor}
                autoComplete="new-password"
                placeholder={
                  props.chave === null ? undefined : gt`Leave empty to keep the stored one`
                }
                onChange={(event) => setValor(event.target.value)}
              />
              <p className="text-muted-foreground text-xs">
                {gt`Kept in this machine's secret store. Only its last four characters are shown.`}
              </p>
            </div>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onFechar} disabled={aGravar}>
            {gt`Cancel`}
          </Button>
          <Button type="submit" disabled={aGravar}>
            {gt`Save`}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}

function SeccaoGoogle(props: {
  readonly contas: ReadonlyArray<JocaGoogleAccountView>;
  readonly servico: Servicos["google"];
  readonly gwsInstalado: boolean;
  readonly onMudar: Mudar;
  readonly onEntrar: (input: JocaConnectionLoginInput) => Promise<void>;
  readonly onReler: () => void;
  readonly onRemover: (conta: JocaGoogleAccountView) => void;
}) {
  const gt = useGT();
  const [aJuntar, setAJuntar] = useState(false);
  const estado: Record<JocaGoogleAccountView["status"], string> = {
    connected: gt`Connected`,
    "signed-out": gt`Not signed in`,
    unknown: gt`Unknown`,
  };
  return (
    <SettingsSection
      id="joca-connections-google"
      title={gt`Google accounts`}
      headerAction={
        <span className="flex items-center gap-1">
          <Button size="sm" variant="ghost" onClick={props.onReler}>
            {gt`Refresh`}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setAJuntar(true)}>
            {gt`Add account`}
          </Button>
        </span>
      }
    >
      <SettingsRow
        title={gt`Gmail, Calendar and Drive through gws`}
        description={
          props.gwsInstalado
            ? gt`Your assistants, their routines and any agent that runs gws can use these accounts.`
            : gt`Signing in installs gws (Google Workspace CLI) on this machine.`
        }
      />
      {typeof props.servico === "object" ? (
        <SettingsRow title={gt`Google did not answer`} description={props.servico.erro} />
      ) : null}
      {props.contas.length === 0 ? (
        <SettingsRow title={gt`No Google accounts`} />
      ) : (
        props.contas.map((conta) => (
          <SettingsRow
            key={conta.id}
            title={
              <span>
                <Dado>{conta.label}</Dado>{" "}
                <span className="text-muted-foreground text-xs" data-joca-sem-traducao>
                  {conta.label === conta.id ? "" : conta.id}
                </span>
              </span>
            }
            description={
              <span data-joca-sem-traducao>{conta.user ?? `~/.config/${conta.folder}`}</span>
            }
            status={
              <Badge
                variant={
                  conta.status === "connected"
                    ? "success"
                    : conta.status === "unknown" && props.servico === "a-ler"
                      ? "outline"
                      : "warning"
                }
              >
                {conta.status === "unknown" && props.servico === "a-ler"
                  ? gt`Checking…`
                  : estado[conta.status]}
              </Badge>
            }
            control={
              <span className="flex items-center gap-1">
                {conta.status === "connected" ||
                (conta.status === "unknown" && props.servico === "a-ler") ? null : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void props.onEntrar({ cli: "gws", accountId: conta.id })}
                  >
                    {gt`Sign in`}
                  </Button>
                )}
                {conta.source === "detected" ? null : (
                  <Button
                    size="sm"
                    variant="destructive-outline"
                    onClick={() => props.onRemover(conta)}
                  >
                    {gt`Remove`}
                  </Button>
                )}
              </span>
            }
          />
        ))
      )}
      <Dialog open={aJuntar} onOpenChange={setAJuntar}>
        {aJuntar ? (
          <DialogoConta
            onFechar={() => setAJuntar(false)}
            onGravar={async (contaId, label) => {
              const ok = await props.onMudar(gt`Couldn't add the account`, {
                action: "googleAccountSave",
                id: contaId,
                label,
              });
              if (!ok) return;
              setAJuntar(false);
              await props.onEntrar({ cli: "gws", accountId: contaId.trim().toLowerCase() });
            }}
          />
        ) : null}
      </Dialog>
    </SettingsSection>
  );
}

function DialogoConta(props: {
  readonly onFechar: () => void;
  readonly onGravar: (id: string, label: string) => Promise<void>;
}) {
  const gt = useGT();
  const id = useId();
  const [label, setLabel] = useState("");
  const [contaId, setContaId] = useState("");
  const [aGravar, setAGravar] = useState(false);
  const sugerido = label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^[^a-z]+|-+$/g, "");
  const final = contaId.trim() === "" ? sugerido : contaId;
  return (
    <DialogPopup className="sm:max-w-md">
      <form
        className="flex min-h-0 flex-col"
        onSubmit={(event) => {
          event.preventDefault();
          event.stopPropagation();
          setAGravar(true);
          void props
            .onGravar(final, label.trim() === "" ? final : label)
            .finally(() => setAGravar(false));
        }}
      >
        <DialogHeader>
          <DialogTitle>{gt`Add Google account`}</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-nome`}>{gt`Name`}</Label>
              <Input
                id={`${id}-nome`}
                value={label}
                autoComplete="off"
                placeholder={gt`e.g. Shop`}
                data-joca-sem-traducao
                onChange={(event) => setLabel(event.target.value)}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-id`}>{gt`Short id (folder gws-<id>)`}</Label>
              <Input
                id={`${id}-id`}
                value={contaId}
                spellCheck={false}
                autoComplete="off"
                placeholder={sugerido || "loja"}
                data-joca-sem-traducao
                onChange={(event) => setContaId(event.target.value.toLowerCase())}
              />
            </div>
            <p className="text-muted-foreground text-xs">
              {gt`After saving, a terminal opens with gws auth login for this account. Sign in with the Google account you want here.`}
            </p>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onFechar} disabled={aGravar}>
            {gt`Cancel`}
          </Button>
          <Button type="submit" disabled={aGravar || final === ""}>
            {gt`Save and sign in`}
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
