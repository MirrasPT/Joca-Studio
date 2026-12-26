/* oxlint-disable t3code/no-untranslated-copy -- o texto deste ficheiro traduz-se pelo dicionário do JOCA (joca/i18n/pt-PT.json). */
// Joca Studio — U3: barra do cofre por baixo da barra de endereço. Pergunta «Guardar palavra-passe?»
// depois de um login no browser e sugere preencher quando um campo de login ganha foco. Vive na app,
// não na página: a página nunca vê esta barra nem os utilizadores guardados. Só na app de computador.
import { KeyRound, X } from "lucide-react";
import { useSyncExternalStore } from "react";

import { Button } from "~/components/ui/button";
import { toastManager } from "~/components/ui/toast";

import {
  cofre,
  cofreDisponivel,
  type OfertaCofre,
  type ResultadoPreencher,
  type SugestaoCofre,
} from "./ponte";
import { textoDoErro, textoDoPreenchimento } from "./textos";
import { useMessages } from "gt-react";
import { textoDoEcra } from "~/joca/i18n/texto";

type Aviso =
  | { readonly tipo: "oferta"; readonly oferta: OfertaCofre }
  | { readonly tipo: "sugestao"; readonly sugestao: SugestaoCofre };

// Lei 1: uma sugestão que ninguém usa sai sozinha; a oferta sai quando caduca no processo principal.
const SUGESTAO_MS = 30_000;

let atual: Aviso | null = null;
let prazo: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
let desligar: (() => void) | undefined;

const publicar = (proximo: Aviso | null, duracaoMs?: number) => {
  clearTimeout(prazo);
  atual = proximo;
  if (proximo && duracaoMs !== undefined)
    prazo = setTimeout(() => {
      if (atual === proximo) publicar(null);
    }, duracaoMs);
  for (const listener of listeners) listener();
};

const subscribe = (listener: () => void) => {
  const api = cofre();
  if (listeners.size === 0 && api) {
    const semOferta = api.onPasswordOffer((oferta) =>
      publicar({ tipo: "oferta", oferta }, oferta.expiraEmMs),
    );
    const semSugestao = api.onPasswordSuggestion((sugestao) => {
      // Uma pergunta por responder ganha a uma sugestão.
      if (atual?.tipo !== "oferta") publicar({ tipo: "sugestao", sugestao }, SUGESTAO_MS);
    });
    desligar = () => {
      semOferta();
      semSugestao();
    };
  }
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      desligar?.();
      desligar = undefined;
    }
  };
};

export function BarraCofre({ visible }: { readonly visible: boolean }) {
  return cofreDisponivel() && visible ? <BarraCofreConteudo /> : null;
}

function BarraCofreConteudo() {
  const aviso = useSyncExternalStore(subscribe, () => atual);
  if (!aviso) return null;
  return (
    <div
      role="group"
      aria-label="Saved passwords"
      className="flex min-h-9 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-border/60 bg-background px-3 py-1 text-xs"
    >
      <KeyRound aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      {aviso.tipo === "oferta" ? (
        <Oferta oferta={aviso.oferta} />
      ) : (
        <Sugestao sugestao={aviso.sugestao} />
      )}
    </div>
  );
}

function Origem({ origin }: { readonly origin: string }) {
  return (
    <span className="min-w-0 truncate font-medium text-foreground" data-joca-sem-traducao>
      {origin}
    </span>
  );
}

function Oferta({ oferta }: { readonly oferta: OfertaCofre }) {
  const messages = useMessages();
  const responder = (escolha: "guardar" | "agora-nao" | "nunca") => {
    publicar(null);
    void cofre()
      ?.answerPasswordOffer({ ofertaId: oferta.ofertaId, escolha })
      .then(() => {
        if (escolha === "guardar")
          toastManager.add({ type: "success", title: textoDoEcra("Password saved") });
      })
      .catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: textoDoEcra("Couldn’t save the password"),
          description: textoDoErro(error, messages),
        }),
      );
  };
  return (
    <>
      <span className="text-muted-foreground">
        {oferta.atualizar ? "Update saved password?" : "Save password?"}
      </span>
      <Origem origin={oferta.origin} />
      {oferta.username !== "" ? (
        <span className="min-w-0 truncate text-muted-foreground" data-joca-sem-traducao>
          {oferta.username}
        </span>
      ) : null}
      <span className="ms-auto flex shrink-0 items-center gap-1">
        <Button size="xs" type="button" onClick={() => responder("guardar")}>
          {oferta.atualizar ? "Update" : "Save"}
        </Button>
        <Button size="xs" variant="ghost" type="button" onClick={() => responder("agora-nao")}>
          Not now
        </Button>
        {oferta.atualizar ? null : (
          <Button size="xs" variant="ghost-muted" type="button" onClick={() => responder("nunca")}>
            Never for this site
          </Button>
        )}
      </span>
    </>
  );
}

function Sugestao({ sugestao }: { readonly sugestao: SugestaoCofre }) {
  const messages = useMessages();
  const preencher = (id: string) => {
    publicar(null);
    void cofre()
      ?.fillSavedPassword({ guestId: sugestao.guestId, id })
      .then((resultado) => {
        const lido = resultado as ResultadoPreencher;
        if (!lido.ok)
          toastManager.add({
            type: "error",
            title: textoDoEcra("Login not filled"),
            description: textoDoPreenchimento(lido.reason, messages),
          });
      })
      .catch((error: unknown) =>
        toastManager.add({
          type: "error",
          title: textoDoEcra("Login not filled"),
          description: textoDoErro(error, messages),
        }),
      );
  };
  return (
    <>
      <span className="text-muted-foreground">Fill saved login on</span>
      <Origem origin={sugestao.origin} />
      <span className="ms-auto flex shrink-0 flex-wrap items-center gap-1">
        {sugestao.contas.map((conta) => (
          <Button
            key={conta.id}
            size="xs"
            variant="outline"
            type="button"
            onClick={() => preencher(conta.id)}
          >
            {conta.username === "" ? (
              "No username"
            ) : (
              <span className="max-w-48 truncate" data-joca-sem-traducao>
                {conta.username}
              </span>
            )}
          </Button>
        ))}
        <Button
          size="icon-xs"
          variant="ghost-muted"
          type="button"
          aria-label="Dismiss"
          onClick={() => publicar(null)}
        >
          <X aria-hidden />
        </Button>
      </span>
    </>
  );
}
