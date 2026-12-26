// Joca Studio (M-V2): o olho animado do JOCA em `react-native-svg`, desenhado a partir do `MotorOlho`
// (porte do `<joca-eye>` do design system JOCA v1). Tamanho pela largura (altura = 11/20); cor da marca
// fixa (laranja; verde só em `done`): o olho não se recolore. Decorativo para os leitores de ecrã: quem o
// usa já anuncia o estado em texto.
import { useEffect, useId, useImperativeHandle, useState, type Ref } from "react";
import { View } from "react-native";
import Svg, { ClipPath, Defs, Ellipse, G } from "react-native-svg";

import { useAppActive, useReduceMotionEnabled } from "../../lib/appState";
import { COR_FEITO, COR_OLHO, MotorOlho, type EstadoOlho, type GeometriaOlho } from "./motorOlho";

// Em `listening` a elipse exterior sai até 0,6 u da caixa 20 × 11 (LEIA-ME: o SVG tem `overflow:
// visible`). O desenho ganha esta margem à volta e sai da caixa sem mudar o tamanho do olho.
const MARGEM = 0.75;

/** A API do `<joca-eye>` que o telemóvel usa. */
export type JocaEyeHandle = {
  /** Nível de som entre 0 e 1, para `listening`; sem chamadas durante 400 ms, volta ao modo inventado. */
  readonly setLevel: (nivel: number) => void;
};

export function JocaEye({
  ref,
  ...props
}: {
  readonly state: EstadoOlho;
  /** Largura em px da caixa do olho (20 u). */
  readonly width: number;
  readonly ref?: Ref<JocaEyeHandle>;
}) {
  const reduzido = useReduceMotionEnabled();
  const ativa = useAppActive();
  const clipId = `joca-olho-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [geometria, setGeometria] = useState<GeometriaOlho | null>(null);
  const [motor] = useState(() => new MotorOlho());

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- runs the eye's frame loop (requestAnimationFrame) outside React
  useEffect(() => {
    let raf = 0;
    let ultima = "";
    function frame() {
      raf = 0;
      const { geometria: g, continuar } = motor.frame(performance.now());
      const chave = JSON.stringify(g);
      if (chave !== ultima) {
        ultima = chave;
        setGeometria(g);
      }
      if (continuar && !raf) raf = requestAnimationFrame(frame);
    }
    motor.ligar("idle", () => {
      if (!raf) raf = requestAnimationFrame(frame);
    });
    return () => {
      motor.desligar();
      if (raf) cancelAnimationFrame(raf);
    };
  }, [motor]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- passes state, reduced motion and app visibility to the eye's engine
  useEffect(() => {
    motor.setReduzido(reduzido);
    motor.setOculto(!ativa);
    motor.setState(props.state);
  }, [motor, props.state, reduzido, ativa]);

  useImperativeHandle(ref, () => ({ setLevel: (nivel: number) => motor.setLevel(nivel) }), [motor]);

  const unidade = props.width / 20;
  const cor = geometria?.cor === "feito" ? COR_FEITO : COR_OLHO;
  const g = geometria;
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ width: props.width, height: unidade * 11 }}
    >
      <Svg
        width={unidade * (20 + 2 * MARGEM)}
        height={unidade * (11 + 2 * MARGEM)}
        viewBox={`${-MARGEM} ${-MARGEM} ${20 + 2 * MARGEM} ${11 + 2 * MARGEM}`}
        style={{ position: "absolute", left: -unidade * MARGEM, top: -unidade * MARGEM }}
      >
        {g ? (
          <>
            <Defs>
              <ClipPath id={clipId}>
                <Ellipse cx={g.mascara.cx} cy={g.mascara.cy} rx={g.mascara.rx} ry={g.mascara.ry} />
              </ClipPath>
            </Defs>
            <Ellipse
              cx={10}
              cy={5.5}
              rx={g.exterior.rx}
              ry={g.exterior.ry}
              fill="none"
              stroke={cor}
              strokeWidth={1.5}
            />
            <Ellipse
              cx={g.interior.cx}
              cy={g.interior.cy}
              rx={g.interior.rx}
              ry={g.interior.ry}
              fill="none"
              stroke={cor}
              strokeWidth={1.5}
              {...(g.interior.tracejado
                ? {
                    strokeDasharray: [...g.interior.tracejado.padrao],
                    strokeDashoffset: g.interior.tracejado.desvio,
                  }
                : null)}
            />
            <G clipPath={`url(#${clipId})`}>
              <Ellipse
                cx={g.pupila.cx}
                cy={g.pupila.cy}
                rx={g.pupila.rx}
                ry={g.pupila.ry}
                fill={cor}
              />
            </G>
          </>
        ) : null}
      </Svg>
    </View>
  );
}
