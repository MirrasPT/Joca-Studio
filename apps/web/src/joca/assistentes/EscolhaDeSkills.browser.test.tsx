import { expect, it } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { EscolhaDeSkills } from "./campos";

const skills = [
  ...Array.from({ length: 14 }, (_, n) => ({ name: `outra-${n}`, path: `/${n}`, description: "" })),
  {
    name: `plugin-de-casa:${"nome-tecnico-sem-fim-".repeat(6)}${"x".repeat(90)}`,
    path: "/longa",
    description: `https://exemplo.pt/${"y".repeat(120)}`,
  },
  { name: "vercel:deploy-app", path: "/deploy", description: "Deploys to Vercel." },
];

it("on a phone nothing leaves the screen, and a skill is found by what it does", async () => {
  await using screen = await render(
    <div style={{ width: 326 }}>
      <EscolhaDeSkills
        skills={skills}
        escolhidas={new Set()}
        explicadas={{ "vercel:deploy-app": "Põe o site em produção." }}
        onChange={() => undefined}
      />
    </div>,
  );
  const lista = screen.getByRole("list").element();
  expect(lista.scrollWidth).toBeLessThanOrEqual(lista.clientWidth);
  await screen.getByRole("searchbox", { name: "Find a skill" }).fill("producao");
  // The whole text: a readable name, whose it is, and what it does.
  await expect
    .element(screen.getByRole("listitem"))
    .toHaveTextContent("Deploy app · VercelPõe o site em produção.");
});
