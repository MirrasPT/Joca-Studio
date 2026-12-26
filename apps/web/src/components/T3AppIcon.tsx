// O ícone do Joca no lugar do ícone da app do T3.
import appIconUrl from "../../../../joca/marca/icones/apple-touch-icon.png";

export function T3AppIcon(props: { readonly className?: string }) {
  return <img src={appIconUrl} alt="" className={props.className} />;
}
