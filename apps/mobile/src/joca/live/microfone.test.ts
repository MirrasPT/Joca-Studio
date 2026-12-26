// JOCA: VOZ-LIVE — o microfone da conversa: o som chega como o motor o quer, e nunca fica ligado
// depois de se mandar desligar.
import { MicrofoneRecusado } from "@t3tools/client-runtime/joca/conversa-voz/conversa";
import { expect, it, vi } from "vite-plus/test";

import { criarMicrofone } from "./microfone";
import type { ModuloConversaAudio } from "./moduloConversaAudio";

/** O módulo nativo: guarda quem o ouve, para o teste falar por ele. */
function preparar(iniciar = async () => ({ ecoCancelado: true }), permissao = async () => true) {
  const ouvintes = new Map<string, (evento: unknown) => void>();
  const parar = vi.fn(async () => {});
  const receber = vi.fn<(pcm: Float32Array) => void>();
  const parou = vi.fn<(motivo: string) => void>();
  const modulo = {
    entradas: () => [],
    iniciar,
    parar,
    addListener: (nome: string, ouvinte: (evento: unknown) => void) => {
      ouvintes.set(nome, ouvinte);
      return { remove: () => ouvintes.delete(nome) };
    },
  } as unknown as ModuloConversaAudio;
  const microfone = criarMicrofone({
    modulo,
    permissao,
    ordem: () => [],
    receber,
    parou,
  });
  return {
    microfone,
    parar,
    receber,
    parou,
    ligado: () => ouvintes.size > 0,
    emitir: (nome: string, evento: unknown) => ouvintes.get(nome)?.(evento),
  };
}

it("hands over the sound from -1 to 1, until it is switched off", async () => {
  const a = preparar();
  await a.microfone.ligar();
  a.emitir("aoOuvir", { pcm: Int16Array.of(16_384, -32_768).buffer });
  expect(a.receber).toHaveBeenLastCalledWith(Float32Array.of(0.5, -1));
  a.microfone.desligar();
  expect(a.ligado()).toBe(false);
});

it("tells once that a call took the microphone, and leaves it off", async () => {
  const a = preparar();
  await a.microfone.ligar();
  a.emitir("aoParar", { motivo: "chamada" });
  a.emitir("aoParar", { motivo: "chamada" });
  expect(a.parou.mock.calls).toEqual([["chamada"]]);
  expect(a.ligado()).toBe(false);
});

it("never stays on when switched off while still opening", async () => {
  const aberto = Promise.withResolvers<{ ecoCancelado: boolean }>();
  const abrindo = Promise.withResolvers<void>();
  const a = preparar(() => {
    abrindo.resolve();
    return aberto.promise;
  });
  const ligado = a.microfone.ligar();
  await abrindo.promise;
  a.microfone.desligar();
  const paragens = a.parar.mock.calls.length;
  aberto.resolve({ ecoCancelado: true });
  await expect(ligado).rejects.toThrow("stopped");
  expect(a.parar.mock.calls.length).toBeGreaterThan(paragens);
  expect(a.ligado()).toBe(false);
});

it("says once that no sound is arriving, instead of failing on every piece", async () => {
  const a = preparar();
  await a.microfone.ligar();
  a.emitir("aoOuvir", { pcm: undefined });
  a.emitir("aoOuvir", { pcm: undefined });
  expect(a.parou.mock.calls).toEqual([["microfone"]]);
  expect(a.ligado()).toBe(false);
});

it("tells a refused permission apart from a microphone that failed", async () => {
  const a = preparar(undefined, async () => false);
  await expect(a.microfone.ligar()).rejects.toBeInstanceOf(MicrofoneRecusado);
  expect(a.ligado()).toBe(false);
});
