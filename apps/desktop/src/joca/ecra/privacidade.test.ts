import type * as Electron from "electron";
import { describe, expect, it, vi } from "vite-plus/test";

import { createBrowserPrivacyShield } from "./privacidade.ts";

describe("BrowserPrivacyShield userGesture safety (point 6)", () => {
  it("never grants a fake userGesture (always passes false) on enable, navigation, or disable", async () => {
    const listeners = new Map<string, Array<() => void>>();
    const executeCalls: Array<{ readonly code: string; readonly userGesture: unknown }> = [];

    const makeFrame = () => ({
      isDestroyed: () => false,
      executeJavaScript: vi.fn((code: string, userGesture?: boolean) => {
        executeCalls.push({ code, userGesture });
        return Promise.resolve(undefined);
      }),
    });

    const mainFrame = makeFrame();
    const childFrame = makeFrame();
    const fakeWebContents = {
      isDestroyed: () => false,
      getType: () => "webview",
      mainFrame: {
        ...mainFrame,
        framesInSubtree: [mainFrame, childFrame],
      },
      on: (event: string, fn: () => void) => {
        const list = listeners.get(event) ?? [];
        list.push(fn);
        listeners.set(event, list);
      },
      once: (event: string, fn: () => void) => {
        const list = listeners.get(event) ?? [];
        list.push(fn);
        listeners.set(event, list);
      },
      removeListener: vi.fn(),
    } as unknown as Electron.WebContents;

    const shield = createBrowserPrivacyShield({
      getAllWebContents: () => [fakeWebContents],
      onWebContentsCreated: () => () => undefined,
      isTargetWebContents: () => true,
    });

    await shield.enable();
    expect(executeCalls).toHaveLength(2);
    for (const call of executeCalls) {
      expect(call.userGesture).toBe(false);
    }

    // Trigger navigation re-apply.
    for (const fn of listeners.get("did-navigate") ?? []) fn();
    await Promise.resolve();
    expect(executeCalls.length).toBeGreaterThanOrEqual(4);
    for (const call of executeCalls) {
      expect(call.userGesture).toBe(false);
    }

    await shield.disable();
    expect(executeCalls.length).toBeGreaterThanOrEqual(6);
    for (const call of executeCalls) {
      expect(call.userGesture).toBe(false);
    }
  });
});
