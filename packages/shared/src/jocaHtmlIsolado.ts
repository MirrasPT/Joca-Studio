/** What an HTML attachment may weigh to be shown. */
export const JOCA_ISOLATED_HTML_MAX_BYTES = 5 * 1024 * 1024;

export const JOCA_ISOLATED_HTML_SANDBOX = "allow-scripts allow-forms";

/** `frame-src` sits on the outer page, so it also stops the inner one from navigating away. */
export const JOCA_ISOLATED_HTML_CSP =
  "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; frame-src 'none'; form-action 'none'; base-uri 'none'";

const OPEN_LINK_MESSAGE = "joca-isolated-link";

/**
 * The web address a clicked link in an isolated page asks for. The page can send this by itself, so
 * the host must see a person's click on the page too, and open the address where they can see it.
 */
export function readIsolatedPageLink(message: unknown): string | null {
  if (typeof message !== "object" || message === null) return null;
  if (!("type" in message) || message.type !== OPEN_LINK_MESSAGE || !("url" in message))
    return null;
  const { url } = message;
  if (typeof url !== "string" || url.length > 2048 || !URL.canParse(url)) return null;
  const parsed = new URL(url);
  return /^https?:$/.test(parsed.protocol) ? parsed.href : null;
}

/**
 * Chromium does not apply CSP to WebRTC, and `frame-src` does not cover `srcdoc`, whose fresh
 * window would bring WebRTC back. Removing a frame in a mutation observer runs before its page
 * loads. The functions are bound first because the page can replace the originals.
 */
const GUARD = `(()=>{
const post=parent.parent.postMessage.bind(parent.parent);
addEventListener("click",(event)=>{
const link=event.composedPath().find((node)=>node instanceof Element&&/^(a|area)$/i.test(node.localName));
const url=(link?.getAttribute("href")??link?.getAttribute("xlink:href")??"#").trim();
if(/^(#|javascript:)/i.test(url))return;
event.preventDefault();
if(event.isTrusted&&/^https?:/i.test(url))post({type:"${OPEN_LINK_MESSAGE}",url},"*");
},true);
const bind=(f)=>Function.prototype.call.bind(f),frames="iframe,frame,object,embed,fencedframe,portal";
const remove=bind(Element.prototype.remove),find=bind(Document.prototype.querySelector),findIn=bind(DocumentFragment.prototype.querySelector);
const Observer=MutationObserver,observe=bind(Observer.prototype.observe),attach=bind(Element.prototype.attachShadow);
const watch=(root,query)=>observe(new Observer(()=>{let node;while((node=query(root,frames)))remove(node)}),root,{childList:true,subtree:true});
Element.prototype.attachShadow=function(init){const root=attach(this,init);watch(root,findIn);return root};
for(const target of [Document,Element.prototype,ShadowRoot.prototype])for(const name of Object.getOwnPropertyNames(target))if(/HTMLUnsafe$/.test(name))delete target[name];
for(const name of ["open","write","writeln"])delete Document.prototype[name];
for(const name of ["RTCPeerConnection","webkitRTCPeerConnection"])delete window[name];
watch(document,find);
})()`;

const attribute = (text: string) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;");

/**
 * A page that shows untrusted HTML with its scripts running but nothing to reach: no network, no
 * app, no cookies or storage. The host must also sandbox it with `JOCA_ISOLATED_HTML_SANDBOX`.
 */
export function isolatedHtmlPage(html: string): string {
  // A closed declarative shadow root is the one place the observer cannot see into.
  const page = `<!doctype html><script>${GUARD}</script>${html.replace(/shadowrootmode/gi, "data-shadow")}`;
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${attribute(JOCA_ISOLATED_HTML_CSP)}"><meta name="viewport" content="width=device-width, initial-scale=1"><style>html,body{margin:0;height:100%;background:#fff}iframe{display:block;border:0;width:100%;height:100%}</style></head><body><iframe sandbox="${JOCA_ISOLATED_HTML_SANDBOX}" srcdoc="${attribute(page)}"></iframe></body></html>`;
}
