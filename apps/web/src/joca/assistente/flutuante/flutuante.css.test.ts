// oxlint-disable effecttsgo/node-builtin-import -- reads the stylesheet as text (`?raw` is empty in the unit project).
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

const css = NodeFS.readFileSync(NodePath.join(import.meta.dirname, "flutuante.css"), "utf8");
const semComentarios = css.replace(/\/\*[\s\S]*?\*\//g, "");
const BLOCO = /^\[data-joca-flutuante\] \{[^}]*\}/m;
const bloco = BLOCO.exec(semComentarios)?.[0] ?? "";
const resto = semComentarios.replace(BLOCO, "");

function token(nome: string): string {
  const valor = new RegExp(`${nome}:\\s*([^;]+);`).exec(bloco)?.[1];
  if (valor === undefined) throw new Error(`token ${nome} em falta`);
  return valor.trim();
}

type Rgba = readonly [number, number, number, number];

/** Os valores do bloco: `#rrggbb`, `rgba(…)` ou `color-mix(in srgb, #fff N%, transparent)`. */
function cor(valor: string): Rgba {
  const hex = /^#([0-9a-f]{6})$/i.exec(valor)?.[1];
  if (hex) return [0, 2, 4].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)).concat(1) as never;
  const rgba = /^rgba\(([^)]+)\)$/.exec(valor)?.[1];
  if (rgba) return rgba.split(",").map((parte) => Number(parte.trim())) as never;
  const mistura = /^color-mix\(in srgb, #fff (\d+)%, transparent\)$/.exec(valor)?.[1];
  if (mistura) return [255, 255, 255, Number(mistura) / 100];
  throw new Error(`cor ilegível: ${valor}`);
}

const sobre = (frente: Rgba, fundo: Rgba): Rgba => [
  frente[0] * frente[3] + fundo[0] * (1 - frente[3]),
  frente[1] * frente[3] + fundo[1] * (1 - frente[3]),
  frente[2] * frente[3] + fundo[2] * (1 - frente[3]),
  1,
];

function luminancia([r, g, b]: Rgba): number {
  const canal = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * canal(r) + 0.7152 * canal(g) + 0.0722 * canal(b);
}

function contraste(frente: Rgba, fundo: Rgba): number {
  const texto = sobre(frente, fundo);
  const [a, b] = [luminancia(texto), luminancia(fundo)].toSorted((x, y) => y - x);
  return (a! + 0.05) / (b! + 0.05);
}

const PRETO: Rgba = [0, 0, 0, 1];
const BRANCO: Rgba = [255, 255, 255, 1];

describe("flutuante.css", () => {
  it("keeps every literal colour inside the token block", () => {
    expect(bloco).not.toBe("");
    expect(resto).not.toMatch(/#[0-9a-f]{3,8}\b/i);
    expect(resto).not.toMatch(/\brgba?\(/);
  });

  it("has no keyframes or continuous animation", () => {
    expect(css).not.toMatch(/@keyframes/);
    expect(css).not.toMatch(/\banimation\b/);
  });

  it("drops the only transition with reduced motion", () => {
    expect(css).toMatch(/@media \(prefers-reduced-motion: reduce\)\s*\{[^@]*transition: none/);
    expect(semComentarios.match(/transition:/g)).toHaveLength(2);
  });

  it("uses the mock-up's token values", () => {
    expect({
      void: token("--joca-void"),
      on: token("--joca-on"),
      accent: token("--joca-accent"),
      accentSoft: token("--joca-accent-soft"),
      accentBorder: token("--joca-accent-border"),
      fundo: token("--joca-fundo"),
      borderStrong: token("--joca-border-strong"),
      muted: token("--joca-muted"),
      faint: token("--joca-faint"),
      ok: token("--joca-ok"),
      tuFundo: token("--joca-tu-fundo"),
      tuTexto: token("--joca-tu-texto"),
      sombra: token("--joca-sombra"),
      ease: token("--joca-ease"),
    }).toEqual({
      void: "#080808",
      on: "#ffffff",
      accent: "#ff4500",
      accentSoft: "rgba(255, 69, 0, 0.08)",
      accentBorder: "rgba(255, 69, 0, 0.22)",
      fundo: "rgba(8, 8, 8, 0.94)",
      borderStrong: "color-mix(in srgb, #fff 13%, transparent)",
      muted: "color-mix(in srgb, #fff 56%, transparent)",
      faint: "color-mix(in srgb, #fff 36%, transparent)",
      ok: "#4ade80",
      tuFundo: "rgba(255, 255, 255, 0.9)",
      tuTexto: "#111111",
      sombra: "0 12px 32px rgba(0, 0, 0, 0.35)",
      ease: "cubic-bezier(0.2, 0, 0, 1)",
    });
  });

  it("keeps balloon text at 4.5:1 or more on dark and light desktops", () => {
    for (const ambiente of [PRETO, BRANCO]) {
      const fundo = sobre(cor(token("--joca-fundo")), ambiente);
      const tu = sobre(cor(token("--joca-tu-fundo")), ambiente);
      expect(contraste(cor(token("--joca-on")), fundo)).toBeGreaterThanOrEqual(4.5);
      expect(contraste(cor(token("--joca-muted")), fundo)).toBeGreaterThanOrEqual(4.5);
      expect(contraste(cor(token("--joca-tu-texto")), tu)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("records the two written exceptions", () => {
    const fundo = sobre(cor(token("--joca-fundo")), BRANCO);
    const faint = contraste(cor(token("--joca-faint")), fundo);
    const branco = contraste(cor(token("--joca-on")), cor(token("--joca-accent")));
    // Só no placeholder e na `.tecla`, fora dos balões (decisão 10 do contrato).
    expect(faint).toBeLessThan(4.5);
    // D-BRANCO: texto branco sobre laranja, decisão do dono.
    expect(branco).toBeCloseTo(3.44, 1);
    expect(resto).toMatch(/\[data-balao="resultado"\] small \{[^}]*color: var\(--joca-muted\)/);
  });
});
