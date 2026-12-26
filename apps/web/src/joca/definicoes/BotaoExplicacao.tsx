// Joca Studio (U8): o botão «i» das Definições. Abre com clique, Enter ou Espaço e fecha com Esc;
// o texto vem de `explicacoes.ts`.

import { InfoIcon } from "lucide-react";

import { Button } from "~/components/ui/button";
import { Popover, PopoverPopup, PopoverTitle, PopoverTrigger } from "~/components/ui/popover";
import type { Explicacao } from "./explicacoes";

export function BotaoExplicacao({ explicacao }: { readonly explicacao: Explicacao }) {
  return (
    <Popover>
      <PopoverTrigger
        render={<Button type="button" variant="ghost-muted" size="icon-xs" />}
        aria-label={explicacao.pergunta}
      >
        <InfoIcon aria-hidden />
      </PopoverTrigger>
      <PopoverPopup side="right" align="start" width="sm">
        <div className="flex flex-col gap-2">
          <PopoverTitle>{explicacao.pergunta}</PopoverTitle>
          <p className="text-sm text-muted-foreground">{explicacao.resposta}</p>
        </div>
      </PopoverPopup>
    </Popover>
  );
}
