import { jocaRequestText } from "@t3tools/shared/jocaTradutor";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadQueueRowControls } from "./threadQueueControlPresentation";

describe("threadQueueControlPresentation", () => {
  it("shows a translated request in the person's own words", () => {
    const points = [{ said: "aquilo", technical: "Corrigir o botão.", term: "botão" }];
    const { displayText } = resolveThreadQueueRowControls({
      busy: false,
      canPromoteToSteer: false,
      canSendNow: true,
      text: jocaRequestText({ cleaned: "Arranja aquilo.", points }),
    });
    expect(displayText).toBe("Arranja aquilo.");
  });

  it.each([
    { busy: false, isEditing: false, expected: true },
    { busy: true, isEditing: false, expected: false },
  ])(
    "gates sending a stopped thread's queued message with $busy busy and $isEditing editing",
    ({ busy, isEditing, expected }) => {
      const controls = resolveThreadQueueRowControls({
        busy,
        isEditing,
        canPromoteToSteer: false,
        canSendNow: true,
        text: "Queued message",
      });

      expect(controls.canSend).toBe(expected);
    },
  );

  it("keeps the row already open in the composer from being reopened or steered", () => {
    const editing = resolveThreadQueueRowControls({
      busy: false,
      canPromoteToSteer: true,
      canSendNow: false,
      isEditing: true,
      text: "Being edited",
    });

    expect(editing.isEditing).toBe(true);
    expect(editing.canEdit).toBe(false);
    expect(editing.canSend).toBe(false);
    expect(editing.canDismiss).toBe(true);
  });

  it("lets the owner cancel a guest's queued message but not rewrite it", () => {
    const guest = resolveThreadQueueRowControls({
      busy: false,
      canPromoteToSteer: true,
      canSendNow: false,
      isGuestMessage: true,
      text: "Why?",
    });

    expect(guest.canEdit).toBe(false);
    expect(guest.canDismiss).toBe(true);
    // It stays held while sharing is off, so sending it would only fail.
    expect(guest.canSend).toBe(false);
    // Neither is a routine's result, whose text was never theirs.
    const system = resolveThreadQueueRowControls({
      busy: false,
      canPromoteToSteer: true,
      canSendNow: false,
      isSystemMessage: true,
      text: "Routine done.",
    });
    expect([system.canEdit, system.canSend, system.canDismiss]).toEqual([false, true, true]);
  });
});
