// Joca Studio — as imagens do passo «Conhecer a app»: as peças verdadeiras com dados inventados.
import { AssistantId, type EnvironmentId } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";

import { cn } from "../../lib/utils";
import { COR_DO_ESTADO, TEXTO_DO_ESTADO } from "../assistentes/estadoAoVivo";
import { ImagemDoAssistente } from "../assistentes/ImagemDoAssistente";

const Ponto = ({ cor }: { readonly cor: string | undefined }) => (
  <span className={cn("size-1.5 shrink-0 rounded-full", cor ?? "bg-muted-foreground/40")} />
);

/** Decorative: the text beside each one says the same. */
const Imagem = ({ children }: { readonly children: React.ReactNode }) => (
  <div aria-hidden className="flex w-full max-w-64 flex-col gap-2 text-sm sm:w-64">
    {children}
  </div>
);

export function ImagemDosAssistentes({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const gt = useGT();
  const m = useMessages();
  const inventados = [
    { id: "guide-chief", name: gt`Chief of staff`, icone: "calendar-days", estado: "trabalhar" },
    { id: "guide-curator", name: gt`Curator`, icone: "book-open", estado: "porLer" },
  ] as const;
  return (
    <Imagem>
      {inventados.map((item) => (
        <div key={item.id} className="flex items-center gap-2">
          <ImagemDoAssistente
            environmentId={environmentId}
            assistente={{
              id: AssistantId.make(item.id),
              name: item.name,
              image: { kind: "icon", name: item.icone },
            }}
          />
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="truncate">{item.name}</span>
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <Ponto cor={COR_DO_ESTADO[item.estado]} />
              <span className="truncate">{m(TEXTO_DO_ESTADO[item.estado])}</span>
            </div>
          </div>
        </div>
      ))}
    </Imagem>
  );
}

export function ImagemDoChat() {
  const gt = useGT();
  return (
    <Imagem>
      <p className="ms-auto max-w-[90%] rounded-2xl bg-message px-3 py-1.5">
        {gt`Put the holiday photos in order`}
      </p>
      <p className="text-muted-foreground">{gt`Done: three folders, one for each day.`}</p>
    </Imagem>
  );
}

export function ImagemDosBots() {
  const gt = useGT();
  const m = useMessages();
  const bots = [
    { nome: gt`Find flights`, cor: COR_DO_ESTADO.porLer, estado: gt`Finished` },
    {
      nome: gt`Compare hotels`,
      cor: COR_DO_ESTADO.trabalhar,
      estado: m(TEXTO_DO_ESTADO.trabalhar),
    },
  ];
  return (
    <Imagem>
      <p className="truncate font-medium">{gt`Plan the trip`}</p>
      {bots.map((bot) => (
        <div key={bot.nome} className="flex items-center gap-2 ps-4">
          <Ponto cor={bot.cor} />
          <span className="min-w-0 flex-1 truncate">{bot.nome}</span>
          <span className="shrink-0 text-xs text-muted-foreground">{bot.estado}</span>
        </div>
      ))}
    </Imagem>
  );
}
