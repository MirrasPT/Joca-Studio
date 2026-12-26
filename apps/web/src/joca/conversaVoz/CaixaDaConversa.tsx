// JOCA: VOZ-LIVE — the call box: who is talking, the state, the captions and the controls. It only
// draws; the conversation itself is in `ConversaPorVoz`.
import { useGT } from "gt-react";
import {
  MicIcon,
  MicOffIcon,
  MonitorUpIcon,
  MonitorXIcon,
  PencilIcon,
  SquareIcon,
  XIcon,
} from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";

import { useMediaQuery } from "~/hooks/useMediaQuery";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { SharedTooltipTrigger } from "../../components/ui/shared-tooltip";
import { OlhoDaConversa, type EstadoDoOlho } from "./OlhoDaConversa";

export interface EstadoDaCaixa {
  readonly olho: EstadoDoOlho;
  readonly nivel: number;
  readonly titulo: string;
  readonly dica: string | null;
  readonly falaOAssistente: boolean;
  readonly silenciado: boolean;
  /** The microphone failed for good; only "try again" brings it back. */
  readonly desistiu: boolean;
  /** Something is being said or done that stop would end. */
  readonly podeParar: boolean;
  /** What the person said, so far. */
  readonly disse: string;
  readonly podeCorrigir: boolean;
  /** The rewrite being typed in the box. It outlives the box, which moves with the chat on screen. */
  readonly rascunho: string | null;
  readonly escreverRascunho: (texto: string) => void;
  /** What is being read aloud, or was last. */
  readonly ouve: string;
  /** Sharing the screen with the chat; null where it cannot be done. */
  readonly ecra: {
    /** What is being shared, in the person's words; null while nothing is. */
    readonly alvo: string | null;
    readonly alternar: () => void;
  } | null;
  readonly alternarMicrofone: () => void;
  readonly parar: () => void;
  readonly tentarDeNovo: () => void;
  readonly terminar: () => void;
  readonly comecarCorrecao: () => void;
  readonly largarCorrecao: () => void;
  readonly corrigir: (texto: string) => void;
}

export function CaixaDaConversa(
  props: EstadoDaCaixa & {
    /** In its chat the box takes the keyboard when it opens; the floating bar never does. */
    readonly focar?: boolean;
  },
) {
  const gt = useGT();
  const regiao = useRef<HTMLDivElement | null>(null);
  const { focar } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves keyboard focus into the live box it opens, so Escape and Tab start there
  useEffect(() => {
    if (focar) regiao.current?.focus();
  }, [focar]);

  return (
    <div
      ref={regiao}
      role="region"
      aria-label={gt`Voice conversation`}
      tabIndex={-1}
      onKeyDown={(event) => {
        if (event.key === "Escape") props.terminar();
      }}
      className="relative z-10 flex min-h-24 flex-col justify-center gap-2 rounded-2xl px-3 py-3 outline-none sm:px-4"
    >
      <div className="flex items-center gap-3 sm:gap-4">
        <OlhoDaConversa estado={props.olho} nivel={props.nivel} />
        <div className="flex min-w-0 flex-1 flex-col gap-1.5">
          <div className="flex min-w-0 items-baseline gap-2">
            <p role="status" className="shrink-0 text-sm font-medium text-foreground">
              {props.titulo}
            </p>
            <p className="min-w-0 truncate text-xs text-muted-foreground">{props.dica}</p>
          </div>
          <OndaDaConversa nivel={props.nivel} falaOJoca={props.falaOAssistente} />
        </div>
        {props.desistiu ? (
          <Button type="button" size="sm" variant="outline" onClick={props.tentarDeNovo}>
            {gt`Try again`}
          </Button>
        ) : null}
        <div className="flex shrink-0 items-center gap-1.5">
          <ControloDeVoz
            rotulo={props.silenciado ? gt`Turn microphone on` : gt`Mute microphone`}
            pressionado={props.silenciado}
            onClick={props.alternarMicrofone}
          >
            {props.silenciado ? <MicOffIcon /> : <MicIcon />}
          </ControloDeVoz>
          {props.ecra ? (
            <ControloDeVoz
              rotulo={props.ecra.alvo === null ? gt`Share your screen` : gt`Stop sharing`}
              pressionado={props.ecra.alvo !== null}
              onClick={props.ecra.alternar}
            >
              {props.ecra.alvo === null ? <MonitorUpIcon /> : <MonitorXIcon />}
            </ControloDeVoz>
          ) : null}
          {props.podeParar ? (
            <ControloDeVoz rotulo={gt`Stop`} onClick={props.parar}>
              <SquareIcon />
            </ControloDeVoz>
          ) : null}
          <ControloDeVoz
            rotulo={gt`End voice mode`}
            variante="destructive"
            onClick={props.terminar}
          >
            <XIcon />
          </ControloDeVoz>
        </div>
      </div>
      {props.ecra && props.ecra.alvo !== null ? (
        <p className="truncate text-xs text-primary">
          {gt`Sharing your screen: ${{ source: props.ecra.alvo }}`}
        </p>
      ) : null}
      <Legendas {...props} />
    </div>
  );
}

