import type { EnvironmentId, JocaNotice } from "@t3tools/contracts";
import { botoesDoAviso, NO_AVISO_DO_TELEMOVEL } from "@t3tools/shared/jocaAvisos";
import { describe, expect, it } from "vite-plus/test";

import { acaoDaLigacao, lerLigacao } from "../avisos/ligacao";
import { textoFora } from "./abrir";

it("says where the assistant lives when its machine isn't connected", () => {
  expect(textoFora({ environmentId: "mac" as EnvironmentId, label: "Mac" })).toBe(
    "The assistant lives on Mac, which isn't connected.",
  );
});

describe("a payment reached from the entry", () => {
  const pagamento = {
    id: "n1",
    kind: "needsYou",
    status: "open",
    body: "",
    action: { type: "payment", paymentId: "p1" },
  } as unknown as JocaNotice;

  it("only opens the approve screen and is never decided over the link", () => {
    // The bell opens the notices with no link: nothing is decided.
    expect(acaoDaLigacao(lerLigacao(undefined), [pagamento])).toEqual({ tipo: "nada" });
    expect(acaoDaLigacao(lerLigacao({ id: "n1", decisao: "aprovar" }), [pagamento])).toEqual({
      tipo: "abrirPagamento",
      paymentId: "p1",
    });
    expect(botoesDoAviso(pagamento, NO_AVISO_DO_TELEMOVEL)).toEqual([]);
  });
});
