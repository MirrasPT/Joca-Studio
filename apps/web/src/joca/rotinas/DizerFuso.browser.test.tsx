import { RegistryContext } from "@effect/atom-react";
import { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { act, render } from "../../../test/render";
import { DizerFuso } from "./DizerFuso";

const environmentId = EnvironmentId.make("laptop");
const settings = Atom.make<{ readonly jocaRoutineTimeZone: string | null } | null>(null);
const allowed = Atom.make(true);
const update = vi.fn();

// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the machine's connection is the only thing faked.
vi.mock(
  import("../../state/environments"),
  () => ({ useConnectedEnvironmentIds: () => [environmentId] }) as never,
);
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the machine's connection is the only thing faked.
vi.mock(
  import("../../state/server"),
  () =>
    ({
      serverEnvironment: {
        settingsValueAtom: () => settings,
        updateSettings: { permissionAtom: () => allowed },
      },
    }) as never,
);
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- the machine's connection is the only thing faked.
vi.mock(import("../../state/use-atom-command"), () => ({ useAtomCommand: () => update }) as never);

it("says where the person is once they touch the app, never because a connection returned", async () => {
  update.mockResolvedValue(AsyncResult.success(undefined));
  const registry = AtomRegistry.make();
  await using _screen = await render(
    <RegistryContext.Provider value={registry}>
      <DizerFuso />
    </RegistryContext.Provider>,
  );
  const elsewhere = { jocaRoutineTimeZone: "Pacific/Kiritimati" };
  await act(() => registry.set(settings, elsewhere));
  // The connection drops and comes back with the window in front and nobody there.
  await act(() => registry.set(settings, null));
  await act(() => registry.set(settings, elsewhere));
  expect(update).not.toHaveBeenCalled();

  await userEvent.keyboard("{Shift}");
  expect(update).toHaveBeenCalledWith({
    environmentId,
    input: {
      patch: { jocaRoutineTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone },
    },
  });
});
