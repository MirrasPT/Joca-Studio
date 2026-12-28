// JOCA: PERFIL
import { assert, describe, it } from "@effect/vitest";

import {
  definirPastaDoJoca,
  definirSecretarias,
  eChatDoJoca,
  FERRAMENTAS_FORA_DE_UM_ASSISTENTE,
  perfilDaPasta,
  PROMPT_DE_UM_ASSISTENTE,
} from "./perfil.ts";
import {
  ASSISTENTE_AGENTS_MD,
  JOCA_ASSISTANT_AGENTS_MD,
  JOCA_ASSISTANT_INSTRUCOES_MD,
  textoDoPapel,
} from "./identidade.ts";
import { INSTRUCOES_DA_CONVERSA_POR_VOZ } from "../voz/conversa.ts";

describe("eChatDoJoca", () => {
  it("only matches the folders of assistants", () => {
    definirPastaDoJoca("/casa/.joca-studio/joca");
    assert.isTrue(eChatDoJoca("/casa/.joca-studio/joca/"));
    assert.isFalse(eChatDoJoca("/casa/Projetos/site"));
    definirPastaDoJoca(undefined);
    assert.isFalse(eChatDoJoca("/casa/.joca-studio/joca"));
    definirSecretarias(["/casa/.joca-studio/assistentes/a"]);
    assert.isTrue(eChatDoJoca("/casa/.joca-studio/assistentes/a"));
    assert.isFalse(eChatDoJoca("/casa/.joca-studio/assistentes/b"));
    definirSecretarias([]);
  });
});

describe("any assistant", () => {
  const nova = "/casa/.joca-studio/assistentes/a";

  it("only the one that came from the app of before keeps its role", () => {
    definirSecretarias([nova, `${nova}2`], [`${nova}2`]);
    assert.strictEqual(perfilDaPasta(nova), "neutro");
    assert.strictEqual(perfilDaPasta(`${nova}2`), "herdado");
    assert.isNull(perfilDaPasta("/casa/Projetos/site"));
    definirSecretarias([]);
  });

  it("has the ordinary tools, and nobody else's names or accounts in its text", () => {
    for (const ferramenta of ["Write", "Edit", "Glob", "Grep", "PowerShell", "Agent", "Task"]) {
      assert.notInclude(FERRAMENTAS_FORA_DE_UM_ASSISTENTE, ferramenta);
    }
    for (const texto of [
      PROMPT_DE_UM_ASSISTENTE,
      ASSISTENTE_AGENTS_MD,
      textoDoPapel({ nome: "Arrumador", permanente: true }),
    ]) {
      // The names of the app and of its tools are not a person's.
      const resto = texto.replace(/Joca Studio|`<?joca_\w+>?`/gu, "");
      assert.notMatch(resto, /joca|google|gws|github|chefe de gabinete|https?:/iu);
    }
    assert.include(textoDoPapel({ nome: "Arrumador" }), "És «Arrumador»");
  });

  it("is told of no card nor «sim» the app does not ask for, and what not to do unasked", () => {
    for (const texto of [
      JOCA_ASSISTANT_AGENTS_MD,
      JOCA_ASSISTANT_INSTRUCOES_MD.replace(/## Novidades[\s\S]*?(?=\n## )/u, ""),
      textoDoPapel({ nome: "Arrumador", permanente: true }),
      INSTRUCOES_DA_CONVERSA_POR_VOZ,
    ]) {
      assert.notMatch(texto, /cartão|«sim»/u);
      assert.include(texto, "não envias, não publicas, não apagas nem pagas");
    }
  });
});
