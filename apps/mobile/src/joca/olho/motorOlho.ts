// Joca Studio (M-V2): motor do `<joca-eye>` do design system JOCA v1 (`assets/js/joca-eye.js` do pacote da marca,
// 2026-11-16) sem DOM, com as mesmas constantes, fórmulas e ritmos; o `JocaEye.tsx` desenha a geometria.
// Fora do porte (sem uso no telemóvel): `follow`, `look`, `hold` e as falas que não a `pupila`.
// Repouso (viewBox 0 0 20 11): elipses rx9.25 ry4.75 e rx4.75 ry1.75 traço 1.5, pupila r1.75 recortada.

export type EstadoOlho = "idle" | "listening" | "thinking" | "speaking" | "done" | "sleeping";

type Valores = {
  orx: number;
  ory: number;
  irx: number;
  iry: number;
  pr: number;
  px: number;
  py: number;
  ix: number;
  iy: number;
  open: number;
  gap: number;
  breath: number;
};
type Chave = keyof Valores;

const REST: Valores = {
  orx: 9.25,
  ory: 4.75,
  irx: 4.75,
  iry: 1.75,
  pr: 1.75,
  px: 0,
  py: 0,
  ix: 0,
  iy: 0,
  open: 1,
  gap: 0,
  breath: 0,
};
const GAZE = { x: 4.2, y: 1.7 }; // deslocamento máximo da pupila (unidades do viewBox)
const PARALLAX = { x: 0.45, y: 0.4 }; // a elipse interior segue a pupila, menos
const DONE_MS = 1200;
const TAU = 85; // ms; ~95 % do caminho em ~255 ms (Corporate)
const TAU_REDUCED = 40; // movimento reduzido: mudança de estado com metade da duração
const CONTINUOUS = new Set<EstadoOlho>(["listening", "speaking", "thinking", "sleeping"]);

export const COR_OLHO = "#ff4500";
export const COR_FEITO = "#4ade80";

const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
// O original escreve os atributos com 3 casas (`fmt`); aqui arredonda-se igual.
const fmt = (v: number) => Math.round(v * 1000) / 1000;

// Ruído de valor 1D, suave; dá irregularidade sem parecer um seno.
function makeNoise(): (t: number) => number {
  const n = 64;
  const g = Array.from({ length: n }, () => Math.random());
  return (t) => {
    const i = Math.floor(t);
    const f = t - i;
    const s = f * f * (3 - 2 * f);
    const a = g[((i % n) + n) % n]!;
    const b = g[(((i + 1) % n) + n) % n]!;
    return a + (b - a) * s;
  };
}

// `pathLength="100"` não existe no `react-native-svg`: o tracejado converte-se para o perímetro real
// da elipse (Ramanujan II; erro relativo < 1e-6 nestas proporções).
function perimetroElipse(a: number, b: number): number {
  const h = ((a - b) * (a - b)) / ((a + b) * (a + b));
  return Math.PI * (a + b) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
}

export type GeometriaOlho = {
  readonly cor: "olho" | "feito";
  readonly exterior: { readonly rx: number; readonly ry: number };
  readonly interior: {
    readonly cx: number;
    readonly cy: number;
    readonly rx: number;
    readonly ry: number;
    /** `null` = traço contínuo; senão `[traço, intervalo]` e deslocamento, em unidades do viewBox. */
    readonly tracejado: {
      readonly padrao: readonly [number, number];
      readonly desvio: number;
    } | null;
  };
  readonly mascara: {
    readonly cx: number;
    readonly cy: number;
    readonly rx: number;
    readonly ry: number;
  };
  /** A pupila escalada na vertical à volta do centro (= `matrix(1 0 0 s 0 cy(1-s))` do original). */
  readonly pupila: {
    readonly cx: number;
    readonly cy: number;
    readonly rx: number;
    readonly ry: number;
  };
};

type Silaba = { start: number; end: number; peak: number };

export class MotorOlho {
  private estado: EstadoOlho = "idle";
  private cur: Valores = { ...REST };
  private micro = { x: 0, y: 0 };
  private sacc = -1e9;
  private level = 0;
  private levelS = 0;
  private levelAt = -1e9;
  private blinkStart = -1;
  private syl: Silaba | null = null;
  private sylLeft = 0;
  private last = 0;
  private feito = false;
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private doneTimer: ReturnType<typeof setTimeout> | undefined;
  private noise = makeNoise();
  private noise2 = makeNoise();
  private reduzido = true;
  private oculto = false;

  /** Chamado sempre que há movimento novo para desenhar (o componente pede um frame). */
  private aoMudar: () => void = () => undefined;

  private acordar(): void {
    this.aoMudar();
  }

  /** O mesmo que mudar o atributo `state`. */
  setState(s: EstadoOlho): void {
    if (s === this.estado) return;
    this.enter(s, this.estado);
  }

  blink(): void {
    if (this.blinkStart >= 0 || this.cur.open < 0.5) return;
    this.blinkStart = performance.now();
    this.acordar();
  }

