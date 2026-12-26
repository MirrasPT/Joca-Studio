// As 8 cenas da maqueta B «Olho e balões» (`_design/joca-flutuante/maquetas/b-olho-e-baloes.html`), montadas
// com os componentes reais sobre o fundo dos `.palco` da maqueta, para pôr ao lado da captura dela.
import { EnvironmentId, type JocaWorker, ProjectId, ThreadId } from "@t3tools/contracts";
import type { CSSProperties, ReactNode } from "react";
import { expect, it } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import "../../fonts/fonts.css";
import "./flutuante.css";

import { render } from "../../../../test/render";
import { type Balao, novoBalao } from "./baloes";
import { Baloes } from "./BaloesDoOlho";
import { LinhaDeEntrada } from "./LinhaDeEntrada";
import type { EstadoDoOlho, EstadoDoSatelite } from "./logica";
import { Pilulas } from "./Pilulas";
import { Presenca } from "./Presenca";

// `__screenshots__/` está no .gitignore; o Vite só deixa gravar dentro do repo (`server.fs.strict`).
const CAPTURAS = "__screenshots__/joca-olho";

// O «ambiente de trabalho» neutro dos palcos da maqueta (`maquetas/base.css`, `.palco`).
const PALCO: CSSProperties = {
  position: "relative",
  width: 408,
  borderRadius: 16,
  border: "1px solid color-mix(in srgb, #fff 8%, transparent)",
  background:
    "radial-gradient(120% 90% at 20% 0%, #2a2622 0%, transparent 60%), radial-gradient(90% 80% at 100% 100%, #1d2226 0%, transparent 55%), #1a1a1a",
  overflow: "hidden",
};
const CANTO: CSSProperties = {
  position: "absolute",
  left: 16,
  right: 20,
  bottom: 20,
  top: "auto",
  width: "auto",
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-end",
};

const nada = () => {};
const b = (balao: Omit<Balao, "criadoEm" | "expiraEm">): Balao => novoBalao(0, balao);

function olho(
  estado: EstadoDoOlho,
  satelites: ReadonlyArray<EstadoDoSatelite> = [],
  brilho = false,
) {
  return (
    <Presenca
      estado={estado}
      brilho={brilho}
      satelites={satelites}
      nivel={0}
      onAlternar={nada}
      onMenu={nada}
      onArrastar={nada}
    />
  );
}

function baloes(lista: ReadonlyArray<Balao>, falando = false) {
  return (
    <Baloes
      baloes={lista}
      falando={falando}
      onVerAvisos={nada}
      onDepois={nada}
      onAbrirFio={nada}
      onVisto={nada}
    />
  );
}

function worker(title: string, state: JocaWorker["state"]): JocaWorker {
  return {
    environmentId: EnvironmentId.make("env"),
    machine: null,
    threadId: ThreadId.make(title),
    projectId: ProjectId.make("mercado"),
    title,
    task: "",
    state,
    launchedAt: "2026-12-01T11:00:00.000Z",
    lastSummaryAt: "2026-12-01T11:50:00.000Z",
  };
}

