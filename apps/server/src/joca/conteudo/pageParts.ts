// Joca Studio — finds the pictures, styles and letters a page names, and swaps them for what `find`
// gives. The page is untrusted: nothing here grants a file, and every pattern takes linear time.

export type PartKind = "image" | "style" | "font";

/** What stands in for a file: a `data:` address, or a sheet's text. Null when it does not come. */
export type FindPart = (kind: PartKind, address: string) => string | null;

interface Lacks {
  /** It names scripts or pages beside it, which its box never gets: alone it would look broken. */
  needsFullPage: boolean;
  /** Something it shows is missing: on the internet, refused, or not there. */
  missingParts: boolean;
  /** Every address that did not come, letters and scripts included. */
  missing: ReadonlySet<string>;
}

const FONT_HOSTS = /^(?:https?:)?\/\/fonts\.(?:googleapis\.com|gstatic\.com|bunny\.net)\//i;

type PlaceOf = (address: string) => "file" | "outside" | null;

/** Where an address leads: to a file, out of the folder, or (null) to nothing that would be missed. */
const placeOf: PlaceOf = (address) => {
  const url = address.trim();
  if (url === "" || /^(?:#|data:|blob:|about:|javascript:)/i.test(url) || FONT_HOSTS.test(url)) {
    return null;
  }
  return /^(?:[a-z][a-z\d+.-]*:|[\\/]{2})/i.test(url) ? "outside" : "file";
};

const REMOTE = /^\s*(?:https?:|\/\/)/i;
/** For a page that may use the internet: what is there loads by itself. */
const placeOnline: PlaceOf = (address) => (REMOTE.test(address) ? null : placeOf(address));

const ENTITIES: Record<string, string> = { amp: "&", quot: '"', apos: "'", lt: "<", gt: ">" };
const unescapeHtml = (text: string) =>
  text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|(amp|quot|apos|lt|gt));/gi,
    (all, ten, hex, name) => {
      if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? all;
      const code = ten === undefined ? parseInt(hex, 16) : Number(ten);
      return code <= 0x10ffff ? String.fromCodePoint(code) : all;
    },
  );
const quoted = (text: string) => `"${text.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"`;

