import type { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("react-native", () => ({ AppState: {}, Linking: {}, Platform: { OS: "android" } }));
vi.mock("expo-notifications", () => ({}));
vi.mock("expo-constants", () => ({ default: {} }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/server", () => ({ environmentServerConfigsAtom: Symbol("configs") }));
vi.mock("../../features/agent-awareness/notificationNavigation", () => ({
  threadOnScreen: () => null,
}));
vi.mock("../assistente/casa", () => ({ ambienteDoJocaAtom: Symbol("casa") }));
vi.mock("./nativo", () => ({ configurarJocaNativo: vi.fn(), esquemaDaApp: () => "t3code" }));
vi.mock("./rpc", () => ({ avisosAoVivo: vi.fn(), correr: vi.fn(), registarPushCommand: {} }));

import { type DependenciasDoRegisto, iniciarRegistoPush } from "./registoPush";

const joca = "env-joca" as EnvironmentId;
const outro = "env-outro" as EnvironmentId;

function montar(token: string | null) {
  let mudarToken: (token: string) => void = () => {};
  const registar = vi.fn<DependenciasDoRegisto["registar"]>(() =>
    Promise.resolve({ _tag: "Success", value: { firebase: true } }),
  );
  const entrega = vi.fn<DependenciasDoRegisto["entrega"]>();
  let mudarConfigs = () => {};
  let ligados = true;
  const deps: DependenciasDoRegisto = {
    lerToken: () => Promise.resolve(token),
    aoMudarToken: (ouvir) => {
      mudarToken = ouvir;
      return () => {};
    },
    lerConfigs: () =>
      new Map([
        ...(ligados ? [[joca, { jocaWorkspaceRoot: "C:/Users/dev/.joca" }] as const] : []),
        [outro, { jocaWorkspaceRoot: undefined }],
      ]) as never,
    aoMudarConfigs: (ouvir) => {
      mudarConfigs = ouvir;
      return () => {};
    },
    registar,
    etiqueta: "Pixel",
    entrega,
  };
  iniciarRegistoPush(deps);
  return {
    registar,
    entrega,
    mudarToken: (novo: string) => mudarToken(novo),
    ligar: (ligar: boolean) => {
      ligados = ligar;
      mudarConfigs();
    },
  };
}

describe("iniciarRegistoPush", () => {
  it("does not call the server without an FCM token", async () => {
    const { registar } = montar(null);
    await Promise.resolve();
    expect(registar).not.toHaveBeenCalled();
  });

  it("registers the token only with servers that have JOCA", async () => {
    const { registar } = montar("tok-1");
    await Promise.resolve();
    expect(registar).toHaveBeenCalledTimes(1);
    expect(registar).toHaveBeenCalledWith(joca, {
      token: "tok-1",
      platform: "android",
      label: "Pixel",
    });
  });

  it("says when nothing will arrive with the app closed", async () => {
    const semToken = montar(null);
    const semConta = montar("tok-1");
    semConta.registar.mockResolvedValueOnce({ _tag: "Success", value: { firebase: false } });
    semConta.mudarToken("tok-2");
    await Promise.resolve();
    await Promise.resolve();
    expect(semToken.entrega).toHaveBeenCalledWith("aparelho", "falta");
    expect(semConta.entrega).toHaveBeenCalledWith(joca, "falta");
  });

  it("keeps a server as unanswered until it replies, also when the call fails", async () => {
    const { registar, entrega, mudarToken } = montar("tok-1");
    registar.mockResolvedValueOnce({ _tag: "Failure", error: "offline" });
    await Promise.resolve();
    await Promise.resolve();
    expect(entrega).toHaveBeenLastCalledWith(joca, "espera");
    mudarToken("tok-2");
    await Promise.resolve();
    expect(entrega).toHaveBeenLastCalledWith(joca, "chega");
  });

  it("forgets what a removed server said, and asks it again if it returns", async () => {
    const { registar, entrega, ligar } = montar("tok-1");
    registar.mockResolvedValueOnce({ _tag: "Failure", error: "offline" });
    await Promise.resolve();
    await Promise.resolve();
    ligar(false);
    expect(entrega).toHaveBeenLastCalledWith(joca, null);
    ligar(true);
    expect(registar).toHaveBeenCalledTimes(2);
  });

  it("registers again when Android hands out a new token", async () => {
    const { registar, mudarToken } = montar("tok-1");
    await Promise.resolve();
    expect(registar).toHaveBeenCalledTimes(1);
    mudarToken("tok-2");
    expect(registar).toHaveBeenLastCalledWith(joca, {
      token: "tok-2",
      platform: "android",
      label: "Pixel",
    });
    expect(registar).toHaveBeenCalledTimes(2);
  });
});
