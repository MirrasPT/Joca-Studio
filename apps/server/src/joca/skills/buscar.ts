/** Reads a skill from a link a stranger may have written: only public https, and never more than fits. */
import { JocaSkillsError } from "@t3tools/contracts";
import { isPrivateNetworkHost } from "@t3tools/shared/hostClassification";
import * as NodeDns from "node:dns";
// oxlint-disable-next-line effecttsgo/node-builtin-import -- fetch cannot check the address at the moment of connecting
import * as NodeHttps from "node:https";
import * as NodeNet from "node:net";
import * as Effect from "effect/Effect";

const MAXIMO_A_DESCARREGAR = 50 * 1024 * 1024;
const MAXIMO_DE_SALTOS = 5;
const TEMPO_LIMITE_MS = 60_000;

const linkInvalido = (detail: string) => new JocaSkillsError({ reason: "invalid-link", detail });

export interface Destino {
  readonly url: URL;
  /** The folder inside the archive the link points at; "" for all of it. */
  readonly pasta: string;
}

/** Not this computer, the home network or an address set apart for something else. */
export function enderecoPublico(endereco: string): boolean {
  if (NodeNet.isIP(endereco) === 0 || isPrivateNetworkHost(endereco)) return false;
  const v4 = endereco.toLowerCase().replace(/^::ffff:/u, "");
  if (NodeNet.isIPv4(v4)) return !isPrivateNetworkHost(v4) && Number(v4.split(".")[0]) < 224;
  // Only global unicast, without 6to4 (which wraps an IPv4 address): this leaves out loopback,
  // link-local, unique local, multicast and NAT64.
  return /^[23]/u.test(endereco) && !endereco.toLowerCase().startsWith("2002:");
}

export function linkAceite(texto: string): URL | null {
  if (!URL.canParse(texto)) return null;
  const url = new URL(texto);
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "") return null;
  const host = url.hostname.replace(/^\[|\]$/gu, "");
  if (NodeNet.isIP(host) !== 0) return enderecoPublico(host) ? url : null;
  return isPrivateNetworkHost(host) || !host.includes(".") ? null : url;
}

/** A page of GitHub becomes the download of that repository; any other link is read as it is. */
export function destinoDoLink(texto: string): Destino | null {
  const url = linkAceite(texto);
  if (url === null) return null;
  if (url.hostname !== "github.com" && url.hostname !== "www.github.com") return { url, pasta: "" };
  let partes: ReadonlyArray<string>;
  try {
    partes = url.pathname
      .split("/")
      .filter((parte) => parte !== "")
      .map(decodeURIComponent);
  } catch {
    return null;
  }
  const [dono, repositorio, tipo, ramo, ...resto] = partes;
  if (dono === undefined || repositorio === undefined) return null;
  if (tipo !== undefined && tipo !== "tree" && tipo !== "blob") return { url, pasta: "" };
  const nome = repositorio.replace(/\.git$/u, "");
  const caminho = [dono, nome, "zip", ramo ?? "HEAD"].map(encodeURIComponent).join("/");
  const pasta = resto.at(-1) === "SKILL.md" ? resto.slice(0, -1) : resto;
  return { url: new URL(`https://codeload.github.com/${caminho}`), pasta: pasta.join("/") };
}

/** Checked at the moment of connecting, so a name cannot change its address after the check. */
const procurarSoPublicos: NodeNet.LookupFunction = (host, opcoes, responder) => {
  NodeDns.lookup(host, { ...opcoes, all: true }, (erro, enderecos) => {
    if (erro) return responder(erro, "");
    const publicos = enderecos.filter(({ address }) => enderecoPublico(address));
    const primeiro = publicos[0];
    if (primeiro === undefined || publicos.length !== enderecos.length) {
      return responder(new Error("This name leads to a private address."), "");
    }
    return opcoes.all === true
      ? responder(null, publicos)
      : responder(null, primeiro.address, primeiro.family);
  });
};

type Resposta =
  | { readonly tipo: "salto"; readonly para: string }
  | { readonly tipo: "dados"; readonly bytes: Uint8Array };

const inacessivel = (detail: string) => new JocaSkillsError({ reason: "unreachable", detail });

const pedir = (url: URL) =>
  Effect.callback<Resposta, JocaSkillsError>((resume) => {
    const pedido = NodeHttps.get(
      url,
      { lookup: procurarSoPublicos, headers: { "user-agent": "skill-reader", accept: "*/*" } },
      (resposta) => {
        const estado = resposta.statusCode ?? 0;
        const { location } = resposta.headers;
        if (estado >= 300 && estado < 400 && location !== undefined) {
          resposta.destroy();
          return resume(Effect.succeed({ tipo: "salto", para: location }));
        }
        if (estado !== 200) {
          resposta.destroy();
          return resume(Effect.fail(inacessivel(`The link answered with error ${estado}.`)));
        }
        const partes: Array<Buffer> = [];
        let total = 0;
        resposta.on("data", (parte: Buffer) => {
          total += parte.length;
          if (total > MAXIMO_A_DESCARREGAR) {
            resposta.destroy();
            resume(
              Effect.fail(
                new JocaSkillsError({ reason: "too-big", detail: "The download is over 50 MB." }),
              ),
            );
          } else partes.push(parte);
        });
        resposta.on("end", () =>
          resume(Effect.succeed({ tipo: "dados", bytes: Buffer.concat(partes) })),
        );
        resposta.on("error", () =>
          resume(Effect.fail(inacessivel("The download stopped half way."))),
        );
      },
    );
    pedido.on("error", () => resume(Effect.fail(inacessivel("The link could not be opened."))));
    return Effect.sync(() => pedido.destroy());
  });

export const descarregar = Effect.fn("descarregarSkill")(
  function* (inicio: URL) {
    let url = inicio;
    for (let salto = 0; salto <= MAXIMO_DE_SALTOS; salto += 1) {
      const resposta = yield* pedir(url);
      if (resposta.tipo === "dados") return resposta.bytes;
      const seguinte = URL.canParse(resposta.para, url.href)
        ? linkAceite(new URL(resposta.para, url.href).href)
        : null;
      if (seguinte === null) return yield* linkInvalido("The link leads to a place not allowed.");
      url = seguinte;
    }
    return yield* inacessivel("The link goes round and round.");
  },
  Effect.timeoutOrElse({
    duration: TEMPO_LIMITE_MS,
    orElse: () => Effect.fail(inacessivel("The link took too long to answer.")),
  }),
);
