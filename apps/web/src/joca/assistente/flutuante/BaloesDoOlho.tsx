// Joca Studio — JOCA-OLHO: os balões ao lado do olho. Nada aqui decide aprovações nem pagamentos: «Ver» abre o
// diálogo dos avisos na janela principal, onde o cartão de sempre pede o dono e a biometria.
// (`Baloes.tsx` colidia com `baloes.ts` em discos sem distinção de maiúsculas: Windows e macOS.)
import { useGT } from "gt-react";

import type { Balao } from "./baloes";

function TextoDoEstado(props: { readonly texto: string; readonly destaque: string | undefined }) {
  const indice = props.destaque === undefined ? -1 : props.texto.indexOf(props.destaque);
  if (props.destaque === undefined || indice < 0) return props.texto;
  return (
    <>
      {props.texto.slice(0, indice)}
      <b>{props.destaque}</b>
      {props.texto.slice(indice + props.destaque.length)}
    </>
  );
}

export function Baloes(props: {
  readonly baloes: ReadonlyArray<Balao>;
  /** Voz de resposta (TTS): fora desta onda, por isso sempre falso fora da galeria. */
  readonly falando?: boolean;
  /** Sem chat ainda: o convite para escrever a primeira mensagem na janela principal. */
  readonly onPrimeiraMensagem?: (() => void) | undefined;
  readonly onVerAvisos: () => void;
  readonly onDepois: (balao: Balao) => void;
  readonly onAbrirFio: (alvo: NonNullable<Balao["alvo"]>) => void;
  readonly onVisto: (balao: Balao) => void;
}) {
  const gt = useGT();
  if (props.baloes.length === 0 && props.onPrimeiraMensagem === undefined) return null;
  return (
    <div data-baloes="" role="status" aria-live="polite">
      {props.onPrimeiraMensagem === undefined ? null : (
        <div data-balao="resposta" data-joca-regiao="">
          <span>{gt`We haven't talked yet. Write the first message in the main window.`}</span>
          <br />
          <button type="button" data-acao="" onClick={props.onPrimeiraMensagem}>
            {gt`Write the first message`}
          </button>
        </div>
      )}
      {props.baloes.map((balao) => {
        switch (balao.tipo) {
          case "estado":
            return (
              <div key={balao.id} data-balao="estado" data-joca-regiao="">
                <TextoDoEstado texto={balao.texto} destaque={balao.destaque} />
              </div>
            );
          case "dono":
            return (
              <div
                key={balao.id}
                data-balao="dono"
                data-vivo={balao.vivo ? "" : undefined}
                data-joca-regiao=""
                data-joca-sem-traducao=""
              >
                {balao.texto}
              </div>
            );
          case "resposta":
            return (
              <div
                key={balao.id}
                data-balao="resposta"
                data-joca-regiao=""
                data-joca-sem-traducao=""
              >
                {props.falando ? (
                  <span data-ondas="" aria-hidden>
                    <i />
                    <i />
                    <i />
                  </span>
                ) : null}
                {balao.texto}
              </div>
            );
          case "alerta":
            return (
              <div key={balao.id} data-balao="alerta" data-joca-regiao="">
                <span data-joca-sem-traducao="">{balao.texto}</span>
                <br />
                <button type="button" data-acao="" onClick={props.onVerAvisos}>
                  {gt`View`}
                </button>
                <button type="button" data-acao="sec" onClick={() => props.onDepois(balao)}>
                  {gt({ context: "hide a JOCA notice balloon for now" })`Later`}
                </button>
              </div>
            );
          case "resultado": {
            const alvo = balao.alvo;
            return (
              <div key={balao.id} data-balao="resultado" data-joca-regiao="">
                {balao.hora === undefined ? null : <small>{balao.hora}</small>}
                <h4 data-joca-sem-traducao="">{balao.titulo ?? balao.texto}</h4>
                {alvo === undefined ? null : (
                  <button type="button" data-acao="" onClick={() => props.onAbrirFio(alvo)}>
                    {gt`Open the chat`}
                  </button>
                )}
                <button type="button" data-acao="sec" onClick={() => props.onVisto(balao)}>
                  {gt({ context: "acknowledge a JOCA result" })`OK`}
                </button>
              </div>
            );
          }
        }
      })}
    </div>
  );
}
