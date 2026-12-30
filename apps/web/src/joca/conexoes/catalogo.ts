// Joca Studio — CONEXOES: o catálogo de servidores MCP com instalação num clique. Cada entrada já traz
// o endereço e a forma de entrar certos; o dono só escolhe e, se for preciso, inicia sessão ou cola a chave.
// Endereços lidos na documentação oficial de cada serviço a 2026-12-03 (ligação em `docs`); a ordem
// segue o uso: o diretório de conectores do Claude (ordenado por uso), depois o PulseMCP.
import type { McpServerConfig } from "@t3tools/contracts";
import { msg } from "gt-react";

/** How the owner gets in: nothing, a sign-in on first use, a key, or the gws Google accounts. */
export type EntradaNoServidor =
  | { readonly tipo: "nenhuma" }
  | { readonly tipo: "conta" }
  | {
      readonly tipo: "chave";
      /** A header for URL servers, an environment variable for command ones. */
      readonly nome: string;
      /** Put before the key in the header, e.g. `Bearer `. */
      readonly prefixo?: string;
      readonly ondeObter: string;
    }
  /**
   * Google's own MCP servers only take an OAuth client each owner registers in Google Cloud (no
   * dynamic registration). The gws accounts already sign in with one, so Google goes through them.
   */
  | { readonly tipo: "google" };

export interface ServidorDoCatalogo {
  readonly id: string;
  readonly nome: string;
  /** A `msg()` message: resolve it with `useMessages()`. */
  readonly descricao: string;
  /** Null for Google, which is reached through the gws accounts rather than an MCP server. */
  readonly destino:
    | { readonly url: string }
    /** Self-hosted: the owner types their installation's address and `caminho` is added to it. */
    | { readonly caminho: string; readonly nuvem: string }
    | { readonly comando: string; readonly args: ReadonlyArray<string> }
    | null;
  readonly entrada: EntradaNoServidor;
  readonly docs: string | null;
}

const url = (endereco: string) => ({ url: endereco });
const npx = (...args: ReadonlyArray<string>) => ({ comando: "npx", args });
const CONTA = { tipo: "conta" } as const;
const NENHUMA = { tipo: "nenhuma" } as const;

