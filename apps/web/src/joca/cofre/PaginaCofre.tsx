/* oxlint-disable t3code/no-untranslated-copy -- o texto deste ficheiro traduz-se pelo dicionário do JOCA (joca/i18n/pt-PT.json). */
// Joca Studio — U3: Definições → Palavras-passe. Lista os logins guardados pelo browser interno, por
// origem, com procurar, mostrar (o processo principal pede Touch ID quando o Mac o tem), editar e
// apagar, e os sites marcados «Nunca» (com a volta atrás). Só na app de computador.
// Origens, utilizadores e palavras-passe são dados do dono: ficam fora da camada de tradução.
import { readVaultContents } from "@t3tools/client-runtime/state/joca-cofre";
import { useAtomValue } from "@effect/atom-react";
import { getMessages, useGT, useMessages } from "gt-react";
import { useEffect, useId, useState } from "react";

import {
  SettingsPageContainer,
  SettingsRow,
  SettingsSection,
  SettingsUnavailableGroup,
} from "~/components/settings/settingsLayout";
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
import { toastManager } from "~/components/ui/toast";
import { localEnvironmentIdAtom } from "~/state/primaryEnvironment";

import { JocaCofreRow } from "../assistente/cofre/DefinicaoCofre";
import { JocaLimitesRow } from "../assistente/regras/DefinicaoLimites";
import { BotaoExplicacao } from "../definicoes/BotaoExplicacao";
import { EXPLICACOES } from "../definicoes/explicacoes";
import { useIsJocaScreenRecordingActive } from "../ecra/estado";
import { cofre, cofreDisponivel, type EntradaCofre, type ListaCofre } from "./ponte";
import { PalavrasAMudar } from "./PalavrasAMudar";
import { textoDoErro } from "./textos";
import { textoDoEcra } from "~/joca/i18n/texto";

/** Uma palavra-passe mostrada volta a esconder-se sozinha. */
const MOSTRAR_MS = 30_000;

type Estado =
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly lista: ListaCofre }
  | { readonly status: "error"; readonly message: string };

const estadoDe = (valor: unknown): Estado =>
  typeof valor === "object" &&
  valor !== null &&
  Array.isArray((valor as ListaCofre).entradas) &&
  Array.isArray((valor as ListaCofre).nunca)
    ? { status: "ready", lista: valor as ListaCofre }
    : { status: "error", message: "The password list has an unexpected shape." };

export function PaginaCofre() {
  const gt = useGT();
  const gravandoEcra = useIsJocaScreenRecordingActive();
  const environmentId = useAtomValue(localEnvironmentIdAtom);
  return (
    <SettingsPageContainer>
      {gravandoEcra || environmentId === null ? null : (
        <PalavrasAMudar environmentId={environmentId} />
      )}
      <SettingsSection
        id="saved-passwords"
        title="Saved passwords"
        titleAction={<BotaoExplicacao explicacao={EXPLICACOES.savedPasswords} />}
      >
        {gravandoEcra ? (
          <SettingsUnavailableGroup message={gt`Vault hidden while recording`}>
            <SettingsRow title="Saved passwords" description={gt`Vault hidden while recording`} />
          </SettingsUnavailableGroup>
        ) : cofreDisponivel() ? (
          <ListaPasswords />
        ) : (
          <SettingsUnavailableGroup message="Only available in the desktop app.">
            <SettingsRow
              title="Saved passwords"
              description="Logins the built-in browser saved after you signed in."
            />
          </SettingsUnavailableGroup>
        )}
      </SettingsSection>
      {/* JOCA: COFRE-SRV — the cards and the vault machine, next to the passwords they share it with. */}
      <SettingsSection
        id="joca-cards"
        title={gt`Cards and vault`}
        titleAction={<BotaoExplicacao explicacao={EXPLICACOES.cardsVault} />}
      >
        <JocaCofreRow />
        <JocaLimitesRow />
      </SettingsSection>
    </SettingsPageContainer>
  );
}

