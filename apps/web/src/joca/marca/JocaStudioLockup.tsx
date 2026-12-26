// Joca Studio — B3.13: lockup «JOCA STUDIO» (design system JOCA v1) no lugar do desenho «T3» + «Code».
// SVG copiados tal e qual para `apps/web/public/joca/`; nunca redesenhar nem escrever a palavra numa fonte.
// Laranja-escuro em escuro, laranja-claro em claro, branco por cima de uma imagem (só uma cor).
import { cn } from "~/lib/utils";

// Altura total do lockup em unidades do olho (viewBox 0 -0.154 150.015 11.308); a maiúscula tem 11 u.
const ALTURA_POR_MAIUSCULA = 11.308 / 11;
// Nome do produto: igual em todas as línguas.
const NOME = "JOCA STUDIO";

export function JocaStudioLockup(props: {
  /** Altura da maiúscula em px. Mínimo do manual para o lockup com produto: 9 px. */
  readonly maiuscula: number;
  readonly sobreImagem?: boolean;
  readonly className?: string;
}) {
  const style = { height: `${props.maiuscula * ALTURA_POR_MAIUSCULA}px`, width: "auto" };
  const classe = cn("block max-w-none shrink-0", props.className);
  if (props.sobreImagem) {
    return <img src="/joca/joca-studio-branco.svg" alt={NOME} className={classe} style={style} />;
  }
  return (
    <span className="inline-flex shrink-0" role="img" aria-label={NOME}>
      <img
        src="/joca/joca-studio-laranja-claro.svg"
        alt=""
        className={cn(classe, "dark:hidden")}
        style={style}
      />
      <img
        src="/joca/joca-studio-laranja-escuro.svg"
        alt=""
        className={cn(classe, "hidden dark:block")}
        style={style}
      />
    </span>
  );
}