export const CATALOGO: ReadonlyArray<ServidorDoCatalogo> = [
  {
    id: "google",
    nome: "Google (Gmail, Calendar, Drive)",
    descricao: msg("Read and write email, events and files with your Google accounts."),
    destino: null,
    entrada: { tipo: "google" },
    docs: null,
  },
  {
    id: "higgsfield",
    nome: "Higgsfield",
    descricao: msg("Create images and videos with Higgsfield's models."),
    destino: url("https://mcp.higgsfield.ai/mcp"),
    entrada: CONTA,
    docs: "https://higgsfield.ai/creator-hub/help-center/integrations/how-do-i-connect-higgsfield-to-ai-agent",
  },
  {
    // Checked 2026-12-09: the server answers 401 with OAuth metadata (auth.picsart.com), no key needed.
    id: "picsart",
    nome: "Picsart",
    descricao: msg("Edit photos and create images and designs with Picsart."),
    destino: url("https://api.picsart.com/gen-ai/mcp"),
    entrada: CONTA,
    docs: "https://picsart.com/gen-ai-mcp/",
  },
  {
    // Checked 2026-12-29: public OAuth metadata with self-registration, no key needed.
    id: "meta-ads",
    nome: "Meta (Facebook, Instagram)",
    descricao: msg("See and manage your Facebook and Instagram ads."),
    destino: url("https://mcp.facebook.com/ads"),
    entrada: CONTA,
    docs: "https://developers.facebook.com/documentation/ads-commerce/ads-ai-connectors/ads-mcp-server/ads-mcp-server-get-started",
  },
  {
    // Checked 2026-12-29: the cloud and self-hosted installations use the same path and sign-in.
    id: "trypost",
    nome: "TryPost",
    descricao: msg("Write, schedule and track your social media posts."),
    destino: { caminho: "/mcp/trypost", nuvem: "https://app.trypost.it" },
    entrada: CONTA,
    docs: "https://docs.trypost.it/knowledge-base/settings/mcp",
  },
  {
    id: "notion",
    nome: "Notion",
    descricao: msg("Search, read and edit your Notion pages and databases."),
    destino: url("https://mcp.notion.com/mcp"),
    entrada: CONTA,
    docs: "https://developers.notion.com/docs/get-started-with-mcp",
  },
  {
    id: "figma",
    nome: "Figma",
    descricao: msg("Read designs, components and variables from your Figma files."),
    destino: url("https://mcp.figma.com/mcp"),
    entrada: CONTA,
    docs: "https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/",
  },
  {
    id: "atlassian",
    nome: "Atlassian (Jira, Confluence)",
    descricao: msg("Work with Jira issues and Confluence pages."),
    destino: url("https://mcp.atlassian.com/v2/mcp"),
    entrada: CONTA,
    docs: "https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/",
  },
  {
    id: "asana",
    nome: "Asana",
    descricao: msg("Read and update tasks and projects in Asana."),
    destino: url("https://mcp.asana.com/v2/mcp"),
    entrada: CONTA,
    docs: "https://developers.asana.com/docs/using-asanas-mcp-server",
  },
  {
    id: "linear",
    nome: "Linear",
    descricao: msg("Find, create and update Linear issues and projects."),
    destino: url("https://mcp.linear.app/mcp"),
    entrada: CONTA,
    docs: "https://linear.app/docs/mcp",
  },
  {
    id: "github",
    nome: "GitHub",
    descricao: msg("Repositories, issues and pull requests on GitHub."),
    destino: url("https://api.githubcopilot.com/mcp/"),
    entrada: {
      tipo: "chave",
      nome: "Authorization",
      prefixo: "Bearer ",
      ondeObter: "https://github.com/settings/personal-access-tokens",
    },
    docs: "https://github.com/github/github-mcp-server/blob/main/docs/installation-guides/install-claude.md",
  },
  {
    id: "stripe",
    nome: "Stripe",
    descricao: msg("Customers, payments and products in your Stripe account."),
    destino: url("https://mcp.stripe.com"),
    entrada: CONTA,
    docs: "https://docs.stripe.com/mcp",
  },
  {
    id: "supabase",
    nome: "Supabase",
    descricao: msg("Databases, tables and projects in Supabase."),
    destino: url("https://mcp.supabase.com/mcp"),
    entrada: CONTA,
    docs: "https://supabase.com/docs/guides/getting-started/mcp",
  },
  {
    id: "vercel",
    nome: "Vercel",
    descricao: msg("Projects, deployments and logs on Vercel."),
    destino: url("https://mcp.vercel.com"),
    entrada: CONTA,
    docs: "https://vercel.com/docs/mcp/vercel-mcp",
  },
  {
    id: "cloudflare",
    nome: "Cloudflare",
    descricao: msg("Your Cloudflare account: DNS, Workers and more."),
    destino: url("https://mcp.cloudflare.com/mcp"),
    entrada: CONTA,
    docs: "https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/",
  },
  {
    id: "sentry",
    nome: "Sentry",
    descricao: msg("Errors and issues reported to Sentry."),
    destino: url("https://mcp.sentry.dev/mcp"),
    entrada: CONTA,
    docs: "https://mcp.sentry.dev/",
  },
  {
    id: "zapier",
    nome: "Zapier",
    descricao: msg("Use thousands of apps through your Zapier actions."),
    destino: url("https://mcp.zapier.com/api/v1/connect"),
    entrada: CONTA,
    docs: "https://docs.zapier.com/mcp/get-started/authentication",
  },
  {
    id: "playwright",
    nome: "Playwright",
    descricao: msg("Lets agents open and use web pages in a browser."),
    destino: npx("@playwright/mcp@latest"),
    entrada: NENHUMA,
    docs: "https://github.com/microsoft/playwright-mcp",
  },
  {
    id: "chrome-devtools",
    nome: "Chrome DevTools",
    descricao: msg("Inspect and debug pages in Chrome: network, console, speed."),
    destino: npx("-y", "chrome-devtools-mcp@latest"),
    entrada: NENHUMA,
    docs: "https://github.com/ChromeDevTools/chrome-devtools-mcp",
  },
  {
    id: "context7",
    nome: "Context7",
    descricao: msg("Up-to-date documentation for code libraries."),
    destino: url("https://mcp.context7.com/mcp"),
    entrada: NENHUMA,
    docs: "https://github.com/upstash/context7",
  },
  {
    id: "microsoft-learn",
    nome: "Microsoft Learn",
    descricao: msg("Official Microsoft and Azure documentation."),
    destino: url("https://learn.microsoft.com/api/mcp"),
    entrada: NENHUMA,
    docs: "https://learn.microsoft.com/en-us/training/support/mcp",
  },
  {
    id: "shopify-dev",
    nome: "Shopify Dev",
    descricao: msg("Shopify's developer docs and API schemas."),
    destino: npx("-y", "@shopify/dev-mcp@latest"),
    entrada: NENHUMA,
    docs: "https://shopify.dev/docs/apps/build/devmcp",
  },
];

