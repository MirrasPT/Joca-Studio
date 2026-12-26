// Joca Studio (M-B3.13): o olho sozinho onde o espaço é de ícone (sai a inicial «J» provisória). SVG
// oficial tal e qual, sempre laranja: o manual proíbe recolorir o olho.
import { SvgXml } from "react-native-svg";

import { JOCA_STUDIO_NAME } from "./marca";
import { JOCA_SIMBOLO_LARANJA } from "./svgMarca";

export function JocaSimbolo(props: { readonly height: number }) {
  return (
    <SvgXml
      accessibilityLabel={JOCA_STUDIO_NAME}
      height={props.height}
      width={(props.height * 20) / 11}
      xml={JOCA_SIMBOLO_LARANJA}
    />
  );
}
