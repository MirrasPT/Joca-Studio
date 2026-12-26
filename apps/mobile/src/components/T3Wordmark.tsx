import type { ColorValue } from "react-native";
// JOCA: M-B3.13
import { JocaSimbolo } from "../joca/marca/JocaSimbolo";

// O símbolo JOCA no lugar do «T3»; o desenho do T3 não vai na app.
export function T3Wordmark(props: {
  readonly height: number;
  readonly color?: ColorValue;
  readonly colorClassName?: string;
}) {
  return <JocaSimbolo height={props.height} />;
}
