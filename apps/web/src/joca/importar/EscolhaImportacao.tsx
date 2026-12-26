// Joca Studio — U3: no «Import from», as caixas do que importar e o resumo final por tipo.
import { T } from "gt-react";

import { cn } from "~/lib/utils";

import { Checkbox } from "~/components/ui/checkbox";

import type { EscolhaImportacao, LinhaResumo, TipoImportacao } from "./importar";

const OPCOES: ReadonlyArray<{
  readonly tipo: TipoImportacao;
  readonly titulo: string;
  readonly descricao: string;
}> = [
  { tipo: "cookies", titulo: "Cookies", descricao: "Keeps you signed in to sites" },
  { tipo: "bookmarks", titulo: "Bookmarks", descricao: "Added to the bookmarks bar" },
  { tipo: "history", titulo: "History", descricao: "Pages visited in the last 90 days" },
  { tipo: "passwords", titulo: "Passwords", descricao: "Saved in Settings → Passwords" },
];

function Opcao({
  titulo,
  descricao,
  checked,
  disabled,
  onCheckedChange,
}: {
  readonly titulo: string;
  readonly descricao: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label className={cn("flex items-start gap-3 py-1", disabled ? "" : "cursor-pointer")}>
      <Checkbox
        className="mt-0.5"
        checked={checked}
        disabled={disabled}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <span className="min-w-0">
        <span className="block text-sm font-medium text-foreground">{titulo}</span>
        <span className="block text-xs text-muted-foreground">{descricao}</span>
      </span>
    </label>
  );
}

export function EscolhaImportacaoCampos({
  escolha,
  suportados,
  sourceName,
  onChange,
}: {
  readonly escolha: EscolhaImportacao;
  readonly suportados: EscolhaImportacao;
  readonly sourceName: string;
  readonly onChange: (escolha: EscolhaImportacao) => void;
}) {
  return (
    <section className="space-y-1">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        <T>What to import</T>
      </p>
      {OPCOES.map(({ tipo, titulo, descricao }) => (
        <Opcao
          key={tipo}
          titulo={titulo}
          descricao={suportados[tipo] ? descricao : `Not available for ${sourceName}`}
          checked={escolha[tipo] && suportados[tipo]}
          disabled={!suportados[tipo]}
          onCheckedChange={(checked) => onChange({ ...escolha, [tipo]: checked })}
        />
      ))}
    </section>
  );
}

export function ResumoImportacao({ linhas }: { readonly linhas: ReadonlyArray<LinhaResumo> }) {
  return (
    <dl className="space-y-2">
      {linhas.map((linha) => (
        <div key={linha.tipo}>
          <dt className="text-sm font-medium text-foreground">{linha.titulo}</dt>
          <dd
            className={cn(
              "text-sm tabular-nums break-words",
              linha.falhou ? "text-destructive" : "text-muted-foreground",
            )}
          >
            {linha.detalhe}
          </dd>
          {linha.notas?.map((nota) => (
            <dd key={nota} className="text-xs tabular-nums break-words text-muted-foreground">
              {nota}
            </dd>
          ))}
        </div>
      ))}
    </dl>
  );
}