  setLevel(v: number): void {
    this.level = clamp(+v || 0, 0, 1);
    this.levelAt = performance.now();
    this.acordar();
  }

  /** `prefers-reduced-motion` = `AccessibilityInfo.isReduceMotionEnabled` no telemóvel. */
  setReduzido(reduzido: boolean): void {
    this.reduzido = reduzido;
    this.acordar();
  }

  /** `document.hidden` = app fora do primeiro plano. */
  setOculto(oculto: boolean): void {
    this.oculto = oculto;
    if (!oculto) {
      this.last = 0;
      this.acordar();
    }
  }

  ligar(estado: EstadoOlho, aoMudar: () => void): void {
    this.aoMudar = aoMudar;
    this.scheduleBlink();
    this.scheduleMicro();
    this.enter(estado, null);
  }

  desligar(): void {
    this.aoMudar = () => undefined;
    this.timers.forEach(clearTimeout);
    this.timers.clear();
    clearTimeout(this.doneTimer);
  }

  private enter(s: EstadoOlho, prev: EstadoOlho | null): void {
    this.estado = s;
    clearTimeout(this.doneTimer);
    if (s !== "done") this.feito = false;
    if (s === "done") {
      this.feito = true;
      this.blink();
      this.armDone();
    } else if (s === "speaking") {
      this.syl = null;
      this.sylLeft = 3;
    }
    if (prev === "sleeping" && s !== "sleeping") this.blinkStart = -1;
    this.acordar();
  }

  private armDone(): void {
    clearTimeout(this.doneTimer);
    this.doneTimer = setTimeout(() => {
      this.feito = false;
      if (this.estado === "done") this.enter("idle", "done");
    }, DONE_MS);
  }

  private later(fn: () => void, ms: number): void {
    const id = setTimeout(() => {
      this.timers.delete(id);
      fn();
    }, ms);
    this.timers.add(id);
  }

  private scheduleBlink(): void {
    this.later(
      () => {
        const s = this.estado;
        const ok =
          !this.reduzido &&
          !this.oculto &&
          s !== "sleeping" &&
          s !== "done" &&
          !(s === "listening" && Math.random() < 0.4);
        if (ok) {
          this.blink();
          if (Math.random() < 0.15) this.later(() => this.blink(), 230);
        }
        this.scheduleBlink();
      },
      rnd(3000, 7000),
    );
  }

  private scheduleMicro(): void {
    this.later(
      () => {
        if (this.estado === "idle" && !this.reduzido && !this.oculto && Math.random() < 0.6) {
          this.micro = { x: rnd(-0.16, 0.16), y: rnd(-0.12, 0.12) };
          this.sacc = performance.now();
          this.acordar();
          this.later(
            () => {
              this.micro = { x: 0, y: 0 };
              this.sacc = performance.now();
              this.acordar();
            },
            rnd(350, 900),
          );
        }
        this.scheduleMicro();
      },
      rnd(4000, 9000),
    );
  }

  private gazeNow(): { x: number; y: number } {
    // Sem `lookAt`/`follow` no telemóvel: o olhar é só o micro-movimento do repouso.
    let x = this.micro.x;
    let y = this.micro.y;
    const m = Math.hypot(x, y);
    if (m > 1) {
      x /= m;
      y /= m;
    }
    return { x, y };
  }

  private speech(now: number): number {
    let s = this.syl;
    if (!s || now >= s.end) {
      if (this.sylLeft <= 0) {
        // pausa entre palavras
        this.sylLeft = 2 + Math.floor(Math.random() * 5);
        s = { start: now, end: now + rnd(160, 480), peak: 0 };
      } else {
        // sílaba
        this.sylLeft--;
        s = { start: now, end: now + rnd(90, 230), peak: rnd(0.35, 1) };
      }
      this.syl = s;
    }
    const ph = (now - s.start) / (s.end - s.start);
    const env = s.peak * Math.pow(Math.sin(Math.PI * clamp(ph, 0, 1)), 0.7);
    return clamp(env * (0.85 + 0.3 * this.noise2(now / 70)), 0, 1);
  }

