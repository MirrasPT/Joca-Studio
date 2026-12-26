import { FILE_PREVIEW_SCROLL_SCRIPT } from "./htmlRender.ts";

/** Blocked links would replace the page with the browser's error, so a click on one does nothing. */
const LINKS_SCRIPT = `<script>addEventListener("click",(event)=>{const link=event.composedPath().find((node)=>node instanceof Element&&/^(a|area)$/i.test(node.localName));if(!link)return;const target=link.getAttribute("href")??link.getAttribute("xlink:href");if(target!==null&&!target.trim().startsWith("#"))event.preventDefault()},true)</script>`;

export const STILL_HTML_SCRIPTS = [FILE_PREVIEW_SCROLL_SCRIPT, LINKS_SCRIPT] as const;

/** What a script's CSP hash is taken over. */
export const inlineScriptSource = (script: string): string =>
  script.slice("<script>".length, -"</script>".length);

/**
 * Only the scripts whose hashes are given run; the page's own never do. Without any, the sandbox
 * refuses scripts altogether, and with them a page's meta refresh. Style sheets, images and fonts
 * come from the app's own server only, which serves no other neighbor of a still page.
 */
export const stillHtmlCsp = (scriptHashes: ReadonlyArray<string>): string =>
  `default-src 'none'; script-src ${scriptHashes.map((hash) => `'sha256-${hash}'`).join(" ") || "'none'"}; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src data: blob:; frame-src 'none'; form-action 'none'; base-uri 'none'; sandbox${scriptHashes.length > 0 ? " allow-scripts" : ""}`;

const attribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/**
 * A page around the still one. A page's own policy cannot stop it from navigating away, for example
 * with a meta refresh, but the `frame-src` of the page around it can. Scroll messages pass through.
 */
export function stillHtmlFrame(url: string): string {
  const { protocol, origin, pathname } = new URL(url);
  const allowed = /^https?:$/.test(protocol)
    ? `${origin}${pathname.replaceAll(";", "%3B").replaceAll(",", "%2C")}`
    : protocol;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${attribute(`default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src ${allowed}; form-action 'none'; base-uri 'none'`)}"><style>html,body{margin:0;height:100%}iframe{display:block;border:0;width:100%;height:100%;background:Canvas}</style></head><body><iframe sandbox="allow-scripts" referrerpolicy="no-referrer" src="${attribute(url)}"></iframe><script>addEventListener("message",(event)=>{const page=frames[0];if(event.source===page)parent.postMessage(event.data,"*");else if(event.source===parent)page.postMessage(event.data,"*")})</script></body></html>`;
}
