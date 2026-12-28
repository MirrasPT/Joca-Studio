import type { JocaControlOwner, JocaControlSession, JocaOverlayAction } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { criarControlo, SEM_ORDENS } from "../controlo/controlo.ts";
import janelaHtml from "./janela.html?raw";
import { criarSessoes } from "./sessoes.ts";

const sessao: JocaControlSession = {
  sessionId: "s1",
  threadId: "t1",
  name: "Ana",
  asked: { mode: "together", clicks: 0 },
  target: { app: "Bloco de notas", windowId: 42 },
};

/** A página verdadeira da janela pequena ligada ao controlo, sem Electron pelo meio. */
function montar() {
  let dono: JocaControlOwner = SEM_ORDENS;
  const mortes: number[] = [];
  let desenhar: (linhas: unknown) => void = () => undefined;
  const sessoes = criarSessoes(({ sessionId, action }) => {
    if (action !== undefined) controlo.carregar(sessionId, action);
  });
  Object.assign(window, {
    jocaJanela: {
      onRows: (ouvinte: typeof desenhar) => void (desenhar = ouvinte),
      act: (sessionId: string, action: string) => {
        const pedido: JocaOverlayAction = { sessionId, action };
        const estado = sessoes.agir(pedido);
        if (estado?.action !== undefined) controlo.carregar(estado.sessionId, estado.action);
      },
    },
  });
  document.body.innerHTML = janelaHtml;
  // Um guião posto por `innerHTML` não corre, e um elemento novo corria noutro `window`.
  new Function(document.querySelector("script")!.textContent)();
  const controlo = criarControlo(
    {
      registarParar: async () => ({ registado: true, rotulo: "Esc" }),
      largarParar: () => undefined,
      ler: () => dono,
      escrever: (_ficheiro, novo) => void (dono = novo),
      pids: () => [],
      matarDriver: async () => {
        mortes.push(dono.stops);
        return true;
      },
      mostrar: (linha) => {
        sessoes.aplicar(linha, "principal");
        desenhar(sessoes.lista());
      },
      riscar: () => undefined,
      lugarDaJanela: () => undefined,
      arrumador: undefined,
      monitores: () => [],
      falar: () => undefined,
      passarCliques: () => undefined,
      donoNaJanela: () => false,
      ultimoToque: () => undefined,
      hora: () => 0,
      repetir: () => () => undefined,
      agora: () => 0,
      portugues: () => true,
    },
    "ordens.json",
  );
  const botao = (texto: string) =>
    [...document.querySelectorAll("button")].find(({ textContent }) => textContent === texto)!;
  return { controlo, botao, mortes, ler: () => dono };
}

const pedido = { ownerFile: "ordens.json", sessions: [sessao] };

it("os botões do controlo chegam à ordem gravada, com o agente a mudar a linha a meio", async () => {
  const { controlo, botao, mortes, ler } = montar();
  await controlo.receber(pedido);
  const parar = botao("Parar");
  const junto = botao("Em conjunto");
  // O agente passa a outro programa entre a pessoa ver o botão e carregar: é o mesmo botão.
  await controlo.receber({
    ...pedido,
    sessions: [{ ...sessao, target: { app: "Calculadora", windowId: 43 } }],
  });
  expect(botao("Parar")).toBe(parar);
  expect(botao("Em conjunto")).toBe(junto);
  junto.click();
  expect(ler().modes).toEqual({ t1: "together" });
  botao("Parar").click();
  expect(ler()).toMatchObject({ stopped: true, stops: 1 });
  // A ordem já estava gravada quando o serviço foi morto.
  expect(mortes).toEqual([1]);
  botao("Retomar").click();
  expect(ler().stopped).toBe(false);
});
