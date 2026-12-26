import { useGT } from "gt-react";
import { useState } from "react";

import { InlineButton } from "../../components/ui/button";

/** What looks like a password, out of sight until the person asks to see it. */
export function TextoTapado({ texto }: { readonly texto: string }) {
  const gt = useGT();
  const [aVista, setAVista] = useState(false);
  return (
    <span className="wrap-anywhere whitespace-pre-wrap">
      {aVista ? <span data-joca-sem-traducao>{texto}</span> : <span aria-hidden>••••••••</span>}{" "}
      <InlineButton onClick={() => setAVista((antes) => !antes)}>
        {aVista
          ? gt({ context: "covers a password again" })`Hide`
          : gt({ context: "uncovers what looks like a password" })`Show`}
      </InlineButton>
    </span>
  );
}