const nesteComputador = (hostname: string) =>
  hostname === "localhost" ||
  hostname.endsWith(".localhost") ||
  hostname === "[::1]" ||
  /^127(\.\d+){3}$/.test(hostname);

/**
 * The MCP address of an installation, from its own address or the full one. Null when it isn't
 * `https` (plain `http` only on this computer) or carries a sign-in, a query or a fragment.
 */
export function enderecoDaInstalacao(texto: string, caminho: string): string | null {
  if (!URL.canParse(texto.trim())) return null;
  const { protocol, hostname, host, username, password, search, hash, pathname } = new URL(
    texto.trim(),
  );
  if (protocol !== "https:" && !(protocol === "http:" && nesteComputador(hostname))) return null;
  if (username !== "" || password !== "" || search !== "" || hash !== "") return null;
  const base = pathname.replace(/\/+$/, "");
  const raiz = base.toLowerCase().endsWith(caminho) ? base.slice(0, -caminho.length) : base;
  return `${protocol}//${host}${raiz}${caminho}`;
}

/**
 * The server as `mcpServers` keeps it, with the key or the installation's address the owner typed.
 * A key goes in as a secret, never in settings.json. Null when the address can't be used.
 */
export function configDoCatalogo(
  servidor: ServidorDoCatalogo,
  escrito: string | null,
): McpServerConfig | null {
  const { destino, entrada } = servidor;
  if (destino === null) return null;
  if ("caminho" in destino) {
    const endereco = enderecoDaInstalacao(escrito ?? "", destino.caminho);
    return endereco === null
      ? null
      : { enabled: true, transport: { type: "http", url: endereco, headers: [] } };
  }
  const segredo =
    entrada.tipo === "chave" && escrito !== null && escrito.trim() !== ""
      ? [
          {
            name: entrada.nome,
            value: `${entrada.prefixo ?? ""}${escrito.trim()}`,
            sensitive: true,
          },
        ]
      : [];
  return "url" in destino
    ? { enabled: true, transport: { type: "http", url: destino.url, headers: segredo } }
    : {
        enabled: true,
        transport: {
          type: "stdio",
          command: destino.comando,
          args: [...destino.args],
          env: segredo,
        },
      };
}

/** Servers that ask for a sign-in the first time an agent uses them. */
export const pedeConta = (servidor: ServidorDoCatalogo) => servidor.entrada.tipo === "conta";