function ListaPasswords() {
  const messages = useMessages();
  const [estado, setEstado] = useState<Estado>({ status: "loading" });
  const [procura, setProcura] = useState("");
  const [aEditar, setAEditar] = useState<EntradaCofre | null>(null);
  const [aApagar, setAApagar] = useState<EntradaCofre | null>(null);
  const searchId = useId();

  const aplicar = (valor: unknown) => setEstado(estadoDe(valor));
  const correr = (pedido: () => Promise<unknown> | undefined, falhou: string) => {
    void pedido()
      ?.then(aplicar)
      .catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: falhou,
          description: textoDoErro(error, messages),
        }),
      );
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lê o cofre do processo principal ao abrir a página.
  useEffect(() => {
    let vivo = true;
    // Again after an import or an old version restored further down the page.
    const parar = readVaultContents(
      () =>
        void cofre()
          ?.listSavedPasswords()
          .then((valor) => {
            if (vivo) setEstado(estadoDe(valor));
          })
          .catch(async (error: unknown) => {
            const resolve = await getMessages();
            if (vivo) setEstado({ status: "error", message: textoDoErro(error, resolve) });
          }),
    );
    return () => {
      vivo = false;
      parar();
    };
  }, []);

  if (estado.status === "loading") {
    return <SettingsRow title="Loading saved passwords…" />;
  }
  if (estado.status === "error") {
    return <SettingsRow title="Couldn’t load saved passwords" description={estado.message} />;
  }
  const { lista } = estado;
  if (lista.estado !== "pronto") {
    return (
      <SettingsRow
        title="Saved passwords are unavailable"
        description={textoDoErro(new Error(`joca-cofre:${lista.estado}`), messages)}
      />
    );
  }

  const termo = procura.trim().toLowerCase();
  const visiveis = lista.entradas
    .filter(
      (entrada) =>
        termo === "" ||
        entrada.origin.toLowerCase().includes(termo) ||
        entrada.username.toLowerCase().includes(termo),
    )
    .toSorted((a, b) => a.origin.localeCompare(b.origin) || a.username.localeCompare(b.username));

  return (
    <>
      <SettingsRow
        title={<label htmlFor={searchId}>Search</label>}
        description={`${lista.entradas.length} saved`}
        control={
          <Input
            id={searchId}
            type="search"
            value={procura}
            placeholder="Site or username"
            className="w-full sm:w-64"
            onChange={(event) => setProcura(event.target.value)}
          />
        }
      />
      {lista.entradas.length === 0 ? (
        <SettingsRow
          title="No saved passwords"
          description="When you sign in on a site in the built-in browser, Joca Studio offers to save the login."
        />
      ) : visiveis.length === 0 ? (
        <SettingsRow title="No match" description="Try another site or username." />
      ) : (
        visiveis.map((entrada) => (
          <LinhaEntrada
            key={entrada.id}
            entrada={entrada}
            onEditar={() => setAEditar(entrada)}
            onApagar={() => setAApagar(entrada)}
          />
        ))
      )}
      {lista.nunca.map((origin) => (
        <SettingsRow
          key={origin}
          title={<span data-joca-sem-traducao>{origin}</span>}
          description="Never offered to save passwords here."
          control={
            <Button
              size="sm"
              variant="outline"
              type="button"
              onClick={() =>
                correr(
                  () => cofre()?.forgetNeverSaveSite({ origin }),
                  textoDoEcra("Couldn’t change the site"),
                )
              }
            >
              Offer again
            </Button>
          }
        />
      ))}
      <Dialog
        open={aEditar !== null}
        onOpenChange={(open) => {
          if (!open) setAEditar(null);
        }}
      >
        {aEditar ? (
          <DialogoEditar
            key={aEditar.id}
            entrada={aEditar}
            onFechar={() => setAEditar(null)}
            onGravado={aplicar}
          />
        ) : null}
      </Dialog>
      <AlertDialog
        open={aApagar !== null}
        onOpenChange={(open) => {
          if (!open) setAApagar(null);
        }}
      >
        {aApagar ? (
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete saved password?</AlertDialogTitle>
              <AlertDialogDescription>
                <span data-joca-sem-traducao>
                  {aApagar.username === ""
                    ? aApagar.origin
                    : `${aApagar.username} · ${aApagar.origin}`}
                </span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogClose render={<Button variant="outline" />}>Cancel</AlertDialogClose>
              <Button
                variant="destructive"
                onClick={() => {
                  const { id } = aApagar;
                  setAApagar(null);
                  correr(
                    () => cofre()?.removeSavedPassword({ id }),
                    textoDoEcra("Couldn’t delete the password"),
                  );
                }}
              >
                Delete
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        ) : null}
      </AlertDialog>
    </>
  );
}

