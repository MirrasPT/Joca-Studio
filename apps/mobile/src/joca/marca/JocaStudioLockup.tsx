// Joca Studio (M-B3.13): lockup «JOCA STUDIO» (design system JOCA v1) no lugar do nome em texto, como no
// desktop (`apps/web/src/joca/marca/JocaStudioLockup.tsx`). Laranja-escuro em escuro, laranja-claro em
// claro, branco por cima de uma imagem (só uma cor).
import { SvgXml } from "react-native-svg";

import { useAppearancePreferences } from "../../features/settings/appearance/AppearancePreferencesProvider";
import { JOCA_STUDIO_NAME } from "./marca";
import {
  JOCA_STUDIO_BRANCO,
  JOCA_STUDIO_LARANJA_CLARO,
  JOCA_STUDIO_LARANJA_ESCURO,
} from "./svgMarca";

// viewBox 0 -0.154 150.015 11.308, em unidades do olho; a maiúscula tem 11 u.
const LARGURA_POR_MAIUSCULA = 150.015 / 11;
const ALTURA_POR_MAIUSCULA = 11.308 / 11;

export function JocaStudioLockup(props: {
  /** Altura da maiúscula em px. Mínimo do manual para o lockup com produto: 9 px. */
  readonly maiuscula: number;
  readonly sobreImagem?: boolean;
}) {
  const { themeAppearance } = useAppearancePreferences();
  const xml = props.sobreImagem
    ? JOCA_STUDIO_BRANCO
    : themeAppearance === "dark"
      ? JOCA_STUDIO_LARANJA_ESCURO
      : JOCA_STUDIO_LARANJA_CLARO;
  return (
    <SvgXml
      accessibilityLabel={JOCA_STUDIO_NAME}
      accessibilityRole="image"
      accessible
      height={props.maiuscula * ALTURA_POR_MAIUSCULA}
      width={props.maiuscula * LARGURA_POR_MAIUSCULA}
      xml={xml}
    />
  );
}
