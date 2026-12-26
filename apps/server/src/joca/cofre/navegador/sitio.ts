// Joca Studio — COFRE-SRV: que endereços são o mesmo site. `exemplo.pt`, `www.exemplo.pt` e `pagar.exemplo.pt`
// partilham a sessão, e o que se escreveu num aparece nos outros. Com os domínios privados da lista pública,
// `a.github.io` e `b.github.io` são de pessoas diferentes.
import { getDomain } from "tldts";

/** `*.exemplo.pt` for every address of a domain; an IP, a bare name or no address stays as it is. */
export const siteDe = (origem: string): string => {
  const lida = URL.parse(origem);
  if (lida === null) return origem;
  // Not in the list. Its names share cookies as a domain's do, but each port is another app.
  if (/(?:^|\.)localhost$/.test(lida.hostname)) return `*.localhost:${lida.port}`;
  const dominio = getDomain(lida.hostname, { allowPrivateDomains: true });
  return dominio === null ? origem : `*.${dominio}`;
};

export const mesmoSite = (uma: string, outra: string) => siteDe(uma) === siteDe(outra);