const CENAS: ReadonlyArray<{
  readonly nome: string;
  readonly alto?: boolean;
  readonly textos: ReadonlyArray<string>;
  readonly conteudo: ReactNode;
}> = [
  { nome: "repouso", textos: [], conteudo: <div data-linha="">{olho("idle")}</div> },
  {
    nome: "a-trabalhar",
    textos: [],
    conteudo: <div data-linha="">{olho("look", ["corre", "corre", "pronto"])}</div>,
  },
  {
    nome: "alerta",
    textos: ["O cliente quer a tua aprovação nos textos da homepage."],
    conteudo: (
      <div data-linha="">
        {baloes([
          b({
            id: "a",
            tipo: "alerta",
            texto: "O cliente quer a tua aprovação nos textos da homepage.",
          }),
        ])}
        {olho("idle", ["precisa"], true)}
      </div>
    ),
  },
  {
    nome: "a-ouvir",
    textos: ["Diz ao mercado para testar o pagamento com MB Way"],
    conteudo: (
      <div data-linha="">
        {baloes([
          b({
            id: "d",
            tipo: "dono",
            texto: "Diz ao mercado para testar o pagamento com MB Way",
            vivo: true,
          }),
        ])}
        {olho("listening")}
      </div>
    ),
  },
  {
    nome: "a-pensar",
    textos: ["mercado a abrir o chat…"],
    conteudo: (
      <div data-linha="">
        {baloes([
          b({ id: "e", tipo: "estado", texto: "mercado a abrir o chat…", destaque: "mercado" }),
        ])}
        {olho("thinking")}
      </div>
    ),
  },
  {
    nome: "a-falar",
    textos: ["Mandei o chat «Checkout MB Way» testar. Aviso-te quando acabar."],
    conteudo: (
      <div data-linha="">
        {baloes(
          [
            b({
              id: "r",
              tipo: "resposta",
              texto: "Mandei o chat «Checkout MB Way» testar. Aviso-te quando acabar.",
            }),
          ],
          true,
        )}
        {olho("speaking", ["corre"])}
      </div>
    ),
  },
  {
    nome: "aberto",
    alto: true,
    textos: [
      "Textos da homepage",
      "Checkout MB Way",
      "Atualizar dependências",
      "Fatura de novembro",
      "Diz ao mercado para testar o pagamento com MB Way",
      "Mandei o chat «Checkout MB Way» do mercado testar o pagamento. Aviso-te quando acabar.",
    ],
    conteudo: (
      <>
        <Pilulas
          pilulas={[
            { worker: worker("Textos da homepage", "waiting"), estado: "precisa" },
            { worker: worker("Checkout MB Way", "working"), estado: "corre" },
            { worker: worker("Atualizar dependências", "working"), estado: "corre" },
            { worker: worker("Fatura de novembro", "done"), estado: "pronto" },
          ]}
          onAbrir={nada}
        />
        {baloes([
          b({ id: "d", tipo: "dono", texto: "Diz ao mercado para testar o pagamento com MB Way" }),
          {
            ...b({
              id: "r",
              tipo: "resposta",
              texto:
                "Mandei o chat «Checkout MB Way» do mercado testar o pagamento. Aviso-te quando acabar.",
            }),
            criadoEm: 1,
          },
        ])}
        <div data-linha="">
          <LinhaDeEntrada
            texto=""
            onTexto={nada}
            textareaRef={{ current: null }}
            desativada={false}
            tecla="⌥ Espaço"
            onEnviar={nada}
            onFalar={nada}
          />
          {olho("idle")}
        </div>
      </>
    ),
  },
  {
    nome: "resultado",
    alto: true,
    textos: ["12:14 · mercado", "Checkout corrigido. O MB Way já paga."],
    conteudo: (
      <div data-linha="">
        {baloes([
          b({
            id: "x",
            tipo: "resultado",
            texto: "Checkout",
            titulo: "Checkout corrigido. O MB Way já paga.",
            hora: "12:14 · mercado",
            noticeId: "x",
            alvo: { environmentId: null, threadId: "t" },
          }),
        ])}
        {olho("done")}
      </div>
    ),
  },
];

it.each([
  { estado: "idle", satelites: [], brilho: false, nome: "The assistant is idle" },
  {
    estado: "idle",
    satelites: ["precisa"],
    brilho: true,
    nome: "The assistant has something for you",
  },
  { estado: "listening", satelites: [], brilho: false, nome: "The assistant is listening" },
  { estado: "thinking", satelites: [], brilho: false, nome: "The assistant is thinking" },
  {
    estado: "look",
    satelites: ["corre"],
    brilho: false,
    nome: "The assistant's workers are working",
  },
  { estado: "done", satelites: [], brilho: false, nome: "The assistant finished" },
] as const)("names the eye «$nome» for screen readers", async (caso) => {
  await using screen = await render(olho(caso.estado, caso.satelites, caso.brilho));
  await expect.element(screen.getByRole("button", { name: caso.nome, exact: true })).toBeVisible();
});

it("announces the balloons politely", async () => {
  await using screen = await render(
    baloes([b({ id: "r", tipo: "resposta", texto: "Mandei o chat testar." })]),
  );
  const contentor = screen.getByRole("status");
  await expect.element(contentor).toBeVisible();
  await expect.element(contentor).toHaveAttribute("aria-live", "polite");
});

it.each(CENAS)("shows the mock-up scene «$nome»", async (cena) => {
  await using screen = await render(
    <div style={{ ...PALCO, minHeight: cena.alto ? 660 : 220 }} data-palco="">
      <div data-joca-flutuante="" style={{ ...CANTO, position: "absolute", padding: 0 }}>
        {cena.conteudo}
      </div>
    </div>,
  );
  for (const texto of cena.textos) {
    await expect.element(screen.getByText(texto, { exact: true })).toBeVisible();
  }
  await expect.element(screen.getByRole("button", { name: /^The assistant/ })).toBeVisible();
  const palco = screen.container.querySelector("[data-palco]");
  if (palco === null) throw new Error("palco em falta");
  // A captura é para o verificador pôr ao lado de `maquetas/capturas/b-olho-e-baloes.png`.
  await document.fonts.ready;
  // O balão entra com uma transição de opacidade: a captura espera que acabe.
  await Promise.all(document.getAnimations().map((animacao) => animacao.finished));
  await page.screenshot({ path: `${CAPTURAS}/${cena.nome}.png`, element: palco });
});