  private targets(now: number): {
    T: Valores;
    tau: Partial<Record<Chave, number>>;
    base: number;
  } {
    const rm = this.reduzido;
    const s = this.estado;
    const T: Valores = { ...REST };
    const tau: Partial<Record<Chave, number>> = {};
    let base = rm ? TAU_REDUCED : TAU;
    const fresh = now - this.levelAt < 400;

    if (s !== "thinking" && s !== "sleeping") {
      const g = this.gazeNow();
      const k = s === "listening" ? 0.6 : 1;
      T.px = g.x * GAZE.x * k;
      T.py = g.y * GAZE.y * k;
      T.ix = T.px * PARALLAX.x;
      T.iy = T.py * PARALLAX.y;
    }

    if (s === "listening") {
      const L = rm ? 0.2 : fresh ? this.levelS : 0.1 + 0.16 * this.noise(now / 900);
      T.orx += 0.25 * L;
      T.ory += 0.15 + 0.45 * L;
      T.irx += 0.35 * L;
      T.iry += 0.5 * L;
      T.pr += 0.15 + 0.6 * L;
      if (fresh && !rm) base = 50;
    } else if (s === "speaking") {
      // fala «pupila» (escolha da marca): a pupila dilata com a voz, como um altifalante
      const m = rm ? 0.45 : fresh ? this.levelS : this.speech(now);
      T.pr = 1.75 + 1.1 * m;
      T.irx = 4.75 + 0.5 * m;
      T.iry = 1.75 + 0.45 * m;
      if (!rm) tau.pr = tau.irx = tau.iry = 35;
    } else if (s === "thinking") {
      T.gap = 9;
      T.pr = 1.5;
      if (!rm) {
        const a = (now / 3400) * Math.PI * 2; // órbita lenta, velocidade constante
        T.px = 2.0 * Math.cos(a);
        T.py = 0.55 * Math.sin(a);
        T.ix = T.px * 0.2;
        T.iy = T.py * 0.2;
      }
    } else if (s === "sleeping") {
      T.open = 0;
      T.breath = rm ? 0 : 0.3 * (0.5 - 0.5 * Math.cos((now / 4200) * Math.PI * 2));
      tau.breath = 60;
    }

    tau.open = T.open < this.cur.open ? (rm ? 80 : 260) : rm ? 60 : 130;
    if (now - this.sacc < 200) tau.px = tau.py = tau.ix = tau.iy = rm ? TAU_REDUCED : 30;
    return { T, tau, base };
  }

  private lid(now: number): number {
    if (this.blinkStart < 0) return 0;
    // fecha depressa, abre mais devagar (165 ms)
    const e = now - this.blinkStart;
    const C = 65;
    const H = 15;
    const O = 85;
    if (e < C) {
      const t = e / C;
      return t * t; // ease-in a fechar
    }
    if (e < C + H) return 1;
    if (e < C + H + O) {
      const t = (e - C - H) / O;
      return Math.pow(1 - t, 4); // ease-out-quart a abrir
    }
    this.blinkStart = -1;
    return 0;
  }

  private render(now: number): GeometriaOlho {
    const c = this.cur;
    const lid = this.lid(now);
    const o = c.open * (1 - lid);
    const iry = Math.max(0.05, c.iry * o);
    const icx = fmt(10 + c.ix);
    const icy = fmt(5.5 + c.iy * o);
    let tracejado: GeometriaOlho["interior"]["tracejado"] = null;
    if (c.gap > 0.01) {
      // pathLength 100: `${25 - gap} ${gap}`, desvio -((now / 2600) * 100) % 100
      const k = perimetroElipse(c.irx, iry) / 100;
      const desvio = this.reduzido ? 0 : -((now / 2600) * 100) % 100;
      tracejado = { padrao: [fmt(25 - c.gap) * k, fmt(c.gap) * k], desvio: fmt(desvio) * k };
    }
    const cy = 5.5 + c.py * o;
    const r = o < 0.02 ? 0 : fmt(c.pr);
    const escala = o < 0.999 ? fmt(Math.max(o, 0.001)) : 1;
    return {
      cor: this.feito ? "feito" : "olho",
      exterior: { rx: fmt(c.orx), ry: fmt(Math.max(0.05, c.ory * o + c.breath)) },
      interior: { cx: icx, cy: icy, rx: fmt(c.irx), ry: fmt(iry), tracejado },
      // máscara da pupila = anel interior até à borda de fora do traço
      mascara: { cx: icx, cy: icy, rx: fmt(c.irx + 0.75), ry: fmt(iry + 0.75) },
      pupila: { cx: fmt(10 + c.px), cy: fmt(cy), rx: r, ry: r * escala },
    };
  }

  /** Um frame: avança os valores para os alvos e diz se é preciso outro frame. */
  frame(now: number): { readonly geometria: GeometriaOlho; readonly continuar: boolean } {
    const dt = this.last ? Math.min(50, now - this.last) : 16;
    this.last = now;

    // nível de som: ataque rápido, largada lenta
    const lt = this.level > this.levelS ? 30 : 120;
    this.levelS += (this.level - this.levelS) * (1 - Math.exp(-dt / lt));

    const { T, tau, base } = this.targets(now);
    let moving = false;
    for (const k of Object.keys(T) as Chave[]) {
      const d = T[k] - this.cur[k];
      if (Math.abs(d) < 5e-4) {
        this.cur[k] = T[k];
        continue;
      }
      this.cur[k] += d * (1 - Math.exp(-dt / (tau[k] ?? base)));
      moving = true;
    }
    const geometria = this.render(now);

    const continuous = !this.reduzido && CONTINUOUS.has(this.estado);
    const continuar = !this.oculto && (moving || this.blinkStart >= 0 || continuous);
    if (!continuar) this.last = 0;
    return { geometria, continuar };
  }
}
