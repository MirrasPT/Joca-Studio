// Joca Studio — C14: interruptor «abrir ao iniciar sessão» nas Definições → Acerca de → App.
// Só na app de computador (ponte `jocaDesktop` do preload) e só onde a Electron tem itens de arranque
// (macOS e Windows). Grava no `desktop-settings.json` e o processo principal aplica-o logo.
import { useGT } from "gt-react";
import { useEffect, useState } from "react";

import { SettingsRow } from "../components/settings/settingsLayout";
import { Switch } from "../components/ui/switch";
import { toastManager } from "../components/ui/toast";

interface JocaOpenAtLoginBridge {
  readonly getOpenAtLogin: () => Promise<unknown>;
  readonly setOpenAtLogin: (enabled: boolean) => Promise<unknown>;
}

function openAtLoginBridge(): JocaOpenAtLoginBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const bridge = (window as unknown as { jocaDesktop?: Partial<JocaOpenAtLoginBridge> })
    .jocaDesktop;
  return typeof bridge?.getOpenAtLogin === "function" && typeof bridge.setOpenAtLogin === "function"
    ? (bridge as JocaOpenAtLoginBridge)
    : undefined;
}

function readState(value: unknown): { enabled: boolean; supported: boolean } | null {
  if (typeof value !== "object" || value === null) return null;
  const { enabled, supported } = value as Record<string, unknown>;
  return typeof enabled === "boolean" && typeof supported === "boolean"
    ? { enabled, supported }
    : null;
}

export function JocaOpenAtLoginRow() {
  const gt = useGT();
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [unsupported, setUnsupported] = useState(false);
  const [pending, setPending] = useState(false);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- reads the login item once from the desktop main process (IPC, no atom for it)
  useEffect(() => {
    let cancelled = false;
    openAtLoginBridge()
      ?.getOpenAtLogin()
      .then((value) => {
        const state = readState(value);
        if (cancelled) return;
        if (state?.supported) setEnabled(state.enabled);
        else setUnsupported(true);
      })
      .catch(() => {
        if (!cancelled) setUnsupported(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const bridge = openAtLoginBridge();
  if (!bridge || enabled === null) {
    return (
      <SettingsRow
        title={gt`Open at login`}
        description={
          !bridge
            ? gt`Only in the computer app: a browser can’t open it for you.`
            : unsupported
              ? gt`This computer doesn’t let the app do it. Add it to the programs that start with the system.`
              : gt`Loading…`
        }
      />
    );
  }

  const change = (next: boolean) => {
    setPending(true);
    setEnabled(next);
    bridge
      .setOpenAtLogin(next)
      .catch(() => {
        setEnabled(!next);
        toastManager.add({ type: "error", title: gt`Couldn’t change the login item` });
      })
      .finally(() => setPending(false));
  };

  return (
    <SettingsRow
      title={gt`Open at login`}
      description={gt`Open Joca Studio when you sign in to this computer.`}
      control={
        <Switch
          aria-label={gt`Open at login`}
          checked={enabled}
          disabled={pending}
          onCheckedChange={(checked) => change(Boolean(checked))}
        />
      }
    />
  );
}
