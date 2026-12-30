import type { JocaTranslatorTerm } from "@t3tools/contracts";
import { useState } from "react";
import { expect, it } from "vite-plus/test";

import "~/index.css";

import { render } from "../../../test/render";
import { Instructions, Terms } from "./termos";

function Page({ onSave }: { onSave: (saved: unknown) => void }) {
  const [terms, setTerms] = useState<ReadonlyArray<JocaTranslatorTerm>>([
    { said: "a gaveta", term: "drawer", meaning: "O painel que desliza do lado." },
  ]);
  return (
    <>
      <Instructions value="" onChange={onSave} />
      <Terms
        terms={terms}
        onChange={(next) => {
          setTerms(next);
          onSave(next);
        }}
      />
    </>
  );
}

it("adds, edits and deletes a term, and keeps the instructions on leaving the field", async () => {
  let saved: unknown;
  await using screen = await render(<Page onSave={(next) => (saved = next)} />);
  const add = screen.getByRole("button", { name: "Add term" });
  await expect.element(add).toBeDisabled();
  await screen.getByLabelText("How I say it").fill("o chumbinho");
  await screen.getByLabelText("Technical term").fill("badge");
  await add.click();
  const drawer = { said: "a gaveta", term: "drawer", meaning: "O painel que desliza do lado." };
  expect(saved).toEqual([{ said: "o chumbinho", term: "badge" }, drawer]);

  await screen.getByRole("button", { name: "Edit the term o chumbinho" }).click();
  await screen.getByLabelText("Explanation (optional)").fill("A bolinha com o número.");
  await screen.getByRole("button", { name: "Save term" }).click();
  const badge = { said: "o chumbinho", term: "badge", meaning: "A bolinha com o número." };
  expect(saved).toEqual([badge, drawer]);

  await screen.getByRole("button", { name: "Delete the term a gaveta" }).click();
  expect(saved).toEqual([badge]);

  await screen.getByLabelText("Your instructions").fill("Trata-me por tu. ");
  await add.click({ force: true });
  expect(saved).toBe("Trata-me por tu.");
});
