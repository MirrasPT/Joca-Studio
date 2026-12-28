import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

/** What a tab of the panel says while it has nothing to show, and the way forward. */
export function EstadoVazio(props: {
  readonly icon: LucideIcon;
  readonly titulo: string;
  readonly texto?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 p-6 text-center">
      <props.icon aria-hidden className="size-6 text-muted-foreground" />
      <p className="font-medium text-sm">{props.titulo}</p>
      {props.texto ? (
        <p className="max-w-xs text-muted-foreground text-xs leading-relaxed">{props.texto}</p>
      ) : null}
      {props.children ? (
        <div className="flex flex-col items-center gap-2 pt-2">{props.children}</div>
      ) : null}
    </div>
  );
}
