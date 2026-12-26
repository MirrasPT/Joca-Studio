import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import {
  isAssistantSender,
  setAssistantToggle,
  setAssistantWebContents,
  toggleAssistantWindow,
} from "./registo.ts";

afterEach(() => {
  setAssistantWebContents(undefined);
  setAssistantToggle(undefined);
});

describe("janela do JOCA: registo", () => {
  it("trusts only the registered window's top frame", () => {
    const mainFrame = {};
    setAssistantWebContents({ id: 7, mainFrame, isDestroyed: () => false });

    expect(isAssistantSender({ sender: { id: 7 }, senderFrame: mainFrame })).toBe(true);
    expect(isAssistantSender({ sender: { id: 7 }, senderFrame: {} })).toBe(false);
    expect(isAssistantSender({ sender: { id: 7 } })).toBe(false);
    expect(isAssistantSender({ sender: { id: 8 }, senderFrame: mainFrame })).toBe(false);
  });

  it("trusts nobody without a registered window", () => {
    const mainFrame = {};
    expect(isAssistantSender({ sender: { id: 7 }, senderFrame: mainFrame })).toBe(false);
    expect(isAssistantSender({ sender: { id: 7 } })).toBe(false);

    setAssistantWebContents({ id: 7, mainFrame, isDestroyed: () => false });
    setAssistantWebContents(undefined);
    expect(isAssistantSender({ sender: { id: 7 }, senderFrame: mainFrame })).toBe(false);
  });

  it("stops trusting a destroyed window", () => {
    const mainFrame = {};
    let destroyed = false;
    setAssistantWebContents({ id: 7, mainFrame, isDestroyed: () => destroyed });
    expect(isAssistantSender({ sender: { id: 7 }, senderFrame: mainFrame })).toBe(true);
    destroyed = true;
    expect(isAssistantSender({ sender: { id: 7 }, senderFrame: mainFrame })).toBe(false);
  });

  it("toggles through the registered function and does nothing without one", () => {
    expect(() => toggleAssistantWindow()).not.toThrow();

    const toggle = vi.fn();
    setAssistantToggle(toggle);
    toggleAssistantWindow();
    expect(toggle).toHaveBeenCalledTimes(1);

    setAssistantToggle(undefined);
    toggleAssistantWindow();
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});