/** What was said and what is being heard. What the person said can be rewritten. */
function Legendas(props: EstadoDaCaixa) {
  const gt = useGT();
  const { rascunho, escreverRascunho } = props;
  // Only the box where the rewrite began takes the keyboard: the floating bar never steals it.
  const [abertaAqui, setAbertaAqui] = useState(false);
  if (props.disse === "" && props.ouve === "" && rascunho === null) return null;
  return (
    <div className="flex min-w-0 flex-col gap-1 text-xs">
      {rascunho !== null ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            props.corrigir(rascunho);
          }}
          onKeyDown={(event) => {
            if (event.key !== "Escape") return;
            // Escape gives up the rewrite, not the conversation.
            event.stopPropagation();
            props.largarCorrecao();
          }}
        >
          <Input
            size="sm"
            autoFocus={abertaAqui}
            aria-label={gt`What you said`}
            value={rascunho}
            onChange={(event) => escreverRascunho(event.target.value)}
          />
          <Button type="submit" size="sm">
            {gt`Send`}
          </Button>
        </form>
      ) : props.disse === "" ? null : (
        <div className="flex min-w-0 items-start gap-1.5">
          <p className="line-clamp-2 min-w-0 flex-1 text-foreground">
            <span className="text-muted-foreground">{gt`You`}: </span>
            <span data-joca-sem-traducao>{props.disse}</span>
          </p>
          {props.podeCorrigir ? (
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              aria-label={gt`Rewrite what you said`}
              onClick={() => {
                setAbertaAqui(true);
                escreverRascunho(props.disse);
                props.comecarCorrecao();
              }}
            >
              <PencilIcon />
            </Button>
          ) : null}
        </div>
      )}
      {props.ouve === "" ? null : (
        <p data-joca-sem-traducao className="line-clamp-2 text-muted-foreground">
          {props.ouve}
        </p>
      )}
    </div>
  );
}

/**
 * The same box, kept in sight inside the app while its chat is not on screen: it says which chat
 * the conversation is in and opens it.
 */
export function BarraDaConversa(props: {
  readonly caixa: EstadoDaCaixa;
  readonly chat: string | null;
  readonly abrirChat: () => void;
}) {
  const gt = useGT();
  return (
    <div className="fixed top-14 right-3 z-40 flex w-120 max-w-[calc(100vw-1.5rem)] flex-col rounded-2xl border border-border bg-popover text-popover-foreground shadow-lg">
      <div className="flex min-w-0 items-center gap-2 px-3 pt-2 sm:px-4">
        <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
          {props.chat === null
            ? gt`Voice conversation in a new chat`
            : gt`Voice conversation in “${{ chat: props.chat }}”`}
        </p>
        <Button type="button" size="xs" variant="outline" onClick={props.abrirChat}>
          {gt`Open chat`}
        </Button>
      </div>
      <CaixaDaConversa {...props.caixa} />
    </div>
  );
}

/** A round voice control; its name shows as a tooltip and is its accessible name. */
function ControloDeVoz(props: {
  readonly rotulo: string;
  readonly onClick: () => void;
  readonly children: ReactNode;
  readonly pressionado?: boolean;
  readonly variante?: "outline" | "destructive";
}) {
  return (
    <SharedTooltipTrigger
      render={
        <Button
          type="button"
          size="icon-lg-pill"
          variant={props.variante ?? (props.pressionado ? "secondary" : "outline")}
          aria-label={props.rotulo}
          aria-pressed={props.pressionado}
          onClick={props.onClick}
        />
      }
      label={props.rotulo}
    >
      {props.children}
    </SharedTooltipTrigger>
  );
}

const BARRAS = Array.from({ length: 28 }, (_, index) => String(index));

/** Who is talking, as a wave: the person's voice in the foreground colour, the reply in the accent. */
function OndaDaConversa(props: { readonly nivel: number; readonly falaOJoca: boolean }) {
  const reduzido = useMediaQuery("(prefers-reduced-motion: reduce)");
  const barras = useRef<Array<HTMLSpanElement | null>>([]);
  const niveis = useRef(Array<number>(BARRAS.length).fill(0));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the bars natively as levels arrive, without a React render per bar
  useEffect(() => {
    const lista = niveis.current;
    lista.copyWithin(0, 1);
    lista[lista.length - 1] = props.nivel;
    barras.current.forEach((barra, index) => {
      if (!barra) return;
      const nivel = lista[index] ?? 0;
      barra.style.opacity = String(0.35 + nivel * 0.6);
      barra.style.transform = `scaleY(${reduzido ? 0.35 : Math.max(0.15, Math.min(1, nivel))})`;
    });
  }, [reduzido, props.nivel]);

  return (
    <div
      aria-hidden
      className={
        props.falaOJoca
          ? "flex h-6 items-center gap-1 overflow-hidden text-primary"
          : "flex h-6 items-center gap-1 overflow-hidden text-foreground"
      }
    >
      {BARRAS.map((id, index) => (
        <span
          key={id}
          ref={(barra) => {
            barras.current[index] = barra;
          }}
          className="h-full w-1 shrink-0 origin-center scale-y-15 rounded-full bg-current opacity-35 transition-[transform,opacity] duration-100 ease-out motion-reduce:transition-none"
        />
      ))}
    </div>
  );
}