function LinhaEntrada(props: {
  readonly entrada: EntradaCofre;
  readonly onEditar: () => void;
  readonly onApagar: () => void;
}) {
  const { entrada } = props;
  const messages = useMessages();
  const [mostrada, setMostrada] = useState<string | null>(null);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- prazo: a palavra-passe mostrada esconde-se sozinha.
  useEffect(() => {
    if (mostrada === null) return;
    const prazo = setTimeout(() => setMostrada(null), MOSTRAR_MS);
    return () => clearTimeout(prazo);
  }, [mostrada]);

  const mostrar = () => {
    if (mostrada !== null) return setMostrada(null);
    void cofre()
      ?.showSavedPassword({ id: entrada.id })
      .then((valor) => {
        const password = (valor as { readonly password?: unknown }).password;
        if (typeof password === "string") setMostrada(password);
      })
      .catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: textoDoEcra("Password not shown"),
          description: textoDoErro(error, messages),
        }),
      );
  };

  return (
    <SettingsRow
      title={
        entrada.username === "" ? (
          "No username"
        ) : (
          <span data-joca-sem-traducao>{entrada.username}</span>
        )
      }
      description={
        <span className="flex flex-col gap-0.5">
          <span data-joca-sem-traducao>{entrada.origin}</span>
          <span className="font-mono" data-joca-sem-traducao>
            {mostrada ?? "••••••••"}
          </span>
        </span>
      }
      control={
        <span className="flex items-center gap-1">
          <Button size="sm" variant="outline" type="button" onClick={mostrar}>
            {mostrada === null ? "Show" : "Hide"}
          </Button>
          <Button size="sm" variant="outline" type="button" onClick={props.onEditar}>
            Edit
          </Button>
          <Button size="sm" variant="destructive-outline" type="button" onClick={props.onApagar}>
            Delete
          </Button>
        </span>
      }
    />
  );
}

function DialogoEditar(props: {
  readonly entrada: EntradaCofre;
  readonly onFechar: () => void;
  readonly onGravado: (valor: unknown) => void;
}) {
  const id = useId();
  const [username, setUsername] = useState(props.entrada.username);
  const [password, setPassword] = useState("");
  const messages = useMessages();
  const [erro, setErro] = useState<string | null>(null);
  const [aGravar, setAGravar] = useState(false);

  const gravar = async () => {
    setAGravar(true);
    try {
      props.onGravado(
        await cofre()?.editSavedPassword({
          id: props.entrada.id,
          ...(username !== props.entrada.username ? { username } : {}),
          // Vazio mantém a palavra-passe atual.
          ...(password !== "" ? { password } : {}),
        }),
      );
      props.onFechar();
    } catch (error) {
      setErro(textoDoErro(error, messages));
    }
    setAGravar(false);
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
          <DialogTitle>Edit saved password</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <p className="text-muted-foreground text-sm" data-joca-sem-traducao>
              {props.entrada.origin}
            </p>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-username`}>Username</Label>
              <Input
                id={`${id}-username`}
                value={username}
                autoComplete="off"
                spellCheck={false}
                data-joca-sem-traducao
                onChange={(event) => {
                  setUsername(event.target.value);
                  setErro(null);
                }}
              />
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={`${id}-password`}>New password</Label>
              <Input
                id={`${id}-password`}
                type="password"
                value={password}
                autoComplete="new-password"
                placeholder="Leave empty to keep the current one"
                onChange={(event) => {
                  setPassword(event.target.value);
                  setErro(null);
                }}
              />
            </div>
            {erro ? (
              <p role="alert" className="text-destructive">
                {erro}
              </p>
            ) : null}
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={props.onFechar} disabled={aGravar}>
            Cancel
          </Button>
          <Button type="submit" disabled={aGravar}>
            Save
          </Button>
        </DialogFooter>
      </form>
    </DialogPopup>
  );
}
