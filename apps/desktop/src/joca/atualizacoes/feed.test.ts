import { describe, expect, it } from "vite-plus/test";

import { feedDasVersoes } from "./feed.ts";

describe("feedDasVersoes", () => {
  it("aceita o repo das versões, também com maiúsculas trocadas", () => {
    expect(feedDasVersoes({ provider: "github", owner: "MirrasPT", repo: "Joca-Studio" })).toBe(
      true,
    );
    expect(feedDasVersoes({ provider: "GitHub", owner: "mirraspt", repo: "joca-studio" })).toBe(
      true,
    );
  });

  it.each([
    ["o T3 original", { provider: "github", owner: "pingdotgg", repo: "t3code" }],
    [
      "o repo antigo das versões",
      { provider: "github", owner: "MirrasPT", repo: "joca-studio-versoes" },
    ],
    ["outro dono", { provider: "github", owner: "outro", repo: "Joca-Studio" }],
    ["outro repo", { provider: "github", owner: "MirrasPT", repo: "outro" }],
    ["provider generic", { provider: "generic", url: "https://versoes.test/" }],
    [
      "provider generic com o nosso dono",
      { provider: "generic", owner: "MirrasPT", repo: "Joca-Studio" },
    ],
    ["config vazia", {}],
  ])("recusa %s", (_nome, config: Record<string, string>) => {
    expect(feedDasVersoes(config)).toBe(false);
  });
});
