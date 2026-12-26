// oxlint-disable t3code/no-low-value-comments -- cópia do pacote da marca; comentários do autor mantidos.
// Copiado de assets/js/joca-eye.js do pacote da marca (manual de marca JOCA v1, 16 nov 2026; autoria: design system JOCA).
// Código igual ao original; só a formatação do repo (vp fmt). Mudanças fazem-se no pacote da marca e copiam-se de novo.
// Única diferença do original: sai logo onde não há `customElements` (testes fora de um navegador).
/*
 * <joca-eye> : o olho da marca JOCA, animado.
 * Vanilla JS, Shadow DOM, sem dependências. API em LEIA-ME.md (mesma pasta).
 *
 * Geometria de repouso (viewBox 0 0 20 11), igual ao símbolo da marca:
 *   elipse exterior cx10 cy5.5 rx9.25 ry4.75 traço 1.5
 *   elipse interior cx10 cy5.5 rx4.75 ry1.75 traço 1.5
 *   pupila círculo r1.75 cheio
 * Arquétipo de movimento: Corporate (transições 200-400 ms, cubic-bezier(0.2,0,0,1), sem overshoot).
 */
(() => {
  if (typeof customElements === "undefined" || customElements.get("joca-eye")) return;

  const REST = {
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
  const STATES = ["idle", "blink", "look", "listening", "speaking", "thinking", "done", "sleeping"];
  const LABELS = {
    idle: "JOCA",
    blink: "JOCA",
    look: "JOCA a olhar",
    listening: "JOCA a ouvir",
    speaking: "JOCA a falar",
    thinking: "JOCA a pensar",
    done: "JOCA, feito",
    sleeping: "JOCA a dormir",
  };
  const GAZE = { x: 4.2, y: 1.7 }; // deslocamento máximo da pupila (unidades do viewBox)
  const PARALLAX = { x: 0.45, y: 0.4 }; // a elipse interior segue a pupila, menos
  const DONE_MS = 1200;
  const TAU = 85; // ms; ~95 % do caminho em ~255 ms (Corporate)
  const TAU_REDUCED = 40; // reduced-motion: mudança de estado com metade da duração
  const CONTINUOUS = new Set(["look", "listening", "speaking", "thinking", "sleeping"]);

  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
  const fmt = (v) => String(Math.round(v * 1000) / 1000);

  // Ruído de valor 1D, suave; dá irregularidade sem parecer um seno.
  function makeNoise() {
    const n = 64,
      g = Array.from({ length: n }, () => Math.random());
    return (t) => {
      const i = Math.floor(t),
        f = t - i,
        s = f * f * (3 - 2 * f);
      const a = g[((i % n) + n) % n],
        b = g[(((i + 1) % n) + n) % n];
      return a + (b - a) * s;
    };
  }

  const tpl = document.createElement("template");
  tpl.innerHTML = `<style>
:host{display:inline-block;width:2em;color:#ff4500;line-height:0;vertical-align:middle}
:host([hidden]){display:none}
svg{display:block;width:100%;height:auto;overflow:visible;transition:color 240ms cubic-bezier(.2,0,0,1)}
svg.done{color:#4ade80}
</style><svg viewBox="0 0 20 11" role="img" aria-label="JOCA" part="svg">
<defs><clipPath><ellipse class="c" cx="10" cy="5.5" rx="5.5" ry="2.5"/></clipPath></defs>
<g class="ondas" fill="none" stroke="currentColor" stroke-width="0.75"><ellipse cx="10" cy="5.5" rx="9.25" ry="4.75" opacity="0"/><ellipse cx="10" cy="5.5" rx="9.25" ry="4.75" opacity="0"/><ellipse cx="10" cy="5.5" rx="9.25" ry="4.75" opacity="0"/></g>
<ellipse class="o" cx="10" cy="5.5" rx="9.25" ry="4.75" fill="none" stroke="currentColor" stroke-width="1.5"/>
<ellipse class="i" cx="10" cy="5.5" rx="4.75" ry="1.75" fill="none" stroke="currentColor" stroke-width="1.5"/>
<g class="m"><circle class="p" cx="10" cy="5.5" r="1.75" fill="currentColor"/></g>
</svg>`;
  let clipSeq = 0;
  // Fala: maneira de o olho mostrar que está a falar. Ver LEIA-ME.md.
  const FALAS = ["boca", "ondas", "pupila", "palpebra"];
  const FALA_DEFAULT = "pupila";
  const RIP_MS = 900;

  class JocaEye extends HTMLElement {
    static get observedAttributes() {
      return ["state", "follow", "hold"];
    }

    constructor() {
      super();
      const root = this.attachShadow({ mode: "open" });
      root.appendChild(tpl.content.cloneNode(true));
      this._svg = root.querySelector("svg");
      this._o = root.querySelector(".o");
      this._i = root.querySelector(".i");
      this._p = root.querySelector(".p");
      // Máscara: a pupila só é visível dentro do anel interior (nunca no espaço entre os dois anéis).
      this._c = root.querySelector(".c");
      const clipId = "joca-eye-clip-" + ++clipSeq;
      root.querySelector("clipPath").id = clipId;
      root.querySelector(".m").setAttribute("clip-path", `url(#${clipId})`);
      this._r = [...root.querySelectorAll(".ondas ellipse")];
      this._rips = [-1, -1, -1];
      this._mPrev = 0;
      this._lastRip = -1e9;
      this._cur = { ...REST };
      this._state = "idle";
      this._gaze = { x: 0, y: 0 };
      this._gazeAt = -1e9;
      this._pointer = { x: 0, y: 0 };
      this._wander = { x: 0, y: 0 };
      this._wanderNext = 0;
      this._micro = { x: 0, y: 0 };
      this._sacc = -1e9;
      this._level = 0;
      this._levelS = 0;
      this._levelAt = -1e9;
      this._blinkStart = -1;
      this._syl = null;
      this._sylLeft = 0;
      this._raf = 0;
      this._last = 0;
      this._timers = new Set();
      this._doneTimer = 0;
      this._cache = new Map();
      this._noise = makeNoise();
      this._noise2 = makeNoise();
      this._mq = matchMedia("(prefers-reduced-motion: reduce)");
      this._frame = this._frame.bind(this);
      this._onVis = () => {
        if (document.hidden) this._stop();
        else {
          this._last = 0;
          this._kick();
        }
      };
      this._onMq = () => this._kick();
      this._onMove = (e) => this._pointerGaze(e.clientX, e.clientY);
      this._onLeave = () => {
        this._pointer = { x: 0, y: 0 };
        this._kick();
      };
    }

    // ---------- API pública ----------
    get state() {
      return this._state;
    }
    set state(v) {
      this.setAttribute("state", v);
    }

    blink() {
      if (this._blinkStart >= 0 || this._cur.open < 0.5) return;
      this._blinkStart = performance.now();
      this._kick();
    }

    lookAt(x, y) {
      let gx = clamp(+x || 0, -1, 1),
        gy = clamp(+y || 0, -1, 1);
      const r = Math.hypot(gx, gy);
      if (r > 1) {
        gx /= r;
        gy /= r;
      }
      this._gaze = { x: gx, y: gy };
      this._gazeAt = this._sacc = performance.now();
      this._kick();
    }
    lookLeft() {
      this.lookAt(-1, 0);
    }
    lookRight() {
      this.lookAt(1, 0);
    }
    lookUp() {
      this.lookAt(0, -1);
    }
    lookDown() {
      this.lookAt(0, 1);
    }
    lookCenter() {
      this.lookAt(0, 0);
    }

    setLevel(v) {
      this._level = clamp(+v || 0, 0, 1);
      this._levelAt = performance.now();
      this._kick();
    }

    // ---------- ciclo de vida ----------
    connectedCallback() {
      document.addEventListener("visibilitychange", this._onVis);
      this._mq.addEventListener("change", this._onMq);
      if (this.hasAttribute("follow")) this._setFollow(true);
      this._scheduleBlink();
      this._scheduleMicro();
      this._enter(this._readState(), null);
      this._kick();
    }

    disconnectedCallback() {
      document.removeEventListener("visibilitychange", this._onVis);
      this._mq.removeEventListener("change", this._onMq);
      this._setFollow(false);
      this._timers.forEach(clearTimeout);
      this._timers.clear();
      clearTimeout(this._doneTimer);
      this._stop();
    }

    attributeChangedCallback(name, oldV, newV) {
      if (name === "follow") {
        if (this.isConnected) this._setFollow(newV !== null);
        return;
      }
      if (name === "hold") {
        if (newV === null && this._state === "done") this._armDone();
        return;
      }
      if (!this.isConnected) return;
      const next = this._readState();
      if (next === this._state) return;
      const prev = this._state;
      this._enter(next, prev);
      this.dispatchEvent(
        new CustomEvent("joca-eye-state", {
          bubbles: true,
          detail: { state: next, previous: prev },
        }),
      );
    }

    // ---------- estados ----------
    _readState() {
      const s = (this.getAttribute("state") || "idle").trim();
      return STATES.includes(s) ? s : "idle";
    }

    _enter(s, prev) {
      this._state = s;
      this._svg.setAttribute("aria-label", this.getAttribute("label") || LABELS[s]);
      clearTimeout(this._doneTimer);
      if (s !== "done") this._svg.classList.remove("done");
      if (s === "blink") {
        this.blink();
        this._later(() => {
          if (this._state === "blink") this.setAttribute("state", "idle");
        }, 200);
      } else if (s === "done") {
        this._svg.classList.add("done");
        this.blink();
        if (!this.hasAttribute("hold")) this._armDone();
      } else if (s === "speaking") {
        this._syl = null;
        this._sylLeft = 3;
      } else if (s === "look") {
        this._wanderNext = 0;
      }
      if (prev === "sleeping" && s !== "sleeping") this._blinkStart = -1;
      this._kick();
    }

    _armDone() {
      clearTimeout(this._doneTimer);
      this._doneTimer = setTimeout(() => {
        this._svg.classList.remove("done");
        if (this._state === "done") this.setAttribute("state", "idle");
      }, DONE_MS);
    }

    get _reduced() {
      return this._mq.matches;
    }

    // ---------- temporizadores (piscar e micro-movimentos) ----------
    _later(fn, ms) {
      const id = setTimeout(() => {
        this._timers.delete(id);
        fn();
      }, ms);
      this._timers.add(id);
    }

    _scheduleBlink() {
      this._later(
        () => {
          const s = this._state;
          const ok =
            !this._reduced &&
            !document.hidden &&
            s !== "sleeping" &&
            s !== "done" &&
            !(s === "listening" && Math.random() < 0.4);
          if (ok) {
            this.blink();
            if (Math.random() < 0.15) this._later(() => this.blink(), 230);
          }
          this._scheduleBlink();
        },
        rnd(3000, 7000),
      );
    }

    _scheduleMicro() {
      this._later(
        () => {
          if (
            this._state === "idle" &&
            !this._reduced &&
            !this.hasAttribute("follow") &&
            !document.hidden &&
            Math.random() < 0.6
          ) {
            this._micro = { x: rnd(-0.16, 0.16), y: rnd(-0.12, 0.12) };
            this._sacc = performance.now();
            this._kick();
            this._later(
              () => {
                this._micro = { x: 0, y: 0 };
                this._sacc = performance.now();
                this._kick();
              },
              rnd(350, 900),
            );
          }
          this._scheduleMicro();
        },
        rnd(4000, 9000),
      );
    }

    // ---------- seguir o cursor ----------
    _setFollow(on) {
      window.removeEventListener("pointermove", this._onMove);
      document.documentElement.removeEventListener("pointerleave", this._onLeave);
      if (on) {
        window.addEventListener("pointermove", this._onMove, { passive: true });
        document.documentElement.addEventListener("pointerleave", this._onLeave);
      } else {
        this._pointer = { x: 0, y: 0 };
      }
      this._kick();
    }

    _pointerGaze(cx, cy) {
      const r = this.getBoundingClientRect();
      const dx = cx - (r.left + r.width / 2),
        dy = cy - (r.top + r.height / 2);
      let x = Math.tanh(dx / Math.max(160, r.width * 1.2)),
        y = Math.tanh(dy / Math.max(120, r.height * 2.4));
      const m = Math.hypot(x, y);
      if (m > 1) {
        x /= m;
        y /= m;
      }
      this._pointer = { x, y };
      this._kick();
    }

    // ---------- motor ----------
    _gazeNow(now) {
      let g = this._gaze;
      if (this.hasAttribute("follow")) g = this._pointer;
      else if (this._state === "look" && !this._reduced && now - this._gazeAt > 2500) {
        if (now >= this._wanderNext) {
          this._wander = { x: rnd(-0.95, 0.95), y: rnd(-0.6, 0.6) };
          this._wanderNext = now + rnd(700, 2200);
          this._sacc = now;
        }
        g = this._wander;
      }
      let x = g.x + this._micro.x,
        y = g.y + this._micro.y;
      const m = Math.hypot(x, y);
      if (m > 1) {
        x /= m;
        y /= m;
      }
      return { x, y };
    }

    _speech(now) {
      let s = this._syl;
      if (!s || now >= s.end) {
        if (this._sylLeft <= 0) {
          // pausa entre palavras
          this._sylLeft = 2 + Math.floor(Math.random() * 5);
          s = { start: now, end: now + rnd(160, 480), peak: 0 };
        } else {
          // sílaba
          this._sylLeft--;
          s = { start: now, end: now + rnd(90, 230), peak: rnd(0.35, 1) };
        }
        this._syl = s;
      }
      const ph = (now - s.start) / (s.end - s.start);
      const env = s.peak * Math.pow(Math.sin(Math.PI * clamp(ph, 0, 1)), 0.7);
      return clamp(env * (0.85 + 0.3 * this._noise2(now / 70)), 0, 1);
    }

    _targets(now) {
      const rm = this._reduced,
        s = this._state;
      const T = { ...REST },
        tau = {};
      let speakOpen;
      let base = rm ? TAU_REDUCED : TAU;
      const fresh = now - this._levelAt < 400;

      if (s !== "thinking" && s !== "sleeping") {
        const g = this._gazeNow(now),
          k = s === "listening" ? 0.6 : 1;
        T.px = g.x * GAZE.x * k;
        T.py = g.y * GAZE.y * k;
        T.ix = T.px * PARALLAX.x;
        T.iy = T.py * PARALLAX.y;
      }

      if (s === "listening") {
        const L = rm ? 0.2 : fresh ? this._levelS : 0.1 + 0.16 * this._noise(now / 900);
        T.orx += 0.25 * L;
        T.ory += 0.15 + 0.45 * L;
        T.irx += 0.35 * L;
        T.iry += 0.5 * L;
        T.pr += 0.15 + 0.6 * L;
        if (fresh && !rm) base = 50;
      } else if (s === "speaking") {
        const m = rm ? 0.45 : fresh ? this._levelS : this._speech(now);
        const f = this._fala();
        if (f === "boca") {
          T.iry = 0.35 + 2.6 * m;
          T.irx = 4.75 - 0.5 * m;
          if (!rm) tau.iry = tau.irx = 35;
        } else if (f === "pupila") {
          // a pupila dilata com a voz, como um altifalante
          T.pr = 1.75 + 1.1 * m;
          T.irx = 4.75 + 0.5 * m;
          T.iry = 1.75 + 0.45 * m;
          if (!rm) tau.pr = tau.irx = tau.iry = 35;
        } else if (f === "palpebra") {
          // o olho semicerra-se a cada sílaba
          speakOpen = 1 - 0.42 * m;
        } else if (f === "ondas") {
          // a voz sai em ondas a partir do anel exterior
          T.pr = 1.75 + 0.3 * m;
          if (!rm) {
            tau.pr = 40;
            this._ripple(now, m);
          }
        }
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

      tau.open = T.open < this._cur.open ? (rm ? 80 : 260) : rm ? 60 : 130;
      if (speakOpen !== undefined) {
        T.open = speakOpen;
        if (!rm) tau.open = 40;
      }
      if (now - this._sacc < 200) tau.px = tau.py = tau.ix = tau.iy = rm ? TAU_REDUCED : 30;
      return { T, tau, base };
    }

    _fala() {
      const f = (this.getAttribute("fala") || "").trim();
      return FALAS.includes(f) ? f : FALA_DEFAULT;
    }

    _ripple(now, m) {
      if (m > 0.5 && this._mPrev <= 0.5 && now - this._lastRip > 200) {
        let k = this._rips.indexOf(-1);
        if (k < 0) k = this._rips.indexOf(Math.min(...this._rips));
        this._rips[k] = now;
        this._lastRip = now;
      }
      this._mPrev = m;
    }

    _renderRipples(now) {
      for (let k = 0; k < this._r.length; k++) {
        const t0 = this._rips[k],
          el = this._r[k];
        if (t0 < 0) continue;
        const p = (now - t0) / RIP_MS;
        if (p >= 1) {
          this._rips[k] = -1;
          el.setAttribute("opacity", "0");
          continue;
        }
        const e = 1 - Math.pow(1 - p, 3);
        el.setAttribute("rx", fmt(9.25 + 3.2 * e));
        el.setAttribute("ry", fmt(4.75 + 1.9 * e));
        el.setAttribute("opacity", fmt(0.5 * (1 - p)));
      }
    }

    _lid(now) {
      if (this._blinkStart < 0) return 0;
      const e = now - this._blinkStart,
        C = 65,
        H = 15,
        O = 85; // fecha depressa, abre mais devagar (165 ms)
      if (e < C) {
        const t = e / C;
        return t * t;
      } // ease-in a fechar
      if (e < C + H) return 1;
      if (e < C + H + O) {
        const t = (e - C - H) / O;
        return Math.pow(1 - t, 4);
      } // ease-out-quart a abrir
      this._blinkStart = -1;
      return 0;
    }

    _set(el, attr, v) {
      const key = (el === this._o ? "o" : el === this._i ? "i" : el === this._c ? "c" : "p") + attr;
      const val = v === null ? null : typeof v === "number" ? fmt(v) : v;
      if (this._cache.get(key) === val) return;
      this._cache.set(key, val);
      if (val === null) el.removeAttribute(attr);
      else el.setAttribute(attr, val);
    }

    _render(now) {
      const c = this._cur,
        lid = this._lid(now);
      const o = c.open * (1 - lid);
      this._set(this._o, "rx", c.orx);
      this._set(this._o, "ry", Math.max(0.05, c.ory * o + c.breath));

      this._set(this._i, "cx", 10 + c.ix);
      this._set(this._i, "cy", 5.5 + c.iy * o);
      this._set(this._i, "rx", c.irx);
      this._set(this._i, "ry", Math.max(0.05, c.iry * o));
      // máscara da pupila = anel interior até à borda de fora do traço
      this._set(this._c, "cx", 10 + c.ix);
      this._set(this._c, "cy", 5.5 + c.iy * o);
      this._set(this._c, "rx", c.irx + 0.75);
      this._set(this._c, "ry", Math.max(0.05, c.iry * o) + 0.75);
      this._renderRipples(now);
      if (c.gap > 0.01) {
        this._set(this._i, "pathLength", 100);
        this._set(this._i, "stroke-dasharray", `${fmt(25 - c.gap)} ${fmt(c.gap)}`);
        this._set(this._i, "stroke-dashoffset", this._reduced ? 0 : -((now / 2600) * 100) % 100);
      } else {
        this._set(this._i, "pathLength", null);
        this._set(this._i, "stroke-dasharray", null);
        this._set(this._i, "stroke-dashoffset", null);
      }

      const cy = 5.5 + c.py * o;
      this._set(this._p, "cx", 10 + c.px);
      this._set(this._p, "cy", cy);
      this._set(this._p, "r", o < 0.02 ? 0 : c.pr);
      this._set(
        this._p,
        "transform",
        o < 0.999 ? `matrix(1 0 0 ${fmt(Math.max(o, 0.001))} 0 ${fmt(cy * (1 - o))})` : null,
      );
    }

    _frame() {
      this._raf = 0;
      const now = performance.now();
      const dt = this._last ? Math.min(50, now - this._last) : 16;
      this._last = now;

      // nível de som: ataque rápido, largada lenta
      const lt = this._level > this._levelS ? 30 : 120;
      this._levelS += (this._level - this._levelS) * (1 - Math.exp(-dt / lt));

      const { T, tau, base } = this._targets(now);
      let moving = false;
      for (const k in T) {
        const d = T[k] - this._cur[k];
        if (Math.abs(d) < 5e-4) {
          this._cur[k] = T[k];
          continue;
        }
        this._cur[k] += d * (1 - Math.exp(-dt / (tau[k] ?? base)));
        moving = true;
      }
      this._render(now);

      const continuous = !this._reduced && CONTINUOUS.has(this._state);
      if (moving || this._blinkStart >= 0 || continuous || this._rips.some((t) => t >= 0))
        this._kick();
      else this._last = 0;
    }

    _kick() {
      if (!this._raf && this.isConnected && !document.hidden)
        this._raf = requestAnimationFrame(this._frame);
    }

    _stop() {
      if (this._raf) cancelAnimationFrame(this._raf);
      this._raf = 0;
      this._last = 0;
    }
  }

  customElements.define("joca-eye", JocaEye);
})();
