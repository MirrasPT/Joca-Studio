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

const FONT_HOSTS = /^(?:https?:)?\/\/fonts\.(?:googleapis\.com|gstatic\.com|bunny\.net)\//i;
/** An address the box refuses. A missing web font only changes the letters. */
const isOutside = (address: string | undefined): boolean => {
  const url = address?.trim() ?? "";
  return url !== "" && !/^(?:#|data:|blob:|about:|javascript:)/i.test(url) && !FONT_HOSTS.test(url);
};

function attributeOf(attributes: string, name: string): string | undefined {
  const match = new RegExp(
    `(?:^|[\\s"'/])${name}\\s*=\\s*(?:"([^"]*)|'([^']*)|([^\\s"']+))`,
    "i",
  ).exec(attributes);
  return match?.[1] ?? match?.[2] ?? match?.[3];
}

const cssNeedsOtherFiles = (css: string): boolean =>
  [
    ...css
      .replace(/@font-face\s*\{[^{}]*\}/gi, "")
      .matchAll(/(?:@import\s{0,20}["']|\burl\(\s{0,20}["']?)([^"')\s]{1,200})/gi),
  ].some(([, address]) => isOutside(address));

/**
 * Whether a page names styles, scripts or pictures outside itself, which its box refuses, so it
 * would look broken there. What a script asks for while it runs is not seen. Every pattern is
 * bounded, because the page is untrusted and can weigh `JOCA_ISOLATED_HTML_MAX_BYTES`.
 */
export function htmlNeedsOtherFiles(html: string): boolean {
  let page = "";
  let at = 0;
  for (let start = html.indexOf("<!--"); start >= 0; start = html.indexOf("<!--", at)) {
    page += html.slice(at, start);
    const end = html.indexOf("-->", start + 4);
    at = end < 0 ? html.length : end + 3;
  }
  page += html.slice(at);

  // The text of scripts and styles is not markup, so it leaves the page before its tags are read.
  let markup = "";
  at = 0;
  const open = /<(script|style)\b([^<>]{0,4000})>/gi;
  for (let tag = open.exec(page); tag !== null; tag = open.exec(page)) {
    const [text, name = "", attributes = ""] = tag;
    const start = tag.index + text.length;
    const close = /<\/(?:script|style)/gi;
    close.lastIndex = start;
    const end = close.exec(page)?.index ?? page.length;
    const body = page.slice(start, end);
    markup += page.slice(at, start);
    at = end;
    open.lastIndex = end;
    if (/^style$/i.test(name) ? cssNeedsOtherFiles(body) : needsModules(attributes, body)) {
      return true;
    }
  }
  markup += page.slice(at);

  const tags =
    /<(link|script|img|source|video|audio|image|iframe|frame|object|embed)\b([^<>]{0,4000})/gi;
  for (const [, name = "", attributes = ""] of markup.matchAll(tags)) {
    const read = (attribute: string) => attributeOf(attributes, attribute);
    switch (name.toLowerCase()) {
      case "link":
        if (/\bstylesheet\b/i.test(read("rel") ?? "") && isOutside(read("href"))) return true;
        break;
      case "iframe":
      case "frame":
      case "object":
      case "embed":
        return true;
      default:
        if (["src", "srcset", "poster", "href", "xlink:href"].some((key) => isOutside(read(key))))
          return true;
    }
  }
  return [
    ...markup.matchAll(/\sstyle\s{0,20}=\s{0,20}(?:"([^"<>]{0,4000})|'([^'<>]{0,4000}))/gi),
  ].some(([, double, single]) =>
    cssNeedsOtherFiles((double ?? single ?? "").replaceAll("&quot;", "'")),
  );
}

const needsModules = (attributes: string, script: string): boolean =>
  /^module$/i.test(attributeOf(attributes, "type") ?? "") &&
  /(?:^|[;\n}])\s{0,200}(?:import|export)\b[^"'();=]{0,500}["'](?!data:|blob:)/.test(script);
