import { useLocation } from "@tanstack/react-router";
import { EnvironmentId, type OrchestrationV2TurnItem } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { LinhaDaMemoria } from "./LinhaDaMemoria";

type Notice = Extract<OrchestrationV2TurnItem, { readonly type: "system_notice" }>;

function Endereco() {
  return <output>{useLocation().href}</output>;
}

it("goes from the chat's line to the memory that waits for a yes", async () => {
  const notice = {
    type: "system_notice",
    message: "Há 1 mudança na memória à espera do teu sim.",
    jocaMemory: { changes: [], undone: false, waiting: [{ type: "global" }] },
  } as unknown as Notice;
  await using screen = await render(
    <>
      <LinhaDaMemoria environmentId={EnvironmentId.make("mesa")} notice={notice} />
      <Endereco />
    </>,
  );
  await screen.getByRole("button", { name: "See" }).click();
  await expect
    .element(screen.getByRole("status"))
    .toHaveTextContent("/settings/assistants?machine=mesa&memory=global#joca-memoria");
});