const unescapeCss = (text: string) =>
  text.replace(/\\(?:([\da-f]{1,6})\s?|([\s\S]))/gi, (_, hex, character) => {
    if (hex === undefined) return character;
    const code = parseInt(hex, 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });

// Comments and strings are matched so that what looks like an address inside them is left alone.
const CSS_TOKEN = new RegExp(
  [
    String.raw`\/\*[\s\S]*?(?:\*\/|$)`,
    String.raw`(@font-face\s{0,20}\{[^{}]*)`,
    String.raw`@import\s{0,20}(?:url\(\s{0,20})?(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"'();]+))\s{0,20}\)?([^;{}@]{0,500})(?:;|$)`,
    String.raw`\burl\(\s{0,20}(?:"([^"\n]*)"|'([^'\n]*)'|([^\s"'()]*))\s{0,20}\)`,
    String.raw`"(?:[^"\\\n]|\\[\s\S])*"?`,
    String.raw`'(?:[^'\\\n]|\\[\s\S])*'?`,
  ].join("|"),
  "gi",
);

type OnMissing = (address: string, kind?: PartKind) => void;

/** A style sheet with its files in it. `onMissing` hears of each one that did not come. */
export function fillCss(
  css: string,
  find: FindPart,
  onMissing: OnMissing,
  online = false,
  kind: "image" | "font" = "image",
): string {
  const placeFor = online ? placeOnline : placeOf;
  return css.replace(CSS_TOKEN, (all: string, ...found: ReadonlyArray<string | undefined>) => {
    const [face, sheet1, sheet2, sheet3, condition = "", url1, url2, url3] = found;
    if (face !== undefined) {
      const at = face.indexOf("{") + 1;
      return face.slice(0, at) + fillCss(face.slice(at), find, onMissing, online, "font");
    }
    const sheet = sheet1 ?? sheet2 ?? sheet3;
    if (sheet !== undefined) {
      const address = unescapeCss(sheet);
      const place = placeFor(address);
      if (place === null) return all;
      const media = condition.trim();
      // `layer()` and `supports()` have no plain block to stand for them here.
      const text =
        place === "file" && !/^(?:layer|supports)\b/i.test(media) ? find("style", address) : null;
      if (text === null) onMissing(address, "style");
      return text === null ? "" : media === "" ? text : `@media ${media}{${text}}`;
    }
    const url = url1 ?? url2 ?? url3;
    if (url === undefined) return all;
    const address = unescapeCss(url);
    const place = placeFor(address);
    const data = place === "file" ? find(kind, address) : null;
    if (data !== null) return `url("${data}")`;
    if (place !== null) onMissing(address, kind);
    return all;
  });
}

interface Attribute {
  readonly name: string;
  readonly value: string;
  /** Where the value sits in the page, quotes included. */
  readonly start: number;
  readonly end: number;
}

const ATTRIBUTE = /[\s/]*(?:([^\s/>=]+)(?:\s*=\s*("[^"]*"|'[^']*'|[^\s>"'][^\s>]*))?)?/y;
/** Elements whose content is text, not tags. */
const TEXT_ELEMENTS = /^(?:script|style|textarea|title|xmp|noembed|noframes|noscript|iframe)$/;
const BACKGROUNDS = /^(?:body|table|thead|tbody|tfoot|tr|td|th)$/;

function readAttributes(html: string, from: number): { attributes: Attribute[]; end: number } {
  const attributes: Attribute[] = [];
  let at = from;
  while (at < html.length && html[at] !== ">") {
    ATTRIBUTE.lastIndex = at;
    const match = ATTRIBUTE.exec(html);
    // A sign that starts no name is passed over.
    at = match?.[0] ? ATTRIBUTE.lastIndex : at + 1;
    if (match?.[1] === undefined) continue;
    const written = match[2];
    attributes.push({
      name: match[1].toLowerCase(),
      value: unescapeHtml(
        written === undefined ? "" : /^["']/.test(written) ? written.slice(1, -1) : written,
      ),
      start: at - (written?.length ?? 0),
      end: at,
    });
  }
  return { attributes, end: Math.min(at + 1, html.length) };
}

/** What a `srcset` lists. An address ends at a space: `data:` has a comma of its own. */
function readSources(sources: string): ReadonlyArray<{ address: string; size: string }> {
  const listed: Array<{ address: string; size: string }> = [];
  const next = /[\s,]*([^\s,]\S*)/y;
  for (let match = next.exec(sources); match !== null; match = next.exec(sources)) {
    const written = match[1]!;
    let length = written.length;
    while (written[length - 1] === ",") length -= 1;
    let size = "";
    if (length === written.length) {
      const comma = sources.indexOf(",", next.lastIndex);
      const end = comma < 0 ? sources.length : comma;
      size = sources.slice(next.lastIndex, end).trimEnd();
      next.lastIndex = end;
    }
    listed.push({ address: written.slice(0, length), size });
  }
  return listed;
}

/** The page with the files it uses inside it, and what it still lacks. `online`: its box has internet. */
export function fillPage(
  html: string,
  find: FindPart,
  online = false,
): { readonly html: string } & Readonly<Lacks> {
  const names = new Set<string>();
  const lacks: Lacks = { needsFullPage: false, missingParts: false, missing: names };
  const placeFor = online ? placeOnline : placeOf;
  const missing: OnMissing = (address, kind) => {
    names.add(address.trim());
    // A missing font only changes the letters.
    if (kind !== "font") lacks.missingParts = true;
  };
  const lookUp = (kind: PartKind, address: string) => {
    const place = placeFor(address);
    const found = place === "file" ? find(kind, address) : null;
    if (found === null && place !== null) missing(address, kind);
    return found;
  };
  const fillSources = (sources: string) =>
    readSources(sources)
      .flatMap(({ address, size }) => {
        if (placeFor(address) === null) return [`${address}${size}`];
        const found = lookUp("image", address);
        // One left there would be picked and show nothing, with a good one beside it.
        return found === null ? [] : [`${found}${size}`];
      })
      .join(", ");

  let page = "";
  let copied = 0;
  const swap = (start: number, end: number, text: string) => {
    page += html.slice(copied, start) + text;
    copied = end;
  };

  const next = /<!--|<([a-z][a-z\d:-]*)/gi;
  for (let tag = next.exec(html); tag !== null; tag = next.exec(html)) {
    if (tag[1] === undefined) {
      const end = html.indexOf("-->", tag.index + 4);
      if (end < 0) break;
      next.lastIndex = end + 3;
      continue;
    }
    const name = tag[1].toLowerCase();
    const { attributes, end } = readAttributes(html, next.lastIndex);
    next.lastIndex = end;
    const read = (wanted: string) => attributes.find((one) => one.name === wanted)?.value ?? "";

    // Its relative addresses are on the internet, not beside it.
    if (online && name === "base" && REMOTE.test(read("href"))) {
      return { html, needsFullPage: false, missingParts: false, missing: new Set() };
    }
    const rel = read("rel").toLowerCase().split(/\s+/);
    if (name === "link" && rel.includes("stylesheet") && !rel.includes("alternate")) {
      const css = lookUp("style", read("href"));
      if (css !== null) {
        const media = read("media");
        swap(
          tag.index,
          end,
          `<style${media === "" ? "" : ` media=${quoted(media)}`}>${css}</style>`,
        );
        continue;
      }
    }
    if (/^(?:iframe|frame|object|embed)$/.test(name)) {
      lacks.needsFullPage = true;
      const address = read(name === "object" ? "data" : "src");
      if (placeFor(address) !== null) names.add(address.trim());
    }

    const seen = new Set<string>();
    for (const { name: key, value, start, end: stop } of attributes) {
      // Of a repeated attribute the browser keeps the first.
      if (seen.has(key)) continue;
      seen.add(key);
      const isPicture =
        (key === "src" && (name === "img" || name === "input")) ||
        (key === "poster" && name === "video") ||
        ((key === "href" || key === "xlink:href") && name === "image") ||
        (key === "background" && BACKGROUNDS.test(name));
      if (isPicture) {
        const found = lookUp("image", value);
        if (found !== null) swap(start, stop, quoted(found));
      } else if (key === "srcset" && (name === "img" || name === "source")) {
        swap(start, stop, quoted(fillSources(value)));
      } else if (key === "src" && /^(?:source|video|audio)$/.test(name)) {
        // Video and sound stay in their files.
        if (placeFor(value) !== null) missing(value);
      } else if (key === "style" && value !== "") {
        const css = fillCss(value, find, missing, online);
        if (css !== value) swap(start, stop, quoted(css));
      }
    }

    if (!TEXT_ELEMENTS.test(name)) continue;
    const close = new RegExp(`</${name}`, "gi");
    close.lastIndex = end;
    const stop = close.exec(html)?.index ?? html.length;
    next.lastIndex = stop;
    if (name === "style") {
      const text = html.slice(end, stop);
      const css = fillCss(text, find, missing, online);
      if (css !== text) swap(end, stop, css);
    }
    if (name === "script") {
      const isModule = /^module$/i.test(read("type").trim());
      const imported = isModule ? importsOf(html.slice(end, stop)) : [];
      for (const address of [read("src"), ...imported]) {
        // Online, a bare name is one the page's own import map leads somewhere.
        if (online && imported.includes(address) && !/^[./]/.test(address)) continue;
        const place = placeFor(address);
        if (place === "file") {
          lacks.needsFullPage = true;
          names.add(address.trim());
        } else if (place === "outside") missing(address);
      }
    }
  }
  return { html: page + html.slice(copied), ...lacks };
}

const importsOf = (script: string): ReadonlyArray<string> =>
  Array.from(
    script.matchAll(
      /(?:^|[;\n}])\s{0,20}(?:import|export)\b[^"'();=]{0,500}["']([^"'\s]{1,2000})["']/g,
    ),
    ([, address = ""]) => address,
  );
